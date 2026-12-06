import type { PuppetDefinition, PuppetStature } from '../../../../shared/src/schemas.ts';

/**
 * Character height in feet & inches — pure, DOM-free, shared by Node and the browser
 * (docs/puppets/format.md#height).
 *
 * A puppet's `height` (`{ feet, inches }`) is its standing height from the soles to the **top of the
 * head** (the crown — not hair spikes, not a hat). The rig knows where the crown is (`rig.crown`, rig
 * px above the ground; default `rig.height`, right for bald layered base bodies). From those two the
 * tools derive the world size the game places the puppet with:
 *
 *   world units per foot = 0.3048            (1 world unit = 1 metre, as in the stage engine / Unity)
 *   size.height          = height_ft × 0.3048 × rig.height / crown      (whole sprite, hair included)
 *   rig.pixelsPerUnit    = rig.height / size.height
 *   size.footprint       = scaled with size.height
 *
 * So two puppets with heights 6′ 0″ and 5′ 4″ stand next to each other at exactly 72 : 64, whatever
 * resolution their art was cut at, and props (doors, chests — sized in metres) fit both.
 */

/** World units per foot (1 unit = 1 metre). */
export const UNITS_PER_FOOT = 0.3048;
export const UNITS_PER_INCH = UNITS_PER_FOOT / 12;

/** Height given to every new import (an average adult); the user changes it in *Height & lineup*. */
export const DEFAULT_STATURE: PuppetStature = { feet: 5, inches: 8 };

/** Sane bounds for a character's height (inches): a 1 ft critter … a 12 ft giant. */
export const MIN_INCHES = 12;
export const MAX_INCHES = 144;

export function statureInches(h: PuppetStature): number {
  return (h.feet || 0) * 12 + (h.inches || 0);
}

/** Feet + inches from total inches (inches rounded to 0.5). */
export function statureFromInches(total: number): PuppetStature {
  const t = Math.round(Math.max(0, total) * 2) / 2;
  const feet = Math.floor(t / 12 + 1e-9);
  return { feet, inches: Math.round((t - feet * 12) * 2) / 2 };
}

/** `5′ 4″` */
export function formatStature(h: PuppetStature | null | undefined): string {
  if (!h) return '—';
  const n = statureFromInches(statureInches(h));
  return `${n.feet}′ ${n.inches}″`;
}

/**
 * Parses `5'4"`, `5′ 4″`, `5 ft 4 in`, `5-4`, `64in`, `64"`, `5.5ft`, `5'`, `1.63m`, `163cm`.
 * Returns null when the text isn't a height.
 */
export function parseStature(text: string): PuppetStature | null {
  const t = text.trim().toLowerCase().replace(/[′’]/g, "'").replace(/[″”]/g, '"').replace(/''/g, '"');
  let m = t.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft|feet|foot)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in|inch|inches)?)?$/);
  if (m) return statureFromInches(Number(m[1]) * 12 + Number(m[2] ?? 0));
  m = t.match(/^(\d+)\s*-\s*(\d+(?:\.\d+)?)$/);
  if (m) return statureFromInches(Number(m[1]) * 12 + Number(m[2]));
  m = t.match(/^(\d+(?:\.\d+)?)\s*(?:"|in|inch|inches)$/);
  if (m) return statureFromInches(Number(m[1]));
  m = t.match(/^(\d+(?:\.\d+)?)\s*(cm|m)$/);
  if (m) return statureFromInches((Number(m[1]) * (m[2] === 'cm' ? 0.01 : 1)) / 0.0254);
  return null;
}

/** Rig px of the top of the head above the ground (default: the rig height). */
export function crownOf(rig: { height?: number; crown?: number } | null | undefined): number {
  const h = rig?.height || 550;
  const c = rig?.crown;
  return c && c > 0 ? Math.min(c, h * 1.5) : h;
}

/** World height (units) of the whole rig for a stature. */
export function worldHeightForStature(h: PuppetStature, rig: { height?: number; crown?: number } | null | undefined): number {
  const rigH = rig?.height || 550;
  return statureInches(h) * UNITS_PER_INCH * (rigH / crownOf(rig));
}

/** The puppet's stature: its `height`, else derived from `size.height` (legacy puppets). */
export function statureOf(p: Pick<PuppetDefinition, 'height' | 'size' | 'rig'>): { height: PuppetStature; derived: boolean } {
  if (p.height) return { height: statureFromInches(statureInches(p.height)), derived: false };
  const rig = p.rig;
  const units = p.size?.height || 2.2;
  const crownUnits = units * (crownOf(rig) / (rig?.height || 550));
  return { height: statureFromInches(crownUnits / UNITS_PER_INCH), derived: true };
}

/**
 * Applies `height` (and `rig.crown`) to the world size: `size.height`, `size.footprint` (scaled
 * with it) and `rig.pixelsPerUnit`. Returns a new puppet; puppets without `height` are unchanged.
 */
export function applyStature<T extends Pick<PuppetDefinition, 'height' | 'size' | 'rig'>>(p: T): T {
  if (!p.height) return p;
  const units = Math.round(worldHeightForStature(p.height, p.rig) * 1000) / 1000;
  const prev = p.size?.height || units;
  const k = prev > 0 ? units / prev : 1;
  const out = { ...p, size: { ...(p.size ?? { footprint: 0 }), height: units, footprint: Math.round((p.size?.footprint ?? 0) * k * 100) / 100 } } as T;
  if (p.rig) out.rig = { ...p.rig, pixelsPerUnit: Math.round(((p.rig.height || 550) / units) * 10) / 10 };
  return out;
}

export function validateStature(h: PuppetStature | undefined, crown?: number, rigHeight?: number): string[] {
  const errs: string[] = [];
  if (!h) return errs;
  if (!Number.isFinite(h.feet) || !Number.isFinite(h.inches) || h.feet < 0 || h.inches < 0 || h.inches >= 12) errs.push('height: feet ≥ 0 and 0 ≤ inches < 12');
  const t = statureInches(h);
  if (t < MIN_INCHES || t > MAX_INCHES) errs.push(`height: ${formatStature(h)} is outside 1′ 0″ … 12′ 0″`);
  if (crown !== undefined && !(crown > 0 && (!rigHeight || crown <= rigHeight * 1.5))) errs.push('rig.crown must be > 0 and at most 1.5 × rig.height');
  return errs;
}
