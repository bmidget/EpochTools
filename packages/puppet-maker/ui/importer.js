// The Create / Edit workspace. One document at a time — an import session (a puppet being
// built from an image) or a saved puppet — walks through:
//   Build:   source → background → views & layers → cut → joints   (import sessions only)
//   Dress:   outfit & layers (garments, fit, body type)              (sections/outfit.js)
//   Face:    eyes / brows / nose / mouth, placement                (sections/face.js)
//   Animate: clips with stops & holds, the ideal animation set        (sections/animate.js)
//   Finish:  save (name, replaces, export)
// The Dress / Face / Animate sections are separate modules rendered through `host()`.
import { SheetView, paintChecker, loadImage, imageData, colorizeMap, outlineMap } from './sheetview.js';
import { renderPuppetFrame, preloadPuppet, makePoseFrame, loadImg, whenLoaded, drawJointedSprite, flapAngle } from './renderer.js';
import { seamDiagram, SEAM_HELP, SEAM_EXTEND, GUIDE_ORDER, badReason, toolExample, hairDiagram, chestDiagram, chainDiagram, chainFor } from './seamguide.js';
import { PLAN_INFO, PLAN_ORDER, PLAN_RECIPES, ADDON_RECIPES, GAIT_PATTERNS, creatureDiagram, gaitPhases } from './bodyplans.js';
import { openArtGuide } from './artguide.js';
import { formatStature } from '../src/engine/stature.ts';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ROLES = ['head', 'neck', 'torso', 'arm_l', 'arm_r', 'leg_l', 'leg_r'];
const BASE_COLOR = {
  head: [255, 96, 96], neck: [255, 180, 110], torso: [80, 160, 255], arm_l: [80, 220, 120], arm_r: [240, 200, 60],
  leg_l: [190, 100, 255], leg_r: [255, 140, 50], forearm_l: [30, 160, 90], forearm_r: [200, 150, 20],
  palm_l: [150, 255, 180], palm_r: [255, 230, 140], shin_l: [140, 60, 220], shin_r: [225, 100, 20],
  foot_l: [225, 170, 255], foot_r: [255, 195, 140],
  hair_back: [120, 80, 210], hair_l: [0, 210, 220], hair_r: [255, 90, 200],
  breast_l: [255, 160, 195], breast_r: [255, 120, 165],
};
const EXTRA_COLORS = [[0, 220, 220], [255, 80, 200], [120, 120, 255], [250, 250, 110], [170, 255, 255], [255, 150, 150], [140, 255, 90]];
const BASE_LABEL = {
  head: 'Head', neck: 'Neck', torso: 'Torso', arm_l: 'Arm L', arm_r: 'Arm R', leg_l: 'Leg L', leg_r: 'Leg R',
  forearm_l: 'Forearm L', forearm_r: 'Forearm R', palm_l: 'Hand L', palm_r: 'Hand R',
  shin_l: 'Shin L', shin_r: 'Shin R', foot_l: 'Foot L', foot_r: 'Foot R', figure: 'Whole body (cut it)',
};
function hashStr(t) {
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
  return h >>> 0;
}
function partColor(id) {
  return BASE_COLOR[id] || EXTRA_COLORS[hashStr(id) % EXTRA_COLORS.length];
}
/** Parts of a view as last reported by the server (falls back to the classic six). */
function viewParts(v = S.view) {
  const fromCut = S.cut[v]?.parts;
  if (fromCut) return fromCut;
  const custom = S.settings?.parts?.[v]?.custom || [];
  return [...ROLES.map((id) => ({ id, label: BASE_LABEL[id], kind: id.split('_')[0] })), ...custom];
}
function partLabel(id, v = S.view) {
  return viewParts(v).find((p) => p.id === id)?.label || BASE_LABEL[id] || id;
}
// legacy shims used across the file
const ROLE_COLOR = new Proxy({}, { get: (_t, id) => partColor(String(id)) });
const ROLE_LABEL = new Proxy({}, { get: (_t, id) => partLabel(String(id)) });
const SEAMS = {
  neck: { label: 'Neck', child: 'head' },
  shoulder_l: { label: 'Shoulder L', child: 'arm_l' },
  shoulder_r: { label: 'Shoulder R', child: 'arm_r' },
  hip_l: { label: 'Hip L', child: 'leg_l' },
  hip_r: { label: 'Hip R', child: 'leg_r' },
  crotch: { label: 'Between legs', child: 'leg_r' },
  elbow_l: { label: 'Elbow L', child: 'forearm_l', joint: true },
  elbow_r: { label: 'Elbow R', child: 'forearm_r', joint: true },
  wrist_l: { label: 'Wrist L', child: 'palm_l', joint: true },
  wrist_r: { label: 'Wrist R', child: 'palm_r', joint: true },
  knee_l: { label: 'Knee L', child: 'shin_l', joint: true },
  knee_r: { label: 'Knee R', child: 'shin_r', joint: true },
  ankle_l: { label: 'Ankle L', child: 'foot_l', joint: true },
  ankle_r: { label: 'Ankle R', child: 'foot_r', joint: true },
};
const seamLabel = (s) => SEAMS[s.id]?.label || `Cut: ${partLabel(s.child || s.id)}`;
const seamChild = (s) => s.child || SEAMS[s.id]?.child || s.id;
const PART_KINDS = [
  ['hair', 'Hair lock (front)', 'head'], ['hair_back', 'Back hair (behind body)', 'head'],
  ['breast', 'Breast (soft bounce)', 'torso'], ['soft', 'Soft body (belly…)', 'torso'],
  ['cloth', 'Cloth / cape', 'torso'], ['tail', 'Tail', 'torso'], ['wing', 'Wing (flaps)', 'torso'],
  ['leg', 'Leg (walks)', 'torso'], ['arm', 'Arm', 'torso'],
  ['extra_arm', 'Extra arm', 'torso'], ['extra_leg', 'Extra leg', 'torso'], ['accessory', 'Accessory (rigid)', 'torso'],
];
const planOf = () => S.settings?.plan || 'humanoid';
const STEPS = [
  { id: 'source', group: 'Build', title: 'Source image', sub: 'Pick, drop or paste a sheet' },
  { id: 'background', group: 'Build', title: 'Remove background', sub: 'Checker, solid colour or alpha' },
  { id: 'layout', group: 'Build', title: 'Views & layers', sub: 'Front, back, garments, loose parts' },
  { id: 'cut', group: 'Build', title: 'Cut & define parts', sub: 'Seams, joints, lasso, extra parts' },
  { id: 'rig', group: 'Build', title: 'Joints & motion', sub: 'Pivots, layers, springs, flex test' },
  { id: 'outfit', group: 'Dress', title: 'Outfit & layers', sub: 'Garments, fit, body type' },
  { id: 'face', group: 'Face', title: 'Face', sub: 'Eyes, brows, nose, mouth' },
  { id: 'animate', group: 'Animate', title: 'Animations', sub: 'Stops & holds, the ideal set' },
  { id: 'size', group: 'Finish', title: 'Height & lineup', sub: 'Feet & inches, side by side' },
  { id: 'preview', group: 'Finish', title: 'Save', sub: 'Name, replaces, export' },
];
/** Steps rendered by section modules (hooks.sections). */
const EXT_STEPS = new Set(['outfit', 'face', 'animate', 'size']);
/** Steps that need an import session (the image pipeline). */
const BUILD_STEPS = new Set(['source', 'background', 'layout', 'cut', 'rig']);
const BACKDROPS = [
  ['checker', 'Checker'], ['dark', 'Dark'], ['light', 'Light'], ['magenta', 'Magenta'],
  ['green', 'Green'], ['mask', 'Mask'], ['split', 'Before / After'],
];
const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const S = {
  session: null,
  settings: null,
  /** A saved puppet opened without an import session: { puppet, editable }. */
  doc: null,
  /** Layered-sheet info from /layers (tags, fits, bands, garments). */
  layers: null,
  step: 'source',
  view: 'front',
  library: null,
  // step data (null = stale)
  bg: null,
  variants: null,
  variantsLoading: false,
  layout: null,
  cut: { front: null, back: null },
  build: null,
  buildVersion: 0,
  // images
  sourceImg: null,
  cutoutImg: null,
  layoutMap: null,
  layoutOverlay: null,
  layoutOutline: null,
  cutOverlay: { front: null, back: null },
  cutMapData: { front: null, back: null },
  // ui
  backdrop: 'checker',
  split: 0.5,
  selectedIsland: null,
  hoverIsland: null,
  cutTool: 'seams',
  guide: null,
  cutPlace: null,
  selSeam: null,
  recipe: null,
  match: { on: false, colors: [], tolerance: 45 },
  picking: false,
  bgTool: null,
  bgBrush: 14,
  paintColor: '#2b1d16',
  isolate: false,
  brushRole: 'arm_l',
  brushSize: 14,
  overlayAlpha: 0.45,
  editSeams: null,
  showAutoSeams: true,
  /** Freehand seam drawing: { mode: 'hips' } (hip line through the crotch) or { mode: 'seam', id }. */
  seamDraw: null,
  flex: { on: false, sweep: true, angle: 70, t: 0 },
  /** Rig step tools: 'pivots' (default) | 'fingers' (lasso a hand's finger region). */
  rigTool: 'pivots',
  fingersHand: 'hand_r',
  rigSel: null,
  preview: { preset: 'walk_natural', playing: true, speed: 1, side: 'auto', item: '', hand: 'right_hand', guides: true, pivots: false, frames: {}, idx: 0 },
  presets: [],
  items: [],
  busy: 0,
  undo: [],
  redo: [],
  saved: null,
};

let view;
let hooks = {};
let stage;
let animTimer = null;
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  const ct = res.headers.get('Content-Type') || '';
  const data = ct.includes('json') ? await res.json() : null;
  if (!res.ok) throw new Error(data?.error || res.statusText);
  return data;
}
const sess = (sub = '') => `/api/import/sessions/${S.session.id}${sub}`;
const bust = () => `?v=${Date.now()}`;

async function busy(fn) {
  S.busy++;
  renderBusy();
  try {
    return await fn();
  } catch (err) {
    toast(err.message || String(err), 'bad');
    console.error(err);
    return null;
  } finally {
    S.busy--;
    renderBusy();
  }
}

function renderBusy() {
  let el = $('importBusy');
  if (!el) {
    el = document.createElement('div');
    el.id = 'importBusy';
    el.className = 'busy';
    $('viewport').appendChild(el);
  }
  el.hidden = S.busy === 0;
  el.textContent = 'Working…';
}

let toastTimer = null;
function toast(msg, kind = '') {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast ' + kind;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), kind === 'bad' ? 6000 : 3000);
}

// ---------------------------------------------------------------------------
// Settings sync (with undo / redo)
// ---------------------------------------------------------------------------

const STAGE_OF = { background: 0, assignments: 1, output: 1, parts: 2, cut: 2, fill: 3, rig: 3, meta: 3, layers: 3 };

function invalidateFrom(stageIdx) {
  if (stageIdx <= 0) {
    S.bg = null;
    S.variants = null;
  }
  if (stageIdx <= 1) {
    S.layout = null;
  }
  S.layers = null;
  if (stageIdx <= 2) {
    S.cut = { front: null, back: null };
  }
  S.build = null;
  S.preview.frames = {};
}

async function patchSettings(patch, { replace = false, record = true } = {}) {
  if (!S.session) return;
  // garment tags / composition change which islands make up the body
  if (patch.layers && ('tags' in patch.layers || 'composition' in patch.layers)) patch = { ...patch, assignments: patch.assignments ?? S.settings.assignments };
  if (record) {
    S.undo.push(JSON.stringify(S.settings));
    if (S.undo.length > 60) S.undo.shift();
    S.redo = [];
  }
  const stageIdx = Math.min(...Object.keys(patch).map((k) => STAGE_OF[k] ?? 0));
  await busy(async () => {
    const res = await api(sess('/settings') + (replace ? '?replace=1' : ''), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    S.settings = res.settings;
  });
  invalidateFrom(replace ? 0 : stageIdx);
  await refreshStep();
}

async function undo() {
  if (!S.undo.length) return;
  S.redo.push(JSON.stringify(S.settings));
  await patchSettings(JSON.parse(S.undo.pop()), { replace: true, record: false });
}
async function redo() {
  if (!S.redo.length) return;
  S.undo.push(JSON.stringify(S.settings));
  await patchSettings(JSON.parse(S.redo.pop()), { replace: true, record: false });
}

let debounceTimers = {};
function debounced(key, ms, fn) {
  clearTimeout(debounceTimers[key]);
  debounceTimers[key] = setTimeout(fn, ms);
}

// ---------------------------------------------------------------------------
// Session lifecycle
// ---------------------------------------------------------------------------

async function openSession(summary) {
  S.doc = null;
  S.session = summary;
  S.settings = summary.settings;
  S.undo = [];
  S.redo = [];
  S.saved = summary.savedAs || null;
  invalidateFrom(0);
  S.sourceImg = await loadImage(sess('/source.png') + bust());
  sessionStorage.setItem('puppetMaker.importSession', summary.id);
}

function closeSession() {
  S.session = null;
  S.doc = null;
  S.settings = null;
  S.undo = [];
  S.redo = [];
  invalidateFrom(0);
  sessionStorage.removeItem('puppetMaker.importSession');
  S.step = 'source';
  stopAnim();
  renderAll();
}

/** Permanently deletes the current working session and its uploaded source image from disk. */
export async function discardSession() {
  if (!S.session) return;
  const name = S.session.sourceName || S.session.id;
  if (!confirm(`Permanently discard "${name}" and delete its uploaded source file?\n\nThis cannot be undone.`)) return;
  const id = S.session.id;
  await busy(async () => {
    await api(`/api/import/sessions/${id}`, { method: 'DELETE' });
    closeSession();
    toast(`Discarded "${name}" and deleted its uploaded file.`, 'ok');
  });
}

async function fileToDataUrl(file) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return new Promise((r) => {
    const fr = new FileReader();
    fr.onload = () => r(fr.result);
    fr.readAsDataURL(blob);
  });
}

export async function importFile(file) {
  await busy(async () => {
    const b64 = await fileToDataUrl(file);
    const summary = await api('/api/import/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name || 'pasted.png', dataBase64: b64 }),
    });
    await openSession(summary);
    await goStep('background');
  });
}

async function importLibrary(item) {
  await busy(async () => {
    const summary = await api('/api/import/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ libraryPath: item.path }),
    });
    await openSession(summary);
    await goStep('background');
  });
}

// ---------------------------------------------------------------------------
// Documents & the section host
// ---------------------------------------------------------------------------

/** Opens a saved puppet (no import session) — Dress / Face / Animate / Save only. */
export async function openPuppetDoc(puppet, { editable = false, step = 'animate' } = {}) {
  S.session = null;
  S.settings = null;
  S.undo = [];
  S.redo = [];
  invalidateFrom(0);
  S.doc = { puppet, editable };
  S.saved = puppet.origin === 'playground' ? puppet.id : null;
  sessionStorage.removeItem('puppetMaker.importSession');
  sessionStorage.setItem('puppetMaker.openPuppet', puppet.id);
  await goStep(BUILD_STEPS.has(step) ? 'animate' : step);
}

/** Opens an import session by id (e.g. after "Edit" on a saved puppet). */
export async function openSessionById(id, step = 'outfit') {
  const summary = await api(`/api/import/sessions/${id}`);
  sessionStorage.removeItem('puppetMaker.openPuppet');
  await openSession(summary);
  await goStep(step);
}

/** Starts over at the source step (new puppet from an image). */
export function newFromImage() {
  sessionStorage.removeItem('puppetMaker.openPuppet');
  closeSession();
}

/** Puppet-level fields (face, outfit swaps, body type, replaces, animation choices). */
function currentMeta() {
  if (S.doc) {
    const p = S.doc.puppet;
    return { bodyType: p.bodyType, features: p.features, outfit: p.outfit, replaces: p.replaces, animations: p.animations, height: p.height, crown: p.rig?.crown, layerOrder: p.layerOrder };
  }
  return S.settings?.meta || {};
}

async function patchMeta(patch) {
  if (S.session) {
    await patchSettings({ meta: patch });
    return true;
  }
  if (S.doc) {
    if (!S.doc.editable) {
      toast('This is a master puppet — it stays read-only. Build a new puppet and set "Replaces" to take its place.', 'bad');
      return false;
    }
    const ok = await busy(async () => {
      const res = await api(`/api/puppets/${S.doc.puppet.id}/meta`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      // keep the loaded rig (resolved sprite roots); take the rig fields a meta edit can change
      const r = res.puppet.rig || {};
      const rig = { ...S.doc.puppet.rig, pixelsPerUnit: r.pixelsPerUnit ?? S.doc.puppet.rig?.pixelsPerUnit };
      if (r.crown) rig.crown = r.crown;
      else delete rig.crown;
      S.doc.puppet = { ...S.doc.puppet, ...res.puppet, rig };
      return true;
    });
    if (ok) await refreshStep();
    return !!ok;
  }
  return false;
}

async function setExampleFile(file) {
  if (!S.session || !file) return;
  await busy(async () => {
    const b64 = await fileToDataUrl(file);
    const summary = await api(sess('/example'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name || 'example.png', dataBase64: b64 }),
    });
    S.session = summary;
    S.buildVersion++;
  });
  renderAll();
  toast(`Saved "${file.name || 'example.png'}" as the example image.`, 'ok');
}

async function clearExampleImage() {
  if (!S.session) return;
  await busy(async () => {
    const summary = await api(sess('/example'), { method: 'DELETE' });
    S.session = summary;
    S.buildVersion++;
  });
  renderAll();
  toast('Example image cleared — using actual sprite as default.', 'ok');
}

function browseExampleFile() {
  const input = document.getElementById('fileInput');
  input.onchange = () => {
    const f = input.files?.[0];
    input.value = '';
    if (f) void setExampleFile(f);
  };
  input.click();
}

/** Everything a section module needs (sections/*.js). */
function host() {
  return {
    kind: S.session ? 'session' : S.doc ? 'puppet' : 'none',
    step: S.step,
    session: S.session,
    settings: S.settings,
    layout: S.layout,
    ensureLayout: () => (S.session ? ensureLayout() : Promise.resolve(null)),
    setExampleFile,
    clearExampleImage,
    discardSession,
    build: S.build,
    layers: S.layers,
    puppet: S.build?.puppet || S.doc?.puppet || null,
    garments: S.build?.garments || [],
    editable: S.session ? true : !!S.doc?.editable,
    meta: currentMeta(),
    patchMeta,
    patchLayers: (patch) => patchSettings({ layers: patch }),
    patchSettings,
    goStep,
    api,
    busy,
    toast,
    sess: (sub) => sess(sub),
    rerender: renderAll,
    refresh: refreshStep,
    ui: { el, card, slider, seg, kv, notesList, swatch },
    dom: { controls: $('stepControls'), toolbar: $('toolbar'), viewport: $('viewport'), strip: $('strip'), inspector: $('inspector') },
    sheetView: view,
    sourceImg: S.sourceImg,
  };
}
export function getHost() {
  return host();
}

/** Builds the draft rig in the background (for the live preview dock). */
export async function ensureDraft() {
  if (!S.session || S.build) return S.build;
  try {
    await ensureBuild();
    renderSteps();
  } catch {
    /* the cut may not be ready yet */
  }
  return S.build;
}

// ---------------------------------------------------------------------------
// Data refresh per step
// ---------------------------------------------------------------------------

async function ensureBackground() {
  if (S.bg) return;
  const [bg, img] = await Promise.all([api(sess('/background')), loadImage(sess('/cutout.png') + bust())]);
  S.bg = bg;
  S.cutoutImg = img;
}

async function ensureLayout() {
  await ensureBackground();
  if (S.layout) return;
  const [layout, mapImg] = await Promise.all([api(sess('/layout')), loadImage(sess('/layout-map.png') + bust())]);
  S.layout = layout;
  S.layoutMap = imageData(mapImg);
  rebuildLayoutOverlay();
}

async function ensureCut(v) {
  await ensureLayout();
  if (S.cut[v]) return;
  const [cut, mapImg] = await Promise.all([api(sess('/cut/' + v)), loadImage(sess(`/cut/${v}.png`) + bust())]);
  S.cut[v] = cut;
  S.cutMapData[v] = imageData(mapImg);
  rebuildCutOverlay(v);
  S.editSeams = null;
}

/** Coloured part overlay; with "isolate" only the selected part is shown strongly. */
function rebuildCutOverlay(v = S.view) {
  const cut = S.cut[v];
  if (!cut || !S.cutMapData[v]) return;
  const roles = cut.roles || [];
  S.cutOverlay[v] = colorizeMap(S.cutMapData[v], (code) => {
    const id = roles[code - 1];
    if (!id) return null;
    const c = partColor(id);
    if (S.isolate && id !== S.brushRole) return [12, 14, 20, 235];
    return [...c, 255];
  });
}

async function ensureBuild() {
  await ensureLayout();
  if (S.build) return;
  const build = await api(sess('/build'));
  S.buildVersion++;
  const root = `__import/${S.session.id}/${S.buildVersion}`;
  build.puppet.rig.spriteRoot = root;
  build.puppet.spriteRoot = root;
  // garment drafts: version their folder too so edits never show stale sprites
  for (const g of build.garments || []) g.spriteRoot = g.spriteRoot.replace(`__import/${S.session.id}/`, `${root}/`);
  S.build = build;
  S.preview.frames = {};
  S.preview.phys = {};
  await whenLoaded(preloadPuppet(build.puppet));
  hooks.onBuild?.(build);
}

/** Layered-sheet info (garment tags, fits, bands, pieces). */
async function ensureLayers() {
  if (!S.session || S.layers) return;
  S.layers = await api(sess('/layers'));
}

async function ensurePresetsAndItems() {
  if (S.presets.length) return;
  const data = await api('/api/puppets?scope=merged');
  S.presets = data.presets;
  S.items = data.items;
}

/** Draft from a saved puppet (no import session): same shape as a session build. */
function docBuild() {
  const p = S.doc.puppet;
  return { puppet: p, garments: [], layered: p.composition === 'layered', views: [], sprites: [], notes: [], warnings: [], scale: 1 };
}

async function refreshStep() {
  if (!S.session && !S.doc) {
    renderAll();
    return;
  }
  if (S.doc) {
    S.build = docBuild();
    await busy(async () => {
      if (S.step === 'preview') await ensurePresetsAndItems();
      await hooks.sections?.enter?.(S.step, host());
    });
    renderAll();
    return;
  }
  await busy(async () => {
    if (S.step === 'background') await ensureBackground();
    if (S.step === 'layout') {
      await ensureLayout();
      await ensureLayers();
      rebuildLayoutOverlay();
    }
    if (EXT_STEPS.has(S.step)) {
      await ensureBuild();
      await ensureLayers();
      await hooks.sections?.enter?.(S.step, host());
    }
    if (S.step === 'cut') await ensureCut(S.view);
    if (S.step === 'rig') {
      await ensureCut(S.view);
      await ensureBuild();
    }
    if (S.step === 'preview') {
      await ensurePresetsAndItems();
      await ensureBuild();
      await loadPreviewFrames();
    }
  });
  renderAll();
}

async function goStep(step) {
  if (!S.session && step !== 'source' && !(S.doc && !BUILD_STEPS.has(step))) return;
  if (S.step !== step) hooks.sections?.leave?.(S.step);
  S.step = step;
  sessionStorage.setItem('puppetMaker.importStep', step);
  stopAnim();
  renderAll();
  await refreshStep();
  if (step === 'rig' || step === 'preview') startAnim();
}

// ---------------------------------------------------------------------------
// Rendering: shell
// ---------------------------------------------------------------------------

function renderAll() {
  hooks.onRender?.(host());
  if (EXT_STEPS.has(S.step) && (S.session || S.doc)) {
    renderSteps();
    $('sheetCanvas').hidden = true;
    stage.hidden = true;
    const lib = $('libraryView');
    if (lib) lib.hidden = true;
    hooks.sections?.render?.(S.step, host());
    return;
  }
  hooks.sections?.hide?.();
  renderSteps();
  renderControls();
  renderToolbar();
  renderInspector();
  renderStrip();
  setupViewport();
}

function stepIndex(id) {
  return STEPS.findIndex((s) => s.id === id);
}

function renderSteps() {
  const ol = $('steps');
  ol.innerHTML = '';
  const cur = stepIndex(S.step);
  let group = '';
  STEPS.forEach((st, i) => {
    if (st.group !== group) {
      group = st.group;
      ol.appendChild(el('li', { class: 'group', text: group }));
    }
    const li = document.createElement('li');
    const locked = S.doc ? BUILD_STEPS.has(st.id) : !S.session && i > 0;
    const done = S.session && i < cur;
    li.className = (i === cur ? 'active' : done ? 'done' : '') + (locked ? ' locked' : '');
    li.title = locked && S.doc ? 'This puppet was not built from an image in this studio (or is a master puppet): its cut is fixed.' : '';
    li.innerHTML = `<span class="num">${locked && S.doc ? '🔒' : done ? '✓' : i + 1}</span><span><div>${st.title}</div><div class="sub">${st.sub}</div></span>`;
    li.addEventListener('click', () => !locked && goStep(st.id));
    ol.appendChild(li);
  });
}

function el(tag, attrs = {}, children = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of [].concat(children)) if (c != null) e.append(c);
  return e;
}

function slider(label, { min, max, step = 1, value, auto, fmt = (v) => v, onInput, onChange, hint }) {
  const autoText = () => (auto !== undefined && auto !== null ? `auto · ${fmt(auto)}` : 'auto');
  const val = el('span', { class: 'val', text: value == null ? autoText() : fmt(value) });
  const input = el('input', { type: 'range', min, max, step, value: value ?? auto ?? min });
  input.addEventListener('input', () => {
    val.textContent = fmt(Number(input.value));
    if (autoBox) autoBox.checked = false;
    onInput?.(Number(input.value));
  });
  input.addEventListener('change', () => onChange(Number(input.value)));
  let autoBox = null;
  const row = el('div', { class: 'row' }, [input, val]);
  if (auto !== undefined) {
    autoBox = el('input', { type: 'checkbox' });
    autoBox.checked = value == null;
    autoBox.addEventListener('change', () => {
      if (autoBox.checked) {
        val.textContent = autoText();
        onChange(null);
      } else onChange(Number(input.value));
    });
    row.append(el('label', { class: 'check', title: 'Use the detected value' }, [autoBox, 'Auto']));
  }
  return el('div', { class: 'field', title: hint || '' }, [el('span', { text: label }), row]);
}

function seg(label, options, value, onPick, hint) {
  const wrap = el('div', { class: 'seg' });
  for (const [v, text, tip] of options) {
    wrap.append(el('button', { class: v === value ? 'on' : '', title: tip || '', text, onclick: () => onPick(v) }));
  }
  return label ? el('div', { class: 'field', title: hint || '' }, [el('span', { text: label }), wrap]) : wrap;
}

function notesList(items) {
  const ul = el('ul', { class: 'notes' });
  for (const it of items) {
    const text = typeof it === 'string' ? it : it.text;
    const kind = typeof it === 'string' ? 'warn' : it.kind;
    ul.append(el('li', { class: kind, text }));
  }
  return ul;
}

function card(title, children) {
  return el('div', { class: 'card' }, [title ? el('h4', { text: title }) : null, ...[].concat(children)]);
}

function kv(pairs) {
  const dl = el('dl', { class: 'kv' });
  for (const [k, v] of pairs) dl.append(el('dt', { html: String(k) }), el('dd', { html: String(v) }));
  return dl;
}

function swatch(c) {
  return `<span class="swatch" style="background:rgb(${c[0]},${c[1]},${c[2]})"></span>`;
}

function navButtons(nextLabel, nextStep, extra = []) {
  const i = stepIndex(S.step);
  return el('div', { class: 'btnrow' }, [
    i > 0 ? el('button', { class: 'ghost', text: '← Back', onclick: () => goStep(STEPS[i - 1].id) }) : null,
    ...extra,
    nextStep ? el('button', { text: nextLabel, onclick: () => goStep(nextStep) }) : null,
  ]);
}

// ---------------------------------------------------------------------------
// Controls (left panel) per step
// ---------------------------------------------------------------------------

function renderControls() {
  const box = $('stepControls');
  box.innerHTML = '';
  const add = (...n) => box.append(...n.filter(Boolean));

  if (S.step === 'source') {
    const dz = el('div', { class: 'dropzone', html: '<b>Drop an image here</b><br/>or click to browse · or paste (Ctrl+V)<br/><span class="small">PNG, JPEG, WebP… checkerboard, solid or transparent backgrounds</span>' });
    dz.addEventListener('click', browse);
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('hot'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('hot'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('hot');
      const f = e.dataTransfer?.files?.[0];
      if (f) importFile(f);
    });
    add(el('p', { class: 'small muted', text: 'Start from a character sheet: a front view and (ideally) a back view of the same character, either as whole figures or with arms/legs drawn separately. Animals, spiders, insects and birds work too.' }), dz,
      card('Drawing a new sheet?', [
        el('div', { class: 'small', html: 'See what a sheet that cuts perfectly looks like — for humanoids, four-legged animals, spiders, insects, birds, wings and tails — with a template for the artist and an example you can try right away.' }),
        el('button', { class: 'pg small', text: '🎨 Open the artist guide', onclick: showArtGuide }),
      ]));
    if (S.session) {
      add(card('Actual sprite (used for all defs)', [
        kv([['File', S.session.sourceName], ['Size', `${S.session.width} × ${S.session.height}`]]),
        el('div', { class: 'btnrow' }, [
          el('button', { class: 'ghost small', text: 'Use a different image', title: 'Pick or drop another image (this one stays saved as a session)', onclick: closeSession }),
          el('button', { class: 'ghost small danger', text: '⟲ Reset this image', onclick: resetAll }),
          el('button', { class: 'ghost small danger', text: '🗑 Discard & delete file', title: 'Permanently delete this working session and its uploaded source image from disk', onclick: discardSession }),
        ]),
      ]));
      const exUrl = S.session.hasExample ? sess('/example.png') + bust() : sess('/source.png') + bust();
      add(card('Example / ideal image', [
        el('p', { class: 'small muted', text: 'Optional reference of the assembled character (used by AI tools). Defaults to the actual sprite if not set.' }),
        kv([['Status', S.session.hasExample ? (S.session.exampleName || 'Custom example') : 'Same as actual sprite (default)']]),
        el('div', { class: 'ai-preview-box compact' }, [
          el('img', { src: exUrl, alt: 'Example image preview' }),
        ]),
        el('div', { class: 'btnrow' }, [
          el('button', { class: 'small', text: S.session.hasExample ? 'Replace example…' : 'Attach example…', onclick: browseExampleFile }),
          S.session.hasExample ? el('button', { class: 'ghost small', text: 'Use actual sprite', onclick: clearExampleImage }) : null,
        ]),
      ]));
      add(navButtons('Remove background →', 'background'));
    } else {
      add(el('p', { class: 'small muted', text: 'Or pick one of the existing sheets on the right to see how it works.' }));
    }
    return;
  }

  if (S.doc && S.step === 'preview') {
    const p = S.doc.puppet;
    add(card('Puppet', [kv([
      ['Id', p.id],
      ['Origin', p.origin || 'master'],
      ['Composition', p.composition === 'layered' ? 'layered (wears outfits)' : 'single_image (no outfits)'],
      ['Replaces', p.replaces || '—'],
    ])]));
    if (S.doc.editable) {
      add(replacesCard(p.replaces || '', (v) => patchMeta({ replaces: v || null })));
      add(el('p', { class: 'small muted', text: 'Face, outfit and animation choices save as you edit them.' }));
    } else {
      add(notesList([{ kind: 'info', text: 'Master puppets stay read-only. To change one, build a new puppet (from an image) and set "Replaces" to this id — the game then uses the new puppet wherever it asks for this one.' }]));
      add(el('button', { class: 'pg', text: '+ New puppet from an image', onclick: () => hooks.onNew?.() }));
    }
    return;
  }
  if (!S.session) return;
  const bgS = S.settings.background;

  if (S.step === 'background') {
    add(
      seg('Background type', [['auto', 'Auto'], ['checker', 'Checker'], ['solid', 'Solid'], ['alpha', 'Alpha']], bgS.mode ?? 'auto',
        (v) => patchSettings({ background: { mode: v } }),
        'Auto-detected from the image border. Checker = fake transparency painted into the image.'),
      slider('Colour tolerance', {
        min: 4, max: 90, value: bgS.tolerance ?? null, auto: S.bg?.stats.tolerance ?? 28,
        hint: 'How far a colour may be from the background colours and still count as background.',
        onChange: (v) => patchSettings({ background: { tolerance: v } }),
      }),
      seg('Enclosed gaps', [['auto', 'Auto', 'Only punch out gaps that show the checker pattern'], ['all', 'All'], ['off', 'Keep']], bgS.fillHoles ?? 'auto',
        (v) => patchSettings({ background: { fillHoles: v } }),
        'Background visible between an arm and the body, inside a handle, etc.'),
      seg('Sticker border', [['auto', 'Auto'], ['rebuild', 'Rebuild'], ['remove', 'Remove'], ['off', 'Leave as is']], bgS.sticker ?? 'auto',
        (v) => patchSettings({ background: { sticker: v } }),
        'White die-cut border around the art. It hides in light checker squares, so it is measured and rebuilt.'),
      (bgS.sticker ?? 'auto') !== 'remove' && (bgS.sticker ?? 'auto') !== 'off'
        ? slider('Sticker width', {
            min: 1, max: 24, value: bgS.stickerWidth ?? null, auto: S.bg?.stats.stickerWidth || 6, fmt: (v) => v + 'px',
            onChange: (v) => patchSettings({ background: { stickerWidth: v } }),
          })
        : null,
      slider('Edge softness', {
        min: 0.5, max: 4, step: 0.25, value: bgS.feather ?? 1.5, fmt: (v) => v + 'px',
        onChange: (v) => patchSettings({ background: { feather: v } }),
      }),
      slider('Grow / shrink edge', {
        min: -3, max: 3, step: 1, value: bgS.edgeShift ?? 0, fmt: (v) => (v > 0 ? '+' : '') + v + 'px',
        onChange: (v) => patchSettings({ background: { edgeShift: v } }),
      }),
      slider('Remove specks under', {
        min: 0, max: 800, step: 4, value: bgS.despeckle ?? null, auto: 30, fmt: (v) => v + 'px²',
        onChange: (v) => patchSettings({ background: { despeckle: v } }),
      }),
      slider('Remove hairlines up to', {
        min: 0, max: 4, step: 0.5, value: bgS.removeHairlines ?? 1.5, fmt: (v) => v + 'px',
        hint: 'Thin leftover lines (JPEG seams in the checker).',
        onChange: (v) => patchSettings({ background: { removeHairlines: v } }),
      }),
      slider('Remove leftover white', {
        min: 0, max: 6, step: 1, value: bgS.whiteFringe ?? 0, fmt: (v) => (v ? v + 'px deep' : 'off'),
        hint: 'Peels near-white pixels (paper, a white mannequin, generator background) off the edges of the art and out of holes (e.g. the face opening of a hair drawing). Whites inside the art are kept. Leave off for white clothes.',
        onChange: (v) => patchSettings({ background: { whiteFringe: v } }),
      }),
      S.bg?.stats?.whiteRemoved ? el('span', { class: 'small muted', text: `${S.bg.stats.whiteRemoved} leftover white px removed.` }) : null,
      el('label', { class: 'check' }, [
        el('input', { type: 'checkbox', checked: bgS.decontaminate !== false, onchange: (e) => patchSettings({ background: { decontaminate: e.target.checked } }) }),
        'Clean edge colours (no background halo)',
      ]),
      card('Background colours', [
        el('div', { html: (bgS.palette || S.bg?.analysis.palette || []).map(swatch).join('') + (bgS.palette ? ' <span class="small muted">(picked)</span>' : ' <span class="small muted">(detected)</span>') }),
        el('div', { class: 'btnrow' }, [
          el('button', { class: 'ghost small' + (view.tool === pickerTool ? ' on' : ''), text: '🎯 Pick from image', onclick: () => { view.setTool(view.tool === pickerTool ? null : pickerTool); renderControls(); } }),
          bgS.palette ? el('button', { class: 'ghost small', text: 'Reset', onclick: () => patchSettings({ background: { palette: null } }) }) : null,
        ]),
        el('span', { class: 'small muted', text: 'Click the background to use its colour; Shift+click to add a second colour.' }),
      ]),
      card('Touch up', [
        el('div', { class: 'seg' }, Object.entries(BG_TOOLS).map(([k, t]) =>
          el('button', { class: S.bgTool === k ? 'on' : '', title: t.tip, text: t.label, onclick: () => {
            S.bgTool = S.bgTool === k ? null : k;
            setupViewport();
            renderControls();
          } }))),
        S.bgTool === 'erase' || S.bgTool === 'restore' || S.bgTool === 'paint'
          ? slider('Brush size', { min: 1, max: 80, value: S.bgBrush, fmt: (v) => v + 'px', onInput: (v) => { S.bgBrush = v; view.requestDraw(); }, onChange: (v) => (S.bgBrush = v) })
          : null,
        S.bgTool === 'paint'
          ? el('label', { class: 'check' }, [
              el('input', { type: 'color', value: S.paintColor, style: 'width:42px;height:26px;padding:0', oninput: (e) => { S.paintColor = e.target.value; } }),
              'Colour · Alt+click the art to pick one',
            ])
          : null,
        el('button', { class: 'ghost small', text: '🧹 Remove all captions & specks', title: 'Erase every island recognised as text or a speck (e.g. "FRONT VIEW")', onclick: removeCaptions }),
        el('div', { class: 'btnrow' }, [
          el('span', { class: 'small muted', text: `${(bgS.edits || []).length} edit(s) · applied after the automatic removal` }),
          (bgS.edits || []).length ? el('button', { class: 'ghost small', text: 'Undo last', onclick: () => patchSettings({ background: { edits: bgS.edits.slice(0, -1) } }) }) : null,
          (bgS.edits || []).length ? el('button', { class: 'ghost small', text: 'Clear', onclick: () => patchSettings({ background: { edits: [] } }) }) : null,
        ]),
      ]),
      el('div', { class: 'btnrow' }, [
        el('button', { class: 'pg', text: '✨ Compare all options', onclick: loadVariants }),
        el('button', { class: 'ghost', text: 'Reset', title: 'Back to the detected defaults', onclick: () => patchSettings({ background: resetBackground() }) }),
      ]),
      navButtons('Views & parts →', 'layout')
    );
    return;
  }

  if (S.step === 'layout') {
    const L = S.layers;
    const comp = S.settings.layers?.composition || 'auto';
    const cat = S.settings.meta?.category || (L?.layered ? 'hero' : 'npc');
    add(
      card('Character type', [
        seg(null, [['hero', 'Hero (Layered)'], ['npc', 'NPC'], ['monster', 'Monster']], cat,
          (v) => patchSettings({
            meta: { category: v },
            ...(v === 'hero' ? { layers: { composition: 'layered' }, plan: 'humanoid' } : {}),
          })),
        el('span', { class: 'small muted', text: cat === 'hero'
          ? 'Heroes use the layered bodysuit + separate neck/head/hair standard and wear wardrobe gear.'
          : cat === 'monster'
          ? 'Monsters use single-image / creature body plans (quadruped, spider, insect, bird, custom).'
          : 'NPCs use single-image character sheets with baked outfits.' }),
      ]),
      card('What is this image?', [
        seg(null, [['auto', 'Auto'], ['layered', 'Layered sheet'], ['single_image', 'Single image']], comp,
          (v) => patchSettings({ layers: { composition: v === 'auto' ? null : v } })),
        el('span', { class: 'small muted', html: L?.layered
          ? '<b>Layered:</b> a bare base body plus separate garments (hair, shirt, jacket/cloak, pants, shoes, gloves, hat). The puppet can wear any wardrobe outfit.'
          : '<b>Single image:</b> clothes and hair are part of the body art. The puppet is stamped <code>single_image</code> — the game never draws outfits on it.' }),
        L && L.layered ? el('div', { class: 'btnrow' }, [
          el('span', { class: 'small muted', text: `${(L.tags || []).filter((t) => t.view !== 'ignore').length} garment drawing(s) · ${L.autoTags ? 'tagged automatically' : 'tagged by you'}` }),
          !L.autoTags ? el('button', { class: 'ghost small', text: 'Auto-tag again', onclick: () => patchSettings({ layers: { tags: null } }) }) : null,
        ]) : null,
      ]),
      el('p', { class: 'small muted', text: 'Each separate shape on the sheet is an island. Click one (or use the list) to say which view it belongs to and what it is. Whole bodies are cut into parts in the next step; loose arms/legs/heads are used as-is; garments are fitted onto the body in Outfit & layers.' }),
      seg('Back view', [['sheet', 'From sheet'], ['mirror', 'Mirror front'], ['same', 'Same as front']], S.settings.output.backView,
        (v) => patchSettings({ output: { backView: v } }),
        'Puppets flip to their back side mid-turn. Without a back drawing, mirror or reuse the front.'),
      el('div', { class: 'btnrow' }, [
        el('button', { class: 'ghost small', text: 'Reset to automatic', onclick: () => patchSettings({ assignments: null }) }),
      ]),
      navButtons('Cut into parts →', 'cut')
    );
    return;
  }

  if (S.step === 'cut' && S.guide) {
    add(viewTabs(), guideCard());
    return;
  }
  if (S.step === 'cut' && S.recipe) {
    add(viewTabs(), recipeCard());
    return;
  }
  if (S.step === 'cut' && S.cutPlace) {
    add(viewTabs(), cutPlaceCard());
    return;
  }

  if (S.step === 'cut') {
    const cut = S.cut[S.view];
    const seams = currentSeams();
    const humanoid = planOf() === 'humanoid';
    add(bodyPlanCard());
    if (S.cutTool === 'seams' && humanoid) add(howToCard());
    const selSeam = S.cutTool === 'seams' && S.selSeam ? seams.find((x) => x.id === S.selSeam) : null;
    if (selSeam) add(SEAM_HELP[selSeam.id] ? seamHelpCard(selSeam.id) : customSeamCard(selSeam));
    const hasSeam = (id) => seams.some((x) => x.id === id);
    const missingPrimary = ['neck', 'shoulder_l', 'shoulder_r', 'hip_l', 'hip_r', 'crotch'].filter((id) => !hasSeam(id));
    const missingJoints = ['elbow_l', 'elbow_r', 'wrist_l', 'wrist_r', 'knee_l', 'knee_r', 'ankle_l', 'ankle_r'].filter((id) => !hasSeam(id));
    const custom = S.settings.parts?.[S.view]?.custom || [];
    add(
      viewTabs(),
      seg('Tool', [['seams', '✂ Seams'], ['paint', '🖌 Brush'], ['lasso', '⬚ Lasso'], ['erase', '⌫ Erase']], S.cutTool, (v) => {
        S.cutTool = v;
        S.picking = false;
        setupViewport();
        renderControls();
      }),
      S.cutTool === 'paint' || S.cutTool === 'erase'
        ? slider('Brush size', { min: 2, max: 60, value: S.brushSize, fmt: (v) => v + 'px', onInput: (v) => { S.brushSize = v; view.requestDraw(); }, onChange: (v) => (S.brushSize = v) })
        : null,
      S.cutTool === 'seams'
        ? el('p', { class: 'small muted', html: 'Drag handles to move a seam end, drag the line to move it. Double-click a seam to add a bend point, right-click a point to remove it.' })
        : toolHelpCard(S.cutTool),
      S.cutTool === 'seams' && humanoid && cut?.figure?.figureIslandId ? drawCutsCard() : null,
      partsPanel(cut),
      recipesCard(),
      slider('Overlay opacity', { min: 0, max: 1, step: 0.05, value: S.overlayAlpha, fmt: (v) => Math.round(v * 100) + '%', onInput: (v) => { S.overlayAlpha = v; view.requestDraw(); }, onChange: () => {} }),
      cut?.figure?.figureIslandId && humanoid
        ? card('Joint cuts', [
            el('span', { class: 'small muted', html: 'Each joint cut splits a limb into two pieces: <b>Elbow</b> → upper arm + forearm, <b>Wrist</b> → forearm + hand, <b>Knee</b> → thigh + shin, <b>Ankle</b> → shin + foot. Each piece gets its own sprite and pivot, so knees bend in the walk and odd-shaped hands/feet move cleanly.' }),
            missingJoints.length
              ? el('div', { class: 'seg' }, missingJoints.map((id) => el('button', { text: '+ ' + SEAMS[id].label, onclick: () => addJointSeam(id) })))
              : el('span', { class: 'small muted', text: 'All joints are cut.' }),
            missingPrimary.length
              ? el('div', { class: 'seg' }, missingPrimary.map((id) => el('button', { class: 'ghost', text: '+ ' + SEAMS[id].label, onclick: () => addSeam(id) })))
              : null,
            !S.settings.cut[S.view]?.seams
              ? el('div', { class: 'btnrow small' }, ['elbows', 'wrists', 'knees', 'ankles'].map((j) => {
                  const jc = { elbows: true, wrists: false, knees: true, ankles: true, ...(S.settings.cut[S.view]?.jointCuts || {}) };
                  return el('label', { class: 'check' }, [
                    el('input', { type: 'checkbox', checked: jc[j], onchange: (e) => patchCut({ jointCuts: { ...jc, [j]: e.target.checked } }) }),
                    'auto ' + j,
                  ]);
                }))
              : null,
          ])
        : null,
      el('div', { class: 'btnrow' }, [
        el('button', { class: 'ghost small', text: humanoid ? 'Auto seams' : 'Remove all cuts', title: humanoid ? 'Discard your seam edits for this view' : 'Remove every cut line of this view', onclick: () => patchCut({ seams: null }) }),
        (S.settings.cut[S.view]?.paint || []).length
          ? el('button', { class: 'ghost small', text: 'Clear paint', onclick: () => patchCut({ paint: [] }) })
          : null,
        custom.length ? el('span', { class: 'small muted', text: `${custom.length} custom part(s)` }) : null,
      ]),
      navButtons('Joints & motion →', 'rig')
    );
    return;
  }

  if (S.step === 'rig') {
    const f = S.settings.fill;
    add(
      viewTabs(),
      card('Flex test', [
        el('label', { class: 'check' }, [el('input', { type: 'checkbox', checked: S.flex.on, onchange: (e) => { S.flex.on = e.target.checked; flexPhys.clear(); view.requestDraw(); } }), 'Move everything (springs too)']),
        el('label', { class: 'check' }, [el('input', { type: 'checkbox', checked: S.flex.sweep, onchange: (e) => { S.flex.sweep = e.target.checked; } }), 'Sweep back and forth']),
        slider('Swing', { min: 0, max: 120, value: S.flex.angle, fmt: (v) => v + '°', onInput: (v) => { S.flex.angle = v; view.requestDraw(); }, onChange: () => {} }),
      ]),
      layersCard(),
      limbRulesCard(),
      S.rigSel ? motionCard(S.rigSel) : el('p', { class: 'small muted', text: 'Select a part (in the list or by clicking its pivot) to set how it moves.' }),
      handsCard(),
      gaitCard(),
      card('Soft joints (stretch)', [
        slider('Softness', { min: 0, max: 2, step: 0.05, value: f.softJoints ?? 1, fmt: (v) => (v ? Math.round(v * 100) + '%' : 'rigid'),
          hint: 'Knees, elbows, ankles and wrists bend their art around the joint (and every garment with it), thighs stay pinned to the hips. 0 = rigid paper hinges.',
          onChange: (v) => patchSettings({ fill: { softJoints: v } }) }),
        el('span', { class: 'small muted', text: 'Keeps limbs and clothes connected at big angles. Try the Flex test or the stress poses in Animations.' }),
      ]),
      card('Hidden fills', [
        slider('Joint cap', { min: 0, max: 1, step: 0.05, value: f.capDepth, fmt: (v) => Math.round(v * 100) + '%', hint: 'Rounded lip of original art kept by the part drawn on top. Invisible at rest.', onChange: (v) => patchSettings({ fill: { capDepth: v } }) }),
        slider('Underlap', { min: 0, max: 2, step: 0.05, value: f.underlapDepth, fmt: (v) => Math.round(v * 100) + '%', hint: 'Hidden extension of limbs under the body so rotating never opens a gap.', onChange: (v) => patchSettings({ fill: { underlapDepth: v } }) }),
        slider('Neck stump', { min: 0, max: 1.5, step: 0.05, value: f.neckUnderlap, fmt: (v) => Math.round(v * 100) + '%', onChange: (v) => patchSettings({ fill: { neckUnderlap: v } }) }),
        el('label', { class: 'check' }, [
          el('input', { type: 'checkbox', checked: f.fillEnclosed !== false, onchange: (e) => patchSettings({ fill: { fillEnclosed: e.target.checked } }) }),
          'Paint in the body under parts lying on it (wings, legs or arms drawn over the body)',
        ]),
        slider('Hidden fill under other parts', { min: 0, max: 60, value: f.hiddenFill ?? 8, fmt: (v) => v + 'px', hint: 'Grows each part under whatever covers it (hair behind an arm, an arm against the body).', onChange: (v) => patchSettings({ fill: { hiddenFill: v } }) }),
        seg('Fill style', [['extrude', 'Extrude'], ['mirror', 'Mirror']], f.underlapFill, (v) => patchSettings({ fill: { underlapFill: v } }),
          'Extrude continues the limb across the cut; Mirror reflects the nearby art.'),
        slider('Elbow / knee overlap', { min: 0, max: 20, value: f.jointOverlap, fmt: (v) => v + 'px', hint: 'For limbs kept as one sprite: extra rows drawn past the bend.', onChange: (v) => patchSettings({ fill: { jointOverlap: v } }) }),
      ]),
      el('div', { class: 'btnrow' }, [
        el('button', { class: 'ghost small', text: 'Reset pivots & placement', onclick: () => patchSettings({ rig: { [S.view]: {} } }) }),
        el('button', { class: 'ghost small', text: 'Reset layers & motion', onclick: () => patchPartEdits(null) }),
      ]),
      navButtons('Preview & save →', 'preview')
    );
    return;
  }

  if (S.step === 'preview') {
    const o = S.settings.output;
    const idInput = el('input', { value: o.id, spellcheck: 'false' });
    idInput.addEventListener('change', () => patchSettings({ output: { id: idInput.value.trim() } }));
    const nameInput = el('input', { value: o.name });
    nameInput.addEventListener('change', () => patchSettings({ output: { name: nameInput.value.trim() } }));
    add(
      card('Puppet', [
        el('label', { class: 'field' }, ['Name', nameInput]),
        el('label', { class: 'field' }, ['Puppet id (playground)', idInput]),
        S.settings.meta?.height
          ? el('div', { class: 'small', html: `Height <b>${formatStature(S.settings.meta.height)}</b> → ${S.build?.puppet?.size?.height ?? '…'} world units (set in <i>Height &amp; lineup</i>).` })
          : el('div', { class: 'small', style: 'color:var(--warn)', html: 'No height yet — set it in <i>Height &amp; lineup</i> so the puppet stands at the right size next to others.' }),
        slider('Sprite resolution (rig height)', { min: 250, max: 1000, step: 10, value: Math.round(o.worldHeight * o.pixelsPerUnit), fmt: (v) => v + ' px', hint: 'How many pixels tall the exported rig is (existing rigs ≈ 550). The world size comes from the height in feet.', onChange: (v) => patchSettings({ output: { pixelsPerUnit: Math.round((v / o.worldHeight) * 10) / 10 } }) }),
        seg('Back view', [['sheet', 'From sheet'], ['mirror', 'Mirror'], ['same', 'Same']], o.backView, (v) => patchSettings({ output: { backView: v } })),
        seg('Character faces', [['right', 'Right →'], ['left', '← Left']], o.facing || 'right', (v) => patchSettings({ output: { facing: v } }), 'The natural walk and run stride toward this side.'),
      ]),
      replacesCard(S.settings.meta?.replaces || '', (v) => patchSettings({ meta: { replaces: v || null } })),
      saveSummaryCard(),
      el('button', { class: 'pg', text: S.saved ? `💾 Save again as "${o.id}"` : '💾 Save to playground', onclick: save }),
      el('p', { class: 'small muted', html: 'Saves sprites to <code>data/playground/sprites/Imported/&lt;id&gt;/</code>, garments to the shared wardrobe (<code>Wardrobe/</code>) plus an import recipe, and adds the puppet to the playground. Master data is never touched.' }),
      navButtons('', null)
    );
  }
}

/** Picker for the master puppet this one stands in for (docs/puppets/format.md). */
function replacesCard(value, onPick) {
  const sel = el('select');
  sel.add(new Option('— nothing (a new puppet)', ''));
  for (const m of hooks.masterPuppets?.() || []) sel.add(new Option(`${m.name || m.id} (${m.id})`, m.id));
  sel.value = value;
  sel.addEventListener('change', () => onPick(sel.value));
  return card('Replaces master puppet', [
    sel,
    el('span', { class: 'small muted', text: 'The game uses this puppet wherever it asks for the chosen master puppet. Master files are never changed.' }),
  ]);
}

function saveSummaryCard() {
  const b = S.build;
  if (!b) return null;
  const p = b.puppet;
  const f = p.features;
  const feats = f ? ['eyes', 'brows', 'nose', 'mouth'].filter((k) => f[k]?.set).join(', ') || 'none' : 'none';
  return card('What gets saved', [kv([
    ['Composition', p.composition === 'layered' ? 'layered' : 'single_image'],
    ['Garments', (b.garments || []).map((g) => g.name).join(', ') || '—'],
    ['Face features', feats],
    ['Body type', p.bodyType || '—'],
    ['Own animation picks', Object.keys(p.animations || {}).length],
  ])]);
}

// ---------------------------------------------------------------------------
// Seam help: overview, per-seam examples, guided placement
// ---------------------------------------------------------------------------

function howToCard() {
  // open until the user collapses it once (remembered)
  const collapsed = localStorage.getItem('puppetMaker.cutHelpCollapsed') === '1';
  const det = el('details', { class: 'howto-details' });
  if (!collapsed) det.open = true;
  const summary = el('summary', { html: '<b>How cutting works</b> <span class="muted small">— example</span>' });
  summary.addEventListener('click', () => {
    // runs before the toggle: record the state the user is switching to
    localStorage.setItem('puppetMaker.cutHelpCollapsed', det.open ? '1' : '0');
  });
  det.append(
    summary,
    el('div', { class: 'howto-body' }, [
      el('div', { html: seamDiagram(null, { showAll: true, colorOf: partColor, width: 104 }) }),
      el('ul', { class: 'notes' }, [
        el('li', { class: 'info', html: 'Each <b style="color:#facc15">yellow line</b> is a cut. Everything on its far side becomes a separate part that <b>rotates around the middle of the line</b>.' }),
        el('li', { class: 'info', html: 'Shoulders run from the <b>armpit</b> up to the <b>top of the shoulder</b>; neck, elbows, knees and ankles go straight <b>across</b>.' }),
        el('li', { class: 'info', html: 'Line ends may stick out past the outline — they snap to the edge. The colours on the picture show the result.' }),
      ]),
    ])
  );
  return card(null, [
    det,
    el('button', { class: 'pg', text: '▶ Guide me step by step', onclick: () => startGuide() }),
    el('span', { class: 'small muted', text: 'Or click any yellow line for its own example.' }),
  ]);
}

function seamHelpCard(id) {
  const h = SEAM_HELP[id];
  if (!h) return null;
  return card(`Selected: ${h.title}`, [
    el('div', { class: 'seam-examples' }, [
      el('figure', {}, [el('div', { html: seamDiagram(id, { colorOf: partColor, width: 110, zoom: true }) }), el('figcaption', { text: 'Do this' })]),
      el('figure', {}, [el('div', { html: seamDiagram(id, { bad: true, colorOf: partColor, width: 110, zoom: true }) }), el('figcaption', { text: 'Not this' })]),
    ]),
    el('p', { class: 'small', text: h.result }),
    el('p', { class: 'small muted', text: '✗ ' + badReason(id) }),
    el('p', { class: 'small muted', text: '💡 ' + h.tip }),
    el('div', { class: 'btnrow' }, [
      el('button', { class: 'small', text: '✎ Re-place with 2 clicks', onclick: () => startGuide([id]) }),
      el('button', { class: 'small', text: '✏ Draw freehand', title: 'Draw this cut as a curve in one stroke', onclick: () => startSeamDraw({ mode: 'seam', id }) }),
      el('button', { class: 'ghost small', text: 'Delete', onclick: () => { const seams = currentSeams().filter((x) => x.id !== id); S.selSeam = null; patchCut({ seams }); } }),
    ]),
  ]);
}

/** Seams worth walking through for this view: existing ones plus neck/shoulders for cut parts. */
function guideQueue() {
  const seams = currentSeams();
  const fig = S.cut[S.view]?.figure;
  const loose = new Set((fig?.separate || []).map((x) => x.role));
  const want = new Set(seams.map((x) => x.id));
  if (!loose.has('head')) want.add('neck');
  if (!loose.has('arm_l')) want.add('shoulder_l');
  if (!loose.has('arm_r')) want.add('shoulder_r');
  return GUIDE_ORDER.filter((id) => want.has(id));
}

function startGuide(only) {
  S.guide = { queue: only || guideQueue(), idx: 0, clicks: [], single: !!only };
  S.cutTool = 'seams';
  localStorage.setItem('puppetMaker.cutHelpSeen', '1');
  focusGuideSeam();
  renderControls();
  setupViewport();
}

function stopGuide(message) {
  S.guide = null;
  renderControls();
  setupViewport();
  if (message) toast(message, 'ok');
}

function focusGuideSeam() {
  const g = S.guide;
  const id = g?.queue[g.idx];
  if (!id) return;
  S.selSeam = id;
}

function guideStep(delta) {
  const g = S.guide;
  g.idx += delta;
  g.clicks = [];
  if (g.idx >= g.queue.length) return stopGuide(g.single ? 'Seam placed — the coloured parts update in a moment.' : 'All seams placed — check the coloured parts, then go on to Joints & motion.');
  if (g.idx < 0) g.idx = 0;
  focusGuideSeam();
  renderControls();
  setupViewport();
}

function guideCard() {
  const g = S.guide;
  const id = g.queue[g.idx];
  const h = SEAM_HELP[id];
  const n = g.clicks.length;
  const steps = el('ol', { class: 'guide-clicks' }, h.clicks.map((c, i) =>
    el('li', { class: i < n ? 'done' : i === n ? 'now' : '', html: `<span class="num">${i + 1}</span>${c}` })));
  return card(`Step ${g.idx + 1} of ${g.queue.length} · ${h.title}`, [
    el('div', { class: 'seam-examples' }, [
      el('figure', {}, [el('div', { html: seamDiagram(id, { colorOf: partColor, width: 112, zoom: true }) }), el('figcaption', { text: 'Do this' })]),
      el('figure', {}, [el('div', { html: seamDiagram(id, { bad: true, colorOf: partColor, width: 112, zoom: true }) }), el('figcaption', { text: 'Not this' })]),
    ]),
    steps,
    el('p', { class: 'small', text: h.result }),
    el('p', { class: 'small muted', text: '💡 ' + h.tip }),
    el('div', { class: 'btnrow' }, [
      g.idx > 0 ? el('button', { class: 'ghost small', text: '← Back', onclick: () => guideStep(-1) }) : null,
      el('button', { class: 'ghost small', text: currentSeams().some((x) => x.id === id) ? 'Keep as is →' : 'Skip →', onclick: () => guideStep(1) }),
      el('button', { class: 'ghost small', text: 'Stop', onclick: () => stopGuide() }),
    ]),
    el('span', { class: 'small muted', text: 'Scroll to zoom and right-drag to pan for precise clicks. Esc cancels a click.' }),
  ]);
}

const guideTool = {
  cursor: 'crosshair',
  down(p) {
    const g = S.guide;
    if (!g) return;
    g.clicks.push({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
    if (g.clicks.length < 2) {
      renderControls();
      setHint(`Click 2 of 2 for ${SEAM_HELP[g.queue[g.idx]]?.title} — Esc to start this seam again`);
      view.requestDraw();
      return;
    }
    const id = g.queue[g.idx];
    const [e0, e1] = SEAM_EXTEND[id] || [true, true];
    const seams = JSON.parse(JSON.stringify(currentSeams())).filter((x) => x.id !== id);
    seams.push({ id, points: g.clicks.slice(0, 2), extendStart: e0, extendEnd: e1 });
    S.editSeams = seams;
    patchCut({ seams });
    guideStep(1);
  },
  paint(ctx, v) {
    const g = S.guide;
    if (!g) return;
    const id = g.queue[g.idx];
    const col = partColor(SEAMS[id]?.child || 'torso');
    ctx.lineWidth = v.px(2);
    ctx.strokeStyle = '#facc15';
    ctx.setLineDash([v.px(6), v.px(4)]);
    if (g.clicks[0] && v.hover) {
      ctx.beginPath();
      ctx.moveTo(g.clicks[0].x, g.clicks[0].y);
      ctx.lineTo(v.hover.x, v.hover.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    g.clicks.forEach((q, i) => numberedDot(ctx, v, q, i + 1, col));
    if (v.hover) {
      const n = g.clicks.length;
      const label = `${n + 1}. ${SEAM_HELP[id].clicks[n] || ''}`;
      ctx.font = `600 ${v.px(12)}px ui-sans-serif, system-ui`;
      const tw = ctx.measureText(label).width;
      const x = v.hover.x + v.px(14);
      const y = v.hover.y + v.px(22);
      ctx.fillStyle = '#0b1120e6';
      ctx.fillRect(x - v.px(4), y - v.px(13), tw + v.px(8), v.px(18));
      ctx.fillStyle = '#facc15';
      ctx.fillText(label, x, y);
    }
  },
};

function numberedDot(ctx, v, q, n, col) {
  ctx.fillStyle = rgb(col);
  ctx.strokeStyle = '#0b1120';
  ctx.lineWidth = v.px(2);
  ctx.beginPath();
  ctx.arc(q.x, q.y, v.px(9), 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#0b1120';
  ctx.font = `700 ${v.px(11)}px ui-sans-serif, system-ui`;
  ctx.textAlign = 'center';
  ctx.fillText(String(n), q.x, q.y + v.px(4));
  ctx.textAlign = 'start';
}

/** "Torso | Arm L" chips on both sides of a seam so it is obvious what the line does. */
function drawSeamSides(ctx, v, seam) {
  const frame = S.cut[S.view]?.frames?.[seam.id];
  const pts = seam.points;
  if (!frame || pts.length < 2) return;
  const a = pts[0];
  const b = pts[pts.length - 1];
  let nx = -(b.y - a.y);
  let ny = b.x - a.x;
  const len = Math.hypot(nx, ny) || 1;
  nx /= len;
  ny /= len;
  if (nx * frame.normal.x + ny * frame.normal.y < 0) {
    nx = -nx;
    ny = -ny;
  }
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const child = seam.child || SEAMS[seam.id]?.child;
  const parent = seam.parent || (SEAMS[seam.id] ? ({ crotch: 'leg_l', elbow_l: 'arm_l', elbow_r: 'arm_r', wrist_l: 'forearm_l', wrist_r: 'forearm_r', knee_l: 'leg_l', knee_r: 'leg_r', ankle_l: 'shin_l', ankle_r: 'shin_r' }[seam.id] || 'torso') : 'torso');
  const chip = (id, sign, arrow) => {
    const d = v.px(30);
    const x = mid.x + nx * d * sign;
    const y = mid.y + ny * d * sign;
    const label = (arrow ? '→ ' : '') + partLabel(id);
    ctx.font = `700 ${v.px(11)}px ui-sans-serif, system-ui`;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = rgb(partColor(id));
    ctx.strokeStyle = '#0b1120';
    ctx.lineWidth = v.px(1.5);
    ctx.beginPath();
    ctx.roundRect(x - tw / 2 - v.px(5), y - v.px(9), tw + v.px(10), v.px(17), v.px(4));
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0b1120';
    ctx.textAlign = 'center';
    ctx.fillText(label, x, y + v.px(4));
    ctx.textAlign = 'start';
  };
  chip(parent, -1, false);
  chip(child, 1, true);
}

// ---------------------------------------------------------------------------
// Brush / lasso / erase help, matching colours, recipes (long hair, chest)
// ---------------------------------------------------------------------------

const TOOL_HELP = {
  paint: {
    title: 'Brush — paint pixels into a part',
    steps: [
      'Pick the part in the <b>Parts</b> list above (it turns purple).',
      'Paint over pixels the cut put in the wrong part — e.g. a hand that went to the body.',
      'Strokes always win over seams and stay when you move seams. <b>Undo</b> (Ctrl+Z) removes the last one.',
    ],
  },
  lasso: {
    title: 'Lasso — draw around a shape',
    steps: [
      'Pick the part in the <b>Parts</b> list (or <b>+ Add part</b> for a new one).',
      'Press, drag <b>around</b> the area and release — the loop closes itself.',
      'Everything inside the loop becomes that part: perfect for irregular hands, feet and hair strands. Loops drawn later win.',
    ],
  },
  erase: {
    title: 'Erase — drop pixels from the puppet',
    steps: [
      'Paint over leftovers stuck to the figure (sticker residue, a caption touching the feet).',
      'Erased pixels are not in any part. For cleanup anywhere on the sheet use <b>Remove background → Touch up</b>.',
    ],
  },
};

function exampleRow(svgs) {
  const row = el('div', { class: 'example-row' });
  for (const svg of svgs) row.append(el('div', { html: svg }));
  return row;
}

function toolHelpCard(tool) {
  const h = TOOL_HELP[tool];
  if (!h) return null;
  const rows = [
    exampleRow(toolExample(tool === 'paint' ? 'brush' : tool, partColor)),
    el('ol', { class: 'guide-clicks' }, h.steps.map((t, i) => el('li', { class: i === 0 && tool !== 'erase' ? 'now' : '', html: `<span class="num">${i + 1}</span><span>${t}</span>` }))),
  ];
  if (tool === 'paint' || tool === 'lasso') rows.push(matchControls());
  return card(h.title, rows);
}

function matchControls() {
  const m = S.match;
  const sw = el('div', { class: 'swatches' }, m.colors.map((c, i) =>
    el('span', { class: 'swatch big', title: 'Click to remove', style: `background:rgb(${c[0]},${c[1]},${c[2]})`, onclick: () => { m.colors.splice(i, 1); renderControls(); } })));
  return el('div', { class: 'match-box' + (m.on ? ' on' : '') }, [
    el('label', { class: 'check' }, [
      el('input', { type: 'checkbox', checked: m.on, onchange: (e) => { m.on = e.target.checked; if (m.on && !m.colors.length) startPicking(); renderControls(); } }),
      el('b', { text: 'Only matching colours' }),
    ]),
    el('span', { class: 'small muted', text: 'Sample the colours of what you want (e.g. dark hair + its highlight). A rough loop then takes only those pixels.' }),
    m.on ? exampleRow(toolExample('match', partColor)) : null,
    m.on ? el('div', { class: 'btnrow' }, [
      el('button', { class: 'ghost small' + (S.picking ? ' on' : ''), text: S.picking ? '✓ Done picking' : '🎯 Pick colours', onclick: () => (S.picking ? stopPicking() : startPicking()) }),
      sw,
    ]) : null,
    m.on ? slider('Colour tolerance', { min: 10, max: 120, value: m.tolerance, onInput: (v) => (m.tolerance = v), onChange: (v) => (m.tolerance = v) }) : null,
  ]);
}

function startPicking() {
  S.picking = true;
  setupViewport();
  renderControls();
}
function stopPicking() {
  S.picking = false;
  setupViewport();
  renderControls();
}

const colorPickTool = {
  cursor: 'copy',
  down(p) {
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    if (x < 1 || y < 1 || x >= S.session.width - 1 || y >= S.session.height - 1) return;
    if (!S.sourceData) S.sourceData = imageData(S.sourceImg);
    const d = S.sourceData;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const i = ((y + dy) * d.width + x + dx) * 4;
      r += d.data[i];
      g += d.data[i + 1];
      b += d.data[i + 2];
    }
    S.match.colors.push([Math.round(r / 9), Math.round(g / 9), Math.round(b / 9)]);
    if (S.match.colors.length > 8) S.match.colors.shift();
    S.match.on = true;
    renderControls();
  },
};

const RECIPES = {
  hair: {
    title: 'Long hair',
    diagram: (focus) => hairDiagram(partColor, focus),
    intro: 'Big hair moves in layers: the <b>crown and bangs stay with the head</b>, the mass behind the shoulders and back becomes <b>Back hair</b> (drawn behind the body, slow heavy swing) and strands falling over the shoulders become <b>Front locks</b> (in front of the body, lighter swing). All hang from the head.',
    parts: [
      { id: 'hair_back', kind: 'hair_back', side: null, parent: 'head', label: 'Back hair' },
      { id: 'hair_l', kind: 'hair', side: 'l', parent: 'head', label: 'Front lock L' },
      { id: 'hair_r', kind: 'hair', side: 'r', parent: 'head', label: 'Front lock R' },
    ],
    steps: [
      { type: 'sample', title: 'Pick the hair colours', text: 'Click 2–4 spots on the hair: the dark base, a highlight and a bit of its outline. Then a rough lasso grabs only hair — not skin, armour or an arm in front.' },
      { type: 'lasso', part: 'hair_back', match: true, title: 'Back hair', text: 'Lasso all hair hanging <b>behind the shoulders and body</b> — draw one loop per side, then Next. Stay below the face: the crown and bangs stay with the head.', back: 'From behind, lasso the whole hair mass below the crown. In this view it is drawn <b>in front of</b> the body.' },
      { type: 'lasso', part: 'hair_l', match: true, title: 'Front lock L', text: 'Lasso the strand falling <b>in front of the left shoulder</b> (left side of the picture). Skip if there is none.' },
      { type: 'lasso', part: 'hair_r', match: true, title: 'Front lock R', text: 'Lasso the strand falling <b>in front of the right shoulder</b>. Skip if there is none.' },
      { type: 'done', title: 'Make it move nicely', text: 'In <b>Joints & motion</b>: turn on the flex test to watch the hair swing, move locks above or below the arms in <b>Layers</b>, and raise <b>Hidden fill</b> to ~25 px so hair hidden behind the body gets painted in when it swings. Very long strands can be split into two pieces (add a second lock attached to the first).' },
    ],
  },
  chest: {
    title: 'Chest / soft body',
    diagram: (focus) => chestDiagram(partColor, focus),
    intro: 'Optional soft-body parts bounce a little when the body moves (walking, jumping, hits) and swell slightly with breathing. The torso keeps a copy of the pixels underneath, so nothing ever opens up.',
    parts: [
      { id: 'breast_l', kind: 'breast', side: 'l', parent: 'torso', label: 'Breast L' },
      { id: 'breast_r', kind: 'breast', side: 'r', parent: 'torso', label: 'Breast R' },
    ],
    steps: [
      { type: 'lasso', part: 'breast_l', title: 'Breast L', text: 'Lasso just around the left breast (for a top like shells or armour, around that piece). Keep the loop on the chest.' },
      { type: 'lasso', part: 'breast_r', title: 'Breast R', text: 'Lasso around the right breast.' },
      { type: 'done', title: 'Tune the bounce', text: 'In <b>Joints & motion</b> select Breast L / R → Motion <b>Soft</b>: <i>Bounce</i> (how far it drifts), <i>Stiffness</i> (how fast it settles), <i>Squash & stretch</i> and <i>Breathing</i>. Check it in the Walk (Natural) and Jump previews. Use the same recipe for a belly or cheeks (add a "Soft body" part).' },
    ],
  },
};

for (const [id, r] of Object.entries({ ...PLAN_RECIPES, ...ADDON_RECIPES })) {
  RECIPES[id] = { ...r, diagram: (focus) => creatureDiagram(r.kind, partColor, { focus, width: 150 }) };
}

function recipeTile(id) {
  const r = RECIPES[id];
  return el('div', { class: 'recipe-tile', onclick: () => startRecipe(id) }, [
    el('div', { html: r.diagram(null).replace(/width="\d+" height="\d+"/, 'width="64" height="64"') }),
    el('div', {}, [el('b', { text: r.title }), el('div', { class: 'small muted', html: r.intro.replace(/<[^>]+>/g, '').slice(0, 90) + '…' })]),
  ]);
}

function recipesCard() {
  const plan = planOf();
  const ids = [];
  if (PLAN_RECIPES[plan]) ids.push(plan);
  ids.push('wings', 'tail');
  if (plan === 'humanoid' || plan === 'custom') ids.push('hair', 'chest');
  return card('Recipes', [...ids.map(recipeTile), el('span', { class: 'small muted', text: 'Guided setups: they add the parts, layers and motion, then walk you through each cut or lasso.' })]);
}

/** Body plan picker: humanoids are cut automatically, everything else is built with a recipe. */
function bodyPlanCard() {
  const plan = planOf();
  const info = PLAN_INFO[plan];
  const pick = async (p) => {
    if (p === plan) return;
    const hasEdits = ['front', 'back'].some((v) => S.settings.cut[v]?.seams);
    if (hasEdits && !confirm('Switching the body plan resets the cut lines of both views (your lasso strokes and parts stay). Continue?')) return;
    const cut = {};
    for (const v of ['front', 'back']) if (S.settings.cut[v]) cut[v] = { ...S.settings.cut[v], seams: null };
    await patchSettings({ plan: p, cut });
    if (PLAN_RECIPES[p] && !(S.settings.parts?.[S.view]?.custom || []).length) toast(`${PLAN_INFO[p].label}: start the “${PLAN_RECIPES[p].title}” recipe below to cut the legs.`);
  };
  const rows = [
    el('div', { class: 'plan-grid' }, PLAN_ORDER.map((p) => el('button', {
      class: 'plan-btn' + (p === plan ? ' on' : ''),
      title: PLAN_INFO[p].short,
      onclick: () => pick(p),
    }, [el('span', { class: 'plan-icon', text: PLAN_INFO[p].icon }), el('span', { text: PLAN_INFO[p].label })]))),
    el('div', { class: 'small muted', html: `${info.short} <i>${info.view}.</i>` }),
  ];
  if (plan !== 'humanoid' && PLAN_RECIPES[plan]) {
    const started = (S.settings.parts?.[S.view]?.custom || []).some((c) => PLAN_RECIPES[plan].parts.some((q) => q.id === c.id));
    rows.push(el('button', { class: started ? 'ghost small' : 'pg', text: `${started ? '↻ Run again' : '▶ Set up'}: ${PLAN_RECIPES[plan].title}`, onclick: () => startRecipe(plan) }));
  }
  rows.push(el('button', { class: 'ghost small', text: '🎨 What should the drawing look like?', onclick: showArtGuide }));
  return card('Body plan', rows);
}

async function startRecipe(id) {
  const r = RECIPES[id];
  const patch = {};
  if (r.plan && r.plan !== planOf()) {
    patch.plan = r.plan;
    const cut = {};
    for (const v of ['front', 'back']) if (S.settings.cut[v]) cut[v] = { ...S.settings.cut[v], seams: null };
    patch.cut = cut;
  }
  const po = S.settings.parts?.[S.view] || {};
  const have = new Set(viewParts().map((p) => p.id));
  const custom = [...(po.custom || [])];
  const edits = { ...(po.edits || {}) };
  for (const p of r.parts) {
    // (a plan recipe replaces the humanoid limbs, so its legs may reuse ids like leg_l)
    if (!custom.some((c) => c.id === p.id) && (!have.has(p.id) || r.plan)) custom.push(JSON.parse(JSON.stringify(p)));
    // from behind, the back hair covers the body
    if (p.id === 'hair_back' && S.view === 'back') edits.hair_back = { ...(edits.hair_back || {}), order: 4.6 };
  }
  patch.parts = { [S.view]: { ...po, custom, edits } };
  if (r.fill) {
    const f = {};
    for (const [k, v] of Object.entries(r.fill)) if ((S.settings.fill[k] ?? 0) < v) f[k] = v;
    if (Object.keys(f).length) patch.fill = f;
  }
  S.recipe = { id, idx: 0, counts: {}, lasso: {} };
  S.editSeams = null;
  applyRecipeStep();
  await patchSettings(patch);
}

function applyRecipeStep() {
  const r = RECIPES[S.recipe.id];
  const st = r.steps[S.recipe.idx];
  S.picking = st.type === 'sample';
  S.cutPlace = null;
  if (st.type === 'lasso' || (st.type === 'cut' && recipeLasso(st))) {
    S.cutTool = 'lasso';
    S.brushRole = st.part;
    S.match.on = !!st.match && S.match.colors.length > 0;
  } else if (st.type === 'cut') {
    S.brushRole = st.part;
    S.cutPlace = { part: st.part, parent: st.parent || 'torso', clicks: [], fromRecipe: true };
  } else if (st.type === 'done') {
    S.cutTool = 'seams';
  }
  renderControls();
  setupViewport();
}

/** Is this cut step being done with the lasso (its default, or the user's switch)? */
function recipeLasso(st) {
  return S.recipe.lasso[S.recipe.idx] ?? !!st.lassoFirst;
}

function recipeStep(delta) {
  const r = RECIPES[S.recipe.id];
  S.recipe.idx += delta;
  if (S.recipe.idx < 0) S.recipe.idx = 0;
  if (S.recipe.idx >= r.steps.length) return stopRecipe(true);
  applyRecipeStep();
}

function stopRecipe(done) {
  S.recipe = null;
  S.picking = false;
  S.cutPlace = null;
  renderControls();
  setupViewport();
  if (done) toast('Recipe finished — check it in Joints & motion (flex test) and the preview.', 'ok');
}

function recipeCard() {
  const r = RECIPES[S.recipe.id];
  const st = r.steps[S.recipe.idx];
  const n = S.recipe.counts[st.part] || 0;
  const lassoMode = st.type === 'cut' && recipeLasso(st);
  const rows = [
    el('div', { class: 'recipe-head' }, [
      el('div', { html: r.diagram(st.part || null) }),
      el('div', { class: 'small', html: S.recipe.idx === 0 ? r.intro : (S.view === 'back' && st.back) || st.text }),
    ]),
  ];
  if (S.recipe.idx === 0 && st.text) rows.push(el('p', { class: 'small', html: `<b>${st.title}:</b> ${st.text}` }));
  if (st.type === 'sample') {
    rows.push(el('div', { class: 'btnrow' }, [
      el('span', { class: 'small muted', text: 'Click on the hair in the picture →' }),
      el('div', { class: 'swatches' }, S.match.colors.map((c, i) => el('span', { class: 'swatch big', title: 'Click to remove', style: `background:rgb(${c[0]},${c[1]},${c[2]})`, onclick: () => { S.match.colors.splice(i, 1); renderControls(); } }))),
    ]));
  }
  if (st.type === 'lasso' || lassoMode) {
    rows.push(el('div', { class: 'small ' + (n ? 'ok-text' : 'muted'), text: n ? `✓ ${n} loop${n > 1 ? 's' : ''} drawn for ${partLabel(st.part)}` : `Draw a loop around ${partLabel(st.part)} on the picture →` }));
    if (st.match) rows.push(matchControls());
  }
  if (st.type === 'cut' && !lassoMode) {
    const c = S.cutPlace?.clicks.length || 0;
    const done = currentSeams().some((x) => x.id === cutSeamId(st.part));
    rows.push(el('ol', { class: 'guide-clicks' }, CUT_CLICKS.map((t, i) =>
      el('li', { class: i < c ? 'done' : i === c ? 'now' : '', html: `<span class="num">${i + 1}</span>${t.replace('%', partLabel(st.part))}` }))));
    if (done) rows.push(el('div', { class: 'small ok-text', text: `✓ ${partLabel(st.part)} is cut — click 3 more times to place the cut again, or go on.` }));
  }
  const hasWork = n || (st.type === 'cut' && currentSeams().some((x) => x.id === cutSeamId(st.part)));
  rows.push(el('div', { class: 'btnrow' }, [
    S.recipe.idx > 0 ? el('button', { class: 'ghost small', text: '← Back', onclick: () => recipeStep(-1) }) : null,
    st.type === 'done'
      ? el('button', { class: 'pg small', text: 'Finish → Joints & motion', onclick: () => { stopRecipe(true); goStep('rig'); } })
      : el('button', { class: 'small', text: st.type === 'sample' && !S.match.colors.length ? 'Skip colours →' : hasWork || st.type === 'sample' ? 'Next →' : 'Skip →', onclick: () => recipeStep(1) }),
    st.type === 'cut'
      ? el('button', { class: 'ghost small', text: lassoMode ? '✂ Cut with 3 clicks instead' : '⬚ Lasso instead', onclick: () => { S.recipe.lasso[S.recipe.idx] = !lassoMode; applyRecipeStep(); } })
      : null,
    el('button', { class: 'ghost small', text: 'Stop', onclick: () => stopRecipe(false) }),
  ]));
  return card(`${r.title} · step ${S.recipe.idx + 1} of ${r.steps.length} — ${st.title}`, rows);
}

// ----- "cut with 3 clicks": a custom seam across a joint + a click inside the part -----

const CUT_CLICKS = ['One side of the joint (on or just outside the outline)', 'The other side — straight across', 'Anywhere inside the % (which side to cut off)'];
const cutSeamId = (part) => (part === 'head' ? 'cut_head' : `cut_${part}`);

/** Starts placing a cut for one part outside of a recipe (parts panel / seam card). */
function startCutPlace(part, parent) {
  S.recipe = null;
  S.guide = null;
  S.brushRole = part;
  S.cutTool = 'seams';
  S.cutPlace = { part, parent: parent || viewParts().find((p) => p.id === part)?.parent || 'torso', clicks: [], fromRecipe: false };
  renderControls();
  setupViewport();
}

function cutPlaceCard() {
  const cp = S.cutPlace;
  const c = cp.clicks.length;
  return card(`Cut out: ${partLabel(cp.part)}`, [
    el('ol', { class: 'guide-clicks' }, CUT_CLICKS.map((t, i) =>
      el('li', { class: i < c ? 'done' : i === c ? 'now' : '', html: `<span class="num">${i + 1}</span>${t.replace('%', partLabel(cp.part))}` }))),
    el('p', { class: 'small muted', text: `Everything on the clicked side of the line becomes ${partLabel(cp.part)} and turns around the middle of the line. Scroll to zoom for precise clicks; Esc starts over.` }),
    el('div', { class: 'btnrow' }, [el('button', { class: 'ghost small', text: 'Cancel', onclick: () => { S.cutPlace = null; renderControls(); setupViewport(); } })]),
  ]);
}

const cutPlaceTool = {
  cursor: 'crosshair',
  down(p) {
    const cp = S.cutPlace;
    if (!cp) return;
    cp.clicks.push({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
    if (cp.clicks.length < 3) {
      renderControls();
      setHint(`Click ${cp.clicks.length + 1} of 3 — ${CUT_CLICKS[cp.clicks.length].replace('%', partLabel(cp.part))}`);
      view.requestDraw();
      return;
    }
    const [a, b, inside] = cp.clicks;
    const id = cutSeamId(cp.part);
    const seams = JSON.parse(JSON.stringify(currentSeams())).filter((x) => x.id !== id);
    seams.push({ id, points: [a, b], extendStart: true, extendEnd: true, snapEnds: true, parent: cp.parent, child: cp.part, childHint: inside });
    S.editSeams = seams;
    const fromRecipe = cp.fromRecipe;
    cp.clicks = [];
    if (!fromRecipe) S.cutPlace = null;
    patchCut({ seams }).then(() => {
      if (fromRecipe && S.recipe) {
        S.recipe.counts[cp.part] = (S.recipe.counts[cp.part] || 0) + 1;
        recipeStep(1);
      } else {
        toast(`${partLabel(cp.part)} cut — drag the yellow line's ends to fine-tune it.`, 'ok');
      }
    });
  },
  paint(ctx, v) {
    const cp = S.cutPlace;
    if (!cp) return;
    const col = partColor(cp.part);
    const [a, b] = cp.clicks;
    ctx.lineWidth = v.px(2);
    ctx.strokeStyle = '#facc15';
    ctx.setLineDash([v.px(6), v.px(4)]);
    if (a && (b || v.hover)) {
      const e = b || v.hover;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(e.x, e.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    if (a && b && v.hover) {
      // which side will be cut off: shade toward the cursor
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      ctx.strokeStyle = rgb(col);
      ctx.lineWidth = v.px(2);
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(v.hover.x, v.hover.y);
      ctx.stroke();
    }
    cp.clicks.forEach((q, i) => numberedDot(ctx, v, q, i + 1, col));
    if (v.hover) {
      const n = cp.clicks.length;
      const label = `${n + 1}. ${(CUT_CLICKS[n] || '').replace('%', partLabel(cp.part))}`;
      ctx.font = `600 ${v.px(12)}px ui-sans-serif, system-ui`;
      const tw = ctx.measureText(label).width;
      const x = v.hover.x + v.px(14);
      const y = v.hover.y + v.px(22);
      ctx.fillStyle = '#0b1120e6';
      ctx.fillRect(x - v.px(4), y - v.px(13), tw + v.px(8), v.px(18));
      ctx.fillStyle = '#facc15';
      ctx.fillText(label, x, y);
    }
  },
};

/** Help for a selected custom cut (tails, animal legs, wings…). */
function customSeamCard(seam) {
  const child = seamChild(seam);
  return card(`Selected: ${seamLabel(seam)}`, [
    el('div', { class: 'small', html: `Everything on the <b>${partLabel(child)}</b> side of this line is cut off from <b>${partLabel(seam.parent || 'torso')}</b> and turns around the middle of the line.` }),
    el('div', { class: 'btnrow' }, [
      el('button', { class: 'small', text: '✎ Re-place with 3 clicks', onclick: () => startCutPlace(child, seam.parent) }),
      el('button', { class: 'small', text: '✏ Draw freehand', title: 'Draw this cut as a curve in one stroke', onclick: () => startSeamDraw({ mode: 'seam', id: seam.id }) }),
      el('button', { class: 'ghost small', text: 'Delete', onclick: () => { const seams = currentSeams().filter((x) => x.id !== seam.id); S.selSeam = null; patchCut({ seams }); } }),
    ]),
  ]);
}

function partsPanel(cut) {
  const parts = viewParts();
  const areas = cut?.areas || {};
  const total = Object.values(areas).reduce((a, v) => a + Math.max(0, v), 0) || 1;
  const separate = new Set((cut?.figure?.separate || []).map((x) => x.role));
  const list = el('div', { class: 'part-list' });
  for (const p of parts) {
    const area = areas[p.id] || 0;
    const used = area > 0 || separate.has(p.id);
    const row = el('div', { class: 'part-row' + (S.brushRole === p.id ? ' sel' : '') + (used ? '' : ' unused') }, [
      el('span', { html: swatch(partColor(p.id)) }),
      el('span', { class: 'name', text: p.label }),
      el('span', { class: 'muted small', text: separate.has(p.id) ? 'loose' : used ? Math.round((area / total) * 100) + '%' : '—' }),
      p.builtin === false
        ? el('button', { class: 'ghost small', title: 'Remove this part', text: '×', onclick: (e) => { e.stopPropagation(); removeCustomPart(p.id); } })
        : el('span'),
    ]);
    row.addEventListener('click', () => {
      S.brushRole = p.id;
      if (S.isolate) rebuildCutOverlay();
      renderControls();
      view.requestDraw();
    });
    list.append(row);
  }
  const kindSel = el('select');
  for (const [k, label] of PART_KINDS) kindSel.add(new Option(label, k));
  const sideSel = el('select');
  for (const [v, t] of [['', 'no side'], ['l', 'left'], ['r', 'right']]) sideSel.add(new Option(t, v));
  const parentSel = el('select');
  for (const p of parts) parentSel.add(new Option('on ' + p.label, p.id));
  parentSel.value = 'head';
  kindSel.addEventListener('change', () => {
    parentSel.value = PART_KINDS.find(([k]) => k === kindSel.value)?.[2] || 'torso';
    if (kindSel.value.startsWith('extra') && !sideSel.value) sideSel.value = 'l';
  });
  return card('Parts', [
    list,
    partInfoBox(S.brushRole, cut),
    el('label', { class: 'check' }, [
      el('input', { type: 'checkbox', checked: S.isolate, onchange: (e) => { S.isolate = e.target.checked; rebuildCutOverlay(); view.requestDraw(); } }),
      'Isolate selected part',
    ]),
    el('div', { class: 'field' }, [
      el('span', { text: 'Add a part (extra arms, hair pieces, tails…)' }),
      el('div', { class: 'row add-part' }, [kindSel, sideSel, parentSel]),
      el('button', { class: 'pg small', text: '+ Add part & draw it', onclick: () => addCustomPart(kindSel.value, sideSel.value || null, parentSel.value) }),
    ]),
  ]);
}

/**
 * Explains the selected part: parts are not drawn — they are the pieces
 * BETWEEN cuts. Shows the chain (e.g. Shoulder → Upper arm → Elbow → Forearm)
 * and buttons to jump to the cuts that shape it.
 */
function partInfoBox(id, cut) {
  if (!id) return null;
  const seams = currentSeams();
  const sid = (x) => x.id;
  const hasCut = (c) => seams.some((x) => sid(x) === c);
  const parts = viewParts();
  const hasPart = (p) => parts.some((x) => x.id === p) && ((cut?.areas?.[p] || 0) > 0 || (cut?.figure?.separate || []).some((x) => x.role === p));
  const spec = parts.find((x) => x.id === id);
  const label = spec?.label || partLabel(id);
  const loose = (cut?.figure?.separate || []).some((x) => x.role === id);
  const startCut = seams.find((x) => seamChild(x) === id);
  const endCuts = seams.filter((x) => (x.parent || '') === id || (SEAMS[x.id] && id === ({ elbow_l: 'arm_l', elbow_r: 'arm_r', wrist_l: 'forearm_l', wrist_r: 'forearm_r', knee_l: 'leg_l', knee_r: 'leg_r', ankle_l: 'shin_l', ankle_r: 'shin_r', crotch: 'leg_l' }[x.id])));
  const painted = (S.settings.cut[S.view]?.paint || []).filter((p) => p.role === id).length;
  const cutName = (x) => SEAMS[x.id]?.label || seamLabel(x);
  let text;
  if (loose) {
    text = `<b>${label}</b> is drawn separately on the sheet and used as it is — no cuts needed. Drag it into place in <i>Joints & motion</i>.`;
  } else if (id === 'torso') {
    text = '<b>Torso</b> is whatever is left after all the other cuts. Make it smaller by moving the neck, shoulder and hip cuts inward.';
  } else if (startCut) {
    const ends = endCuts.map(cutName);
    text = ends.length
      ? `<b>${label}</b> is the piece <b>between</b> the <b>${cutName(startCut)}</b> cut and the <b>${ends.join(' / ')}</b> cut.`
      : `<b>${label}</b> is <b>everything beyond</b> the <b>${cutName(startCut)}</b> cut.`;
  } else if (painted) {
    text = `<b>${label}</b> is made of your ${painted} lasso/brush stroke${painted > 1 ? 's' : ''} — no cut line needed. Lasso more to add, use Erase or Undo to remove.`;
  } else if (spec && (spec.builtin === false || planOf() !== 'humanoid')) {
    text = `<b>${label}</b> is empty so far — cut it off with a line across its joint (3 clicks), or draw around its pixels with the <b>Lasso</b>.`;
  } else {
    text = `<b>${label}</b> is not cut out yet.`;
  }
  const rows = [];
  const diagram = chainFor(id) ? chainDiagram(id, { hasCut, hasPart, colorOf: partColor, width: 262 }) : '';
  if (diagram) rows.push(el('div', { class: 'chain', html: diagram }));
  rows.push(el('div', { class: 'small', html: text }));
  if (!loose && (startCut || chainFor(id))) {
    rows.push(el('div', { class: 'small muted', html: 'You don’t draw a part itself — you place the <b>cuts</b> around it (yellow lines). Brush and Lasso are only for fixing stray pixels or for extra parts like hair.' }));
  }
  const btns = [];
  for (const c of [startCut, ...endCuts].filter(Boolean)) {
    btns.push(el('button', { class: 'ghost small', text: `✎ ${cutName(c)} cut`, title: 'Show this cut and how to place it', onclick: () => { S.cutTool = 'seams'; S.selSeam = c.id; renderControls(); setupViewport(); } }));
  }
  // offer the next joint cut along the chain when it is missing
  const chain = chainFor(id);
  if (chain && !loose) {
    const i = chain.findIndex((x) => x.part === id);
    const next = chain[i + 1];
    if (next?.cut && !hasCut(next.cut) && SEAMS[next.cut]?.joint && cut?.figure?.figureIslandId) {
      btns.push(el('button', { class: 'small', text: `+ Add ${next.label} cut`, title: `Split ${label} at the ${next.label.toLowerCase()}`, onclick: () => addJointSeam(next.cut) }));
    }
    if (!startCut && chain[i - 1]?.cut && !SEAMS[chain[i - 1].cut]?.joint) {
      btns.push(el('button', { class: 'small', text: `+ Add ${chain[i - 1].label} cut`, onclick: () => addSeam(chain[i - 1].cut) }));
    }
  }
  if (!loose && id !== 'torso' && (spec?.builtin === false || planOf() !== 'humanoid')) {
    btns.push(el('button', { class: 'small', text: startCut ? '✂ Re-place its cut (3 clicks)' : '✂ Cut it off (3 clicks)', title: 'A line across the joint + a click inside the part', onclick: () => startCutPlace(id, spec?.parent) }));
    if (!painted) btns.push(el('button', { class: 'ghost small', text: '⬚ Lasso it', onclick: () => { S.cutTool = 'lasso'; S.brushRole = id; renderControls(); setupViewport(); } }));
  }
  if (btns.length) rows.push(el('div', { class: 'btnrow' }, btns));
  return el('div', { class: 'part-info' }, rows);
}

async function addCustomPart(kind, side, parent) {
  const existing = new Set(viewParts().map((p) => p.id));
  let n = 1;
  const base = kind + (side ? '_' + side : '');
  let id = base;
  while (existing.has(id)) id = `${kind}${++n}${side ? '_' + side : ''}`;
  const label = (PART_KINDS.find(([k]) => k === kind)?.[1] || kind).replace(' (rigid)', '') + (n > 1 ? ' ' + n : '') + (side ? ' ' + side.toUpperCase() : '');
  const po = S.settings.parts?.[S.view] || {};
  const custom = [...(po.custom || []), { id, kind, side, parent, label }];
  S.brushRole = id;
  S.cutTool = 'lasso';
  await patchSettings({ parts: { [S.view]: { ...po, custom } } });
  toast(`Added "${label}". Draw around its pixels with the lasso (or paint them).`);
}

async function removeCustomPart(id) {
  const po = S.settings.parts?.[S.view] || {};
  const custom = (po.custom || []).filter((c) => c.id !== id);
  const cutS = S.settings.cut[S.view] || {};
  const paint = (cutS.paint || []).filter((p) => p.role !== id);
  if (S.brushRole === id) S.brushRole = 'torso';
  await patchSettings({ parts: { [S.view]: { ...po, custom } }, cut: { [S.view]: { ...cutS, paint } } });
}

async function addJointSeam(id) {
  const res = await busy(() => api(sess(`/cut/${S.view}/joint/${id}`)));
  if (!res?.seam) return;
  const seams = JSON.parse(JSON.stringify(currentSeams()));
  seams.push(res.seam);
  await patchCut({ seams });
}

/** Per-view part edits (order, motion, parent, label). `null` clears all edits. */
async function patchPartEdits(id, edit) {
  const po = S.settings.parts?.[S.view] || {};
  let edits = { ...(po.edits || {}) };
  let custom = po.custom || [];
  if (id === null) edits = {};
  else if (custom.some((c) => c.id === id)) custom = custom.map((c) => (c.id === id ? { ...c, ...edit } : c));
  else edits[id] = { ...(edits[id] || {}), ...edit };
  await patchSettings({ parts: { [S.view]: { ...po, edits, custom } } });
}

/** Root legs of the current view (leg-driven parts not hanging from another leg-driven part). */
function rootLegs(bv) {
  const legDriven = (p) => p.spec?.motion?.type === 'limb' && p.spec.motion.chain === 'leg';
  const byId = new Map(bv.parts.map((p) => [p.role, p]));
  return bv.parts.filter((p) => legDriven(p) && !(byId.get(p.spec.parent) && legDriven(byId.get(p.spec.parent))));
}

/** Which leg steps when: applies a gait pattern to every leg chain of the view. */
/**
 * Hands & grips (engine/held.ts): where each hand holds items (✚ grip point), which way the hand
 * points (the grip axis items are angled from — drag the ring at the end of the cyan line), and
 * the finger region drawn over a held item's handle (lasso it, or use the automatic one).
 */
function handsCard() {
  const bv = buildView();
  if (!bv) return null;
  const cur = S.settings.rig?.[S.view] || {};
  const rows = [];
  for (const hand of ['hand_r', 'hand_l']) {
    if (!bv.hands?.[hand]) continue;
    const side = hand === 'hand_r' ? 'R' : 'L';
    const axis = bv.grips?.[hand]?.axis;
    const fo = cur.fingers?.[hand];
    rows.push(el('div', { class: 'btnrow wrap' }, [
      el('b', { class: 'small', text: `Hand ${side}` }),
      el('span', { class: 'small muted', text: axis !== undefined ? `axis ${Math.round(axis)}°${cur.grips?.[hand] ? ' (set)' : ' (auto)'}` : '' }),
      cur.grips?.[hand] ? el('button', { class: 'ghost small', text: 'Auto axis', onclick: () => patchRigView({ grips: { ...(cur.grips || {}), [hand]: undefined } }) }) : null,
      el('button', { class: 'ghost small' + (S.rigTool === 'fingers' && S.fingersHand === hand ? ' on' : ''), text: '✏ Fingers', title: 'Lasso the part of the hand that closes over a held item (the fingers)', onclick: () => { S.rigTool = S.rigTool === 'fingers' && S.fingersHand === hand ? 'pivots' : 'fingers'; S.fingersHand = hand; S.flex.on = false; renderControls(); view.requestDraw(); } }),
      fo !== undefined ? el('button', { class: 'ghost small', text: 'Auto fingers', onclick: () => patchRigView({ fingers: { ...(cur.fingers || {}), [hand]: undefined } }) }) : null,
      fo !== false ? el('button', { class: 'ghost small', text: 'No overlay', title: 'Items are drawn over the whole hand', onclick: () => patchRigView({ fingers: { ...(cur.fingers || {}), [hand]: false } }) }) : el('span', { class: 'small muted', text: 'no finger overlay' }),
    ]));
  }
  if (!rows.length) return null;
  return card('Hands & grips', [
    el('span', { class: 'small muted', html: '✚ = grip point (drag). The cyan line is the hand axis held items are angled from (drag its ring). The glowing part of the hand is drawn <b>over</b> a held item, so the fist closes around the handle. Check it with an item in the live preview.' }),
    ...rows,
    S.rigTool === 'fingers' ? el('span', { class: 'small warn', text: `Lasso the fingers of hand ${S.fingersHand === 'hand_r' ? 'R' : 'L'} on the canvas.` }) : null,
  ]);
}

/** Patches this view's rig overrides; undefined values remove a key. */
async function patchRigView(patch) {
  const cur = JSON.parse(JSON.stringify(S.settings.rig?.[S.view] || {}));
  for (const [k, v] of Object.entries(patch)) {
    const clean = Object.fromEntries(Object.entries(v || {}).filter(([, x]) => x !== undefined));
    if (Object.keys(clean).length) cur[k] = clean;
    else delete cur[k];
  }
  await patchSettings({ rig: { [S.view]: cur } });
}

function gaitCard() {
  const bv = buildView();
  if (!bv) return null;
  const roots = rootLegs(bv);
  if (roots.length < 3 && planOf() === 'humanoid') return null;
  if (roots.length < 2) return null;
  const apply = async (pattern) => {
    const phases = gaitPhases(
      roots.map((p) => ({ id: p.role, side: p.spec.side, x: p.pivot.x, y: p.pivot.y })),
      pattern,
      { facing: S.settings.output.facing || 'right', centerX: bv.originX }
    );
    const po = S.settings.parts?.[S.view] || {};
    const edits = { ...(po.edits || {}) };
    let custom = [...(po.custom || [])];
    const setPhase = (part, ph) => {
      const motion = { ...part.spec.motion, phase: ph };
      if (custom.some((c) => c.id === part.role)) custom = custom.map((c) => (c.id === part.role ? { ...c, motion } : c));
      else edits[part.role] = { ...(edits[part.role] || {}), motion };
    };
    const kids = (id) => bv.parts.filter((p) => p.spec?.parent === id && p.spec?.motion?.type === 'limb');
    for (const r of roots) {
      const ph = phases[r.role] ?? 0;
      const stack = [r];
      while (stack.length) {
        const p = stack.pop();
        setPhase(p, ph);
        stack.push(...kids(p.role));
      }
    }
    await patchSettings({ parts: { [S.view]: { ...po, edits, custom } } });
    toast(`${GAIT_PATTERNS[pattern].label}: step timings set for ${roots.length} legs.`, 'ok');
  };
  const timeline = el('div', { class: 'gait-timeline' }, roots.map((p) => {
    const m = p.spec.motion;
    const ph = m.phase ?? (m.side === 'l' ? 0.5 : 0);
    // the swing (foot in the air) is 60–85% into a leg's own cycle
    const start = (((0.6 - ph) % 1) + 1) % 1;
    const block = (x) => el('span', { class: 'gait-swing', style: `left:${(x * 100).toFixed(1)}%;background:${rgb(partColor(p.role))}` });
    return el('div', { class: 'gait-row' }, [
      el('span', { class: 'name small', text: p.spec.label || p.role }),
      el('span', { class: 'gait-bar' }, [block(start), start > 0.75 ? block(start - 1) : null]),
    ]);
  }));
  return card(`Gait pattern · ${roots.length} legs`, [
    el('div', { class: 'seg' }, Object.entries(GAIT_PATTERNS).map(([k, g]) => el('button', { text: g.label, title: g.hint, onclick: () => apply(k) }))),
    timeline,
    el('span', { class: 'small muted', text: 'Each bar is one stride; the coloured block is when that leg lifts and swings forward. Fine-tune a single leg with its Step timing.' }),
  ]);
}

function layersCard() {
  const bv = buildView();
  if (!bv) return null;
  const parts = [...bv.parts].sort((a, b) => b.order - a.order);
  const list = el('div', { class: 'part-list' });
  /** Puts part `from` (index in the top-first list) at position `to`: between its new neighbours. */
  const moveTo = (from, to) => {
    if (to === from || to < 0 || to >= parts.length) return;
    const rest = parts.filter((_, k) => k !== from);
    const above = rest[to - 1];
    const below = rest[to];
    const order = above && below ? (above.order + below.order) / 2 : above ? above.order - 0.05 : below.order + 0.05;
    patchPartEdits(parts[from].role, { order: Math.round(order * 1000) / 1000 });
  };
  parts.forEach((p, i) => {
    const m = p.spec?.motion?.type || 'rigid';
    const row = el('div', { class: 'part-row drag-row' + (S.rigSel === p.role ? ' sel' : ''), draggable: 'true', title: 'Drag to draw this part in front of / behind the others (this view)' }, [
      el('span', { html: swatch(partColor(p.role)) }),
      el('span', { class: 'name', text: p.spec?.label || partLabel(p.role) }),
      el('span', { class: 'muted small', text: m }),
      el('span', { class: 'updown' }, [
        el('button', { class: 'ghost small', text: '▲', title: 'Draw in front of the part above', disabled: i === 0, onclick: (e) => { e.stopPropagation(); moveTo(i, i - 1); } }),
        el('button', { class: 'ghost small', text: '▼', title: 'Draw behind the part below', disabled: i === parts.length - 1, onclick: (e) => { e.stopPropagation(); moveTo(i, i + 1); } }),
      ]),
    ]);
    row.addEventListener('click', () => { S.rigSel = S.rigSel === p.role ? null : p.role; renderControls(); view.requestDraw(); });
    row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', String(i)); e.dataTransfer.effectAllowed = 'move'; row.classList.add('dragging'); });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('drop-target'); });
    row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drop-target');
      const from = Number(e.dataTransfer.getData('text/plain'));
      if (Number.isFinite(from)) moveTo(from, i);
    });
    list.append(row);
  });
  return card(`Layers · ${S.view} (top first)`, [list, el('span', { class: 'small muted', text: 'Drag a part (or ▲▼) to draw it in front of / behind another. Each view keeps its own order — e.g. arms in front of the body only from behind. Clothes follow their part; their own order is in Outfit & layers.' })]);
}

const LIMB_RULES = [
  ['rig', 'Layer order', 'Stays where the layer list puts it; clips still bring a raised arm in front of the chest.'],
  ['swing', 'Swings', 'In front of the body when it swings forward, behind when it swings back — in walks and clips.'],
  ['front', 'In front', 'Always drawn in front of the body (never disappears behind it when it swings back).'],
  ['back', 'Behind', 'Always drawn behind the body.'],
];

/**
 * How each arm and leg is layered against the body while it moves (rig `limbDepth`, this view):
 * an arm that stays in front when it swings back in a walk, one that swings in front / behind, the
 * front leg. Clips that set a limb's depth explicitly still win.
 */
function limbRulesCard() {
  const bv = buildView();
  if (!bv || planOf() !== 'humanoid') return null;
  const cur = S.settings.rig?.[S.view]?.limbs || {};
  const has = (id) => bv.parts.some((p) => p.role === id);
  const set = (patch) => patchRigView({ limbs: { ...cur, ...patch } });
  const rows = [];
  for (const arm of ['arm_l', 'arm_r']) {
    if (!has(arm)) continue;
    rows.push(el('span', { class: 'lbl', text: arm === 'arm_l' ? 'Arm L' : 'Arm R' }),
      seg(null, LIMB_RULES.map(([v, t, tip]) => [v, t, tip]), cur[arm] || 'rig', (v) => set({ [arm]: v === 'rig' ? undefined : v })));
  }
  const front = cur.leg_l === 'front' ? 'l' : cur.leg_r === 'front' ? 'r' : 'rig';
  if (has('leg_l') && has('leg_r')) {
    rows.push(el('span', { class: 'lbl', text: 'Front leg' }),
      seg(null, [['rig', 'Layer order'], ['l', 'Left'], ['r', 'Right']], front, (v) => set({ leg_l: v === 'l' ? 'front' : undefined, leg_r: v === 'r' ? 'front' : undefined })));
  }
  if (!rows.length) return null;
  return card(`Arms & legs vs the body · ${S.view}`, [
    el('div', { class: 'limb-rule' }, rows),
    el('span', { class: 'small muted', text: 'L / R are the limbs on the left / right of the screen in this view. Check it with Walk in the live preview. A clip that sets a limb’s depth itself still wins.' }),
  ]);
}

const SOFT_PRESET = { amount: 0.035, stiffness: 170, damping: 16, squash: 0.02, breath: 0.5 };
const FLAP_PRESET = { amplitude: 28, speed: 1.6, restAngle: 0, phase: 0, mirror: false };
const SPRING_PRESETS = {
  hair: { stiffness: 70, damping: 7, gravity: 0.75, inertia: 0.05, maxAngle: 35, sway: 2.5 },
  'back hair': { stiffness: 35, damping: 6, gravity: 0.85, inertia: 0.06, maxAngle: 16, sway: 1.5 },
  cloth: { stiffness: 45, damping: 6, gravity: 0.9, inertia: 0.07, maxAngle: 28, sway: 1.5 },
  tail: { stiffness: 40, damping: 4, gravity: 0.35, inertia: 0.04, maxAngle: 40, sway: 7 },
};

function motionCard(id) {
  const bv = buildView();
  const part = bv?.parts.find((p) => p.role === id);
  if (!part) return null;
  const m = part.spec?.motion || { type: 'rigid' };
  const set = (motion) => patchPartEdits(id, { motion });
  const rows = [
    seg('Moves like', [['limb', 'Limb'], ['spring', 'Spring'], ['soft', 'Soft'], ['flap', 'Flap'], ['head', 'Head'], ['body', 'Body'], ['rigid', 'Rigid']], m.type, (t) => {
      if (t === 'limb') set({ type: 'limb', chain: 'arm', side: part.spec?.side || 'l', segment: 0, gain: 1, mirror: false });
      else if (t === 'spring') set({ type: 'spring', ...SPRING_PRESETS.hair });
      else if (t === 'soft') set({ type: 'soft', ...SOFT_PRESET });
      else if (t === 'flap') set({ type: 'flap', ...FLAP_PRESET, mirror: part.spec?.side === 'l' });
      else set({ type: t });
    }, 'Limb: follows the arm/leg animation. Spring: swings with physics (hair, cloth, tails). Soft: small bounce, squash and breathing (breasts, belly). Flap: beats like a wing. Rigid: moves only with its parent.'),
  ];
  if (m.type === 'limb') {
    rows.push(
      seg('Driven by', [['arm', 'Arms'], ['leg', 'Legs']], m.chain, (v) => set({ ...m, chain: v })),
      seg('Side', [['l', 'Left'], ['r', 'Right']], m.side, (v) => set({ ...m, side: v })),
      seg('Segment', [[0, 'Upper'], [1, 'Middle'], [2, 'End']], m.segment || 0, (v) => set({ ...m, segment: v }), 'Upper = shoulder/hip swing, Middle = elbow/knee, End = wrist/ankle.'),
      slider('Amount', { min: 0, max: 1.5, step: 0.05, value: m.gain ?? 1, fmt: (v) => Math.round(v * 100) + '%', onChange: (v) => set({ ...m, gain: v }) }),
      el('label', { class: 'check' }, [el('input', { type: 'checkbox', checked: !!m.mirror, onchange: (e) => set({ ...m, mirror: e.target.checked }) }), 'Swing opposite (e.g. a second pair of arms)']),
      seg('Knee / elbow bends', [[1, 'Normal'], [-1, 'Reversed']], m.bendDir === -1 ? -1 : 1, (v) => set({ ...m, bendDir: v }),
        'Reversed for hocks (hind legs of animals), bird legs and legs that fold the other way.'),
      slider('Foot stays level', {
        min: 0, max: 1, step: 0.05, value: m.footLock ?? 1, fmt: (v) => Math.round(v * 100) + '%',
        hint: '100% = a human foot rolling heel to toe; lower for hooves, paws and insect feet that simply follow the shin.',
        onChange: (v) => set({ ...m, footLock: v }),
      }),
      slider('Step timing', {
        min: 0, max: 0.95, step: 0.05, value: m.phase ?? (m.side === 'l' ? 0.5 : 0), fmt: (v) => Math.round(v * 100) + '% of a stride',
        hint: 'When this limb swings during the walk. Right limbs default to 0%, left to 50%; many-legged bodies spread their legs over the stride (see Gait pattern).',
        onChange: (v) => set({ ...m, phase: v }),
      }),
    );
  }
  if (m.type === 'flap') {
    const sp = (k, label, min, max, step, fmt, hint) => slider(label, { min, max, step, value: m[k] ?? FLAP_PRESET[k], fmt, hint, onChange: (v) => set({ ...m, [k]: v }) });
    rows.push(
      el('span', { class: 'small muted', text: 'Beats around its pivot: gently when idle, harder when walking, full beats when jumping or hit.' }),
      sp('amplitude', 'Beat size', 0, 80, 1, (v) => '±' + v + '°'),
      sp('speed', 'Beats per second', 0.2, 6, 0.1, (v) => v.toFixed(1)),
      sp('restAngle', 'Rest angle', -60, 60, 1, (v) => v + '°', 'Raise (+) or fold (−) the wing at rest.'),
      sp('phase', 'Timing', 0, 0.95, 0.05, (v) => Math.round(v * 100) + '%', 'Offset in the beat (wings normally beat together: same timing).'),
      el('label', { class: 'check' }, [el('input', { type: 'checkbox', checked: !!m.mirror, onchange: (e) => set({ ...m, mirror: e.target.checked }) }), 'Flip direction (the wing on the other side)']),
      el('button', { class: 'ghost small', text: 'Reset flap preset', onclick: () => set({ type: 'flap', ...FLAP_PRESET, mirror: part.spec?.side === 'l' }) }),
    );
  }
  if (m.type === 'spring') {
    const sp = (k, label, min, max, step, fmt) => slider(label, { min, max, step, value: m[k], fmt, onChange: (v) => set({ ...m, [k]: v }) });
    rows.push(
      el('div', { class: 'seg' }, Object.keys(SPRING_PRESETS).map((k) => el('button', { text: k, onclick: () => set({ type: 'spring', ...SPRING_PRESETS[k] }) }))),
      sp('stiffness', 'Stiffness', 5, 200, 5, (v) => v),
      sp('damping', 'Damping', 0.5, 30, 0.5, (v) => v),
      sp('gravity', 'Hangs down', 0, 1, 0.05, (v) => Math.round(v * 100) + '%'),
      sp('inertia', 'Lag behind motion', 0, 0.3, 0.01, (v) => v.toFixed(2)),
      sp('maxAngle', 'Max swing', 5, 90, 1, (v) => v + '°'),
      sp('sway', 'Idle sway', 0, 15, 0.5, (v) => v + '°'),
    );
  }
  if (m.type === 'soft') {
    const sp = (k, label, min, max, step, fmt, hint) => slider(label, { min, max, step, value: m[k], fmt, hint, onChange: (v) => set({ ...m, [k]: v }) });
    rows.push(
      el('span', { class: 'small muted', text: 'Bounces against the body’s movement and settles; the torso keeps a copy underneath so no gap opens.' }),
      sp('amount', 'Bounce', 0, 0.15, 0.005, (v) => Math.round(v * 100) + '% of size', 'How far it can drift from rest.'),
      sp('stiffness', 'Stiffness', 20, 300, 5, (v) => v, 'Higher = firmer, faster bounce.'),
      sp('damping', 'Damping', 1, 30, 0.5, (v) => v, 'Higher = settles sooner (fewer wobbles).'),
      sp('squash', 'Squash & stretch', 0, 0.08, 0.005, (v) => '±' + Math.round(v * 100) + '%'),
      sp('breath', 'Breathing', 0, 3, 0.1, (v) => v.toFixed(1) + '×', 'Swells with the idle breathing.'),
      el('button', { class: 'ghost small', text: 'Reset soft preset', onclick: () => set({ type: 'soft', ...SOFT_PRESET }) }),
    );
  }
  const parentSel = el('select');
  for (const p of bv.parts) if (p.role !== id) parentSel.add(new Option(p.spec?.label || p.role, p.role));
  parentSel.value = part.spec?.parent || 'torso';
  parentSel.addEventListener('change', () => patchPartEdits(id, { parent: parentSel.value }));
  if (id !== 'torso') rows.push(el('label', { class: 'field' }, ['Attached to', parentSel]));
  return card(`Motion · ${part.spec?.label || id}`, rows);
}

function resetBackground() {
  return { mode: 'auto', tolerance: null, fillHoles: 'auto', minHoleArea: null, despeckle: null, removeHairlines: 1.5, sticker: 'auto', stickerWidth: null, edgeShift: 0, feather: 1.5, decontaminate: true, palette: null, edits: S.settings.background.edits || [] };
}

function viewTabs() {
  const views = ['front', 'back'];
  return seg('View', views.map((v) => [v, v === 'front' ? 'Front' : 'Back']), S.view, async (v) => {
    S.view = v;
    S.editSeams = null;
    sessionStorage.setItem('puppetMaker.importView', v);
    await refreshStep();
  });
}

function roleLegend(active, onPick, limit) {
  const wrap = el('div', { class: 'legend' });
  for (const r of ROLES) {
    if (limit && !limit.includes(r)) continue;
    wrap.append(el('span', { class: 'item' + (r === active ? ' on' : ''), html: `${swatch(ROLE_COLOR[r])}${ROLE_LABEL[r]}`, onclick: () => onPick(r) }));
  }
  return wrap;
}

// ---------------------------------------------------------------------------
// Toolbar, inspector, strip
// ---------------------------------------------------------------------------

function renderToolbar() {
  const tb = $('toolbar');
  tb.innerHTML = '';
  const add = (...n) => tb.append(...n.filter(Boolean));
  if (S.step === 'background' || S.step === 'layout' || S.step === 'cut') {
    if (S.step === 'background') {
      add(el('span', { class: 'small muted', text: 'Backdrop' }), seg(null, BACKDROPS, S.backdrop, (v) => { S.backdrop = v; renderToolbar(); setupViewport(); }));
    } else {
      add(el('span', { class: 'small muted', text: 'Backdrop' }), seg(null, BACKDROPS.filter(([k]) => k !== 'split' && k !== 'mask'), S.backdrop === 'split' || S.backdrop === 'mask' ? 'checker' : S.backdrop, (v) => { S.backdrop = v; renderToolbar(); view.requestDraw(); }));
    }
  }
  if (S.step === 'preview') {
    add(presetSelect(), itemSelect(), handSelect(),
      seg(null, [['auto', 'Auto side'], ['front', 'Front'], ['back', 'Back']], S.preview.side, (v) => { S.preview.side = v; renderToolbar(); }),
      seg(null, [[0.25, '¼×'], [0.5, '½×'], [1, '1×']], S.preview.speed, (v) => { S.preview.speed = v; renderToolbar(); }),
      el('button', { class: 'ghost small', text: S.preview.playing ? '⏸' : '▶', onclick: () => { S.preview.playing = !S.preview.playing; renderToolbar(); } }),
      el('button', { class: 'ghost small' + (S.preview.pivots ? ' on' : ''), text: 'Pivots', onclick: () => { S.preview.pivots = !S.preview.pivots; renderToolbar(); } }));
  }
  add(el('span', { class: 'grow' }));
  if (S.session && S.step !== 'preview') {
    add(
      el('a', {
        class: 'ghost small',
        href: sess('/source.png'),
        download: (S.session.sourceName || 'source').replace(/\.[^.]+$/, '') + '.png',
        text: '⬇ Source PNG',
        title: 'Download the current source image',
        style: 'text-decoration:none;display:inline-flex;align-items:center;padding:4px 8px;border:1px solid var(--line2);border-radius:6px;color:var(--text);font-size:12px;',
      })
    );
    // navigation: hand tool, zoom, wheel behaviour
    add(
      el('button', {
        class: 'ghost small' + (view.panMode ? ' on' : ''),
        text: '✋ Pan',
        title: 'Hand tool: drag to move around (or hold Space, or drag with the right mouse button, or use the arrow keys)',
        onclick: () => { view.setPanMode(!view.panMode); renderToolbar(); setHint(); },
      }),
      el('button', { class: 'ghost small', text: '−', title: 'Zoom out (−)', onclick: () => view.zoomBy(0.8) }),
      el('span', { class: 'small muted zoomlabel', id: 'zoomLabel', text: Math.round(view.scale * 100) + '%' }),
      el('button', { class: 'ghost small', text: '+', title: 'Zoom in (+)', onclick: () => view.zoomBy(1.25) }),
      el('button', { class: 'ghost small', text: 'Fit', title: 'Show the whole figure', onclick: () => { view.userZoomed = false; fitForStep(); } }),
      seg(null, [['zoom', 'Wheel: zoom'], ['pan', 'Wheel: pan']], view.wheelMode, (v) => {
        view.wheelMode = v;
        localStorage.setItem('puppetMaker.wheelMode', v);
        renderToolbar();
        setHint();
      }, 'What the mouse wheel / two-finger scroll does. Pinch or Ctrl+wheel always zooms.'),
    );
  }
  add(el('button', { class: 'ghost small', text: '🎨 Artist guide', title: 'What an ideal source sheet looks like — templates, examples and a check of this sheet', onclick: showArtGuide }));
  if (S.session) {
    add(el('span', { class: 'sep' }),
      el('button', { class: 'ghost small', text: '↶ Undo', disabled: !S.undo.length, title: 'Ctrl+Z', onclick: undo }),
      el('button', { class: 'ghost small', text: '↷ Redo', disabled: !S.redo.length, title: 'Ctrl+Shift+Z', onclick: redo }),
      el('button', { class: 'ghost small danger', text: '⟲ Reset all', title: 'Start this image over from scratch (undoable)', onclick: resetAll }));
  }
}

/** What the artist guide's "Your sheet" check needs to know about the loaded image. */
function sheetCheckInfo() {
  if (!S.session) return null;
  const asg = S.layout?.assignments || [];
  const islands = S.layout?.islands || [];
  const figOf = (v) => asg.find((a) => a.view === v && a.role === 'figure');
  const views = { front: !!asg.some((a) => a.view === 'front'), back: !!asg.some((a) => a.view === 'back') };
  const fig = figOf('front') || figOf('back');
  const isl = fig ? islands.find((i) => i.id === fig.islandId) : null;
  const b = isl?.bounds;
  const touchesEdge = islands.some((i) => i.kind === 'major' && (i.bounds.x <= 2 || i.bounds.y <= 2 || i.bounds.x + i.bounds.width >= S.session.width - 2 || i.bounds.y + i.bounds.height >= S.session.height - 2));
  return {
    plan: planOf(),
    width: S.session.width,
    height: S.session.height,
    bgMode: S.bg?.stats?.mode,
    sticker: !!S.bg?.stats?.stickerDetected,
    captions: islands.filter((i) => i.kind === 'caption').length,
    views: S.layout ? views : null,
    figureHeight: b?.height || null,
    touchesEdge,
    warnings: (S.cut.front?.warnings || []).filter((w) => /gap|touch|merged|overlap/i.test(w)),
  };
}

function showArtGuide() {
  openArtGuide({
    plan: S.session ? planOf() : 'humanoid',
    session: sheetCheckInfo(),
    onTryExample: async (blob, name, plan) => {
      await importFile(new File([blob], name, { type: 'image/png' }));
      if (plan && plan !== 'humanoid') await patchSettings({ plan });
    },
    onTryLibrary: (libPath) => importLibrary({ path: libPath }),
  });
}

/** Resets every setting of the current image (keeps the image and its name). Undoable. */
async function resetAll() {
  if (!confirm('Reset everything for this image?\n\nBackground, views, cuts, parts, joints and motion all go back to the automatic defaults. The image and its name are kept, and Undo can bring your work back.')) return;
  const keep = { id: S.settings.output.id, name: S.settings.output.name };
  S.guide = null;
  S.recipe = null;
  S.picking = false;
  S.selSeam = null;
  S.rigSel = null;
  S.bgTool = null;
  S.cutTool = 'seams';
  S.isolate = false;
  S.match = { on: false, colors: [], tolerance: 45 };
  S.view = 'front';
  S.brushRole = 'arm_l';
  view.setPanMode(false);
  await patchSettings({ output: keep }, { replace: true });
  await goStep('background');
  toast('Everything was reset for this image. Undo brings your previous work back.', 'ok');
}

/** Bottom-left hint, including how to move around the picture. */
function setHint(text) {
  const hint = $('viewportHint');
  if (!hint) return;
  if (text != null) hint.dataset.base = text;
  const base = hint.dataset.base || '';
  const nav = view.panMode
    ? '✋ drag to move around'
    : view.wheelMode === 'zoom'
      ? 'wheel zooms · Space+drag, right-drag, ✋ or arrow keys move around'
      : 'wheel moves around · pinch / Ctrl+wheel zooms';
  hint.textContent = base ? `${base} · ${nav}` : nav;
}

function presetSelect() {
  const s = el('select');
  for (const p of S.presets) s.add(new Option(p.name, p.id));
  s.value = S.preview.preset;
  s.addEventListener('change', () => { S.preview.preset = s.value; S.preview.idx = 0; renderStrip(); });
  return s;
}
function itemSelect() {
  const s = el('select');
  s.add(new Option('No held item', ''));
  for (const it of S.items) s.add(new Option('Hold: ' + it.name, it.id));
  s.value = S.preview.item;
  s.addEventListener('change', () => { S.preview.item = s.value; preloadPuppet(null, s.value); if (s.value) { loadImg('Items/' + s.value + '/front.png'); loadImg('Items/' + s.value + '/back.png'); } });
  return s;
}
function handSelect() {
  const s = el('select');
  s.add(new Option('Right hand', 'right_hand'));
  s.add(new Option('Left hand', 'left_hand'));
  s.value = S.preview.hand;
  s.addEventListener('change', () => (S.preview.hand = s.value));
  return s;
}

function renderInspector() {
  const box = $('inspector');
  box.innerHTML = '';
  const add = (...n) => box.append(...n.filter(Boolean));
  if (!S.session) {
    add(card('How it works', [notesList([
      { kind: 'info', text: 'Build: the background is removed, the front / back drawings (and any garments or loose limbs) are found, the body is cut into parts and its joints set up.' },
      { kind: 'info', text: 'Layered sheets (a bare body + separate hair, shirt, jacket / cloak, pants, shoes, gloves, hat) make puppets that can wear any outfit. A finished single image is stamped single_image.' },
      { kind: 'info', text: 'Dress, Face, Animate: fit the garments, pick eyes / brows / nose / mouth (or cut them from the example image), and play or edit every animation of the ideal set — with a live preview all the way.' },
      { kind: 'info', text: 'Save writes only to data/playground; master puppets stay read-only (a new puppet can replace one).' },
      { kind: 'info', text: 'No layered sheet yet? The ✨ AI tools can split a finished character into layers with your own Gemini key.' },
    ])]));
    add(card('Already have a puppet?', [
      el('div', { class: 'small', text: 'Open it from the 📚 Library to edit its face, outfit or animations (or its cut, if it was built here).' }),
    ]));
    return;
  }
  const a = S.session.analysis;
  if (S.step === 'source') {
    add(card('Detected background', [kv([
      ['Type', a.detectedMode],
      ['Colours', a.palette.map(swatch).join('') || '—'],
      ['Checker cell', a.checkerCell ? a.checkerCell + 'px' : '—'],
      ['Clean border', Math.round(a.borderMatch * 100) + '%'],
      ['Transparent px', Math.round(a.transparentShare * 1000) / 10 + '%'],
    ])]));
  }
  if (S.step === 'background' && S.bg) {
    const st = S.bg.stats;
    add(card('Result', [kv([
      ['Mode', st.mode],
      ['Tolerance', st.tolerance],
      ['Foreground', (st.foregroundShare * 100).toFixed(1) + '%'],
      ['Gaps punched out', st.holesFilled],
      ['Gaps kept (art)', st.holesKept],
      ['Sticker border', st.stickerWidth ? `${st.stickerWidth}px${st.stickerDetected ? ' (detected)' : ''}` : st.stickerDetected ? 'detected, removed' : 'none'],
      ['Specks removed', st.specksRemoved],
      ['Hairlines removed', st.hairlinesRemoved],
      ['Manual edits', st.editsApplied ?? 0],
    ])]));
    if (st.warnings.length) add(card('Warnings', notesList(st.warnings)));
    add(card('Tips', notesList([
      { kind: 'info', text: 'Use "Before / After" to scrub the original against the cutout.' },
      { kind: 'info', text: '"Mask" shows exactly what is kept. Magenta/green reveal halos.' },
      { kind: 'info', text: 'Not sure? "Compare all options" renders every preset side by side.' },
    ])));
  }
  if (S.step === 'layout' && S.layout) renderLayoutInspector(add);
  if (S.step === 'cut' && S.cut[S.view]) {
    const c = S.cut[S.view];
    if (!c.figure) {
      add(card('Nothing to cut', notesList([{ kind: 'info', text: `No ${S.view} view is assigned. Assign one in Views & parts, or let the back view mirror the front.` }])));
      return;
    }
    const segs = (c.seams || []).filter((x) => SEAMS[x.id]?.joint).map((x) => SEAMS[x.id].label);
    add(card('This view', [kv([
      ['Parts', viewParts().filter((p) => (c.areas[p.id] || 0) > 0 || c.figure.separate.some((x) => x.role === p.id)).length],
      ['Seams', (c.seams || []).length],
      ['Joint cuts', segs.length ? segs.join(', ') : 'none'],
      ['Paint / lasso', (S.settings.cut[S.view]?.paint || []).length],
    ])]));
    add(cutChecksCard(c));
    const warn = c.warnings.map((w) => ({ kind: /leak|No pixels|split into|touch/.test(w) ? 'warn' : 'info', text: w }));
    if (warn.length) add(card('Notes', notesList(warn)));
    add(card('Controls', notesList([
      { kind: 'info', text: 'Mouse wheel zooms, right/middle-drag or Space+drag pans.' },
      { kind: 'info', text: 'Ctrl+Z / Ctrl+Shift+Z undo and redo any change.' },
    ])));
  }
  if ((S.step === 'rig' || S.step === 'preview') && S.build) {
    const b = S.build;
    const v = b.views.find((x) => x.view === (S.step === 'rig' ? S.view : 'front'));
    if (S.step === 'rig' && v) {
      const rows = v.parts
        .slice()
        .sort((p, q) => q.order - p.order)
        .map((p) => [
          `${swatch(ROLE_COLOR[p.role])}${ROLE_LABEL[p.role]}`,
          `${p.cut ? 'cut' : 'loose'} · layer ${p.order}` + (p.fillStats.cap || p.fillStats.underlap ? ` · fill ${p.fillStats.cap + p.fillStats.underlap}px` : ''),
        ]);
      add(card(v.mirroredFrom ? `Parts (mirrored from ${v.mirroredFrom})` : 'Parts (top to bottom)', [kv(rows)]));
      add(card('Handles', notesList([
        { kind: 'info', text: '● pivot (rotation point) · ◆ elbow/knee & wrist/ankle · ✚ hand grip (held items).' },
        { kind: 'info', text: 'Loose parts (drawn separately on the sheet) can be dragged to attach them.' },
      ])));
    }
    add(card('Rig', [kv([
      ['Export scale', b.scale.toFixed(2) + '×'],
      ['Rig height', Math.round(b.puppet.rig.height) + 'px'],
      ['Sprites', b.sprites.length],
    ])]));
    const notes = [...b.notes.map((t) => ({ kind: 'info', text: t })), ...b.warnings.map((t) => ({ kind: 'warn', text: t }))];
    if (notes.length) add(card('Notes', notesList(notes)));
    const rc = b.rigChecks || [];
    add(card('Rig check', [
      rc.length
        ? el('div', { class: 'notes' }, rc.map((k) => el('div', { class: 'note ' + k.level }, [el('span', { text: `${k.level === 'bad' ? '✖' : '⚠'} ${k.view}: ${k.text}` })])))
        : el('span', { class: 'small ok', text: '✓ Bones point the right way, widths measured, pelvis above the hips, both hands can hold items.' }),
      rc.some((k) => k.level === 'bad') ? el('span', { class: 'small muted', text: 'Most of these come from a seam in the wrong place — see the Cut check in "Cut & define parts".' }) : null,
    ]));
    if (S.step === 'preview') {
      const thumbs = el('div', { class: 'sprite-thumbs' });
      for (const sp of b.sprites) {
        thumbs.append(el('figure', {}, [
          el('img', { src: sess(`/sprites/${sp.name}.png`) + `?max=120&v=${S.buildVersion}` }),
          el('figcaption', { text: `${sp.name} ${sp.width}×${sp.height}` }),
        ]));
      }
      add(card('Exported sprites', [thumbs]));
    }
  }
}

const GARMENT_CHOICES = [
  ['hair', 'Hair'], ['hat', 'Hat'], ['shirt', 'Shirt'], ['jacket', 'Jacket'], ['jacket:cloak', 'Cloak'],
  ['pants', 'Pants'],
  ['shoes:l', 'Left shoe / boot'], ['shoes:r', 'Right shoe / boot'],
  ['gloves:l', 'Left glove / bracer'], ['gloves:r', 'Right glove / bracer'],
];

function parseGarmentChoice(choice) {
  const parts = String(choice || '').split(':');
  const slot = parts[0];
  let style;
  let side;
  for (const p of parts.slice(1)) {
    if (p === 'l' || p === 'r') side = p;
    else if (p) style = p;
  }
  return { slot, style, side };
}

function garmentChoiceKey(tag) {
  return tag.slot + (tag.style ? ':' + tag.style : '') + (tag.side ? ':' + tag.side : '');
}

/** Sets (or clears) the garment tag of an island; tags become explicit from then on. */
async function setGarmentTag(islandId, choice, viewName) {
  const cur = (S.layers?.tags || []).map((t) => ({ ...t })).filter((t) => t.islandId !== islandId);
  if (choice) {
    const { slot, style, side } = parseGarmentChoice(choice);
    cur.push({ islandId, slot, view: viewName === 'ignore' ? 'front' : viewName, ...(style ? { style } : {}), ...(side ? { side } : {}) });
  }
  const asg = S.layout.assignments.map((a) => ({ ...a }));
  const a = asg.find((x) => x.islandId === islandId);
  if (choice && a) a.view = 'ignore';
  await patchSettings({ layers: { tags: cur }, assignments: asg });
}

function renderLayoutInspector(add) {
  const L = S.layout;
  const asg = new Map(L.assignments.map((x) => [x.islandId, x]));
  const layered = !!S.layers?.layered;
  const tagOf = new Map((S.layers?.tags || []).map((t) => [t.islandId, t]));
  const list = el('div', { class: 'island-list' });
  const majors = L.islands.filter((i) => i.kind === 'major').sort((a, b) => b.area - a.area);
  const minors = L.islands.filter((i) => i.kind !== 'major');
  const row = (isl) => {
    const a = asg.get(isl.id) || { view: 'ignore', role: 'figure' };
    const tag = layered ? tagOf.get(isl.id) : null;
    const shownView = tag && tag.view !== 'ignore' ? tag.view : a.view;
    const viewSel = el('select');
    for (const [v, t] of [['front', 'Front'], ['back', 'Back'], ['ignore', 'Ignore']]) viewSel.add(new Option(t, v));
    viewSel.value = shownView;
    const roleSel = el('select');
    const pv = shownView === 'back' ? 'back' : 'front';
    roleSel.add(new Option(layered ? 'Base body' : 'Whole body', 'figure'));
    const seenRoles = new Set(['figure']);
    for (const p of viewParts(pv)) {
      roleSel.add(new Option(p.label, p.id));
      seenRoles.add(p.id);
    }
    for (const r of ROLES) {
      if (!seenRoles.has(r)) roleSel.add(new Option(BASE_LABEL[r] || r, r));
    }
    if (layered) {
      const og = document.createElement('optgroup');
      og.label = 'Garment';
      for (const [k, t] of GARMENT_CHOICES) og.append(new Option(t, 'g:' + k));
      roleSel.append(og);
    }
    const tagKey = tag ? 'g:' + garmentChoiceKey(tag) : null;
    const value = tag && tag.view !== 'ignore' ? tagKey : a.role;
    if (![...roleSel.options].some((o) => o.value === value)) roleSel.add(new Option(value, value));
    roleSel.value = value;
    roleSel.disabled = shownView === 'ignore';
    const change = () => {
      const r = roleSel.value;
      if (r.startsWith('g:')) return setGarmentTag(isl.id, r.slice(2), viewSel.value);
      if (tag) {
        // garment → body part: drop the tag, assign the island
        const cur = (S.layers?.tags || []).filter((t) => t.islandId !== isl.id);
        const asgs = S.layout.assignments.map((x) => (x.islandId === isl.id ? { ...x, view: viewSel.value, role: r } : { ...x }));
        return patchSettings({ layers: { tags: cur }, assignments: asgs });
      }
      return setAssignment(isl.id, viewSel.value, r);
    };
    viewSel.addEventListener('change', () => {
      if (tag) return setGarmentTag(isl.id, viewSel.value === 'ignore' ? null : tagKey.slice(2), viewSel.value);
      change();
    });
    roleSel.addEventListener('change', change);
    const color = tag && tag.view !== 'ignore' ? [168, 85, 247] : a.view === 'front' ? [56, 189, 248] : a.view === 'back' ? [251, 146, 60] : [100, 116, 139];
    const thumb = islandThumb(isl, color);
    const isSel = S.selectedIsland === isl.id;
    const r = el('div', { class: 'island-row' + (isSel ? ' sel' : ''), title: `Island #${isl.id} (${isl.bounds.width}×${isl.bounds.height} at ${isl.bounds.x},${isl.bounds.y})` }, [
      thumb,
      el('span', { class: 'island-meta', text: `#${isl.id} ${isl.kind === 'major' ? '' : isl.kind + ' '}${isl.bounds.width}×${isl.bounds.height}` }),
      viewSel,
      roleSel,
    ]);
    r.addEventListener('mouseenter', () => { S.hoverIsland = isl.id; view.requestDraw(); });
    r.addEventListener('mouseleave', () => { S.hoverIsland = null; view.requestDraw(); });
    r.addEventListener('click', (e) => { if (e.target.tagName !== 'SELECT') { S.selectedIsland = isl.id; focusIsland(isl); renderInspector(); } });
    return r;
  };
  for (const i of majors) list.append(row(i));
  add(card('Islands', [list]));
  if (minors.length) {
    const minorHasSel = minors.some((i) => i.id === S.selectedIsland);
    const det = el('details', minorHasSel ? { open: true } : {}, [el('summary', { class: 'small muted', text: `${minors.length} captions & specks (ignored)` })]);
    const l2 = el('div', { class: 'island-list' });
    for (const i of minors) l2.append(row(i));
    det.append(l2);
    add(det);
  }
  if (L.notes.length) add(card('Notes', notesList(L.notes.map((t) => ({ kind: 'info', text: t })))));
}

function renderStrip() {
  const strip = $('strip');
  strip.innerHTML = '';
  if (S.step === 'background') {
    if (S.variantsLoading) strip.append(el('div', { class: 'small muted', text: 'Rendering alternatives…' }));
    for (const v of S.variants || []) {
      const on = JSON.stringify(v.settings) !== '{}' && Object.entries(v.settings).every(([k, val]) => JSON.stringify(S.settings.background[k]) === JSON.stringify(val));
      const card = el('div', { class: 'variant' + (on ? ' on' : ''), title: v.description }, [
        el('div', { class: 'thumb', style: `background-image:url(${v.png}), repeating-conic-gradient(#2a3546 0% 25%, #161d29 0% 50%); background-size: contain, 12px 12px; background-repeat: no-repeat, repeat;` }),
        el('b', { text: v.label }),
        el('span', { text: `${v.description} · keeps ${(v.stats.foregroundShare * 100).toFixed(0)}%` }),
      ]);
      card.addEventListener('click', () => applyVariant(v));
      strip.append(card);
    }
  }
  if (S.step === 'preview' && S.build) {
    const g = el('div', { class: 'gallery' });
    S.gallery = [];
    for (const p of S.presets) {
      const c = el('canvas', { width: 300, height: 230 });
      const fig = el('figure', { class: p.id === S.preview.preset ? 'on' : '' }, [c, el('figcaption', { text: p.name })]);
      fig.addEventListener('click', () => { S.preview.preset = p.id; S.preview.idx = 0; renderStrip(); renderToolbar(); });
      g.append(fig);
      S.gallery.push({ id: p.id, canvas: c });
    }
    strip.append(g);
  }
}

// ---------------------------------------------------------------------------
// Viewport / canvas per step
// ---------------------------------------------------------------------------

function setupViewport() {
  const lib = $('libraryView');
  const hint = $('viewportHint');
  view.painters = [];
  view.setTool(null);
  $('sheetCanvas').hidden = false;
  stage.hidden = true;
  if (lib) lib.hidden = true;
  setHint('');

  if (!S.session || S.step === 'source') {
    if (!S.session) {
      showLibrary();
      return;
    }
    view.setContent(S.session.width, S.session.height, true);
    view.painters.push((ctx, v) => {
      paintChecker(ctx, v, S.session.width, S.session.height);
      if (S.sourceImg) ctx.drawImage(S.sourceImg, 0, 0);
    });
    hint.dataset.base = 'Original image';
    setHint();
    view.requestDraw();
    return;
  }

  view.setContent(S.session.width, S.session.height, true);
  if (S.step === 'background') {
    view.painters.push(paintBackgroundStep, paintBgEdits);
    if (S.bgTool) view.setTool(bgTool(S.bgTool));
    else if (S.backdrop === 'split') view.setTool(splitTool);
    hint.dataset.base = S.bgTool
      ? BG_TOOLS[S.bgTool].tip
      : S.backdrop === 'split'
        ? 'Drag to compare original (left) and cutout (right)'
        : '';
  } else if (S.step === 'layout') {
    view.painters.push(paintLayoutStep);
    view.setTool(islandTool);
    hint.dataset.base = 'Click an island to assign it';
  } else if (S.step === 'cut') {
    view.painters.push(paintCutStep);
    view.setTool(S.guide ? guideTool : S.cutPlace ? cutPlaceTool : S.seamDraw ? seamDrawTool : cutToolFor(S.cutTool));
    hint.dataset.base = S.cutPlace
      ? `Click ${S.cutPlace.clicks.length + 1} of 3 — ${CUT_CLICKS[S.cutPlace.clicks.length].replace('%', partLabel(S.cutPlace.part))}`
      : S.picking
      ? 'Click on the colours you want to select (e.g. the dark hair and its highlight)'
      : S.guide
      ? `Click ${(S.guide.clicks.length || 0) + 1} of 2 for ${SEAM_HELP[S.guide.queue[S.guide.idx]]?.title}`
      : S.seamDraw
      ? S.seamDraw.mode === 'hips'
        ? 'Draw the hip line in one stroke: from outside one hip, down along the groin to the crotch, up and out past the other hip (Esc cancels)'
        : `Draw the ${seamLabel({ id: S.seamDraw.id })} cut in one stroke, across the body where it should bend (Esc cancels)`
      : S.cutTool === 'seams'
        ? 'Click a yellow line for help · drag handles to move · double-click to add a bend · right-click a point to delete'
        : S.cutTool === 'erase'
          ? 'Paint to drop pixels from the puppet'
          : `${S.cutTool === 'lasso' ? 'Draw around' : 'Paint'} pixels of ${partLabel(S.brushRole)}`;
  } else if (S.step === 'rig') {
    view.painters.push(paintRigStep);
    view.setTool(rigTool);
    hint.dataset.base = 'Drag pivots / joints / grips · drag loose parts to attach them';
  } else if (S.step === 'preview') {
    $('sheetCanvas').hidden = true;
    stage.hidden = false;
    resizeStage();
    hint.textContent = '';
    return;
  }
  fitForStep();
  setHint();
  view.requestDraw();
}

let lastFitKey = '';
function fitForStep() {
  if (!S.session) return;
  const key = S.step + ':' + S.view + ':' + S.session.id;
  if (view.userZoomed && key === lastFitKey) return;
  lastFitKey = key;
  view.userZoomed = false;
  if ((S.step === 'cut' || S.step === 'rig') && S.cut[S.view]?.figure) {
    const f = S.cut[S.view].figure;
    let r = f.figureBounds ? { ...f.figureBounds } : null;
    for (const s of f.separate) r = r ? union(r, s.bounds) : { ...s.bounds };
    if (r) {
      const m = 30;
      view.fit({ x: r.x - m, y: r.y - m, width: r.width + 2 * m, height: r.height + 2 * m });
      return;
    }
  }
  view.fit();
}

function union(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

function paintBackdrop(ctx, v, w, h, kind = S.backdrop) {
  if (kind === 'checker' || kind === 'split') paintChecker(ctx, v, w, h);
  else {
    ctx.fillStyle = { dark: '#0b0f17', light: '#f3f4f6', magenta: '#ff00ff', green: '#00c060', mask: '#000' }[kind] || '#111';
    ctx.fillRect(0, 0, w, h);
  }
}

function paintBackgroundStep(ctx, v) {
  const w = S.session.width;
  const h = S.session.height;
  paintBackdrop(ctx, v, w, h);
  if (!S.cutoutImg) return;
  if (S.backdrop === 'mask') {
    if (!S.maskCanvas || S.maskCanvas.src !== S.cutoutImg) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d');
      g.drawImage(S.cutoutImg, 0, 0);
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = '#fff';
      g.fillRect(0, 0, w, h);
      S.maskCanvas = c;
      S.maskCanvas.src = S.cutoutImg;
    }
    ctx.drawImage(S.maskCanvas, 0, 0);
  } else if (S.backdrop === 'split') {
    const sx = S.split * w;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, sx, h);
    ctx.clip();
    ctx.drawImage(S.sourceImg, 0, 0);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, 0, w - sx, h);
    ctx.clip();
    ctx.drawImage(S.cutoutImg, 0, 0);
    ctx.restore();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = v.px(2);
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, h);
    ctx.stroke();
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(sx, h / 2, v.px(9), 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.drawImage(S.cutoutImg, 0, 0);
  }
}

function islandThumb(isl, color) {
  const c = document.createElement('canvas');
  c.width = 28;
  c.height = 28;
  c.className = 'island-thumb';
  c.style.borderColor = `rgb(${color[0]},${color[1]},${color[2]})`;
  const ctx = c.getContext('2d');
  if (S.cutoutImg && isl.bounds.width > 0 && isl.bounds.height > 0) {
    const b = isl.bounds;
    const scale = Math.min(24 / b.width, 24 / b.height);
    const dw = b.width * scale;
    const dh = b.height * scale;
    ctx.drawImage(S.cutoutImg, b.x, b.y, b.width, b.height, (28 - dw) / 2, (28 - dh) / 2, dw, dh);
  }
  return c;
}

function rebuildLayoutOverlay() {
  const asg = new Map((S.layout?.assignments || []).map((a) => [a.islandId, a]));
  const garments = new Set(S.layers?.layered ? (S.layers.tags || []).filter((t) => t.view !== 'ignore').map((t) => t.islandId) : []);
  const col = (id) => {
    if (garments.has(id)) return [168, 85, 247, 55];
    const a = asg.get(id);
    if (!a || a.view === 'ignore') return [40, 40, 48, 105];
    return a.view === 'front' ? [56, 189, 248, 60] : [251, 146, 60, 60];
  };
  S.layoutOverlay = colorizeMap(S.layoutMap, col);
  S.layoutOutline = outlineMap(S.layoutMap, (id) => {
    if (garments.has(id)) return [168, 85, 247];
    const a = asg.get(id);
    if (!a || a.view === 'ignore') return [100, 116, 139];
    return a.view === 'front' ? [56, 189, 248] : [251, 146, 60];
  });
}

function islandAt(p) {
  if (!S.layoutMap) return null;
  const x = Math.round(p.x);
  const y = Math.round(p.y);
  if (x < 0 || y < 0 || x >= S.layoutMap.width || y >= S.layoutMap.height) return null;
  const i = (y * S.layoutMap.width + x) * 4;
  if (!S.layoutMap.data[i + 3]) return null;
  return S.layoutMap.data[i] + S.layoutMap.data[i + 1] * 256;
}

function paintLayoutStep(ctx, v) {
  const w = S.session.width;
  const h = S.session.height;
  paintBackdrop(ctx, v, w, h);
  if (S.cutoutImg) ctx.drawImage(S.cutoutImg, 0, 0);
  if (!S.layout) return;
  if (S.layoutOverlay) ctx.drawImage(S.layoutOverlay, 0, 0);
  if (S.layoutOutline) ctx.drawImage(S.layoutOutline, 0, 0);
  const asg = new Map(S.layout.assignments.map((a) => [a.islandId, a]));
  ctx.font = `600 ${v.px(12)}px ui-sans-serif, system-ui`;
  ctx.textBaseline = 'bottom';
  for (const isl of S.layout.islands) {
    const a = asg.get(isl.id);
    const tag = S.layers?.layered ? (S.layers.tags || []).find((t) => t.islandId === isl.id && t.view !== 'ignore') : null;
    const b = isl.bounds;
    const hot = S.hoverIsland === isl.id || S.selectedIsland === isl.id;
    if (hot) {
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = v.px(2.5);
      ctx.setLineDash([v.px(6), v.px(4)]);
      ctx.strokeRect(b.x - v.px(3), b.y - v.px(3), b.width + v.px(6), b.height + v.px(6));
      ctx.setLineDash([]);
    }
    if (isl.kind !== 'major' && !hot) continue;
    const garmentName = tag ? (GARMENT_CHOICES.find(([k]) => k === garmentChoiceKey(tag))?.[1] || tag.slot) : null;
    const desc = tag
      ? `${tag.view.toUpperCase()} · ${garmentName}`
      : !a || a.view === 'ignore' ? (isl.kind === 'major' ? 'ignored' : isl.kind) : `${a.view.toUpperCase()} · ${a.role === 'figure' ? (S.layers?.layered ? 'base body' : 'whole body') : partLabel(a.role, a.view)}`;
    const label = `#${isl.id} · ${desc}`;
    const tw = ctx.measureText(label).width;
    const color = hot ? '#ca8a04' : tag ? '#7c3aed' : !a || a.view === 'ignore' ? '#475569' : a.view === 'front' ? '#0284c7' : '#ea580c';
    ctx.fillStyle = color;
    ctx.fillRect(b.x, b.y - v.px(18), tw + v.px(10), v.px(17));
    ctx.fillStyle = '#fff';
    ctx.fillText(label, b.x + v.px(5), b.y - v.px(3));
  }
}

function focusIsland(isl) {
  const b = isl.bounds;
  view.focus({ x: b.x - 40, y: b.y - 40, width: b.width + 80, height: b.height + 80 });
}

async function setAssignment(islandId, viewName, role) {
  const cur = S.layout.assignments.map((a) => ({ ...a }));
  const a = cur.find((x) => x.islandId === islandId);
  if (a) {
    a.view = viewName;
    a.role = viewName === 'ignore' ? 'figure' : role;
  } else cur.push({ islandId, view: viewName, role });
  // one whole-body figure per view: demote others
  if (role === 'figure' && viewName !== 'ignore') {
    for (const o of cur) if (o.islandId !== islandId && o.view === viewName && o.role === 'figure') o.view = 'ignore';
  }
  await patchSettings({ assignments: cur });
}

// ----- cut step -----

function currentSeams() {
  if (S.editSeams) return S.editSeams;
  return S.cut[S.view]?.seams || [];
}

function paintCutStep(ctx, v) {
  const w = S.session.width;
  const h = S.session.height;
  paintBackdrop(ctx, v, w, h);
  if (S.cutoutImg) ctx.drawImage(S.cutoutImg, 0, 0);
  const cut = S.cut[S.view];
  if (!cut) return;
  if (S.cutOverlay[S.view] && S.overlayAlpha > 0) {
    ctx.globalAlpha = S.overlayAlpha;
    ctx.drawImage(S.cutOverlay[S.view], 0, 0);
    ctx.globalAlpha = 1;
  }
  // loose parts of this view, tinted
  ctx.font = `600 ${v.px(12)}px ui-sans-serif, system-ui`;
  for (const s of cut.figure?.separate || []) {
    const b = s.bounds;
    ctx.strokeStyle = rgb(ROLE_COLOR[s.role]);
    ctx.lineWidth = v.px(2);
    ctx.setLineDash([v.px(5), v.px(4)]);
    ctx.strokeRect(b.x, b.y, b.width, b.height);
    ctx.setLineDash([]);
    ctx.fillStyle = rgb(ROLE_COLOR[s.role]);
    ctx.fillText(ROLE_LABEL[s.role] + ' (loose)', b.x, b.y - v.px(4));
  }
  // effective chords (thin)
  for (const c of cut.chords || []) {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = v.px(1);
    ctx.setLineDash([v.px(3), v.px(3)]);
    ctx.beginPath();
    c.path.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // the automatic seams, for comparison with hand / AI-placed ones
  if (S.showAutoSeams && S.settings.cut[S.view]?.seams && cut.autoSeams) {
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = v.px(2);
    ctx.setLineDash([v.px(6), v.px(4)]);
    for (const a of cut.autoSeams) {
      ctx.beginPath();
      a.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  const flagged = new Set((cut.checks || []).flatMap((k) => (k.seam ? [k.seam] : k.seams || [])));
  // editable seams
  const seams = currentSeams();
  for (const s of seams) {
    const col = partColor(seamChild(s));
    const hot = (seamHover && seamHover.seam === s.id) || S.selSeam === s.id;
    ctx.strokeStyle = flagged.has(s.id) ? '#ef4444' : '#0b1120';
    ctx.lineWidth = v.px(flagged.has(s.id) ? 7 : 5);
    ctx.beginPath();
    s.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
    ctx.strokeStyle = hot ? '#fff' : '#facc15';
    ctx.lineWidth = v.px(hot ? 3 : 2);
    ctx.stroke();
    s.points.forEach((p, i) => {
      ctx.fillStyle = seamHover && seamHover.seam === s.id && seamHover.point === i ? '#fff' : rgb(col);
      ctx.strokeStyle = '#0b1120';
      ctx.lineWidth = v.px(2);
      ctx.beginPath();
      ctx.arc(p.x, p.y, v.px(6), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
    const focused = !S.guide && S.cutTool === 'seams' && s.id === (seamDrag?.seam || seamHover?.seam || S.selSeam);
    if (focused) continue; // the side chips explain this seam
    const mid = s.points[Math.floor((s.points.length - 1) / 2)];
    const nxt = s.points[Math.floor((s.points.length - 1) / 2) + 1] || mid;
    const lx = (mid.x + nxt.x) / 2;
    const ly = (mid.y + nxt.y) / 2;
    const label = seamLabel(s);
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = '#0b1120cc';
    ctx.fillRect(lx + v.px(8), ly - v.px(16), tw + v.px(8), v.px(15));
    ctx.fillStyle = '#facc15';
    ctx.fillText(label, lx + v.px(12), ly - v.px(4));
  }
  // which side becomes which part, for the hovered / selected / dragged seam
  const focus = seams.find((x) => x.id === (seamDrag?.seam || seamHover?.seam || S.selSeam));
  if (focus && S.cutTool === 'seams' && !S.guide) drawSeamSides(ctx, v, focus);

  // paint strokes preview
  const paints = S.settings.cut[S.view]?.paint || [];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const st of paints) {
    const col = st.role === 'erase' ? [0, 0, 0] : partColor(st.role);
    if (st.polygon) {
      ctx.strokeStyle = rgb(col, 0.9);
      ctx.lineWidth = v.px(1);
      ctx.setLineDash([v.px(4), v.px(3)]);
      ctx.beginPath();
      st.polygon.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
      continue;
    }
    ctx.strokeStyle = rgb(col, 0.3);
    ctx.lineWidth = st.radius * 2;
    ctx.beginPath();
    st.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    if (st.points.length === 1) ctx.lineTo(st.points[0].x + 0.01, st.points[0].y);
    ctx.stroke();
  }
}

/**
 * Cut checks (spriteImport/seamCheck.ts): hand- or AI-placed seams far from where the automatic cut
 * puts them, seams that don't cut across their limb, left / right parts of very different size.
 * Each comes with the automatic seam as a one-click fix.
 */
function cutChecksCard(c) {
  const checks = c.checks || [];
  const custom = !!S.settings.cut[S.view]?.seams;
  const rows = checks.map((k) => {
    const ids = k.seam ? [k.seam] : k.seams || [];
    return el('div', { class: 'note ' + (k.level === 'bad' ? 'bad' : 'warn') }, [
      el('span', { text: (k.level === 'bad' ? '✖ ' : '⚠ ') + k.text }),
      k.fix === 'auto-seam' && ids.length && c.autoSeams
        ? el('button', { class: 'ghost small', text: ids.length > 1 ? `Use automatic (${ids.length})` : 'Use automatic', title: 'Replace ' + ids.join(', ') + ' by the automatic seam(s)', onclick: () => useAutoSeams(ids) })
        : null,
    ]);
  });
  return card('Cut check', [
    checks.length ? el('div', { class: 'notes' }, rows) : el('span', { class: 'small ok', text: custom ? '✓ Your seams agree with the automatic cut.' : '✓ Automatic seams — nothing to check.' }),
    custom && c.autoSeams
      ? el('div', { class: 'btnrow' }, [
          el('label', { class: 'check' }, [el('input', { type: 'checkbox', checked: S.showAutoSeams, onchange: (e) => { S.showAutoSeams = e.target.checked; view.requestDraw(); } }), 'Show the automatic seams (green dashes)']),
          checks.length ? el('button', { class: 'ghost small', text: 'Use automatic for all flagged', onclick: () => useAutoSeams([...new Set(checks.flatMap((k) => (k.seam ? [k.seam] : k.seams || [])))]) }) : null,
        ])
      : null,
  ]);
}

/** Replaces the given seams of this view by the automatic ones (adds them when missing). */
async function useAutoSeams(ids) {
  const c = S.cut[S.view];
  if (!c?.autoSeams) return;
  const want = new Set(ids);
  const cur = currentSeams().filter((x) => !want.has(x.id));
  const auto = c.autoSeams.filter((x) => want.has(x.id)).map((x) => JSON.parse(JSON.stringify(x)));
  await patchCut({ seams: [...cur, ...auto] });
  toast(`Using the automatic ${ids.length > 1 ? ids.length + ' seams' : ids[0]}.`, 'ok');
}

async function patchCut(patch) {
  const cur = S.settings.cut[S.view] || {};
  await patchSettings({ cut: { [S.view]: { ...cur, ...patch } } });
}

function addSeam(id) {
  const f = S.cut[S.view]?.figure;
  const b = f?.figureBounds;
  if (!b) return;
  const cx = b.x + b.width / 2;
  const place = {
    neck: [{ x: cx - b.width * 0.2, y: b.y + b.height * 0.25 }, { x: cx + b.width * 0.2, y: b.y + b.height * 0.25 }],
    shoulder_l: [{ x: b.x + b.width * 0.3, y: b.y + b.height * 0.45 }, { x: b.x + b.width * 0.15, y: b.y + b.height * 0.33 }],
    shoulder_r: [{ x: b.x + b.width * 0.7, y: b.y + b.height * 0.45 }, { x: b.x + b.width * 0.85, y: b.y + b.height * 0.33 }],
    hip_l: [{ x: b.x + b.width * 0.25, y: b.y + b.height * 0.66 }, { x: cx, y: b.y + b.height * 0.66 }],
    hip_r: [{ x: cx, y: b.y + b.height * 0.66 }, { x: b.x + b.width * 0.75, y: b.y + b.height * 0.66 }],
    crotch: [{ x: cx, y: b.y + b.height * 0.66 }, { x: cx, y: b.y + b.height * 0.8 }],
  }[id];
  const ext = { neck: [true, true], shoulder_l: [true, true], shoulder_r: [true, true], hip_l: [true, false], hip_r: [false, true], crotch: [false, true] }[id];
  const seams = JSON.parse(JSON.stringify(currentSeams()));
  seams.push({ id, points: place, extendStart: ext[0], extendEnd: ext[1] });
  patchCut({ seams });
}

let seamHover = null;
let seamDrag = null;
function hitSeam(p) {
  const tol = view.px(9);
  const seams = currentSeams();
  for (const s of seams) {
    for (let i = 0; i < s.points.length; i++) {
      if (Math.hypot(s.points[i].x - p.x, s.points[i].y - p.y) <= tol) return { seam: s.id, point: i };
    }
  }
  for (const s of seams) {
    for (let i = 1; i < s.points.length; i++) {
      if (distSeg(p, s.points[i - 1], s.points[i]) <= tol) return { seam: s.id, point: -1, segment: i };
    }
  }
  return null;
}
function distSeg(p, a, b) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const l2 = vx * vx + vy * vy || 1;
  let t = ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(a.x + vx * t - p.x, a.y + vy * t - p.y);
}

// ----- freehand seams -----

/** Ramer–Douglas–Peucker: the fewest points that keep a stroke within `eps` px. */
function simplifyStroke(pts, eps) {
  if (pts.length <= 2) return pts.slice();
  let worst = -1;
  let wi = 0;
  const a = pts[0];
  const b = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = distSeg(pts[i], a, b);
    if (d > worst) {
      worst = d;
      wi = i;
    }
  }
  if (worst <= eps) return [a, b];
  return [...simplifyStroke(pts.slice(0, wi + 1), eps).slice(0, -1), ...simplifyStroke(pts.slice(wi), eps)];
}

function startSeamDraw(mode) {
  S.seamDraw = mode;
  S.cutTool = 'seams';
  drawStroke = null;
  setupViewport();
  renderControls();
}

function stopSeamDraw() {
  S.seamDraw = null;
  drawStroke = null;
  setupViewport();
  renderControls();
}

function drawCutsCard() {
  if (S.seamDraw) {
    return card('Drawing a cut', [
      el('span', { class: 'small', text: S.seamDraw.mode === 'hips'
        ? 'One stroke: start outside the left hip, follow the groin down to the crotch, and go up and out past the right hip. The lowest point of the stroke becomes the crotch; the thighs start below the line.'
        : `One stroke across the body where ${seamLabel({ id: S.seamDraw.id })} should bend. Curves are kept (a few points per bend).` }),
      el('button', { class: 'ghost small', text: 'Cancel (Esc)', onclick: stopSeamDraw }),
    ]);
  }
  const hasCrotch = currentSeams().some((x) => x.id === 'crotch');
  return card('Draw a cut', [
    el('span', { class: 'small muted', text: 'Cuts don’t have to be straight: draw the curve where the body should split — the hip line through the groin, or the line between the legs where the thighs touch.' }),
    el('div', { class: 'btnrow wrap' }, [
      el('button', { class: 'small', text: '✏ Hip line through the crotch', title: 'One stroke from hip to hip, down through the crotch: replaces Hip L, Hip R and the top of Between legs', onclick: () => startSeamDraw({ mode: 'hips' }) }),
      el('button', { class: 'small', text: hasCrotch ? '✏ Between the legs' : '✏ Add between the legs', title: 'Draw the line between the legs, from the crotch down to where the legs part', onclick: () => startSeamDraw({ mode: 'seam', id: 'crotch' }) }),
    ]),
    el('span', { class: 'small muted', text: 'Any selected cut can also be redrawn freehand (✏ Draw freehand in its card).' }),
  ]);
}

let drawStroke = null;

/** Applies a drawn stroke (sheet px) to the seams of this view. */
async function finishSeamDraw(stroke) {
  const mode = S.seamDraw;
  const pts = simplifyStroke(stroke, 1.2).map((q) => ({ x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10 }));
  if (pts.length < 2 || Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 4) {
    toast('Draw a longer stroke across the body.', 'bad');
    return;
  }
  const seams = JSON.parse(JSON.stringify(currentSeams()));
  const put = (id, points, flags) => {
    const s = seams.find((x) => x.id === id);
    if (s) Object.assign(s, { points, ...flags });
    else seams.push({ id, points, ...flags });
  };
  if (mode.mode === 'hips') {
    const line = pts[0].x <= pts[pts.length - 1].x ? pts : [...pts].reverse();
    // the crotch = the lowest point of the stroke (largest y), away from the ends
    let apex = -1;
    for (let i = 1; i < line.length - 1; i++) if (apex < 0 || line[i].y > line[apex].y) apex = i;
    if (apex < 0) {
      // a straight stroke: split it in the middle
      const mid = { x: (line[0].x + line[line.length - 1].x) / 2, y: (line[0].y + line[line.length - 1].y) / 2 };
      line.splice(1, 0, mid);
      apex = 1;
    }
    const c = line[apex];
    put('hip_l', line.slice(0, apex + 1), { extendStart: true, extendEnd: false, drawn: true });
    put('hip_r', line.slice(apex), { extendStart: false, extendEnd: true, drawn: true });
    const crotch = seams.find((x) => x.id === 'crotch');
    const h = S.cut[S.view]?.figure?.figureBounds?.height || 200;
    if (crotch && crotch.points.length >= 2) {
      // keep the between-legs line, starting at the new crotch point
      const rest = crotch.points.slice(1).filter((q) => q.y > c.y + 2);
      crotch.points = [c, ...(rest.length ? rest : [{ x: c.x, y: c.y + h * 0.06 }])];
      crotch.drawn = true;
    } else {
      put('crotch', [c, { x: c.x, y: c.y + h * 0.06 }], { extendStart: false, extendEnd: true, drawn: true });
    }
  } else {
    const id = mode.id;
    const old = seams.find((x) => x.id === id);
    let points = pts;
    if (id === 'crotch') {
      // between the legs runs downward from the crotch point
      if (points[0].y > points[points.length - 1].y) points = [...points].reverse();
      const hipEnd = seams.find((x) => x.id === 'hip_l')?.points.slice(-1)[0];
      if (hipEnd && Math.hypot(hipEnd.x - points[0].x, hipEnd.y - points[0].y) < (S.cut[S.view]?.figure?.figureBounds?.height || 200) * 0.05) points[0] = { ...hipEnd };
    }
    put(id, points, old ? { drawn: true } : { extendStart: id !== 'crotch', extendEnd: true, snapEnds: true, drawn: true });
    S.selSeam = id;
  }
  S.seamDraw = null;
  drawStroke = null;
  setupViewport();
  await patchCut({ seams });
  toast(mode.mode === 'hips' ? 'Hip line and crotch redrawn.' : `${seamLabel({ id: mode.id })} redrawn.`, 'ok');
}

const seamDrawTool = {
  cursor: 'crosshair',
  down(p) {
    drawStroke = [{ x: p.x, y: p.y }];
    view.requestDraw();
  },
  move(p) {
    if (!drawStroke) return;
    const last = drawStroke[drawStroke.length - 1];
    if (Math.hypot(last.x - p.x, last.y - p.y) >= view.px(2)) drawStroke.push({ x: p.x, y: p.y });
  },
  up() {
    if (!drawStroke) return;
    const st = drawStroke;
    drawStroke = null;
    finishSeamDraw(st);
  },
  paint(ctx, v) {
    const st = drawStroke;
    if (!st || st.length < 2) {
      if (v.hover) {
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = v.px(1.5);
        ctx.beginPath();
        ctx.arc(v.hover.x, v.hover.y, v.px(5), 0, Math.PI * 2);
        ctx.stroke();
      }
      return;
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0b1120';
    ctx.lineWidth = v.px(5);
    ctx.beginPath();
    st.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
    ctx.stroke();
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = v.px(2.5);
    ctx.stroke();
  },
  leave() {},
};

const seamTool = {
  cursor: 'crosshair',
  move(p) {
    if (seamDrag) {
      const s = S.editSeams.find((x) => x.id === seamDrag.seam);
      const dx = p.x - seamDrag.last.x;
      const dy = p.y - seamDrag.last.y;
      seamDrag.last = p;
      if (seamDrag.point >= 0) s.points[seamDrag.point] = { x: p.x, y: p.y };
      else s.points = s.points.map((q) => ({ x: q.x + dx, y: q.y + dy }));
      seamDrag.moved = true;
      return;
    }
    seamHover = hitSeam(p);
    view.canvas.style.cursor = seamHover ? (seamHover.point >= 0 ? 'grab' : 'move') : 'crosshair';
  },
  down(p, e) {
    const hit = hitSeam(p);
    if (!hit) {
      if (S.selSeam) {
        S.selSeam = null;
        renderControls();
      }
      return;
    }
    if (e.altKey && hit.point >= 0) return this.contextClick(p);
    S.editSeams = JSON.parse(JSON.stringify(currentSeams()));
    seamDrag = { ...hit, last: p, moved: false };
  },
  up() {
    if (seamDrag?.moved) {
      const seams = S.editSeams;
      S.selSeam = seamDrag.seam;
      seamDrag = null;
      patchCut({ seams });
    } else {
      if (seamDrag) {
        S.selSeam = seamDrag.seam;
        renderControls();
      }
      seamDrag = null;
      S.editSeams = null;
    }
  },
  dblclick(p) {
    const hit = hitSeam(p);
    if (!hit || hit.point >= 0) return;
    const seams = JSON.parse(JSON.stringify(currentSeams()));
    const s = seams.find((x) => x.id === hit.seam);
    s.points.splice(hit.segment, 0, { x: p.x, y: p.y });
    patchCut({ seams });
  },
  contextClick(p) {
    const hit = hitSeam(p);
    if (!hit || hit.point < 0) return false;
    const seams = JSON.parse(JSON.stringify(currentSeams()));
    const s = seams.find((x) => x.id === hit.seam);
    if (s.points.length > 2) s.points.splice(hit.point, 1);
    else if (confirm(`Remove the ${seamLabel(s)} cut?`)) seams.splice(seams.indexOf(s), 1);
    else return true;
    patchCut({ seams });
    return true;
  },
  leave() {
    seamHover = null;
  },
};

function cutToolFor(mode) {
  if (S.picking) return colorPickTool;
  if (mode === 'seams') return seamTool;
  const addPaint = (stroke) => {
    if (S.match.on && S.match.colors.length && stroke.role !== 'erase') {
      stroke.match = { colors: S.match.colors.map((c) => [...c]), tolerance: S.match.tolerance };
    }
    if (S.recipe) S.recipe.counts[stroke.role] = (S.recipe.counts[stroke.role] || 0) + 1;
    return patchCut({ paint: [...(S.settings.cut[S.view]?.paint || []), stroke] });
  };
  if (mode === 'lasso') {
    return makeLassoTool({ color: (a) => rgb(partColor(S.brushRole), a), onDone: (polygon) => addPaint({ role: S.brushRole, polygon }) });
  }
  const erase = mode === 'erase';
  return makeBrushTool({
    radius: () => S.brushSize,
    color: (a) => (erase ? `rgba(255,255,255,${a})` : rgb(partColor(S.brushRole), a)),
    onDone: (st) => addPaint({ role: erase ? 'erase' : S.brushRole, radius: st.radius, points: st.points }),
  });
}

// ----- generic brush / lasso / click tools -----

function makeBrushTool({ radius, color, onDone }) {
  let stroke = null;
  return {
    cursor: 'none',
    down(p) {
      stroke = { points: [p], radius: radius() };
      view.requestDraw();
    },
    move(p) {
      if (!stroke) return;
      const last = stroke.points[stroke.points.length - 1];
      if (Math.hypot(last.x - p.x, last.y - p.y) >= Math.max(1, stroke.radius * 0.3)) {
        stroke.points.push({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
      }
    },
    up() {
      if (!stroke) return;
      const st = stroke;
      stroke = null;
      onDone(st);
    },
    paint(ctx, v) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (stroke) {
        ctx.strokeStyle = color(0.45);
        ctx.lineWidth = stroke.radius * 2;
        ctx.beginPath();
        stroke.points.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
        if (stroke.points.length === 1) ctx.lineTo(stroke.points[0].x + 0.01, stroke.points[0].y);
        ctx.stroke();
      }
      if (v.hover) {
        ctx.strokeStyle = color(1);
        ctx.lineWidth = v.px(1.5);
        ctx.beginPath();
        ctx.arc(v.hover.x, v.hover.y, radius(), 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = '#000a';
        ctx.lineWidth = v.px(1);
        ctx.beginPath();
        ctx.arc(v.hover.x, v.hover.y, radius() + v.px(1.5), 0, Math.PI * 2);
        ctx.stroke();
      }
    },
  };
}

function makeLassoTool({ color, onDone }) {
  let poly = null;
  return {
    cursor: 'crosshair',
    down(p) {
      poly = [p];
    },
    move(p) {
      if (!poly) return;
      const last = poly[poly.length - 1];
      if (Math.hypot(last.x - p.x, last.y - p.y) >= view.px(3)) poly.push({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
    },
    up() {
      const pts = poly;
      poly = null;
      if (pts && pts.length >= 3) onDone(pts);
      view.requestDraw();
    },
    paint(ctx, v) {
      if (!poly) return;
      ctx.fillStyle = color(0.3);
      ctx.strokeStyle = color(1);
      ctx.lineWidth = v.px(1.5);
      ctx.setLineDash([v.px(5), v.px(4)]);
      ctx.beginPath();
      poly.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    },
  };
}

// ----- background tools -----

const BG_TOOLS = {
  erase: { label: '🖌 Erase', tip: 'Paint away residue, text or background the auto-removal missed' },
  restore: { label: '✚ Restore', tip: 'Paint back art that was removed by mistake' },
  eraseLasso: { label: '⬚ Lasso erase', tip: 'Draw around an area to remove it' },
  restoreLasso: { label: '⬚ Lasso restore', tip: 'Draw around an area to bring it back' },
  eraseIsland: { label: '✖ Remove blob', tip: 'Click a caption, speck or leftover to remove the whole blob' },
  paint: { label: '🎨 Paint', tip: 'Paint small fixes in a colour (Alt+click picks a colour from the art). Painting is part of the recipe: it survives every re-cut.' },
};

async function removeCaptions() {
  const layout = await busy(() => api(sess('/layout')));
  if (!layout) return;
  const targets = layout.islands.filter((i) => i.kind === 'caption' || i.kind === 'speck');
  if (!targets.length) {
    toast('No captions or specks found.');
    return;
  }
  const labels = S.layoutMap || imageData(await loadImage(sess('/layout-map.png') + bust()));
  // click a pixel that belongs to each island (its centroid may fall in a gap, e.g. the hole of an "O")
  const pointIn = (isl) => {
    const b = isl.bounds;
    const c = { x: Math.round(isl.centroid.x), y: Math.round(isl.centroid.y) };
    const id = (x, y) => {
      const i = (y * labels.width + x) * 4;
      return labels.data[i + 3] ? labels.data[i] + labels.data[i + 1] * 256 : 0;
    };
    if (id(c.x, c.y) === isl.id) return c;
    for (let y = b.y; y < b.y + b.height; y++) for (let x = b.x; x < b.x + b.width; x++) if (id(x, y) === isl.id) return { x, y };
    return c;
  };
  const edits = [...(S.settings.background.edits || []), ...targets.map((i) => ({ type: 'eraseIsland', point: pointIn(i) }))];
  await patchSettings({ background: { edits } });
  toast(`Removed ${targets.length} caption/speck blobs.`, 'ok');
}

function bgEditColor(type, rgb = null) {
  if (type === 'paint') {
    return (a) => {
      const c = rgb || hexToRgb(S.paintColor);
      return `rgba(${c[0]},${c[1]},${c[2]},${Math.max(a, 0.85)})`;
    };
  }
  return (a) => (type.startsWith('erase') ? `rgba(255,70,90,${a})` : `rgba(60,230,140,${a})`);
}

function hexToRgb(h) {
  const v = (h || '#000000').replace('#', '');
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

/** Colour of the source image at a sheet point (for the paint eyedropper). */
function sourceColorAt(p) {
  if (!S.sourceImg) return null;
  if (!S.sourceData) {
    const c = document.createElement('canvas');
    c.width = S.sourceImg.naturalWidth;
    c.height = S.sourceImg.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(S.sourceImg, 0, 0);
    S.sourceData = g.getImageData(0, 0, c.width, c.height);
  }
  const x = Math.round(p.x);
  const y = Math.round(p.y);
  const d = S.sourceData;
  if (x < 0 || y < 0 || x >= d.width || y >= d.height) return null;
  const i = (y * d.width + x) * 4;
  return '#' + [d.data[i], d.data[i + 1], d.data[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function bgTool(type) {
  const add = (edit) => {
    const edits = [...(S.settings.background.edits || []), edit];
    patchSettings({ background: { edits } });
  };
  if (type === 'erase' || type === 'restore') {
    return makeBrushTool({ radius: () => S.bgBrush, color: bgEditColor(type), onDone: (st) => add({ type, radius: st.radius, points: st.points }) });
  }
  if (type === 'paint') {
    const brush = makeBrushTool({ radius: () => S.bgBrush, color: bgEditColor('paint'), onDone: (st) => add({ type: 'paint', radius: st.radius, points: st.points, color: hexToRgb(S.paintColor) }) });
    const down = brush.down.bind(brush);
    brush.down = (p, e) => {
      if (e?.altKey) {
        const c = sourceColorAt(p);
        if (c) {
          S.paintColor = c;
          renderControls();
        }
        return;
      }
      down(p, e);
    };
    return brush;
  }
  if (type === 'eraseLasso' || type === 'restoreLasso') {
    return makeLassoTool({ color: bgEditColor(type), onDone: (polygon) => add({ type, polygon }) });
  }
  return {
    cursor: 'pointer',
    down(p) {
      add({ type: 'eraseIsland', point: { x: Math.round(p.x), y: Math.round(p.y) } });
    },
  };
}

function paintBgEdits(ctx, v) {
  // outline the manual edits so it is clear what was touched
  for (const e of S.settings.background.edits || []) {
    if (e.type === 'paint') continue; // painted colour is already in the cutout
    ctx.strokeStyle = bgEditColor(e.type)(0.9);
    ctx.lineWidth = v.px(1);
    ctx.setLineDash([v.px(3), v.px(3)]);
    if (e.polygon) {
      ctx.beginPath();
      e.polygon.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.closePath();
      ctx.stroke();
    } else if (e.points) {
      ctx.lineCap = 'round';
      ctx.beginPath();
      e.points.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.lineWidth = e.radius * 2;
      ctx.strokeStyle = bgEditColor(e.type)(0.12);
      ctx.setLineDash([]);
      ctx.stroke();
    } else if (e.point) {
      ctx.beginPath();
      ctx.arc(e.point.x, e.point.y, v.px(6), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
}

const splitTool = {
  cursor: 'ew-resize',
  down(p) {
    this.drag = true;
    this.move(p);
  },
  move(p) {
    if (this.drag) {
      S.split = Math.max(0, Math.min(1, p.x / S.session.width));
      view.requestDraw();
    }
  },
  up() {
    this.drag = false;
  },
};

const pickerTool = {
  cursor: 'copy',
  async down(p, e) {
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    if (x < 0 || y < 0 || x >= S.session.width || y >= S.session.height) return;
    if (!S.sourceData) S.sourceData = imageData(S.sourceImg);
    const i = (y * S.sourceData.width + x) * 4;
    const c = [S.sourceData.data[i], S.sourceData.data[i + 1], S.sourceData.data[i + 2]];
    const cur = S.settings.background.palette || [];
    const palette = e.shiftKey && cur.length ? [cur[0], c] : [c];
    view.setTool(null);
    await patchSettings({ background: { palette, mode: palette.length > 1 ? 'checker' : 'solid' } });
  },
};

const islandTool = {
  cursor: 'pointer',
  move(p) {
    const id = islandAt(p);
    if (id !== S.hoverIsland) {
      S.hoverIsland = id;
      view.canvas.style.cursor = id ? 'pointer' : '';
      view.requestDraw();
    }
  },
  down(p) {
    const id = islandAt(p);
    S.selectedIsland = id;
    renderInspector();
    document.querySelector('.island-row.sel')?.scrollIntoView({ block: 'nearest' });
    view.requestDraw();
  },
};

async function loadVariants() {
  S.variantsLoading = true;
  renderStrip();
  await busy(async () => {
    const res = await api(sess('/variants'));
    S.variants = res.variants;
  });
  S.variantsLoading = false;
  renderStrip();
}

async function applyVariant(v) {
  const base = resetBackground();
  const keep = { mode: S.settings.background.mode ?? 'auto', palette: S.settings.background.palette ?? null };
  await patchSettings({ background: { ...base, ...keep, ...v.settings } });
  renderStrip();
}

// ----- rig step: sheet-space puppet with flex test -----

const partImgs = new Map();
function partImage(name) {
  const key = `${S.session.id}/${S.buildVersion}/${name}`;
  let img = partImgs.get(key);
  if (!img) {
    img = new Image();
    img.src = `/api/sprite?path=__import/${S.session.id}/${S.buildVersion}/${name}.png`;
    img.onload = () => view.requestDraw();
    partImgs.set(key, img);
  }
  return img;
}

function buildView() {
  return S.build?.views.find((v) => v.view === S.view) || null;
}

const flexPhys = new Map();
let flexLastT = null;

/**
 * Flex-test rotations [upper, middle, end] of a limb driver. Limbs with a step
 * timing (phase) sweep in their walking order, so a gait pattern is visible.
 */
function flexLimb(m) {
  const hasPhase = typeof m.phase === 'number';
  const wave = S.flex.sweep ? Math.sin(S.flex.t * 2.2 - (hasPhase ? m.phase * Math.PI * 2 : 0)) : 1;
  const a = S.flex.angle * wave;
  const mag = Math.abs(a);
  const k = (m.gain ?? 1) * (m.mirror ? -1 : 1);
  const b = m.bendDir === -1 ? -1 : 1;
  const lock = Math.max(0, Math.min(1, m.footLock ?? 1));
  const dir = hasPhase ? (m.chain === 'arm' ? -1 : 1) : m.side === 'l' ? 1 : -1;
  if (m.chain === 'arm') return [k * a * dir, k * -mag * 0.6 * dir * b, k * -mag * 0.2 * dir];
  if (hasPhase) {
    // lift while swinging forward: knee folds only on the forward half
    const lift = Math.max(0, -wave) * S.flex.angle;
    return [k * -a * 0.35, k * lift * 0.6 * b, k * -lift * 0.3 * b * lock];
  }
  return [k * a * 0.35 * dir, k * mag * 0.5 * b, k * -mag * 0.3 * b * lock];
}

/** Local rotation of a part in the flex test, from its motion driver. */
function flexLocal(part, worldOfParent) {
  const m = part.spec?.motion || { type: 'rigid' };
  const a = S.flex.angle * (S.flex.sweep ? Math.sin(S.flex.t * 2.2) : 1);
  const mag = Math.abs(a);
  if (m.type === 'body') return a * 0.08;
  if (m.type === 'head') return a * 0.25;
  if (m.type === 'limb') {
    const [up, mid, end] = flexLimb(m);
    return [up, mid, end][m.segment || 0];
  }
  if (m.type === 'flap') return flapAngle(m, S.flex.t, Math.min(1.5, S.flex.angle / 70));
  if (m.type === 'spring') {
    let st = flexPhys.get(part.role);
    if (!st) flexPhys.set(part.role, (st = { r: 0, v: 0 }));
    const dt = S.flex.dt || 0;
    if (dt > 0) {
      const target = -worldOfParent * (m.gravity ?? 0.7) + (m.sway || 0) * Math.sin(S.flex.t * 1.9 + part.role.length);
      const steps = Math.max(1, Math.ceil(dt * 120));
      for (let i = 0; i < steps; i++) {
        const h = dt / steps;
        st.v += ((m.stiffness ?? 60) * (target - st.r) - (m.damping ?? 6) * st.v) * h;
        st.r += st.v * h;
      }
      st.r = Math.max(-(m.maxAngle ?? 35), Math.min(m.maxAngle ?? 35, st.r));
    }
    return st.r;
  }
  return 0;
}

/** Sheet-space transforms of every part (parent chain, rotations about pivots). */
function flexTransforms(parts) {
  const byId = new Map(parts.map((p) => [p.role, p]));
  const out = new Map();
  const resolve = (p) => {
    if (out.has(p.role)) return out.get(p.role);
    const parentId = p.spec?.parent || (p.role === 'torso' ? '' : p.spec?.kind === 'leg' ? '' : 'torso');
    const parent = parentId && parentId !== p.role ? byId.get(parentId) : null;
    const base = parent ? resolve(parent) : { m: new DOMMatrix(), rot: 0 };
    const local = S.flex.on ? flexLocal(p, base.rot) : 0;
    let m = base.m.translate(p.pivot.x, p.pivot.y).rotate(local);
    const mo = p.spec?.motion;
    if (S.flex.on && mo?.type === 'soft') {
      // a quick visual bounce: drift + squash/stretch around the top attachment
      const k = Math.sin(S.flex.t * 7) * (S.flex.angle / 70);
      m = m.translate(0, k * (mo.amount ?? 0.04) * p.height).scale(1 - k * (mo.squash ?? 0.05) * 0.5, 1 + k * (mo.squash ?? 0.05));
    }
    m = m.translate(-p.pivot.x, -p.pivot.y);
    const res = { m, rot: base.rot + local, local };
    out.set(p.role, res);
    return res;
  };
  for (const p of parts) resolve(p);
  return out;
}

function drawPartSheet(ctx, part, img, bend) {
  if (!img.complete || !img.naturalWidth) return;
  if (!part.joints || !bend) {
    ctx.drawImage(img, part.origin.x, part.origin.y, part.width, part.height);
    return;
  }
  // single-sprite limb: bent at its joints exactly like the game renderer
  const k = img.naturalWidth / part.width;
  const toSprite = (q) => ({ x: (q.x - part.origin.x) * k, y: (q.y - part.origin.y) * k });
  const ov = ((S.settings.fill.jointOverlap || 0) / Math.max(1e-6, S.build.scale)) * k;
  ctx.save();
  ctx.translate(part.origin.x, part.origin.y);
  ctx.scale(1 / k, 1 / k);
  drawJointedSprite(ctx, img, toSprite(part.pivot), part.joints.map(toSprite), bend[0], bend[1], ov);
  ctx.restore();
}

function paintRigStep(ctx, v) {
  const w = S.session.width;
  const h = S.session.height;
  paintBackdrop(ctx, v, w, h, S.backdrop === 'split' || S.backdrop === 'mask' ? 'checker' : S.backdrop);
  const bv = buildView();
  if (!bv) return;
  const parts = [...bv.parts].sort((a, b) => a.order - b.order);
  const tf = flexTransforms(parts);
  S.flex.dt = 0; // springs integrate once per animation tick, not on every redraw
  for (const part of parts) {
    const img = partImage(`${S.view}_${part.role}`);
    ctx.save();
    const t = tf.get(part.role);
    ctx.transform(t.m.a, t.m.b, t.m.c, t.m.d, t.m.e, t.m.f);
    const hot = (rigHover?.kind === 'body' && rigHover.role === part.role) || S.rigSel === part.role;
    if (hot) {
      ctx.shadowColor = S.rigSel === part.role ? '#a855f7' : '#38bdf8';
      ctx.shadowBlur = 14;
    }
    let bend = null;
    if (S.flex.on && part.joints && part.spec?.motion?.type === 'limb') {
      const r = flexLimb(part.spec.motion);
      bend = [r[1], r[2]];
    }
    drawPartSheet(ctx, part, img, bend);
    ctx.restore();
  }
  ctx.strokeStyle = '#38bdf855';
  ctx.lineWidth = v.px(1);
  ctx.beginPath();
  ctx.moveTo(bv.originX - w, bv.groundY);
  ctx.lineTo(bv.originX + w, bv.groundY);
  ctx.stroke();
  if (S.flex.on) return;
  for (const part of parts) {
    const col = partColor(part.role);
    handle(ctx, v, part.pivot, 'pivot', col, rigHover?.kind === 'pivot' && rigHover.role === part.role);
    if (part.joints) part.joints.forEach((j, i) => handle(ctx, v, j, 'joint', col, rigHover?.kind === 'joint' && rigHover.role === part.role && rigHover.index === i));
    if (part.sole) {
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = v.px(2);
      ctx.beginPath();
      ctx.moveTo(part.sole[0].x, part.sole[0].y);
      ctx.lineTo(part.sole[1].x, part.sole[1].y);
      ctx.stroke();
    }
  }
  // grip axes and finger overlays (held items), under the grip handles
  for (const [hand, p] of Object.entries(bv.hands || {})) {
    const end = gripAxisEnd(bv, hand);
    if (!end) continue;
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = v.px(2);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(end.x, end.y, v.px(rigHover?.kind === 'gripaxis' && rigHover.role === hand ? 7 : 5), 0, Math.PI * 2);
    ctx.stroke();
    const side = hand === 'hand_r' ? 'r' : 'l';
    const par = bv.parts.find((q) => q.role === bv.handParents?.[hand]);
    const img = partImage(`${S.view}_fingers_${side}`);
    if (par && img.complete && img.naturalWidth) {
      ctx.save();
      ctx.shadowColor = '#22d3ee';
      ctx.shadowBlur = v.px(8);
      ctx.globalAlpha = 0.9;
      ctx.drawImage(img, par.origin.x, par.origin.y, par.width, par.height);
      ctx.restore();
    }
  }
  for (const [hand, p] of Object.entries(bv.hands || {})) handle(ctx, v, p, 'hand', [255, 255, 255], rigHover?.kind === 'hand' && rigHover.role === hand);
  if (fingerStroke) {
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = v.px(2);
    ctx.setLineDash([v.px(4), v.px(3)]);
    ctx.beginPath();
    fingerStroke.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

/** End of a hand's grip-axis handle (sheet px): a line along the rest hand axis. */
function gripAxisEnd(bv, hand) {
  const p = bv.hands?.[hand];
  const axis = bv.grips?.[hand]?.axis;
  if (!p || axis === undefined) return null;
  const a = (axis * Math.PI) / 180;
  const len = Math.max(18, (S.session?.height || 800) * 0.04);
  return { x: p.x + Math.cos(a) * len, y: p.y - Math.sin(a) * len };
}

let fingerStroke = null;


function handle(ctx, v, p, kind, col, hot) {
  const r = v.px(hot ? 9 : 7);
  ctx.lineWidth = v.px(2);
  ctx.strokeStyle = '#0b1120';
  ctx.fillStyle = hot ? '#fff' : rgb(col);
  ctx.beginPath();
  if (kind === 'pivot') ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  else if (kind === 'joint') {
    ctx.moveTo(p.x, p.y - r);
    ctx.lineTo(p.x + r, p.y);
    ctx.lineTo(p.x, p.y + r);
    ctx.lineTo(p.x - r, p.y);
    ctx.closePath();
  } else {
    ctx.rect(p.x - r * 0.3, p.y - r, r * 0.6, r * 2);
    ctx.rect(p.x - r, p.y - r * 0.3, r * 2, r * 0.6);
  }
  ctx.fill();
  ctx.stroke();
}

let rigHover = null;
let rigDrag = null;
function hitRig(p) {
  const bv = buildView();
  if (!bv) return null;
  const tol = view.px(10);
  for (const hand of Object.keys(bv.hands || {})) {
    const e = gripAxisEnd(bv, hand);
    if (e && Math.hypot(e.x - p.x, e.y - p.y) <= tol) return { kind: 'gripaxis', role: hand, pt: e };
  }
  for (const [hand, q] of Object.entries(bv.hands || {})) if (Math.hypot(q.x - p.x, q.y - p.y) <= tol) return { kind: 'hand', role: hand, pt: q };
  for (const part of bv.parts) {
    if (Math.hypot(part.pivot.x - p.x, part.pivot.y - p.y) <= tol) return { kind: 'pivot', role: part.role, pt: part.pivot };
    if (part.joints) {
      for (let i = 0; i < part.joints.length; i++) {
        if (Math.hypot(part.joints[i].x - p.x, part.joints[i].y - p.y) <= tol) return { kind: 'joint', role: part.role, index: i, pt: part.joints[i] };
      }
    }
  }
  // loose part bodies (draggable to assemble)
  const parts = [...bv.parts].sort((a, b) => b.order - a.order);
  for (const part of parts) {
    if (part.cut) continue;
    if (p.x >= part.origin.x && p.y >= part.origin.y && p.x <= part.origin.x + part.width && p.y <= part.origin.y + part.height) {
      return { kind: 'body', role: part.role };
    }
  }
  return null;
}

const rigTool = {
  cursor: 'default',
  move(p) {
    if (fingerStroke) {
      const last = fingerStroke[fingerStroke.length - 1];
      if (Math.hypot(last.x - p.x, last.y - p.y) >= 1.5) fingerStroke.push({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
      view.requestDraw();
      return;
    }
    if (rigDrag?.kind === 'gripaxis') {
      const bv = buildView();
      const q = bv.hands[rigDrag.role];
      const axis = Math.round((Math.atan2(-(p.y - q.y), p.x - q.x) * 180) / Math.PI);
      bv.grips = { ...(bv.grips || {}), [rigDrag.role]: { axis } };
      rigDrag.moved = true;
      return;
    }
    if (rigDrag) {
      const bv = buildView();
      const dx = p.x - rigDrag.last.x;
      const dy = p.y - rigDrag.last.y;
      rigDrag.last = p;
      rigDrag.moved = true;
      const part = bv.parts.find((q) => q.role === rigDrag.role);
      if (rigDrag.kind === 'pivot') part.pivot = { x: p.x, y: p.y };
      if (rigDrag.kind === 'joint') part.joints[rigDrag.index] = { x: p.x, y: p.y };
      if (rigDrag.kind === 'hand') bv.hands[rigDrag.role] = { x: p.x, y: p.y };
      if (rigDrag.kind === 'body') {
        part.origin = { x: part.origin.x + dx, y: part.origin.y + dy };
        part.pivot = { x: part.pivot.x + dx, y: part.pivot.y + dy };
        if (part.joints) part.joints = part.joints.map((j) => ({ x: j.x + dx, y: j.y + dy }));
        part.offset = { x: (part.offset?.x || 0) + dx, y: (part.offset?.y || 0) + dy };
        const hand = part.role === 'arm_l' ? 'hand_l' : part.role === 'arm_r' ? 'hand_r' : null;
        if (hand && bv.hands[hand]) bv.hands[hand] = { x: bv.hands[hand].x + dx, y: bv.hands[hand].y + dy };
      }
      return;
    }
    rigHover = hitRig(p);
    view.canvas.style.cursor = rigHover ? (rigHover.kind === 'body' ? 'move' : 'grab') : 'default';
  },
  down(p) {
    if (S.flex.on) {
      S.flex.on = false;
      renderControls();
    }
    if (S.rigTool === 'fingers') {
      fingerStroke = [{ x: p.x, y: p.y }];
      return;
    }
    const hit = hitRig(p);
    if (!hit) return;
    if (hit.kind === 'pivot' || hit.kind === 'body') {
      S.rigSel = hit.role;
      renderControls();
    }
    rigDrag = { ...hit, last: p, moved: false, delta: { x: 0, y: 0 } };
  },
  async up() {
    if (fingerStroke) {
      const poly = fingerStroke;
      fingerStroke = null;
      if (poly.length < 3) return view.requestDraw();
      const bv = buildView();
      const arm = bv?.parts.find((q) => q.role === bv.handParents?.[S.fingersHand]);
      const off = arm?.offset || { x: 0, y: 0 };
      const cur = S.settings.rig?.[S.view] || {};
      S.rigTool = 'pivots';
      await patchRigView({ fingers: { ...(cur.fingers || {}), [S.fingersHand]: poly.map((q) => ({ x: q.x - off.x, y: q.y - off.y })) } });
      return;
    }
    const d = rigDrag;
    rigDrag = null;
    if (!d?.moved) return;
    if (d.kind === 'gripaxis') {
      const cur = S.settings.rig?.[S.view] || {};
      await patchRigView({ grips: { ...(cur.grips || {}), [d.role]: { axis: buildView().grips[d.role].axis } } });
      return;
    }
    const bv = buildView();
    const cur = JSON.parse(JSON.stringify(S.settings.rig[S.view] || {}));
    const part = bv.parts.find((q) => q.role === d.role);
    // Pivot/joint overrides are stored in sheet space *before* a loose part's
    // assembly offset (the server re-applies the offset).
    const off = part?.offset || { x: 0, y: 0 };
    const unOff = (q) => ({ x: q.x - off.x, y: q.y - off.y });
    if (d.kind === 'pivot') (cur.pivots ||= {})[d.role] = unOff(part.pivot);
    if (d.kind === 'joint') (cur.joints ||= {})[d.role] = part.joints.map(unOff);
    if (d.kind === 'hand') {
      const arm = bv.parts.find((q) => q.role === (d.role === 'hand_l' ? 'arm_l' : 'arm_r'));
      const ao = arm?.offset || { x: 0, y: 0 };
      (cur.hands ||= {})[d.role] = { x: bv.hands[d.role].x - ao.x, y: bv.hands[d.role].y - ao.y };
    }
    if (d.kind === 'body') (cur.offsets ||= {})[d.role] = part.offset;
    await patchSettings({ rig: { [S.view]: cur } });
  },
};

// ---------------------------------------------------------------------------
// Preview step: real renderer + action gallery
// ---------------------------------------------------------------------------

async function loadPreviewFrames() {
  if (!S.build) return;
  const need = S.presets.filter((p) => !S.preview.frames[p.id]);
  await Promise.all(
    need.map(async (p) => {
      const frames = await api('/api/sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presetId: p.id, fps: 30, puppet: S.build.puppet }),
      });
      S.preview.frames[p.id] = frames;
    })
  );
}

function resizeStage() {
  const r = $('viewport').getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  stage.width = Math.round(r.width * dpr);
  stage.height = Math.round(r.height * dpr);
}

function drawPreview() {
  if (S.step !== 'preview' || !S.build) return;
  const ctx = stage.getContext('2d');
  const frames = S.preview.frames[S.preview.preset];
  const puppet = S.build.puppet;
  const itemDef = S.items.find((i) => i.id === S.preview.item) || null;
  const H = stage.height;
  const W = stage.width;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#090d14';
  ctx.fillRect(0, 0, W, H);
  if (frames && frames.length) {
    const frame = frames[wrapIndex(S.preview.idx, frames.length)];
    const sf = previewScale(puppet, W, H * 0.72);
    S.preview.phys ||= {};
    renderPuppetFrame(ctx, frame, {
      puppet, itemDef, weaponHand: S.preview.hand, showGuides: S.preview.guides, clear: false,
      garments: hooks.garmentsFor?.(puppet, S.build.garments) || [],
      faceSets: hooks.faceSets?.() || [],
      physics: (S.preview.phys.main ||= {}),
      cx: W / 2, groundY: H * 0.88, scaleFactor: sf,
      forceSide: S.preview.side === 'auto' ? null : S.preview.side,
      overlay: S.preview.pivots ? drawPivotOverlay : null,
    });
    ctx.fillStyle = '#9ca3af';
    ctx.font = `${12 * (window.devicePixelRatio || 1)}px ui-monospace, monospace`;
    ctx.fillText(`${S.preview.preset} · t=${frame.t.toFixed(2)}s · ${frame.pose.state}${frame.pose.paperFlip.showingBack ? ' · back' : ''}`, 12, H - 12);
  }
  for (const g of S.gallery || []) {
    const fr = S.preview.frames[g.id];
    if (!fr || !fr.length) continue;
    const gctx = g.canvas.getContext('2d');
    gctx.fillStyle = '#090d14';
    gctx.fillRect(0, 0, g.canvas.width, g.canvas.height);
    const f = fr[wrapIndex(S.preview.idx, fr.length)];
    renderPuppetFrame(gctx, f, {
      puppet, itemDef, weaponHand: S.preview.hand, clear: false,
      garments: hooks.garmentsFor?.(puppet, S.build.garments) || [],
      faceSets: hooks.faceSets?.() || [],
      physics: (g.phys ||= {}),
      cx: g.canvas.width / 2, groundY: g.canvas.height * 0.92,
      scaleFactor: previewScale(puppet, g.canvas.width, g.canvas.height * 0.72),
      forceSide: S.preview.side === 'auto' ? null : S.preview.side,
    });
  }
}

/** Scale that fits the puppet's height and width (long animals) into a stage. */
function previewScale(puppet, W, targetH) {
  const rigH = puppet.rig.height || 600;
  const widthPx = (puppet.size?.footprint || 0) * (puppet.rig.pixelsPerUnit || 250);
  return Math.min(targetH / rigH, widthPx > 0 ? (W * 0.8) / widthPx : Infinity);
}

function wrapIndex(i, n) {
  const k = Math.floor(i) % n;
  return k < 0 ? k + n : k;
}

function drawPivotOverlay(ctx, info) {
  for (const n of info.nodes) {
    const w = info.worldMap.get(n.id);
    if (!w) continue;
    const x = info.cx + w.x * info.scaleFactor;
    const y = info.groundY - w.y * info.scaleFactor;
    ctx.fillStyle = n.id.startsWith('hand') ? '#fff' : rgb(ROLE_COLOR[n.id] || [200, 200, 200]);
    ctx.strokeStyle = '#0b1120';
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function startAnim() {
  stopAnim();
  let last = performance.now();
  const tick = (now) => {
    // rAF timestamps can precede the performance.now() taken when scheduling
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = Math.max(last, now);
    if (S.step === 'rig' && S.flex.on) {
      if (S.flex.sweep) S.flex.t += dt;
      S.flex.dt = dt;
      view.requestDraw();
    }
    if (S.step === 'preview') {
      if (S.preview.playing) S.preview.idx += dt * 30 * S.preview.speed;
      drawPreview();
    }
    animTimer = requestAnimationFrame(tick);
  };
  animTimer = requestAnimationFrame(tick);
}

function stopAnim() {
  if (animTimer) cancelAnimationFrame(animTimer);
  animTimer = null;
}

async function save() {
  // Saving writes into data/, which triggers the studio's hot reload — possibly
  // before this request even returns. Record where to land *first*.
  // the session stays open (sessionStorage), so the page comes back to it after the reload
  const ok = await busy(async () => {
    const res = await api(sess('/save'), { method: 'POST' });
    S.saved = res.puppetId;
    toast(`Saved "${res.puppetId}" to the playground (${res.sprites.length} sprites${res.garments?.length ? `, ${res.garments.length} garments` : ''}).`, 'ok');
    return true;
  });
  if (!ok) return;
  renderControls();
  hooks.onSaved?.(S.saved);
}

// ---------------------------------------------------------------------------
// Library (start screen)
// ---------------------------------------------------------------------------

async function showLibrary() {
  let lib = $('libraryView');
  if (!lib) {
    lib = el('div', { id: 'libraryView', class: 'library', style: 'position:absolute;inset:0;' });
    $('viewport').appendChild(lib);
  }
  lib.hidden = false;
  $('sheetCanvas').hidden = true;
  $('viewportHint').textContent = 'Drop an image anywhere here';
  if (!S.library) {
    const data = await api('/api/import/library');
    S.library = data.items;
  }
  lib.innerHTML = '';
  for (const item of S.library) {
    const card = el('div', { class: 'lib-item' }, [
      el('div', { class: 'thumb', style: `background-image:url('/api/sprite?path=${encodeURIComponent(item.path)}')` }),
      el('b', { text: item.name }),
      el('span', { text: item.path }),
    ]);
    card.addEventListener('click', () => importLibrary(item));
    lib.append(card);
  }
}

function browse() {
  const input = $('fileInput');
  input.onchange = () => {
    const f = input.files?.[0];
    input.value = '';
    if (f) importFile(f);
  };
  input.click();
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

let initialized = false;
// test/debug hook: jump the preview to a frame
window.__setIdx = (i) => { S.preview.idx = i; drawPreview(); };
export function initImporter(h = {}) {
  hooks = h;
  view = new SheetView($('sheetCanvas'), $('viewport'));
  view.wheelMode = localStorage.getItem('puppetMaker.wheelMode') === 'pan' ? 'pan' : 'zoom';
  view.onViewChange = () => {
    const zl = $('zoomLabel');
    if (zl) zl.textContent = Math.round(view.scale * 100) + '%';
  };
  // debug / automation handles
  window.__S = S;
  window.__view = view;
  stage = document.createElement('canvas');
  stage.id = 'previewStage';
  stage.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;';
  stage.hidden = true;
  $('viewport').appendChild(stage);
  new ResizeObserver(() => S.step === 'preview' && resizeStage()).observe($('viewport'));

  const vp = $('viewport');
  vp.addEventListener('dragover', (e) => {
    if ($('importer').hidden) return;
    e.preventDefault();
    vp.classList.add('dragover');
  });
  vp.addEventListener('dragleave', () => vp.classList.remove('dragover'));
  vp.addEventListener('drop', (e) => {
    e.preventDefault();
    vp.classList.remove('dragover');
    const f = e.dataTransfer?.files?.[0];
    if (f) importFile(f);
  });
  window.addEventListener('paste', (e) => {
    if ($('importer').hidden) return;
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    const f = item?.getAsFile();
    if (f) importFile(f);
  });
  window.addEventListener('keydown', (e) => {
    if ($('importer').hidden || !S.session) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    if (e.key === 'Escape' && S.guide) {
      if (S.guide.clicks.length) S.guide.clicks = [];
      else stopGuide();
      renderControls();
      view.requestDraw();
      return;
    }
    if (e.key === 'Escape' && S.seamDraw) {
      stopSeamDraw();
      return;
    }
    if (e.key === 'Escape' && S.cutPlace) {
      if (S.cutPlace.clicks.length) S.cutPlace.clicks = [];
      else if (!S.cutPlace.fromRecipe) S.cutPlace = null;
      renderControls();
      setupViewport();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    }
  });
}

export async function showImporter() {
  if (!initialized) {
    initialized = true;
    // Deep link: ?import=<sessionId>&step=<step>&view=<front|back>
    const q = new URLSearchParams(location.search);
    // Deep link: ?puppet=<id>[&step=<outfit|face|animate|preview>]
    if (q.get('puppet') && hooks.restorePuppet) {
      const pid = q.get('puppet');
      const step = q.get('step');
      history.replaceState(null, '', location.pathname);
      if (await hooks.restorePuppet(pid, step)) return;
    }
    if (q.get('import')) {
      sessionStorage.setItem('puppetMaker.importSession', q.get('import'));
      if (q.get('step')) sessionStorage.setItem('puppetMaker.importStep', q.get('step'));
      if (q.get('view')) sessionStorage.setItem('puppetMaker.importView', q.get('view'));
      history.replaceState(null, '', location.pathname);
    }
    const openPuppet = sessionStorage.getItem('puppetMaker.openPuppet');
    if (openPuppet && !sessionStorage.getItem('puppetMaker.importSession') && hooks.restorePuppet) {
      if (await hooks.restorePuppet(openPuppet)) return;
      sessionStorage.removeItem('puppetMaker.openPuppet');
    }
    const id = sessionStorage.getItem('puppetMaker.importSession');
    if (id) {
      try {
        const summary = await api(`/api/import/sessions/${id}`);
        await openSession(summary);
        S.view = sessionStorage.getItem('puppetMaker.importView') === 'back' ? 'back' : 'front';
        await goStep(sessionStorage.getItem('puppetMaker.importStep') || 'background');
        return;
      } catch {
        sessionStorage.removeItem('puppetMaker.importSession');
      }
    }
    renderAll();
    return;
  }
  view.resize();
  renderAll();
  if (S.step === 'rig' || S.step === 'preview') startAnim();
}
