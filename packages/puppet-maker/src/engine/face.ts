import type {
  FaceFeature,
  FaceSetDefinition,
  FeatureFaceConfig,
  FeaturePlacement,
} from '../../../../shared/src/schemas.ts';

/**
 * Feature faces — pure, DOM-free, shared by Node and the browser (docs/puppets/face.md).
 *
 * A face is up to four features drawn on the faceless head: **eyes**, **brows**, **nose**, **mouth**.
 * Each feature uses a *set* from the face library (one sprite per expression) and a placement on
 * the head: position (x, y as fractions of the head sprite), size, width (wider / narrower),
 * spacing (eyes, brows) and tilt. The expression engine picks the expression; this module picks
 * each feature's sprite (falling back through aliases to `idle`) and lays the sprites out in
 * head-sprite pixels. Brows without a sprite for an expression *move* instead (`BROW_MOTION`).
 */

/** Features in draw order. */
export const FACE_FEATURES: FaceFeature[] = ['eyes', 'brows', 'nose', 'mouth'];

/** Features drawn twice (screen-left art + its mirror / own right sprite), `spacing` apart. */
export const PAIRED_FEATURES: FaceFeature[] = ['eyes', 'brows'];

/** Expressions every set should provide (`idle` is required; the rest fall back). */
export const FACE_EXPRESSIONS = ['idle', 'blink', 'happy', 'angry', 'sad', 'surprised', 'hurt', 'dizzy', 'talk'] as const;

/**
 * Other expression names used by puppets / the game, mapped onto the vocabulary above
 * (tried in order before falling back to `idle`).
 */
export const EXPRESSION_ALIASES: Record<string, string[]> = {
  worried: ['sad'],
  menace: ['angry'],
  grin: ['happy'],
  hurt_big: ['hurt'],
  ko: ['dizzy', 'hurt'],
  shock: ['surprised'],
  sleepy: ['blink'],
  laugh: ['happy'],
  talk: ['idle'],
};

/** Default placement of each feature on a head (fractions of the head sprite). */
export const DEFAULT_PLACEMENT: Record<FaceFeature, Omit<FeaturePlacement, 'set'>> = {
  eyes: { x: 0.53, y: 0.5, size: 1, width: 1, spacing: 0.3, rotation: 0 },
  brows: { x: 0.53, y: 0.4, size: 1, width: 1, spacing: 0.3, rotation: 0 },
  nose: { x: 0.54, y: 0.6, size: 1, width: 1, rotation: 0 },
  mouth: { x: 0.54, y: 0.7, size: 1, width: 1, rotation: 0 },
};

/** Slider ranges the editors offer (and validation enforces). */
export const PLACEMENT_LIMITS = {
  x: [0, 1],
  y: [0, 1],
  size: [0.3, 3],
  width: [0.4, 2.5],
  spacing: [0.05, 0.8],
  rotation: [-45, 45],
} as const;

/**
 * How brows move for an expression they have no sprite of their own for — the screen-left brow
 * (inner end on the right); the right brow mirrors it. `dy` in head widths (+ = down), `rot` in
 * degrees (+ = clockwise = inner end down, the angry frown).
 */
export const BROW_MOTION: Record<string, { dy: number; rot: number }> = {
  happy: { dy: -0.012, rot: -3 },
  angry: { dy: 0.018, rot: 15 },
  sad: { dy: -0.006, rot: -14 },
  surprised: { dy: -0.04, rot: -2 },
  hurt: { dy: 0.014, rot: 10 },
  dizzy: { dy: -0.01, rot: -8 },
  talk: { dy: -0.004, rot: 0 },
};

/** Chain of expression names tried for a feature (most specific first, `idle` last). */
export function expressionChain(expression: string | null | undefined): string[] {
  const out: string[] = [];
  const push = (e: string) => {
    if (!out.includes(e)) out.push(e);
  };
  const e = expression || 'idle';
  push(e);
  for (const a of EXPRESSION_ALIASES[e] ?? []) {
    push(a);
    for (const b of EXPRESSION_ALIASES[a] ?? []) push(b);
  }
  push('idle');
  return out;
}

/**
 * Which variant (expression key of `set.variants`) a feature shows for an expression, and whether
 * the set really has art for it (`exact`) or fell back (to `idle` / the first sprite). Blinking only
 * closes the eyes. A per-puppet remap (`remap`) wins over the set's own names.
 */
export function pickVariant(
  set: Pick<FaceSetDefinition, 'variants' | 'feature'>,
  expression: string | null | undefined,
  opts: { blinking?: boolean; remap?: FeatureFaceConfig['expressions'] } = {}
): { key: string; exact: boolean } | null {
  const chain = opts.blinking && set.feature === 'eyes' ? ['blink', ...expressionChain(expression)] : expressionChain(expression);
  for (const e of chain) {
    const mapped = opts.remap?.[e]?.[set.feature];
    if (mapped && set.variants[mapped]) return { key: mapped, exact: e !== 'idle' || (expression || 'idle') === 'idle' };
    if (set.variants[e]) return { key: e, exact: e !== 'idle' || (expression || 'idle') === 'idle' };
  }
  const first = Object.keys(set.variants)[0];
  return first ? { key: first, exact: false } : null;
}

/**
 * Sprite (file name) of a feature for an expression. Blinking only closes the eyes (the mouth
 * keeps its expression). A per-puppet remap (`config.expressions`) wins over the set's own names.
 */
export function featureVariant(
  set: Pick<FaceSetDefinition, 'variants' | 'feature'>,
  expression: string | null | undefined,
  opts: { blinking?: boolean; remap?: FeatureFaceConfig['expressions'] } = {}
): string | null {
  const k = pickVariant(set, expression, opts);
  return k ? set.variants[k.key]! : null;
}

/** Brow motion for an expression (null when none / the brows have their own sprite for it). */
export function browMotion(expression: string | null | undefined): { dy: number; rot: number } | null {
  for (const e of expressionChain(expression)) if (BROW_MOTION[e]) return BROW_MOTION[e]!;
  return null;
}

export interface FeatureQuad {
  feature: FaceFeature;
  /** `left` / `right` eye or brow as seen on screen; `center` for nose / mouth. */
  part: 'left' | 'right' | 'center';
  /** Sprite path relative to the sprite root. */
  sprite: string;
  /** Centre in head-sprite pixels (origin top-left, y down). */
  cx: number;
  cy: number;
  /** Drawn size in head-sprite pixels. */
  w: number;
  h: number;
  /** Draw mirrored horizontally. */
  flipX: boolean;
  /** Degrees (canvas convention, + = clockwise). */
  rotation: number;
}

export function withDefaults(feature: FaceFeature, p: Partial<FeaturePlacement> | undefined): FeaturePlacement {
  const d = DEFAULT_PLACEMENT[feature];
  return {
    set: p?.set ?? '',
    x: p?.x ?? d.x,
    y: p?.y ?? d.y,
    size: p?.size ?? d.size,
    width: p?.width ?? d.width,
    ...(PAIRED_FEATURES.includes(feature) ? { spacing: p?.spacing ?? d.spacing } : {}),
    rotation: p?.rotation ?? d.rotation ?? 0,
  };
}

/**
 * Lays out a feature face on a head sprite of `headW × headH` pixels for an expression.
 * Returns quads in draw order (eyes, nose, mouth). Features with unknown sets are skipped.
 */
export function layoutFeatureFace(
  config: FeatureFaceConfig | null | undefined,
  sets: FaceSetDefinition[],
  head: { w: number; h: number },
  expression: string | null | undefined,
  opts: { blinking?: boolean; hidden?: Iterable<FaceFeature> } = {}
): FeatureQuad[] {
  if (!config) return [];
  const hidden = new Set(opts.hidden ?? []);
  const quads: FeatureQuad[] = [];
  const hasBrows = !!(config.brows?.set && !hidden.has('brows') && sets.some((s) => s.id === config.brows!.set));
  for (const feature of FACE_FEATURES) {
    const raw = config[feature];
    if (!raw || !raw.set || hidden.has(feature)) continue;
    const set = sets.find((s) => s.id === raw.set);
    if (!set) continue;
    const p = withDefaults(feature, raw);
    const pick = pickVariant(set, expression, { blinking: opts.blinking, remap: config.expressions });
    if (!pick) continue;
    // eyes whose art carries brows for some expressions switch to brow-less art when brows are worn
    const file = (hasBrows && feature === 'eyes' && set.browless?.[pick.key]) || set.variants[pick.key]!;
    const sprite = `${set.spriteRoot}/${file}`;
    const baseW = set.size * p.size * head.w;
    const w = baseW * p.width;
    const h = baseW * set.aspect;
    let cx = p.x * head.w;
    let cy = p.y * head.h;
    let rot = p.rotation ?? 0;
    if (feature === 'brows' && set.motion !== false && !pick.exact) {
      const m = browMotion(expression);
      if (m) {
        cy += m.dy * head.w;
        rot += m.rot;
      }
    }
    if (PAIRED_FEATURES.includes(feature)) {
      const half = ((p.spacing ?? 0.3) * head.w) / 2;
      quads.push({ feature, part: 'left', sprite, cx: cx - half, cy, w, h, flipX: false, rotation: rot });
      const own = set.right?.variants[pick.key];
      if (own) {
        const rs = set.right!.scale ?? 1;
        quads.push({ feature, part: 'right', sprite: `${set.spriteRoot}/${own}`, cx: cx + half, cy, w: w * rs, h: baseW * rs * set.right!.aspect, flipX: false, rotation: -rot });
      } else {
        quads.push({ feature, part: 'right', sprite, cx: cx + half, cy, w, h, flipX: set.mirror !== false, rotation: set.mirror !== false ? -rot : rot });
      }
    } else {
      quads.push({ feature, part: 'center', sprite, cx, cy, w, h, flipX: false, rotation: rot });
    }
  }
  return quads;
}

/** Every sprite a feature face can show (for preloading). */
export function featureFaceSprites(config: FeatureFaceConfig | null | undefined, sets: FaceSetDefinition[]): string[] {
  const out = new Set<string>();
  for (const feature of FACE_FEATURES) {
    const set = sets.find((s) => s.id === config?.[feature]?.set);
    if (!set) continue;
    for (const v of [...Object.values(set.variants), ...Object.values(set.browless ?? {}), ...Object.values(set.right?.variants ?? {})]) out.add(`${set.spriteRoot}/${v}`);
  }
  return [...out];
}

export function validateFaceSet(s: FaceSetDefinition): string[] {
  const errs: string[] = [];
  if (!s.id || !/^[a-z][a-z0-9_]*$/.test(s.id)) errs.push(`face set id "${s.id}" must be lowercase letters, digits and _`);
  if (!FACE_FEATURES.includes(s.feature)) errs.push(`${s.id}: feature must be eyes, brows, nose or mouth`);
  if (s.right && !PAIRED_FEATURES.includes(s.feature)) errs.push(`${s.id}: only eyes and brows have a right-hand sprite`);
  if (s.right && !(s.right.aspect > 0)) errs.push(`${s.id}: right.aspect must be > 0`);
  if (s.browless && s.feature !== 'eyes') errs.push(`${s.id}: only eye sets have brow-less variants`);
  if (!s.variants || !s.variants['idle']) errs.push(`${s.id}: an "idle" variant is required`);
  if (!(s.size > 0 && s.size <= 1)) errs.push(`${s.id}: size must be a fraction of the head width (0..1]`);
  if (!(s.aspect > 0)) errs.push(`${s.id}: aspect (height / width) must be > 0`);
  return errs;
}

export function validateFeatureFace(f: FeatureFaceConfig, sets: FaceSetDefinition[]): string[] {
  const errs: string[] = [];
  for (const feature of FACE_FEATURES) {
    const p = f[feature];
    if (!p) continue;
    const set = sets.find((s) => s.id === p.set);
    if (!set) errs.push(`${feature}: unknown face set "${p.set}"`);
    else if (set.feature !== feature) errs.push(`${feature}: set "${p.set}" is a ${set.feature} set`);
    for (const [k, [lo, hi]] of Object.entries(PLACEMENT_LIMITS)) {
      const v = (p as unknown as Record<string, number | undefined>)[k];
      if (v !== undefined && !(v >= lo && v <= hi)) errs.push(`${feature}.${k} = ${v} is outside ${lo}..${hi}`);
    }
  }
  return errs;
}
