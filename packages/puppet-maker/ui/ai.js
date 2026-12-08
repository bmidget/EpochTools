// AI tie-in: Gemini with the user's own API key (docs/puppets/ai-assist.md).
// The key lives only in this browser (localStorage) and goes only to Google. Every call is an
// explicit action with a confirmation; results are drafts (new import sessions / face sets).
import {
  DEFAULT_IMAGE_MODELS, DEFAULT_TEXT_MODELS, buildImageRequest, buildVisionJsonRequest, buildListModelsRequest,
  imageModelsFrom, textModelsFrom, keyStatus, looksLikeKey, parseImageResponse, parseJsonResponse,
  layersPrompt, backViewPrompt, garmentPrompt, faceSetPrompt, rigDefPrompt, rigDefToSettingsPatch,
  sheetQaPrompt, parseSheetQaResponse, heroPrompt, gearPrompt,
} from '../src/engine/gemini.ts';
import { getHost } from './importer.js';

const KEY = 'puppetMaker.gemini.key';
const MODEL = 'puppetMaker.gemini.model';
const MODELS = 'puppetMaker.gemini.models';
const TEXT_MODEL = 'puppetMaker.gemini.textModel';
const TEXT_MODELS = 'puppetMaker.gemini.textModels';
const THINKING = 'puppetMaker.gemini.thinking';
const FORGOTTEN = 'puppetMaker.gemini.forgotten';
let verified = null; // null = not checked this session
let hubKeyAvailable = false;
let hubKeyLoaded = false;
const listeners = new Set();

/** Checks if Puppet Maker is running alongside EpochToolsHub with a gitignored gemini-ai-key file. */
export async function probeHubKey(force = false) {
  if (!force && (localStorage.getItem(KEY) || sessionStorage.getItem(FORGOTTEN))) return false;
  try {
    const res = await fetch('/api/hub-gemini-key', { cache: 'no-store' });
    if (!res.ok) return false;
    const data = await res.json();
    hubKeyAvailable = !!data.available;
    if (data.available && data.key) {
      localStorage.setItem(KEY, String(data.key).trim());
      sessionStorage.removeItem(FORGOTTEN);
      hubKeyLoaded = true;
      verified = null;
      changed();
      return true;
    }
  } catch {
    // standalone without hub
  }
  return false;
}

// Auto-probe once when loaded in the browser
if (typeof window !== 'undefined' && typeof fetch === 'function') {
  void probeHubKey(false);
}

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
export function aiTextModel() {
  return localStorage.getItem(TEXT_MODEL) || DEFAULT_TEXT_MODELS[0];
}
export function aiThinking() {
  return localStorage.getItem(THINKING) || 'low';
}
export function aiStatus() {
  const st = keyStatus(aiKey(), verified);
  return { ...st, verified: st.state === 'verified', model: aiModel(), textModel: aiTextModel() };
}

function knownModels() {
  try {
    const list = JSON.parse(localStorage.getItem(MODELS) || '[]');
    return list.length ? list : DEFAULT_IMAGE_MODELS;
  } catch {
    return DEFAULT_IMAGE_MODELS;
  }
}

function knownTextModels() {
  try {
    const list = JSON.parse(localStorage.getItem(TEXT_MODELS) || '[]');
    return list.length ? list : DEFAULT_TEXT_MODELS;
  } catch {
    return DEFAULT_TEXT_MODELS;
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
  const tModels = textModelsFrom(data);
  if (tModels.length) localStorage.setItem(TEXT_MODELS, JSON.stringify(tModels));
  changed();
  return models;
}

/** One multimodal vision → JSON call (the caller has already confirmed with the user). */
export async function analyzeRigDef(prompt, images = []) {
  const req = buildVisionJsonRequest(aiKey(), aiTextModel(), prompt, images, aiThinking());
  const res = await fetch(req.url, req.init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Gemini error ${res.status}`);
  const out = parseJsonResponse(data);
  if (!out.data) throw new Error(out.blocked ? `No JSON returned (${out.blocked}). ${out.text}` : `Could not parse JSON from Gemini response. ${out.text.slice(0, 240)}`);
  return out;
}

/** One image generation call (the caller has already confirmed with the user). */
export async function generateImage(prompt, images = []) {
  const req = buildImageRequest(aiKey(), aiModel(), prompt, images, aiThinking());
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

/** PNG (base64) of the current session's example image (if set), or null. */
async function currentExampleImage() {
  const host = getHost();
  if (!host.session?.hasExample) return null;
  const res = await fetch(host.sess('/example.png'));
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

async function renderLayoutTemplateImage() {
  const w = 1280;
  const h = 720;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  const box = (x, y, bw, bh, label, color) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(x, y, bw, bh);
    ctx.fillStyle = color;
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = label.split('\n');
    lines.forEach((line, i) => ctx.fillText(line, x + bw / 2, y + bh / 2 + (i - (lines.length - 1) / 2) * 18));
    ctx.restore();
  };

  // Left half = FRONT, Right half = BACK — Hair is horizontally separated from Shirt & Cloak!
  const blue = '#3b82f6';
  const orange = '#f97316';
  // Col 1: Front Base Body (full height w/ feet) + Front Pants
  box(20, 20, 185, 420, 'FRONT BASE BODY\n(headless, 2 arms,\nfull legs + bare feet)', blue);
  box(20, 465, 185, 235, 'FRONT PANTS', blue);
  // Col 2: Front Detached Head + Front Hair (tall isolated cell) + Front Boots/Gloves
  box(230, 20, 175, 130, 'FRONT HEAD\n(bald, blank face)', blue);
  box(230, 175, 175, 315, 'FRONT HAIR\n(empty white face hole)', blue);
  box(230, 520, 175, 180, 'FRONT BOOTS\n& GLOVES', blue);
  // Col 3: Front Shirt (no head/skin) + Front Cloak (standalone)
  box(430, 20, 190, 270, 'FRONT SHIRT\n(open neck, no skin)', blue);
  box(430, 320, 190, 380, 'FRONT CLOAK\n(standalone)', blue);

  // Col 4: Back Shirt + Back Cloak
  box(660, 20, 190, 270, 'BACK SHIRT\n(no head/skin)', orange);
  box(660, 320, 190, 380, 'BACK CLOAK\n(standalone)', orange);
  // Col 5: Back Detached Head + Back Hair + Back Boots/Gloves
  box(875, 20, 175, 130, 'BACK HEAD\n(bald)', orange);
  box(875, 175, 175, 315, 'BACK HAIR\n(1 cohesive piece)', orange);
  box(875, 520, 175, 180, 'BACK BOOTS\n& GLOVES', orange);
  // Col 6: Back Base Body + Back Pants
  box(1075, 20, 185, 420, 'BACK BASE BODY\n(headless, 2 arms,\nfull legs + bare feet)', orange);
  box(1075, 465, 185, 235, 'BACK PANTS', orange);

  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return { mimeType: 'image/png', data: await blobToBase64(blob) };
}

function confirmSpend(what, modelName = aiModel()) {
  return confirm(
    `${what}\n\nThis sends the image and prompt from your browser to Google Gemini (model ${modelName}) using YOUR API key, and spends your Google AI credits.\n\nContinue?`
  );
}

// ---------------------------------------------------------------------------
// panel
// ---------------------------------------------------------------------------

const P = { tool: 'layers', source: 'current', file: null, result: null, rigResult: null, qaResult: null, qaBusy: false, useTemplate: true, useIdealRef: false, idealChoiceSession: null, idealFile: null, idealPreviewUrl: null, sourceInput: null, sourceInputName: null, faceCells: null, sheetKind: 'auto', busy: false, notes: '', prompt: null };

function setIdealFile(file) {
  if (P.idealPreviewUrl) {
    URL.revokeObjectURL(P.idealPreviewUrl);
    P.idealPreviewUrl = null;
  }
  P.idealFile = file || null;
  if (file) P.idealPreviewUrl = URL.createObjectURL(file);
  P.prompt = null;
  renderPanel();
}

function pickIdealFile() {
  const input = document.getElementById('fileInput');
  input.onchange = async () => {
    const f = input.files?.[0] || null;
    input.value = '';
    if (f) {
      P.useIdealRef = true;
      const host = getHost();
      if (host.session && host.setExampleFile) {
        await host.setExampleFile(f);
        P.idealChoiceSession = host.session.id;
        setIdealFile(null);
      } else {
        setIdealFile(f);
      }
    } else {
      renderPanel();
    }
  };
  input.click();
}

function currentSheetKind(host) {
  if (P.sheetKind === 'layered' || P.sheetKind === 'single_image') return P.sheetKind;
  if (host.settings?.layers?.composition) return host.settings.layers.composition;
  return host.layers?.layered ? 'layered' : 'single_image';
}

const TOOLS = {
  layers: {
    title: 'Split into layers',
    help: 'Turns a finished character into a flat-white layered sheet: headless body-suit base (front + back, both arms & full legs/feet) plus detached bald head, hair, shirt, cloak, pants, shoes, and gloves in non-overlapping zones.',
    prompt: () => layersPrompt(P.notes, P.useTemplate),
    composition: 'layered',
  },
  rigDef: {
    title: 'Joints, areas & masks',
    help: 'Uses a vision-capable text Gemini model to inspect the current working image (either the cut-up layered sheet or a single character image) and return JSON for joint spots, seams, over/under painting areas (bands), and full object/part masks — then applies them directly into the working puppet.',
    prompt: () => {
      const host = getHost();
      const s = host.session;
      const islands = (host.layout?.islands || []).filter((i) => i.kind === 'major').map((i) => ({ id: i.id, bounds: i.bounds }));
      const hasExample = Boolean(P.useIdealRef && (P.idealFile || host.session?.hasExample));
      return rigDefPrompt({
        width: s?.width || 1024,
        height: s?.height || 1024,
        sheetKind: currentSheetKind(host),
        islands,
        hasIdealImage: hasExample,
        notes: P.notes,
      });
    },
    composition: null,
    isVisionJson: true,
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
    help: 'Generates a set of eyes, brows, a nose or a mouth in every expression (a 3 × 3 grid), slices it and saves it to the face library.',
    prompt: () => faceSetPrompt(P.feature || 'eyes', P.notes),
    composition: null,
  },
};

export function openAiPanel(tool) {
  if (tool) P.tool = tool;
  renderPanel();
  if (!aiKey()) {
    void probeHubKey(false).then((loaded) => {
      if (loaded) renderPanel();
    });
  }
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
  const tModels = knownTextModels();
  const textModelSel = el('select');
  for (const m of tModels) textModelSel.add(new Option(m, m));
  if (!tModels.includes(aiTextModel())) textModelSel.add(new Option(aiTextModel(), aiTextModel()));
  textModelSel.value = aiTextModel();
  textModelSel.onchange = () => {
    localStorage.setItem(TEXT_MODEL, textModelSel.value);
    changed();
  };
  const thinkingSel = el('select');
  for (const [val, label] of [['low', 'Low (default)'], ['medium', 'Medium'], ['high', 'High'], ['off', 'Off']]) {
    thinkingSel.add(new Option(label, val));
  }
  thinkingSel.value = aiThinking();
  thinkingSel.onchange = () => {
    localStorage.setItem(THINKING, thinkingSel.value);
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
        sessionStorage.removeItem(FORGOTTEN);
        hubKeyLoaded = false;
        verified = null;
        changed();
        renderPanel();
      } }),
      !st.hasKey ? el('button', { class: 'ghost small', text: 'Load Hub key', title: 'Check EpochToolsHub/gemini-ai-key', onclick: async () => {
        const ok = await probeHubKey(true);
        host.toast(ok ? 'Loaded Gemini API key from EpochToolsHub/gemini-ai-key.' : 'No EpochToolsHub/gemini-ai-key file found.', ok ? 'ok' : 'bad');
        renderPanel();
      } }) : null,
      st.hasKey ? el('button', { class: 'ghost small', text: 'Verify (free)', onclick: async () => {
        try {
          const m = await verifyKey();
          host.toast(`Key works — ${m.length} image model(s) available.`, 'ok');
        } catch (e) {
          host.toast(e.message, 'bad');
        }
        renderPanel();
      } }) : null,
      st.hasKey ? el('button', { class: 'ghost small danger', text: 'Forget key', onclick: () => { localStorage.removeItem(KEY); sessionStorage.setItem(FORGOTTEN, '1'); hubKeyLoaded = false; verified = null; changed(); renderPanel(); } }) : null,
    ]),
    hubKeyLoaded ? el('div', { class: 'small muted', text: 'Pre-filled from EpochToolsHub/gemini-ai-key.' }) : null,
    el('label', { class: 'field' }, ['Image model', modelSel]),
    el('label', { class: 'field' }, ['Vision / JSON model', textModelSel]),
    el('label', { class: 'field' }, ['Thinking level', thinkingSel]),
    notesList([
      { kind: 'info', text: 'Stored only in this browser (localStorage). Requests go straight from your browser to Google — never through the studio server, never into data/.' },
      { kind: 'info', text: 'Get a key at aistudio.google.com. Image generation is billed to your Google account; check Google’s current pricing.' },
    ]),
  ]));

  // tools
  const tools = seg(null, Object.entries(TOOLS).map(([k, t]) => [k, t.title]), P.tool, (v) => { P.tool = v; P.result = null; P.rigResult = null; P.qaResult = null; P.sourceInput = null; P.sourceInputName = null; P.faceCells = null; P.prompt = null; renderPanel(); });
  const t = TOOLS[P.tool];
  const toolBody = [tools, el('div', { class: 'small muted', text: t.help })];
  if (P.tool === 'rigDef') {
    if (host.session && P.idealChoiceSession !== host.session.id) {
      P.idealChoiceSession = host.session.id;
      P.useIdealRef = Boolean(host.session.hasExample);
    }
    const detected = host.layers?.layered ? 'layered' : 'single_image';
    toolBody.push(seg('Sheet kind sent to AI', [
      ['auto', `Auto (${detected === 'layered' ? 'Cut-up layered sheet' : 'Single image'})`],
      ['layered', 'Cut-up layered sheet'],
      ['single_image', 'Single image'],
    ], P.sheetKind, (v) => { P.sheetKind = v; P.prompt = null; renderPanel(); }));
    toolBody.push(seg('Use full example image as ideal reference?', [
      ['no', 'Working image only'],
      ['yes', 'Yes — use example image'],
    ], P.useIdealRef ? 'yes' : 'no', (v) => {
      P.useIdealRef = v === 'yes';
      P.prompt = null;
      if (P.useIdealRef && !P.idealFile && !host.session?.hasExample) {
        pickIdealFile();
        return;
      }
      renderPanel();
    }));
    if (P.useIdealRef) {
      const hasSessionEx = Boolean(host.session?.hasExample);
      const exLabel = P.idealFile ? P.idealFile.name : hasSessionEx ? (host.session.exampleName || 'Session example image') : 'No example image attached yet.';
      toolBody.push(el('div', { class: 'btnrow' }, [
        el('button', { class: 'small', text: (P.idealFile || hasSessionEx) ? 'Change example image…' : 'Attach example image…', onclick: pickIdealFile }),
        P.idealFile ? el('button', { class: 'ghost small', text: 'Remove', onclick: () => { P.useIdealRef = false; setIdealFile(null); } }) : null,
        el('span', { class: 'small muted', text: exLabel }),
      ]));
    }
    const previews = [];
    if (host.session) {
      previews.push(el('div', { class: 'ai-preview-box' }, [
        el('div', { class: 'small muted', text: `Working sprite (${host.session.width} × ${host.session.height})` }),
        el('img', { src: host.sess('/source.png'), alt: 'Working image preview' }),
      ]));
    } else {
      previews.push(el('div', { class: 'small muted', text: 'No working image open — open or import an image first.' }));
    }
    if (P.useIdealRef && (P.idealPreviewUrl || host.session?.hasExample)) {
      const exSrc = P.idealPreviewUrl || host.sess('/example.png');
      const exName = P.idealFile?.name || host.session?.exampleName || 'session example';
      previews.push(el('div', { class: 'ai-preview-box' }, [
        el('div', { class: 'small muted', text: `Ideal example (${exName})` }),
        el('img', { src: exSrc, alt: 'Ideal example image preview' }),
      ]));
    }
    toolBody.push(el('div', { class: 'ai-previews' }, previews));
  } else if (P.tool !== 'face') {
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
    if (P.tool === 'layers' && P.source === 'current' && host.session) {
      toolBody.push(el('div', { class: 'ai-preview-box compact' }, [
        el('div', { class: 'small muted', text: `Current image (${host.session.width} × ${host.session.height})` }),
        el('img', { src: host.sess('/source.png'), alt: 'Current image preview' }),
      ]));
    }
  }
  if (P.tool === 'layers') {
    const tplCb = el('input', { type: 'checkbox' });
    tplCb.checked = P.useTemplate;
    tplCb.onchange = () => { P.useTemplate = tplCb.checked; P.prompt = null; renderPanel(); };
    toolBody.push(el('label', { class: 'small', style: 'display:flex;align-items:center;gap:6px;' }, [tplCb, 'Send visual layout template as Image 2 (keeps Hair separated from Shirt & Cloak)']));
  }
  if (P.tool === 'garment') {
    const slot = el('select');
    for (const s of ['jacket', 'shirt', 'pants', 'shoes', 'gloves', 'hair', 'hat']) slot.add(new Option(s, s));
    slot.value = P.slot || 'jacket';
    slot.onchange = () => { P.slot = slot.value; P.prompt = null; renderPanel(); };
    toolBody.push(el('label', { class: 'field' }, ['Slot', slot]));
  }
  if (P.tool === 'face') {
    toolBody.push(seg('Feature', [['eyes', 'Eyes'], ['brows', 'Brows'], ['mouth', 'Mouth'], ['nose', 'Nose']], P.feature || 'eyes', (v) => { P.feature = v; P.prompt = null; renderPanel(); }));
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

  if (P.rigResult) {
    const s = P.rigResult.summary;
    body.append(card('Joint & Area Definitions (ready to apply)', [
      kv([
        ['Base assignments', String(s.assignments)],
        ['Garment tags', String(s.tags)],
        ['Joint seams', String(s.seams)],
        ['Joint pivots', String(s.pivots)],
        ['Part masks', String(s.masks)],
        ['Over/under areas', String(s.bands)],
      ]),
      el('details', {}, [
        el('summary', { class: 'small muted', text: 'Raw JSON' }),
        el('pre', { class: 'small', style: 'max-height:180px;overflow:auto;', text: JSON.stringify(P.rigResult.patch, null, 2) }),
      ]),
      el('div', { class: 'btnrow' }, [
        el('button', { class: 'pg', text: '✓ Apply to working puppet', onclick: applyRigResult }),
      ]),
    ]));
  }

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
      if (P.tool === 'layers') {
        actions.push(el('button', { class: 'ghost small', text: P.qaBusy ? 'Checking…' : '🔍 Check sheet (AI QA)', disabled: P.qaBusy, onclick: runSheetQa }));
      }
    }
    actions.push(el('a', { href: img.src, download: `gemini-${P.tool}.png`, text: 'Download PNG', class: 'small' }));
    const qaNodes = [];
    if (P.qaResult) {
      qaNodes.push(notesList(
        P.qaResult.ok
          ? [{ kind: 'ok', text: 'AI QA passed — no overlapping pieces, missing limbs, leaked skin, or checkerboard detected.' }]
          : P.qaResult.issues.map((iss) => ({ kind: 'warn', text: iss }))
      ));
      if (!P.qaResult.ok && P.qaResult.fixNotes) {
        qaNodes.push(el('div', { class: 'btnrow' }, [
          el('button', { class: 'small', text: '✨ Regenerate with QA fixes', onclick: () => {
            P.notes = P.notes ? `${P.notes}; ${P.qaResult.fixNotes}` : P.qaResult.fixNotes;
            P.prompt = null;
            P.qaResult = null;
            runTool();
          } }),
        ]));
      }
    }
    body.append(card('Result (draft)', [
      el('div', { class: 'ai-result' }, [img]),
      P.resultText ? el('div', { class: 'small muted', text: P.resultText }) : null,
      P.usage ? kv([['Tokens', `${P.usage.totalTokens ?? '?'} (${P.usage.promptTokens ?? '?'} in / ${P.usage.outputTokens ?? '?'} out)`]]) : null,
      ...qaNodes,
      ...actions,
    ]));
  }
  ov.append(modal);
}

async function runTool() {
  const host = getHost();
  const t = TOOLS[P.tool];
  if (t.isVisionJson) {
    if (!host.session) return host.toast('Open a working image first so AI can analyze it and apply the definitions.', 'bad');
    if (P.useIdealRef && !P.idealFile && !host.session.hasExample) return host.toast('Attach the full example image first, or switch to "Working image only".', 'bad');
    await host.ensureLayout();
    const freshHost = getHost();
    const prompt = P.prompt ?? t.prompt();
    const src = await currentSourceImage();
    if (!src) return host.toast('Could not load the current working image.', 'bad');
    const images = [src];
    if (P.useIdealRef) {
      const ex = P.idealFile ? await fileToImage(P.idealFile) : await currentExampleImage();
      if (ex) images.push(ex);
    }
    const label = images.length > 1
      ? `${t.title}: 1 Gemini vision/JSON analysis (working image + full example reference).`
      : `${t.title}: 1 Gemini vision/JSON analysis.`;
    if (!confirmSpend(label, aiTextModel())) return;
    P.busy = true;
    renderPanel();
    try {
      const out = await analyzeRigDef(prompt, images);
      const islandIds = (freshHost.layout?.islands || []).map((i) => i.id);
      const converted = rigDefToSettingsPatch(out.data, {
        width: freshHost.session.width,
        height: freshHost.session.height,
        islandIds,
      });
      P.rigResult = { ...converted, raw: out.data, usage: out.usage };
      P.usage = out.usage;
      host.toast('Joint & area definitions ready — click Apply to update the working puppet.', 'ok');
    } catch (e) {
      host.toast(e.message, 'bad');
    } finally {
      P.busy = false;
      renderPanel();
    }
    return;
  }
  const prompt = P.prompt ?? t.prompt();
  let images = [];
  let sourceInput = null;
  let sourceInputName = null;
  if (P.tool !== 'face') {
    const src = P.source === 'file' ? (P.file ? await fileToImage(P.file) : null) : await currentSourceImage();
    if (!src) return host.toast(P.source === 'file' ? 'Choose an image file first.' : 'Open an image (New from image) or upload one.', 'bad');
    images = [src];
    sourceInput = src;
    sourceInputName = P.source === 'file' ? (P.file?.name || 'example.png') : (host.session?.sourceName || 'example.png');
    if (P.tool === 'layers' && P.useTemplate) {
      images.push(await renderLayoutTemplateImage());
    }
  }
  if (!confirmSpend(`${t.title}: 1 Gemini image generation.`, aiModel())) return;
  P.busy = true;
  P.qaResult = null;
  renderPanel();
  try {
    const out = await generateImage(prompt, images);
    P.result = out.images[0];
    P.resultText = out.text;
    P.usage = out.usage;
    P.sourceInput = sourceInput;
    P.sourceInputName = sourceInputName;
    P.faceCells = null;
    if (P.tool === 'face') P.faceCells = await sliceFace(false);
  } catch (e) {
    host.toast(e.message, 'bad');
  } finally {
    P.busy = false;
    renderPanel();
  }
}

async function runSheetQa() {
  if (!P.result) return;
  const host = getHost();
  if (!confirmSpend('Check sheet (AI QA): 1 Gemini vision check.', aiTextModel())) return;
  P.qaBusy = true;
  renderPanel();
  try {
    const req = buildVisionJsonRequest(aiKey(), aiTextModel(), sheetQaPrompt(), [P.result], aiThinking());
    const res = await fetch(req.url, req.init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `Gemini error ${res.status}`);
    const out = parseSheetQaResponse(data);
    if (!out.qa) throw new Error('Could not parse QA JSON response.');
    P.qaResult = out.qa;
    host.toast(out.qa.ok ? 'AI QA passed!' : `AI QA found ${out.qa.issues.length} issue(s).`, out.qa.ok ? 'ok' : 'bad');
  } catch (e) {
    host.toast(e.message, 'bad');
  } finally {
    P.qaBusy = false;
    renderPanel();
  }
}

async function applyRigResult() {
  if (!P.rigResult) return;
  const host = getHost();
  if (!host.session) return host.toast('No active working session.', 'bad');
  try {
    await host.patchSettings(P.rigResult.patch);
    document.getElementById('overlay').hidden = true;
    // AI coordinates are estimates: check the seams against the automatic cut (seamCheck.ts) and offer
    // to keep the automatic seam wherever the AI one would tear the puppet
    const flagged = {};
    for (const v of ['front', 'back']) {
      if (!P.rigResult.patch.cut?.[v]?.seams) continue;
      try {
        const c = await host.api(host.sess(`/cut/${v}`));
        const ids = [...new Set((c.checks || []).filter((k) => k.level === 'bad' || k.fix === 'auto-seam').flatMap((k) => (k.seam ? [k.seam] : k.seams || [])))];
        if (ids.length && c.autoSeams) flagged[v] = { ids, cut: c };
      } catch {
        /* no figure in that view */
      }
    }
    const views = Object.keys(flagged);
    if (views.length) {
      const list = views.map((v) => `${v}: ${flagged[v].ids.join(', ')}`).join('\n');
      if (confirm(`Some AI seams disagree with the automatic cut and would likely tear the puppet:\n\n${list}\n\nUse the automatic seams for those? (You can still adjust them in "Cut & define parts".)`)) {
        const cut = {};
        for (const v of views) {
          const { ids, cut: c } = flagged[v];
          const want = new Set(ids);
          cut[v] = { ...(host.settings.cut?.[v] || {}), seams: [...c.seams.filter((x) => !want.has(x.id)), ...c.autoSeams.filter((x) => want.has(x.id))] };
        }
        await host.patchSettings({ cut });
        host.toast(`Applied the AI definitions; kept the automatic seams for ${views.map((v) => flagged[v].ids.length).reduce((a, b) => a + b, 0)} joint(s).`, 'ok');
        return;
      }
    }
    host.toast('Applied AI joint, area & mask definitions to the working puppet.', 'ok');
  } catch (e) {
    host.toast(e.message, 'bad');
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
    const payload = { name, dataBase64: P.result.data };
    if (P.sourceInput?.data) {
      payload.exampleBase64 = P.sourceInput.data;
      payload.exampleName = P.sourceInputName || 'example.png';
    }
    const res = await fetch('/api/import/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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

// ---------------------------------------------------------------------------
// Standalone Hero & Gear Prompt Studio (works with or without a Gemini key)
// ---------------------------------------------------------------------------

const PS = {
  tab: 'hero',
  heroDesc: '',
  heightFeet: 5,
  heightInches: 8,
  heroBodyType: 'standard',
  heroNotes: '',
  gearDesc: '',
  gearSlot: 'cloak',
  gearBodyType: 'standard',
  gearNotes: '',
  styleRef: null, // { mimeType, data, name } | null
  busy: false,
  result: null,
};

export function openPromptStudio() {
  const ov = document.getElementById('overlay');
  ov.hidden = false;
  renderPromptStudio();
}

function currentStudioPrompt() {
  if (PS.tab === 'hero') {
    return heroPrompt({
      description: PS.heroDesc,
      heightFeet: PS.heightFeet,
      heightInches: PS.heightInches,
      bodyType: PS.heroBodyType,
      notes: PS.heroNotes,
    });
  }
  return gearPrompt({
    description: PS.gearDesc,
    slot: PS.gearSlot,
    bodyType: PS.gearBodyType,
    notes: PS.gearNotes,
  });
}

function renderPromptStudio() {
  const ov = document.getElementById('overlay');
  const host = getHost();
  const st = aiStatus();
  const modal = el('div', { class: 'ov-modal' });

  const closeBtn = el('button', { class: 'ghost small', text: '✕ Close', onclick: () => (ov.hidden = true) });
  modal.append(
    el('div', { class: 'ov-head' }, [
      el('b', { text: '📝 Hero & Gear Prompt Generator' }),
      el('span', { class: 'muted small', text: 'Write a short description — game height, A-pose & sprite-separation standards are injected automatically' }),
      closeBtn,
    ])
  );

  const body = el('div', { style: 'padding: 16px; display: flex; flex-direction: column; gap: 12px;' });
  body.append(
    el('div', { class: 'seg' }, [
      ['hero', '🧍 Hero Character'],
      ['gear', '🧥 Clothing / Gear'],
    ].map(([k, label]) =>
      el('button', {
        type: 'button',
        class: PS.tab === k ? 'on' : '',
        text: label,
        onclick: () => {
          PS.tab = k;
          PS.result = null;
          renderPromptStudio();
        },
      })
    ))
  );

  const promptPreview = el('textarea', {
    class: 'prompt',
    id: 'promptStudioOutput',
    rows: '14',
    style: 'width: 100%; min-height: 240px; font-family: monospace; font-size: 12px;',
  });
  const refreshPreview = () => {
    promptPreview.value = currentStudioPrompt();
  };

  if (PS.tab === 'hero') {
    const descIn = el('textarea', {
      rows: '3',
      placeholder: 'Describe your Hero (e.g. "A wiry elven rogue with olive skin and pointed ears")',
      style: 'width: 100%;',
    });
    descIn.value = PS.heroDesc;
    descIn.oninput = () => {
      PS.heroDesc = descIn.value;
      refreshPreview();
    };

    const ftIn = el('input', { type: 'number', min: '1', max: '12', style: 'width: 64px;' });
    ftIn.value = String(PS.heightFeet);
    ftIn.oninput = () => {
      PS.heightFeet = Number(ftIn.value) || 5;
      refreshPreview();
    };

    const inIn = el('input', { type: 'number', min: '0', max: '11', step: '0.5', style: 'width: 64px;' });
    inIn.value = String(PS.heightInches);
    inIn.oninput = () => {
      PS.heightInches = Number(inIn.value) || 0;
      refreshPreview();
    };

    const btSel = el('select', {});
    for (const [v, l] of [['standard', 'Standard'], ['slim', 'Slim'], ['curvy', 'Curvy'], ['stout', 'Stout']]) {
      btSel.append(el('option', { value: v, text: l }));
    }
    btSel.value = PS.heroBodyType;
    btSel.onchange = () => {
      PS.heroBodyType = btSel.value;
      refreshPreview();
    };

    const notesIn = el('input', { type: 'text', placeholder: 'Optional extra notes (hair color, skin tone, etc.)', style: 'width: 100%;' });
    notesIn.value = PS.heroNotes;
    notesIn.oninput = () => {
      PS.heroNotes = notesIn.value;
      refreshPreview();
    };

    body.append(
      el('label', { class: 'small', text: 'Character description' }),
      descIn,
      el('div', { style: 'display: flex; flex-wrap: wrap; gap: 12px; align-items: center;' }, [
        el('span', { class: 'small', text: 'Game height:' }),
        ftIn,
        el('span', { class: 'small muted', text: 'ft' }),
        inIn,
        el('span', { class: 'small muted', text: 'in' }),
        el('span', { class: 'small', text: 'Body type:' }),
        btSel,
      ]),
      el('label', { class: 'small', text: 'Extra notes (optional)' }),
      notesIn
    );
  } else {
    const descIn = el('textarea', {
      rows: '3',
      placeholder: 'Describe the gear (e.g. "Generate a green hooded travel cloak with gold clasp")',
      style: 'width: 100%;',
    });
    descIn.value = PS.gearDesc;
    descIn.oninput = () => {
      PS.gearDesc = descIn.value;
      refreshPreview();
    };

    const slotSel = el('select', {});
    const GEAR_OPTIONS = [
      ['cloak', 'Cloak (sleeveless front/back)'],
      ['jacket', 'Jacket (sleeved front/back)'],
      ['shirt', 'Shirt (front/back)'],
      ['pants', 'Pants (front/back)'],
      ['boots', 'Boots / Shoes (4-piece 2×2 grid)'],
      ['gloves', 'Gloves / Bracers (4-piece 2×2 grid)'],
      ['hat', 'Hat / Helm (front/back)'],
      ['hair', 'Hair (front/back)'],
    ];
    for (const [v, l] of GEAR_OPTIONS) slotSel.append(el('option', { value: v, text: l }));
    slotSel.value = PS.gearSlot;
    slotSel.onchange = () => {
      PS.gearSlot = slotSel.value;
      refreshPreview();
    };

    const btSel = el('select', {});
    for (const [v, l] of [['standard', 'Standard'], ['slim', 'Slim'], ['curvy', 'Curvy'], ['stout', 'Stout']]) {
      btSel.append(el('option', { value: v, text: l }));
    }
    btSel.value = PS.gearBodyType;
    btSel.onchange = () => {
      PS.gearBodyType = btSel.value;
      refreshPreview();
    };

    const notesIn = el('input', { type: 'text', placeholder: 'Optional extra notes (material, trim, etc.)', style: 'width: 100%;' });
    notesIn.value = PS.gearNotes;
    notesIn.oninput = () => {
      PS.gearNotes = notesIn.value;
      refreshPreview();
    };

    body.append(
      el('label', { class: 'small', text: 'Gear description' }),
      descIn,
      el('div', { style: 'display: flex; flex-wrap: wrap; gap: 12px; align-items: center;' }, [
        el('span', { class: 'small', text: 'Gear type:' }),
        slotSel,
        el('span', { class: 'small', text: 'Body type:' }),
        btSel,
      ]),
      el('label', { class: 'small', text: 'Extra notes (optional)' }),
      notesIn
    );
  }

  refreshPreview();

  const styleFileIn = el('input', {
    type: 'file',
    id: 'promptStyleFile',
    accept: 'image/*',
    onchange: async () => {
      const f = styleFileIn.files?.[0];
      if (!f) return;
      const data = await blobToBase64(f);
      PS.styleRef = { mimeType: f.type || 'image/png', data, name: f.name };
      renderPromptStudio();
    },
  });
  const styleBtns = [styleFileIn];
  if (host.session) {
    styleBtns.push(
      el('button', {
        class: 'ghost small',
        text: 'Use current sheet',
        onclick: async () => {
          const img = await currentSourceImage();
          if (img) {
            PS.styleRef = { ...img, name: 'source.png' };
            renderPromptStudio();
          } else host.toast('No current sheet image found.', 'bad');
        },
      })
    );
    if (host.session.hasExample) {
      styleBtns.push(
        el('button', {
          class: 'ghost small',
          text: 'Use current example',
          onclick: async () => {
            const img = await currentExampleImage();
            if (img) {
              PS.styleRef = { ...img, name: 'example.png' };
              renderPromptStudio();
            } else host.toast('No example image found.', 'bad');
          },
        })
      );
    }
  }
  if (PS.styleRef) {
    styleBtns.push(
      el('button', {
        class: 'ghost small',
        text: '✕ Clear image',
        onclick: () => {
          PS.styleRef = null;
          renderPromptStudio();
        },
      })
    );
  }
  const styleChildren = [el('div', { style: 'display: flex; flex-wrap: wrap; gap: 8px; align-items: center;' }, styleBtns)];
  if (PS.styleRef) {
    styleChildren.push(
      el('div', { style: 'display: flex; align-items: center; gap: 8px; margin-top: 6px;' }, [
        el('img', {
          src: `data:${PS.styleRef.mimeType};base64,${PS.styleRef.data}`,
          style: 'height: 56px; width: 56px; object-fit: contain; border: 1px solid #334155; border-radius: 4px; background: #fff;',
        }),
        el('span', { class: 'small muted', text: `Attached: ${PS.styleRef.name}` }),
      ])
    );
  }
  body.append(
    el('label', { class: 'small', text: 'Style reference image (attached to Gemini & saved as example)' }),
    el('div', {}, styleChildren)
  );

  const copyBtn = el('button', {
    class: 'pg',
    text: '📋 Copy Prompt',
    onclick: async () => {
      const text = promptPreview.value;
      try {
        await navigator.clipboard.writeText(text);
        host.toast('Prompt copied to clipboard!', 'ok');
      } catch {
        promptPreview.select();
        document.execCommand('copy');
        host.toast('Prompt copied!', 'ok');
      }
    },
  });

  const runBtn = el('button', {
    class: 'ghost',
    text: PS.busy ? 'Generating…' : '✨ Run with Gemini',
    disabled: !st.hasKey || PS.busy,
    title: st.hasKey ? `Generate image using ${st.model}` : 'Add a Gemini API key in ✨ AI to run directly',
    onclick: async () => {
      if (!confirmSpend(`Generate ${PS.tab === 'hero' ? 'Hero' : PS.gearSlot} sheet: 1 Gemini image generation.`, st.model)) return;
      PS.busy = true;
      PS.result = null;
      renderPromptStudio();
      try {
        const images = PS.styleRef ? [{ mimeType: PS.styleRef.mimeType, data: PS.styleRef.data }] : [];
        const out = await generateImage(promptPreview.value, images);
        if (out.images.length) {
          PS.result = out.images[0];
          host.toast('Generated! Click "Import as draft" to load it.', 'ok');
        } else {
          host.toast(out.blocked ? `Gemini blocked: ${out.blocked}` : 'No image returned.', 'bad');
        }
      } catch (e) {
        host.toast(e.message || String(e), 'bad');
      } finally {
        PS.busy = false;
        renderPromptStudio();
      }
    },
  });

  const btnRow = [copyBtn, runBtn];
  if (PS.result) {
    btnRow.push(
      el('button', {
        class: 'pg',
        text: '→ Import as draft',
        onclick: async () => {
          const name = `prompt-${PS.tab}-${Date.now().toString(36)}.png`;
          const payload = { name, dataBase64: PS.result.data };
          if (PS.styleRef?.data) {
            payload.exampleBase64 = PS.styleRef.data;
            payload.exampleName = PS.styleRef.name || 'style-ref.png';
          }
          const res = await fetch('/api/import/sessions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const summary = await res.json();
          if (res.ok) {
            await fetch(`/api/import/sessions/${summary.id}/settings`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ layers: { composition: 'layered' }, meta: { category: 'hero' } }),
            });
            ov.hidden = true;
            const { openSessionById } = await import('./importer.js');
            await openSessionById(summary.id, 'layout');
            host.toast('Imported as a Hero layered draft!', 'ok');
          }
        },
      }),
      el('a', {
        href: `data:${PS.result.mimeType};base64,${PS.result.data}`,
        download: `prompt-${PS.tab}-${Date.now().toString(36)}.png`,
        text: '⬇ Download PNG',
        class: 'small',
        style: 'align-self: center;',
      })
    );
  }

  body.append(
    el('label', { class: 'small', text: 'Generated prompt (ready to paste to your agent)' }),
    promptPreview,
    el('div', { class: 'btnrow' }, btnRow)
  );

  if (PS.result) {
    body.append(
      el('img', {
        src: `data:${PS.result.mimeType};base64,${PS.result.data}`,
        style: 'max-width: 100%; max-height: 260px; object-fit: contain; border: 1px solid #334155; border-radius: 6px;',
      })
    );
  }

  modal.append(body);
  ov.innerHTML = '';
  ov.append(modal);
}
