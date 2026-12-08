import { growLabels } from './layout.ts';
import { BUILTIN_SEAMS } from './parts.ts';
import { type Mask, type Point, type Rect, type RgbaImage, distanceFromSeeds, labelComponents } from './raster.ts';

/**
 * Cuts a connected humanoid figure into rig parts along editable seams.
 *
 * - A seam is a polyline; its first/last segments can "extend to the
 *   silhouette" so a rough placement still slices through a limb or neck.
 * - Regions are flooded from role seeds with a marker-based watershed on ink
 *   darkness, so wherever parts merely touch (a hand resting on a belt, a fur
 *   tuft against a shoulder pad) the split follows the drawn ink line.
 * - Seeds come from seam sides plus "runs": rows where a limb is visibly
 *   separate from the body seed the whole limb at once.
 */

/** Built-in seam ids are neck, shoulder_l/r, hip_l/r, crotch, elbow/wrist/knee/ankle_l/r; custom seams use any id. */
export type SeamId = string;

/**
 * A cut line between two parts. `points` is a polyline (2+ points, editable in
 * the UI). `parent`/`child` default to the built-in seam table for built-in ids.
 */
export interface Seam {
  id: SeamId;
  points: Point[];
  extendStart: boolean;
  extendEnd: boolean;
  parent?: string;
  child?: string;
  /** Optional point inside the child part (orients custom seams). */
  childHint?: Point | null;
  /**
   * Extend an end only when the silhouette edge is close (a few px past the
   * click). Cuts across a limb drawn over the body then stop at the limb's
   * outline instead of running on into the body.
   */
  snapEnds?: boolean;
  /** Drawn freehand in the studio (a deliberate curve: not compared with the automatic cut). */
  drawn?: boolean;
}

/** Parent/child parts a seam separates. */
export function seamParts(seam: Pick<Seam, 'id' | 'parent' | 'child'>): { parent: string; child: string } {
  const b = BUILTIN_SEAMS[seam.id];
  return { parent: seam.parent ?? b?.parent ?? 'torso', child: seam.child ?? b?.child ?? seam.id };
}

export interface FigureInput {
  /** Sheet-sized soft alpha restricted to this figure's island. */
  mask: Mask;
  bounds: Rect;
  /** Part ids to cut out of this figure (others come from separate islands). */
  roles: string[];
  /** Source colours, used to make cuts follow ink lines where parts touch. */
  image?: RgbaImage;
  /**
   * Art core without the sticker border. Flooding runs on the core only, so the
   * (white, "low") sticker band can't act as a shortcut between parts.
   */
  core?: Mask;
  /**
   * Painted / lassoed pixels: index into `roles` (fixed label, acts as a wall
   * for every other part's flood), -2 = erased from the figure, -1 = free.
   */
  fixed?: Int16Array;
  /**
   * Humanoid body plan (default). Other plans (animals, spiders…) skip the
   * humanoid row heuristics: the body is seeded at its deepest interior point.
   */
  humanoid?: boolean;
}

export interface Landmarks {
  centerX: number;
  top: number;
  bottom: number;
  neckY: number | null;
  armpitL: Point | null;
  armpitR: Point | null;
  crotch: Point | null;
  hipY: number | null;
  waistY: number;
}

export interface SeamProposal {
  seams: Seam[];
  landmarks: Landmarks;
  notes: string[];
}

export interface SeamChord extends Seam {
  /** Effective polyline after extension. */
  path: Point[];
}

export interface SeamFrame {
  a: Point;
  b: Point;
  mid: Point;
  /** Unit normal pointing into the child part. */
  normal: Point;
  tangent: Point;
  halfLen: number;
}

export interface CutResult {
  /** Sheet-sized part index per pixel (index into `roles`, -1 = none). */
  regionOf: Int8Array;
  roles: string[];
  chords: SeamChord[];
  /** Oriented frame per seam id. */
  frames: Record<string, SeamFrame>;
  warnings: string[];
  areas: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

interface Run {
  x0: number;
  x1: number;
}

function rowRuns(mask: Mask, y: number, b: Rect, minLen = 2): Run[] {
  const runs: Run[] = [];
  let start = -1;
  const row = y * mask.width;
  for (let x = b.x; x <= b.x + b.width; x++) {
    const on = x < b.x + b.width && mask.data[row + x]! >= 128;
    if (on && start < 0) start = x;
    if (!on && start >= 0) {
      if (x - start >= minLen) runs.push({ x0: start, x1: x - 1 });
      start = -1;
    }
  }
  return runs;
}

function runAt(runs: Run[], x: number): Run | null {
  let best: Run | null = null;
  let bestD = Infinity;
  for (const r of runs) {
    const d = x < r.x0 ? r.x0 - x : x > r.x1 ? x - r.x1 : 0;
    if (d < bestD) {
      bestD = d;
      best = r;
    }
  }
  return best;
}

function smooth(values: number[], radius: number): number[] {
  return values.map((_, i) => {
    let s = 0;
    let n = 0;
    for (let k = i - radius; k <= i + radius; k++) {
      if (k >= 0 && k < values.length && Number.isFinite(values[k]!)) {
        s += values[k]!;
        n++;
      }
    }
    return n ? s / n : NaN;
  });
}

/**
 * Casts a ray from `from` along `dir`: if it starts outside the silhouette it
 * first travels until it enters, then returns the last point inside before it
 * exits (or `from` if it never enters within `maxLen`).
 */
export function castToEdge(mask: Mask, from: Point, dir: Point, maxLen: number): Point {
  const len = Math.hypot(dir.x, dir.y) || 1;
  const ux = dir.x / len;
  const uy = dir.y / len;
  const inside = (t: number): boolean | null => {
    const x = Math.round(from.x + ux * t);
    const y = Math.round(from.y + uy * t);
    if (x < 0 || y < 0 || x >= mask.width || y >= mask.height) return null;
    return mask.data[y * mask.width + x]! >= 64;
  };
  let t = 0;
  let state = inside(0);
  while (state === false && t < maxLen) {
    t += 0.5;
    state = inside(t);
  }
  if (!state) return from;
  let last = { x: from.x + ux * t, y: from.y + uy * t };
  for (; t <= maxLen; t += 0.5) {
    const s = inside(t);
    if (!s) break;
    last = { x: from.x + ux * t, y: from.y + uy * t };
  }
  return last;
}

function polylineLength(pts: Point[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  return l;
}

/** Midpoint along a polyline (by arc length). */
export function polylineMidpoint(pts: Point[]): Point {
  const total = polylineLength(pts);
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (acc + seg >= total / 2 && seg > 0) {
      const t = (total / 2 - acc) / seg;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    acc += seg;
  }
  return pts[0] ?? { x: 0, y: 0 };
}

/** Unit normal of segment a→b pointing toward `toward`. */
export function seamNormal(a: Point, b: Point, toward: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len;
  let ny = dx / len;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  if ((toward.x - mx) * nx + (toward.y - my) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  return { x: nx, y: ny };
}

/**
 * Straight-line summary of a seam (first→last point) with its normal pointing
 * into the child part: toward `childHint` if given, else away from the
 * parent's anchor (e.g. the torso centre, or the shoulder for an elbow).
 */
export function seamFrame(chord: SeamChord, parentAnchor: Point): SeamFrame {
  const a = chord.path[0]!;
  const b = chord.path[chord.path.length - 1]!;
  const mid = polylineMidpoint(chord.path);
  let normal: Point;
  if (chord.childHint) normal = seamNormal(a, b, chord.childHint);
  else {
    const away = seamNormal(a, b, parentAnchor);
    normal = { x: -away.x, y: -away.y };
  }
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { a, b, mid, normal, tangent: { x: (b.x - a.x) / len, y: (b.y - a.y) / len }, halfLen: len / 2 };
}

/**
 * Anchor of every part used to orient seams: the midpoint of the seam where
 * the part is the child; the torso's anchor is the middle of the body.
 */
export function partAnchors(seams: Seam[], torsoAnchor: Point): Map<string, Point> {
  const m = new Map<string, Point>();
  m.set('torso', torsoAnchor);
  for (const s of seams) {
    if (s.points.length < 2) continue;
    m.set(seamParts(s).child, polylineMidpoint(s.points));
  }
  return m;
}

/** Anatomical direction of the child side for the primary seams (robust for any pose). */
const PRIMARY_CHILD_DIR: Record<string, Point> = {
  neck: { x: 0, y: -1 },
  shoulder_l: { x: -1, y: 0.6 },
  shoulder_r: { x: 1, y: 0.6 },
  hip_l: { x: 0, y: 1 },
  hip_r: { x: 0, y: 1 },
  crotch: { x: 1, y: 0 },
};

/**
 * Frames for all chords. Primary seams use anatomical directions; joint and
 * custom seams point away from their parent's anchor (e.g. an elbow away from
 * the shoulder), or toward an explicit child hint.
 */
export function seamFrames(chords: SeamChord[], torsoAnchor: Point): Record<string, SeamFrame> {
  const anchors = partAnchors(chords, torsoAnchor);
  const out: Record<string, SeamFrame> = {};
  for (const c of chords) {
    const { parent } = seamParts(c);
    const dir = PRIMARY_CHILD_DIR[c.id];
    if (dir && !c.childHint) {
      const mid = polylineMidpoint(c.path);
      out[c.id] = seamFrame({ ...c, childHint: { x: mid.x + dir.x * 100, y: mid.y + dir.y * 100 } }, torsoAnchor);
    } else {
      out[c.id] = seamFrame(c, anchors.get(parent) ?? torsoAnchor);
    }
  }
  return out;
}

/** Torso anchor from the neck / hip seams (or the figure centre). */
export function torsoAnchorFor(seams: Seam[], b: Rect, cx: number): Point {
  const neck = seams.find((s) => s.id === 'neck');
  const hips = seams.filter((s) => s.id === 'hip_l' || s.id === 'hip_r');
  const ny = neck ? polylineMidpoint(neck.points).y : b.y + b.height * 0.25;
  const hy = hips.length ? Math.max(...hips.map((h) => polylineMidpoint(h.points).y)) : b.y + b.height * 0.7;
  return { x: cx, y: (ny + hy) / 2 };
}

/**
 * Silhouette used for structural analysis (gaps between limbs): the ink core
 * restricted to this figure when known, since sticker borders of touching
 * parts merge and hide the gaps.
 */
function structureMask(fig: FigureInput): Mask {
  if (!fig.core) return fig.mask;
  const { mask, core, bounds: b } = fig;
  const out: Mask = { width: mask.width, height: mask.height, data: new Uint8Array(mask.data.length) };
  for (let y = b.y; y < b.y + b.height; y++) {
    for (let x = b.x; x < b.x + b.width; x++) {
      const i = y * mask.width + x;
      if (mask.data[i]! > 0 && core.data[i]! >= 128) out.data[i] = 255;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Auto-proposal
// ---------------------------------------------------------------------------

/**
 * Proposes seams for a connected humanoid figure from its silhouette:
 *  - neck: where the width flares out into the shoulders
 *  - shoulders: from the top of the gap between arm and body, angled up-out
 *  - hips/crotch: a little above the top of the gap between the legs
 * Falls back to chibi proportions where the silhouette gives no signal.
 */
export function proposeSeams(fig: FigureInput): SeamProposal {
  const { mask, bounds: b, roles } = fig;
  const struct = structureMask(fig);
  const notes: string[] = [];
  const H = b.height;
  const top = b.y;
  const bottom = b.y + b.height - 1;

  let sx = 0;
  let sn = 0;
  for (let y = Math.round(top + H * 0.25); y < top + H * 0.75; y++) {
    for (let x = b.x; x < b.x + b.width; x++) {
      if (struct.data[y * mask.width + x]! >= 128) {
        sx += x;
        sn++;
      }
    }
  }
  const cx = sn ? sx / sn : b.x + b.width / 2;

  const runsByRow: Run[][] = [];
  for (let y = top; y <= bottom; y++) runsByRow.push(rowRuns(struct, y, b));
  const central = runsByRow.map((runs) => runAt(runs, cx));
  const width = smooth(
    central.map((r) => (r ? r.x1 - r.x0 + 1 : NaN)),
    Math.max(1, Math.round(H * 0.006))
  );
  const rowOf = (f: number) => Math.max(0, Math.min(H - 1, Math.round(f * H)));

  // --- Neck ---------------------------------------------------------------------------
  let neckY: number | null = null;
  if (roles.includes('head')) {
    let headMax = 0;
    let headMaxAt = rowOf(0.05);
    for (let i = rowOf(0.03); i <= rowOf(0.2); i++) {
      if ((width[i] ?? 0) > headMax) {
        headMax = width[i]!;
        headMaxAt = i;
      }
    }
    let minW = Infinity;
    let minAt = -1;
    for (let i = headMaxAt; i <= rowOf(0.42); i++) {
      if ((width[i] ?? Infinity) < minW) {
        minW = width[i]!;
        minAt = i;
      }
    }
    const step = Math.max(2, rowOf(0.02));
    let found = -1;
    if (minAt >= 0 && minW < headMax * 0.97) {
      // walk down from the narrowest row until the shoulders flare out
      for (let i = minAt; i <= rowOf(0.45) && i + step < H; i++) {
        if ((width[i + step] ?? 0) > (width[i] ?? Infinity) * 1.15) {
          found = i + Math.round(step * 0.75);
          break;
        }
      }
      if (found < 0) found = minAt;
    }
    if (found >= 0) {
      neckY = top + found;
    } else {
      neckY = top + rowOf(0.3);
      notes.push('No clear neck in the silhouette — the neck cut uses default proportions. Drag it into place (add points to curve it around a jaw).');
    }
  }

  // --- Arms ----------------------------------------------------------------------------------
  const hasHead = roles.includes('head');
  const findArmpit = (side: -1 | 1): Point | null => {
    const startRow = Math.round((neckY ?? (hasHead ? top + H * 0.25 : top + H * 0.04)) - top + rowOf(0.05));
    const persist = Math.max(4, rowOf(0.04));
    for (let i = startRow; i < rowOf(0.78); i++) {
      const c = central[i];
      if (!c) continue;
      const runs = runsByRow[i]!;
      const outside = runs.filter((r) => (side < 0 ? r.x1 < c.x0 : r.x0 > c.x1));
      const arm = side < 0 ? outside[outside.length - 1] : outside[0];
      if (!arm || arm.x1 - arm.x0 < H * 0.02) continue;
      // must persist for most of the next rows (a hanging arm, not a stray tuft)
      let hits = 0;
      for (let k = 1; k <= persist; k++) {
        const c2 = central[i + k];
        const rs = runsByRow[i + k];
        if (c2 && rs && rs.some((r) => (side < 0 ? r.x1 < c2.x0 : r.x0 > c2.x1))) hits++;
      }
      if (hits < persist * 0.6) continue;
      const gapX = side < 0 ? (arm.x1 + c.x0) / 2 : (c.x1 + arm.x0) / 2;
      return { x: gapX, y: top + i };
    }
    return null;
  };
  let armpitL = roles.includes('arm_l') ? findArmpit(-1) : null;
  let armpitR = roles.includes('arm_r') ? findArmpit(1) : null;
  // Character sheets are close to symmetric: if one side's gap opens much lower
  // (an arm resting against the body) or not at all, mirror the better side.
  const mirrorPit = (p: Point): Point => ({ x: 2 * cx - p.x, y: p.y });
  if (roles.includes('arm_l') && roles.includes('arm_r')) {
    if (armpitL && armpitR && Math.abs(armpitL.y - armpitR.y) > H * 0.05) {
      if (armpitL.y < armpitR.y) {
        armpitR = mirrorPit(armpitL);
        notes.push('Right arm rests against the body — its shoulder cut mirrors the left one.');
      } else {
        armpitL = mirrorPit(armpitR);
        notes.push('Left arm rests against the body — its shoulder cut mirrors the right one.');
      }
    } else if (armpitL && !armpitR) {
      armpitR = mirrorPit(armpitL);
      notes.push('No gap under the right arm — its shoulder cut mirrors the left one.');
    } else if (armpitR && !armpitL) {
      armpitL = mirrorPit(armpitR);
      notes.push('No gap under the left arm — its shoulder cut mirrors the right one.');
    }
  }

  // --- Legs -----------------------------------------------------------------------------------
  let crotch: Point | null = null;
  let hipY: number | null = null;
  if (roles.includes('leg_l') || roles.includes('leg_r')) {
    const band = b.width * 0.22;
    let gapTop = -1;
    let gapX = cx;
    let inGap = false;
    for (let i = rowOf(0.97); i > rowOf(0.4); i--) {
      const runs = runsByRow[i]!;
      let found: number | null = null;
      for (let k = 0; k + 1 < runs.length; k++) {
        const g0 = runs[k]!.x1 + 1;
        const g1 = runs[k + 1]!.x0 - 1;
        const gx = (g0 + g1) / 2;
        if (Math.abs(gx - cx) <= band && g1 >= g0) {
          found = gx;
          break;
        }
      }
      if (found != null) {
        inGap = true;
        gapTop = i;
        gapX = found;
      } else if (inGap) {
        break;
      }
    }
    if (gapTop >= 0 && gapTop < rowOf(0.92)) {
      crotch = { x: gapX, y: top + gapTop };
      hipY = crotch.y - H * 0.06;
    } else {
      notes.push('No gap between the legs — legs were not cut (e.g. a long skirt or robe).');
    }
  }

  let waistY = top + H * 0.55;
  {
    let best = Infinity;
    for (let i = rowOf(0.42); i <= rowOf(0.72); i++) {
      if ((width[i] ?? Infinity) < best) {
        best = width[i]!;
        waistY = top + i;
      }
    }
  }

  // --- Seams (endpoints ray-cast to the silhouette) -------------------------------------------
  const seams: Seam[] = [];
  const maxRay = Math.max(b.width, b.height) * 0.45;
  if (neckY != null) {
    const c = central[Math.round(neckY - top)];
    const mid: Point = { x: c ? (c.x0 + c.x1) / 2 : cx, y: neckY };
    seams.push({
      id: 'neck',
      points: [castToEdge(mask, mid, { x: -1, y: 0 }, maxRay), castToEdge(mask, mid, { x: 1, y: 0 }, maxRay)],
      extendStart: true,
      extendEnd: true,
    });
  }
  const shoulderSeam = (side: -1 | 1, pit: Point | null): Seam => {
    const id: SeamId = side < 0 ? 'shoulder_l' : 'shoulder_r';
    const ny = neckY ?? (hasHead ? top + H * 0.25 : top + H * 0.06);
    let p: Point;
    if (pit) {
      p = { x: pit.x, y: pit.y + 1 };
    } else {
      const row = central[Math.round(ny - top + H * 0.16)];
      p = {
        x: row ? (side < 0 ? row.x0 + (row.x1 - row.x0) * 0.2 : row.x1 - (row.x1 - row.x0) * 0.2) : cx + side * b.width * 0.26,
        y: ny + H * 0.16,
      };
      notes.push(`No gap under the ${side < 0 ? 'left' : 'right'} arm — its shoulder cut uses default proportions.`);
    }
    // Angle the cut up and outward (~55°) so the arm keeps its shoulder cap.
    const ang = (55 * Math.PI) / 180;
    const dir = { x: side * Math.cos(ang), y: -Math.sin(ang) };
    const outer = castToEdge(mask, p, dir, b.width * 0.35);
    return { id, points: [p, outer], extendStart: true, extendEnd: true };
  };
  if (roles.includes('arm_l')) seams.push(shoulderSeam(-1, armpitL));
  if (roles.includes('arm_r')) seams.push(shoulderSeam(1, armpitR));
  if (crotch && hipY != null) {
    const hip: Point = { x: crotch.x, y: hipY };
    if (roles.includes('leg_l')) {
      seams.push({ id: 'hip_l', points: [castToEdge(mask, hip, { x: -1, y: 0 }, maxRay), hip], extendStart: true, extendEnd: false });
    }
    if (roles.includes('leg_r')) {
      seams.push({ id: 'hip_r', points: [hip, castToEdge(mask, hip, { x: 1, y: 0 }, maxRay)], extendStart: false, extendEnd: true });
    }
    if (roles.includes('leg_l') && roles.includes('leg_r')) {
      seams.push({ id: 'crotch', points: [hip, { x: crotch.x, y: crotch.y + 2 }], extendStart: false, extendEnd: true });
    }
  }

  return {
    seams,
    landmarks: { centerX: cx, top, bottom, neckY, armpitL, armpitR, crotch, hipY, waistY },
    notes,
  };
}

// ---------------------------------------------------------------------------
// Cutting
// ---------------------------------------------------------------------------

/**
 * Effective polyline of a seam: first/last segments extended along their
 * direction until they exit the silhouette (capped, so a seam placed in a
 * solid area never runs across the whole body).
 */
export function effectivePath(mask: Mask, seam: Seam): Point[] {
  const pts = seam.points.map((p) => ({ ...p }));
  if (pts.length < 2) return pts;
  const total = polylineLength(pts);
  const cap = Math.max(12, total * 0.5);
  const snap = Math.max(8, total * 0.25);
  const extend = (from: Point, toward: Point): Point => {
    const dir = { x: from.x - toward.x, y: from.y - toward.y };
    const len = Math.hypot(dir.x, dir.y) || 1;
    const edge = castToEdge(mask, from, dir, cap);
    // snapping: an end deep inside the silhouette stays where it was clicked
    if (seam.snapEnds && Math.hypot(edge.x - from.x, edge.y - from.y) > snap) return from;
    // step past the edge so the barrier fully exits the silhouette
    return { x: edge.x + (dir.x / len) * 2, y: edge.y + (dir.y / len) * 2 };
  };
  if (seam.extendStart) pts[0] = extend(pts[0]!, pts[1]!);
  if (seam.extendEnd) pts[pts.length - 1] = extend(pts[pts.length - 1]!, pts[pts.length - 2]!);
  return pts;
}

function rasterizeSegment(out: Uint8Array, w: number, h: number, a: Point, b: Point, radius: number): void {
  const minX = Math.max(0, Math.floor(Math.min(a.x, b.x) - radius - 1));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(a.x, b.x) + radius + 1));
  const minY = Math.max(0, Math.floor(Math.min(a.y, b.y) - radius - 1));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(a.y, b.y) + radius + 1));
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len2 = vx * vx + vy * vy || 1;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      let t = ((x - a.x) * vx + (y - a.y) * vy) / len2;
      t = Math.max(0, Math.min(1, t));
      const px = a.x + vx * t - x;
      const py = a.y + vy * t - y;
      if (px * px + py * py <= radius * radius) out[y * w + x] = 1;
    }
  }
}

/** Signed side of point p relative to the infinite line through the seam frame (+ = child side). */
function sideOf(frame: { mid: Point; normal: Point }, p: Point): number {
  return (p.x - frame.mid.x) * frame.normal.x + (p.y - frame.mid.y) * frame.normal.y;
}

/**
 * Cuts the figure into role regions along `seams`.
 */
export function cutFigure(fig: FigureInput, seams: Seam[], centerX?: number): CutResult {
  const { mask, bounds: b, roles, image, core } = fig;
  const w = mask.width;
  const h = mask.height;
  const n = w * h;
  const warnings: string[] = [];
  const cx = centerX ?? b.x + b.width / 2;
  const roleIndex = new Map<string, number>();
  roles.forEach((r, i) => roleIndex.set(r, i));

  const fixed = fig.fixed;
  const inFig = new Uint8Array(n);
  for (let y = b.y; y < b.y + b.height; y++) {
    for (let x = b.x; x < b.x + b.width; x++) {
      const i = y * w + x;
      if (mask.data[i]! > 0 && (!fixed || fixed[i] !== -2)) inFig[i] = 1;
    }
  }
  const fixedRoles = new Set<number>();
  if (fixed) for (let i = 0; i < n; i++) if (fixed[i]! >= 0 && inFig[i]) fixedRoles.add(fixed[i]!);

  const active = seams.filter((s) => {
    const p = seamParts(s);
    return s.points.length >= 2 && roleIndex.has(p.child) && roleIndex.has(p.parent);
  });
  const chords: SeamChord[] = active.map((s) => ({ ...s, ...seamParts(s), path: effectivePath(mask, s) }));
  const frameRec = seamFrames(chords, torsoAnchorFor(chords, b, cx));
  const frames = new Map(Object.entries(frameRec));

  const barrier = new Uint8Array(n);
  for (const c of chords) {
    for (let k = 1; k < c.path.length; k++) rasterizeSegment(barrier, w, h, c.path[k - 1]!, c.path[k]!, 1.1);
  }

  // ---- Seeds --------------------------------------------------------------------------------------
  const seed = new Int32Array(n); // role index + 1
  const addSeed = (role: string, x: number, y: number) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= w || yi >= h) return;
    const i = yi * w + xi;
    if (!inFig[i] || barrier[i] || seed[i] || (fixed && fixed[i]! >= 0)) return;
    seed[i] = roleIndex.get(role)! + 1;
  };
  /** Is point p on the wrong side of any seam for `role`? */
  const violates = (role: string, p: Point): boolean => {
    for (const c of chords) {
      const f = frames.get(c.id)!;
      const { parent, child } = seamParts(c);
      // only judge within the seam's lateral reach
      const lat = Math.abs((p.x - f.mid.x) * f.tangent.x + (p.y - f.mid.y) * f.tangent.y);
      if (lat > f.halfLen * 1.2) continue;
      const s = sideOf(f, p);
      if (role === child && s < -1) return true;
      if (role === parent && s > 1 && c.id !== 'crotch') return true;
    }
    return false;
  };

  // (1) seam-side point seeds
  for (const c of chords) {
    const f = frames.get(c.id)!;
    const m2 = polylineMidpoint(c.points);
    const { parent, child } = seamParts(c);
    for (const d of [4, 7, 11, 16]) {
      for (const lat of [-0.3, 0, 0.3]) {
        const ox = f.tangent.x * f.halfLen * lat;
        const oy = f.tangent.y * f.halfLen * lat;
        addSeed(child, m2.x + ox + f.normal.x * d, m2.y + oy + f.normal.y * d);
        addSeed(parent, m2.x + ox - f.normal.x * d, m2.y + oy - f.normal.y * d);
      }
    }
  }

  // (2) run seeds: rows where limbs are visibly separate from the body
  const neck = frames.get('neck');
  const neckY = neck ? Math.min(neck.a.y, neck.b.y, neck.mid.y) : null;
  const hipFrames = ['hip_l', 'hip_r'].map((id) => frames.get(id as SeamId)).filter(Boolean);
  const hipY = hipFrames.length ? Math.max(...hipFrames.map((f) => f!.mid.y)) : null;
  const rowsTop = b.y;
  const rowsBottom = b.y + b.height - 1;
  const struct = structureMask(fig);
  const runsAt = (y: number) => rowRuns(struct, y, b, 2);
  /** Top of a joint seam (run seeds of the parent limb stop there). */
  const seamTop = (id: string): number => {
    const c = chords.find((k) => k.id === id);
    return c ? Math.min(...c.path.map((q) => q.y)) : Infinity;
  };

  // head: upper part of the region above the neck
  if (neckY != null && roleIndex.has('head') && fig.humanoid !== false) {
    const stop = rowsTop + (neckY - rowsTop) * 0.6;
    for (let y = rowsTop; y < stop; y++) {
      const c = runAt(runsAt(y), cx);
      if (!c) continue;
      const inset = (c.x1 - c.x0) * 0.1;
      for (let x = c.x0 + inset; x <= c.x1 - inset; x++) if (!violates('head', { x, y })) addSeed('head', x, y);
    }
  }
  // torso: middle of the central run between neck and hips
  if (roleIndex.has('torso') && fig.humanoid !== false) {
    const y0 = neckY != null ? neckY + b.height * 0.06 : rowsTop + b.height * 0.3;
    const y1 = hipY != null ? hipY - b.height * 0.02 : rowsTop + b.height * 0.8;
    for (let y = Math.round(y0); y < y1; y++) {
      const c = runAt(runsAt(y), cx);
      if (!c) continue;
      const half = (c.x1 - c.x0) * 0.3;
      const mid = (c.x0 + c.x1) / 2;
      for (let x = mid - half; x <= mid + half; x++) if (!violates('torso', { x, y })) addSeed('torso', x, y);
    }
  }
  // arms: follow the arm's run down from the shoulder seam's inner end while it
  // stays separate from the body (tracking by overlap, so a leg or a hand
  // hanging next to it is never mistaken for the arm)
  for (const [id, side] of [['shoulder_l', -1], ['shoulder_r', 1]] as const) {
    const f = frames.get(id);
    if (!f) continue;
    const role = seamParts({ id }).child;
    const inner = f.a.y > f.b.y ? f.a : f.b;
    const startY = Math.round(inner.y) + 2;
    const limit = Math.min(hipY ?? rowsTop + b.height * 0.85, seamTop(side < 0 ? 'elbow_l' : 'elbow_r') - 2, seamTop(side < 0 ? 'wrist_l' : 'wrist_r') - 2);
    let prev: Run | null = null;
    for (let y = startY; y < Math.min(rowsBottom, limit); y++) {
      const runs = runsAt(y);
      const c = runAt(runs, cx);
      if (!c) break;
      const outside = runs.filter((r) => r !== c && (side < 0 ? r.x1 < c.x0 : r.x0 > c.x1));
      let arm: Run | null = null;
      if (!prev) {
        // first row: the outside run closest to the seam's inner end
        let best = Infinity;
        for (const r of outside) {
          const d = Math.min(Math.abs(r.x0 - inner.x), Math.abs(r.x1 - inner.x));
          if (d < best) {
            best = d;
            arm = r;
          }
        }
        if (arm && best > b.width * 0.25) arm = null;
      } else {
        const p0: Run = prev;
        arm = outside.find((r) => r.x0 <= p0.x1 && r.x1 >= p0.x0) ?? null;
      }
      if (!arm) {
        if (prev) break;
        continue;
      }
      prev = arm;
      for (let x = arm.x0; x <= arm.x1; x++) if (!violates(role, { x, y })) addSeed(role, x, y);
    }
  }
  // legs: the two runs bordering the gap under the crotch seam
  const crotch = frames.get('crotch');
  if (crotch && roleIndex.has('leg_l') && roleIndex.has('leg_r')) {
    const c = chords.find((k) => k.id === 'crotch')!;
    const lowest = c.path.reduce((m, p) => (p.y > m.y ? p : m), c.path[0]!);
    const kneeL = Math.min(seamTop('knee_l'), seamTop('ankle_l')) - 2;
    const kneeR = Math.min(seamTop('knee_r'), seamTop('ankle_r')) - 2;
    for (let y = Math.round(lowest.y) + 3; y <= rowsBottom; y++) {
      const runs = runsAt(y);
      let l: Run | null = null;
      let r: Run | null = null;
      for (const run of runs) {
        if (run.x1 < lowest.x && (!l || run.x1 > l.x1)) l = run;
        if (run.x0 > lowest.x && (!r || run.x0 < r.x0)) r = run;
      }
      if (l && y < kneeL) for (let x = l.x0; x <= l.x1; x++) if (!violates('leg_l', { x, y })) addSeed('leg_l', x, y);
      if (r && y < kneeR) for (let x = r.x0; x <= r.x1; x++) if (!violates('leg_r', { x, y })) addSeed('leg_r', x, y);
    }
  }
  if (roleIndex.has('torso') && (fig.humanoid === false || !seed.some((v) => v === roleIndex.get('torso')! + 1))) {
    if (fig.humanoid !== false) addSeed('torso', cx, b.y + b.height / 2);
    if (fig.humanoid === false || !seed.some((v) => v === roleIndex.get('torso')! + 1)) {
      // The centre of the bounds can be empty (between a quadruped's legs, under a
      // spider's body): seed the deepest free interior point instead.
      const bw = b.width;
      const bh = b.height;
      const outside = new Uint8Array(bw * bh);
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) {
          const i = (y + b.y) * w + x + b.x;
          if (!inFig[i] || barrier[i] || (fixed && fixed[i]! >= 0)) outside[y * bw + x] = 1;
        }
      }
      const depth = distanceFromSeeds(bw, bh, outside);
      // strictly on the body's side of every cut line (the cuts wrap around the body)
      const childSide = (p: Point) =>
        chords.some((c) => seamParts(c).parent === 'torso' && sideOf(frames.get(c.id)!, p) > 1);
      for (const strict of [true, false]) {
        let best = -1;
        let bi = -1;
        for (let k = 0; k < depth.length; k++) {
          if (outside[k] || depth[k]! <= best) continue;
          const p = { x: (k % bw) + b.x, y: Math.floor(k / bw) + b.y };
          if (strict ? childSide(p) : violates('torso', p)) continue;
          best = depth[k]!;
          bi = k;
        }
        if (bi >= 0) {
          addSeed('torso', (bi % bw) + b.x, Math.floor(bi / bw) + b.y);
          break;
        }
      }
    }
  }

  // ---- Watershed flood on ink darkness (bucket queue) ---------------------------------------
  const elev = new Uint8Array(n);
  if (image) {
    const d = image.data;
    const dark = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (!inFig[i]) continue;
      const lum = (d[i * 4]! * 3 + d[i * 4 + 1]! * 6 + d[i * 4 + 2]!) / 10;
      dark[i] = 255 - Math.round(lum);
    }
    // 3x3 max so hairline gaps in ink still count as a ridge
    for (let y = b.y; y < b.y + b.height; y++) {
      for (let x = b.x; x < b.x + b.width; x++) {
        const i = y * w + x;
        if (!inFig[i]) continue;
        let m = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const v = dark[yy * w + xx]!;
            if (v > m) m = v;
          }
        }
        elev[i] = m >> 2; // 64 levels
      }
    }
  }
  // Flood only inside the ink core (if known); sticker pixels are assigned afterwards.
  const floodable = new Uint8Array(n);
  for (let i = 0; i < n; i++) floodable[i] = inFig[i] && (!core || core.data[i]! >= 128) ? 1 : 0;
  const labels = new Int32Array(n);
  for (let i = 0; i < n; i++) if (seed[i] && floodable[i]) labels[i] = seed[i]!;
  // Painted / lassoed pixels are fixed and a wall for every other flood. They
  // spread only a short way (up to the nearest ink line just outside a loop),
  // so a loop that slightly overlaps a neighbour never swallows the neighbour.
  const reach = new Int32Array(n).fill(-1); // -1 = unlimited (seed flood), else px from the painted area
  const fixedReach = Math.max(8, Math.round(b.height / 80));
  if (fixed) {
    for (let i = 0; i < n; i++) {
      if (fixed[i]! >= 0 && inFig[i]) {
        labels[i] = fixed[i]! + 1;
        floodable[i] = 0;
        reach[i] = 0;
      }
    }
  }
  // Two queues per level: seed floods go first, the short spread of painted
  // areas only takes what no seed flood reaches at that level.
  const seedQ: number[][] = Array.from({ length: 64 }, () => []);
  const paintQ: number[][] = Array.from({ length: 64 }, () => []);
  for (let i = 0; i < n; i++) if (labels[i]) (reach[i]! >= 0 ? paintQ : seedQ)[elev[i]!]!.push(i);
  // FIFO within a level: fronts advance evenly, so along an ink line each pixel
  // goes to the nearest part instead of whichever flood happened to run along it.
  const seedHead = new Int32Array(64);
  const paintHead = new Int32Array(64);
  let level = 0;
  while (level < 64) {
    let i: number;
    if (seedHead[level]! < seedQ[level]!.length) i = seedQ[level]![seedHead[level]!++]!;
    else if (paintHead[level]! < paintQ[level]!.length) i = paintQ[level]![paintHead[level]!++]!;
    else {
      level++;
      continue;
    }
    const lab = labels[i]!;
    const r = reach[i]!;
    if (r >= fixedReach) continue;
    const x = i % w;
    const nbrs = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
    for (const j of nbrs) {
      if (j < 0 || j >= n || labels[j] || !floodable[j] || barrier[j]) continue;
      labels[j] = lab;
      const e = Math.max(level, elev[j]!);
      if (r >= 0) {
        reach[j] = r + 1;
        paintQ[e]!.push(j);
      } else seedQ[e]!.push(j);
    }
  }

  // ---- Outlines of limbs drawn over their parent ------------------------------------------------
  // A custom cut across a leg drawn over the body ends inside the body, so the
  // body's flood can run along the leg's outline (a dark ridge) far down its
  // sides. Ink pixels of the parent that are far from the parent's own flat
  // colour but right next to the child's go to the child.
  if (image) {
    const INK = 48;
    const D = Math.max(10, Math.round(b.height / 90));
    const bfs = (from: (i: number) => boolean, through: (i: number) => boolean): Int32Array => {
      const dist = new Int32Array(n).fill(-1);
      const q: number[] = [];
      for (let y = b.y; y < b.y + b.height; y++) {
        for (let x = b.x; x < b.x + b.width; x++) {
          const i = y * w + x;
          if (from(i)) {
            dist[i] = 0;
            q.push(i);
          }
        }
      }
      for (let head = 0; head < q.length; head++) {
        const i = q[head]!;
        const d = dist[i]!;
        if (d >= D + 1) continue;
        const x = i % w;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
          if (j < 0 || j >= n || dist[j]! >= 0 || barrier[j] || !through(j)) continue;
          dist[j] = d + 1;
          q.push(j);
        }
      }
      return dist;
    };
    for (const c of chords) {
      if (BUILTIN_SEAMS[c.id]) continue;
      const { parent, child } = seamParts(c);
      const P = (roleIndex.get(parent) ?? -2) + 1;
      const C = (roleIndex.get(child) ?? -2) + 1;
      if (P <= 0 || C <= 0) continue;
      const ink = (i: number) => elev[i]! >= INK && !(fixed && fixed[i]! >= 0);
      const fromP = bfs((i) => labels[i] === P && !ink(i), (i) => labels[i] === P && ink(i));
      const toC = bfs((i) => labels[i] === C && !ink(i), (i) => (labels[i] === P || labels[i] === C) && ink(i));
      for (let i = 0; i < n; i++) {
        if (labels[i] !== P || !ink(i)) continue;
        const dp = fromP[i]!;
        const dc = toC[i]!;
        if ((dp < 0 || dp > D) && dc >= 0 && dc <= D) labels[i] = C;
      }
    }
  }

  // ---- Diagnostics --------------------------------------------------------------------------------
  const touching = new Map<string, number>();
  for (let y = b.y; y < b.y + b.height; y++) {
    for (let x = b.x; x < b.x + b.width - 1; x++) {
      const i = y * w + x;
      for (const j of [i + 1, i + w]) {
        if (j >= n) continue;
        const la = labels[i]!;
        const lb = labels[j]!;
        if (la && lb && la !== lb) {
          const key = [roles[la - 1], roles[lb - 1]].sort().join('|');
          touching.set(key, (touching.get(key) ?? 0) + 1);
        }
      }
    }
  }
  const seamPairs = new Set(chords.map((c) => [seamParts(c).parent, seamParts(c).child].sort().join('|')));
  const fixedNames = new Set([...fixedRoles].map((k) => roles[k]));
  for (const [key, count] of touching) {
    // parts drawn by hand (lasso / brush) touch their neighbours on purpose
    if (key.split('|').some((r) => fixedNames.has(r))) continue;
    if (count >= 6 && !seamPairs.has(key)) {
      const [r1, r2] = key.split('|');
      warnings.push(`${r1} and ${r2} touch without a seam between them (${count} px) — split along the ink line. Add a seam if it looks wrong.`);
    }
  }

  const grown = growLabels(labels, w, h, inFig);
  const fallback = (roleIndex.get('torso') ?? 0) + 1;
  const regionOf = new Int8Array(n).fill(-1);
  const areas: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    if (!inFig[i]) continue;
    const lab = grown[i] || fallback;
    regionOf[i] = lab - 1;
    const r = roles[lab - 1]!;
    areas[r] = (areas[r] ?? 0) + 1;
  }
  for (const r of roles) {
    if (!areas[r]) warnings.push(`No pixels ended up in ${r} — check its seam placement.`);
  }

  // Orphan fragments: small pieces of a role that are not connected to its main
  // body (e.g. a dangling strap cut off a wristband) would stay behind when the
  // part moves. Hand them to the neighbouring role they touch most.
  let reassigned = 0;
  for (const r of roles) {
    const idx = roleIndex.get(r)!;
    if (fixedRoles.has(idx)) continue; // the user drew this part exactly
    const on = new Uint8Array(n);
    let any = false;
    for (let y = b.y; y < b.y + b.height; y++) {
      for (let x = b.x; x < b.x + b.width; x++) {
        const i = y * w + x;
        if (regionOf[i] === idx) {
          on[i] = 1;
          any = true;
        }
      }
    }
    if (!any) continue;
    const comp = labelComponents(w, h, on, 8);
    if (comp.components.length < 2) continue;
    const main = comp.components.reduce((m, c) => (c.area > m.area ? c : m));
    for (const c of comp.components) {
      if (c === main || c.area > main.area * 0.25) continue;
      const votes = new Map<number, number>();
      const bb = c.bounds;
      for (let y = bb.y; y < bb.y + bb.height; y++) {
        for (let x = bb.x; x < bb.x + bb.width; x++) {
          const i = y * w + x;
          if (comp.labels[i] !== c.label) continue;
          for (const j of [i - 1, i + 1, i - w, i + w]) {
            if (j < 0 || j >= n) continue;
            const o = regionOf[j]!;
            if (o >= 0 && o !== idx) votes.set(o, (votes.get(o) ?? 0) + 1);
          }
        }
      }
      let best = -1;
      let bestVotes = 0;
      for (const [o, v] of votes) {
        if (v > bestVotes) {
          bestVotes = v;
          best = o;
        }
      }
      if (best < 0) continue;
      for (let y = bb.y; y < bb.y + bb.height; y++) {
        for (let x = bb.x; x < bb.x + bb.width; x++) {
          const i = y * w + x;
          if (comp.labels[i] === c.label) regionOf[i] = best;
        }
      }
      areas[r] = (areas[r] ?? 0) - c.area;
      areas[roles[best]!] = (areas[roles[best]!] ?? 0) + c.area;
      reassigned++;
    }
  }
  if (reassigned > 0) {
    warnings.push(`Re-attached ${reassigned} loose fragment${reassigned > 1 ? 's' : ''} to the part they touch.`);
  }

  return { regionOf, roles, chords, frames: frameRec, warnings, areas };
}

// ---------------------------------------------------------------------------
// Joint seams (elbow / wrist / knee / ankle)
// ---------------------------------------------------------------------------

export interface JointCutOptions {
  elbows: boolean;
  wrists: boolean;
  knees: boolean;
  ankles: boolean;
}

export const DEFAULT_JOINT_CUTS: JointCutOptions = { elbows: true, wrists: false, knees: true, ankles: true };

/** `p` if it lies on the mask, else the nearest mask pixel within `radius` (null if none). */
function snapIntoMask(mask: Mask, p: Point, radius: number): Point | null {
  const w = mask.width;
  const h = mask.height;
  const px = Math.round(p.x);
  const py = Math.round(p.y);
  if (px >= 0 && py >= 0 && px < w && py < h && mask.data[py * w + px]) return { x: px, y: py };
  let best: Point | null = null;
  let bd = Infinity;
  for (let y = Math.max(0, py - radius); y <= Math.min(h - 1, py + radius); y++) {
    for (let x = Math.max(0, px - radius); x <= Math.min(w - 1, px + radius); x++) {
      if (!mask.data[y * w + x]) continue;
      const d = (x - px) ** 2 + (y - py) ** 2;
      if (d < bd) {
        bd = d;
        best = { x, y };
      }
    }
  }
  if (!best) return null;
  // step a little further in so the cut crosses the middle of the limb, not its outline
  const dx = best.x - px;
  const dy = best.y - py;
  const l = Math.hypot(dx, dy) || 1;
  let run = 0;
  for (let k = 1; k <= radius; k++) {
    const x = Math.round(best.x + (dx / l) * k);
    const y = Math.round(best.y + (dy / l) * k);
    if (x < 0 || y < 0 || x >= w || y >= h || !mask.data[y * w + x]) break;
    run = k;
  }
  return { x: Math.round(best.x + (dx / l) * (run / 2)), y: Math.round(best.y + (dy / l) * (run / 2)) };
}

/**
 * Proposes joint seams across already-cut limbs: perpendicular to the limb's
 * axis (from its shoulder/hip pivot to its far tip), spanning only that limb's
 * own pixels so a cut never reaches into the body.
 */
export function proposeJointSeams(fig: FigureInput, cut: CutResult, opts: JointCutOptions): Seam[] {
  const { mask } = fig;
  const w = mask.width;
  const h = mask.height;
  const seams: Seam[] = [];
  const limbs: Array<{ part: string; root: string; joints: Array<[string, number, boolean]> }> = [
    { part: 'arm_l', root: 'shoulder_l', joints: [['elbow_l', 0.48, opts.elbows], ['wrist_l', 0.8, opts.wrists]] },
    { part: 'arm_r', root: 'shoulder_r', joints: [['elbow_r', 0.48, opts.elbows], ['wrist_r', 0.8, opts.wrists]] },
    { part: 'leg_l', root: 'hip_l', joints: [['knee_l', 0.5, opts.knees], ['ankle_l', 0.8, opts.ankles]] },
    { part: 'leg_r', root: 'hip_r', joints: [['knee_r', 0.5, opts.knees], ['ankle_r', 0.8, opts.ankles]] },
  ];
  for (const limb of limbs) {
    const k = cut.roles.indexOf(limb.part);
    if (k < 0 || !(cut.areas[limb.part]! > 200)) continue;
    if (!limb.joints.some(([, , on]) => on)) continue;
    // limb-only mask
    const only: Mask = { width: w, height: h, data: new Uint8Array(w * h) };
    let minY = h;
    let sx = 0;
    let sn = 0;
    for (let i = 0; i < cut.regionOf.length; i++) {
      if (cut.regionOf[i] !== k) continue;
      only.data[i] = 255;
      const y = (i - (i % w)) / w;
      if (y < minY) minY = y;
    }
    for (let i = minY * w; i < Math.min(w * h, (minY + 6) * w); i++) {
      if (only.data[i]) {
        sx += i % w;
        sn++;
      }
    }
    const f = cut.frames[limb.root];
    const pivot: Point = f ? f.mid : { x: sn ? sx / sn : 0, y: minY };
    // arms: tip = farthest pixel (fingertips); legs: bottom centre of the sole,
    // so knee/ankle cuts stay level even when the foot points sideways
    let tip = pivot;
    if (limb.part.startsWith('leg')) {
      let maxY = 0;
      for (let i = 0; i < only.data.length; i++) if (only.data[i]) maxY = Math.max(maxY, (i - (i % w)) / w);
      let bx = 0;
      let bn = 0;
      const band = Math.max(3, Math.round((maxY - minY) * 0.06));
      for (let y = maxY - band; y <= maxY; y++) {
        for (let x = 0; x < w; x++) {
          if (only.data[y * w + x]) {
            bx += x;
            bn++;
          }
        }
      }
      tip = { x: bn ? bx / bn : pivot.x, y: maxY };
    } else {
      let best = -1;
      for (let i = 0; i < only.data.length; i++) {
        if (!only.data[i]) continue;
        const x = i % w;
        const y = (i - x) / w;
        const d = (x - pivot.x) ** 2 + (y - pivot.y) ** 2;
        if (d > best) {
          best = d;
          tip = { x, y };
        }
      }
    }
    const ax = tip.x - pivot.x;
    const ay = tip.y - pivot.y;
    const len = Math.hypot(ax, ay);
    if (len < 20) continue;
    const perp = { x: -ay / len, y: ax / len };
    for (const [id, t, on] of limb.joints) {
      if (!on) continue;
      // A bent limb (fist raised, elbow out) leaves the straight pivot→tip line: snap the
      // joint point onto the nearest pixel of the limb so the cut still crosses it.
      const q = snapIntoMask(only, { x: pivot.x + ax * t, y: pivot.y + ay * t }, Math.round(len * 0.35));
      if (!q) continue;
      const e1 = castToEdge(only, q, perp, len);
      const e2 = castToEdge(only, q, { x: -perp.x, y: -perp.y }, len);
      if (Math.hypot(e1.x - e2.x, e1.y - e2.y) < 4) continue;
      const pad = (p: Point, d: Point) => ({ x: p.x + d.x * 2, y: p.y + d.y * 2 });
      seams.push({
        id,
        points: [pad(e2, { x: -perp.x, y: -perp.y }), pad(e1, perp)],
        extendStart: false,
        extendEnd: false,
      });
    }
  }
  return seams;
}
