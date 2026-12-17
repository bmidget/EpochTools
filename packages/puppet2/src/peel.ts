import type { GearSlot } from './model.ts';

/**
 * Puppet 2 — Layered Peel Studio pipeline model & prompt builders (pure, DOM-free).
 *
 * Outer-to-inner peel order:
 *   hat -> hair (early! clears shoulders/collars) -> cloak -> jacket -> gloves -> boots -> shirt -> pants -> hero_parts
 */

export type PeelPassId =
  | 'hat'
  | 'hair'
  | 'cloak'
  | 'jacket'
  | 'gloves'
  | 'boots'
  | 'shirt'
  | 'pants'
  | 'hero_parts';

export type PeelPassStatus =
  | 'pending'
  | 'running'
  | 'done'
  | 'error'
  | 'paused_drift'
  | 'skipped';

export type BuildPreset = 'petite' | 'slim' | 'standard' | 'athletic' | 'curvy' | 'stout';
export type WardrobeBodyType = 'standard' | 'slim' | 'curvy' | 'stout';

export interface ChromaChoice {
  hex: string;
  name: string;
  rgb: [number, number, number];
}

export interface PeelPassState {
  id: PeelPassId;
  label: string;
  /** Which gear slot this pass isolates (`null` for `hero_parts`). */
  gearSlot: GearSlot | 'hair' | null;
  enabled: boolean;
  status: PeelPassStatus;
  description: string;
  gearId: string;
  gearName: string;
  chromaHex: string;
  customPeelPrompt?: string;
  customIsolatePrompt?: string;
  hasStrippedImage?: boolean;
  hasGearImage?: boolean;
  driftPct?: number;
  aligned?: boolean;
  savedToLibrary?: boolean;
  error?: string;
}

export interface PeelDraftGarment {
  gearId: string;
  gearName: string;
  slot: GearSlot | 'hair';
  passId: PeelPassId;
  bodyType: WardrobeBodyType;
  sourceHeightInches: number;
  savedToLibrary: boolean;
  spriteCount: number;
  updatedAt: string;
}

export interface PeelPipelineState {
  description: string;
  build: BuildPreset;
  bodyType: WardrobeBodyType;
  heightFeet: number;
  heightInches: number;
  hasMaster: boolean;
  detected: boolean;
  passes: PeelPassState[];
  draftGarments: Record<string, PeelDraftGarment>;
}

export const PEEL_ORDER: PeelPassId[] = [
  'hat',
  'hair',
  'cloak',
  'jacket',
  'gloves',
  'boots',
  'shirt',
  'pants',
  'hero_parts',
];

export const PEEL_PASS_META: Record<PeelPassId, { label: string; gearSlot: GearSlot | 'hair' | null }> = {
  hat: { label: 'Hat / Headgear', gearSlot: 'hat' },
  hair: { label: 'Hair (Early Peel)', gearSlot: 'hair' },
  cloak: { label: 'Cloak / Cape', gearSlot: 'cloak' },
  jacket: { label: 'Jacket / Coat', gearSlot: 'jacket' },
  gloves: { label: 'Gloves / Bracers', gearSlot: 'gloves' },
  boots: { label: 'Boots / Shoes', gearSlot: 'boots' },
  shirt: { label: 'Shirt → Bodysuit Top', gearSlot: 'shirt' },
  pants: { label: 'Pants → Bodysuit Shorts', gearSlot: 'pants' },
  hero_parts: { label: 'Hero 4-Part Split', gearSlot: null },
};

/** Maps UI Build presets into the canonical wardrobe `bodyType` tag. */
export function mapBuildToBodyType(build: string | undefined): WardrobeBodyType {
  const b = (build || 'standard').toLowerCase().trim();
  if (b === 'petite' || b === 'slim' || b === 'slender' || b === 'lean') return 'slim';
  if (b === 'curvy' || b === 'hourglass' || b === 'pear') return 'curvy';
  if (b === 'stout' || b === 'stocky' || b === 'heavy' || b === 'broad' || b === 'burly') return 'stout';
  return 'standard';
}

export function totalHeightInches(feet: number, inches: number): number {
  const f = Number.isFinite(feet) ? feet : 5;
  const i = Number.isFinite(inches) ? inches : 8;
  return Math.max(24, Math.min(120, Math.round(f * 12 + i)));
}

/** Proportion guidance injected into Pass 0 prompts based on height & build. */
export function heightProportionHint(feet: number, inches: number, build: BuildPreset): string {
  const total = totalHeightInches(feet, inches);
  const heads =
    total <= 48 ? '4.0-4.5 heads tall (compact/dwarf proportions)'
    : total <= 60 ? '5.0-5.5 heads tall (petite/stylized proportions)'
    : total <= 69 ? '5.8-6.3 heads tall (medium stylized hero proportions)'
    : total <= 75 ? '6.5-7.0 heads tall (tall heroic proportions)'
    : '7.0-7.5 heads tall (very tall/imposing proportions)';
  const buildDesc: Record<BuildPreset, string> = {
    petite: 'petite, delicate frame with narrower shoulders',
    slim: 'slim, lean frame with light musculature',
    standard: 'balanced, natural hero frame',
    athletic: 'athletic, toned frame with defined shoulders',
    curvy: 'curvy, fuller-figured frame with defined waist and hips',
    stout: 'stout, broad-shouldered, sturdy build',
  };
  return `Standing height ${feet}'${inches}" (${total}" total): ${heads}; ${buildDesc[build] ?? buildDesc.standard}.`;
}

/**
 * Picks a contrasting solid chroma background color for isolating a garment
 * so the garment's own colors never collide with the chroma key.
 */
export function pickContrastingChroma(description: string, dominantColors: string[] = []): ChromaChoice {
  const text = `${description} ${dominantColors.join(' ')}`.toLowerCase();
  const hasMagentaPinkRed = /\b(pink|magenta|fuchsia|rose|purple|violet|lavender|plum|crimson|burgundy|maroon|coral|salmon|red)\b/.test(text);
  const hasGreen = /\b(green|emerald|forest|olive|lime|mint|sage|jade|moss|chartreuse|teal)\b/.test(text);
  const hasCyanBlue = /\b(cyan|aqua|turquoise|sky|cerulean|blue|navy|cobalt|azure)\b/.test(text);

  if (!hasMagentaPinkRed) {
    return { hex: '#FF00FF', name: 'pure bright magenta (#FF00FF)', rgb: [255, 0, 255] };
  }
  if (!hasGreen) {
    return { hex: '#00FF00', name: 'pure bright chroma green (#00FF00)', rgb: [0, 255, 0] };
  }
  if (!hasCyanBlue) {
    return { hex: '#00FFFF', name: 'pure bright cyan (#00FFFF)', rgb: [0, 255, 255] };
  }
  return { hex: '#FFFFFF', name: 'pure flat white (#FFFFFF)', rgb: [255, 255, 255] };
}

export function slugifyGearId(charId: string, name: string, fallbackSlot: string): string {
  const base = (name || fallbackSlot)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || fallbackSlot;
  const prefix = (charId || 'pg').replace(/^pg_/, '');
  const full = `pg_${prefix}_${base}`;
  return full.slice(0, 48).replace(/_+$/, '');
}

export function createDefaultPeelPipeline(
  charId: string,
  opts?: {
    description?: string;
    build?: BuildPreset;
    heightFeet?: number;
    heightInches?: number;
  }
): PeelPipelineState {
  const build: BuildPreset = opts?.build ?? 'standard';
  const heightFeet = opts?.heightFeet ?? 5;
  const heightInches = opts?.heightInches ?? 8;
  const passes: PeelPassState[] = PEEL_ORDER.map((id) => {
    const meta = PEEL_PASS_META[id];
    const defaultEnabled = id !== 'hat';
    return {
      id,
      label: meta.label,
      gearSlot: meta.gearSlot,
      enabled: defaultEnabled,
      status: 'pending',
      description: '',
      gearId: meta.gearSlot ? slugifyGearId(charId, meta.gearSlot, meta.gearSlot) : '',
      gearName: meta.gearSlot ? `${meta.label.split(' ')[0]}` : 'Hero Parts',
      chromaHex: '#FF00FF',
    };
  });
  return {
    description: opts?.description ?? '',
    build,
    bodyType: mapBuildToBodyType(build),
    heightFeet,
    heightInches,
    hasMaster: false,
    detected: false,
    passes,
    draftGarments: {},
  };
}

export interface DetectedLayerInfo {
  present: boolean;
  description?: string;
  suggestedName?: string;
  dominantColors?: string[];
}

export interface DetectedLayersPayload {
  layers?: Partial<Record<Exclude<PeelPassId, 'hero_parts'>, DetectedLayerInfo>>;
}

/** Applies Vision auto-detection results to a PeelPipelineState, setting descriptions, gear IDs, and contrasting chroma colors. */
export function applyDetectedLayers(
  pipeline: PeelPipelineState,
  charId: string,
  payload: DetectedLayersPayload
): PeelPipelineState {
  const layers = payload.layers ?? {};
  const passes = pipeline.passes.map((p) => {
    if (p.id === 'hero_parts') {
      return { ...p, enabled: true };
    }
    const info = layers[p.id];
    if (!info) return p;
    const desc = (info.description || '').trim();
    const niceName = (info.suggestedName || desc || p.label.split(' ')[0] || p.id).trim();
    const chroma = pickContrastingChroma(desc, info.dominantColors ?? []);
    return {
      ...p,
      enabled: Boolean(info.present),
      description: desc,
      gearName: niceName,
      gearId: p.gearSlot ? slugifyGearId(charId, niceName, p.gearSlot) : '',
      chromaHex: chroma.hex,
      status: (info.present ? (p.status === 'skipped' ? 'pending' : p.status) : 'skipped') as PeelPassStatus,
    };
  });
  return { ...pipeline, detected: true, passes };
}

/** Marks a pass and all enabled downstream passes as `pending` so they can be re-run cleanly. */
export function resetDownstreamPasses(pipeline: PeelPipelineState, fromPassId: PeelPassId): PeelPipelineState {
  const idx = pipeline.passes.findIndex((p) => p.id === fromPassId);
  if (idx < 0) return pipeline;
  const passes = pipeline.passes.map((p, i) => {
    if (i < idx) return p;
    if (!p.enabled) return { ...p, status: 'skipped' as PeelPassStatus };
    return {
      ...p,
      status: 'pending' as PeelPassStatus,
      error: undefined,
      driftPct: undefined,
      aligned: undefined,
    };
  });
  return { ...pipeline, passes };
}

// ---------------------------------------------------------------------------
// Prompt Builders
// ---------------------------------------------------------------------------

export function buildMasterTurnaroundPrompt(opts: {
  description: string;
  heightFeet: number;
  heightInches: number;
  build: BuildPreset;
  notes?: string;
}): string {
  const desc = (opts.description || '').trim() || 'A stylized 2D fantasy RPG character';
  const propHint = heightProportionHint(opts.heightFeet, opts.heightInches, opts.build);
  return [
    `Create a clean 2-VIEW CHARACTER TURNAROUND (Front view on left, Back view on right) for: ${desc}.`,
    '',
    'PROPORTIONS & POSE:',
    `- ${propHint}`,
    '- Three-quarter (3/4) A-pose partially turned to face the viewer\'s right on BOTH views (left = front 3/4 view, right = matching back 3/4 view).',
    '- Arms straight out at 25-30 degrees from the torso with clear armpit gap; elbows and knees straight/unbent; clear leg gap from crotch down; feet standing on the exact same horizontal ground line.',
    '- Front view and Back view MUST match in height, head size, shoulder width, limb angles, and ground line (1-to-1 scale).',
    '- Crisp dark hand-inked outlines and clean cel-shaded storybook RPG art style.',
    '',
    'BACKGROUND & FRAMING:',
    '- Pure flat solid WHITE (#FFFFFF) background ONLY — ZERO checkerboard, ZERO floor shadows, ZERO text, ZERO labels, ZERO borders.',
    '- Leave generous empty white margin around both figures and between the front and back views.',
    opts.notes ? `Additional notes: ${opts.notes}` : '',
  ].filter(Boolean).join('\n');
}

export function buildDetectLayersPrompt(): string {
  return [
    'Inspect this 2-view character turnaround (front + back) and identify which removable/modular clothing & hair layers are visibly worn.',
    'Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):',
    '{',
    '  "layers": {',
    '    "hat":    { "present": false, "description": "", "suggestedName": "", "dominantColors": [] },',
    '    "hair":   { "present": true,  "description": "long blonde hair", "suggestedName": "Long Blonde Hair", "dominantColors": ["blonde", "yellow"] },',
    '    "cloak":  { "present": true,  "description": "pink hooded cloak", "suggestedName": "Pink Hooded Cloak", "dominantColors": ["pink"] },',
    '    "jacket": { "present": true,  "description": "dark open coat", "suggestedName": "Dark Open Coat", "dominantColors": ["charcoal", "black"] },',
    '    "gloves": { "present": true,  "description": "leather forearm bracers", "suggestedName": "Leather Bracers", "dominantColors": ["brown", "grey"] },',
    '    "boots":  { "present": true,  "description": "brown cuffed lace-up boots", "suggestedName": "Brown Cuffed Boots", "dominantColors": ["brown"] },',
    '    "shirt":  { "present": true,  "description": "blue crop top", "suggestedName": "Blue Crop Top", "dominantColors": ["blue"] },',
    '    "pants":  { "present": true,  "description": "brown fitted pants", "suggestedName": "Brown Fitted Pants", "dominantColors": ["brown"] }',
    '  }',
    '}',
    'Rules:',
    '- Set "present": true ONLY for layers actually visible on the character.',
    '- Distinguish sleeveless cloaks/capes ("cloak") from sleeved jackets/coats ("jacket").',
    '- Include forearm bracers/gauntlets/wristguards under "gloves".',
    '- List 1-3 simple color words in "dominantColors" for each present layer.',
  ].join('\n');
}

const ANCHOR_LOCK_RULES = [
  'STRICT PIXEL & PROPORTION ANCHOR LOCK:',
  '- Edit ONLY Image 1 in place. Do NOT restore, re-add, or hallucinate back any previously removed hair, hat, cloak, jacket, gloves, or boots.',
  '- Keep the EXACT same canvas framing, figure height, head position, foot baseline, limb angles, camera angle, and line-art style as Image 1.',
  '- Do NOT zoom, crop, shift, rotate, or resize either the Front view (left) or Back view (right).',
  '- Pure flat solid WHITE (#FFFFFF) background ONLY — ZERO checkerboard, ZERO shadows, ZERO text, ZERO labels.',
];

/** Builds the Peel (character-body) prompt for a pass. */
export function buildPeelBodyPrompt(
  pass: PeelPassState,
  opts?: { bodyType?: WardrobeBodyType; description?: string }
): string {
  if (pass.customPeelPrompt?.trim()) return pass.customPeelPrompt.trim();
  const item = pass.description || pass.gearName || pass.label;

  if (pass.id === 'hat') {
    return [
      `Edit Image 1 (Front & Back turnaround): REMOVE ONLY the ${item} (hat/headgear).`,
      '- Cleanly reveal the full top of the hair/head underneath in both Front and Back views.',
      '- Keep ALL other clothing, hair below the hat, face, pose, and proportions completely unchanged.',
      ...ANCHOR_LOCK_RULES,
    ].join('\n');
  }

  if (pass.id === 'hair') {
    return [
      `Edit Image 1 (Front & Back turnaround): REMOVE ONLY the hair (${item}) from BOTH the Front and Back views.`,
      '- Reveal a completely BALD, smooth, natural head shape matching the character\'s skin tone (keep ears intact).',
      '- Cleanly reconstruct the unobstructed cloak collar, jacket shoulders, and upper back that were previously hidden behind the hair.',
      '- Keep ALL clothing, cloak, jacket, bracers, pants, boots, and pose 100% unchanged.',
      ...ANCHOR_LOCK_RULES,
    ].join('\n');
  }

  if (pass.id === 'cloak') {
    return [
      `Edit Image 1 (Front & Back turnaround): REMOVE ONLY the ${item} (cloak/cape) from BOTH the Front and Back views.`,
      '- Cleanly reveal the jacket/shirt shoulders, arms, torso, and back underneath where the cloak previously hung.',
      '- Keep the bald head, face, jacket, shirt, bracers/gloves, pants, boots, and pose 100% unchanged.',
      ...ANCHOR_LOCK_RULES,
    ].join('\n');
  }

  if (pass.id === 'jacket') {
    return [
      `Edit Image 1 (Front & Back turnaround): REMOVE ONLY the ${item} (jacket/coat) from BOTH the Front and Back views.`,
      '- Cleanly reveal the shirt/top, bare upper arms/elbows (or sleeves if the shirt has them), and waist underneath.',
      '- Keep the bald head, gloves/bracers, shirt, pants, boots, and pose 100% unchanged.',
      ...ANCHOR_LOCK_RULES,
    ].join('\n');
  }

  if (pass.id === 'gloves') {
    return [
      `Edit Image 1 (Front & Back turnaround): REMOVE ONLY the ${item} (gloves/bracers) from BOTH arms in BOTH Front and Back views.`,
      '- Cleanly reveal natural bare forearms, wrists, and hands matching the character\'s skin tone.',
      '- Keep the bald head, shirt, pants, boots, and pose 100% unchanged.',
      ...ANCHOR_LOCK_RULES,
    ].join('\n');
  }

  if (pass.id === 'boots') {
    return [
      `Edit Image 1 (Front & Back turnaround): REMOVE ONLY the ${item} (boots/shoes) from BOTH legs in BOTH Front and Back views.`,
      '- Cleanly reveal natural bare ankles and bare feet standing flat on the EXACT same horizontal ground line.',
      '- Keep the bald head, shirt, pants, and pose 100% unchanged.',
      ...ANCHOR_LOCK_RULES,
    ].join('\n');
  }

  if (pass.id === 'shirt') {
    // Refinement #3: Moderation-safe direct costume replacement
    return [
      `Edit Image 1 (Front & Back turnaround): DIRECTLY REPLACE the ${item} (upper-body top/shirt) with a fitted matte mid-gray (#808080) short-sleeve athletic bodysuit top (cap sleeves ending high on the upper arm, bare forearms and hands).`,
      '- This is a direct athletic costume swap (the character remains fully clothed in the matte #808080 athletic bodysuit top).',
      '- Keep the bald head, lower-body pants, bare feet, and pose 100% unchanged.',
      ...ANCHOR_LOCK_RULES,
    ].join('\n');
  }

  if (pass.id === 'pants') {
    // Refinement #3: Moderation-safe direct costume replacement
    return [
      `Edit Image 1 (Front & Back turnaround): DIRECTLY REPLACE the ${item} (lower-body pants/skirt) with fitted matte mid-gray (#808080) short-leg athletic bodysuit shorts (ending at upper-mid thigh, seamlessly matching the #808080 athletic bodysuit top, with bare lower thighs, knees, shins, and bare feet).`,
      '- This is a direct athletic costume swap (the character remains fully clothed in a single continuous matte #808080 short-sleeve/short-leg athletic bodysuit).',
      '- Keep the bald head, upper bodysuit, bare arms, bare feet, and pose 100% unchanged.',
      ...ANCHOR_LOCK_RULES,
    ].join('\n');
  }

  // Final pass: hero_parts (4-part Puppet 2 Hero base sheet — hair already extracted early!)
  const bt = opts?.bodyType ?? 'standard';
  return [
    'Convert Image 1 (bald character in matte #808080 short-sleeve/short-leg athletic bodysuit) into a SEPARATED 3-PART HERO BASE SPRITE SHEET on pure flat solid WHITE (#FFFFFF) background:',
    `- Keep the exact character proportions, skin tone, ${bt} build, 3/4 right-facing A-pose, and ink line style from Image 1.`,
    '- Layout these 3 COMPLETELY SEPARATED, non-touching groups (leave >= 30 px pure #FFFFFF gap between every island):',
    '  1. BODY ONLY — NO HEAD, NO NECK (Left half: FRONT on far-left, BACK beside it):',
    '     - Headless, neckless body from shoulders/collarbone down to bare feet in the matte #808080 short-sleeve/short-leg athletic bodysuit.',
    '     - Top of torso ends cleanly at the collarbone/shoulder line with EMPTY #FFFFFF space above — ZERO neck and ZERO head attached.',
    '     - Clear armpit gap (arms out at 25-30 deg) and clear crotch/leg gap.',
    '  2. SEPARATE BALD BLANK HEADS ONLY — NO NECK (Top-Right: FRONT and BACK):',
    '     - Two floating, completely BALD heads (keep character ears) drawn at the EXACT SAME 1:1 scale as the body, ending cleanly at the chin/jawline with ZERO neck stump.',
    '     - COMPACT HAIR-READY CROWN: Make the upper cranium slightly compact and gently flattened at the top (do NOT draw an overly tall rounded dome) so any hairstyle sits over the head cleanly without the scalp poking out.',
    '     - 100% UNIFORM BLANK SKIN FACE (flat skin color ONLY — remove ALL eyes, eyebrows, nose, mouth, and blush so the Expression Engine draws them).',
    '  3. SEPARATE NECKS ONLY (Bottom-Right: FRONT and BACK):',
    '     - Two standalone short skin-colored neck cylinders ONLY, drawn at the EXACT SAME 1:1 scale as the body (neck width MUST be ~28-34% of shoulder width, height ~1.1-1.3x its width — never oversized or tiny), floating separately.',
    '- Do NOT draw hair (hair was already extracted in an earlier pass).',
    '- Pure flat solid WHITE (#FFFFFF) background ONLY — ZERO text, ZERO labels, ZERO shadows, ZERO checkerboard.',
  ].join('\n');
}

/** Builds the Isolate (reusable gear/hair) prompt for a pass with contrasting chroma key, no-skin rule, and 2x2 grid order. */
export function buildIsolateGarmentPrompt(pass: PeelPassState): string {
  if (pass.customIsolatePrompt?.trim()) return pass.customIsolatePrompt.trim();
  const item = pass.description || pass.gearName || pass.label;
  const chromaName =
    pass.chromaHex.toUpperCase() === '#00FF00' ? 'pure flat bright CHROMA GREEN (#00FF00)'
    : pass.chromaHex.toUpperCase() === '#00FFFF' ? 'pure flat bright CHROMA CYAN (#00FFFF)'
    : pass.chromaHex.toUpperCase() === '#FFFFFF' ? 'pure flat solid WHITE (#FFFFFF)'
    : 'pure flat bright CHROMA MAGENTA (#FF00FF)';

  const commonTail = [
    '',
    'CRITICAL ISOLATION & NO-SKIN RULES:',
    `- Draw ONLY the isolated ${item} on a ${chromaName} background.`,
    '- STRICTLY FORBIDDEN: ZERO skin, ZERO mannequin heads, ZERO necks, ZERO faces, ZERO hands, ZERO fingers, ZERO bare arms, ZERO bare legs, and ZERO feet anywhere on the image.',
    '- Keep ALL openings (neck/collar, sleeve cuffs, waist, hem, boot tops, glove cuffs) completely HOLLOW showing the solid background color inside.',
    '- Cleanly complete any occluded portion of the garment (for example, the full back collar or shoulder seam) in the exact same ink line style, shading, scale, and 3/4 right-facing A-pose as Image 1.',
    '- PROPORTIONAL SCALE: Keep the garment at its natural proportional size relative to the character in Image 1 (do NOT zoom in to fill the entire canvas for small items like hats, boots, or bracers).',
    `- Pure flat solid ${chromaName} background ONLY — ZERO text, ZERO labels, ZERO numbers, ZERO grid lines, ZERO shadows, ZERO checkerboard. Leave >= 35 px margin between pieces.`,
  ];

  if (pass.id === 'hair') {
    return [
      `From Image 1, isolate ONLY the hair (${item}) into 2 completely separated non-touching views on a ${chromaName} background:`,
      '- LEFT = FRONT HAIR: ONE single continuous, unbroken, fully connected hair piece (crown, bangs, side locks, and flowing locks seamlessly joined together) with ONLY a clean empty hollow face opening (ZERO skin, ZERO face, ZERO ears, ZERO neck).',
      '- FILL ALL GAPS: Where ears, cloak collars, or shoulders previously overlapped the hair, paint continuous matching hair strands so there are ZERO broken/floating detached hair fragments or holes.',
      '- RIGHT = BACK HAIR: ONE single 100% SOLID, COMPLETELY FILLED-OUT back hair silhouette from crown to bottom tips — fill all internal spaces cleanly with hair strands and NEVER carve a head/neck hole or notch.',
      '- Match the exact scale, color, and line style of Image 1.',
      `- Pure flat solid ${chromaName} background ONLY — ZERO text, ZERO labels, ZERO shadows, ZERO checkerboard.`,
    ].join('\n');
  }

  if (pass.id === 'boots' || pass.id === 'gloves') {
    const noun = pass.id === 'boots' ? 'Boot' : 'Glove/Bracer';
    return [
      `From Image 1, isolate ONLY the ${item} into an EXPLICIT 4-PIECE 2x2 GRID on a ${chromaName} background:`,
      `- Top-Left = Left ${noun} (Front 3/4 view)`,
      `- Top-Right = Right ${noun} (Front 3/4 view)`,
      `- Bottom-Left = Left ${noun} (Back 3/4 view)`,
      `- Bottom-Right = Right ${noun} (Back 3/4 view)`,
      '- Keep all 4 pieces clearly separated in their 2x2 quadrant positions (no touching bounding boxes).',
      ...commonTail,
    ].join('\n');
  }

  if (pass.id === 'cloak') {
    return [
      `From Image 1, isolate ONLY the sleeveless ${item} (cloak/cape) into 2 separated non-touching views (LEFT = Front view showing collar/clasp/drape, RIGHT = Back view showing full cape panel):`,
      '- Strictly SLEEVELESS — do NOT draw sleeves or jacket arms.',
      '- PRESERVE EXACT HOOD/COLLAR POSE: NEVER raise, stand up, inflate, or conjure a hood above the neckline. If the hood is pulled down resting around the shoulders/back of the neck in Image 1, it MUST remain pulled down in that exact resting shape with an open flat neckline.',
      ...commonTail,
    ].join('\n');
  }

  return [
    `From Image 1, isolate ONLY the ${item} into 2 completely separated non-touching views (LEFT = Front 3/4 view, RIGHT = Back 3/4 view) matching the exact A-pose and scale of Image 1:`,
    ...commonTail,
  ].join('\n');
}
