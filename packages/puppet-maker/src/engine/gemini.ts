/**
 * Gemini "bring your own key" helpers — pure functions shared by the browser client
 * (ui/ai.js) and the tests (docs/puppets/ai-assist.md).
 *
 * Design rules:
 *  - The API key is supplied by the user, stored only in their browser (localStorage) and sent
 *    only to Google (`x-goog-api-key` header) — never to the studio server or into data/.
 *  - The studio always knows whether a key exists (`keyStatus`) and disables the AI tools
 *    without one.
 *  - Every call is an explicit user action with a confirmation (it spends the user's credits);
 *    results are drafts that go through the normal import / review steps.
 */

export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

/** Image-capable models tried by default (newest first); the verified key's model list wins. */
export const DEFAULT_IMAGE_MODELS = ['gemini-nano-banana-3', 'gemini-nano-banana-2.1', 'gemini-3-pro-image', 'gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image', 'gemini-2.5-flash-image'];

/** Multimodal text/vision models for JSON rig/joint/mask analysis. */
export const DEFAULT_TEXT_MODELS = ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-3.1-pro-preview', 'gemini-3.8-flash', 'gemini-2.5-flash'];

export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high' | 'off';

function thinkingConfigFor(model: string, level: ThinkingLevel | undefined): Record<string, unknown> | undefined {
  if (!level || level === 'off') return undefined;
  const m = model.toLowerCase();
  if (/nano-banana/i.test(m)) {
    const mapped = level === 'low' ? 'minimal' : level;
    return { thinkingLevel: mapped.toUpperCase() };
  }
  if (/gemini-3\.1-flash.*-image/i.test(m)) {
    const mapped = level === 'high' ? 'high' : 'minimal';
    return { thinkingLevel: mapped.toUpperCase() };
  }
  if (/-image/i.test(m)) return undefined;
  if (!/gemini-[34]/i.test(m)) return undefined;
  const mapped = level === 'minimal' ? 'low' : level;
  return { thinkingLevel: mapped.toUpperCase() };
}

export interface InlineImage {
  mimeType: string;
  /** Base64 without the `data:` prefix. */
  data: string;
}

export interface GeminiRequest {
  url: string;
  init: { method: 'POST'; headers: Record<string, string>; body: string };
}

export function modelUrl(model: string): string {
  const m = model.replace(/^models\//, '');
  if (!/^[a-z0-9.\-_]+$/i.test(m)) throw new Error(`Invalid model name "${model}"`);
  return `${GEMINI_BASE}/models/${m}:generateContent`;
}

/** Builds a generateContent request: prompt text + images, asking for an image back. */
export function buildImageRequest(
  key: string,
  model: string,
  prompt: string,
  images: InlineImage[] = [],
  thinking: ThinkingLevel = 'low'
): GeminiRequest {
  if (!key) throw new Error('No Gemini API key — add yours in the AI panel.');
  const parts: unknown[] = [{ text: prompt }];
  for (const img of images) parts.push({ inline_data: { mime_type: img.mimeType, data: img.data } });
  const tc = thinkingConfigFor(model, thinking);
  return {
    url: modelUrl(model),
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
          ...(tc ? { thinkingConfig: tc } : {}),
        },
      }),
    },
  };
}

export interface ParsedResponse {
  images: InlineImage[];
  text: string;
  /** Why the model stopped / refused, when it did not produce an image. */
  blocked: string | null;
  usage: { promptTokens?: number; outputTokens?: number; totalTokens?: number } | null;
}

/** Extracts images and text from a generateContent response (camelCase or snake_case). */
export function parseImageResponse(json: unknown): ParsedResponse {
  const j = (json ?? {}) as Record<string, unknown>;
  const err = j['error'] as { message?: string } | undefined;
  if (err) throw new Error(err.message || 'Gemini error');
  const images: InlineImage[] = [];
  const texts: string[] = [];
  const cands = (j['candidates'] as Array<Record<string, unknown>> | undefined) ?? [];
  let blocked: string | null = null;
  for (const c of cands) {
    const parts = ((c['content'] as Record<string, unknown> | undefined)?.['parts'] as Array<Record<string, unknown>> | undefined) ?? [];
    for (const p of parts) {
      const inline = (p['inlineData'] ?? p['inline_data']) as Record<string, string> | undefined;
      if (inline?.['data']) images.push({ mimeType: inline['mimeType'] ?? inline['mime_type'] ?? 'image/png', data: inline['data'] });
      if (typeof p['text'] === 'string') texts.push(p['text'] as string);
    }
    const reason = c['finishReason'] as string | undefined;
    if (!images.length && reason && reason !== 'STOP') blocked = reason;
  }
  const fb = j['promptFeedback'] as { blockReason?: string } | undefined;
  if (fb?.blockReason) blocked = fb.blockReason;
  const u = j['usageMetadata'] as Record<string, number> | undefined;
  return {
    images,
    text: texts.join('\n').trim(),
    blocked,
    usage: u ? { promptTokens: u['promptTokenCount'], outputTokens: u['candidatesTokenCount'], totalTokens: u['totalTokenCount'] } : null,
  };
}

/** `GET models` request used to verify a key (free) and discover image models. */
export function buildListModelsRequest(key: string): { url: string; init: { method: 'GET'; headers: Record<string, string> } } {
  return { url: `${GEMINI_BASE}/models?pageSize=200`, init: { method: 'GET', headers: { 'x-goog-api-key': key } } };
}

/** Builds a generateContent request: prompt text + images, asking for structured JSON back. */
export function buildVisionJsonRequest(
  key: string,
  model: string,
  prompt: string,
  images: InlineImage[] = [],
  thinking: ThinkingLevel = 'low'
): GeminiRequest {
  if (!key) throw new Error('No Gemini API key — add yours in the AI panel.');
  const parts: unknown[] = [{ text: prompt }];
  for (const img of images) parts.push({ inline_data: { mime_type: img.mimeType, data: img.data } });
  const tc = thinkingConfigFor(model, thinking);
  return {
    url: modelUrl(model),
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          ...(tc ? { thinkingConfig: tc } : {}),
        },
      }),
    },
  };
}

export interface ParsedJsonResponse<T = Record<string, unknown>> {
  data: T | null;
  text: string;
  blocked: string | null;
  usage: { promptTokens?: number; outputTokens?: number; totalTokens?: number } | null;
}

/** Extracts and parses JSON from a generateContent vision/text response. */
export function parseJsonResponse<T = Record<string, unknown>>(json: unknown): ParsedJsonResponse<T> {
  const base = parseImageResponse(json);
  const raw = base.text.trim();
  if (!raw) return { data: null, text: '', blocked: base.blocked, usage: base.usage };
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  let parsed: T | null = null;
  try {
    parsed = JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        parsed = null;
      }
    }
  }
  return { data: parsed, text: cleaned, blocked: base.blocked, usage: base.usage };
}

/** Image-generation models from a models list response (newest-looking first). */
export function imageModelsFrom(json: unknown): string[] {
  const models = ((json as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> })?.models ?? [])
    .filter((m) => m.name && /image|nano-banana/i.test(m.name) && (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent'))
    .map((m) => m.name!.replace(/^models\//, ''));
  return models.sort((a, b) => b.localeCompare(a));
}

/** Vision-capable text models from a models list response (excludes image-gen, embedding, tts, audio-only). */
export function textModelsFrom(json: unknown): string[] {
  const models = ((json as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> })?.models ?? [])
    .filter(
      (m) =>
        m.name &&
        /gemini/i.test(m.name) &&
        !/image|nano-banana|embedding|tts|aqa|robotics|computer-use|deep-research/i.test(m.name) &&
        (m.supportedGenerationMethods ?? []).includes('generateContent')
    )
    .map((m) => m.name!.replace(/^models\//, ''));
  return models.sort((a, b) => b.localeCompare(a));
}

export type KeyState = 'none' | 'saved' | 'verified' | 'invalid';

export interface KeyStatus {
  hasKey: boolean;
  state: KeyState;
  /** Key shown masked in the UI. */
  masked: string;
}

export function keyStatus(key: string | null | undefined, verified: boolean | null): KeyStatus {
  const k = (key ?? '').trim();
  if (!k) return { hasKey: false, state: 'none', masked: '' };
  const masked = k.length > 8 ? `${k.slice(0, 4)}…${k.slice(-4)}` : '••••';
  return { hasKey: true, state: verified === null ? 'saved' : verified ? 'verified' : 'invalid', masked };
}

/** A plausible Google AI key (AIza…); used only to warn about typos, never to reject. */
export function looksLikeKey(key: string): boolean {
  return /^AIza[0-9A-Za-z\-_]{30,}$/.test(key.trim());
}

// ---------------------------------------------------------------------------
// Prompts — they ask for exactly the sheet layout the importer recognises
// (docs/puppets/ai-assist.md explains each).
// ---------------------------------------------------------------------------

const STYLE_RULES =
  'Keep the exact art style of the original: the same proportions, colours, shading and outline thickness. ' +
  'Plain flat white background. No text, no labels, no shadows on the ground, no frames. ' +
  'Every drawing is separate, with clear empty space around it (nothing touches or overlaps).';

const LAYERS_STYLE_RULES =
  'Keep the exact art style of the original: the same proportions, colours, shading and outline thickness. ' +
  'Pure flat solid WHITE (#FFFFFF) background ONLY — NEVER draw a grey-and-white checkerboard, transparency grid, gradient, ground shadow, frame, border, text, or labels. ' +
  'STRICT SPACING: Items CANNOT touch each other, and EVERY individual sprite piece MUST be cleanly enclosable by its own axis-aligned bounding rectangle with wide white padding around it — no bounding rectangle may overlap or intrude into another item.';

/** Break a finished character into a layered sheet (body suit + detached head + garments), with no compiled character. */
export function layersPrompt(notes = '', hasTemplate = false): string {
  return [
    'Decompose the character in Image 1 into a LAYERED SPRITE SHEET of individual separated pieces for a 2D paper-puppet game rig.',
    hasTemplate
      ? 'Image 2 is a SPATIAL LAYOUT TEMPLATE showing the exact non-overlapping zone for each sprite piece. Place every piece cleanly inside its matching zone from Image 2, and DO NOT draw the dashed guide boxes or text labels in your final image.'
      : '',
    'STRICT RULE: Do NOT re-include a fully dressed sprite or compiled character anywhere on the canvas — ONLY include the individual parts listed below:',
    '1. BASE BODY in a plain fitted dark body suit — FRONT (far left) and BACK (far right):',
    '   - The head MUST NOT be part of the body (draw the body HEADLESS, ending at a bare neck stump above the shoulders).',
    '   - Make sure the body has TWO full arms (left and right arms with hands, hanging slightly away from the torso) AND COMPLETE FULL LEGS all the way down to bare feet and toes (NEVER cut the legs off at mid-calf or boot height).',
    '   - Do NOT draw the cloak, shirt, pants, boots, gloves, or hair on this base body.',
    '2. HEAD (DETACHED, NO HAIR) — FRONT and BACK as its own standalone piece (NOT attached to the body and NOT attached to the shirt). Bald head with a 100% UNIFORM BLANK FACE (solid flat skin colour only — ZERO faint eyes, eyebrows, nose, mouth, or blush).',
    '3. HAIR — FRONT and BACK as ONE cohesive piece each (no stray floating hair clumps). Keep it in its own spacious zone far away from the shirt so long hair tips NEVER touch the shirt. Leave an EMPTY WHITE HOLE inside the front hair where the face goes (ZERO skin drawn inside the hair).',
    '4. SHIRT (or vest / tunic / jacket) — FRONT and BACK on its own. The shirt front and back CANNOT be connected to a head or neck: leave an EMPTY WHITE HOLE at the open neckline and waist (ZERO skin neck or midriff drawn inside the shirt).',
    '5. PANTS — FRONT and BACK on their own (no skin inside).',
    '6. SHOES / BOOTS — FRONT and BACK on their own.',
    '7. CLOAK (ONLY if the character wears one) — FRONT and BACK. If there is a cloak, the cloak MUST be split out as a standalone sprite, NOT worn on or attached to any body.',
    '8. GLOVES / BRACERS (ONLY if the character wears them) — FRONT and BACK on their own. Draw ONLY the gloves or bracers themselves (NO bare skin hands sticking out of open bracers).',
    '9. HAT (ONLY if the character wears one) — FRONT and BACK on their own.',
    'Where clothing hid the body in Image 1, invent the complete underlying body suit, both arms, and full legs down to bare feet. Every piece must be drawn at the exact scale it sits on the base body, completely separated.',
    LAYERS_STYLE_RULES,
    notes ? `Extra notes / fixes from the artist: ${notes}` : '',
  ].filter(Boolean).join('\n');
}

/** Add a back view to a single front image. */
export function backViewPrompt(notes = ''): string {
  return [
    'The attached image shows a game character from the front.',
    'Draw a character sheet with two full-body drawings side by side: on the left the same front view, on the right the matching BACK view (the character seen from behind), standing in the same pose at exactly the same size.',
    STYLE_RULES,
    notes ? `Extra notes: ${notes}` : '',
  ].filter(Boolean).join('\n');
}

export const STYLE_INSPIRATION_RULE =
  'Use the attached image as inspiration for style but follow the description and rules.';

export interface HeroPromptOptions {
  description: string;
  heightFeet?: number;
  heightInches?: number;
  bodyType?: string;
  notes?: string;
}

/**
 * Generates a standardized Hero Base Body + Separate Neck/Head/Hair prompt for an agent or image model.
 * Enforces game height & proportion standards so shared wardrobe garments can stretch/scale per bone.
 */
export function heroPrompt(opts: HeroPromptOptions): string {
  const desc = (opts.description || '').trim() || 'A stylized fantasy hero character';
  const ft = Number.isFinite(opts.heightFeet) ? opts.heightFeet! : 5;
  const inch = Number.isFinite(opts.heightInches) ? opts.heightInches! : 8;
  const bodyType = (opts.bodyType || 'standard').trim();
  return [
    `Create a LAYERED HERO BASE SPRITE SHEET for: ${desc}.`,
    '',
    'GAME HEIGHT & PROPORTION STANDARDS (for wardrobe compatibility):',
    `- Target standing height in-game: ${ft}' ${inch}" (1 world unit = 1 metre; exported rig height 550 px, draw figure >= 600 px tall).`,
    `- Body build: ${bodyType}. Keep consistent head-to-body proportions and limb thickness so shared wardrobe clothing can stretch/scale per bone and fit with minimal adjustments.`,
    '- Three-quarter (3/4) A-pose slightly facing to the viewer\'s right (NOT dead-straight-on): arms straight out at 20-30 degrees from the torso (clear armpit gap), elbows and knees straight/unbent, clear gap between the legs from crotch down, feet planted on a shared horizontal ground line.',
    '- Front view (left) and Back view (right) MUST both use this same 3/4 right-facing angle at identical scale, identical limb angles, and aligned on the exact same ground line.',
    '',
    'REQUIRED 4-PART HERO SEPARATION (draw ONLY these 4 completely separated groups surrounded by #FFFFFF — NEVER draw a compiled person with a head on the body):',
    '1. BODY ONLY — NO HEAD, NO NECK (Left half of canvas: FRONT and BACK):',
    '   - Draw ONLY the headless, neckless body from the shoulders/collarbone down to the bare feet.',
    '   - The top of the body MUST end in a flat, clean shoulder/collarbone line with EMPTY WHITE #FFFFFF SPACE directly above the shoulders — ZERO neck and ZERO head attached to the body.',
    '   - Draw the body in a fitted NEUTRAL MID-TONE MATTE BODYSUIT (#808080 / neutral slate gray) with VERY SHORT SLEEVES (cap/upper-arm coverage only — bare forearms and hands) and VERY SHORT LEG COVERS (briefs/upper-thigh coverage only — bare lower thighs, shins, and feet/toes).',
    '2. SEPARATE HEADS ONLY — NO NECK (Top-Right of canvas: FRONT and BACK):',
    '   - Two floating, completely BALD, egg-shaped heads ending cleanly at the rounded chin/jawline with EMPTY WHITE #FFFFFF SPACE below the chin — ZERO neck and ZERO neck stump attached.',
    '   - 100% UNIFORM BLANK SKIN FACE (solid flat skin color only — ZERO eyes, eyebrows, nose, mouth, or blush).',
    '3. SEPARATE NECKS ONLY (Middle-Right of canvas, with wide #FFFFFF gap below the heads: FRONT and BACK):',
    '   - Two standalone short skin-colored neck cylinders ONLY (not touching the heads above or the body to the left), with slight top/bottom overlap margin.',
    '4. SEPARATE HAIR ONLY (Bottom-Right of canvas: FRONT and BACK):',
    '   - Detached hair piece(s) matching the character, completely separate from the head, neck, and body (ZERO ears, head, or neck attached).',
    '   - FRONT HAIR: leave an empty pure #FFFFFF hole where the face goes (ZERO skin drawn inside the hair).',
    '   - BACK HAIR: draw a 100% SOLID, COMPLETELY FILLED-OUT hair shape from crown to bottom tips — NEVER carve a notch, semicircle, or cutout out of the back hair for the head or neck.',
    '',
    'CRITICAL CHECK: The two bodies on the left MUST have NO head and NO neck. The two heads on the top-right MUST have NO neck below the chin. The two necks MUST float alone as separate islands.',
    '',
    LAYERS_STYLE_RULES,
    'Leave >= 40 px of empty #FFFFFF margin around the canvas edges and >= 20 px between every piece.',
    opts.notes ? `Additional notes: ${opts.notes}` : '',
    STYLE_INSPIRATION_RULE,
  ].filter(Boolean).join('\n');
}

export type GearPromptSlot = 'cloak' | 'jacket' | 'shirt' | 'pants' | 'boots' | 'gloves' | 'hat' | 'hair';

export interface GearPromptOptions {
  description: string;
  slot: GearPromptSlot;
  bodyType?: string;
  notes?: string;
}

const GEAR_SLOT_RULES: Record<GearPromptSlot, string[]> = {
  cloak: [
    'SLOT: CLOAK (strictly sleeveless outer drape — NEVER draw sleeves or jacket arms):',
    '- Draw 2 separate non-touching views side by side: FRONT (collar/shoulders/hood clasp only) and BACK (full hanging cape panel).',
    '- Leave the neck/collar opening hollow (#FFFFFF) with ZERO head, neck, or body skin inside.',
  ],
  jacket: [
    'SLOT: JACKET (sleeved outer layer — distinct from a sleeveless cloak):',
    '- Draw 2 separate non-touching views side by side: FRONT (front torso/lapels + left/right sleeves) and BACK (back torso + left/right sleeves).',
    '- Match the Hero neutral A-pose (arms straight out at 20-30 degrees from torso, unbent elbows) so sleeves align over the base arms.',
    '- Leave neck, waist, and sleeve cuff openings hollow (#FFFFFF) with ZERO skin, neck, or hands inside.',
  ],
  shirt: [
    'SLOT: SHIRT (upper-body garment):',
    '- Draw 2 separate non-touching views side by side: FRONT and BACK.',
    '- Match the Hero neutral A-pose (arms at 20-30 degrees if sleeved, unbent elbows) and torso width.',
    '- Leave neck, waist, and cuff openings hollow (#FFFFFF) with ZERO skin, neck, or hands inside.',
  ],
  pants: [
    'SLOT: PANTS (lower-body garment):',
    '- Draw 2 separate non-touching views side by side: FRONT and BACK.',
    '- Match the Hero neutral standing leg stance (clear gap between legs from crotch down, unbent knees, shared ground line).',
    '- Leave waist and ankle openings hollow (#FFFFFF) with ZERO skin or feet inside.',
  ],
  boots: [
    'SLOT: BOOTS / SHOES (explicit 4-piece layout):',
    '- Arrange as 4 separate, non-touching items in a clean 2x2 grid on pure #FFFFFF:',
    '  * Top-Left = Left Boot (Front view)',
    '  * Top-Right = Right Boot (Front view)',
    '  * Bottom-Left = Left Boot (Back view)',
    '  * Bottom-Right = Right Boot (Back view)',
    '- Leave boot top openings hollow (#FFFFFF) with ZERO bare legs, ankles, or skin inside.',
  ],
  gloves: [
    'SLOT: GLOVES / BRACERS (explicit 4-piece layout):',
    '- Arrange as 4 separate, non-touching items in a clean 2x2 grid on pure #FFFFFF:',
    '  * Top-Left = Left Glove (Front view)',
    '  * Top-Right = Right Glove (Front view)',
    '  * Bottom-Left = Left Glove (Back view)',
    '  * Bottom-Right = Right Glove (Back view)',
    '- Draw ONLY the gloves/bracers themselves — leave cuff openings hollow (#FFFFFF) with ZERO bare skin arms or fingers sticking out unless part of a fingerless glove.',
  ],
  hat: [
    'SLOT: HAT / HELM:',
    '- Draw 2 separate non-touching views side by side: FRONT and BACK.',
    '- Leave the underside/head opening hollow (#FFFFFF) with ZERO mannequin head, face, hair, or skin inside.',
  ],
  hair: [
    'SLOT: HAIR (detachable Hero hair):',
    '- Draw 2 separate non-touching views side by side: FRONT and BACK, completely separate from the head, neck, and body (ZERO ears, head, or neck attached).',
    '- FRONT HAIR: leave an empty pure #FFFFFF hole in the front view where the face goes (ZERO face, head, ears, or skin drawn inside).',
    '- BACK HAIR: draw a 100% SOLID, COMPLETELY FILLED-OUT hair shape from crown to bottom tips — NEVER carve a notch, semicircle, or cutout out of the back hair for the head or neck.',
  ],
};

/**
 * Generates a standardized Clothing / Gear sprite sheet prompt for an agent or image model,
 * aligned to the Hero Base Body proportions and 2x2 / front-back layout rules.
 */
export function gearPrompt(opts: GearPromptOptions): string {
  const desc = (opts.description || '').trim() || `A ${opts.slot}`;
  const bodyType = (opts.bodyType || 'standard').trim();
  return [
    `Create a SEPARATED GEAR SPRITE SHEET for: ${desc}.`,
    '',
    'HERO FIT & ALIGNMENT STANDARDS:',
    `- Target body build: ${bodyType} (proportionally scaled to a 550 px rig / >= 600 px source Hero base body so it stretches/scales cleanly across characters via per-bone metrics).`,
    '- Match the Hero three-quarter (3/4) A-pose slightly facing to the viewer\'s right (NOT dead-straight-on; arms 20-30 degrees from torso, clear leg gap, unbent joints, shared ground line) and ensure FRONT and BACK views share identical scale, 3/4 right-facing angle, limb angles, and stance alignment.',
    '- NO SKIN / HOLLOW OPENINGS: Explicitly do NOT draw any skin, mannequin heads, necks, hands, or feet inside any garment. Keep all neck, cuff, waist, and boot openings hollow (#FFFFFF).',
    '',
    ...GEAR_SLOT_RULES[opts.slot],
    '',
    LAYERS_STYLE_RULES,
    'Leave >= 40 px of empty #FFFFFF margin around the canvas edges and >= 20 px between every piece.',
    opts.notes ? `Additional notes: ${opts.notes}` : '',
    STYLE_INSPIRATION_RULE,
  ].filter(Boolean).join('\n');
}

/** A new garment for an existing layered body (the attached sheet shows the body for scale). */
export function garmentPrompt(description: string, slot: string): string {
  return [
    `Design a new ${slot} for the character in the attached layered sheet: ${description}.`,
    'Draw a new layered sheet: column 1 the same bare base body from the front, column 2 the new garment from the front, column 3 the new garment from the back, column 4 the base body from the back.',
    'The garment must be drawn exactly at the size it would have when worn by that body.',
    STYLE_RULES,
  ].join('\n');
}

export const FACE_SHEET_ORDER = ['idle', 'blink', 'happy', 'angry', 'sad', 'surprised', 'hurt', 'dizzy', 'talk'];

/** A face feature set: a 3×3 grid in FACE_SHEET_ORDER. */
export function faceSetPrompt(feature: 'eyes' | 'brows' | 'nose' | 'mouth', style: string): string {
  const what =
    feature === 'eyes'
      ? 'a single LEFT eye (the eye on the left side of the picture), with its eyebrow when the expression needs one'
      : feature === 'brows'
        ? 'a single LEFT eyebrow (the one on the left side of the picture; its inner end, near the nose, on the right)'
        : feature === 'nose'
          ? 'a nose'
          : 'a mouth';
  return [
    `Draw ${what} for a cartoon game character, style: ${style || 'chunky dark outlines, simple flat colours, cute'}.`,
    `Arrange 9 versions in a 3 × 3 grid, reading left to right, top to bottom: ${FACE_SHEET_ORDER.join(', ')}.`,
    feature === 'nose' ? 'Noses barely change with expression: keep them almost the same, only squeezed for angry and hurt.' : '',
    feature === 'brows' ? 'Brows show the mood by their angle: angry = inner end low, sad = inner end high, surprised = raised high.' : '',
    'Blink = closed; hurt = squeezed shut; dizzy = spirals (eyes) or a wavy line (mouth); talk = half open.',
    'Same size in every cell, centred, lots of empty space between cells.',
    'Plain flat white background. No face, no skin, no text, no grid lines.',
  ].filter(Boolean).join('\n');
}

export interface RigDefPromptContext {
  width: number;
  height: number;
  sheetKind: 'layered' | 'single_image';
  islands?: Array<{ id: number; bounds: { x: number; y: number; width: number; height: number } }>;
  hasIdealImage?: boolean;
  notes?: string;
}

/**
 * Multimodal vision prompt that asks Gemini for structured JSON defining everything Puppet Maker
 * needs for a working sprite: island assignments / garment tags, joint seams & pivots, over/under
 * painting areas (bands & strokes), and full object/part polygon masks.
 */
export function rigDefPrompt(ctx: RigDefPromptContext): string {
  const kindDesc =
    ctx.sheetKind === 'layered'
      ? 'This image is a LAYERED SPRITE SHEET (separated base body front/back, optional detached bald head front/back, and separate garments such as hair, shirt, cloak/jacket, pants, shoes, gloves, hat).'
      : 'This image is a SINGLE-IMAGE CHARACTER SHEET (a finished dressed character, front view and optional back view, with no separate garment islands).';
  const idealDesc = ctx.hasIdealImage
    ? 'Two images are attached: Image 1 is the working sprite sheet/character to analyze and return coordinates for; Image 2 is the FULL EXAMPLE (IDEAL) CHARACTER IMAGE showing how the character looks assembled. Use Image 2 as the visual reference for proportions, joint spots, garment slots, and over/under layering, while keeping all returned coordinates in Image 1\'s pixel space.'
    : '';
  const islandText = ctx.islands?.length
    ? 'Detected islands (id and pixel bounding box x,y,w,h):\n' +
      ctx.islands.map((i) => `  - island ${i.id}: x=${i.bounds.x}, y=${i.bounds.y}, w=${i.bounds.width}, h=${i.bounds.height}`).join('\n')
    : 'No pre-detected island list provided.';
  return [
    'Analyze the attached character image for a 2D paper-puppet rig editor and return ONLY valid JSON (no markdown, no explanation).',
    `Image dimensions: ${ctx.width} × ${ctx.height} pixels. Origin (0,0) is top-left, +x right, +y down.`,
    kindDesc,
    idealDesc,
    islandText,
    'Return a JSON object with these fields (omit any section that does not apply):',
    '1. "assignments": array of { "islandId": number, "view": "front"|"back"|"ignore", "role": "figure"|"head"|"torso"|"arm_l"|"arm_r"|"leg_l"|"leg_r" } for base body parts (use role "head" for a detached bald head, "figure" for the base body).',
    ctx.sheetKind === 'layered'
      ? '2. "tags": array of { "islandId": number, "slot": "hair"|"hat"|"shirt"|"jacket"|"pants"|"shoes"|"gloves", "view": "front"|"back"|"ignore", "style"?: "cloak", "side"?: "l"|"r" } for garment islands (use "side": "l" or "r" for left/right shoes and gloves).'
      : '2. "tags": [] (empty for single-image characters).',
    '3. "cut": { "front"?: { "seams": [...], "paint": [...] }, "back"?: { "seams": [...], "paint": [...] } } where:',
    '   - each seam is { "id": "neck"|"shoulder_l"|"shoulder_r"|"hip_l"|"hip_r"|"crotch"|"elbow_l"|"elbow_r"|"knee_l"|"knee_r"|"ankle_l"|"ankle_r"|"wrist_l"|"wrist_r", "points": [[x,y], [x,y]] } in image pixels (skip "neck" if head is detached).',
    '   - each paint item is a full object/part polygon mask { "role": "head"|"torso"|"arm_l"|"arm_r"|"leg_l"|"leg_r"|"erase", "polygon": [[x,y], [x,y], ...] } in image pixels.',
    '4. "rig": { "front"?: { "pivots": { "<role>": [x,y] } }, "back"?: { "pivots": { "<role>": [x,y] } } } giving exact joint pivot spots (neck/chin pivot for head, pelvis for torso, shoulders for arm_l/arm_r, hips for leg_l/leg_r, elbows/knees/ankles/wrists).',
    '5. "bands": object keyed by "<slot>:<view>" (e.g. "hair:front", "jacket:front", "shirt:front") for over/under painting areas: { "mode": "face"|"split"|"front"|"body"|"behind", "line"?: y, "above"?: "front"|"body"|"behind", "below"?: "front"|"body"|"behind", "strokes"?: [{ "band": "front"|"body"|"behind", "bone"?: "head"|"torso"|"arm_l"|"arm_r"|"leg_l"|"leg_r", "polygon": [[x,y], ...] }] }.',
    'All coordinates must be numbers inside [0, width] and [0, height].',
    ctx.notes ? `Extra artist notes: ${ctx.notes}` : '',
  ].filter(Boolean).join('\n');
}

const VALID_VIEWS = new Set(['front', 'back', 'ignore']);
const VALID_ROLES = new Set(['figure', 'head', 'torso', 'arm_l', 'arm_r', 'leg_l', 'leg_r']);
const VALID_SLOTS = new Set(['hair', 'hat', 'shirt', 'jacket', 'pants', 'shoes', 'gloves']);
const VALID_BANDS = new Set(['front', 'body', 'behind']);
const VALID_BAND_MODES = new Set(['auto', 'split', 'face', 'front', 'body', 'behind']);
const VALID_SEAMS = new Set([
  'neck', 'shoulder_l', 'shoulder_r', 'hip_l', 'hip_r', 'crotch',
  'elbow_l', 'elbow_r', 'knee_l', 'knee_r', 'ankle_l', 'ankle_r', 'wrist_l', 'wrist_r',
]);

export interface RigDefSummary {
  assignments: number;
  tags: number;
  seams: number;
  masks: number;
  pivots: number;
  bands: number;
}

/**
 * Converts a validated AI JSON response into a safe ImportSettings patch ready for
 * `PUT /api/import/sessions/:id/settings`.
 */
export function rigDefToSettingsPatch(
  raw: unknown,
  bounds: { width: number; height: number; islandIds?: number[] }
): { patch: Record<string, unknown>; summary: RigDefSummary } {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const clampPt = (p: unknown): { x: number; y: number } | null => {
    let x: number;
    let y: number;
    if (Array.isArray(p) && p.length >= 2) {
      x = Number(p[0]);
      y = Number(p[1]);
    } else if (p && typeof p === 'object') {
      const o = p as Record<string, unknown>;
      x = Number(o['x']);
      y = Number(o['y']);
    } else {
      return null;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return {
      x: Math.round(Math.max(0, Math.min(bounds.width, x)) * 10) / 10,
      y: Math.round(Math.max(0, Math.min(bounds.height, y)) * 10) / 10,
    };
  };
  const knownIslands = bounds.islandIds ? new Set(bounds.islandIds) : null;
  const patch: Record<string, unknown> = {};
  const summary: RigDefSummary = { assignments: 0, tags: 0, seams: 0, masks: 0, pivots: 0, bands: 0 };

  if (Array.isArray(obj['assignments'])) {
    const out: Array<{ islandId: number; view: string; role: string }> = [];
    for (const a of obj['assignments']) {
      if (!a || typeof a !== 'object') continue;
      const r = a as Record<string, unknown>;
      const islandId = Number(r['islandId']);
      const view = String(r['view'] ?? '');
      const role = String(r['role'] ?? 'figure');
      if (!Number.isInteger(islandId) || (knownIslands && !knownIslands.has(islandId))) continue;
      if (!VALID_VIEWS.has(view) || !VALID_ROLES.has(role)) continue;
      out.push({ islandId, view, role });
    }
    if (out.length) {
      patch['assignments'] = out;
      summary.assignments = out.length;
    }
  }

  const layersPatch: Record<string, unknown> = {};
  if (Array.isArray(obj['tags'])) {
    const out: Array<{ islandId: number; slot: string; view: string; style?: string; side?: 'l' | 'r' }> = [];
    for (const t of obj['tags']) {
      if (!t || typeof t !== 'object') continue;
      const r = t as Record<string, unknown>;
      const islandId = Number(r['islandId']);
      const slot = String(r['slot'] ?? '');
      const view = String(r['view'] ?? '');
      if (!Number.isInteger(islandId) || (knownIslands && !knownIslands.has(islandId))) continue;
      if (!VALID_SLOTS.has(slot) || !VALID_VIEWS.has(view)) continue;
      const style = typeof r['style'] === 'string' && r['style'].trim() ? r['style'].trim() : undefined;
      const side = r['side'] === 'l' || r['side'] === 'r' ? r['side'] : undefined;
      out.push({ islandId, slot, view, ...(style ? { style } : {}), ...(side ? { side } : {}) });
    }
    if (out.length) {
      layersPatch['tags'] = out;
      summary.tags = out.length;
    }
  }

  if (obj['bands'] && typeof obj['bands'] === 'object') {
    const bandsOut: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj['bands'] as Record<string, unknown>)) {
      if (!v || typeof v !== 'object' || !k.includes(':')) continue;
      const b = v as Record<string, unknown>;
      const mode = String(b['mode'] ?? 'auto');
      if (!VALID_BAND_MODES.has(mode)) continue;
      const entry: Record<string, unknown> = { mode };
      if (b['line'] != null && Number.isFinite(Number(b['line']))) {
        entry['line'] = Math.max(0, Math.min(bounds.height, Number(b['line'])));
      }
      if (typeof b['above'] === 'string' && VALID_BANDS.has(b['above'])) entry['above'] = b['above'];
      if (typeof b['below'] === 'string' && VALID_BANDS.has(b['below'])) entry['below'] = b['below'];
      if (Array.isArray(b['strokes'])) {
        const strokes: Array<Record<string, unknown>> = [];
        for (const st of b['strokes']) {
          if (!st || typeof st !== 'object') continue;
          const sr = st as Record<string, unknown>;
          const poly = Array.isArray(sr['polygon']) ? sr['polygon'].map(clampPt).filter((pt): pt is { x: number; y: number } => !!pt) : [];
          if (poly.length < 3) continue;
          const sOut: Record<string, unknown> = { polygon: poly };
          if (typeof sr['band'] === 'string' && VALID_BANDS.has(sr['band'])) sOut['band'] = sr['band'];
          if (typeof sr['bone'] === 'string' && sr['bone'].trim()) sOut['bone'] = sr['bone'].trim();
          strokes.push(sOut);
        }
        if (strokes.length) entry['strokes'] = strokes;
      }
      bandsOut[k] = entry;
      summary.bands++;
    }
    if (Object.keys(bandsOut).length) layersPatch['bands'] = bandsOut;
  }
  if (Object.keys(layersPatch).length) patch['layers'] = layersPatch;

  if (obj['cut'] && typeof obj['cut'] === 'object') {
    const cutPatch: Record<string, unknown> = {};
    for (const view of ['front', 'back'] as const) {
      const vc = (obj['cut'] as Record<string, unknown>)[view];
      if (!vc || typeof vc !== 'object') continue;
      const vr = vc as Record<string, unknown>;
      const viewOut: Record<string, unknown> = {};
      if (Array.isArray(vr['seams'])) {
        const seamsOut: Array<{ id: string; points: Array<{ x: number; y: number }>; extendStart: boolean; extendEnd: boolean; snapEnds: boolean }> = [];
        for (const s of vr['seams']) {
          if (!s || typeof s !== 'object') continue;
          const sr = s as Record<string, unknown>;
          const id = String(sr['id'] ?? '');
          if (!VALID_SEAMS.has(id)) continue;
          const pts = Array.isArray(sr['points']) ? sr['points'].map(clampPt).filter((pt): pt is { x: number; y: number } => !!pt) : [];
          if (pts.length < 2) continue;
          // AI coordinates are estimates: let the ends run on to the silhouette when it is close, so
          // a seam a few pixels short still cuts across the limb (the studio then checks it, seamCheck.ts)
          seamsOut.push({ id, points: pts, extendStart: true, extendEnd: true, snapEnds: true });
          summary.seams++;
        }
        if (seamsOut.length) viewOut['seams'] = seamsOut;
      }
      if (Array.isArray(vr['paint'])) {
        const paintOut: Array<{ role: string; polygon: Array<{ x: number; y: number }> }> = [];
        for (const pm of vr['paint']) {
          if (!pm || typeof pm !== 'object') continue;
          const pr = pm as Record<string, unknown>;
          const role = String(pr['role'] ?? '');
          if (!role) continue;
          const poly = Array.isArray(pr['polygon']) ? pr['polygon'].map(clampPt).filter((pt): pt is { x: number; y: number } => !!pt) : [];
          if (poly.length < 3) continue;
          paintOut.push({ role, polygon: poly });
          summary.masks++;
        }
        if (paintOut.length) viewOut['paint'] = paintOut;
      }
      if (Object.keys(viewOut).length) cutPatch[view] = viewOut;
    }
    if (Object.keys(cutPatch).length) patch['cut'] = cutPatch;
  }

  if (obj['rig'] && typeof obj['rig'] === 'object') {
    const rigPatch: Record<string, unknown> = {};
    for (const view of ['front', 'back'] as const) {
      const vr = (obj['rig'] as Record<string, unknown>)[view];
      if (!vr || typeof vr !== 'object') continue;
      const pivRaw = (vr as Record<string, unknown>)['pivots'];
      if (!pivRaw || typeof pivRaw !== 'object') continue;
      const pivots: Record<string, { x: number; y: number }> = {};
      for (const [role, pt] of Object.entries(pivRaw as Record<string, unknown>)) {
        const clamped = clampPt(pt);
        if (clamped) {
          pivots[role] = clamped;
          summary.pivots++;
        }
      }
      if (Object.keys(pivots).length) rigPatch[view] = { pivots };
    }
    if (Object.keys(rigPatch).length) patch['rig'] = rigPatch;
  }

  return { patch, summary };
}

export interface SheetQaResult {
  ok: boolean;
  issues: string[];
  fixNotes: string;
}

/** Fast vision QA prompt (for gemini-4-hydrogen Low) to inspect a generated layered sprite sheet. */
export function sheetQaPrompt(): string {
  return [
    'Inspect this generated layered character sprite sheet for a 2D paper-puppet game rig and return ONLY valid JSON:',
    '{ "ok": boolean, "issues": string[], "fixNotes": string }',
    'Check for these specific defects and list every one you see in "issues":',
    '1. Fake checkerboard or non-white background (must be pure flat solid white #FFFFFF).',
    '2. Any two pieces touching or overlapping (especially hair touching shirt/jacket, or overlapping bounding boxes).',
    '3. Base body missing both arms, missing lower legs / bare feet, or still having a head attached.',
    '4. Skin drawn inside hair (face oval inside hair), inside shirt/jacket (skin neck or belly), or bare hands attached to open bracers.',
    '5. Faint ghost eyes, eyebrows, nose, mouth, or blush on the detached bald front head.',
    '6. Stray disconnected hair clumps, or a fully dressed compiled character left on the sheet, or cloak still attached to a body.',
    'Set "ok": true ONLY if there are zero defects. Set "fixNotes" to a concise 1–2 sentence correction prompt that fixes all listed issues (empty string if ok).',
  ].join('\n');
}

export function parseSheetQaResponse(json: unknown): { qa: SheetQaResult | null; text: string; blocked: string | null; usage: ParsedJsonResponse['usage'] } {
  const res = parseJsonResponse<Record<string, unknown>>(json);
  if (!res.data || typeof res.data !== 'object') {
    return { qa: null, text: res.text, blocked: res.blocked, usage: res.usage };
  }
  const issues = Array.isArray(res.data['issues'])
    ? res.data['issues'].map((x) => String(x).trim()).filter(Boolean)
    : [];
  const ok = typeof res.data['ok'] === 'boolean' ? res.data['ok'] && issues.length === 0 : issues.length === 0;
  const fixNotes = typeof res.data['fixNotes'] === 'string' ? res.data['fixNotes'].trim() : issues.join('; ');
  return { qa: { ok, issues, fixNotes }, text: res.text, blocked: res.blocked, usage: res.usage };
}
