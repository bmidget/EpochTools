import type {
  FaceFeature,
  FaceSetDefinition,
  FeatureFaceConfig,
  FeaturePlacement,
} from '../../../../shared/src/schemas.ts';

/**
 * Feature faces — pure, DOM-free, shared by Node and the browser (docs/puppets/face.md).
 *
 * A face is three features drawn on the faceless head: **eyes**, **nose**, **mouth**. Each feature
 * uses a *set* from the face library (one sprite per expression) and a placement on the head:
 * position (x, y as fractions of the head sprite), size, width (wider / narrower), eye spacing
 * and tilt. The expression engine picks the expression; this module picks each feature's sprite
 * (falling back through aliases to `idle`) and lays the sprites out in head-sprite pixels.
 */

export const FACE_FEATURES: FaceFeature[] = ['eyes', 'nose', 'mouth'];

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
 * Sprite (file name) of a feature for an expression. Blinking only closes the eyes (the mouth
 * keeps its expression). A per-puppet remap (`config.expressions`) wins over the set's own names.
 */
export function featureVariant(
  set: Pick<FaceSetDefinition, 'variants' | 'feature'>,
  expression: string | null | undefined,
  opts: { blinking?: boolean; remap?: FeatureFaceConfig['expressions'] } = {}
): string | null {
  const chain = opts.blinking && set.feature === 'eyes' ? ['blink', ...expressionChain(expression)] : expressionChain(expression);
  for (const e of chain) {
    const mapped = opts.remap?.[e]?.[set.feature];
    if (mapped && set.variants[mapped]) return set.variants[mapped]!;
    if (set.variants[e]) return set.variants[e]!;
  }
  const first = Object.values(set.variants)[0];
  return first ?? null;
}

export interface FeatureQuad {
  feature: FaceFeature;
  /** `left` / `right` eye as seen on screen; `center` for nose / mouth. */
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
    ...(feature === 'eyes' ? { spacing: p?.spacing ?? d.spacing } : {}),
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
  for (const feature of FACE_FEATURES) {
    const raw = config[feature];
    if (!raw || !raw.set || hidden.has(feature)) continue;
    const set = sets.find((s) => s.id === raw.set);
    if (!set) continue;
    const p = withDefaults(feature, raw);
    const variant = featureVariant(set, expression, { blinking: opts.blinking, remap: config.expressions });
    if (!variant) continue;
    const sprite = `${set.spriteRoot}/${variant}`;
    const baseW = set.size * p.size * head.w;
    const w = baseW * p.width;
    const h = baseW * set.aspect;
    const cx = p.x * head.w;
    const cy = p.y * head.h;
    const rot = p.rotation ?? 0;
    if (feature === 'eyes') {
      const half = ((p.spacing ?? 0.3) * head.w) / 2;
      quads.push({ feature, part: 'left', sprite, cx: cx - half, cy, w, h, flipX: false, rotation: rot });
      quads.push({ feature, part: 'right', sprite, cx: cx + half, cy, w, h, flipX: set.mirror !== false, rotation: set.mirror !== false ? -rot : rot });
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
    for (const v of Object.values(set.variants)) out.add(`${set.spriteRoot}/${v}`);
  }
  return [...out];
}

export function validateFaceSet(s: FaceSetDefinition): string[] {
  const errs: string[] = [];
  if (!s.id || !/^[a-z][a-z0-9_]*$/.test(s.id)) errs.push(`face set id "${s.id}" must be lowercase letters, digits and _`);
  if (!FACE_FEATURES.includes(s.feature)) errs.push(`${s.id}: feature must be eyes, nose or mouth`);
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
