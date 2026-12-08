import { type CutResult, type Seam, effectivePath, polylineMidpoint } from './cutter.ts';
import type { Mask } from './raster.ts';

/**
 * Sanity checks of a cut (docs/puppets/decisions.md D32): catches seams that were placed by hand or
 * by the AI assist somewhere the body doesn't bend (a shoulder cut through the chest, an elbow cut
 * that misses the arm) before they turn into torn puppets. Pure functions, no DOM.
 *
 *  - every seam must cut all the way across its limb (its ends leave the silhouette);
 *  - a hand-placed seam far from where the automatic proposal puts the same joint is flagged, with
 *    the automatic seam as the one-click fix;
 *  - left / right parts of the same kind should be about the same size, and an upper arm should
 *    never be as big as half the torso (it took part of the body).
 */

export type CheckLevel = 'bad' | 'warn';

export interface CutCheck {
  level: CheckLevel;
  text: string;
  /** Seam the check is about (the fix replaces it by the automatic one). */
  seam?: string;
  /** Part the check is about. */
  part?: string;
  /** `auto-seam`: replace `seam` (or every seam of `seams`) by the automatic proposal. */
  fix?: 'auto-seam';
  seams?: string[];
}

const PAIRS: Array<[string, string]> = [
  ['arm_l', 'arm_r'],
  ['forearm_l', 'forearm_r'],
  ['palm_l', 'palm_r'],
  ['leg_l', 'leg_r'],
  ['shin_l', 'shin_r'],
  ['foot_l', 'foot_r'],
];

/** Seams that bound a part (the seam cutting it off its parent and the ones cutting its children). */
function seamsOfPart(part: string, seams: Seam[]): string[] {
  return seams.filter((s) => s.child === part || s.parent === part).map((s) => s.id);
}

function alphaAt(mask: Mask, x: number, y: number): number {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= mask.width || yi >= mask.height) return 0;
  return mask.data[yi * mask.width + xi]!;
}

function angleOf(s: Seam): number {
  const a = s.points[0]!;
  const b = s.points[s.points.length - 1]!;
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

/** Smallest angle between two undirected lines (0..90). */
function lineAngleDiff(a: number, b: number): number {
  let d = Math.abs(a - b) % 180;
  if (d > 90) d = 180 - d;
  return d;
}

export interface CutCheckInput {
  mask: Mask;
  seams: Seam[];
  /** The automatic proposal for this view (null when the seams are automatic already). */
  autoSeams: Seam[] | null;
  cut: CutResult | null;
  /** Figure height in sheet px (distances are judged relative to it). */
  figureHeight: number;
}

export function checkCut(input: CutCheckInput): CutCheck[] {
  const { mask, seams, autoSeams, cut } = input;
  const H = Math.max(1, input.figureHeight);
  const out: CutCheck[] = [];
  const autoById = new Map((autoSeams ?? []).map((s) => [s.id, s]));
  for (const s of seams) {
    if (s.points.length < 2) continue;
    const path = effectivePath(mask, s);
    const a = path[0]!;
    const b = path[path.length - 1]!;
    const inA = alphaAt(mask, a.x, a.y) >= 128;
    const inB = alphaAt(mask, b.x, b.y) >= 128;
    // limb joints cut across the limb (both ends leave it); shoulders / the neck leave it on one side;
    // hips and the crotch meet in the middle of the body (a network) and are not judged alone
    const across = /^(elbow|wrist|knee|ankle)_/.test(s.id);
    const inside = across ? inA || inB : /^(hip_|crotch)/.test(s.id) ? false : inA && inB;
    const auto = autoById.get(s.id);
    if (inside) {
      out.push({ level: 'warn', seam: s.id, text: `${s.id} does not cut all the way across — the part may stay attached.`, ...(auto ? { fix: 'auto-seam' as const } : {}) });
    }
    if (auto && auto !== s && !s.drawn) {
      const m0 = polylineMidpoint(s.points);
      const m1 = polylineMidpoint(auto.points);
      const dist = Math.hypot(m0.x - m1.x, m0.y - m1.y) / H;
      const turn = lineAngleDiff(angleOf(s), angleOf(auto));
      if (dist > 0.05 || turn > 40) {
        const pct = Math.round(dist * 100);
        out.push({
          level: dist > 0.08 ? 'bad' : 'warn',
          seam: s.id,
          fix: 'auto-seam',
          text: `${s.id} is ${pct}% of the body height from where the automatic cut puts it${turn > 40 ? ` and turned ${Math.round(turn)}°` : ''}.`,
        });
      }
    }
  }
  if (cut) {
    const area = (r: string) => cut.areas[r] ?? 0;
    for (const [l, r] of PAIRS) {
      const al = area(l);
      const ar = area(r);
      if (!al || !ar) continue;
      const big = al > ar ? l : r;
      const small = al > ar ? r : l;
      const ratio = Math.max(al, ar) / Math.max(1, Math.min(al, ar));
      if (ratio > 2.2) {
        out.push({
          level: 'bad',
          part: big,
          seams: [...new Set([...seamsOfPart(big, seams), ...seamsOfPart(small, seams)])],
          fix: autoSeams ? 'auto-seam' : undefined,
          text: `${big} is ${ratio.toFixed(1)}× the size of ${small} — a seam around them is probably misplaced.`,
        });
      }
    }
    const torso = area('torso');
    for (const arm of ['arm_l', 'arm_r']) {
      if (torso && area(arm) > torso * 0.45) {
        out.push({ level: 'bad', part: arm, seams: seamsOfPart(arm, seams), fix: autoSeams ? 'auto-seam' : undefined, text: `${arm} took part of the torso (${Math.round((area(arm) / torso) * 100)}% of its size) — check the shoulder seam.` });
      }
    }
  }
  // one entry per seam / part (the worst)
  const seen = new Set<string>();
  return out
    .sort((p, q) => (p.level === q.level ? 0 : p.level === 'bad' ? -1 : 1))
    .filter((c) => {
      const k = `${c.seam ?? ''}|${c.part ?? ''}|${c.text.slice(0, 12)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}
