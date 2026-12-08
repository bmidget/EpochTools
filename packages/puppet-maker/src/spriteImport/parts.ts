import type { Point } from './raster.ts';

/**
 * Flexible puppet part model.
 *
 * Every view (front / back) has its own list of parts. A part has a kind (what
 * it is), a parent (what it hangs from), a draw order, and a motion driver
 * (how animations move it). The six classic parts are built in; limbs can be
 * split into segments (forearm, hand, shin, foot) with joint seams, and any
 * number of custom parts (hair, cloth, tails, extra arms, accessories) can be
 * added.
 */

export type PartKind =
  | 'torso'
  | 'neck'
  | 'head'
  | 'arm'
  | 'forearm'
  | 'hand'
  | 'leg'
  | 'shin'
  | 'foot'
  | 'extra_arm'
  | 'extra_leg'
  | 'hair'
  | 'hair_back'
  | 'breast'
  | 'soft'
  | 'cloth'
  | 'tail'
  | 'wing'
  | 'accessory';

/**
 * Body plan of the character. `humanoid` gets the automatic arm/leg/head cut;
 * the other plans start from just a body (+ head) and add their limbs as
 * custom parts (recipes), so nothing humanoid is guessed for a horse or a spider.
 */
export type BodyPlan = 'humanoid' | 'quadruped' | 'spider' | 'insect' | 'bird' | 'custom';

export const BODY_PLANS: BodyPlan[] = ['humanoid', 'quadruped', 'spider', 'insect', 'bird', 'custom'];

export type Side = 'l' | 'r';

export interface SpringParams {
  /** Pull back toward the target angle (1/s²). */
  stiffness: number;
  /** Velocity damping (1/s). */
  damping: number;
  /** 0 = rotates with its parent, 1 = keeps hanging straight down. */
  gravity: number;
  /** Degrees of lag per rig-unit/s of attachment movement. */
  inertia: number;
  /** Clamp (degrees). */
  maxAngle: number;
  /** Idle sway amplitude (degrees). */
  sway: number;
}

/** Wing flapping: rest angle ± amplitude, scaled by the animation (idle small, walk medium, jump full). */
export interface FlapParams {
  /** Degrees either side of the rest angle at full strength. */
  amplitude: number;
  /** Beats per second. */
  speed: number;
  /** Rest angle (degrees, + = raised). */
  restAngle: number;
  /** 0..1 offset in the beat (0.5 = opposite to the other wing). */
  phase: number;
  /** Rotate the other way (the left wing of a front view). */
  mirror: boolean;
}

/** Soft-body jiggle (breasts, belly): lags behind the body's motion, squashes/stretches a little, breathes. */
export interface SoftParams {
  /** Max drift as a fraction of the part's height. */
  amount: number;
  stiffness: number;
  damping: number;
  /** Max squash/stretch (0.06 = ±6%). */
  squash: number;
  /** How much it follows the idle breathing swell (0–2). */
  breath: number;
}

export type MotionSpec =
  | { type: 'body' }
  | { type: 'head' }
  | { type: 'rigid' }
  | {
      type: 'limb';
      chain: 'arm' | 'leg';
      side: Side;
      /** 0 = upper (shoulder/hip), 1 = middle (elbow/knee), 2 = end (wrist/ankle). */
      segment: 0 | 1 | 2;
      /** Scales the animation (e.g. a second pair of arms moving less). */
      gain: number;
      /** Swing opposite to the driving limb. */
      mirror: boolean;
      /**
       * Gait offset (0..1 of a stride) for walking: right = 0, left = 0.5 by
       * default. Many-legged bodies spread their legs over the cycle (a
       * quadruped walk 0 / .25 / .5 / .75, an insect tripod 0 / .5 …).
       */
      phase?: number;
      /** +1 = knee bends like a human knee, -1 = the other way (hocks, elbows of a front leg, insect legs). */
      bendDir?: 1 | -1;
      /**
       * How much the end segment (foot / hoof / hand) keeps its angle to the
       * ground while the limb swings: 1 = a human foot rolling heel-to-toe
       * (default), 0 = it simply follows the shin (hooves, paws, insect tarsi).
       */
      footLock?: number;
    }
  | ({ type: 'flap' } & FlapParams)
  | ({ type: 'spring' } & SpringParams)
  | ({ type: 'soft' } & SoftParams);

export interface PartSpec {
  id: string;
  kind: PartKind;
  side: Side | null;
  /** Parent part id ('' = attached to the body root). */
  parent: string;
  label: string;
  /** Draw order (higher = in front). */
  order: number;
  motion: MotionSpec;
  builtin: boolean;
  /**
   * Overlay parts (breasts, soft bodies) keep a copy of their pixels in the
   * parent as well, so small jiggles never reveal a hole underneath.
   */
  overlay?: boolean;
}

export const SPRING_PRESETS: Record<'hair' | 'hair_back' | 'cloth' | 'tail', SpringParams> = {
  hair: { stiffness: 70, damping: 7, gravity: 0.75, inertia: 0.05, maxAngle: 35, sway: 2.5 },
  hair_back: { stiffness: 35, damping: 6, gravity: 0.85, inertia: 0.06, maxAngle: 16, sway: 1.5 },
  cloth: { stiffness: 45, damping: 6, gravity: 0.9, inertia: 0.07, maxAngle: 28, sway: 1.5 },
  tail: { stiffness: 40, damping: 4, gravity: 0.35, inertia: 0.04, maxAngle: 40, sway: 7 },
};

export const FLAP_PRESET: FlapParams = { amplitude: 28, speed: 1.6, restAngle: 0, phase: 0, mirror: false };

export const SOFT_PRESET: SoftParams = { amount: 0.035, stiffness: 170, damping: 16, squash: 0.02, breath: 0.5 };

export const KIND_LABEL: Record<PartKind, string> = {
  torso: 'Torso',
  neck: 'Neck',
  head: 'Head',
  arm: 'Upper arm',
  forearm: 'Forearm',
  hand: 'Hand',
  leg: 'Thigh / leg',
  shin: 'Shin',
  foot: 'Foot',
  extra_arm: 'Extra arm',
  extra_leg: 'Extra leg',
  hair: 'Hair',
  hair_back: 'Back hair',
  breast: 'Breast',
  soft: 'Soft body',
  cloth: 'Cloth / cape',
  tail: 'Tail',
  wing: 'Wing',
  accessory: 'Accessory',
};

/** Parts drawn per layer: legs behind arms behind torso behind head; segments under their parent. */
const BASE_ORDER: Record<PartKind, number> = {
  foot: 1.0,
  shin: 1.1,
  leg: 1.2,
  extra_leg: 0.9,
  hand: 2.0,
  forearm: 2.1,
  arm: 2.2,
  extra_arm: 1.8,
  torso: 4,
  neck: 4.2,
  cloth: 3.5,
  tail: 0.5,
  wing: 0.7,
  hair: 4.5,
  hair_back: 0.3,
  breast: 4.1,
  soft: 4.1,
  head: 5,
  accessory: 5.5,
};

export function defaultMotion(kind: PartKind, side: Side | null): MotionSpec {
  const s: Side = side ?? 'r';
  switch (kind) {
    case 'torso':
      return { type: 'body' };
    case 'neck':
      return { type: 'rigid' };
    case 'head':
      return { type: 'head' };
    case 'arm':
      return { type: 'limb', chain: 'arm', side: s, segment: 0, gain: 1, mirror: false };
    case 'forearm':
      return { type: 'limb', chain: 'arm', side: s, segment: 1, gain: 1, mirror: false };
    case 'hand':
      return { type: 'limb', chain: 'arm', side: s, segment: 2, gain: 1, mirror: false };
    case 'leg':
      return { type: 'limb', chain: 'leg', side: s, segment: 0, gain: 1, mirror: false };
    case 'shin':
      return { type: 'limb', chain: 'leg', side: s, segment: 1, gain: 1, mirror: false };
    case 'foot':
      return { type: 'limb', chain: 'leg', side: s, segment: 2, gain: 1, mirror: false };
    case 'extra_arm':
      return { type: 'limb', chain: 'arm', side: s, segment: 0, gain: 0.8, mirror: false };
    case 'extra_leg':
      return { type: 'limb', chain: 'leg', side: s, segment: 0, gain: 0.8, mirror: false };
    case 'hair':
      return { type: 'spring', ...SPRING_PRESETS.hair };
    case 'hair_back':
      return { type: 'spring', ...SPRING_PRESETS.hair_back };
    case 'breast':
    case 'soft':
      return { type: 'soft', ...SOFT_PRESET };
    case 'cloth':
      return { type: 'spring', ...SPRING_PRESETS.cloth };
    case 'tail':
      return { type: 'spring', ...SPRING_PRESETS.tail };
    case 'wing':
      return { type: 'flap', ...FLAP_PRESET, mirror: side === 'l' };
    case 'accessory':
      return { type: 'rigid' };
  }
}

const sideName = (s: Side | null) => (s === 'l' ? ' L' : s === 'r' ? ' R' : '');

export function makePart(
  id: string,
  kind: PartKind,
  side: Side | null,
  parent: string,
  builtin: boolean,
  label?: string
): PartSpec {
  const order = BASE_ORDER[kind] + (side === 'r' ? 0.05 : 0);
  return {
    id,
    kind,
    side,
    parent,
    label: label ?? KIND_LABEL[kind] + sideName(side),
    order: Math.round(order * 100) / 100,
    motion: defaultMotion(kind, side),
    builtin,
    ...(kind === 'breast' || kind === 'soft' ? { overlay: true } : {}),
  };
}

/** The classic six-part humanoid. */
export const BUILTIN_PARTS: PartSpec[] = [
  makePart('torso', 'torso', null, '', true),
  makePart('head', 'head', null, 'torso', true),
  makePart('arm_l', 'arm', 'l', 'torso', true, 'Arm L'),
  makePart('arm_r', 'arm', 'r', 'torso', true, 'Arm R'),
  makePart('leg_l', 'leg', 'l', '', true, 'Leg L'),
  makePart('leg_r', 'leg', 'r', '', true, 'Leg R'),
];

/** Limb segments created by joint seams. */
export const SEGMENT_PARTS: Record<string, { kind: PartKind; side: Side; chainParent: string[] }> = {
  forearm_l: { kind: 'forearm', side: 'l', chainParent: ['arm_l'] },
  forearm_r: { kind: 'forearm', side: 'r', chainParent: ['arm_r'] },
  palm_l: { kind: 'hand', side: 'l', chainParent: ['forearm_l', 'arm_l'] },
  palm_r: { kind: 'hand', side: 'r', chainParent: ['forearm_r', 'arm_r'] },
  shin_l: { kind: 'shin', side: 'l', chainParent: ['leg_l'] },
  shin_r: { kind: 'shin', side: 'r', chainParent: ['leg_r'] },
  foot_l: { kind: 'foot', side: 'l', chainParent: ['shin_l', 'leg_l'] },
  foot_r: { kind: 'foot', side: 'r', chainParent: ['shin_r', 'leg_r'] },
};

/** Built-in seams: which part they separate (child side = away from the parent). */
export const BUILTIN_SEAMS: Record<string, { parent: string; child: string; label: string }> = {
  neck: { parent: 'torso', child: 'head', label: 'Neck' },
  shoulder_l: { parent: 'torso', child: 'arm_l', label: 'Shoulder L' },
  shoulder_r: { parent: 'torso', child: 'arm_r', label: 'Shoulder R' },
  hip_l: { parent: 'torso', child: 'leg_l', label: 'Hip L' },
  hip_r: { parent: 'torso', child: 'leg_r', label: 'Hip R' },
  crotch: { parent: 'leg_l', child: 'leg_r', label: 'Between legs' },
  elbow_l: { parent: 'arm_l', child: 'forearm_l', label: 'Elbow L' },
  elbow_r: { parent: 'arm_r', child: 'forearm_r', label: 'Elbow R' },
  wrist_l: { parent: 'forearm_l', child: 'palm_l', label: 'Wrist L' },
  wrist_r: { parent: 'forearm_r', child: 'palm_r', label: 'Wrist R' },
  knee_l: { parent: 'leg_l', child: 'shin_l', label: 'Knee L' },
  knee_r: { parent: 'leg_r', child: 'shin_r', label: 'Knee R' },
  ankle_l: { parent: 'shin_l', child: 'foot_l', label: 'Ankle L' },
  ankle_r: { parent: 'shin_r', child: 'foot_r', label: 'Ankle R' },
};

export function isLimbKind(k: PartKind): boolean {
  return k === 'arm' || k === 'leg' || k === 'extra_arm' || k === 'extra_leg';
}

export function isSegmentKind(k: PartKind): boolean {
  return k === 'forearm' || k === 'hand' || k === 'shin' || k === 'foot';
}

/** Mirror an id: arm_l ↔ arm_r, hair_l2 ↔ hair_r2; ids without a side are unchanged. */
export function mirrorId(id: string): string {
  const m = id.match(/^(.*)_([lr])(\d*)$/);
  if (!m) return id;
  return `${m[1]}_${m[2] === 'l' ? 'r' : 'l'}${m[3]}`;
}

export function mirrorPart(p: PartSpec): PartSpec {
  const side: Side | null = p.side === 'l' ? 'r' : p.side === 'r' ? 'l' : null;
  const motion: MotionSpec =
    p.motion.type === 'limb'
      ? { ...p.motion, side: p.motion.side === 'l' ? 'r' : 'l' }
      : p.motion.type === 'flap' && p.side
        ? { ...p.motion, mirror: !p.motion.mirror }
        : p.motion;
  const label = p.label.replace(/ L$/, ' ~R').replace(/ R$/, ' L').replace(/ ~R$/, ' R');
  return { ...p, id: mirrorId(p.id), side, parent: p.parent ? mirrorId(p.parent) : '', motion, label };
}

export interface PartOverrides {
  /** Custom parts added by the user for this view. */
  custom?: PartSpec[];
  /** Per-part edits (order, motion, label, parent) for built-in/segment parts. */
  edits?: Record<string, Partial<Pick<PartSpec, 'order' | 'motion' | 'label' | 'parent'>>>;
}

/**
 * Resolves the part list of a view: built-ins, limb segments implied by joint
 * seams, custom parts, and any part id referenced by islands/paint that is
 * otherwise unknown (treated as a rigid accessory on the torso).
 */
export function resolveParts(
  overrides: PartOverrides | undefined,
  seamIds: Iterable<string>,
  referenced: Iterable<string> = [],
  plan: BodyPlan = 'humanoid'
): PartSpec[] {
  const out = new Map<string, PartSpec>();
  // Non-humanoid plans start from a body and a head; limbs come from recipes / custom parts.
  const builtins = plan === 'humanoid' ? BUILTIN_PARTS : BUILTIN_PARTS.filter((p) => p.id === 'torso' || p.id === 'head');
  for (const p of builtins) out.set(p.id, { ...p, motion: { ...p.motion } as MotionSpec });
  const seams = new Set(seamIds);
  const addSegment = (id: string) => {
    if (out.has(id)) return;
    const seg = SEGMENT_PARTS[id];
    if (!seg) return;
    const parent = seg.chainParent.find((c) => out.has(c)) ?? seg.chainParent[seg.chainParent.length - 1]!;
    const label = KIND_LABEL[seg.kind] + sideName(seg.side);
    out.set(id, makePart(id, seg.kind, seg.side, parent, true, label));
  };
  // segments in chain order (forearm before palm, shin before foot)
  for (const id of ['forearm_l', 'forearm_r', 'shin_l', 'shin_r', 'palm_l', 'palm_r', 'foot_l', 'foot_r']) {
    const seam = Object.entries(BUILTIN_SEAMS).find(([, v]) => v.child === id)?.[0];
    if (seam && seams.has(seam)) addSegment(id);
  }
  for (const c of overrides?.custom ?? []) {
    // custom parts may arrive minimal (id, kind, side, parent) — fill defaults
    const base = makePart(c.id, c.kind ?? 'accessory', c.side ?? null, c.parent ?? 'torso', false, c.label);
    out.set(c.id, { ...base, ...c, motion: c.motion ?? base.motion, order: c.order ?? base.order, builtin: false });
  }
  for (const id of referenced) {
    if (!id || id === 'figure' || id === 'erase' || out.has(id)) continue;
    if (SEGMENT_PARTS[id]) addSegment(id);
    else if (BUILTIN_PARTS.some((b) => b.id === id)) {
      const b = BUILTIN_PARTS.find((x) => x.id === id)!;
      out.set(id, { ...b, motion: { ...b.motion } as MotionSpec });
    } else if (id === 'neck') out.set(id, makePart('neck', 'neck', null, 'torso', true, 'Neck'));
    else out.set(id, makePart(id, 'accessory', null, 'torso', false, id));
  }
  // Name split limbs for what they are now: the piece above the elbow / knee.
  for (const side of ['l', 'r'] as const) {
    const S = side.toUpperCase();
    const arm = out.get(`arm_${side}`);
    if (arm && out.has(`forearm_${side}`) && arm.label === `Arm ${S}`) arm.label = `Upper arm ${S}`;
    const leg = out.get(`leg_${side}`);
    if (leg && out.has(`shin_${side}`) && leg.label === `Leg ${S}`) leg.label = `Thigh ${S}`;
    const fore = out.get(`forearm_${side}`);
    if (fore && !out.has(`palm_${side}`)) fore.label = `Forearm + hand ${S}`;
  }
  for (const [id, e] of Object.entries(overrides?.edits ?? {})) {
    const p = out.get(id);
    if (p) out.set(id, { ...p, ...e } as PartSpec);
  }
  // If a separate neck part exists, parent head to neck so torso -> neck -> head animates cleanly.
  const headPart = out.get('head');
  if (headPart && out.has('neck') && !overrides?.edits?.['head']?.parent) headPart.parent = 'neck';
  // parents must exist
  for (const p of out.values()) {
    if (p.parent && !out.has(p.parent)) p.parent = 'torso';
  }
  return [...out.values()];
}

/** Anchor used to orient a seam: the child lies on the far side from its parent's anchor. */
export function anchorPoint(partId: string, seamMidByChild: Map<string, Point>, figureCenter: Point): Point {
  return seamMidByChild.get(partId) ?? figureCenter;
}
