/**
 * Gemini "bring your own key" helpers shared by the studios (Puppet Maker, Stage Studio's World
 * Objects maker). Pure functions: they run in Node (tests) and, type-stripped, in the browser.
 *
 * Design rules:
 *  - The API key is supplied by the user (or the EpochToolsHub `gemini-ai-key` file, see
 *    shared/src/hubKey.ts), stored only in their browser (localStorage) and sent only to Google
 *    (`x-goog-api-key` header) — never to a studio server's data/ folder.
 *  - The studio always knows whether a key exists (`keyStatus`) and disables the AI tools
 *    without one.
 *  - Every call is an explicit user action with a confirmation (it spends the user's credits);
 *    results are drafts that go through the normal import / review steps.
 */
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

/** Image-capable models tried by default (newest first); the verified key's model list wins. */
export const DEFAULT_IMAGE_MODELS = ['gemini-3-pro-image', 'gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image', 'gemini-2.5-flash-image'];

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
    .filter((m) => m.name && /image/i.test(m.name) && (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent'))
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
        !/image|embedding|tts|aqa|robotics|computer-use|deep-research/i.test(m.name) &&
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
