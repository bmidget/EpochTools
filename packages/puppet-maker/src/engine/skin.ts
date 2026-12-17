import type { PuppetRigNodeData } from '../../../../shared/src/schemas.ts';

/**
 * Soft joints ("stretch") — pure, DOM-free, shared by Node and the browser
 * (docs/puppets/layers-and-outfits.md#soft-joints).
 *
 * Rigid paper parts open gaps or show hard corners when a joint bends far (knees, elbows, hips).
 * A soft joint bends the art *around* the joint instead: every pixel near the joint turns by a
 * fraction of the joint's angle, where the fraction depends only on how far along the bone (`s`)
 * the pixel sits. Both sides of a joint use the same rule, so the parent's and the child's art —
 * and every garment riding those bones — land on exactly the same place: the limb stays connected
 * at any angle, like a rubber tube, and outfits bend with the body.
 *
 * Modes:
 *  - `both` (elbow, knee, wrist, ankle): pixels in ±radius around the joint blend from the parent's
 *    rotation to the child's (smoothstep); at the joint line both sides turn exactly halfway.
 *  - `pin` (hip, shoulder): only the child bends — its root stays aligned with the parent (a thigh's
 *    top stays flush with the waistband while the leg swings); the parent is untouched.
 *
 * Big bends: only the first `MAX_SOFT_DEG` (60°) of a joint's angle is bent softly — enough for
 * walking and running; anything beyond is added as a classic rigid paper hinge at the joint line
 * (the parts overlap like cut-outs), because bending further would fold the inside of the limb.
 *
 * Coordinates are a node's *bone space*: canvas axes (x right, y down), origin at the node's pivot,
 * rest pose, rig px. Angles are canvas degrees (+ = clockwise).
 */

/** Most of a joint's angle that is bent softly; the rest is a rigid hinge. */
export const MAX_SOFT_DEG = 60;

/** Splits a joint angle into its soft (≤ MAX_SOFT_DEG) and hinged parts. */
export function splitAngle(angle: number, maxSoft = MAX_SOFT_DEG): { soft: number; hard: number } {
  const soft = Math.max(-maxSoft, Math.min(maxSoft, angle));
  return { soft, hard: angle - soft };
}

export type SkinMode = 'both' | 'pin';

export interface SkinJoint {
  /** Joint position in this node's bone space. */
  at: { x: number; y: number };
  /** Unit direction (bone space) from the joint into the child bone, at rest. */
  dir: { x: number; y: number };
  /** Current local rotation of the child relative to the parent (canvas degrees). */
  angle: number;
  /** Blend radius along `dir` (rig px). */
  radius: number;
  mode: SkinMode;
  /** Which side of the joint this node is on. */
  side: 'child' | 'parent';
}

export function smoothstep(a: number, b: number, x: number): number {
  if (b <= a) return x >= b ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Signed distance of a bone-space point past the joint, along the child's direction. */
export function alongJoint(j: SkinJoint, p: { x: number; y: number }): number {
  return (p.x - j.at.x) * j.dir.x + (p.y - j.at.y) * j.dir.y;
}

/**
 * Extra rotation (degrees, about `j.at`) applied to a point at distance `s` past the joint.
 * Only the soft part of the angle is blended; the hinged remainder stays a rigid hinge (each side
 * keeps its own rotation for it), so both sides still agree everywhere except exactly at the hinge.
 */
export function jointTwist(j: SkinJoint, s: number): number {
  const { soft } = splitAngle(j.angle);
  if (j.mode === 'pin') {
    if (j.side === 'parent') return 0;
    return -(1 - smoothstep(0, j.radius, s)) * soft;
  }
  const w = smoothstep(-j.radius, j.radius, s);
  return j.side === 'child' ? -(1 - w) * soft : w * soft;
}

function rotateAbout(p: { x: number; y: number }, c: { x: number; y: number }, deg: number): { x: number; y: number } {
  if (!deg) return { x: p.x, y: p.y };
  const r = (deg * Math.PI) / 180;
  const cs = Math.cos(r);
  const sn = Math.sin(r);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
}

/** Deformed position of a bone-space point under the node's soft joints. */
export function deformPoint(p: { x: number; y: number }, joints: SkinJoint[]): { x: number; y: number } {
  let q = p;
  // child-side joint (at this node's pivot) first, then joints toward children: their bands never overlap
  for (const j of joints) {
    const t = jointTwist(j, alongJoint(j, p));
    if (t) q = rotateAbout(q, j.at, t);
  }
  return q;
}

export interface InternalLimbJoint {
  at: { x: number; y: number };
  dir: { x: number; y: number };
  angle: number;
  radius: number;
}

/**
 * Smoothly deforms a bone-space point on a single-sprite jointed limb (e.g. shoulder->elbow->wrist
 * or hip->knee->ankle) from distal joint to proximal joint so dark ink outlines curve continuously
 * with zero hard clip breaks.
 */
export function deformInternalLimbPoint(
  p: { x: number; y: number },
  joints: InternalLimbJoint[]
): { x: number; y: number } {
  let q = p;
  for (let i = joints.length - 1; i >= 0; i--) {
    const j = joints[i]!;
    if (!j.angle) continue;
    const s = (p.x - j.at.x) * j.dir.x + (p.y - j.at.y) * j.dir.y;
    const w = smoothstep(-j.radius, j.radius, s);
    if (w > 0) q = rotateAbout(q, j.at, w * j.angle);
  }
  return q;
}

/**
 * Evaluates both the deformed bone-space position AND accumulated rotation (canvas degrees)
 * of an attachment point `p` (e.g. ankle or wrist) on a single-sprite jointed limb so boots,
 * gloves, and bracers stay pinned and rotate smoothly when knees/elbows bend.
 */
export function deformInternalLimbTransform(
  p: { x: number; y: number },
  joints: InternalLimbJoint[]
): { x: number; y: number; rotDeg: number } {
  let q = p;
  let rotDeg = 0;
  for (let i = joints.length - 1; i >= 0; i--) {
    const j = joints[i]!;
    if (!j.angle) continue;
    const s = (p.x - j.at.x) * j.dir.x + (p.y - j.at.y) * j.dir.y;
    const w = smoothstep(-j.radius, j.radius, s);
    if (w > 0) {
      q = rotateAbout(q, j.at, w * j.angle);
      rotDeg += w * j.angle;
    }
  }
  return { x: q.x, y: q.y, rotDeg };
}

export interface SkinOptions {
  /** Global multiplier of every joint's softness (rig.skin); 0 / false = rigid. */
  softness?: number;
}

type NodeLike = PuppetRigNodeData & { bone?: string };
type World = { get(id: string): { x: number; y: number; rotDeg: number } | undefined };

function limbOf(n: PuppetRigNodeData): { chain: string; side: string; segment: number } | null {
  const m = n.motion as { type?: string; chain?: string; side?: string; segment?: number } | undefined;
  if (m?.type !== 'limb' || !m.chain || !m.side) return null;
  return { chain: m.chain, side: m.side, segment: m.segment ?? 0 };
}

function axisDir(axis: number): { x: number; y: number } {
  const a = (axis * Math.PI) / 180;
  return { x: Math.cos(a), y: -Math.sin(a) };
}

/**
 * Blend radius of the joint at `child`'s pivot: `bend` × the joint's thickness, widened with the
 * angle so the inside of the bend never folds over itself (the inner edge, half a width from the
 * axis, shortens by θ·w/2 over a band 2r long → r ≥ θ·w/4, +15 %), and kept short of the bones.
 */
export function jointRadius(child: PuppetRigNodeData, parent: PuppetRigNodeData | null, softness = 1, angleDeg = 0): number {
  const bend = (child.bend ?? 0) * softness;
  if (bend <= 0) return 0;
  const width = child.width || parent?.width || (child.length ?? 60) * 0.35;
  const noFold = ((Math.min(Math.abs(angleDeg), MAX_SOFT_DEG) * Math.PI) / 180) * (width / 4) * 1.15;
  const want = Math.max(bend * width, noFold);
  const maxR = 0.45 * Math.min(child.length ?? Infinity, parent?.length ?? Infinity);
  return Math.max(2, Math.min(want, Number.isFinite(maxR) ? maxR : want));
}

/**
 * The soft joints acting on one node (a base part or a garment clone, which uses its bone's joints):
 *  - the joint at its own pivot, if it is a limb segment (segment 0 = `pin` against the torso /
 *    parent, otherwise `both` with the previous segment);
 *  - the joint at the pivot of the next segment of its limb chain (`both`), seen from the parent side.
 * Angles come from the current world rotations (`world`).
 */
export function skinJointsFor(node: NodeLike, nodes: NodeLike[], world: World, opts: SkinOptions = {}): SkinJoint[] {
  const softness = opts.softness ?? 1;
  if (!softness) return [];
  const byId = new Map<string, NodeLike>();
  for (const n of nodes) if (!(n as { garment?: string }).garment) byId.set(n.id, n);
  const bone = (node.bone && byId.get(node.bone)) || byId.get(node.id) || node;
  const limb = limbOf(bone);
  const joints: SkinJoint[] = [];
  const wb = world.get(bone.id);
  if (!wb) return joints;
  if (limb && bone.axis != null) {
    // joint at this node's pivot
    const visualParent = limb.segment === 0 ? (byId.get('torso') ?? byId.get(bone.parent) ?? null) : (byId.get(bone.parent) ?? null);
    const wp = visualParent ? world.get(visualParent.id) : undefined;
    const angle = wp ? wb.rotDeg - wp.rotDeg : 0;
    const r = jointRadius(bone, visualParent, softness, angle);
    if (wp && r > 0 && visualParent && visualParent.id !== bone.id) {
      joints.push({ at: { x: 0, y: 0 }, dir: axisDir(bone.axis), angle, radius: r, mode: limb.segment === 0 ? 'pin' : 'both', side: 'child' });
    }
    // joint toward the next segment of the chain
    const next = nodes.find((n) => {
      if ((n as { garment?: string }).garment || n.parent !== bone.id) return false;
      const l = limbOf(n);
      return !!l && l.chain === limb.chain && l.side === limb.side && l.segment === limb.segment + 1;
    });
    const wn = next ? world.get(next.id) : undefined;
    if (next && wn && next.axis != null) {
      const an = wn.rotDeg - wb.rotDeg;
      const rn = jointRadius(next, bone, softness, an);
      if (rn > 0) {
        joints.push({ at: { x: next.x - bone.x, y: -(next.y - bone.y) }, dir: axisDir(next.axis), angle: an, radius: rn, mode: 'both', side: 'parent' });
      }
    }
  }
  return joints;
}

/** Default joint softness (`bend`) per part kind for new rigs: soft knees / elbows / ankles / wrists, pinned hips, rigid shoulders. */
export const DEFAULT_BEND: Record<string, number> = {
  arm: 0,
  extra_arm: 0,
  forearm: 0.45,
  hand: 0.35,
  leg: 0.35,
  extra_leg: 0.35,
  shin: 0.45,
  foot: 0.3,
};
