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
export const DEFAULT_IMAGE_MODELS = ['gemini-2.5-flash-image', 'gemini-2.5-flash-image-preview', 'gemini-2.0-flash-preview-image-generation'];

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
export function buildImageRequest(key: string, model: string, prompt: string, images: InlineImage[] = []): GeminiRequest {
  if (!key) throw new Error('No Gemini API key — add yours in the AI panel.');
  const parts: unknown[] = [{ text: prompt }];
  for (const img of images) parts.push({ inline_data: { mime_type: img.mimeType, data: img.data } });
  return {
    url: modelUrl(model),
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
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

/** Image-generation models from a models list response (newest-looking first). */
export function imageModelsFrom(json: unknown): string[] {
  const models = ((json as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> })?.models ?? [])
    .filter((m) => m.name && /image/i.test(m.name) && (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent'))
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

/** Break a finished character into a layered sheet (base body + garments), filling in what clothes hide. */
export function layersPrompt(notes = ''): string {
  return [
    'Turn the character in the attached image into a LAYERED CHARACTER SHEET for a 2D paper-puppet game rig.',
    'Draw, at the same scale as the original figure:',
    '- Column 1 (left): the bare BASE BODY seen from the front — full body, standing, arms hanging slightly away from the body, legs slightly apart. Bald head (no hair) and a completely blank face (skin only, no eyes, nose or mouth). Only a plain tight dark undershirt and shorts. Under it: the PANTS on their own (front).',
    '- Column 2: the FRONT view of each garment on its own, top to bottom: HAIR (as it sits on the head), SHIRT or vest, JACKET or CLOAK. Bottom row: the pair of SHOES / BOOTS and the pair of GLOVES / BRACERS side by side.',
    '- Column 3: the BACK view of the same garments in the same order.',
    '- Column 4 (right): the BASE BODY seen from the back, and under it the PANTS from the back.',
    'Where clothing hides the body, invent the body underneath so it is complete. Leave out any garment the character does not wear; add a HAT in column 2 / 3 above the hair if they wear one.',
    'Every garment must be drawn exactly as it would sit on the base body (same size), but separately, so it can be placed on it.',
    STYLE_RULES,
    notes ? `Extra notes from the artist: ${notes}` : '',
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
export function faceSetPrompt(feature: 'eyes' | 'nose' | 'mouth', style: string): string {
  const what = feature === 'eyes' ? 'a single LEFT eye (the eye on the left side of the picture), with its eyebrow when the expression needs one' : feature === 'nose' ? 'a nose' : 'a mouth';
  return [
    `Draw ${what} for a cartoon game character, style: ${style || 'chunky dark outlines, simple flat colours, cute'}.`,
    `Arrange 9 versions in a 3 × 3 grid, reading left to right, top to bottom: ${FACE_SHEET_ORDER.join(', ')}.`,
    feature === 'nose' ? 'Noses barely change with expression: keep them almost the same, only squeezed for angry and hurt.' : '',
    'Blink = closed; hurt = squeezed shut; dizzy = spirals (eyes) or a wavy line (mouth); talk = half open.',
    'Same size in every cell, centred, lots of empty space between cells.',
    'Plain flat white background. No face, no skin, no text, no grid lines.',
  ].filter(Boolean).join('\n');
}
