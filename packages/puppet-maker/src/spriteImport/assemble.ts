import type {
  GarmentDefinition,
  GarmentPieceData,
  PuppetDefinition,
  PuppetRigData,
  PuppetRigNodeData,
} from '../../../../shared/src/schemas.ts';
import type { BuiltGarment } from './garments.ts';
import { DEFAULT_BEND } from '../engine/skin.ts';
import { onionFill } from './background.ts';
import { type CutResult, type SeamChord, seamParts } from './cutter.ts';
import type { ViewName } from './layout.ts';
import { type PartSpec, isLimbKind, isSegmentKind, makePart, mirrorId, mirrorPart } from './parts.ts';
import {
  type Point,
  type Rect,
  type RgbaImage,
  createImage,
  distanceFromSeeds,
  flipImageX,
  pointInPolygon,
  resizeImage,
} from './raster.ts';

/**
 * Turns cut regions into rig-ready part sprites and a `rig.json`-compatible
 * puppet definition.
 *
 * Hidden-area handling (so parts survive big rotations: jumps, throws,
 * reaching into a chest, swinging held items, hair swaying):
 *  - **Joint cap**: at a seam, the part drawn on top keeps a rounded lip of the
 *    original pixels from across the seam. At rest the composite is
 *    pixel-identical to the source art; in motion the joint reads as a
 *    rounded overlap.
 *  - **Underlap**: the part drawn underneath is extended across the seam
 *    (extruding its own cross-section), clipped to where the top part covers
 *    it — invisible at rest, fills the gap when it rotates.
 *  - **Hidden fill**: wherever a part lies *under* another part without a seam
 *    between them (hair behind an arm, an arm resting against the body), it is
 *    grown a few pixels under the covering part with inpainted colours.
 *  - **Joint overlap** (renderer): single-sprite bent limbs draw each segment a
 *    few pixels past the elbow/knee cut so bending never shows a crack.
 */

export interface JointFillSettings {
  /** Rounded lip kept by the top part, as a fraction of the seam half-length (0 = none). */
  capDepth: number;
  /**
   * How the hidden extension is painted: `extrude` continues the limb's
   * cross-section at the cut (clean, follows outlines); `mirror` reflects the
   * pixels below the cut (more texture, can pick up nearby edges).
   */
  underlapFill: 'extrude' | 'mirror';
  /** Hidden extension of the lower part, as a fraction of the seam half-length (0 = none). */
  underlapDepth: number;
  /** Extra neck stump under the head (fraction of the neck seam half-length). */
  neckUnderlap: number;
  /** Pixels a part is grown under any part covering it (no seam between them). */
  hiddenFill: number;
  /** Rows of overlap drawn past elbow/knee cuts when single-sprite limbs bend. */
  jointOverlap: number;
  /**
   * Soft joints (0 = rigid paper hinges, 1 = the default softness per joint, up to 2): segmented
   * limbs bend their art around knees, elbows, ankles and wrists, thighs stay pinned to the hips.
   */
  softJoints?: number;
  /**
   * Fill a part completely underneath any part lying on top of it inside its
   * outline (a wing or a leg drawn over the body, an arm across the chest), so
   * moving that part never opens a hole.
   */
  fillEnclosed?: boolean;
}

export const DEFAULT_JOINT_FILL: JointFillSettings = {
  capDepth: 0.35,
  underlapFill: 'extrude',
  underlapDepth: 1.0,
  neckUnderlap: 0.5,
  hiddenFill: 8,
  jointOverlap: 6,
  fillEnclosed: true,
  softJoints: 1,
};

export type BackViewMode = 'sheet' | 'mirror' | 'same';

export interface OutputSettings {
  id: string;
  name: string;
  /** World-space height (units) — existing puppets are ~2.0–2.4. */
  worldHeight: number;
  /** Target pixels per world unit for the exported sprites (existing rigs ≈ 250). */
  pixelsPerUnit: number;
  /** How to produce the back view when the sheet has none (or to override it). */
  backView: BackViewMode;
  /** Which way the art faces (the natural walk strides that way). */
  facing: 'right' | 'left';
}

export const DEFAULT_OUTPUT: OutputSettings = {
  id: 'imported_character',
  name: 'Imported Character',
  worldHeight: 2.2,
  pixelsPerUnit: 250,
  backView: 'sheet',
  facing: 'right',
};

/** User-adjustable rig overrides, in sheet coordinates (before placement offsets). Keyed by part id. */
export interface RigOverrides {
  pivots?: Record<string, Point>;
  /** Elbow/knee and wrist/ankle positions of single-sprite limbs. */
  joints?: Record<string, [Point, Point]>;
  hands?: Partial<Record<'hand_l' | 'hand_r', Point>>;
  /** Rest hand axis per grip (rig degrees, y up: wrist → knuckles). Default: wrist → grip point. */
  grips?: Partial<Record<'hand_l' | 'hand_r', { axis?: number }>>;
  /**
   * Finger overlay region per hand (sheet polygon): the part of the hand drawn over a held item's
   * handle. `false` = no overlay. Default: the hand beyond the grip point (engine/held.ts).
   */
  fingers?: Partial<Record<'hand_l' | 'hand_r', Point[] | false>>;
  /** Limb depth rules of this view (rig `limbDepth`): an arm that stays in front, the front leg … */
  limbs?: Partial<Record<'arm_l' | 'arm_r' | 'leg_l' | 'leg_r', 'rig' | 'swing' | 'front' | 'back'>>;
  /** Translation applied to separately drawn parts to assemble them. */
  offsets?: Record<string, Point>;
  /** Legacy draw-order overrides (part specs carry the order now). */
  order?: Record<string, number>;
}

export interface BuiltPart {
  /** Part id (kept as `role` for compatibility: arm_l, forearm_l, hair_1 …). */
  role: string;
  spec: PartSpec;
  /** Full-resolution sprite in sheet pixel scale. */
  sprite: RgbaImage;
  /** Sheet coordinates of the sprite's top-left (after assembly offset). */
  origin: Point;
  pivot: Point;
  /** Internal elbow/knee + wrist/ankle of a single-sprite limb. */
  joints: [Point, Point] | null;
  tip: Point | null;
  /** Lowest contact points (heel, toe) for feet-on-ground walking (sheet coords). */
  sole: [Point, Point] | null;
  order: number;
  cut: boolean;
  /** Assembly translation applied to a separately drawn part (sheet px). */
  offset: Point;
  /** Pixels added as cap / underlap / hidden fill. */
  fillStats: { cap: number; underlap: number; hidden: number };
  /**
   * The part's own visible pixels (sprite-local, 1 = drawn in the art, 0 = hidden fill / underlap).
   * Tips, bone axes and grip points are measured on these, so an underlap reaching up into the
   * forearm can't make a hand "point" back at the elbow.
   */
  own?: Uint8Array;
}

export interface BuiltView {
  view: ViewName;
  parts: BuiltPart[];
  hands: Partial<Record<'hand_l' | 'hand_r', Point>>;
  /** Part each grip node hangs from. */
  handParents: Partial<Record<'hand_l' | 'hand_r', string>>;
  /** Rest hand axis per grip (rig degrees, y up). */
  grips?: Partial<Record<'hand_l' | 'hand_r', { axis: number }>>;
  /** Finger overlay region per hand (sheet polygon) — see RigOverrides.fingers. */
  fingers?: Partial<Record<'hand_l' | 'hand_r', Point[]>>;
  /** Limb depth rules (RigOverrides.limbs). */
  limbs?: RigOverrides['limbs'];
  /** Sheet-space ground line and centre used as rig origin. */
  groundY: number;
  originX: number;
  topY: number;
  mirroredFrom?: ViewName;
}

// ---------------------------------------------------------------------------

function ellipseWeight(lat: number, depth: number, halfLen: number, maxDepth: number): number {
  if (depth <= 0 || maxDepth <= 0) return 0;
  const u = lat / Math.max(1, halfLen);
  const v = depth / maxDepth;
  const r = Math.sqrt(u * u + v * v);
  const px = (1 - r) * Math.min(halfLen, maxDepth);
  return Math.max(0, Math.min(1, px + 0.5));
}

/** Looks up a part spec, inventing a rigid accessory for unknown ids. */
function specOf(specs: PartSpec[], id: string): PartSpec {
  return specs.find((s) => s.id === id) ?? makePart(id, 'accessory', null, 'torso', false, id);
}

/**
 * Builds full-resolution part sprites for one view (sheet pixel scale).
 */
export function buildViewParts(
  view: ViewName,
  cutout: RgbaImage,
  cut: CutResult | null,
  separate: Array<{ role: string; islandId: number; bounds: Rect }>,
  labels: Int32Array,
  centerX: number,
  fill: JointFillSettings,
  overrides: RigOverrides = {},
  specs: PartSpec[] = []
): BuiltView {
  const w = cutout.width;
  const h = cutout.height;
  const n = w * h;

  const roleOf = new Int16Array(n).fill(-1);
  const roles: string[] = [];
  const idx = (r: string) => {
    let i = roles.indexOf(r);
    if (i < 0) {
      roles.push(r);
      i = roles.length - 1;
    }
    return i;
  };
  const cutRoles = new Set<string>();
  if (cut) {
    const map = cut.roles.map((r) => idx(r));
    for (let i = 0; i < n; i++) {
      const r = cut.regionOf[i]!;
      if (r >= 0) roleOf[i] = map[r]!;
    }
    for (const r of cut.roles) if (cut.areas[r]) cutRoles.add(r);
  }
  for (const s of separate) {
    const k = idx(s.role);
    const b = s.bounds;
    for (let y = b.y; y < b.y + b.height; y++) {
      for (let x = b.x; x < b.x + b.width; x++) {
        const i = y * w + x;
        if (labels[i] === s.islandId && cutout.data[i * 4 + 3]! > 0) roleOf[i] = k;
      }
    }
  }
  const spec = (r: string) => {
    const sp = specOf(specs, r);
    const o = overrides.order?.[r];
    return o != null ? { ...sp, order: o } : sp;
  };
  const orderOf = (r: string) => spec(r).order;

  const partAlpha = roles.map(() => new Float32Array(n));
  const partColor = roles.map(() => null as Uint8Array | null);
  const bounds = roles.map(() => ({ x0: w, y0: h, x1: -1, y1: -1 }));
  const grow = (k: number, x: number, y: number) => {
    const bb = bounds[k]!;
    if (x < bb.x0) bb.x0 = x;
    if (y < bb.y0) bb.y0 = y;
    if (x > bb.x1) bb.x1 = x;
    if (y > bb.y1) bb.y1 = y;
  };
  for (let i = 0; i < n; i++) {
    const k = roleOf[i]!;
    if (k < 0) continue;
    partAlpha[k]![i] = cutout.data[i * 4 + 3]! / 255;
    grow(k, i % w, Math.floor(i / w));
  }
  // Overlay parts (breasts / soft bodies) also stay in their parent's sprite so a
  // jiggle never reveals a hole underneath.
  for (let k = 0; k < roles.length; k++) {
    const sp = spec(roles[k]!);
    if (!sp.overlay) continue;
    const pk = roles.indexOf(sp.parent || 'torso');
    if (pk < 0 || pk === k) continue;
    for (let i = 0; i < n; i++) {
      if (roleOf[i] !== k) continue;
      partAlpha[pk]![i] = cutout.data[i * 4 + 3]! / 255;
      grow(pk, i % w, Math.floor(i / w));
    }
  }
  const fillStats = roles.map(() => ({ cap: 0, underlap: 0, hidden: 0 }));
  const colorsFor = (k: number) => {
    let c = partColor[k];
    if (!c) {
      c = new Uint8Array(n * 4);
      partColor[k] = c;
    }
    return c;
  };

  // ---- Joint caps & underlaps for every seam that actually split two parts ----
  const chords: SeamChord[] = cut?.chords ?? [];
  const frames = cut?.frames ?? {};
  for (const chord of chords) {
    const { parent, child } = seamParts(chord);
    const f = frames[chord.id];
    if (!f || !cutRoles.has(parent) || !cutRoles.has(child)) continue;
    const over = orderOf(child) >= orderOf(parent) ? child : parent;
    const under = over === child ? parent : child;
    const kOver = roles.indexOf(over);
    const kUnder = roles.indexOf(under);
    // Unit normal pointing into the OVER part's side
    const sign = over === child ? 1 : -1;
    const nx = f.normal.x * sign;
    const ny = f.normal.y * sign;
    const halfLen = Math.max(4, f.halfLen);
    const reach = Math.ceil(halfLen * Math.max(fill.capDepth, fill.underlapDepth, fill.neckUnderlap) + 4);
    const x0 = Math.max(0, Math.floor(Math.min(f.a.x, f.b.x) - reach));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(f.a.x, f.b.x) + reach));
    const y0 = Math.max(0, Math.floor(Math.min(f.a.y, f.b.y) - reach));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(f.a.y, f.b.y) + reach));

    const overCovered = (x: number, y: number): boolean => {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) return false;
          const j = yy * w + xx;
          if (roleOf[j] !== kOver || cutout.data[j * 4 + 3]! < 250) return false;
        }
      }
      return true;
    };

    // Cross-section of the under part just past the cut, per lateral offset.
    const profLen = Math.ceil(halfLen) + 4;
    const profile = new Int32Array(profLen * 2 + 1).fill(-1);
    for (let t = -profLen; t <= profLen; t++) {
      for (const depth of [4, 5, 6, 3, 8, 10]) {
        const px = Math.round(f.mid.x + f.tangent.x * t - nx * depth);
        const py = Math.round(f.mid.y + f.tangent.y * t - ny * depth);
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        const j = py * w + px;
        if (roleOf[j] === kUnder && cutout.data[j * 4 + 3]! >= 200) {
          profile[t + profLen] = j;
          break;
        }
      }
    }
    // Lateral span where the under part actually crosses the cut.
    let tMin = Infinity;
    let tMax = -Infinity;
    for (let t = 0; t < profile.length; t++) {
      if (profile[t]! >= 0) {
        tMin = Math.min(tMin, t - profLen);
        tMax = Math.max(tMax, t - profLen);
      }
    }
    if (!Number.isFinite(tMin)) continue;
    const tCenter = (tMin + tMax) / 2;
    const spanHalf = Math.max(3, (tMax - tMin) / 2 + 1);
    const capDepth = fill.capDepth * spanHalf;
    const underDepth = (chord.id === 'neck' ? fill.neckUnderlap : fill.underlapDepth) * spanHalf;
    for (let t = 0; t < profile.length; t++) {
      if (profile[t]! >= 0) continue;
      for (let d = 1; d < profile.length; d++) {
        const a = t - d >= 0 ? profile[t - d]! : -1;
        const b2 = t + d < profile.length ? profile[t + d]! : -1;
        if (a >= 0 || b2 >= 0) {
          profile[t] = a >= 0 ? a : b2;
          break;
        }
      }
    }

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x;
        const rx = x - f.mid.x;
        const ry = y - f.mid.y;
        const depthOver = rx * nx + ry * ny; // >0 = over side
        const lat = rx * f.tangent.x + ry * f.tangent.y;
        if (depthOver < 0) {
          // CAP: original pixels of the under part, kept by the over part
          if (capDepth > 0 && roleOf[i] === kUnder) {
            const wgt = ellipseWeight(lat - tCenter, -depthOver, spanHalf, capDepth);
            if (wgt > 0) {
              const a = (cutout.data[i * 4 + 3]! / 255) * wgt;
              if (a > partAlpha[kOver]![i]!) {
                partAlpha[kOver]![i] = a;
                grow(kOver, x, y);
                fillStats[kOver]!.cap++;
              }
            }
          }
        } else if (underDepth > 0 && roleOf[i] === kOver && (depthOver < 2.5 || overCovered(x, y))) {
          // UNDERLAP: hidden extension of the under part below the over part
          const wgt = ellipseWeight(lat - tCenter, Math.max(0.5, depthOver), spanHalf, underDepth);
          if (wgt <= 0 || partAlpha[kUnder]![i]! >= wgt) continue;
          partAlpha[kUnder]![i] = wgt;
          grow(kUnder, x, y);
          fillStats[kUnder]!.underlap++;
          let col = -1;
          if (fill.underlapFill === 'extrude') {
            col = profile[Math.max(-profLen, Math.min(profLen, Math.round(lat))) + profLen]!;
          } else {
            const mx = Math.round(x - 2 * depthOver * nx);
            const my = Math.round(y - 2 * depthOver * ny);
            if (mx >= 0 && my >= 0 && mx < w && my < h) {
              const j = my * w + mx;
              if (roleOf[j] === kUnder && cutout.data[j * 4 + 3]! >= 200) col = j;
            }
          }
          const colors = colorsFor(kUnder);
          if (col < 0) {
            if (colors[i * 4 + 3] !== 1) colors[i * 4 + 3] = 2;
          } else {
            colors[i * 4] = cutout.data[col * 4]!;
            colors[i * 4 + 1] = cutout.data[col * 4 + 1]!;
            colors[i * 4 + 2] = cutout.data[col * 4 + 2]!;
            colors[i * 4 + 3] = 1;
          }
        }
      }
    }
  }

  // ---- Hidden fill: grow each part a little under any part drawn above it ----
  if (fill.hiddenFill > 0) {
    const D = fill.hiddenFill;
    for (let k = 0; k < roles.length; k++) {
      const bb = bounds[k]!;
      if (bb.x1 < 0) continue;
      const rx0 = Math.max(0, bb.x0 - D - 1);
      const ry0 = Math.max(0, bb.y0 - D - 1);
      const rw = Math.min(w - 1, bb.x1 + D + 1) - rx0 + 1;
      const rh = Math.min(h - 1, bb.y1 + D + 1) - ry0 + 1;
      const seeds = new Uint8Array(rw * rh);
      for (let y = 0; y < rh; y++) {
        for (let x = 0; x < rw; x++) {
          const i = (ry0 + y) * w + rx0 + x;
          if (roleOf[i] === k && cutout.data[i * 4 + 3]! >= 128) seeds[y * rw + x] = 1;
        }
      }
      const dist = distanceFromSeeds(rw, rh, seeds);
      const myOrder = orderOf(roles[k]!);
      const aboveMe = roles.map((r) => orderOf(r) > myOrder);
      let added = 0;
      for (let y = 0; y < rh; y++) {
        for (let x = 0; x < rw; x++) {
          const d = dist[y * rw + x]!;
          if (d <= 0 || d > D) continue;
          const i = (ry0 + y) * w + rx0 + x;
          const o = roleOf[i]!;
          if (o < 0 || o === k || !aboveMe[o] || cutout.data[i * 4 + 3]! < 250) continue;
          if (partAlpha[k]![i]! > 0) continue;
          partAlpha[k]![i] = 1;
          grow(k, rx0 + x, ry0 + y);
          const colors = colorsFor(k);
          colors[i * 4 + 3] = 2; // inpaint
          added++;
        }
      }
      fillStats[k]!.hidden = added;
    }
  }

  // ---- Enclosed fill: a part lying on top of another, inside its outline ----------------
  // (both across the row and down the column the pixel lies between pixels of the
  // part below) leaves a hole when it moves: fill that part in completely there.
  if (fill.fillEnclosed !== false) {
    for (let k = 0; k < roles.length; k++) {
      const bb = bounds[k]!;
      if (bb.x1 < 0) continue;
      const bw = bb.x1 - bb.x0 + 1;
      const bh = bb.y1 - bb.y0 + 1;
      const rowMin = new Int32Array(bh).fill(w);
      const rowMax = new Int32Array(bh).fill(-1);
      const colMin = new Int32Array(bw).fill(h);
      const colMax = new Int32Array(bw).fill(-1);
      for (let y = bb.y0; y <= bb.y1; y++) {
        for (let x = bb.x0; x <= bb.x1; x++) {
          const i = y * w + x;
          if (roleOf[i] !== k || cutout.data[i * 4 + 3]! < 128) continue;
          const ry = y - bb.y0;
          const cx = x - bb.x0;
          if (x < rowMin[ry]!) rowMin[ry] = x;
          if (x > rowMax[ry]!) rowMax[ry] = x;
          if (y < colMin[cx]!) colMin[cx] = y;
          if (y > colMax[cx]!) colMax[cx] = y;
        }
      }
      const myOrder = orderOf(roles[k]!);
      const coverOk = roles.map((r) => orderOf(r) > myOrder && !spec(r).overlay);
      const margin = 3; // keep a little distance from the outline itself
      let added = 0;
      for (let y = bb.y0; y <= bb.y1; y++) {
        const ry = y - bb.y0;
        if (rowMax[ry]! < 0) continue;
        for (let x = Math.max(bb.x0, rowMin[ry]! + margin); x <= Math.min(bb.x1, rowMax[ry]! - margin); x++) {
          const cx = x - bb.x0;
          if (y <= colMin[cx]! + margin || y >= colMax[cx]! - margin) continue;
          const i = y * w + x;
          const o = roleOf[i]!;
          if (o < 0 || o === k || !coverOk[o] || partAlpha[k]![i]! > 0) continue;
          partAlpha[k]![i] = 1;
          const colors = colorsFor(k);
          colors[i * 4 + 3] = 2; // inpaint
          added++;
        }
      }
      fillStats[k]!.hidden += added;
    }
  }

  // ---- Seam pivots: centre of the child's own pixels along its cut ---------------------
  const seamPivot = new Map<string, Point>();
  for (const chord of chords) {
    const { child } = seamParts(chord);
    const f = frames[chord.id];
    if (!f || chord.id === 'crotch' || !cutRoles.has(child)) continue;
    const kc = roles.indexOf(child);
    const reach = Math.ceil(f.halfLen + 8);
    let sx = 0;
    let sy = 0;
    let cnt = 0;
    for (let y = Math.max(0, Math.floor(f.mid.y - reach)); y <= Math.min(h - 1, f.mid.y + reach); y++) {
      for (let x = Math.max(0, Math.floor(f.mid.x - reach)); x <= Math.min(w - 1, f.mid.x + reach); x++) {
        const i = y * w + x;
        if (roleOf[i] !== kc) continue;
        const rx = x - f.mid.x;
        const ry = y - f.mid.y;
        const depth = rx * f.normal.x + ry * f.normal.y;
        const lat = rx * f.tangent.x + ry * f.tangent.y;
        if (depth >= 0 && depth <= 6 && Math.abs(lat) <= f.halfLen + 2) {
          sx += x;
          sy += y;
          cnt++;
        }
      }
    }
    if (cnt >= 10) seamPivot.set(child, { x: sx / cnt, y: sy / cnt });
  }

  // ---- Attachment pivots for parts without a seam (painted hair, accessories) ----------
  const attachPivot = (k: number): Point | null => {
    const sp = spec(roles[k]!);
    const parentIdx = roles.indexOf(sp.parent || 'torso');
    if (parentIdx < 0) return null;
    const bb = bounds[k]!;
    let sx = 0;
    let sy = 0;
    let cnt = 0;
    for (let y = Math.max(1, bb.y0); y <= Math.min(h - 2, bb.y1); y++) {
      for (let x = Math.max(1, bb.x0); x <= Math.min(w - 2, bb.x1); x++) {
        const i = y * w + x;
        if (roleOf[i] !== k) continue;
        if (roleOf[i - 1] === parentIdx || roleOf[i + 1] === parentIdx || roleOf[i - w] === parentIdx || roleOf[i + w] === parentIdx) {
          sx += x;
          sy += y;
          cnt++;
        }
      }
    }
    return cnt >= 3 ? { x: sx / cnt, y: sy / cnt } : null;
  };

  // ---- Materialise sprites ---------------------------------------------------------------
  const parts: BuiltPart[] = [];
  const present = new Set(roles.filter((_, k) => bounds[k]!.x1 >= 0));
  for (let k = 0; k < roles.length; k++) {
    const role = roles[k]!;
    const bb = bounds[k]!;
    if (bb.x1 < 0) continue;
    const sp = spec(role);
    const pad = 2;
    const rect: Rect = {
      x: bb.x0 - pad,
      y: bb.y0 - pad,
      width: bb.x1 - bb.x0 + 1 + pad * 2,
      height: bb.y1 - bb.y0 + 1 + pad * 2,
    };
    const sprite = createImage(rect.width, rect.height);
    const own = new Uint8Array(rect.width * rect.height);
    const known = new Uint8Array(rect.width * rect.height);
    const target = new Uint8Array(rect.width * rect.height);
    const colors = partColor[k];
    for (let y = 0; y < rect.height; y++) {
      const sy = rect.y + y;
      if (sy < 0 || sy >= h) continue;
      for (let x = 0; x < rect.width; x++) {
        const sx = rect.x + x;
        if (sx < 0 || sx >= w) continue;
        const i = sy * w + sx;
        const a = partAlpha[k]![i]!;
        if (a <= 0) continue;
        const d = (y * rect.width + x) * 4;
        const li = y * rect.width + x;
        if (roleOf[i] === k && a >= 0.5) own[li] = 1;
        const marker = colors ? colors[i * 4 + 3]! : 0;
        if (marker === 1) {
          sprite.data[d] = colors![i * 4]!;
          sprite.data[d + 1] = colors![i * 4 + 1]!;
          sprite.data[d + 2] = colors![i * 4 + 2]!;
          known[li] = 1;
        } else if (marker === 0 && roleOf[i]! >= 0) {
          sprite.data[d] = cutout.data[i * 4]!;
          sprite.data[d + 1] = cutout.data[i * 4 + 1]!;
          sprite.data[d + 2] = cutout.data[i * 4 + 2]!;
          known[li] = 1;
        } else {
          target[li] = 1;
        }
        sprite.data[d + 3] = Math.round(a * 255);
      }
    }
    if (target.some((v) => v === 1)) inpaintHidden(sprite, known, target);

    const pivot =
      overrides.pivots?.[role] ??
      seamPivot.get(role) ??
      // built-in limbs come from seams; custom limbs (a spider's legs) hang from where they touch their parent
      ((cutRoles.has(role) && (sp.kind === 'torso' || sp.kind === 'head' || (isLimbKind(sp.kind) && sp.builtin))) || sp.overlay ? null : attachPivot(k)) ??
      defaultPivot(sp, cut, centerX, rect, sprite);
    const limbLike = isLimbKind(sp.kind) || isSegmentKind(sp.kind);
    const tip = limbLike ? farthestPoint(sprite, rect, pivot, own) : null;
    // single-sprite limbs (no segment below them) bend internally at joints
    const hasChildSegment = [...present].some((r) => r !== role && spec(r).parent === role && isSegmentKind(spec(r).kind));
    let joints: [Point, Point] | null = null;
    if (isLimbKind(sp.kind) && tip && !hasChildSegment) {
      const arm = sp.kind === 'arm' || sp.kind === 'extra_arm';
      joints =
        overrides.joints?.[role] ??
        bentJoints(sprite, rect, pivot, tip) ??
        [alongAxis(sprite, rect, pivot, tip, arm ? 0.5 : 0.48), alongAxis(sprite, rect, pivot, tip, arm ? 0.84 : 0.8)];
    }
    parts.push({
      role,
      spec: sp,
      sprite,
      origin: { x: rect.x, y: rect.y },
      pivot,
      joints,
      tip,
      sole: null,
      order: sp.order,
      cut: cutRoles.has(role),
      offset: { x: 0, y: 0 },
      fillStats: fillStats[k]!,
      own,
    });
  }

  // ---- Assemble separately drawn parts (close the layout gap; neck before head) ----------
  const torso = parts.find((p) => p.role === 'torso');
  const assembleOrder = [...parts.filter((p) => p.role === 'neck'), ...parts.filter((p) => p.role !== 'neck')];
  for (const p of assembleOrder) {
    if (p.cut || p.role === 'torso') continue;
    const off = overrides.offsets?.[p.role] ?? (torso ? autoAssembleOffset(p, torso, parts) : { x: 0, y: 0 });
    applyOffset(p, off);
  }

  // ---- Soles: lowest part of each leg chain touches the ground when walking -------------
  // (any leg-driven part with no leg-driven part hanging below it: feet, single-sprite
  // legs, every leg of a quadruped or a spider)
  const legDriven = (p: BuiltPart) => p.spec.motion.type === 'limb' && p.spec.motion.chain === 'leg';
  for (const p of parts) {
    if (!legDriven(p)) continue;
    if (parts.some((c) => c !== p && c.spec.parent === p.role && legDriven(c))) continue;
    p.sole = soleOf(p);
  }

  // ---- Hands (grip points) on the deepest arm segment -----------------------------------
  const hands: BuiltView['hands'] = {};
  const handParents: BuiltView['handParents'] = {};
  const grips: NonNullable<BuiltView['grips']> = {};
  const fingers: NonNullable<BuiltView['fingers']> = {};
  for (const side of ['l', 'r'] as const) {
    const hand = side === 'l' ? 'hand_l' : 'hand_r';
    const chain = ['palm_' + side, 'forearm_' + side, 'arm_' + side]
      .map((id) => parts.find((p) => p.role === id))
      .filter((p): p is BuiltPart => !!p);
    const deepest = chain[0];
    if (!deepest) continue;
    handParents[hand] = deepest.role;
    const o = overrides.hands?.[hand];
    if (o) hands[hand] = { x: o.x + deepest.offset.x, y: o.y + deepest.offset.y };
    else if (deepest.spec.kind === 'hand') hands[hand] = centroidOf(deepest) ?? deepest.pivot;
    else hands[hand] = handPoint(deepest);
    // grip frame: the hand's rest axis and the finger overlay drawn over a held item
    const g = hands[hand]!;
    const tip = deepest.tip ?? g;
    const toward = deepest.spec.kind === 'hand' || Math.hypot(g.x - deepest.pivot.x, g.y - deepest.pivot.y) > 3 ? g : tip;
    const autoAxis = (Math.atan2(-(toward.y - deepest.pivot.y), toward.x - deepest.pivot.x) * 180) / Math.PI;
    const axis = overrides.grips?.[hand]?.axis ?? Math.round(autoAxis * 10) / 10;
    grips[hand] = { axis };
    const fo = overrides.fingers?.[hand];
    if (fo === false) continue;
    if (fo && fo.length >= 3) fingers[hand] = fo.map((q) => ({ x: q.x + deepest.offset.x, y: q.y + deepest.offset.y }));
    else fingers[hand] = autoFingerRegion(deepest.pivot, g, tip, axis);
  }

  // ---- Ground & origin ----------------------------------------------------------------------------
  let groundY = -Infinity;
  let topY = Infinity;
  for (const p of parts) {
    const b = alphaBounds(p.sprite);
    if (!b) continue;
    groundY = Math.max(groundY, p.origin.y + b.y + b.height);
    topY = Math.min(topY, p.origin.y + b.y);
  }
  const originX = torso ? torso.pivot.x : centerX;
  return { view, parts, hands, handParents, grips, fingers, limbs: overrides.limbs ? { ...overrides.limbs } : undefined, groundY, originX, topY };
}

/**
 * Default finger overlay of a hand (sheet polygon): everything beyond a line across the hand a
 * little before the grip point (toward the wrist), so the fingers cover a handle held at the grip.
 */
export function autoFingerRegion(pivot: Point, grip: Point, tip: Point, axisDeg: number): Point[] {
  const a = (axisDeg * Math.PI) / 180;
  const d = { x: Math.cos(a), y: -Math.sin(a) };
  const n = { x: -d.y, y: d.x };
  const along = (grip.x - pivot.x) * d.x + (grip.y - pivot.y) * d.y;
  const len = Math.max(along, (tip.x - pivot.x) * d.x + (tip.y - pivot.y) * d.y, 1);
  const margin = Math.max(4, Math.min(0.3 * Math.max(along, 1), 0.12 * len));
  const t0 = along - margin;
  const R = Math.max(60, len * 4);
  const at = (t: number, s: number) => ({ x: Math.round((pivot.x + d.x * t + n.x * s) * 10) / 10, y: Math.round((pivot.y + d.y * t + n.y * s) * 10) / 10 });
  return [at(t0, -R), at(t0, R), at(t0 + R, R), at(t0 + R, -R)];
}

/**
 * Inpaints hidden pixels from the visible ones, taking colours from the flat
 * paint rather than the ink: dark outline pixels are let through (so the fill
 * still reaches a hole ringed by an outline) but keep their own colour.
 */
function inpaintHidden(sprite: RgbaImage, known: Uint8Array, target: Uint8Array): void {
  const d = sprite.data;
  const lum = (i: number) => (d[i * 4]! * 3 + d[i * 4 + 1]! * 6 + d[i * 4 + 2]!) / 10;
  // "ink" = clearly darker than the part's typical paint (outlines and their soft edges)
  const hist = new Uint32Array(256);
  for (let i = 0; i < known.length; i++) if (known[i]) hist[Math.round(lum(i))]!++;
  let half = 0;
  for (let v = 0; v < 256; v++) half += hist[v]!;
  half /= 2;
  let median = 0;
  for (let acc = 0; median < 255 && acc + hist[median]! < half; median++) acc += hist[median]!;
  // light paint: anything below 80% of it is ink or its soft edge; dark paint: only near-black ink
  const cut = median > 90 ? median * 0.8 : Math.min(64, median * 0.5);
  const dark = (i: number) => lum(i) < cut;
  let knownCount = 0;
  let light = 0;
  for (let i = 0; i < known.length; i++) {
    if (!known[i]) continue;
    knownCount++;
    if (!dark(i)) light++;
  }
  if (light < knownCount * 0.1) {
    onionFill(sprite, known, target);
    return;
  }
  const known2 = new Uint8Array(known);
  const target2 = new Uint8Array(target);
  const saved: number[] = [];
  for (let i = 0; i < known.length; i++) {
    if (known[i] && dark(i)) {
      known2[i] = 0;
      target2[i] = 1;
      saved.push(i, d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!);
    }
  }
  onionFill(sprite, known2, target2);
  for (let k = 0; k < saved.length; k += 4) {
    const i = saved[k]!;
    d[i * 4] = saved[k + 1]!;
    d[i * 4 + 1] = saved[k + 2]!;
    d[i * 4 + 2] = saved[k + 3]!;
  }
}

function alphaBounds(img: RgbaImage): Rect | null {
  let x0 = img.width;
  let y0 = img.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.data[(y * img.width + x) * 4 + 3]! >= 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

function centroidOf(p: BuiltPart): Point | null {
  let sx = 0;
  let sy = 0;
  let n = 0;
  const own = p.own && p.own.some((v) => v) ? p.own : null;
  for (let y = 0; y < p.sprite.height; y++) {
    for (let x = 0; x < p.sprite.width; x++) {
      if (own ? own[y * p.sprite.width + x] : p.sprite.data[(y * p.sprite.width + x) * 4 + 3]! >= 128) {
        sx += x;
        sy += y;
        n++;
      }
    }
  }
  return n ? { x: p.origin.x + sx / n, y: p.origin.y + sy / n } : null;
}

/** Heel & toe: left-/right-most opaque pixels within a few rows of the lowest one. */
function soleOf(p: BuiltPart): [Point, Point] | null {
  const b = alphaBounds(p.sprite);
  if (!b) return null;
  const bottom = b.y + b.height - 1;
  const band = Math.max(3, Math.round(b.height * 0.05));
  let minX = Infinity;
  let maxX = -Infinity;
  let minXY = bottom;
  let maxXY = bottom;
  for (let y = bottom - band; y <= bottom; y++) {
    for (let x = 0; x < p.sprite.width; x++) {
      if (p.sprite.data[(y * p.sprite.width + x) * 4 + 3]! < 128) continue;
      if (x < minX) {
        minX = x;
        minXY = y;
      }
      if (x > maxX) {
        maxX = x;
        maxXY = y;
      }
    }
  }
  if (!Number.isFinite(minX)) return null;
  return [
    { x: p.origin.x + minX, y: p.origin.y + minXY },
    { x: p.origin.x + maxX, y: p.origin.y + maxXY },
  ];
}

function applyOffset(p: BuiltPart, off: Point): void {
  p.offset = { x: off.x, y: off.y };
  if (!off.x && !off.y) return;
  const mv = (q: Point) => ({ x: q.x + off.x, y: q.y + off.y });
  p.origin = mv(p.origin);
  p.pivot = mv(p.pivot);
  if (p.tip) p.tip = mv(p.tip);
  if (p.joints) p.joints = p.joints.map(mv) as [Point, Point];
}

/** Pixel centroid of a sprite's rows within [y0, y1) (sheet coords). */
function rowCentroid(sprite: RgbaImage, rect: Rect, y0: number, y1: number): Point | null {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = Math.max(0, Math.floor(y0 - rect.y)); y < Math.min(sprite.height, Math.ceil(y1 - rect.y)); y++) {
    for (let x = 0; x < sprite.width; x++) {
      if (sprite.data[(y * sprite.width + x) * 4 + 3]! >= 128) {
        sx += x;
        sy += y;
        n++;
      }
    }
  }
  return n ? { x: rect.x + sx / n, y: rect.y + sy / n } : null;
}

function defaultPivot(sp: PartSpec, cut: CutResult | null, centerX: number, rect: Rect, sprite: RgbaImage): Point {
  const ab = alphaBounds(sprite) ?? { x: 0, y: 0, width: sprite.width, height: sprite.height };
  const top = rect.y + ab.y;
  const H = ab.height;
  if (sp.kind === 'torso') {
    const hips = cut?.chords.filter((c) => c.id === 'hip_l' || c.id === 'hip_r') ?? [];
    if (hips.length > 0) {
      const crotch = cut?.chords.find((c) => c.id === 'crotch');
      if (crotch) return { ...crotch.path[0]! };
      const ys = hips.map((c) => cut!.frames[c.id]?.mid.y ?? c.path[0]!.y);
      return { x: centerX, y: Math.max(...ys) };
    }
    const c = rowCentroid(sprite, rect, top + H * 0.75, top + H * 0.9);
    return { x: c?.x ?? centerX, y: top + H * 0.82 };
  }
  if (sp.kind === 'breast' || sp.kind === 'soft' || sp.overlay) {
    // soft bodies hang from their upper edge
    const c = rowCentroid(sprite, rect, top, top + H * 0.3);
    return { x: c?.x ?? rect.x + sprite.width / 2, y: top + H * 0.15 };
  }
  if (sp.kind === 'head' || sp.kind === 'neck') {
    const c = rowCentroid(sprite, rect, top + H * 0.8, top + H);
    return { x: c?.x ?? rect.x + sprite.width / 2, y: top + H * 0.9 };
  }
  // limbs, hair, tails, accessories drawn separately: near the top centre
  const c = rowCentroid(sprite, rect, top, top + H * 0.2);
  return { x: c?.x ?? rect.x + sprite.width / 2, y: top + H * 0.12 };
}

function farthestPoint(sprite: RgbaImage, rect: Rect, from: Point, ownMask?: Uint8Array): Point {
  let best = from;
  let bestD = -1;
  const own = ownMask && ownMask.some((v) => v) ? ownMask : null;
  for (let y = 0; y < sprite.height; y++) {
    for (let x = 0; x < sprite.width; x++) {
      if (own ? !own[y * sprite.width + x] : sprite.data[(y * sprite.width + x) * 4 + 3]! < 128) continue;
      const px = rect.x + x;
      const py = rect.y + y;
      const d = (px - from.x) ** 2 + (py - from.y) ** 2;
      if (d > bestD) {
        bestD = d;
        best = { x: px, y: py };
      }
    }
  }
  return best;
}

/**
 * Joints of a limb drawn bent (a spider's leg rising to a high knee, an arm
 * with the hand on the hip): follows the limb's inside from pivot to tip and
 * puts the knee where that path strays furthest from the straight line, the
 * ankle three quarters of the way on to the tip — both centred in the limb.
 * Returns null for roughly straight limbs (they keep the row-based joints).
 */
function bentJoints(sprite: RgbaImage, rect: Rect, pivot: Point, tip: Point): [Point, Point] | null {
  const W = sprite.width;
  const H = sprite.height;
  const n = W * H;
  const on = new Uint8Array(n);
  const off = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    on[i] = sprite.data[i * 4 + 3]! >= 128 ? 1 : 0;
    off[i] = on[i] ? 0 : 1;
  }
  const nearestOn = (q: Point): number => {
    const cx = Math.round(q.x - rect.x);
    const cy = Math.round(q.y - rect.y);
    let best = -1;
    let bd = Infinity;
    for (let r = 0; r < Math.max(W, H) && best < 0; r += 2) {
      for (let y = Math.max(0, cy - r); y <= Math.min(H - 1, cy + r); y++) {
        for (let x = Math.max(0, cx - r); x <= Math.min(W - 1, cx + r); x++) {
          if (!on[y * W + x]) continue;
          const d = (x - cx) ** 2 + (y - cy) ** 2;
          if (d < bd) {
            bd = d;
            best = y * W + x;
          }
        }
      }
    }
    return best;
  };
  const s0 = nearestOn(pivot);
  const s1 = nearestOn(tip);
  if (s0 < 0 || s1 < 0) return null;
  // shortest path inside the limb, preferring its middle (deep pixels cost less)
  const depth = distanceFromSeeds(W, H, off);
  const prev = new Int32Array(n).fill(-1);
  const cost = new Float64Array(n).fill(Infinity);
  cost[s0] = 0;
  // Dijkstra with a simple binary heap
  const heap: Array<[number, number]> = [[0, s0]];
  const push = (c: number, i: number) => {
    heap.push([c, i]);
    let k = heap.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heap[p]![0] <= heap[k]![0]) break;
      [heap[p], heap[k]] = [heap[k]!, heap[p]!];
      k = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k]!, heap[m]!];
        k = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [c, i] = pop();
    if (c > cost[i]! || i === s1) {
      if (i === s1) break;
      continue;
    }
    const x = i % W;
    const y = (i - x) / W;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const j = yy * W + xx;
        if (!on[j]) continue;
        const step = (dx && dy ? 1.414 : 1) * (1 + 4 / (1 + depth[j]!));
        if (c + step < cost[j]!) {
          cost[j] = c + step;
          prev[j] = i;
          push(c + step, j);
        }
      }
    }
  }
  if (prev[s1]! < 0 && s1 !== s0) return null;
  const path: Point[] = [];
  for (let i = s1; i >= 0; i = prev[i]!) {
    path.push({ x: (i % W) + rect.x, y: Math.floor(i / W) + rect.y });
    if (i === s0) break;
  }
  path.reverse();
  if (path.length < 8) return null;
  const cx = tip.x - pivot.x;
  const cy = tip.y - pivot.y;
  const L = Math.hypot(cx, cy) || 1;
  let kBest = -1;
  let dBest = 0;
  for (let k = 0; k < path.length; k++) {
    const q = path[k]!;
    const d = Math.abs((q.x - pivot.x) * cy - (q.y - pivot.y) * cx) / L;
    if (d > dBest) {
      dBest = d;
      kBest = k;
    }
  }
  if (dBest < L * 0.15 || kBest < 2 || kBest > path.length - 3) return null;
  const arc: number[] = [0];
  for (let k = 1; k < path.length; k++) arc.push(arc[k - 1]! + Math.hypot(path[k]!.x - path[k - 1]!.x, path[k]!.y - path[k - 1]!.y));
  const target = arc[kBest]! + (arc[arc.length - 1]! - arc[kBest]!) * 0.75;
  let kAnkle = kBest;
  while (kAnkle < path.length - 1 && arc[kAnkle]! < target) kAnkle++;
  // centre each joint in the limb: deepest pixel near the path point
  const centre = (q: Point): Point => {
    const r = Math.max(3, Math.round(depth[Math.round(q.y - rect.y) * W + Math.round(q.x - rect.x)]! * 2 + 2));
    let best = q;
    let bd = -1;
    for (let y = Math.max(0, Math.round(q.y - rect.y) - r); y <= Math.min(H - 1, Math.round(q.y - rect.y) + r); y++) {
      for (let x = Math.max(0, Math.round(q.x - rect.x) - r); x <= Math.min(W - 1, Math.round(q.x - rect.x) + r); x++) {
        const dd = depth[y * W + x]! - Math.hypot(x + rect.x - q.x, y + rect.y - q.y) * 0.25;
        if (on[y * W + x] && dd > bd) {
          bd = dd;
          best = { x: x + rect.x, y: y + rect.y };
        }
      }
    }
    return best;
  };
  return [centre(path[kBest]!), centre(path[kAnkle]!)];
}

/** Point at fraction `t` from pivot to tip, snapped to the middle of the limb's row. */
function alongAxis(sprite: RgbaImage, rect: Rect, pivot: Point, tip: Point, t: number): Point {
  const y = pivot.y + (tip.y - pivot.y) * t;
  const xGuess = pivot.x + (tip.x - pivot.x) * t;
  const row = Math.round(y - rect.y);
  if (row < 0 || row >= sprite.height) return { x: xGuess, y };
  let bestRun: [number, number] | null = null;
  let bestD = Infinity;
  let start = -1;
  for (let x = 0; x <= sprite.width; x++) {
    const on = x < sprite.width && sprite.data[(row * sprite.width + x) * 4 + 3]! >= 128;
    if (on && start < 0) start = x;
    if (!on && start >= 0) {
      const x0 = rect.x + start;
      const x1 = rect.x + x - 1;
      const d = xGuess < x0 ? x0 - xGuess : xGuess > x1 ? xGuess - x1 : 0;
      if (d < bestD) {
        bestD = d;
        bestRun = [x0, x1];
      }
      start = -1;
    }
  }
  return bestRun ? { x: (bestRun[0] + bestRun[1]) / 2, y } : { x: xGuess, y };
}

function handPoint(arm: BuiltPart): Point {
  if (!arm.tip) return arm.pivot;
  const ax = arm.tip.x - arm.pivot.x;
  const ay = arm.tip.y - arm.pivot.y;
  const len2 = ax * ax + ay * ay || 1;
  let sx = 0;
  let sy = 0;
  let n = 0;
  const s = arm.sprite;
  for (let y = 0; y < s.height; y++) {
    for (let x = 0; x < s.width; x++) {
      if (s.data[(y * s.width + x) * 4 + 3]! < 128) continue;
      const px = arm.origin.x + x;
      const py = arm.origin.y + y;
      const t = ((px - arm.pivot.x) * ax + (py - arm.pivot.y) * ay) / len2;
      if (t >= 0.8) {
        sx += px;
        sy += py;
        n++;
      }
    }
  }
  return n ? { x: sx / n, y: sy / n } : arm.tip;
}

/**
 * Separately drawn parts sit apart from the body on the sheet; slide them
 * toward the torso until they tuck under its edge.
 */
function autoAssembleOffset(p: BuiltPart, torso: BuiltPart, parts: BuiltPart[] = []): Point {
  const tb = alphaBounds(torso.sprite);
  const pb = alphaBounds(p.sprite);
  if (!tb || !pb) return { x: 0, y: 0 };
  const T = { x: torso.origin.x + tb.x, y: torso.origin.y + tb.y, w: tb.width, h: tb.height };
  const P = { x: p.origin.x + pb.x, y: p.origin.y + pb.y, w: pb.width, h: pb.height };
  const torsoRowExtent = (y: number): [number, number] | null => {
    const row = Math.round(y - torso.origin.y);
    if (row < 0 || row >= torso.sprite.height) return null;
    let x0 = -1;
    let x1 = -1;
    for (let x = 0; x < torso.sprite.width; x++) {
      if (torso.sprite.data[(row * torso.sprite.width + x) * 4 + 3]! >= 128) {
        if (x0 < 0) x0 = x;
        x1 = x;
      }
    }
    return x0 < 0 ? null : [torso.origin.x + x0, torso.origin.x + x1];
  };
  const torsoColBottom = (x: number): number | null => {
    const col = Math.round(x - torso.origin.x);
    if (col < 0 || col >= torso.sprite.width) return null;
    for (let y = torso.sprite.height - 1; y >= 0; y--) {
      if (torso.sprite.data[(y * torso.sprite.width + col) * 4 + 3]! >= 128) return torso.origin.y + y;
    }
    return null;
  };
  const k = p.spec.kind;
  if (k === 'arm' || k === 'extra_arm') {
    const ext = torsoRowExtent(p.pivot.y) ?? [T.x, T.x + T.w];
    const overlap = P.w * 0.35;
    const left = p.spec.side === 'l' || (p.spec.side == null && P.x + P.w / 2 < T.x + T.w / 2);
    if (left) return { x: ext[0] - (P.x + P.w) + overlap, y: 0 };
    return { x: ext[1] - P.x - overlap, y: 0 };
  }
  if (k === 'leg' || k === 'extra_leg') {
    const bottom = torsoColBottom(p.pivot.x) ?? T.y + T.h;
    return { x: 0, y: bottom - P.y - P.h * 0.35 };
  }
  if (k === 'neck') {
    const neckExt = torsoRowExtent(T.y + Math.min(8, T.h * 0.08)) ?? [T.x, T.x + T.w];
    const neckX = (neckExt[0] + neckExt[1]) / 2;
    return { x: neckX - p.pivot.x, y: T.y - (P.y + P.h) + P.h * 0.3 };
  }
  if (k === 'head') {
    const neckPart = parts.find((x) => x.role === 'neck');
    if (neckPart) {
      const nb = alphaBounds(neckPart.sprite);
      if (nb) {
        const neckTopY = neckPart.origin.y + nb.y;
        const neckX = neckPart.origin.x + nb.x + nb.width / 2;
        return { x: neckX - p.pivot.x, y: neckTopY - (P.y + P.h) + P.h * 0.15 };
      }
    }
    // Snap detached head horizontally onto the torso's top neck center and vertically so the chin
    // overlaps the top of the neck cleanly (allowing independent head motion without neck gaps).
    const neckExt = torsoRowExtent(T.y + Math.min(8, T.h * 0.08)) ?? [T.x, T.x + T.w];
    const neckX = (neckExt[0] + neckExt[1]) / 2;
    return { x: neckX - p.pivot.x, y: T.y - (P.y + P.h) + P.h * 0.15 };
  }
  return { x: 0, y: 0 };
}

// ---------------------------------------------------------------------------
// Mirroring (back view from front)
// ---------------------------------------------------------------------------

/**
 * The pixels of a sprite (origin in sheet coords) inside a sheet polygon, as a sprite of the same
 * size (so pivots carry over), or null when fewer than 12 opaque pixels fall inside.
 */
export function maskByPolygon(sprite: RgbaImage, origin: Point, poly: Point[]): RgbaImage | null {
  const out = createImage(sprite.width, sprite.height);
  let n = 0;
  for (let y = 0; y < sprite.height; y++) {
    for (let x = 0; x < sprite.width; x++) {
      const i = (y * sprite.width + x) * 4;
      if (!sprite.data[i + 3]) continue;
      if (!pointInPolygon({ x: origin.x + x + 0.5, y: origin.y + y + 0.5 }, poly)) continue;
      out.data[i] = sprite.data[i]!;
      out.data[i + 1] = sprite.data[i + 1]!;
      out.data[i + 2] = sprite.data[i + 2]!;
      out.data[i + 3] = sprite.data[i + 3]!;
      if (sprite.data[i + 3]! >= 128) n++;
    }
  }
  return n >= 12 ? out : null;
}

function flipMaskX(m: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + (w - 1 - x)] = m[y * w + x]!;
  return out;
}

export function mirrorView(src: BuiltView, as: ViewName, flip: boolean): BuiltView {
  const mx = (x: number) => (flip ? 2 * src.originX - x : x);
  const mp = (q: Point) => ({ x: mx(q.x), y: q.y });
  const parts: BuiltPart[] = src.parts.map((p) => ({
    ...p,
    role: flip ? mirrorId(p.role) : p.role,
    spec: flip ? mirrorPart(p.spec) : p.spec,
    sprite: flip ? flipImageX(p.sprite) : p.sprite,
    own: p.own && flip ? flipMaskX(p.own, p.sprite.width, p.sprite.height) : p.own,
    origin: flip ? { x: mx(p.origin.x + p.sprite.width), y: p.origin.y } : { ...p.origin },
    pivot: mp(p.pivot),
    tip: p.tip ? mp(p.tip) : null,
    joints: p.joints ? (p.joints.map(mp) as [Point, Point]) : null,
    sole: p.sole ? ([mp(p.sole[1]), mp(p.sole[0])] as [Point, Point]) : null,
  }));
  const hands: BuiltView['hands'] = {};
  const handParents: BuiltView['handParents'] = {};
  const grips: NonNullable<BuiltView['grips']> = {};
  const fingers: NonNullable<BuiltView['fingers']> = {};
  for (const [k, v] of Object.entries(src.hands) as Array<['hand_l' | 'hand_r', Point]>) {
    const key = flip ? (k === 'hand_l' ? 'hand_r' : 'hand_l') : k;
    hands[key] = mp(v);
    const par = src.handParents[k];
    if (par) handParents[key] = flip ? mirrorId(par) : par;
    const g = src.grips?.[k];
    if (g) grips[key] = { axis: flip ? Math.round((180 - g.axis) * 10) / 10 : g.axis };
    const f = src.fingers?.[k];
    if (f) fingers[key] = f.map(mp);
  }
  const limbs: RigOverrides['limbs'] = src.limbs ? {} : undefined;
  for (const [k, v] of Object.entries(src.limbs ?? {})) (limbs as Record<string, string>)[flip ? mirrorId(k) : k] = v!;
  return { ...src, view: as, parts, hands, handParents, grips, fingers, limbs, mirroredFrom: src.view };
}

// ---------------------------------------------------------------------------
// Rig JSON
// ---------------------------------------------------------------------------

export interface ExportedSprite {
  /** File name without extension, e.g. `front_arm_l`. */
  name: string;
  image: RgbaImage;
}

export interface RigBuildResult {
  puppet: PuppetDefinition;
  rig: PuppetRigData;
  sprites: ExportedSprite[];
  scale: number;
  warnings: string[];
  /** Garments cut from a layered sheet (sprite roots point at the draft / wardrobe folder). */
  garments: Array<{ def: GarmentDefinition; sprites: ExportedSprite[] }>;
}

/**
 * Thickness of a part across its bone (sprite px): opaque pixels on lines perpendicular to the
 * axis at 35 %, 50 % and 65 % of the length (median). Used to resize garments to other bodies.
 */
export function measureWidth(sprite: RgbaImage, pivot: Point, axisDeg: number, length: number): number {
  const a = (axisDeg * Math.PI) / 180;
  const dir = { x: Math.cos(a), y: -Math.sin(a) };
  const perp = { x: -dir.y, y: dir.x };
  const reach = Math.max(sprite.width, sprite.height);
  const widths: number[] = [];
  for (const t of [0.35, 0.5, 0.65]) {
    const c = { x: pivot.x + dir.x * length * t, y: pivot.y + dir.y * length * t };
    let n = 0;
    for (let k = -reach; k <= reach; k++) {
      const x = Math.round(c.x + perp.x * k);
      const y = Math.round(c.y + perp.y * k);
      if (x < 0 || y < 0 || x >= sprite.width || y >= sprite.height) continue;
      if (sprite.data[(y * sprite.width + x) * 4 + 3]! >= 128) n++;
    }
    widths.push(n);
  }
  widths.sort((p, q) => p - q);
  return widths[1] ?? 0;
}

/** Joint softness per part kind (engine/skin.ts); parts not listed bend rigidly. */
const KIND_BEND: Partial<Record<string, number>> = DEFAULT_BEND;

/** Legacy ids the renderer already knows keep `role === id` for Unity parity. */
const LEGACY_IDS = new Set(['torso', 'head', 'arm_l', 'arm_r', 'leg_l', 'leg_r']);

/**
 * Converts built views into sprites + a rig matching the existing
 * `data/master/Sprites/<id>/rig.json` format (extended with per-node
 * `motion`, `kind`, `sole`), so the renderer, animation presets and held-item
 * grips work unchanged.
 */
export interface RigBuildOptions {
  /** `layered` tags base nodes and exports garments. */
  composition?: 'layered' | 'single_image';
  garments?: BuiltGarment[];
  /** Sprite root of the garments (`Wardrobe` when saved; a draft folder while editing). */
  garmentRoot?: (garmentId: string) => string;
}

export function buildRig(views: BuiltView[], out: OutputSettings, fill: JointFillSettings, opts: RigBuildOptions = {}): RigBuildResult {
  const warnings: string[] = [];
  const ref = views.find((v) => v.view === 'front') ?? views[0];
  if (!ref) throw new Error('No views to build');
  const sheetHeight = ref.groundY - ref.topY;
  const targetHeight = out.worldHeight * out.pixelsPerUnit;
  const scale = targetHeight / Math.max(1, sheetHeight);
  if (scale > 2.2) warnings.push(`Sprites are upscaled ${scale.toFixed(1)}× — consider a higher-resolution source or fewer pixels per unit.`);

  const sprites: ExportedSprite[] = [];
  const rigViews: PuppetRigData['views'] = {};
  let maxWidth = 0;
  const round = (v: number, k = 10) => Math.round(v * k) / k;

  for (const v of views) {
    const toRig = (p: Point) => ({ x: round((p.x - v.originX) * scale), y: round((v.groundY - p.y) * scale) });
    const nodes: PuppetRigNodeData[] = [];
    const torso = v.parts.find((p) => p.role === 'torso');
    const bodyPos = torso ? toRig(torso.pivot) : { x: 0, y: Math.round(targetHeight * 0.4) };
    nodes.push({ id: 'body', role: 'body', parent: '', x: bodyPos.x, y: bodyPos.y });
    const ids = new Set(v.parts.map((p) => p.role));

    let minX = Infinity;
    let maxX = -Infinity;
    const sorted = [...v.parts].sort((a, b) => a.order - b.order || a.role.localeCompare(b.role));
    for (const p of sorted) {
      const sp = p.spec;
      const spriteName = `${v.view}_${p.role}`;
      const sw = Math.max(1, Math.round(p.sprite.width * scale));
      const sh = Math.max(1, Math.round(p.sprite.height * scale));
      sprites.push({ name: spriteName, image: scale === 1 ? p.sprite : resizeImage(p.sprite, sw, sh) });
      const pos = toRig(p.pivot);
      let parent = sp.parent && ids.has(sp.parent) ? sp.parent : '';
      if (p.role === 'torso' || (!parent && (sp.kind === 'leg' || sp.kind === 'extra_leg'))) parent = 'body';
      if (!parent) parent = ids.has('torso') && p.role !== 'torso' ? 'torso' : 'body';
      const node: PuppetRigNodeData & Record<string, unknown> = {
        id: p.role,
        role: LEGACY_IDS.has(p.role) ? p.role : sp.kind,
        kind: sp.kind,
        label: sp.label,
        parent,
        x: pos.x,
        y: pos.y,
        sprite: spriteName,
        pivotX: round((p.pivot.x - p.origin.x) / p.sprite.width, 10000),
        pivotY: round(1 - (p.pivot.y - p.origin.y) / p.sprite.height, 10000),
        order: p.order,
        motion:
          sp.motion.type === 'soft'
            ? { ...sp.motion, amountPx: round(sp.motion.amount * p.sprite.height * scale) }
            : { ...sp.motion },
      };
      if (sp.overlay) node.overlay = true;
      if (sp.side) node.side = sp.side;
      if (p.tip) {
        const dx = p.tip.x - p.pivot.x;
        const dy = p.tip.y - p.pivot.y;
        node.length = round(Math.hypot(dx, dy) * scale);
        node.axis = round((Math.atan2(-dy, dx) * 180) / Math.PI, 100);
      } else if (sp.kind === 'torso' || sp.kind === 'head') {
        node.axis = 90;
        node.length = round(p.sprite.height * scale * (sp.kind === 'torso' ? 0.75 : 0.8));
      }
      node.bendStart = 8;
      node.bend = KIND_BEND[sp.kind] ?? 0;
      if (node.length && node.axis != null) {
        const pv = { x: (p.pivot.x - p.origin.x) * scale, y: (p.pivot.y - p.origin.y) * scale };
        const spr = scale === 1 ? p.sprite : sprites[sprites.length - 1]!.image;
        node.width = round(measureWidth(spr, pv, node.axis, node.length));
      }
      if (opts.composition === 'layered') node.layer = 'base';
      if (p.joints) {
        const j = p.joints.map((q) => ({ x: Math.round((q.x - p.origin.x) * scale), y: Math.round((q.y - p.origin.y) * scale) }));
        const arm = sp.kind === 'arm' || sp.kind === 'extra_arm';
        const side = sp.side ?? 'r';
        node.joints = [
          { id: `${arm ? 'elbow' : 'knee'}_${side}`, role: `${arm ? 'forearm' : 'shin'}_${side}`, x: j[0]!.x, y: j[0]!.y },
          { id: `${arm ? 'wrist' : 'ankle'}_${side}`, role: `${arm ? 'wrist' : 'foot'}_${side}`, x: j[1]!.x, y: j[1]!.y },
        ];
        node.jointOverlap = Math.round(fill.jointOverlap * scale);
      }
      if (p.sole) {
        node.sole = p.sole.map((q) => [Math.round((q.x - p.origin.x) * scale), Math.round((q.y - p.origin.y) * scale)]);
      }
      nodes.push(node);
      minX = Math.min(minX, (p.origin.x - v.originX) * scale);
      maxX = Math.max(maxX, (p.origin.x + p.sprite.width - v.originX) * scale);
    }
    for (const hand of ['hand_l', 'hand_r'] as const) {
      const pt = v.hands[hand];
      const par = v.handParents[hand];
      if (!pt || !par) continue;
      const pos = toRig(pt);
      const axis = v.grips?.[hand]?.axis;
      nodes.push({ id: hand, role: hand, parent: par, x: pos.x, y: pos.y, grip: { angle: 90, ...(axis !== undefined ? { axis } : {}) } });
      // finger overlay: the hand's pixels in the finger region, drawn over a held item's handle
      const region = v.fingers?.[hand];
      const hp = v.parts.find((q) => q.role === par);
      const parentNode = nodes.find((q) => q.id === par);
      if (!region || !hp || !parentNode?.sprite) continue;
      const overlay = maskByPolygon(hp.sprite, hp.origin, region);
      if (!overlay) continue;
      const side = hand === 'hand_l' ? 'l' : 'r';
      const name = `${v.view}_fingers_${side}`;
      const sw = Math.max(1, Math.round(overlay.width * scale));
      const sh = Math.max(1, Math.round(overlay.height * scale));
      sprites.push({ name, image: scale === 1 ? overlay : resizeImage(overlay, sw, sh) });
      const fnode: PuppetRigNodeData & Record<string, unknown> = {
        id: `fingers_${side}`,
        role: 'fingers',
        kind: 'fingers',
        label: `Fingers ${side.toUpperCase()} (over held items)`,
        parent: par,
        x: parentNode.x,
        y: parentNode.y,
        sprite: name,
        pivotX: parentNode.pivotX,
        pivotY: parentNode.pivotY,
        order: (parentNode.order ?? 0) + 0.01,
        bone: par,
        overItem: side,
      };
      // the overlay is drawn exactly like its hand: same bone metrics (garment fitting, checks)
      for (const k of ['axis', 'length', 'width', 'bend', 'bendStart'] as const) if (parentNode[k] !== undefined) fnode[k] = parentNode[k];
      if (parentNode.layer) fnode.layer = parentNode.layer;
      nodes.push(fnode);
    }
    maxWidth = Math.max(maxWidth, maxX - minX);
    rigViews[v.view] = { nodes };
    const rules = Object.fromEntries(Object.entries(v.limbs ?? {}).filter(([, r]) => r && r !== 'rig'));
    if (Object.keys(rules).length) rigViews[v.view]!.limbDepth = rules;
    if (!ids.has('torso')) warnings.push(`${v.view} view has no torso.`);
  }

  // Garments: pieces ride the bones of this body; metrics recorded for refitting to other bodies
  const garments: RigBuildResult['garments'] = [];
  if (opts.composition === 'layered') {
    for (const g of opts.garments ?? []) {
      const id = `${out.id}_${g.key}`.replace(/[^a-z0-9_]/g, '_');
      const spriteRoot = opts.garmentRoot ? opts.garmentRoot(id) : `Wardrobe/${id}`;
      const def: GarmentDefinition = {
        id,
        name: g.name,
        slot: g.slot,
        family: id,
        ...(g.style ? { style: g.style } : {}),
        ...(g.stiff ? { stiff: true } : {}),
        spriteRoot,
        reference: { puppet: out.id, rigHeight: Math.round(targetHeight), pixelsPerUnit: out.pixelsPerUnit },
        views: {},
      };
      const gs: ExportedSprite[] = [];
      for (const v of views) {
        const gv = g.views[v.view];
        if (!gv) continue;
        const nodesById = new Map((rigViews[v.view]?.nodes ?? []).map((n) => [n.id, n]));
        const toRig = (q: Point) => ({ x: round((q.x - v.originX) * scale), y: round((v.groundY - q.y) * scale) });
        const pieces: GarmentPieceData[] = [];
        gv.pieces.forEach((pc, i) => {
          const name = `${v.view}_${pc.bone}_${pc.band}${pc.overItem ? '_fingers' : ''}${i ? '_' + i : ''}`;
          const sw = Math.max(1, Math.round(pc.sprite.width * scale));
          const sh = Math.max(1, Math.round(pc.sprite.height * scale));
          gs.push({ name, image: scale === 1 ? pc.sprite : resizeImage(pc.sprite, sw, sh) });
          const pivot = pc.own ? pc.own.pivot : pc.pivot;
          const bone = nodesById.get(pc.bone);
          const piece: GarmentPieceData = {
            bone: pc.bone,
            sprite: name,
            pivotX: round((pivot.x - pc.origin.x) / pc.sprite.width, 10000),
            pivotY: round(1 - (pivot.y - pc.origin.y) / pc.sprite.height, 10000),
            band: pc.band,
          };
          if (pc.overItem) piece.overItem = true;
          if (pc.replaces) piece.replaces = true;
          if (bone?.length && bone.axis != null) piece.ref = { length: bone.length, width: bone.width ?? 0, axis: bone.axis };
          if (pc.own) {
            const a = toRig(pc.own.pivot);
            const b = toRig(pc.pivot);
            piece.at = [round(a.x - b.x), round(a.y - b.y)];
            piece.motion = pc.own.motion;
          }
          pieces.push(piece);
        });
        def.views[v.view] = { pieces };
      }
      garments.push({ def, sprites: gs });
    }
  }

  const rig: PuppetRigData & Record<string, unknown> = {
    pixelsPerUnit: out.pixelsPerUnit,
    height: Math.round(targetHeight),
    spriteRoot: `Imported/${out.id}/rig`,
    autoMask: false,
    motion: { gait: 'natural', facing: out.facing === 'left' ? -1 : 1 },
    ...((fill.softJoints ?? 1) > 0 ? { skin: fill.softJoints ?? 1 } : {}),
    views: rigViews,
    source: 'sprite-import',
  };
  const puppet: PuppetDefinition & Record<string, unknown> = {
    id: out.id,
    name: out.name,
    origin: 'playground',
    spriteRoot: `Imported/${out.id}`,
    size: {
      height: out.worldHeight,
      footprint: round(maxWidth / out.pixelsPerUnit, 100),
    },
    rig,
    composition: opts.composition === 'layered' ? 'layered' : 'single_image',
  };
  if (opts.composition === 'layered') {
    const outfit: Record<string, string> = {};
    for (const g of garments) if (!outfit[g.def.slot]) outfit[g.def.slot] = g.def.id;
    puppet.outfit = outfit;
  }
  return { puppet, rig, sprites, scale, warnings, garments };
}
