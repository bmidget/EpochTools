import type { FeatureFaceConfig, PuppetOutfit, PuppetStature } from '../../../shared/src/schemas.ts';
import type { PeelPipelineState } from './peel.ts';

/**
 * Puppet 2 — Hero & Gear Studio data model (pure, DOM-free).
 *
 * Built from scratch around the 4-part Hero standard:
 *  - Body in neutral #808080 short-sleeve/short-leg bodysuit (cut ONLY at 5 sockets:
 *    shoulder_l, shoulder_r, hip_l, hip_r, crotch; arms & legs stay un-cut with internal bend dots)
 *  - Separate Neck (front + back)
 *  - Separate bald blank Head (front + back)
 *  - Separate Hair (front + back; 100% solid filled-out back hair)
 * Plus modular Gear: Cloak (sleeveless), Jacket (sleeved), Shirt, Pants, Boots (4-piece 2×2),
 * Gloves (4-piece 2×2), and Hat.
 */

export type ViewName = 'front' | 'back';
export type ProjectMode = 'hero' | 'gear';
export type GearSlot = 'cloak' | 'jacket' | 'shirt' | 'pants' | 'boots' | 'gloves' | 'hat';

export type HeroIslandSlot =
  | 'body_front'
  | 'body_back'
  | 'neck_front'
  | 'neck_back'
  | 'head_front'
  | 'head_back'
  | 'hair_front'
  | 'hair_back'
  | 'ignore';

export type GearIslandSlot =
  | 'cloak_front'
  | 'cloak_back'
  | 'jacket_front'
  | 'jacket_back'
  | 'shirt_front'
  | 'shirt_back'
  | 'pants_front'
  | 'pants_back'
  | 'boots_lf'
  | 'boots_rf'
  | 'boots_lb'
  | 'boots_rb'
  | 'gloves_lf'
  | 'gloves_rf'
  | 'gloves_lb'
  | 'gloves_rb'
  | 'hat_front'
  | 'hat_back'
  | 'ignore';

export type IslandSlot = HeroIslandSlot | GearIslandSlot;

export interface Point2 {
  x: number;
  y: number;
}

export interface Rect2 {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CutLine {
  a: Point2;
  b: Point2;
}

export interface SocketCuts {
  shoulder_l: CutLine;
  shoulder_r: CutLine;
  hip_l: CutLine;
  hip_r: CutLine;
  crotch: CutLine;
  /** Optional curved multi-point pelvis/crotch trace from Left Outer Hip -> Crotch Apex -> Right Outer Hip. */
  pelvisTrace?: Point2[];
}

export interface BendDots {
  elbow_l: Point2;
  wrist_l: Point2;
  elbow_r: Point2;
  wrist_r: Point2;
  knee_l: Point2;
  ankle_l: Point2;
  knee_r: Point2;
  ankle_r: Point2;
}

export interface PartTransform {
  /** Position of the part's pivot in body-local coordinates (origin = top-left of body island). */
  x: number;
  y: number;
  scale: number;
  rot: number;
  /** Pivot inside the part sprite as fractions [0..1]; pivotY is measured UP from bottom (rig convention). */
  pivotX: number;
  pivotY: number;
  /** Optional draw band for hair/gear (`body` | `behind` | `face`). */
  band?: 'body' | 'behind' | 'face';
}

export interface HairZoneStroke {
  band: 'behind' | 'body';
  kind: 'brush' | 'lasso';
  points: Point2[];
  radius?: number;
}

export type LimbLayerDepth = 'front' | 'behind';

export interface LimbLayering {
  arm_l: LimbLayerDepth;
  arm_r: LimbLayerDepth;
  leg_l: LimbLayerDepth;
  leg_r: LimbLayerDepth;
}

export type BehindLayerOrder = 'hair_behind_cloak' | 'hair_over_cloak';

export interface ViewRigState {
  cuts: SocketCuts;
  bends: BendDots;
  /** Controls whether each limb renders in front of or behind the torso (editable per view). */
  limbLayer?: LimbLayering;
  parts: {
    neck: PartTransform;
    head: PartTransform;
    hair: PartTransform;
  };
  /** Optional per-garment-id transform nudges in Sub-mode B. */
  gearOffsets: Record<string, PartTransform>;
  /** Optional per-garment-id paint/lasso strokes splitting a garment (e.g. Cloak) into behind-body vs over-body per view. */
  gearStrokes?: Record<string, HairZoneStroke[]>;
  /** Strictly per-view stacking inside the `behind` band (`hair_behind_cloak` vs `hair_over_cloak`). */
  behindLayerOrder?: BehindLayerOrder;
  /** Optional fraction [0..0.25] trimmed smoothly from the top of the bald head crown so it tucks cleanly under hair (default 0.10). */
  headCrownTrim?: number;
  /** Optional paint/lasso strokes marking hair pixels to draw behind the body vs over the head. */
  hairStrokes?: HairZoneStroke[];
}

export interface BgMaskStroke {
  op: 'clear' | 'restore';
  kind: 'brush' | 'lasso';
  points: Point2[];
  radius?: number;
}

export interface BackgroundOpts {
  mode: 'auto' | 'solid' | 'checker' | 'alpha';
  tolerance: number;
  whiteFringe: number;
  strokes?: BgMaskStroke[];
}

export type CharacterStatus = 'draft' | 'production';

export interface Puppet2Project {
  id: string;
  name: string;
  status: CharacterStatus;
  mode: ProjectMode;
  gearSlot?: GearSlot;
  bodyType: string;
  height: PuppetStature;
  whiteFringe: number;
  bg: BackgroundOpts;
  assignments: Record<string, IslandSlot>;
  /** Optional per-island anchor dots (e.g. ankle dot per boot island, wrist dot per glove island) in island-local px. */
  islandAnchors?: Record<string, Point2>;
  /** Optional toggle for pants/sleeves to set `replaces: true` on base limbs (default false so un-cut limbs keep bare feet/hands). */
  replaceBaseLimb?: boolean;
  views: Record<ViewName, ViewRigState>;
  outfit: PuppetOutfit;
  features?: FeatureFaceConfig;
  peel?: PeelPipelineState;
}

export const HERO_SLOT_LABELS: Record<HeroIslandSlot, string> = {
  body_front: 'Front Body',
  body_back: 'Back Body',
  neck_front: 'Front Neck',
  neck_back: 'Back Neck',
  head_front: 'Front Head',
  head_back: 'Back Head',
  hair_front: 'Front Hair',
  hair_back: 'Back Hair',
  ignore: 'Ignore',
};

export const GEAR_SLOT_LABELS: Record<GearIslandSlot, string> = {
  cloak_front: 'Cloak Front (collar)',
  cloak_back: 'Cloak Back (cape)',
  jacket_front: 'Jacket Front',
  jacket_back: 'Jacket Back',
  shirt_front: 'Shirt Front',
  shirt_back: 'Shirt Back',
  pants_front: 'Pants Front',
  pants_back: 'Pants Back',
  boots_lf: 'Boot Left Front',
  boots_rf: 'Boot Right Front',
  boots_lb: 'Boot Left Back',
  boots_rb: 'Boot Right Back',
  gloves_lf: 'Glove Left Front',
  gloves_rf: 'Glove Right Front',
  gloves_lb: 'Glove Left Back',
  gloves_rb: 'Glove Right Back',
  hat_front: 'Hat Front',
  hat_back: 'Hat Back',
  ignore: 'Ignore',
};

/** Default 5-point curved pelvis/crotch trace (Left Outer Hip -> Left Groin -> Crotch Apex -> Right Groin -> Right Outer Hip). */
export function defaultPelvisTrace(w: number, h: number): Point2[] {
  const cx = w * 0.5;
  return [
    { x: Math.round(w * 0.24), y: Math.round(h * 0.43) },
    { x: Math.round(w * 0.36), y: Math.round(h * 0.49) },
    { x: Math.round(cx), y: Math.round(h * 0.54) },
    { x: Math.round(w * 0.64), y: Math.round(h * 0.49) },
    { x: Math.round(w * 0.76), y: Math.round(h * 0.43) },
  ];
}

/** Default 5 socket cut lines + curved pelvis trace in body-local coordinates (0..w, 0..h). */
export function defaultSocketCuts(w: number, h: number): SocketCuts {
  const cx = w * 0.5;
  return {
    shoulder_l: { a: { x: w * 0.34, y: h * 0.04 }, b: { x: w * 0.3, y: h * 0.24 } },
    shoulder_r: { a: { x: w * 0.66, y: h * 0.04 }, b: { x: w * 0.7, y: h * 0.24 } },
    hip_l: { a: { x: w * 0.26, y: h * 0.44 }, b: { x: cx, y: h * 0.52 } },
    hip_r: { a: { x: w * 0.74, y: h * 0.44 }, b: { x: cx, y: h * 0.52 } },
    crotch: { a: { x: cx, y: h * 0.5 }, b: { x: cx, y: h * 0.98 } },
    pelvisTrace: defaultPelvisTrace(w, h),
  };
}

/** Default 8 internal bend dots (elbows, wrists, knees, ankles) in body-local coordinates. */
export function defaultBendDots(w: number, h: number): BendDots {
  return {
    elbow_l: { x: w * 0.21, y: h * 0.27 },
    wrist_l: { x: w * 0.13, y: h * 0.44 },
    elbow_r: { x: w * 0.79, y: h * 0.27 },
    wrist_r: { x: w * 0.87, y: h * 0.44 },
    knee_l: { x: w * 0.39, y: h * 0.72 },
    ankle_l: { x: w * 0.38, y: h * 0.91 },
    knee_r: { x: w * 0.61, y: h * 0.72 },
    ankle_r: { x: w * 0.62, y: h * 0.91 },
  };
}

export function defaultLimbLayering(view: ViewName = 'front'): LimbLayering {
  // 3/4 right-facing Hero (facing down & slightly to her left):
  // character's right arm/leg (viewer-left: arm_l, leg_l) sit in front of torso in front view.
  return view === 'back'
    ? { arm_l: 'behind', arm_r: 'front', leg_l: 'behind', leg_r: 'front' }
    : { arm_l: 'front', arm_r: 'behind', leg_l: 'front', leg_r: 'behind' };
}

export function defaultViewState(w = 300, h = 500, view: ViewName = 'front'): ViewRigState {
  const cx = Math.round(w * 0.5);
  return {
    cuts: defaultSocketCuts(w, h),
    bends: defaultBendDots(w, h),
    limbLayer: defaultLimbLayering(view),
    parts: {
      neck: { x: cx, y: Math.round(h * 0.04), scale: 1, rot: 0, pivotX: 0.5, pivotY: 0.12 },
      head: { x: cx, y: Math.round(-h * 0.04), scale: 1, rot: 0, pivotX: 0.5, pivotY: 0.1 },
      hair: { x: cx, y: Math.round(-h * 0.14), scale: 1, rot: 0, pivotX: 0.5, pivotY: 0.5, band: 'face' },
    },
    gearOffsets: {},
    gearStrokes: {},
    behindLayerOrder: 'hair_behind_cloak',
    headCrownTrim: 0.1,
  };
}

export function createDefaultProject(id = 'hero_new', name = 'New Hero', mode: ProjectMode = 'hero'): Puppet2Project {
  return {
    id,
    name,
    status: 'draft',
    mode,
    gearSlot: mode === 'gear' ? 'cloak' : undefined,
    bodyType: 'standard',
    height: { feet: 5, inches: 8 },
    whiteFringe: 2,
    bg: { mode: 'auto', tolerance: 28, whiteFringe: 2 },
    assignments: {},
    views: {
      front: defaultViewState(300, 500, 'front'),
      back: defaultViewState(300, 500, 'back'),
    },
    outfit: {},
  };
}

/**
 * Deterministic 2×2 grid auto-assigner for 4-piece Boots or Gloves sheets:
 *   Top-Left = Left Front, Top-Right = Right Front,
 *   Bottom-Left = Left Back, Bottom-Right = Right Back.
 */
export function autoAssign2x2(
  islands: Array<{ id: number; bounds: Rect2 }>,
  kind: 'boots' | 'gloves'
): Record<string, GearIslandSlot> {
  if (islands.length < 4) return {};
  // Take the 4 largest islands
  const four = [...islands].sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height).slice(0, 4);
  const cy = (i: { bounds: Rect2 }) => i.bounds.y + i.bounds.height / 2;
  const cx = (i: { bounds: Rect2 }) => i.bounds.x + i.bounds.width / 2;
  const byY = [...four].sort((a, b) => cy(a) - cy(b));
  const top = byY.slice(0, 2).sort((a, b) => cx(a) - cx(b));
  const bottom = byY.slice(2, 4).sort((a, b) => cx(a) - cx(b));
  return {
    [String(top[0]!.id)]: `${kind}_lf`,
    [String(top[1]!.id)]: `${kind}_rf`,
    [String(bottom[0]!.id)]: `${kind}_lb`,
    [String(bottom[1]!.id)]: `${kind}_rb`,
  };
}

// ---------------------------------------------------------------------------
// Step 1 — Consistent Front/Back A-Pose Hero & Gear Prompt Builders
// ---------------------------------------------------------------------------

export const PUPPET2_STYLE_RULE =
  'Use the attached image as inspiration for style but follow the description and rules.';

export function puppet2HeroPrompt(opts: {
  description: string;
  heightFeet?: number;
  heightInches?: number;
  bodyType?: string;
  notes?: string;
}): string {
  const desc = (opts.description || '').trim() || 'A stylized fantasy hero character';
  const ft = Number.isFinite(opts.heightFeet) ? opts.heightFeet! : 5;
  const inch = Number.isFinite(opts.heightInches) ? opts.heightInches! : 8;
  const bodyType = (opts.bodyType || 'standard').trim();
  return [
    `Create a LAYERED HERO BASE SPRITE SHEET for: ${desc}.`,
    '',
    'GAME HEIGHT & FRONT/BACK POSE STANDARDS (1-to-1 Front | Back mapping):',
    `- Target standing height in-game: ${ft}' ${inch}" (1 world unit = 1 metre; exported rig height 550 px, draw figure >= 600 px tall).`,
    `- Body build: ${bodyType}. Keep consistent head-to-body proportions and limb thickness so wardrobe gear stretches cleanly across characters.`,
    '- Three-quarter (3/4) A-pose partially turned to face the viewer\'s right (NOT dead-straight-on) — Front view (left) + matching Back view (right): arms straight out at 20-30 degrees from the torso (clear armpit gap), elbows and knees straight/unbent, clear leg gap from crotch down, feet on a shared horizontal ground line.',
    '- Front view (left) and Back view (right) MUST both use this same 3/4 right-facing angle at identical scale, matching A-pose limb angles, and the exact same ground line.',
    '',
    'REQUIRED 4-PART HERO SEPARATION (ONLY these 4 completely separated groups on pure #FFFFFF — NEVER draw a head on the body):',
    '1. BODY ONLY — NO HEAD, NO NECK (Left half: FRONT and BACK):',
    '   - Headless, neckless body from the shoulders/collarbone down to bare feet.',
    '   - Top of torso ends in a flat shoulder/collarbone line with EMPTY #FFFFFF space directly above — ZERO neck and ZERO head attached.',
    '   - Fitted NEUTRAL MID-TONE MATTE BODYSUIT (#808080) with VERY SHORT SLEEVES (cap sleeves only, bare forearms/hands) and VERY SHORT LEG COVERS (upper-thigh shorts only, bare lower thighs/shins/feet).',
    '2. SEPARATE HEADS ONLY — NO NECK (Top-Right: FRONT and BACK):',
    '   - Two floating, completely BALD heads ending cleanly at the chin/jawline with EMPTY #FFFFFF space below — ZERO neck or neck stump.',
    '   - COMPACT HAIR-READY CROWN: Keep the upper cranium slightly compact and gently flattened on top (shorter dome above the brow line) so swappable hairstyles cover the skull cleanly without the bald top poking out.',
    '   - 100% UNIFORM BLANK SKIN FACE (solid flat skin color only — ZERO eyes, brows, nose, mouth, or blush).',
    '3. SEPARATE NECKS ONLY (Middle-Right: FRONT and BACK):',
    '   - Two standalone short skin-colored neck cylinders ONLY, drawn at the EXACT SAME 1:1 scale as the body (neck width ~28-34% of shoulder width, height ~1.2x width), floating separately with slight top/bottom overlap margin.',
    '4. SEPARATE HAIR ONLY (Bottom-Right: FRONT and BACK):',
    '   - Detached hair completely separate from head, neck, and body (ZERO ears, head, or neck attached).',
    '   - FRONT HAIR: empty pure #FFFFFF hole where the face goes (ZERO skin inside).',
    '   - BACK HAIR: 100% SOLID, COMPLETELY FILLED-OUT hair silhouette from crown to bottom tips — NEVER carve a notch or semicircle cutout for the head/neck.',
    '',
    'Pure flat solid WHITE (#FFFFFF) background ONLY — ZERO text, ZERO labels, ZERO captions, ZERO arrows, ZERO numbers, ZERO watermarks, ZERO checkerboard, ZERO shadows, and ZERO borders anywhere on the image. Leave >= 40 px margin around canvas and >= 20 px between every piece (no bounding boxes touching).',
    opts.notes ? `Additional notes: ${opts.notes}` : '',
    PUPPET2_STYLE_RULE,
  ].filter(Boolean).join('\n');
}

const PUPPET2_GEAR_RULES: Record<GearSlot, string[]> = {
  cloak: [
    'SLOT: CLOAK (strictly sleeveless outer drape — NEVER draw sleeves):',
    '- Draw 2 separate non-touching views: FRONT (collar/shoulders/clasp) and BACK (hanging cape panel).',
    '- Leave neck opening hollow (#FFFFFF) with ZERO head, neck, or skin inside.',
  ],
  jacket: [
    'SLOT: JACKET (sleeved outer layer — distinct from a sleeveless cloak):',
    '- Draw 2 separate non-touching views: FRONT (torso/lapels + left/right sleeves) and BACK (torso + left/right sleeves).',
    '- Match the neutral A-pose (20-30 degree arm angle, unbent elbows) so sleeves align over the Hero base arms.',
    '- Leave neck, waist, and sleeve cuff openings hollow (#FFFFFF) with ZERO skin or hands inside.',
  ],
  shirt: [
    'SLOT: SHIRT (upper-body garment):',
    '- Draw 2 separate non-touching views: FRONT and BACK matching the neutral A-pose (20-30 degree arm angle, unbent elbows).',
    '- Leave neck, waist, and cuff openings hollow (#FFFFFF) with ZERO skin, neck, or hands inside.',
  ],
  pants: [
    'SLOT: PANTS (lower-body garment):',
    '- Draw 2 separate non-touching views: FRONT and BACK matching the neutral A-pose standing leg stance (clear leg gap from crotch down, unbent knees, shared ground line).',
    '- Leave waist and ankle openings hollow (#FFFFFF) with ZERO skin or feet inside.',
  ],
  boots: [
    'SLOT: BOOTS (explicit 4-piece 2x2 grid on pure #FFFFFF):',
    '- Top-Left = Left Boot (Front), Top-Right = Right Boot (Front), Bottom-Left = Left Boot (Back), Bottom-Right = Right Boot (Back).',
    '- Leave boot top openings hollow (#FFFFFF) with ZERO bare legs or skin inside.',
  ],
  gloves: [
    'SLOT: GLOVES (explicit 4-piece 2x2 grid on pure #FFFFFF):',
    '- Top-Left = Left Glove (Front), Top-Right = Right Glove (Front), Bottom-Left = Left Glove (Back), Bottom-Right = Right Glove (Back).',
    '- Leave cuff openings hollow (#FFFFFF) with ZERO bare skin arms inside.',
  ],
  hat: [
    'SLOT: HAT / HELM:',
    '- Draw 2 separate non-touching views: FRONT and BACK.',
    '- Leave head opening hollow (#FFFFFF) with ZERO mannequin head, face, hair, or skin inside.',
  ],
};

export function puppet2GearPrompt(opts: {
  description: string;
  slot: GearSlot;
  bodyType?: string;
  notes?: string;
}): string {
  const desc = (opts.description || '').trim() || `A ${opts.slot}`;
  const bodyType = (opts.bodyType || 'standard').trim();
  return [
    `Create a SEPARATED GEAR SPRITE SHEET for: ${desc}.`,
    '',
    'HERO FIT & FRONT/BACK A-POSE ALIGNMENT:',
    `- Target body build: ${bodyType} (scaled to a 550 px rig / >= 600 px source Hero base body).`,
    '- Match the Hero three-quarter (3/4) A-pose partially turned to face the viewer\'s right (NOT dead-straight-on) — Front view + matching Back view (arms 20-30 degrees from torso, clear leg gap, unbent joints, shared ground line) at the exact same 3/4 right-facing angle.',
    '- NO SKIN / HOLLOW OPENINGS: Do NOT draw any skin, mannequin heads, necks, hands, or feet inside any garment.',
    '',
    ...PUPPET2_GEAR_RULES[opts.slot],
    '',
    'Pure flat solid WHITE (#FFFFFF) background ONLY — ZERO text, ZERO labels, ZERO captions, ZERO arrows, ZERO numbers, ZERO watermarks, ZERO checkerboard, ZERO shadows, and ZERO borders anywhere on the image. Leave >= 40 px margin around canvas and >= 20 px between every piece.',
    opts.notes ? `Additional notes: ${opts.notes}` : '',
    PUPPET2_STYLE_RULE,
  ].filter(Boolean).join('\n');
}
