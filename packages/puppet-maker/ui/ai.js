// AI tie-in: Gemini with the user's own API key (docs/puppets/ai-assist.md).
// The key lives only in this browser (localStorage) and goes only to Google. Every call is an
// explicit action with a confirmation; results are drafts (new import sessions / face sets).
import {
  DEFAULT_IMAGE_MODELS, buildImageRequest, buildListModelsRequest, imageModelsFrom, keyStatus, looksLikeKey,
  parseImageResponse, layersPrompt, backViewPrompt, garmentPrompt, faceSetPrompt,
} from '../src/engine/gemini.ts';
import { getHost } from './importer.js';

const KEY = 'puppetMaker.gemini.key';
const MODEL = 'puppetMaker.gemini.model';
const MODELS = 'puppetMaker.gemini.models';
let verified = null; // null = not checked this session
const listeners = new Set();

export function onAiChange(fn) {
  listeners.add(fn);
}
function changed() {
  for (const fn of listeners) fn();
}

export function aiKey() {
  return localStorage.getItem(KEY) || '';
}
export function aiModel() {
  return localStorage.getItem(MODEL) || DEFAULT_IMAGE_MODELS[0];
}
export function aiStatus() {
  const st = keyStatus(aiKey(), verified);
  return { ...st, verified: st.state === 'verified', model: aiModel() };
}

function knownModels() {
  try {
    const list = JSON.parse(localStorage.getItem(MODELS) || '[]');
    return list.length ? list : DEFAULT_IMAGE_MODELS;
  } catch {
    return DEFAULT_IMAGE_MODELS;
  }
}

/** Checks the key by listing models (costs nothing) and remembers the image models. */
export async function verifyKey() {
  const key = aiKey();
  if (!key) throw new Error('No key saved.');
  const req = buildListModelsRequest(key);
  const res = await fetch(req.url, req.init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    verified = false;
    changed();
    throw new Error(data?.error?.message || `Google rejected the key (${res.status}).`);
  }
  verified = true;
  const models = imageModelsFrom(data);
  if (models.length) localStorage.setItem(MODELS, JSON.stringify(models));
  changed();
  return models;
}

/** One image generation call (the caller has already confirmed with the user). */
export async function generateImage(prompt, images = []) {
  const req = buildImageRequest(aiKey(), aiModel(), prompt, images);
  const res = await fetch(req.url, req.init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Gemini error ${res.status}`);
  const out = parseImageResponse(data);
  if (!out.images.length) throw new Error(out.blocked ? `No image returned (${out.blocked}). ${out.text}` : `No image returned. ${out.text}`);
  return out;
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function el(tag, attrs = {}, children = []) {
  return getHost().ui.el(tag, attrs, children);
}

async function blobToBase64(blob) {
  return new Promise((r) => {
    const fr = new FileReader();
    fr.onload = () => r(String(fr.result).replace(/^data:[^,]*,/, ''));
    fr.readAsDataURL(blob);
  });
}

/** PNG (base64) of the current session's source image, or null. */
async function currentSourceImage() {
  const host = getHost();
  if (!host.session) return null;
  const res = await fetch(host.sess('/source.png'));
  return res.ok ? { mimeType: 'image/png', data: await blobToBase64(await res.blob()) } : null;
}

async function fileToImage(file) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return { mimeType: 'image/png', data: await blobToBase64(blob) };
}

function confirmSpend(what) {
  return confirm(
    `${what}\n\nThis sends the image and prompt from your browser to Google Gemini (model ${aiModel()}) using YOUR API key, and spends your Google AI credits.\n\nContinue?`
  );
}

// ---------------------------------------------------------------------------
// panel
// ---------------------------------------------------------------------------

const P = { tool: 'layers', source: 'current', file: null, result: null, faceCells: null, busy: false, notes: '', prompt: null };

const TOOLS = {
  layers: {
    title: 'Split into layers',
    help: 'Turns a finished character (like a single image with clothes drawn on) into a layered sheet: a bare base body (front + back) plus separate hair, shirt, jacket / cloak, pants, shoes, gloves — filling in the body hidden under the clothes. The result is imported as a new layered puppet.',
    prompt: () => layersPrompt(P.notes),
    composition: 'layered',
  },
  back: {
    title: 'Add a back view',
    help: 'For a single front image: draws the matching back view next to it, so the puppet gets a real back side instead of a mirrored front.',
    prompt: () => backViewPrompt(P.notes),
    composition: null,
  },
  garment: {
    title: 'New garment',
    help: 'Designs a new garment for a layered body (use the layered sheet as the source). The result is imported as a new layered sheet; saving it adds the garment to the shared wardrobe, where any layered puppet can wear it.',
    prompt: () => garmentPrompt(P.notes || 'a simple hooded travel cloak', P.slot || 'jacket'),
    composition: 'layered',
  },
  face: {
    title: 'Face set',
    help: 'Generates a set of eyes, a nose or a mouth in every expression (a 3 × 3 grid), slices it and saves it to the face library.',
    prompt: () => faceSetPrompt(P.feature || 'eyes', P.notes),
    composition: null,
  },
};

export function openAiPanel(tool) {
  if (tool) P.tool = tool;
  renderPanel();
}

function renderPanel() {
  const host = getHost();
  const { card, notesList, seg, kv } = host.ui;
  const ov = document.getElementById('overlay');
  ov.hidden = false;
  ov.innerHTML = '';
  const st = aiStatus();
  const modal = el('div', { class: 'ov-modal' });
  modal.append(el('div', { class: 'ov-head' }, [
    el('b', { text: '✨ AI assist (Gemini)' }),
    el('span', { class: 'muted small', text: 'Your key · your credits · drafts you review' }),
    el('button', { class: 'ghost small', text: '✕ Close', onclick: () => (ov.hidden = true) }),
  ]));
  const body = el('div', { class: 'ov-body' });
  modal.append(body);

  // key
  const keyInput = el('input', { type: 'password', placeholder: 'Paste your Gemini API key (AIza…)', style: 'flex:1', autocomplete: 'off' });
  const stateText = { none: 'No key yet — the AI tools stay off until you add one.', saved: `Key saved (${st.masked}) — not verified yet.`, verified: `Key verified (${st.masked}).`, invalid: `Google rejected this key (${st.masked}).` }[st.state];
  const models = knownModels();
  const modelSel = el('select');
  for (const m of models) modelSel.add(new Option(m, m));
  if (!models.includes(aiModel())) modelSel.add(new Option(aiModel(), aiModel()));
  modelSel.value = aiModel();
  modelSel.onchange = () => {
    localStorage.setItem(MODEL, modelSel.value);
    changed();
  };
  body.append(card('Your API key', [
    el('div', { class: 'small', text: stateText }),
    el('div', { class: 'btnrow' }, [
      keyInput,
      el('button', { class: 'small', text: 'Save key', onclick: () => {
        const k = keyInput.value.trim();
        if (!k) return;
        if (!looksLikeKey(k) && !confirm('That does not look like a Google AI key (they start with "AIza"). Save it anyway?')) return;
        localStorage.setItem(KEY, k);
        verified = null;
        changed();
        renderPanel();
      } }),
      st.hasKey ? el('button', { class: 'ghost small', text: 'Verify (free)', onclick: async () => {
        try {
          const m = await verifyKey();
          host.toast(`Key works — ${m.length} image model(s) available.`, 'ok');
        } catch (e) {
          host.toast(e.message, 'bad');
        }
        renderPanel();
      } }) : null,
      st.hasKey ? el('button', { class: 'ghost small danger', text: 'Forget key', onclick: () => { localStorage.removeItem(KEY); verified = null; changed(); renderPanel(); } }) : null,
    ]),
    el('label', { class: 'field' }, ['Image model', modelSel]),
    notesList([
      { kind: 'info', text: 'Stored only in this browser (localStorage). Requests go straight from your browser to Google — never through the studio server, never into data/.' },
      { kind: 'info', text: 'Get a key at aistudio.google.com. Image generation is billed to your Google account; check Google’s current pricing.' },
    ]),
  ]));

  // tools
  const tools = seg(null, Object.entries(TOOLS).map(([k, t]) => [k, t.title]), P.tool, (v) => { P.tool = v; P.result = null; P.faceCells = null; P.prompt = null; renderPanel(); });
  const t = TOOLS[P.tool];
  const toolBody = [tools, el('div', { class: 'small muted', text: t.help })];
  if (P.tool !== 'face') {
    toolBody.push(seg('Source image', [['current', host.session ? 'Current image' : 'Current image (none open)'], ['file', 'Upload…']], P.source, (v) => {
      P.source = v;
      if (v === 'file') {
        const input = document.getElementById('fileInput');
        input.onchange = () => {
          P.file = input.files?.[0] || null;
          input.value = '';
          renderPanel();
        };
        input.click();
      }
      renderPanel();
    }));
    if (P.source === 'file') toolBody.push(el('div', { class: 'small', text: P.file ? `File: ${P.file.name}` : 'No file chosen.' }));
  }
  if (P.tool === 'garment') {
    const slot = el('select');
    for (const s of ['jacket', 'shirt', 'pants', 'shoes', 'gloves', 'hair', 'hat']) slot.add(new Option(s, s));
    slot.value = P.slot || 'jacket';
    slot.onchange = () => { P.slot = slot.value; P.prompt = null; renderPanel(); };
    toolBody.push(el('label', { class: 'field' }, ['Slot', slot]));
  }
  if (P.tool === 'face') {
    toolBody.push(seg('Feature', [['eyes', 'Eyes'], ['mouth', 'Mouth'], ['nose', 'Nose']], P.feature || 'eyes', (v) => { P.feature = v; P.prompt = null; renderPanel(); }));
    const idIn = el('input', { value: P.setId || '', placeholder: 'id, e.g. eyes_starry' });
    idIn.onchange = () => (P.setId = idIn.value.trim());
    const nameIn = el('input', { value: P.setName || '', placeholder: 'name, e.g. Starry' });
    nameIn.onchange = () => (P.setName = nameIn.value.trim());
    toolBody.push(el('div', { class: 'btnrow' }, [idIn, nameIn]));
  }
  const notes = el('input', { value: P.notes, placeholder: P.tool === 'garment' ? 'Describe the garment, e.g. "a red wool cloak with a fur collar"' : P.tool === 'face' ? 'Style, e.g. "big sparkly anime eyes, thick outline"' : 'Optional notes for the artist model' });
  notes.onchange = () => { P.notes = notes.value; P.prompt = null; renderPanel(); };
  toolBody.push(notes);
  const promptBox = el('textarea', { class: 'prompt' });
  promptBox.value = P.prompt ?? t.prompt();
  promptBox.onchange = () => (P.prompt = promptBox.value);
  toolBody.push(el('details', {}, [el('summary', { class: 'small muted', text: 'Prompt (editable)' }), promptBox]));
  toolBody.push(el('div', { class: 'btnrow' }, [
    el('button', { class: 'pg', text: P.busy ? 'Generating…' : '✨ Generate', disabled: !st.hasKey || P.busy, onclick: runTool }),
    !st.hasKey ? el('span', { class: 'small muted', text: 'Add a key above to enable.' }) : null,
  ]));
  body.append(card(t.title, toolBody));

  if (P.result) {
    const img = el('img', { src: `data:${P.result.mimeType};base64,${P.result.data}` });
    const actions = [];
    if (P.tool === 'face') {
      if (P.faceCells) {
        const grid = el('div', { class: 'set-grid' }, P.faceCells.cells.map((c) => el('div', { class: 'set-tile' }, [el('img', { src: c.png }), el('span', { text: c.expression })])));
        actions.push(grid, notesList((P.faceCells.notes || []).map((n) => ({ kind: 'warn', text: n }))));
        actions.push(el('button', { class: 'pg', text: '💾 Save face set', onclick: saveFaceSet }));
      }
    } else {
      actions.push(el('button', { class: 'pg', text: 'Import as a new puppet →', onclick: importResult }));
    }
    actions.push(el('a', { href: img.src, download: `gemini-${P.tool}.png`, text: 'Download PNG', class: 'small' }));
    body.append(card('Result (draft)', [
      el('div', { class: 'ai-result' }, [img]),
      P.resultText ? el('div', { class: 'small muted', text: P.resultText }) : null,
      P.usage ? kv([['Tokens', `${P.usage.totalTokens ?? '?'} (${P.usage.promptTokens ?? '?'} in / ${P.usage.outputTokens ?? '?'} out)`]]) : null,
      ...actions,
    ]));
  }
  ov.append(modal);
}

async function runTool() {
  const host = getHost();
  const t = TOOLS[P.tool];
  const prompt = P.prompt ?? t.prompt();
  let images = [];
  if (P.tool !== 'face') {
    const src = P.source === 'file' ? (P.file ? await fileToImage(P.file) : null) : await currentSourceImage();
    if (!src) return host.toast(P.source === 'file' ? 'Choose an image file first.' : 'Open an image (New from image) or upload one.', 'bad');
    images = [src];
  }
  if (!confirmSpend(`${t.title}: 1 Gemini image generation.`)) return;
  P.busy = true;
  renderPanel();
  try {
    const out = await generateImage(prompt, images);
    P.result = out.images[0];
    P.resultText = out.text;
    P.usage = out.usage;
    P.faceCells = null;
    if (P.tool === 'face') P.faceCells = await sliceFace(false);
  } catch (e) {
    host.toast(e.message, 'bad');
  } finally {
    P.busy = false;
    renderPanel();
  }
}

async function sliceFace(save) {
  const res = await fetch('/api/face-sets/from-sheet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataBase64: P.result.data, feature: P.feature || 'eyes', id: P.setId, name: P.setName || P.setId, save }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

async function saveFaceSet() {
  const host = getHost();
  if (!P.setId) return host.toast('Give the face set an id first.', 'bad');
  try {
    await sliceFace(true);
    const { loadAssets } = await import('./app.js');
    await loadAssets(true);
    host.toast(`Saved face set "${P.setId}" — pick it in the Face step.`, 'ok');
    document.getElementById('overlay').hidden = true;
    host.rerender();
  } catch (e) {
    host.toast(e.message, 'bad');
  }
}

async function importResult() {
  const host = getHost();
  try {
    const name = `ai-${P.tool}-${Date.now().toString(36)}.png`;
    const res = await fetch('/api/import/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, dataBase64: P.result.data }),
    });
    const summary = await res.json();
    if (!res.ok) throw new Error(summary.error);
    const comp = TOOLS[P.tool].composition;
    if (comp) {
      await fetch(`/api/import/sessions/${summary.id}/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ layers: { composition: comp } }),
      });
    }
    document.getElementById('overlay').hidden = true;
    const { openSessionById } = await import('./importer.js');
    await openSessionById(summary.id, 'layout');
    host.toast('AI sheet imported as a draft — check the tags in Views & layers.', 'ok');
  } catch (e) {
    host.toast(e.message, 'bad');
  }
}
