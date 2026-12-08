import type {
  FoliageConfig,
  FoliageEpochLook,
  FoliageWindConfig,
} from '../../../shared/src/schemas.ts';

/**
 * Stage & Biome Foliage engine — pure, deterministic, DOM-free.
 *
 * These functions are unit-tested in Node AND shipped to the browser: `stageEngineSource()`
 * serialises them with Function.prototype.toString() and the server serves the result as
 * `/ui/engine.js`, so the live preview runs exactly the code the tests exercise.
 *
 * Rules for anything added here (same as narrative-sim/clientLogic.ts):
 *  - plain `function` declarations only; no closures over module state (constants live inside
 *    the functions that use them);
 *  - only call other functions listed in STAGE_ENGINE_FUNCTIONS (or JS built-ins);
 *  - erasable TypeScript only, no runtime imports.
 *
 * World conventions (shared with the preview renderer):
 *  - x runs left→right, z runs away from the camera, y is up; 1 unit ≈ 1 metre in Unity.
 *  - Fighters stand on the action lane at z = 0 (player left, enemies right, as in the arena).
 *  - Bands, back to front: back (behind everything), mid (behind the fighters),
 *    ground (around the fighters' feet), front (foreground, between camera and fighters).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

export type StageLayerName = 'back' | 'mid' | 'ground' | 'front';

export type FoliageIssueSeverity = 'error' | 'warning';

export interface FoliageIssue {
  /** Dotted JSON path, e.g. `biomes.forest.mid.cutouts[2].weight` ('' = whole document). */
  path: string;
  message: string;
  severity: FoliageIssueSeverity;
}

export interface FoliageValidationResult {
  valid: boolean;
  /** `path: message` strings for every error (kept for older callers). */
  errors: string[];
  /** `path: message` strings for every warning. */
  warnings: string[];
  issues: FoliageIssue[];
}

export interface WindSample {
  /** Tip displacement per unit of card height along world X. */
  offsetX: number;
  /** Tip displacement per unit of card height along world Z (towards/away from camera). */
  offsetY: number;
  /** Lean of the card in the screen plane, degrees (positive = leaning towards +X). */
  tiltDeg: number;
}

export interface StageLayerInstance {
  id: string;
  cutoutId: string;
  layer: StageLayerName;
  kind: string;
  /** Slot index inside its band (stable while density / weights are edited). */
  slot: number;
  x: number;
  z: number;
  /** Variation multiplier applied to the rolled base height. */
  scale: number;
  /** Final world height in units. */
  height: number;
  flipped: boolean;
  /** Horizontal shear of the card, as a fraction of its height. */
  skew: number;
  /** Per-instance HSV jitter (degrees, multiplier, multiplier). */
  hueShift: number;
  saturation: number;
  value: number;
  /** Number of slotted cardboard cards (1 = single standee on a slotted base). */
  cards: number;
  /** Yaw of each card in degrees (0 = facing the camera). */
  cardAngles: number[];
  flex: number;
  trunk: number;
  /** Wind phase offset in radians. */
  phase: number;
  /** 'slotted' (cards cross on the centre line) or 'stacked' (parallel layers in depth). */
  form: string;
  /** Per-card offset along the card normal (stacked layers); 0 for slotted cards. */
  cardOffsets: number[];
  /** Height of the surface the cutout stands on (0 = stage floor, >0 = on top of a set piece). */
  y: number;
  /** Present when standing on a set piece (cliff top): that piece's id. */
  onPiece?: string;
  /** Present on satellites: id of the instance they cluster around. */
  parentId?: string;
  /** Present when a band scatters a world object here (`band.objects`): its id. */
  objectId?: string;
}

/** A region on the action lane that is kept clear of foliage in the listed bands. */
export interface StageExclusionZone {
  id: string;
  label?: string;
  x: number;
  halfWidth: number;
  bands: StageLayerName[];
  /** Kinds still allowed inside the zone (e.g. low grass under a fighter's feet)… */
  allowKinds?: string[];
  /** …as long as they are no taller than this (units). */
  allowMaxHeight?: number;
}

/** Where a set piece can (or cannot) carry foliage and props. */
export interface SetPieceFootprint {
  pieceId: string;
  kind: 'top' | 'stairs' | 'block';
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** kind 'top': the top edge as [x, y] points, left → right (tall cliffs). */
  top?: Array<[number, number]>;
  /** kind 'top': an [x, z] outline seen from above; the surface inside is flat at `height` (mini cliffs). */
  poly?: Array<[number, number]>;
  /** kind 'stairs': climb direction, step count and total height. */
  facing?: string;
  steps?: number;
  height?: number;
  /** Elevation of the piece's base (pieces standing on raised ground, e.g. town terraces). */
  base?: number;
}

export interface GenerateOptions {
  /** Total stage width in world units (centred on x = 0). Default 28. */
  stageWidth?: number;
  exclusions?: StageExclusionZone[];
}

// ---------------------------------------------------------------------------------------------
// Seeded randomness (bit-identical to shared/src/loader.ts SeedUtility)
// ---------------------------------------------------------------------------------------------

/** FNV-1a 32-bit hash — same as SeedUtility.hashString. */
export function hashSeed(input: string): number {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Mulberry32 stream seeded like `new SeedUtility(seed)`: `next()` yields the same sequence as
 * SeedUtility.nextFloat().
 */
export function createRng(seed: string | number): Loose {
  let state = typeof seed === 'number' ? seed >>> 0 : hashSeed(String(seed));
  if (state === 0) state = 0x6d2b79f5;
  function next(): number {
    let t = (state = (state + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return {
    next,
    range(min: number, max: number): number {
      return min + (max - min) * next();
    },
    /** Uniform in [-1, 1). */
    signed(): number {
      return next() * 2 - 1;
    },
    int(minInclusive: number, maxInclusive: number): number {
      if (maxInclusive <= minInclusive) return minInclusive;
      return minInclusive + Math.floor(next() * (maxInclusive - minInclusive + 1));
    },
  };
}

/** Weighted pick over `{ weight }` entries; zero / negative weights are never chosen. */
export function weightedPick(items: Loose[], roll: number): Loose {
  let total = 0;
  for (const item of items) total += Math.max(0, Number(item.weight) || 0);
  if (total <= 0) return undefined;
  let r = roll * total;
  for (const item of items) {
    const w = Math.max(0, Number(item.weight) || 0);
    if (w <= 0) continue;
    if (r < w) return item;
    r -= w;
  }
  for (let i = items.length - 1; i >= 0; i--) {
    if ((Number(items[i].weight) || 0) > 0) return items[i];
  }
  return undefined;
}

/** Integer-hash value noise in [0, 1], smooth in `s`. */
export function valueNoise1(s: number): number {
  function h(n: number): number {
    let x = Math.imul(n | 0, 0x27d4eb2d) ^ 0x165667b1;
    x = Math.imul(x ^ (x >>> 15), 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967295;
  }
  const i = Math.floor(s);
  const f = s - i;
  const u = f * f * (3 - 2 * f);
  return h(i) * (1 - u) + h(i + 1) * u;
}

// ---------------------------------------------------------------------------------------------
// Stage layout
// ---------------------------------------------------------------------------------------------

/** Band render order, back to front. */
export function stageLayerOrder(): StageLayerName[] {
  return ['back', 'mid', 'ground', 'front'];
}

/**
 * Defaults used when a band omits `depth` / `spacing` / `scale`. Depth is world z (camera sits
 * at z = -10, fighters at z = 0); spacing is the distance between placement slots.
 */
export function defaultBandProfile(layer: string): { depth: [number, number]; spacing: number; scale: [number, number] } {
  if (layer === 'back') return { depth: [6, 9.5], spacing: 2.4, scale: [1, 1] };
  if (layer === 'mid') return { depth: [2, 4], spacing: 1.6, scale: [1, 1] };
  if (layer === 'ground') return { depth: [-0.8, 1.2], spacing: 0.8, scale: [1, 1] };
  return { depth: [-3.4, -2.4], spacing: 2.8, scale: [1, 1] };
}

/**
 * The combat arena's action areas on the z = 0 lane: Mortimer on the left, 1–3 enemy slots on
 * the right (mirrors Combat Studio's stage: player column | centre column | enemy column).
 * Foliage in the `ground` and `front` bands is kept out of them (low grass / flowers are still allowed).
 */
export function arenaActionZones(enemyCount: number): StageExclusionZone[] {
  const n = Math.max(1, Math.min(3, Math.round(enemyCount) || 1));
  const enemyXs = n === 1 ? [3.1] : n === 2 ? [1.8, 4.6] : [0.7, 3.1, 5.5];
  const zones: StageExclusionZone[] = [
    { id: 'player', label: 'Player', x: -5, halfWidth: 1.2, bands: ['ground', 'front'], allowKinds: ['grass', 'flower'], allowMaxHeight: 0.95 },
  ];
  for (let i = 0; i < n; i++) {
    zones.push({
      id: 'enemy' + (i + 1),
      label: 'Enemy ' + (i + 1),
      x: enemyXs[i] as number,
      halfWidth: 1.05,
      bands: ['ground', 'front'],
      allowKinds: ['grass', 'flower'],
      allowMaxHeight: 0.95,
    });
  }
  return zones;
}

/**
 * The preview / battle camera: it sits in front of the action lane looking down +z.
 * Shared with the renderer so exclusion zones line up with what the camera actually sees.
 */
export function stageCamera(): { z: number; y: number; viewUnits: number } {
  return { z: -10, y: 2.6, viewUnits: 15 };
}

/**
 * True when an instance of `kind` at (`x`, `z`) with `height` may not stand in `layer` because it
 * would cover an action zone. Zones live on the z = 0 lane, so they are projected to the
 * instance's depth through the (centred) camera: a foreground card blocks a fighter when it sits
 * on the camera ray towards them, not when it shares their world x.
 */
export function isExcluded(zones: Loose[], layer: string, kind: string, x: number, height: number, z?: number): boolean {
  if (!zones) return false;
  const cam = stageCamera();
  const depth = typeof z === 'number' && isFinite(z) ? z : 0;
  const k = Math.max(0.05, (depth - cam.z) / -cam.z);
  for (const zone of zones) {
    if (!zone || !Array.isArray(zone.bands) || zone.bands.indexOf(layer) < 0) continue;
    const maxH = typeof zone.allowMaxHeight === 'number' ? zone.allowMaxHeight : Infinity;
    if (Array.isArray(zone.allowKinds) && zone.allowKinds.indexOf(kind) >= 0 && height <= maxH) continue;
    const reach = Number(zone.halfWidth) * k + Math.max(0, height) * 0.25;
    if (Math.abs(x - Number(zone.x) * k) < reach) return true;
  }
  return false;
}

/**
 * Deterministically generates stage cutout instances for every band the biome defines
 * (`back`, `mid`, `ground` and, if present, `front`).
 *
 * Each band is divided into evenly spaced slots; every slot draws from its *own* seeded stream
 * (seed + biome + band + slot), so editing density or weights only adds / removes / swaps
 * individual instances instead of reshuffling the whole stage.
 *
 * Per slot: keep if roll < density → jitter x → weighted cutout pick → depth in band range →
 * height from the cutout's range × variation.scale × band.scale → skew / flip / HSV jitter →
 * card count from `cards` with yaw spread from `cardSpread` → satellites clustered around it.
 */
export function generateLayerInstances(
  config: FoliageConfig,
  biomeId: string,
  seed: string,
  options?: GenerateOptions
): StageLayerInstance[] {
  const out: StageLayerInstance[] = [];
  const biome: Loose = config && config.biomes ? (config.biomes as Loose)[biomeId] : undefined;
  if (!biome) return out;
  const opts: Loose = options || {};
  const width = Number(opts.stageWidth) > 0 ? Number(opts.stageWidth) : 28;
  const zones = Array.isArray(opts.exclusions) ? opts.exclusions : [];
  const variation: Loose = config.variation || {};
  const vScale = Math.max(0, Number(variation.scale) || 0);
  const vSkew = Math.max(0, Number(variation.skew) || 0);
  const vFlip = Math.max(0, Math.min(1, Number(variation.flipChance) || 0));
  const vJitter = Math.max(0, Math.min(1, Number(variation.jitter) || 0));
  const vHue = Math.max(0, Number(variation.hueDegrees) || 0);
  const vSat = Math.max(0, Number(variation.saturation) || 0);
  const vVal = Math.max(0, Number(variation.value) || 0);
  const vSpread = Math.max(0, Math.min(1, Number(variation.cardSpread) || 0));
  const cutoutsById: Record<string, Loose> = {};
  for (const c of config.cutouts || []) if (c && c.id) cutoutsById[c.id] = c;
  const footprints: SetPieceFootprint[] = [];
  if (Array.isArray(biome.setPieces)) for (const piece of biome.setPieces) footprints.push(...setPieceFootprints(piece));

  function roll(rng: Loose, layer: string, id: string, slot: number, x: number, z: number, heightMul: number, parentId?: string) {
    return { rng, layer, id, slot, x, z, heightMul, parentId };
  }

  function makeInstance(p: Loose, entry: Loose, band: Loose): StageLayerInstance | null {
    const rng = p.rng;
    // world objects scattered by a band (`band.objects`) stand in for a cutout of kind 'object'
    const isObject = String(entry.id).indexOf('wo:') === 0;
    const objH = Number(entry.height) > 0 ? Number(entry.height) : 1;
    const cut = isObject ? { id: entry.id, kind: 'object', height: [objH, objH], cards: [1, 1], flex: 0, trunk: 0 } : cutoutsById[entry.id];
    // Always consume the same number of rolls so a missing cutout does not shift later values.
    const rHeight = rng.next();
    const rScale = rng.signed();
    const rSkew = rng.signed();
    const rFlip = rng.next();
    const rHue = rng.signed();
    const rSat = rng.signed();
    const rVal = rng.signed();
    const rCards = rng.next();
    const rYaw = rng.signed();
    const rCardJitter = [rng.signed(), rng.signed(), rng.signed(), rng.signed()];
    const rPhase = rng.next();
    const rBandScale = rng.next();
    if (!cut) return null;
    const hr = Array.isArray(cut.height) ? cut.height : [1, 1];
    const h0 = Number(hr[0]) || 1;
    const h1 = Number(hr[1]) || h0;
    const baseHeight = h0 + (h1 - h0) * rHeight;
    const bScale = Array.isArray(band.scale) ? band.scale : [1, 1];
    const bandMul = (Number(bScale[0]) || 1) + ((Number(bScale[1]) || 1) - (Number(bScale[0]) || 1)) * rBandScale;
    const scale = Math.max(0.05, 1 + rScale * vScale);
    const height = Math.max(0.05, baseHeight * scale * bandMul * p.heightMul);
    const kind = String(cut.kind || 'bush');
    if (isExcluded(zones, p.layer, kind, p.x, height, p.z)) return null;
    // Set pieces: stand on cliff tops, never inside houses / walls or on stairs.
    const surface = footprints.length ? surfaceAt(footprints, p.x, p.z) : null;
    if (surface && surface.kind !== 'top') return null;
    const cr = Array.isArray(cut.cards) ? cut.cards : [1, 1];
    const cMin = Math.max(1, Math.round(Number(cr[0]) || 1));
    const cMax = Math.max(cMin, Math.round(Number(cr[1]) || cMin));
    const cards = Math.min(cMax, cMin + Math.floor(rCards * (cMax - cMin + 1)));
    const stacked = cut.form === 'stacked';
    const cardAngles: number[] = [];
    const cardOffsets: number[] = [];
    if (stacked) {
      // Stacked layers all face the camera (±20° at full spread), spaced evenly through stackDepth.
      const baseYaw = rYaw * vSpread * 20;
      const depthSpan = Math.max(0, Number(cut.stackDepth) || 0.6);
      for (let k = 0; k < cards; k++) {
        cardAngles.push(round3(baseYaw + (k === 0 ? 0 : (rCardJitter[k % 4] as number) * vSpread * 6)));
        cardOffsets.push(round3(cards === 1 ? 0 : -depthSpan / 2 + (depthSpan * k) / (cards - 1)));
      }
    } else {
      // Slotted cards share a centre axis and fan evenly over 180°; cardSpread adds yaw noise
      // to the whole assembly (±60° at 1) and to each card (±25° at 1).
      const baseYaw = rYaw * vSpread * 60;
      for (let k = 0; k < cards; k++) {
        const jitter = k === 0 ? 0 : (rCardJitter[k % 4] as number) * vSpread * 25;
        cardAngles.push(round3(baseYaw + (k * 180) / cards + jitter));
        cardOffsets.push(0);
      }
    }
    const inst: StageLayerInstance = {
      id: p.id,
      cutoutId: cut.id,
      layer: p.layer,
      kind,
      slot: p.slot,
      x: round3(p.x),
      z: round3(p.z),
      scale: round3(scale * p.heightMul),
      height: round3(height),
      flipped: rFlip < vFlip,
      skew: round3(rSkew * vSkew),
      hueShift: round3(rHue * vHue),
      saturation: round3(Math.max(0, 1 + rSat * vSat)),
      value: round3(Math.max(0, 1 + rVal * vVal)),
      cards,
      cardAngles,
      flex: Math.max(0, Number(cut.flex) || 0),
      trunk: Math.max(0, Math.min(1, Number(cut.trunk) || 0)),
      phase: round3(rPhase * Math.PI * 2),
      form: stacked ? 'stacked' : 'slotted',
      cardOffsets,
      y: surface ? round3(surface.y) : 0,
    };
    if (surface) inst.onPiece = surface.pieceId;
    if (p.parentId) inst.parentId = p.parentId;
    if (isObject) inst.objectId = String(entry.id).slice(3);
    return inst;
  }

  function round3(n: number): number {
    return Math.round(n * 1000) / 1000 + 0;
  }

  // a band's pick list: its cutouts plus the world objects it scatters (as `wo:<id>`)
  function bandEntries(band: Loose): Loose[] {
    const list: Loose[] = Array.isArray(band.cutouts) ? band.cutouts.slice() : [];
    if (Array.isArray(band.objects)) for (const o of band.objects) if (o && typeof o.id === 'string') list.push({ id: 'wo:' + o.id, weight: o.weight, height: o.height });
    return list;
  }

  const layers = stageLayerOrder();
  for (const layer of layers) {
    const band: Loose = biome[layer];
    if (!band || !Array.isArray(band.cutouts)) continue;
    const entries = bandEntries(band);
    const prof = defaultBandProfile(layer);
    const spacing = Number(band.spacing) > 0 ? Number(band.spacing) : prof.spacing;
    const depth = Array.isArray(band.depth) && band.depth.length === 2 ? band.depth : prof.depth;
    const d0 = Number(depth[0]);
    const d1 = Number(depth[1]);
    const density = Math.max(0, Math.min(1, Number(band.density) || 0));
    const sat = Array.isArray(band.satellites) ? band.satellites : [0, 0];
    const sMin = Math.max(0, Math.round(Number(sat[0]) || 0));
    const sMax = Math.max(sMin, Math.round(Number(sat[1]) || 0));
    const slots = Math.max(0, Math.floor(width / spacing));
    const x0 = -width / 2;
    for (let slot = 0; slot < slots; slot++) {
      const rng = createRng(seed + '|' + biomeId + '|' + layer + '|' + slot);
      const keep = rng.next() < density;
      const rX = rng.signed();
      const rZ = rng.next();
      const rPick = rng.next();
      const rSatCount = rng.next();
      if (!keep) continue;
      const entry = weightedPick(entries, rPick);
      if (!entry) continue;
      const x = x0 + (slot + 0.5) * spacing + rX * 0.5 * spacing * vJitter;
      const z = d0 + (d1 - d0) * rZ;
      const id = layer + '-' + slot;
      const primary = makeInstance(roll(rng, layer, id, slot, x, z, 1), entry, band);
      if (primary) out.push(primary);
      const count = sMin + Math.floor(rSatCount * (sMax - sMin + 1));
      for (let k = 0; k < Math.min(count, sMax); k++) {
        const srng = createRng(seed + '|' + biomeId + '|' + layer + '|' + slot + '|s' + k);
        const side = srng.next() < 0.5 ? -1 : 1;
        const sx = x + side * (0.25 + 0.55 * srng.next()) * spacing;
        const sz = z + srng.signed() * Math.max(0.2, Math.abs(d1 - d0) * 0.25);
        const sMul = 0.45 + 0.3 * srng.next();
        const sEntry = weightedPick(entries, srng.next());
        if (!sEntry) continue;
        const sat2 = makeInstance(roll(srng, layer, id + '-s' + k, slot, sx, sz, sMul, id), sEntry, band);
        if (sat2) out.push(sat2);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Set pieces: defaults, footprints, surfaces
// ---------------------------------------------------------------------------------------------

export function setPieceTypes(): string[] {
  return ['cliff', 'tallCliff', 'stairs', 'house', 'village', 'castle', 'castleWall'];
}

export function coveringTypes(): string[] {
  return ['grass', 'moss', 'snow', 'sand', 'dirt', 'stone', 'none'];
}

/** Default size / position / options for a new set piece of `type` (the editor's "Add" buttons). */
export function setPieceDefaults(type: string): Loose {
  if (type === 'cliff') return { x: -6.5, z: 4.5, width: 4, depth: 2.5, height: 1.2, covering: 'grass', stairs: 'none' };
  if (type === 'tallCliff') return { x: 9, z: 11, width: 8, depth: 3, height: 6, covering: 'grass', stairs: 'none' };
  if (type === 'stairs') return { x: 0, z: 3.5, width: 1.4, depth: 2.2, height: 1.2, facing: 'back' };
  if (type === 'house') return { x: 5.5, z: 6.5, width: 2.4, depth: 2.2, height: 1.8 };
  if (type === 'village') return { x: -4, z: 14, width: 11, depth: 5, height: 1.8, count: 4 };
  if (type === 'castle') return { x: 3, z: 22, width: 10, depth: 6, height: 3.4 };
  if (type === 'castleWall') return { x: 0, z: 11, width: 12, depth: 0.8, height: 2.6, towers: true };
  return { x: 0, z: 5, width: 2, depth: 2, height: 1 };
}

/**
 * Top edge of a cliff as [x, y] points (left → right). Mini cliffs are nearly flat with rounded
 * shoulders; tall cliffs are jagged. Deterministic per piece seed / id.
 */
export function cliffTopProfile(piece: Loose): Array<[number, number]> {
  const W = Math.max(0.2, Number(piece.width) || 1);
  const H = Math.max(0.1, Number(piece.height) || 1);
  const x0 = (Number(piece.x) || 0) - W / 2;
  const rng = createRng('cliff|' + String(piece.seed || piece.id || '') + '|' + piece.type);
  const pts: Array<[number, number]> = [];
  if (piece.type === 'tallCliff') {
    const n = Math.max(4, Math.round(W / 1.1));
    pts.push([x0, H * (0.5 + 0.15 * rng.next())]);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const peak = i % 2 === 1 ? 0.88 + 0.12 * rng.next() : 0.68 + 0.16 * rng.next();
      pts.push([x0 + W * t + rng.signed() * W * 0.03, H * peak]);
    }
    pts.push([x0 + W, H * (0.5 + 0.15 * rng.next())]);
    return pts;
  }
  const sh = Math.min(0.15, W * 0.08);
  pts.push([x0, H * 0.86], [x0 + sh, H * 0.98]);
  const n = Math.max(2, Math.round(W / 0.8));
  for (let i = 1; i < n; i++) pts.push([x0 + (W * i) / n, H * (0.97 + 0.03 * rng.next())]);
  pts.push([x0 + W - sh, H * 0.98], [x0 + W, H * 0.86]);
  return pts;
}

/**
 * Outline of a mini cliff seen from above, as [x, z] points (counter-clockwise with +z "up").
 * Not a rectangle: each side is split into ~0.9-unit segments whose joints wobble in and out,
 * and the corners are chamfered by random amounts. The side that carries stairs stays straight
 * (and keeps its stair-side corner square) so the stairs meet the wall cleanly.
 * Deterministic per piece seed / id.
 */
export function cliffOutline(piece: Loose): Array<[number, number]> {
  const W = Math.max(0.2, Number(piece.width) || 1);
  const D = Math.max(0.2, Number(piece.depth) || 1);
  const x = Number(piece.x) || 0;
  const z = Number(piece.z) || 0;
  const rng = createRng('outline|' + String(piece.seed || piece.id || ''));
  const stairs = String(piece.stairs || 'none');
  const x0 = x - W / 2;
  const x1 = x + W / 2;
  const z0 = z - D / 2;
  const z1 = z + D / 2;
  const amp = Math.min(0.38, Math.min(W, D) * 0.15);
  const corners: Array<[number, number]> = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  // sides: front (z0), right (x1), back (z1), left (x0)
  const straight = [stairs === 'front', stairs === 'right', false, stairs === 'left'];
  const maxCh = Math.min(W, D) * 0.36;
  const chamfer = corners.map(() => maxCh * (0.25 + 0.75 * rng.next()));
  if (stairs === 'left') chamfer[0] = 0;
  if (stairs === 'right') chamfer[1] = 0;
  if (stairs === 'front') { chamfer[0] = Math.min(chamfer[0] as number, W * 0.2); chamfer[1] = Math.min(chamfer[1] as number, W * 0.2); }
  const pts: Array<[number, number]> = [];
  function push(p: [number, number]): void {
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(last[0] - p[0], last[1] - p[1]) > 1e-6) pts.push(p);
  }
  for (let i = 0; i < 4; i++) {
    const A = corners[i] as [number, number];
    const B = corners[(i + 1) % 4] as [number, number];
    const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const dx = (B[0] - A[0]) / len;
    const dz = (B[1] - A[1]) / len;
    const ox = dz; // outward normal (right of travel for a counter-clockwise outline)
    const oz = -dx;
    const a = chamfer[i] as number;
    const b = chamfer[(i + 1) % 4] as number;
    const span = len - a - b;
    push([A[0] + dx * a, A[1] + dz * a]);
    const k = Math.max(1, Math.round(span / 0.8));
    for (let j = 1; j < k; j++) {
      const t = a + (span * j) / k;
      const o = straight[i] ? 0 : rng.signed() * amp;
      push([A[0] + dx * t + ox * o, A[1] + dz * t + oz * o]);
    }
    push([B[0] - dx * b, B[1] - dz * b]);
  }
  const first = pts[0] as [number, number];
  const last = pts[pts.length - 1] as [number, number];
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-6) pts.pop();
  return pts;
}

/** Even-odd point-in-polygon test for [x, z] outlines. */
export function pointInPolygon(poly: Array<[number, number]>, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as [number, number];
    const b = poly[j] as [number, number];
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** The stairs piece a cliff's `stairs` option attaches (or null). */
export function attachedStairs(cliff: Loose): Loose {
  const side = cliff && cliff.stairs;
  if (!side || side === 'none' || (cliff.type !== 'cliff' && cliff.type !== 'tallCliff')) return null;
  const W = Math.max(0.2, Number(cliff.width) || 1);
  const D = Math.max(0.2, Number(cliff.depth) || 1);
  const H = Math.max(0.1, Number(cliff.height) || 1);
  const run = Math.max(0.6, H * 1.15);
  const across = Math.max(0.6, Math.min(1.4, W * 0.45, side === 'front' ? W : D));
  const base = { id: String(cliff.id) + '_stairs', type: 'stairs', width: across, depth: run, height: H, color: cliff.accent };
  const zFront = (Number(cliff.z) || 0) - D / 2;
  if (side === 'front') return Object.assign(base, { x: Number(cliff.x) || 0, z: zFront - run / 2, facing: 'back' });
  if (side === 'left') return Object.assign(base, { x: (Number(cliff.x) || 0) - W / 2 - run / 2, z: zFront + across / 2, facing: 'right' });
  if (side === 'right') return Object.assign(base, { x: (Number(cliff.x) || 0) + W / 2 + run / 2, z: zFront + across / 2, facing: 'left' });
  return null;
}

/** Houses of a village: deterministic layout inside the village's width × depth area. */
export function villageLayout(piece: Loose): Loose[] {
  const W = Math.max(1, Number(piece.width) || 8);
  const D = Math.max(1, Number(piece.depth) || 4);
  const H = Math.max(0.5, Number(piece.height) || 1.8);
  const n = Math.max(1, Math.min(12, Math.round(Number(piece.count) || 4)));
  const rng = createRng('village|' + String(piece.seed || piece.id || ''));
  const walls = ['#f3e3c3', '#f6d5d5', '#d7e8f3', '#dcefd6', '#efe1f6', '#fbe7b5'];
  const roofs = ['#c8553d', '#4f7cac', '#8a5a44', '#5b8c5a', '#a05195', '#d08a2e'];
  const rows = D > 3.5 && n > 3 ? 2 : 1;
  const perRow = Math.ceil(n / rows);
  const houses: Loose[] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / perRow);
    const col = i % perRow;
    const cellW = W / perRow;
    const hw = Math.min(cellW * 0.8, 1.7 + rng.next() * 0.9);
    const hd = Math.min((D / rows) * 0.8, 1.5 + rng.next() * 0.7);
    const x = (Number(piece.x) || 0) - W / 2 + cellW * (col + 0.5) + (row % 2 ? cellW * 0.25 : 0) + rng.signed() * cellW * 0.08;
    const z = (Number(piece.z) || 0) - D / 2 + (D / rows) * (row + 0.5) + rng.signed() * 0.2;
    houses.push({
      id: String(piece.id) + '_h' + i, type: 'house', x, z, width: hw, depth: hd,
      height: H * (0.8 + rng.next() * 0.4),
      color: walls[Math.floor(rng.next() * walls.length)], accent: piece.accent || roofs[Math.floor(rng.next() * roofs.length)],
      seed: String(piece.seed || piece.id) + i,
    });
  }
  return houses;
}

/** Where a set piece carries foliage / props ('top'), blocks them ('block') or is stairs. */
export function setPieceFootprints(piece: Loose): SetPieceFootprint[] {
  if (!piece || typeof piece !== 'object') return [];
  const x = Number(piece.x) || 0;
  const z = Number(piece.z) || 0;
  const W = Math.max(0.05, Number(piece.width) || 0);
  const D = Math.max(0.05, Number(piece.depth) || 0);
  const base = typeof piece.y === 'number' && isFinite(piece.y) ? piece.y : 0;
  const id = String(piece.id || piece.type || 'piece');
  const rect = (kind: 'top' | 'stairs' | 'block', w: number, d: number, cx: number, cz: number): SetPieceFootprint => ({ pieceId: id, kind, x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2 });
  const flatTop = (h: number): SetPieceFootprint => {
    const fp = rect('top', W, D, x, z);
    fp.poly = [[fp.x0, fp.z0], [fp.x1, fp.z0], [fp.x1, fp.z1], [fp.x0, fp.z1]];
    fp.height = base + h;
    return fp;
  };
  if (piece.type === 'cliff') {
    const outline = cliffOutline(piece);
    const fp: SetPieceFootprint = { pieceId: id, kind: 'top', x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity, poly: outline, height: base + Math.max(0.1, Number(piece.height) || 1) };
    for (const p of outline) {
      fp.x0 = Math.min(fp.x0, p[0]); fp.x1 = Math.max(fp.x1, p[0]);
      fp.z0 = Math.min(fp.z0, p[1]); fp.z1 = Math.max(fp.z1, p[1]);
    }
    const stairs = attachedStairs(piece);
    return stairs ? [fp].concat(setPieceFootprints(Object.assign(stairs, { y: base }))) : [fp];
  }
  if (piece.type === 'tallCliff') {
    const top: SetPieceFootprint = Object.assign(rect('top', W, D, x, z), { top: cliffTopProfile(piece).map((p) => [p[0], p[1] + base] as [number, number]) });
    const stairs = attachedStairs(piece);
    return stairs ? [top].concat(setPieceFootprints(Object.assign(stairs, { y: base }))) : [top];
  }
  if (piece.type === 'stairs') {
    const along = piece.facing === 'left' || piece.facing === 'right';
    const fp = along ? rect('stairs', D, W, x, z) : rect('stairs', W, D, x, z);
    return [Object.assign(fp, { facing: piece.facing || 'back', steps: Math.max(2, Math.round((Number(piece.height) || 1) / 0.28)), height: Number(piece.height) || 1, base })];
  }
  if (piece.type === 'slab') return [flatTop(Math.max(0.02, Number(piece.height) || 1))];
  if (piece.type === 'box') return [piece.walkable ? flatTop(Math.max(0.02, Number(piece.height) || 1)) : rect('block', W, D, x, z)];
  if (piece.type === 'ladder') return [];
  if (piece.type === 'village') return villageLayout(piece).map((h) => rect('block', h.width, h.depth, h.x, h.z));
  if (piece.type === 'castleWall' && piece.towers) {
    const t = Math.max(0.9, D * 1.6);
    return [rect('block', W, D, x, z), rect('block', t, t, x - W / 2, z), rect('block', t, t, x + W / 2, z)];
  }
  return [rect('block', W, D, x, z)];
}

/**
 * What stands at (x, z): null = bare floor; otherwise the surface height and what it is.
 * Blocks win over tops; overlapping tops take the highest.
 */
export function surfaceAt(footprints: SetPieceFootprint[], x: number, z: number): { y: number; kind: string; pieceId: string } | null {
  let best: { y: number; kind: string; pieceId: string } | null = null;
  for (const f of footprints) {
    if (x < f.x0 || x > f.x1 || z < f.z0 || z > f.z1) continue;
    if (f.kind === 'block') return { y: 0, kind: 'block', pieceId: f.pieceId };
    let y = 0;
    if (f.kind === 'top' && f.poly) {
      if (!pointInPolygon(f.poly, x, z)) continue;
      y = f.height || 0;
    } else if (f.kind === 'top' && f.top && f.top.length) {
      const pts = f.top;
      y = (pts[0] as [number, number])[1];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i] as [number, number];
        const b = pts[i + 1] as [number, number];
        if (x >= a[0] && x <= b[0]) {
          y = a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0] || 1);
          break;
        }
        if (x > b[0]) y = b[1];
      }
    } else if (f.kind === 'stairs') {
      const n = f.steps || 4;
      const run = f.facing === 'right' ? (x - f.x0) / (f.x1 - f.x0) : f.facing === 'left' ? (f.x1 - x) / (f.x1 - f.x0) : (z - f.z0) / (f.z1 - f.z0);
      y = (f.base || 0) + ((Math.min(n - 1, Math.floor(Math.max(0, run) * n)) + 1) * (f.height || 1)) / n;
    }
    if (!best || y > best.y) best = { y, kind: f.kind, pieceId: f.pieceId };
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Floor
// ---------------------------------------------------------------------------------------------

export function floorTextures(): string[] {
  return ['grass', 'dirt', 'sand', 'snow', 'stone', 'cobble', 'boards', 'checker', 'ash', 'none'];
}

/** The floor a biome gets when it does not define one (chosen from the biome id). */
export function defaultFloor(biomeId: string): { texture: string; color: string; accent: string; scale: number; detail: number } {
  const id = String(biomeId || '');
  if (id.indexOf('desert') >= 0) return { texture: 'sand', color: '#E0B274', accent: '#C99556', scale: 1, detail: 0.6 };
  if (id.indexOf('fire') >= 0 || id.indexOf('volcan') >= 0) return { texture: 'ash', color: '#5B3B33', accent: '#FF7A3A', scale: 1, detail: 0.6 };
  if (id.indexOf('tundra') >= 0 || id.indexOf('snow') >= 0 || id.indexOf('ice') >= 0) return { texture: 'snow', color: '#E4EDF4', accent: '#B9CFE0', scale: 1, detail: 0.6 };
  return { texture: 'grass', color: '#7FA656', accent: '#5D8A3C', scale: 1, detail: 0.6 };
}

/** The biome's floor with defaults filled in. */
export function resolveFloor(config: FoliageConfig, biomeId: string): { texture: string; color: string; accent: string; scale: number; detail: number } {
  const base = defaultFloor(biomeId);
  const biome: Loose = config && config.biomes ? (config.biomes as Loose)[biomeId] : undefined;
  const f: Loose = biome && biome.floor && typeof biome.floor === 'object' ? biome.floor : {};
  return {
    texture: typeof f.texture === 'string' ? f.texture : base.texture,
    color: isHexColor(f.color) ? f.color : base.color,
    accent: isHexColor(f.accent) ? f.accent : base.accent,
    scale: typeof f.scale === 'number' && f.scale > 0 ? f.scale : base.scale,
    detail: typeof f.detail === 'number' ? Math.max(0, Math.min(1, f.detail)) : base.detail,
  };
}

// ---------------------------------------------------------------------------------------------
// Cardboard bend (wind + cursor response)
// ---------------------------------------------------------------------------------------------

/** Engine defaults for `bend` — tuned towards stiff card rather than rubber. */
export function defaultBend(): { stiffness: number; damping: number; hinge: number; windResponse: number; cursorResponse: number; maxBend: number } {
  return { stiffness: 160, damping: 0.75, hinge: 0.8, windResponse: 1, cursorResponse: 1, maxBend: 25 };
}

export function resolveBend(config: FoliageConfig): { stiffness: number; damping: number; hinge: number; windResponse: number; cursorResponse: number; maxBend: number } {
  const d = defaultBend();
  const b: Loose = config && (config as Loose).bend && typeof (config as Loose).bend === 'object' ? (config as Loose).bend : {};
  function pick(key: string, min: number, max: number): number {
    const v = b[key];
    return typeof v === 'number' && isFinite(v) ? Math.max(min, Math.min(max, v)) : (d as Loose)[key];
  }
  return {
    stiffness: pick('stiffness', 1, 1000),
    damping: pick('damping', 0, 3),
    hinge: pick('hinge', 0, 1),
    windResponse: pick('windResponse', 0, 5),
    cursorResponse: pick('cursorResponse', 0, 5),
    maxBend: pick('maxBend', 0, 89),
  };
}

/**
 * Fraction of the tip displacement at height v (0 = base, 1 = tip) of a card with a crease at
 * `trunk`. Every card pivots a little on its slotted base (25 %); above the crease the rest is a
 * smooth quadratic curve (hinge 0, rubbery) or a straight rigid panel folding at the crease
 * (hinge 1, cardboard). Always 0 at the base and 1 at the tip.
 */
export function bendProfile(v: number, trunk: number, hinge: number): number {
  const t = Math.max(0, Math.min(0.95, Number(trunk) || 0));
  const h = Math.max(0, Math.min(1, Number(hinge) || 0));
  const vv = Math.max(0, Math.min(1, v));
  const above = vv <= t ? 0 : (vv - t) / (1 - t);
  const s = h * above + (1 - h) * above * above;
  return 0.25 * vv + 0.75 * s;
}

/**
 * Advances a damped spring { pos, vel } towards `target` by dt seconds (sub-stepped so stiff
 * springs stay stable). damping is the ratio: 1 = critically damped (no overshoot).
 */
export function stepSpring(state: Loose, target: number, dt: number, stiffness: number, damping: number): Loose {
  const k = Math.max(0, Number(stiffness) || 0);
  const c = 2 * Math.max(0, Number(damping) || 0) * Math.sqrt(k);
  let remaining = Math.max(0, Math.min(0.25, Number(dt) || 0));
  while (remaining > 1e-9) {
    const h = Math.min(remaining, 1 / 240);
    state.vel += ((target - state.pos) * k - state.vel * c) * h;
    state.pos += state.vel * h;
    remaining -= h;
  }
  return state;
}

/** Clamps a tip displacement (per unit height) to the bend limit in degrees. */
export function clampBend(offset: number, maxBendDeg: number): number {
  const lim = Math.tan((Math.max(0, Math.min(89, Number(maxBendDeg) || 0)) * Math.PI) / 180);
  return Math.max(-lim, Math.min(lim, offset));
}

// ---------------------------------------------------------------------------------------------
// Wind
// ---------------------------------------------------------------------------------------------

/**
 * Samples wind sway + gust displacement for a card at time `timeSec` with flexibility `flex`.
 *
 * amount = flex × ( strength × (0.4 + 0.6 × sway)  +  gustStrength × gust )
 *   sway ∈ [-1, 1]: two layered sines at `speed`, phase-shifted by position so neighbours differ;
 *   gust ∈ [0, 1]:  squared value noise travelling along the wind at `speed`, with spatial
 *                   frequency `gustScale` (small = broad gust fronts sweeping across the stage).
 * The result is projected on the normalised `direction` ([x, z] on the ground plane), so
 * |offset| ≤ flex × (strength + gustStrength).
 */
export function sampleWindOffset(
  wind: FoliageWindConfig,
  timeSec: number,
  flex: number,
  x?: number,
  phase?: number
): WindSample {
  const w: Loose = wind || {};
  const dir = Array.isArray(w.direction) ? w.direction : [1, 0];
  let ux = Number(dir[0]) || 0;
  let uy = Number(dir[1]) || 0;
  const len = Math.hypot(ux, uy);
  if (len < 1e-6) {
    ux = 1;
    uy = 0;
  } else {
    ux /= len;
    uy /= len;
  }
  const f = Math.max(0, Number(flex) || 0);
  const strength = Math.max(0, Number(w.strength) || 0);
  const speed = Math.max(0, Number(w.speed) || 0);
  const gustScale = Math.max(0, Number(w.gustScale) || 0);
  const gustStrength = Math.max(0, Number(w.gustStrength) || 0);
  const t = Number(timeSec) || 0;
  const px = Number(x) || 0;
  const ph = (Number(phase) || 0) + px * 0.9;
  const sway = 0.7 * Math.sin(t * speed * 2 + ph) + 0.3 * Math.sin(t * speed * 3.7 + ph * 1.9 + 1.3);
  const g = valueNoise1(px * gustScale * 6 - t * speed * 0.45 + 17.31);
  const gust = g * g;
  const amount = f * (strength * (0.4 + 0.6 * sway) + gustStrength * gust);
  const offsetX = ux * amount + 0;
  const offsetY = uy * amount + 0;
  const tiltDeg = (Math.atan(offsetX) * 180) / Math.PI + 0;
  return { offsetX, offsetY, tiltDeg };
}

// ---------------------------------------------------------------------------------------------
// Epoch look
// ---------------------------------------------------------------------------------------------

/**
 * Resolves the effective EpochLook for a biome + epoch pair (never mutates `config`):
 *  - `overlay.amount` is multiplied by the biome's `overlayScale` (default 1);
 *  - if the biome's `overlayOverride.epochs` contains the epoch, its `type` and `amount`
 *    replace the overlay (the override amount is absolute, not scaled).
 * Returns undefined for an unknown epoch. An unknown biome yields the unmodified look.
 */
export function resolveEpochLook(
  config: FoliageConfig,
  biomeId: string,
  epochId: string
): FoliageEpochLook | undefined {
  const base: Loose = config && config.epochLooks ? (config.epochLooks as Loose)[epochId] : undefined;
  if (!base) return undefined;
  const look: Loose = JSON.parse(JSON.stringify(base));
  if (!look.overlay || typeof look.overlay !== 'object') look.overlay = { type: 'none', amount: 0 };
  const biome: Loose = config.biomes ? (config.biomes as Loose)[biomeId] : undefined;
  if (!biome) return look;
  const scale = typeof biome.overlayScale === 'number' && isFinite(biome.overlayScale) ? biome.overlayScale : 1;
  look.overlay.amount = Math.max(0, (Number(look.overlay.amount) || 0) * scale);
  const ov = biome.overlayOverride;
  if (ov && Array.isArray(ov.epochs) && ov.epochs.indexOf(epochId) >= 0) {
    look.overlay = { type: String(ov.type), amount: Math.max(0, Number(ov.amount) || 0) };
  }
  return look;
}

// ---------------------------------------------------------------------------------------------
// Colour helpers (used by the cardboard renderer; pure so they can be unit-tested)
// ---------------------------------------------------------------------------------------------

export function isHexColor(value: unknown): boolean {
  return typeof value === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value);
}

/** '#RGB' / '#RRGGBB' / '#RRGGBBAA' → [r, g, b] in 0..255 (alpha ignored); grey for bad input. */
export function hexToRgb(hex: string): [number, number, number] {
  if (!isHexColor(hex)) return [128, 128, 128];
  let h = hex.slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rgbToHex(rgb: number[]): string {
  return (
    '#' +
    rgb
      .slice(0, 3)
      .map((v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0))).toString(16).padStart(2, '0'))
      .join('')
  );
}

/** [r, g, b] 0..255 → [h 0..360, s 0..1, v 0..1]. */
export function rgbToHsv(rgb: number[]): [number, number, number] {
  const r = (rgb[0] as number) / 255;
  const g = (rgb[1] as number) / 255;
  const b = (rgb[2] as number) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

export function hsvToRgb(hsv: number[]): [number, number, number] {
  const h = ((((hsv[0] as number) % 360) + 360) % 360) / 60;
  const s = Math.max(0, Math.min(1, hsv[1] as number));
  const v = Math.max(0, Math.min(1, hsv[2] as number));
  const c = v * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = v - c;
  const i = Math.floor(h);
  const table = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ];
  const row = table[i % 6] as number[];
  return [((row[0] as number) + m) * 255, ((row[1] as number) + m) * 255, ((row[2] as number) + m) * 255];
}

/**
 * Paints a base colour the way the foliage shader does: multiply by the epoch tint, then shift
 * hue (degrees) and scale saturation / value (multipliers). Returns '#rrggbb'.
 */
export function shadeColor(baseHex: string, tintHex: string, hueShift: number, satMul: number, valMul: number): string {
  const b = hexToRgb(baseHex);
  const t = isHexColor(tintHex) ? hexToRgb(tintHex) : [255, 255, 255];
  const tinted = [((b[0] as number) * (t[0] as number)) / 255, ((b[1] as number) * (t[1] as number)) / 255, ((b[2] as number) * (t[2] as number)) / 255];
  const hsv = rgbToHsv(tinted);
  return rgbToHex(hsvToRgb([hsv[0] + (Number(hueShift) || 0), hsv[1] * (isFinite(satMul) ? satMul : 1), hsv[2] * (isFinite(valMul) ? valMul : 1)]));
}

/** Linear blend of two hex colours (t = 0 → a, 1 → b). */
export function mixColor(aHex: string, bHex: string, t: number): string {
  const a = hexToRgb(aHex);
  const b = hexToRgb(bHex);
  const k = Math.max(0, Math.min(1, Number(t) || 0));
  return rgbToHex([0, 1, 2].map((i) => (a[i] as number) + ((b[i] as number) - (a[i] as number)) * k));
}

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

/** Overlay types the renderer / Unity shader understand ('none' disables the overlay). */
export function knownOverlayTypes(): string[] {
  return ['none', 'moss', 'snow', 'circuits'];
}

/** Cutout kinds the preview knows how to draw. */
export function knownCutoutKinds(): string[] {
  return ['tree', 'bush', 'rock', 'grass', 'flower'];
}

/** Silhouette modes the renderer / Unity shader understand. */
export function knownSilhouetteModes(): string[] {
  return ['none', 'rough', 'soft', 'quantize'];
}

/**
 * Full structural, range and cross-reference validation of `foliage.json`.
 * Every problem carries a dotted JSON path so editors can show it next to the right control.
 */
export function validateFoliageConfig(config: FoliageConfig): FoliageValidationResult {
  const issues: FoliageIssue[] = [];
  function err(p: string, message: string): void {
    issues.push({ path: p, message, severity: 'error' });
  }
  function warn(p: string, message: string): void {
    issues.push({ path: p, message, severity: 'warning' });
  }
  function isObj(v: unknown): boolean {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }
  function num(obj: Loose, key: string, p: string, min: number, max: number, opts?: Loose): void {
    const v = obj ? obj[key] : undefined;
    const at = p ? p + '.' + key : key;
    if (v === undefined && opts && opts.optional) return;
    if (typeof v !== 'number' || !isFinite(v)) {
      err(at, 'must be a number');
      return;
    }
    if (opts && opts.integer && Math.round(v) !== v) err(at, 'must be a whole number');
    if (v < min || v > max) err(at, 'must be between ' + min + ' and ' + max + ' (got ' + v + ')');
  }
  function color(obj: Loose, key: string, p: string): void {
    const v = obj ? obj[key] : undefined;
    if (!isHexColor(v)) err(p + '.' + key, 'must be a hex colour like #A1B2C3');
  }
  function range(obj: Loose, key: string, p: string, min: number, max: number, opts?: Loose): void {
    const v = obj ? obj[key] : undefined;
    const at = p + '.' + key;
    if (v === undefined && opts && opts.optional) return;
    if (!Array.isArray(v) || v.length !== 2) {
      err(at, 'must be a [min, max] pair');
      return;
    }
    for (let i = 0; i < 2; i++) {
      const n = v[i];
      if (typeof n !== 'number' || !isFinite(n)) {
        err(at + '[' + i + ']', 'must be a number');
        return;
      }
      if (opts && opts.integer && Math.round(n) !== n) err(at + '[' + i + ']', 'must be a whole number');
      if (n < min || n > max) err(at + '[' + i + ']', 'must be between ' + min + ' and ' + max + ' (got ' + n + ')');
    }
    if ((v[0] as number) > (v[1] as number)) err(at, 'min (' + v[0] + ') must not exceed max (' + v[1] + ')');
  }

  const c: Loose = config;
  if (!isObj(c)) {
    err('', 'FoliageConfig must be an object.');
    return finish();
  }

  num(c, 'cardTilt', '', 0, 89);

  // wind
  if (!isObj(c.wind)) err('wind', 'must be an object');
  else {
    const d = c.wind.direction;
    if (!Array.isArray(d) || d.length !== 2 || d.some((n: unknown) => typeof n !== 'number' || !isFinite(n as number))) {
      err('wind.direction', 'must be an [x, z] pair of numbers');
    } else if (Math.hypot(d[0], d[1]) < 1e-6) err('wind.direction', 'must not be the zero vector');
    num(c.wind, 'strength', 'wind', 0, 2);
    num(c.wind, 'speed', 'wind', 0, 20);
    num(c.wind, 'gustScale', 'wind', 0, 5);
    num(c.wind, 'gustStrength', 'wind', 0, 2);
  }

  // interaction
  if (!isObj(c.interaction)) err('interaction', 'must be an object');
  else {
    num(c.interaction, 'radius', 'interaction', 0, 20);
    num(c.interaction, 'strength', 'interaction', 0, 5);
  }

  // variation
  if (!isObj(c.variation)) err('variation', 'must be an object');
  else {
    num(c.variation, 'hueDegrees', 'variation', 0, 180);
    num(c.variation, 'saturation', 'variation', 0, 1);
    num(c.variation, 'value', 'variation', 0, 1);
    num(c.variation, 'scale', 'variation', 0, 0.95);
    num(c.variation, 'skew', 'variation', 0, 1);
    num(c.variation, 'flipChance', 'variation', 0, 1);
    num(c.variation, 'jitter', 'variation', 0, 1);
    num(c.variation, 'cardSpread', 'variation', 0, 1);
  }

  // bend (optional)
  if (c.bend !== undefined) {
    if (!isObj(c.bend)) err('bend', 'must be an object');
    else {
      num(c.bend, 'stiffness', 'bend', 1, 1000, { optional: true });
      num(c.bend, 'damping', 'bend', 0, 3, { optional: true });
      num(c.bend, 'hinge', 'bend', 0, 1, { optional: true });
      num(c.bend, 'windResponse', 'bend', 0, 5, { optional: true });
      num(c.bend, 'cursorResponse', 'bend', 0, 5, { optional: true });
      num(c.bend, 'maxBend', 'bend', 0, 89, { optional: true });
    }
  }

  // cutouts
  const cutoutIds: Record<string, boolean> = {};
  if (!Array.isArray(c.cutouts)) err('cutouts', 'must be an array');
  else {
    if (c.cutouts.length === 0) err('cutouts', 'must define at least one cutout');
    c.cutouts.forEach((cut: Loose, i: number) => {
      const p = 'cutouts[' + i + ']';
      if (!isObj(cut)) {
        err(p, 'must be an object');
        return;
      }
      if (typeof cut.id !== 'string' || !cut.id.trim()) err(p + '.id', 'must be a non-empty string');
      else if (cutoutIds[cut.id]) err(p + '.id', 'duplicate cutout id "' + cut.id + '"');
      else cutoutIds[cut.id] = true;
      if (typeof cut.sprite !== 'string' || !cut.sprite.trim()) err(p + '.sprite', 'must be a non-empty sprite path');
      if (typeof cut.kind !== 'string' || !cut.kind.trim()) err(p + '.kind', 'must be a non-empty string');
      else if (knownCutoutKinds().indexOf(cut.kind) < 0) warn(p + '.kind', 'unknown kind "' + cut.kind + '" (preview treats it as a bush)');
      range(cut, 'height', p, 0.01, 100);
      range(cut, 'cards', p, 1, 8, { integer: true });
      num(cut, 'flex', p, 0, 2);
      num(cut, 'trunk', p, 0, 1);
      if (cut.form !== undefined && cut.form !== 'slotted' && cut.form !== 'stacked') err(p + '.form', 'must be "slotted" or "stacked"');
      num(cut, 'stackDepth', p, 0, 10, { optional: true });
      if (cut.face !== undefined && typeof cut.face !== 'boolean') err(p + '.face', 'must be true or false');
      if (cut.origin !== undefined && cut.origin !== 'master' && cut.origin !== 'playground') err(p + '.origin', 'must be "master" or "playground"');
    });
  }

  // epoch looks
  const epochIds: Record<string, boolean> = {};
  if (!isObj(c.epochLooks)) err('epochLooks', 'must be an object keyed by epoch id');
  else {
    const keys = Object.keys(c.epochLooks);
    if (keys.length === 0) err('epochLooks', 'must define at least one epoch look');
    for (const id of keys) {
      epochIds[id] = true;
      const p = 'epochLooks.' + id;
      const look = c.epochLooks[id];
      if (!isObj(look)) {
        err(p, 'must be an object');
        continue;
      }
      color(look, 'plantTint', p);
      color(look, 'rockTint', p);
      num(look, 'hueShift', p, -180, 180);
      num(look, 'saturation', p, 0, 4);
      num(look, 'value', p, 0, 4);
      if (!isObj(look.overlay)) err(p + '.overlay', 'must be an object with type and amount');
      else {
        if (typeof look.overlay.type !== 'string') err(p + '.overlay.type', 'must be a string');
        else if (knownOverlayTypes().indexOf(look.overlay.type) < 0) warn(p + '.overlay.type', 'unknown overlay "' + look.overlay.type + '" (expected ' + knownOverlayTypes().join(', ') + ')');
        num(look.overlay, 'amount', p + '.overlay', 0, 1);
      }
      if (!isObj(look.silhouette)) err(p + '.silhouette', 'must be an object with mode and amount');
      else {
        if (typeof look.silhouette.mode !== 'string') err(p + '.silhouette.mode', 'must be a string');
        else if (knownSilhouetteModes().indexOf(look.silhouette.mode) < 0) warn(p + '.silhouette.mode', 'unknown silhouette mode "' + look.silhouette.mode + '" (expected ' + knownSilhouetteModes().join(', ') + ')');
        num(look.silhouette, 'amount', p + '.silhouette', 0, 1);
      }
      if (!isObj(look.rim)) err(p + '.rim', 'must be an object with color, width and emission');
      else {
        color(look.rim, 'color', p + '.rim');
        num(look.rim, 'width', p + '.rim', 0, 0.5);
        num(look.rim, 'emission', p + '.rim', 0, 10);
      }
      color(look, 'mossColor', p);
      color(look, 'snowColor', p);
      color(look, 'circuitColor', p);
      num(look, 'overlayEmission', p, 0, 10);
    }
  }

  // biomes
  const used: Record<string, boolean> = {};
  if (!isObj(c.biomes)) err('biomes', 'must be an object keyed by biome id');
  else {
    const keys = Object.keys(c.biomes);
    if (keys.length === 0) err('biomes', 'must define at least one biome');
    for (const id of keys) {
      const p = 'biomes.' + id;
      const biome = c.biomes[id];
      if (!isObj(biome)) {
        err(p, 'must be an object');
        continue;
      }
      for (const layer of stageLayerOrder()) {
        const band = biome[layer];
        const bp = p + '.' + layer;
        if (band === undefined) {
          if (layer !== 'front') err(bp, 'band is required');
          continue;
        }
        if (!isObj(band)) {
          err(bp, 'must be an object');
          continue;
        }
        num(band, 'density', bp, 0, 1);
        range(band, 'satellites', bp, 0, 12, { integer: true });
        range(band, 'scale', bp, 0.05, 10, { optional: true });
        range(band, 'depth', bp, -9.5, 60, { optional: true });
        num(band, 'spacing', bp, 0.1, 50, { optional: true });
        if (!Array.isArray(band.cutouts)) {
          err(bp + '.cutouts', 'must be an array of { id, weight }');
          continue;
        }
        if (band.cutouts.length === 0) warn(bp + '.cutouts', 'band has no cutouts and will stay empty');
        const seen: Record<string, boolean> = {};
        let total = 0;
        band.cutouts.forEach((entry: Loose, i: number) => {
          const ep = bp + '.cutouts[' + i + ']';
          if (!isObj(entry)) {
            err(ep, 'must be an object with id and weight');
            return;
          }
          if (typeof entry.id !== 'string' || !entry.id) err(ep + '.id', 'must be a cutout id');
          else {
            if (Array.isArray(c.cutouts) && !cutoutIds[entry.id]) err(ep + '.id', 'unknown cutout "' + entry.id + '"');
            if (seen[entry.id]) warn(ep + '.id', 'cutout "' + entry.id + '" is listed twice in this band');
            seen[entry.id] = true;
            used[entry.id] = true;
          }
          num(entry, 'weight', ep, 0, 1000);
          if (typeof entry.weight === 'number' && isFinite(entry.weight) && entry.weight > 0) total += entry.weight;
        });
        if (band.cutouts.length > 0 && total <= 0) err(bp + '.cutouts', 'at least one cutout needs a weight above 0');
        if (band.objects !== undefined) {
          if (!Array.isArray(band.objects)) err(bp + '.objects', 'must be an array of { id, weight } (world objects)');
          else band.objects.forEach((o: Loose, i: number) => {
            const op = bp + '.objects[' + i + ']';
            if (!isObj(o)) {
              err(op, 'must be an object with id and weight');
              return;
            }
            if (typeof o.id !== 'string' || !/^[a-z0-9][a-z0-9_]*$/.test(o.id)) err(op + '.id', 'must be a world-object id');
            num(o, 'weight', op, 0, 1000);
            num(o, 'height', op, 0.05, 40, { optional: true });
          });
        }
      }
      num(biome, 'overlayScale', p, 0, 4);
      if (biome.floor !== undefined) {
        const fp = p + '.floor';
        const fl = biome.floor;
        if (!isObj(fl)) err(fp, 'must be an object');
        else {
          if (fl.texture !== undefined && typeof fl.texture !== 'string') err(fp + '.texture', 'must be a string');
          else if (fl.texture !== undefined && floorTextures().indexOf(fl.texture) < 0) warn(fp + '.texture', 'unknown floor texture "' + fl.texture + '" (expected ' + floorTextures().join(', ') + ')');
          if (fl.color !== undefined) color(fl, 'color', fp);
          if (fl.accent !== undefined) color(fl, 'accent', fp);
          num(fl, 'scale', fp, 0.1, 10, { optional: true });
          num(fl, 'detail', fp, 0, 1, { optional: true });
        }
      }
      if (biome.setPieces !== undefined) {
        const sp = p + '.setPieces';
        if (!Array.isArray(biome.setPieces)) err(sp, 'must be an array');
        else {
          const pieceIds: Record<string, boolean> = {};
          biome.setPieces.forEach((piece: Loose, i: number) => {
            const pp = sp + '[' + i + ']';
            if (!isObj(piece)) {
              err(pp, 'must be an object');
              return;
            }
            if (typeof piece.id !== 'string' || !piece.id.trim()) err(pp + '.id', 'must be a non-empty string');
            else if (pieceIds[piece.id]) err(pp + '.id', 'duplicate set piece id "' + piece.id + '"');
            else pieceIds[piece.id] = true;
            if (setPieceTypes().indexOf(piece.type) < 0) err(pp + '.type', 'unknown set piece type "' + String(piece.type) + '" (expected ' + setPieceTypes().join(', ') + ')');
            num(piece, 'x', pp, -100, 100);
            num(piece, 'z', pp, -9, 100);
            num(piece, 'width', pp, 0.2, 80);
            num(piece, 'depth', pp, 0.2, 60);
            num(piece, 'height', pp, 0.1, 40);
            if (piece.covering !== undefined && coveringTypes().indexOf(piece.covering) < 0) warn(pp + '.covering', 'unknown covering "' + String(piece.covering) + '" (expected ' + coveringTypes().join(', ') + ')');
            if (piece.stairs !== undefined && ['none', 'front', 'left', 'right'].indexOf(piece.stairs) < 0) err(pp + '.stairs', 'must be none, front, left or right');
            if (piece.facing !== undefined && ['back', 'left', 'right'].indexOf(piece.facing) < 0) err(pp + '.facing', 'must be back, left or right');
            if (piece.color !== undefined) color(piece, 'color', pp);
            if (piece.accent !== undefined) color(piece, 'accent', pp);
            num(piece, 'count', pp, 1, 12, { optional: true, integer: true });
            if (piece.towers !== undefined && typeof piece.towers !== 'boolean') err(pp + '.towers', 'must be true or false');
            if (piece.seed !== undefined && typeof piece.seed !== 'string') err(pp + '.seed', 'must be a string');
          });
        }
      }
      if (biome.overlayOverride !== undefined) {
        const op = p + '.overlayOverride';
        const ov = biome.overlayOverride;
        if (!isObj(ov)) err(op, 'must be an object with type, amount and epochs');
        else {
          if (typeof ov.type !== 'string') err(op + '.type', 'must be a string');
          else if (knownOverlayTypes().indexOf(ov.type) < 0) warn(op + '.type', 'unknown overlay "' + ov.type + '"');
          num(ov, 'amount', op, 0, 1);
          if (!Array.isArray(ov.epochs)) err(op + '.epochs', 'must be an array of epoch ids');
          else {
            if (ov.epochs.length === 0) warn(op + '.epochs', 'override applies to no epochs');
            ov.epochs.forEach((e: unknown, i: number) => {
              if (typeof e !== 'string' || (isObj(c.epochLooks) && !epochIds[e])) err(op + '.epochs[' + i + ']', 'unknown epoch "' + String(e) + '"');
            });
          }
        }
      }
    }
  }

  if (Array.isArray(c.cutouts)) {
    c.cutouts.forEach((cut: Loose, i: number) => {
      if (isObj(cut) && typeof cut.id === 'string' && cutoutIds[cut.id] && !used[cut.id] && isObj(c.biomes)) {
        warn('cutouts[' + i + '].id', 'cutout "' + cut.id + '" is not used by any biome band');
      }
    });
  }

  return finish();

  function finish(): FoliageValidationResult {
    function fmt(i: FoliageIssue): string {
      return (i.path ? i.path + ': ' : '') + i.message;
    }
    const errors = issues.filter((i) => i.severity === 'error').map(fmt);
    const warnings = issues.filter((i) => i.severity === 'warning').map(fmt);
    return { valid: errors.length === 0, errors, warnings, issues };
  }
}

// ---------------------------------------------------------------------------------------------
// JSON path helpers (editor wiring)
// ---------------------------------------------------------------------------------------------

/** 'biomes.forest.mid.cutouts[2].weight' → ['biomes', 'forest', 'mid', 'cutouts', 2, 'weight']. */
export function parsePath(p: string): Array<string | number> {
  const out: Array<string | number> = [];
  if (!p) return out;
  const re = /([^.[\]]+)|\[(\d+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(p))) out.push(m[2] !== undefined ? Number(m[2]) : (m[1] as string));
  return out;
}

export function getAtPath(obj: Loose, p: string): Loose {
  let cur = obj;
  for (const k of parsePath(p)) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[k];
  }
  return cur;
}

/** Sets a value at a dotted path, creating intermediate objects / arrays as needed. */
export function setAtPath(obj: Loose, p: string, value: unknown): void {
  const keys = parsePath(p);
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i] as string | number;
    if (cur[k] === null || cur[k] === undefined || typeof cur[k] !== 'object') {
      cur[k] = typeof keys[i + 1] === 'number' ? [] : {};
    }
    cur = cur[k];
  }
  const last = keys[keys.length - 1];
  if (last !== undefined) cur[last] = value;
}

// ---------------------------------------------------------------------------------------------
// Browser shipping
// ---------------------------------------------------------------------------------------------

export const STAGE_ENGINE_FUNCTIONS = [
  hashSeed, createRng, weightedPick, valueNoise1, stageLayerOrder, defaultBandProfile, arenaActionZones,
  stageCamera, isExcluded, setPieceTypes, coveringTypes, setPieceDefaults, cliffTopProfile, cliffOutline, pointInPolygon, attachedStairs,
  villageLayout, setPieceFootprints, surfaceAt, floorTextures, defaultFloor, resolveFloor, defaultBend, resolveBend,
  bendProfile, stepSpring, clampBend, generateLayerInstances, sampleWindOffset, resolveEpochLook, isHexColor, hexToRgb,
  rgbToHex, rgbToHsv, hsvToRgb, shadeColor, mixColor, knownOverlayTypes, knownCutoutKinds, knownSilhouetteModes,
  validateFoliageConfig, parsePath, getAtPath, setAtPath,
] as const;

/** Browser source for STAGE_ENGINE_FUNCTIONS (types are already stripped at runtime). */
export function stageEngineSource(): string {
  return STAGE_ENGINE_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
