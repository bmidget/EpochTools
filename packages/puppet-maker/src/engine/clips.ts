import type {
  AnimationClip,
  ClipDepth,
  ClipEase,
  ClipLimbAngles,
  ClipMarker,
  ClipPose,
  ClipStop,
  PuppetActionDefinition,
} from '../../../../shared/src/schemas.ts';

/**
 * Pose-to-pose animation clips ("stops & holds") — pure, DOM-free, shared by Node and the
 * browser (docs/puppets/animation-clips.md).
 *
 * A clip is a list of **stops**. Each stop is a key pose reached after `move` seconds of travel
 * (eased) and then **held** for `hold` seconds (optionally drifting a little toward the next pose —
 * a "moving hold" — so it never looks frozen). Channels left out of a stop carry over from the
 * previous stop, so a stop only stores what changes.
 *
 * Angles are anatomical, independent of which way the art faces:
 *  - arms `[shoulder, elbow, wrist]`: shoulder + = raise forward, elbow + = bend (forearm comes
 *    forward/up), wrist + = hand tips forward.
 *  - legs `[hip, knee, ankle]`: hip + = thigh forward, knee + = bend (shin goes back),
 *    ankle = foot angle to the ground (0 = flat, + = toes up) — feet stay flat unless asked.
 *  - torso / head / body.rot + = lean / nod forward. body.x + = forward, body.y + = up (air).
 *  - item / offItem: the held items' angles. With `clip.itemFrame: "hand"` (every shipped clip)
 *    they are measured from the hand's axis like one more joint: 0 = the item continues the hand,
 *    +90 = at a right angle, tipped forward (engine/held.ts). Legacy clips: 0 = as drawn (up), + =
 *    clockwise when facing right.
 *  - hands: `grip` (fingers close over a held item, the default) or `open` (the item lies over the
 *    open hand) — discrete like `face`.
 * `poseToScreen` converts to the renderer's screen rotations with the rig's facing (+1 right).
 */

export const LIMBS = ['arm_l', 'arm_r', 'leg_l', 'leg_r'] as const;
export type LimbId = (typeof LIMBS)[number];

export const EASES: ClipEase[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'snap', 'overshoot'];

/** Rig height the body offsets of clips are authored for (offsets scale with the puppet). */
export const CLIP_REFERENCE_HEIGHT = 550;

/** Limb depth in screen terms (what the renderer sorts by); see `screenDepths`. */
export type ScreenDepth = 'rig' | 'front' | 'face' | 'back';

export const DEPTHS: ClipDepth[] = ['auto', 'rig', 'front', 'face', 'back'];

/**
 * `auto` depth thresholds (anatomical degrees). An arm counts as "in front of the chest" as soon as
 * it is raised or its elbow bends forward noticeably — the near arm of a 3/4 view crosses the torso
 * almost immediately, so the switch must happen while the overlap is still tiny. Swung back past
 * −20° it is behind the back. Legs: a thigh forward / back of the hip line.
 */
export const AUTO_DEPTH = { armForward: 5, elbowForward: 25, armBack: -20, legForward: 12, legBack: -12 };

export interface ResolvedPose {
  body: { x: number; y: number; rot: number };
  torso: number;
  head: number;
  arm_l: ClipLimbAngles;
  arm_r: ClipLimbAngles;
  leg_l: ClipLimbAngles;
  leg_r: ClipLimbAngles;
  item: number;
  /** Off-hand item angle (same frame as `item`). */
  offItem: number;
  prop: number;
  /** Hand poses (discrete like `face`): `auto` = grip when holding something. */
  hands: Record<ArmId, HandPoseId>;
  /** Limb depth (discrete: the stop being travelled to / held decides, like `face`). */
  depth: Record<LimbId, ClipDepth>;
  /** Reach targets `[forward, up, weight]` (world units from the reach anchor); weight 0 = off. */
  reach: Record<ArmId, [number, number, number]>;
}

export const ARMS = ['arm_l', 'arm_r'] as const;
export type ArmId = (typeof ARMS)[number];
export const HAND_POSES = ['auto', 'grip', 'open'] as const;
export type HandPoseId = (typeof HAND_POSES)[number];

const AUTO_DEPTHS = (): Record<LimbId, ClipDepth> => ({ arm_l: 'auto', arm_r: 'auto', leg_l: 'auto', leg_r: 'auto' });

export function restPose(): ResolvedPose {
  return {
    body: { x: 0, y: 0, rot: 0 },
    torso: 0,
    head: 0,
    arm_l: [0, 0, 0],
    arm_r: [0, 0, 0],
    leg_l: [0, 0, 0],
    leg_r: [0, 0, 0],
    item: 0,
    offItem: 0,
    prop: 0,
    hands: { arm_l: 'auto', arm_r: 'auto' },
    depth: AUTO_DEPTHS(),
    reach: { arm_l: [0, 0, 0], arm_r: [0, 0, 0] },
  };
}

function clonePose(p: ResolvedPose): ResolvedPose {
  return {
    body: { ...p.body },
    torso: p.torso,
    head: p.head,
    arm_l: [...p.arm_l] as ClipLimbAngles,
    arm_r: [...p.arm_r] as ClipLimbAngles,
    leg_l: [...p.leg_l] as ClipLimbAngles,
    leg_r: [...p.leg_r] as ClipLimbAngles,
    item: p.item,
    offItem: p.offItem,
    prop: p.prop,
    hands: { ...p.hands },
    depth: { ...p.depth },
    reach: { arm_l: [...p.reach.arm_l] as [number, number, number], arm_r: [...p.reach.arm_r] as [number, number, number] },
  };
}

/** Applies a sparse stop pose on top of `prev` (carry-forward). */
export function mergePose(prev: ResolvedPose, pose: ClipPose | undefined): ResolvedPose {
  const out = clonePose(prev);
  if (!pose) return out;
  if (pose.body) {
    if (pose.body.x !== undefined) out.body.x = pose.body.x;
    if (pose.body.y !== undefined) out.body.y = pose.body.y;
    if (pose.body.rot !== undefined) out.body.rot = pose.body.rot;
  }
  if (pose.torso !== undefined) out.torso = pose.torso;
  if (pose.head !== undefined) out.head = pose.head;
  for (const l of LIMBS) {
    const v = pose[l];
    if (Array.isArray(v)) out[l] = [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
  }
  if (pose.item !== undefined) out.item = pose.item;
  if (pose.offItem !== undefined) out.offItem = pose.offItem;
  if (pose.prop !== undefined) out.prop = pose.prop;
  if (pose.hands) for (const a of ARMS) if (pose.hands[a]) out.hands[a] = pose.hands[a]!;
  if (pose.depth) for (const l of LIMBS) if (pose.depth[l]) out.depth[l] = pose.depth[l]!;
  if (pose.reach) {
    for (const a of ARMS) {
      const v = pose.reach[a];
      if (Array.isArray(v)) out.reach[a] = [v[0] ?? 0, v[1] ?? 0, Math.max(0, Math.min(1, v[2] ?? 1))];
    }
  }
  return out;
}

/** Rest pose of a clip: all channels at rest, limb depths from the clip's defaults. */
export function clipRestPose(clip: Pick<AnimationClip, 'depth'>): ResolvedPose {
  const r = restPose();
  for (const l of LIMBS) if (clip.depth?.[l]) r.depth[l] = clip.depth[l]!;
  return r;
}

/** Full pose of every stop (carry-forward from the clip's rest pose). */
export function resolveStops(clip: Pick<AnimationClip, 'stops' | 'depth'>): ResolvedPose[] {
  const out: ResolvedPose[] = [];
  let prev = clipRestPose(clip);
  for (const s of clip.stops) {
    prev = mergePose(prev, s.pose);
    out.push(prev);
  }
  return out;
}

export function ease(kind: ClipEase | undefined, u: number): number {
  const x = Math.max(0, Math.min(1, u));
  switch (kind ?? 'easeInOut') {
    case 'linear':
      return x;
    case 'easeIn':
      return x * x;
    case 'easeOut':
      return 1 - (1 - x) * (1 - x);
    case 'snap':
      // stepped: the old pose is kept for the whole move, then the new pose pops in
      return x >= 1 ? 1 : 0;
    case 'overshoot': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
    }
    case 'easeInOut':
    default:
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }
}

export function lerpPose(a: ResolvedPose, b: ResolvedPose, k: number): ResolvedPose {
  const m = (x: number, y: number) => x + (y - x) * k;
  const limb = (p: ClipLimbAngles, q: ClipLimbAngles): ClipLimbAngles => [m(p[0], q[0]), m(p[1], q[1]), m(p[2], q[2])];
  return {
    body: { x: m(a.body.x, b.body.x), y: m(a.body.y, b.body.y), rot: m(a.body.rot, b.body.rot) },
    torso: m(a.torso, b.torso),
    head: m(a.head, b.head),
    arm_l: limb(a.arm_l, b.arm_l),
    arm_r: limb(a.arm_r, b.arm_r),
    leg_l: limb(a.leg_l, b.leg_l),
    leg_r: limb(a.leg_r, b.leg_r),
    item: m(a.item, b.item),
    offItem: m(a.offItem, b.offItem),
    prop: m(a.prop, b.prop),
    hands: { ...a.hands },
    // depth is discrete: `sampleClip` sets it from the stop being travelled to / held
    depth: { ...a.depth },
    reach: { arm_l: limb(a.reach.arm_l, b.reach.arm_l), arm_r: limb(a.reach.arm_r, b.reach.arm_r) },
  };
}

/**
 * Overlapping action ("successive breaking of joints"): during a move, joints further down a chain
 * start a little later and catch up, so the hand trails the shoulder and the head trails the torso —
 * the classic hand-animated look. `overlap` (0..0.5, clip field) is the delay of the first joint
 * down the chain as a fraction of the move; every channel still arrives exactly on the stop.
 * Delay factors per channel: shoulder / hip / torso / body / prop 0, elbow / head 1, knee 0.5,
 * wrist / item 2, ankle 1.
 */
export const OVERLAP_STEPS = { arm: [0, 1, 2], leg: [0, 0.5, 1], torso: 0, head: 1, body: 0, item: 2, prop: 0 };

export function lerpPoseStaggered(a: ResolvedPose, b: ResolvedPose, u: number, kind: ClipEase | undefined, overlap = 0): ResolvedPose {
  const d = Math.max(0, Math.min(0.5, overlap || 0));
  if (!d || kind === 'snap') return lerpPose(a, b, ease(kind, u));
  const k = (steps: number) => {
    const delay = Math.min(0.9, d * steps);
    return ease(kind, (u - delay) / (1 - delay));
  };
  const m = (x: number, y: number, kk: number) => x + (y - x) * kk;
  const limb = (p: ClipLimbAngles, q: ClipLimbAngles, st: number[]): ClipLimbAngles => [m(p[0], q[0], k(st[0]!)), m(p[1], q[1], k(st[1]!)), m(p[2], q[2], k(st[2]!))];
  const kb = k(OVERLAP_STEPS.body);
  return {
    body: { x: m(a.body.x, b.body.x, kb), y: m(a.body.y, b.body.y, kb), rot: m(a.body.rot, b.body.rot, kb) },
    torso: m(a.torso, b.torso, k(OVERLAP_STEPS.torso)),
    head: m(a.head, b.head, k(OVERLAP_STEPS.head)),
    arm_l: limb(a.arm_l, b.arm_l, OVERLAP_STEPS.arm),
    arm_r: limb(a.arm_r, b.arm_r, OVERLAP_STEPS.arm),
    leg_l: limb(a.leg_l, b.leg_l, OVERLAP_STEPS.leg),
    leg_r: limb(a.leg_r, b.leg_r, OVERLAP_STEPS.leg),
    item: m(a.item, b.item, k(OVERLAP_STEPS.item)),
    offItem: m(a.offItem, b.offItem, k(OVERLAP_STEPS.item)),
    prop: m(a.prop, b.prop, k(OVERLAP_STEPS.prop)),
    hands: { ...a.hands },
    depth: { ...a.depth },
    // reach targets move with the hand (wrist timing) so the hand still lands on time
    reach: { arm_l: limb(a.reach.arm_l, b.reach.arm_l, [0, 0, 0]), arm_r: limb(a.reach.arm_r, b.reach.arm_r, [0, 0, 0]) },
  };
}

export interface ClipTiming {
  /** Time each stop's pose is reached. */
  arrive: number[];
  /** Time each stop's hold ends. */
  leave: number[];
  duration: number;
}

/**
 * Timeline: [move₀][hold₀][move₁][hold₁]…; a looping clip then travels back to stop 0 using
 * stop 0's `move` (its first move is the wrap-around, so it starts *at* stop 0).
 */
export function clipTiming(clip: Pick<AnimationClip, 'stops' | 'loop'>): ClipTiming {
  const arrive: number[] = [];
  const leave: number[] = [];
  let t = 0;
  clip.stops.forEach((s, i) => {
    const move = Math.max(0, s.move || 0);
    if (!(clip.loop && i === 0)) t += move;
    arrive.push(t);
    t += Math.max(0, s.hold || 0);
    leave.push(t);
  });
  const wrap = clip.loop && clip.stops.length ? Math.max(0, clip.stops[0]!.move || 0) : 0;
  return { arrive, leave, duration: Math.max(1e-3, t + wrap) };
}

export interface ClipSample {
  pose: ResolvedPose;
  /** Stop being travelled to or held. */
  stop: number;
  phase: 'move' | 'hold';
  /** Progress within the phase (0..1). */
  u: number;
  /** Expression in effect (last `face` set at or before the current stop), if any. */
  face: string | null;
  /** Local time actually sampled (wrapped for loops). */
  t: number;
}

function withDepth(p: ResolvedPose, from: ResolvedPose): ResolvedPose {
  p.depth = { ...from.depth };
  p.hands = { ...from.hands };
  return p;
}

/** Samples a clip at time `t` (seconds). */
export function sampleClip(clip: AnimationClip, t: number, resolved?: ResolvedPose[]): ClipSample {
  const poses = resolved ?? resolveStops(clip);
  const n = clip.stops.length;
  if (n === 0) return { pose: clipRestPose(clip), stop: 0, phase: 'hold', u: 0, face: null, t: 0 };
  const timing = clipTiming(clip);
  let lt = t;
  if (clip.loop) lt = ((t % timing.duration) + timing.duration) % timing.duration;
  else lt = Math.max(0, Math.min(timing.duration, t));

  const faceAt = (i: number): string | null => {
    for (let k = i; k >= 0; k--) {
      const f = clip.stops[k]!.pose?.face;
      if (f) return f;
    }
    return null;
  };

  /** Pose at the end of stop k's hold (a moving hold has drifted toward the next stop). */
  const holdEnd = (k: number): ResolvedPose => {
    const drift = Math.max(0, Math.min(0.5, clip.stops[k]!.drift ?? 0));
    const next = k + 1 < n ? poses[k + 1]! : clip.loop ? poses[0]! : null;
    return drift > 0 && next ? lerpPose(poses[k]!, next, drift) : poses[k]!;
  };

  for (let i = 0; i < n; i++) {
    const stop = clip.stops[i]!;
    const from = i === 0 ? (clip.loop ? null : clipRestPose(clip)) : holdEnd(i - 1);
    const moveStart = i === 0 ? 0 : timing.leave[i - 1]!;
    if (from && lt < timing.arrive[i]!) {
      const dur = Math.max(1e-6, timing.arrive[i]! - moveStart);
      const u = (lt - moveStart) / dur;
      return { pose: withDepth(lerpPoseStaggered(from, poses[i]!, u, stop.ease, clip.overlap), poses[i]!), stop: i, phase: 'move', u, face: faceAt(i), t: lt };
    }
    if (lt <= timing.leave[i]! || i === n - 1) {
      const hold = Math.max(1e-6, timing.leave[i]! - timing.arrive[i]!);
      const u = Math.max(0, Math.min(1, (lt - timing.arrive[i]!) / hold));
      if (clip.loop && i === n - 1 && lt > timing.leave[i]!) {
        // wrap-around travel back to stop 0
        const wrap = timing.duration - timing.leave[i]!;
        const w = wrap > 0 ? (lt - timing.leave[i]!) / wrap : 1;
        return { pose: withDepth(lerpPoseStaggered(holdEnd(i), poses[0]!, w, clip.stops[0]!.ease, clip.overlap), poses[0]!), stop: 0, phase: 'move', u: w, face: faceAt(n - 1), t: lt };
      }
      const drift = Math.max(0, Math.min(0.5, stop.drift ?? 0));
      const next = i + 1 < n ? poses[i + 1]! : clip.loop ? poses[0]! : null;
      const pose = drift > 0 && next ? withDepth(lerpPose(poses[i]!, next, drift * ease('easeInOut', u)), poses[i]!) : poses[i]!;
      return { pose, stop: i, phase: 'hold', u, face: faceAt(i), t: lt };
    }
  }
  return { pose: poses[n - 1]!, stop: n - 1, phase: 'hold', u: 1, face: faceAt(n - 1), t: lt };
}

/** Absolute time of a marker. */
export function markerTime(clip: AnimationClip, m: ClipMarker, timing = clipTiming(clip)): number {
  const i = Math.max(0, Math.min(clip.stops.length - 1, m.stop));
  return (timing.arrive[i] ?? 0) + (m.offset ?? 0);
}

/** Markers firing in (t0, t1] of playback time (handles loop wrap-around). */
export function markersBetween(clip: AnimationClip, t0: number, t1: number): ClipMarker[] {
  const markers = clip.markers ?? [];
  if (!markers.length || t1 <= t0) return [];
  const timing = clipTiming(clip);
  const out: ClipMarker[] = [];
  const times = markers.map((m) => markerTime(clip, m, timing));
  if (!clip.loop) {
    markers.forEach((m, k) => {
      if (times[k]! > t0 && times[k]! <= t1) out.push(m);
    });
    return out;
  }
  const d = timing.duration;
  const startCycle = Math.floor(t0 / d);
  const endCycle = Math.floor(t1 / d);
  for (let c = startCycle; c <= endCycle; c++) {
    markers.forEach((m, k) => {
      const at = c * d + times[k]!;
      if (at > t0 && at <= t1) out.push(m);
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Screen conversion (renderer / game engine)
// ---------------------------------------------------------------------------

export interface ScreenLimbPose {
  upperRotDeg: number;
  upperStretch: number;
  midRotDeg: number;
  midStretch: number;
  endRotDeg: number;
}

export interface ScreenClipPose {
  bodyOffsetX: number;
  bodyOffsetY: number;
  bodyRotDeg: number;
  torsoRotDeg: number;
  headRotDeg: number;
  /** Lift of the whole puppet above its planted position (rig px). */
  air: number;
  armL: ScreenLimbPose;
  armR: ScreenLimbPose;
  legL: ScreenLimbPose;
  legR: ScreenLimbPose;
  itemRotDeg: number;
  /** Held item angles in character terms (for `itemFrame: "hand"`, resolved by the renderer with the rig's grip axes). */
  itemDeg: number;
  offItemDeg: number;
  /** Hand poses (`auto` / `grip` / `open`). */
  hands: Record<ArmId, HandPoseId>;
  prop: number;
  /** Limb depth for this view, resolved (`auto` evaluated from the pose). */
  depth: Record<LimbId, ScreenDepth>;
  /** Limbs whose depth the clip sets explicitly (not `auto`): rig limb rules don't override them. */
  depthExplicit: Record<LimbId, boolean>;
  /** Anatomical swing of each limb (shoulder / hip angle, + = forward), for rig limb rules. */
  swing: Record<LimbId, number>;
}

/**
 * `auto` → a concrete depth from the pose (character terms): arms raised / elbow bent forward are in
 * front of the chest, arms swung back are behind the back; legs forward / back of the hip line.
 */
export function resolveDepth(p: ResolvedPose): Record<LimbId, Exclude<ClipDepth, 'auto'>> {
  const out = {} as Record<LimbId, Exclude<ClipDepth, 'auto'>>;
  for (const l of LIMBS) {
    const d = p.depth?.[l] ?? 'auto';
    if (d !== 'auto') {
      out[l] = d;
      continue;
    }
    const [a, b] = p[l];
    if (l.startsWith('arm')) out[l] = a <= AUTO_DEPTH.armBack ? 'back' : a >= AUTO_DEPTH.armForward || b >= AUTO_DEPTH.elbowForward ? 'front' : 'rig';
    else out[l] = a >= AUTO_DEPTH.legForward ? 'front' : a <= AUTO_DEPTH.legBack ? 'back' : 'rig';
  }
  return out;
}

/**
 * Character-space depth → screen depth for a view. From behind, what is in front of the chest is
 * hidden by the back (drawn behind the body), and what is behind the back is seen over it.
 */
export function screenDepths(p: ResolvedPose, view: 'front' | 'back' = 'front'): Record<LimbId, ScreenDepth> {
  const d = resolveDepth(p);
  if (view === 'front') return d;
  const flip: Record<Exclude<ClipDepth, 'auto'>, ScreenDepth> = { rig: 'rig', front: 'back', face: 'back', back: 'front' };
  return { arm_l: flip[d.arm_l], arm_r: flip[d.arm_r], leg_l: flip[d.leg_l], leg_r: flip[d.leg_r] };
}

/**
 * Anatomical pose → screen rotations (canvas convention: + = clockwise on screen).
 * `facing` = +1 when the art faces right, -1 when it faces left. `rigHeight` scales body offsets.
 */
export function poseToScreen(p: ResolvedPose, facing: 1 | -1 = 1, rigHeight = CLIP_REFERENCE_HEIGHT, view: 'front' | 'back' = 'front'): ScreenClipPose {
  const f = facing;
  const k = rigHeight / CLIP_REFERENCE_HEIGHT;
  const arm = (a: ClipLimbAngles): ScreenLimbPose => ({
    upperRotDeg: -a[0] * f,
    upperStretch: 0,
    midRotDeg: -a[1] * f,
    midStretch: 0,
    endRotDeg: -a[2] * f,
  });
  const leg = (a: ClipLimbAngles): ScreenLimbPose => {
    const upper = -a[0] * f;
    const mid = a[1] * f;
    // ankle is the foot's angle to the ground: cancel the thigh + shin rotation
    const footWorld = -a[2] * f;
    return { upperRotDeg: upper, upperStretch: 0, midRotDeg: mid, midStretch: 0, endRotDeg: footWorld - (upper + mid) };
  };
  return {
    bodyOffsetX: p.body.x * f * k,
    bodyOffsetY: 0,
    bodyRotDeg: p.body.rot * f,
    torsoRotDeg: p.torso * f,
    headRotDeg: p.head * f,
    air: p.body.y * k,
    armL: arm(p.arm_l),
    armR: arm(p.arm_r),
    legL: leg(p.leg_l),
    legR: leg(p.leg_r),
    // the item sprite points up from the hand: tipping it forward is clockwise when facing right
    itemRotDeg: p.item * f,
    itemDeg: p.item,
    offItemDeg: p.offItem ?? 0,
    hands: { arm_l: p.hands?.arm_l ?? 'auto', arm_r: p.hands?.arm_r ?? 'auto' },
    prop: p.prop,
    depth: screenDepths(p, view),
    depthExplicit: { arm_l: (p.depth?.arm_l ?? 'auto') !== 'auto', arm_r: (p.depth?.arm_r ?? 'auto') !== 'auto', leg_l: (p.depth?.leg_l ?? 'auto') !== 'auto', leg_r: (p.depth?.leg_r ?? 'auto') !== 'auto' },
    swing: { arm_l: p.arm_l[0], arm_r: p.arm_r[0], leg_l: p.leg_l[0], leg_r: p.leg_r[0] },
  };
}

/** A rig's limb rule (`rig.views[view].limbDepth`): how a limb is layered against the body while it moves. */
export type LimbDepthRule = 'rig' | 'swing' | 'front' | 'back';
export const LIMB_DEPTH_RULES: LimbDepthRule[] = ['rig', 'swing', 'front', 'back'];

/**
 * Screen depth of every limb this frame (docs/puppets/animation-clips.md#limb-depth), combining
 *  1. a clip's explicit depth for the limb (always wins),
 *  2. the rig's limb rule for this view (screen terms): `front` / `back` fixed; `swing` = in front
 *     when the limb swings forward, behind when it swings back (character terms, flipped for the
 *     back view like every clip depth),
 *  3. the clip's `auto` depth, else the rig order.
 * `swing` are anatomical angles (+ = forward) — from the clip, or from the gait when walking.
 * Returns null when every limb keeps the rig order.
 */
export function resolveLimbDepths(opts: {
  rules?: Partial<Record<LimbId, LimbDepthRule>> | null;
  clip?: Pick<ScreenClipPose, 'depth' | 'depthExplicit'> | null;
  swing?: Partial<Record<LimbId, number>> | null;
  view?: 'front' | 'back';
}): Record<LimbId, ScreenDepth> | null {
  const out = {} as Record<LimbId, ScreenDepth>;
  let any = false;
  const flip = (d: ScreenDepth): ScreenDepth => (opts.view === 'back' ? (d === 'front' || d === 'face' ? 'back' : d === 'back' ? 'front' : d) : d);
  for (const l of LIMBS) {
    const clipD = opts.clip?.depth?.[l] ?? 'rig';
    const rule = opts.rules?.[l] ?? 'rig';
    let d: ScreenDepth;
    if (opts.clip?.depthExplicit?.[l]) d = clipD;
    else if (rule === 'front' || rule === 'back') d = rule;
    else if (rule === 'swing') {
      const a = opts.swing?.[l] ?? 0;
      const arm = l.startsWith('arm');
      const fwd = arm ? AUTO_DEPTH.armForward : AUTO_DEPTH.legForward;
      const back = arm ? -10 : AUTO_DEPTH.legBack;
      d = a >= fwd ? flip('front') : a <= back ? flip('back') : clipD;
    } else d = clipD;
    out[l] = d;
    if (d !== 'rig') any = true;
  }
  return any ? out : null;
}

/** Where a clip's reach targets are measured from, in rig px (origin on the ground at the character, y up). */
export interface ReachContext {
  /** The clip's prop (for `handle` / `prop` anchors): handle (closed / open) in world units. */
  prop?: { handle?: [number, number]; handleOpen?: [number, number] } | null;
  /** Character height in world units (`puppet.size.height`) and rig px (`rig.height`). */
  worldHeight: number;
  rigHeight: number;
  /** Art facing (+1 right). */
  facing: 1 | -1;
}

/**
 * World position of the reach anchor (rig px). `open` = the prop's progress: a handle follows the
 * lid / door panel from `handle` to `handleOpen`.
 */
export function reachAnchor(clip: Pick<AnimationClip, 'propAt' | 'reachAnchor' | 'requires'>, ctx: ReachContext, open = 0): { x: number; y: number } {
  const ppu = ctx.rigHeight / Math.max(1e-6, ctx.worldHeight);
  const kind = clip.reachAnchor ?? (clip.requires?.prop ? 'handle' : 'ground');
  if (kind === 'ground' || kind === 'head') return { x: 0, y: 0 };
  const at: [number, number] = clip.propAt ?? [0.45, 0];
  const h0: [number, number] = ctx.prop?.handle ?? [0, 0];
  const h1: [number, number] = ctx.prop?.handleOpen ?? h0;
  const k = Math.max(0, Math.min(1, open));
  const handle: [number, number] = kind === 'handle' ? [h0[0] + (h1[0] - h0[0]) * k, h0[1] + (h1[1] - h0[1]) * k] : [0, 0];
  return { x: (at[0] * ctx.rigHeight + handle[0] * ppu) * ctx.facing, y: at[1] * ctx.rigHeight + handle[1] * ppu };
}

/** A resolved reach target: rig px (origin on the ground at the character, y up), or relative to the head pivot. */
export interface ReachTarget {
  x: number;
  y: number;
  w: number;
  /** `head`: x / y are offsets from the head's pivot (the neck) this frame — resolved by the renderer. */
  rel?: 'head';
}

/**
 * Reach targets of a pose (only arms with weight > 0). The renderer bends those arms with two-bone
 * IK (engine/reach.ts) so their grip points land on the targets.
 */
export function reachTargets(pose: ResolvedPose, clip: Pick<AnimationClip, 'propAt' | 'reachAnchor' | 'requires'>, ctx: ReachContext): Partial<Record<ArmId, ReachTarget>> {
  const out: Partial<Record<ArmId, ReachTarget>> = {};
  const ppu = ctx.rigHeight / Math.max(1e-6, ctx.worldHeight);
  const head = clip.reachAnchor === 'head';
  let anchor: { x: number; y: number } | null = null;
  for (const a of ARMS) {
    const [fx, up, w] = pose.reach?.[a] ?? [0, 0, 0];
    if (!(w > 1e-3)) continue;
    if (head) {
      out[a] = { x: fx * ppu * ctx.facing, y: up * ppu, w, rel: 'head' };
      continue;
    }
    anchor ??= reachAnchor(clip, ctx, pose.prop);
    out[a] = { x: anchor.x + fx * ppu * ctx.facing, y: anchor.y + up * ppu, w };
  }
  return out;
}

/** Small breathing layer added under clips (idle amount 0..1). */
export function breathing(t: number, amount: number): Partial<ResolvedPose> & { torso: number; head: number } {
  const a = Math.max(0, Math.min(1, amount));
  return {
    torso: Math.sin(t * 2.6) * 0.9 * a,
    head: Math.sin(t * 2.2 - 0.5) * 0.7 * a,
  };
}

/**
 * Builds the renderer frame pose for a clip sample on top of a procedural rig pose (which keeps
 * springs, blinking and the face): the clip's channels replace the procedural ones.
 */
export function applyClipToPose<T extends { state: string; gait: Record<string, unknown>; parts: Record<string, { rotationDeg: number; x: number; y: number }>; jumpHeight: number }>(
  rigPose: T,
  sample: ClipSample,
  clip: AnimationClip,
  facing: 1 | -1,
  rigHeight: number,
  time: number,
  view: 'front' | 'back' = 'front',
  reach?: Omit<ReachContext, 'facing' | 'rigHeight'> | null
): T & { clip: ScreenClipPose & { id: string; stop: number; phase: string; grounded: boolean; itemFrame: 'hand' | 'legacy'; reach: ReturnType<typeof reachTargets> } } {
  const b = breathing(time, clip.idle ?? 1);
  const pose = { ...sample.pose, torso: sample.pose.torso + b.torso, head: sample.pose.head + b.head };
  const scr = poseToScreen(pose, facing, rigHeight, view);
  const zero = { x: 0, y: 0, rotationDeg: 0, scaleX: 1, scaleY: 1 };
  const parts = { ...rigPose.parts } as Record<string, { rotationDeg: number; x: number; y: number }>;
  for (const key of ['torso', 'leadArm', 'offArm', 'legs']) parts[key] = { ...zero, ...(key === 'torso' ? { scaleX: 1, scaleY: 1 + Math.sin(time * 2.6) * 0.02 * (clip.idle ?? 1) } : {}) };
  parts['head'] = { ...zero, rotationDeg: parts['head']?.rotationDeg ?? 0 };
  parts['heldWeapon'] = { ...(parts['heldWeapon'] ?? zero), rotationDeg: scr.itemRotDeg };
  const grounded = clip.grounded !== false;
  return {
    ...rigPose,
    jumpHeight: 0,
    parts,
    gait: {
      bodyOffsetX: scr.bodyOffsetX,
      bodyOffsetY: scr.bodyOffsetY,
      bodyRotDeg: scr.bodyRotDeg,
      torsoRotDeg: scr.torsoRotDeg,
      headRotDeg: scr.headRotDeg,
      groundLiftPx: 0,
      bouncePx: 0,
      legL: scr.legL,
      legR: scr.legR,
      armL: scr.armL,
      armR: scr.armR,
      grounded,
    },
    clip: {
      ...scr,
      id: clip.id,
      stop: sample.stop,
      phase: sample.phase,
      grounded,
      itemFrame: clip.itemFrame === 'hand' ? 'hand' : 'legacy',
      reach: reach ? reachTargets(sample.pose, clip, { ...reach, rigHeight, facing }) : {},
    },
  };
}

// ---------------------------------------------------------------------------
// Editing helpers
// ---------------------------------------------------------------------------

/**
 * Two-bone IK in anatomical terms: returns [shoulder|hip, elbow|knee] (deg) that put the end of a
 * chain (lengths l1, l2, hanging straight down at rest) at `target` (x forward, y up) relative to
 * the root. `bend` +1 = elbow style (the joint points back, forearm comes forward), -1 = knee style
 * (the joint points forward, shin goes back). The second angle is the flexion (always ≥ 0).
 */
export function solveTwoBone(l1: number, l2: number, target: { x: number; y: number }, bend: 1 | -1 = 1): [number, number] {
  const dx = target.x;
  const dy = target.y;
  const d = Math.max(1e-6, Math.min(l1 + l2 - 1e-6, Math.hypot(dx, dy)));
  const cosInner = Math.max(-1, Math.min(1, (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2)));
  const flex = 180 - (Math.acos(cosInner) * 180) / Math.PI;
  // angle of the target from straight down, forward positive
  const toTarget = (Math.atan2(dx, -dy) * 180) / Math.PI;
  const cosA = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
  const offset = (Math.acos(cosA) * 180) / Math.PI;
  const root = toTarget - bend * offset;
  return [Math.round(root * 10) / 10, Math.round(flex * 10) / 10];
}

export function validateClip(clip: AnimationClip): string[] {
  const errs: string[] = [];
  if (!clip.id || !/^[a-z][a-z0-9_]*$/.test(clip.id)) errs.push(`clip id "${clip.id}" must be lowercase letters, digits and _`);
  if (!clip.name) errs.push(`${clip.id}: name is required`);
  if (!Array.isArray(clip.stops) || clip.stops.length === 0) errs.push(`${clip.id}: needs at least one stop`);
  (clip.stops ?? []).forEach((s: ClipStop, i: number) => {
    if (!(s.move >= 0) || !(s.hold >= 0)) errs.push(`${clip.id} stop ${i + 1}: move and hold must be ≥ 0`);
    if (s.ease && !EASES.includes(s.ease)) errs.push(`${clip.id} stop ${i + 1}: unknown ease "${s.ease}"`);
    if (s.drift !== undefined && !(s.drift >= 0 && s.drift <= 0.5)) errs.push(`${clip.id} stop ${i + 1}: drift must be 0..0.5`);
    for (const l of LIMBS) {
      const v = s.pose?.[l];
      if (v !== undefined && !(Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x)))) {
        errs.push(`${clip.id} stop ${i + 1}: ${l} must be [a, b, c] numbers`);
      }
    }
    for (const [l, d] of Object.entries(s.pose?.depth ?? {})) {
      if (!(LIMBS as readonly string[]).includes(l) || !DEPTHS.includes(d as ClipDepth)) errs.push(`${clip.id} stop ${i + 1}: bad depth ${l}: ${d}`);
    }
    for (const [a, v] of Object.entries(s.pose?.reach ?? {})) {
      if (!(ARMS as readonly string[]).includes(a) || !(Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x)) && v[2]! >= 0 && v[2]! <= 1)) {
        errs.push(`${clip.id} stop ${i + 1}: reach ${a} must be [forward, up, weight 0..1]`);
      }
    }
    for (const [a, v] of Object.entries(s.pose?.hands ?? {})) {
      if (!(ARMS as readonly string[]).includes(a) || !(HAND_POSES as readonly string[]).includes(v as string)) errs.push(`${clip.id} stop ${i + 1}: bad hand pose ${a}: ${v}`);
    }
    if (s.pose?.offItem !== undefined && !Number.isFinite(s.pose.offItem)) errs.push(`${clip.id} stop ${i + 1}: offItem must be a number`);
    const pr = s.pose?.prop;
    if (pr !== undefined && !(pr >= 0 && pr <= 1)) errs.push(`${clip.id} stop ${i + 1}: prop must be 0..1`);
  });
  for (const [l, d] of Object.entries(clip.depth ?? {})) {
    if (!(LIMBS as readonly string[]).includes(l) || !DEPTHS.includes(d as ClipDepth)) errs.push(`${clip.id}: bad depth ${l}: ${d}`);
  }
  for (const m of clip.markers ?? []) {
    if (!(m.stop >= 0 && m.stop < (clip.stops?.length ?? 0))) errs.push(`${clip.id}: marker "${m.type}" points at a missing stop`);
  }
  if (clip.overlap !== undefined && !(clip.overlap >= 0 && clip.overlap <= 0.5)) errs.push(`${clip.id}: overlap must be 0..0.5`);
  if (clip.itemFrame !== undefined && clip.itemFrame !== 'hand') errs.push(`${clip.id}: itemFrame must be "hand" (or missing for legacy clips)`);
  if (clip.stops?.length && clipTiming(clip).duration < 0.05) errs.push(`${clip.id}: the clip is shorter than 0.05 s`);
  return errs;
}

/**
 * Converts a legacy keyframed action (`PuppetActionDefinition`, normalised times) into a clip so
 * old `actions` can be opened in the clip editor. `swing` drives the lead / off / both arms.
 */
export function legacyActionToClip(id: string, name: string, def: PuppetActionDefinition): AnimationClip {
  const keys = [{ t: 0 }, ...def.keys].sort((a, b) => a.t - b.t);
  const stops: ClipStop[] = [];
  let prevT = 0;
  for (const k of keys) {
    const t = Math.max(0, Math.min(1, k.t)) * def.duration;
    const sw = k.swing ?? 0;
    const el = k.elbow ?? 0;
    const arm = def.arm ?? 'lead';
    const pose: ClipPose = {
      torso: k.lean ?? 0,
      head: k.head ?? 0,
      item: k.item ?? 0,
      arm_r: arm === 'off' ? [0, 0, 0] : [sw, el, 0],
      arm_l: arm === 'both' || arm === 'off' ? [sw, el, 0] : [0, 0, 0],
    };
    if (k.crouch) {
      const c = Math.min(1, k.crouch * 4);
      pose.leg_l = [35 * c, 70 * c, 0];
      pose.leg_r = [35 * c, 70 * c, 0];
    }
    stops.push({ move: Math.round((t - prevT) * 1000) / 1000, hold: 0, ease: 'easeInOut', pose });
    prevT = t;
  }
  const markers: ClipMarker[] = [];
  if (def.contact !== undefined) {
    const ct = def.contact * def.duration;
    let best = 0;
    let acc = 0;
    stops.forEach((s, i) => {
      acc += s.move;
      if (acc <= ct + 1e-6) best = i;
    });
    let arrive = 0;
    for (let i = 0; i <= best; i++) arrive += stops[i]!.move;
    markers.push({ stop: best, offset: Math.round((ct - arrive) * 1000) / 1000, type: 'contact' });
  }
  return { id, name, category: 'combat', loop: false, view: 'front', idle: 0.3, stops, markers };
}
