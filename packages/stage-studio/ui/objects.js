/*
 * Stage Studio — World Objects maker (packages/stage-studio/WORLD_OBJECTS_PLAN.md).
 *
 * A second mode of the workbench: a library of world objects (the visuals for catalogue keys —
 * crates, fences, signposts, the Elder Bough, the Harbor Ship…), shown on the same papercraft
 * stage. Art comes from a procedural generator (pickers + tweaks), an imported image, or Gemini
 * with the attached key. Like the foliage editor, the page keeps `baseline` (last loaded / saved)
 * and `work` (being edited) copies of world-objects.json; every control is bound to a JSON path
 * in `work`, edits re-validate with the same validator the server runs, and Save writes the
 * playground overlay.
 */
import {
  DEFAULT_IMAGE_MODELS, DEFAULT_TEXT_MODELS, buildImageRequest, buildListModelsRequest, buildVisionJsonRequest,
  imageModelsFrom, keyStatus, looksLikeKey, parseImageResponse, parseJsonResponse, textModelsFrom,
} from '/shared/src/gemini.ts';

const E = window.StageEngine;

const DRAFT_KEY = 'stageStudio.objects.draft';
const UI_KEY = 'stageStudio.objects.ui';
const MODE_KEY = 'stageStudio.mode';
const AI_KEY = 'stageStudio.gemini.key';
const AI_MODEL = 'stageStudio.gemini.model';
const AI_TEXT_MODEL = 'stageStudio.gemini.textModel';
const AI_MODELS = 'stageStudio.gemini.models';
const AI_TEXT_MODELS = 'stageStudio.gemini.textModels';
const AI_FORGOTTEN = 'stageStudio.gemini.forgotten';
const EPOCHS = E.worldObjectEpochs();
const EPOCH_LABEL = { stone_age: 'Stone age', fantasy: 'Fantasy', sci_fi: 'Sci-fi' };
const CAT_LABEL = {
  container: 'Containers', fence: 'Fences', light: 'Lights & fires', marker: 'Markers', clutter: 'Clutter', furniture: 'Furniture',
  structure: 'Structures', mechanism: 'Mechanisms', landmark: 'Landmarks',
};
const SCOPE_LABEL = { generic: 'generic', monument: 'monument', town_monument: 'town monument', epoch_landmark: 'epoch landmark', puzzle: 'puzzle' };
const FILTERS = [
  ['all', 'All'], ['generic', 'Generic'], ['monument', '★ Monument'], ['town_monument', 'Town monument'], ['epoch_landmark', 'Epoch landmark'],
  ['puzzle', 'Puzzle'], ['issues', '⚠ Issues'], ['playground', 'Playground'], ['production', 'Production'],
];
/** Catalogue keys that are drawn by something else (foliage, set pieces) or have no visual. */
const FOLIAGE_OVERLAY = ['tree', 'pine', 'bush', 'tall_grass', 'flowers', 'rock'];
const NON_VISUAL_HOTSPOTS = ['no_enemies', 'enemy_spawn', 'event_trigger', 'trigger_zone', 'keep_clear', 'npc_anchor', 'foliage'];
const SET_PIECE_KEYS = { connectorTypes: ['stairs', 'ramp'], prefabs: ['stairs', 'ramp', 'cliff', 'tallCliff', 'castleWall', 'room_wall', 'room_floor', 'area_wall', 'pit', 'blocked_path'] };

const $ = (id) => document.getElementById(id);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}
function btn(text, cls, onClick, title) {
  const b = el('button', cls || 'ghost small', text);
  b.type = 'button';
  if (title) b.title = title;
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
const clone = (x) => JSON.parse(JSON.stringify(x));
function fmt(n, step) {
  if (typeof n !== 'number' || !isFinite(n)) return '';
  const dec = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  return String(Number(n.toFixed(dec)));
}

const O = {
  loaded: false, loading: null, baseline: null, work: null, origins: {}, hasPlayground: false,
  refs: {}, generators: [], genById: {}, materials: {}, catalogue: {}, monuments: [], monById: {},
  issues: [], serverIssues: null, coverage: null, saving: false,
  ui: { selected: '', view: 'library', filter: 'all', search: '', compare: false, night: false, grid: true, scale: true, scene: false, states: {}, lookTab: '', open: {} },
  ai: { verified: null, busy: false, candidates: [], error: '', notes: '', reference: true, count: 2 },
  importPreview: null,
};
try { Object.assign(O.ui, JSON.parse(localStorage.getItem(UI_KEY) || '{}')); } catch (err) { /* ignore */ }
O.ui.states = O.ui.states || {};
O.ui.open = O.ui.open || {};

let studio = null;
let preview = null;

function saveUi() {
  try { localStorage.setItem(UI_KEY, JSON.stringify(O.ui)); } catch (err) { /* ignore */ }
}

// ------------------------------------------------------------------ mode

function isObjectsMode() { return document.body.classList.contains('mode-objects'); }

function setMode(mode) {
  const objects = mode === 'objects';
  document.documentElement.classList.remove('boot-objects');
  document.body.classList.toggle('mode-objects', objects);
  document.body.classList.toggle('mode-foliage', !objects);
  $('modeFoliage').classList.toggle('on', !objects);
  $('modeObjects').classList.toggle('on', objects);
  try { localStorage.setItem(MODE_KEY, objects ? 'objects' : 'foliage'); } catch (err) { /* ignore */ }
  const hint = $('canvasHint');
  if (hint) {
    if (!hint.dataset.foliage) hint.dataset.foliage = hint.textContent;
    hint.textContent = objects ? 'Move the mouse to pan · mouse wheel zooms the showcase · animated objects (falls, fires, bells, smoke, fountains…) play live' : hint.dataset.foliage;
  }
  if (objects) {
    ensureLoaded().then(() => { pushPreview(); renderAll(); });
  } else {
    preview.setShowcase(null);
    studio.renderIssues();
    studio.status('Foliage mode.');
  }
}

// ------------------------------------------------------------------ data helpers

function epoch() { return (studio && studio.state.ui.epoch) || 'fantasy'; }
function biome() { return (studio && studio.state.ui.biome) || ''; }
function defIndex(id) { return O.work ? O.work.objects.findIndex((d) => d && d.id === id) : -1; }
function selIndex() { return defIndex(O.ui.selected); }
function selDef() { const i = selIndex(); return i >= 0 ? O.work.objects[i] : null; }
function basePath(i) { return 'objects[' + i + ']'; }
function statesOf(def) { return E.worldObjectStates(def); }
function stateFor(def) {
  if (!def) return 'default';
  const list = statesOf(def);
  const want = O.ui.states[def.id];
  return list.some((s) => s.id === want) ? want : list[0].id;
}
function isNew(id) { return !O.baseline || !O.baseline.objects.some((d) => d.id === id); }
function catalogueEntry(catalogue, key) {
  return (O.catalogue[catalogue] || []).find((e) => e.key === key) || null;
}

/** Where the art of `def` in the current epoch / state lives (JSON path) and how it is reached. */
function artTarget(def, i) {
  const ep = epoch();
  const st = stateFor(def);
  const states = statesOf(def);
  const k = Array.isArray(def.states) ? def.states.findIndex((s) => s.id === st) : -1;
  if (k >= 0 && def.states[k].source) return { path: basePath(i) + '.states[' + k + '].source', variant: 'state', epoch: ep, state: st, kind: 'state' };
  const v = def.epochs && def.epochs[ep];
  if (v && v.mode === 'swap') return { path: basePath(i) + '.epochs.' + ep + '.source', palettePath: basePath(i) + '.epochs.' + ep + '.palette', variant: ep, epoch: ep, state: st, kind: 'epoch', first: states[0].id };
  return { path: basePath(i) + '.source', palettePath: basePath(i) + '.palette', variant: 'base', epoch: ep, state: st, kind: 'base', first: states[0].id };
}

// ------------------------------------------------------------------ load / save

async function ensureLoaded() {
  if (O.loaded) return;
  if (!O.loading) O.loading = load();
  await O.loading;
}

async function load() {
  const [r1, r2] = await Promise.all([fetch('/api/world-objects?scope=merged'), fetch('/api/monuments')]);
  const data = await r1.json();
  const mon = await r2.json().catch(() => ({ monuments: [] }));
  if (!r1.ok) throw new Error(data.error || 'Could not load world-objects.json');
  applyLoaded(data);
  O.monuments = mon.monuments || [];
  O.monById = {};
  O.monuments.forEach((m) => { O.monById[m.id] = m; });
  let restored = false;
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
    if (draft && draft.base === JSON.stringify(O.baseline) && draft.work) { O.work = draft.work; restored = true; }
    else if (draft) sessionStorage.removeItem(DRAFT_KEY);
  } catch (err) { /* ignore */ }
  if (!O.work.objects.some((d) => d.id === O.ui.selected)) O.ui.selected = O.work.objects[0] ? O.work.objects[0].id : '';
  O.loaded = true;
  validate();
  pushPreview();
  addPlaceOptions();
  status(restored ? 'Restored unsaved world-object edits.' : 'Loaded world-objects.json — ' + O.work.objects.length + ' objects (' + (O.hasPlayground ? 'playground over master' : 'master') + ').');
}

function applyLoaded(data) {
  O.baseline = data.file;
  O.work = clone(data.file);
  O.origins = data.origins || {};
  O.hasPlayground = !!data.hasPlayground;
  O.refs = data.refs || {};
  O.generators = data.generators || E.worldObjectGenerators();
  O.genById = {};
  O.generators.forEach((g) => { O.genById[g.id] = g; });
  O.materials = data.materials || E.worldObjectMaterials();
  O.catalogue = data.catalogue || {};
}

function isDirty() { return !!O.work && JSON.stringify(O.work) !== JSON.stringify(O.baseline); }

function updateDirty() {
  const d = isDirty();
  $('objDirtyChip').hidden = !d;
  $('objSaveBtn').disabled = !d || O.saving;
  $('objRevertBtn').disabled = !d || O.saving;
  const chip = $('objSourceChip');
  chip.textContent = O.hasPlayground ? 'playground' : 'master';
  chip.className = 'chip objects-only ' + (O.hasPlayground ? 'pg' : 'master');
  chip.title = O.hasPlayground ? 'data/playground/stage/world-objects.json over master' : 'master world-objects.json (Save writes a playground overlay)';
  if (isObjectsMode()) document.title = (d ? '● ' : '') + 'EpochDeckbuilder — World Objects';
}

let draftTimer = 0;
function writeDraft() {
  try {
    if (isDirty()) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ base: JSON.stringify(O.baseline), work: O.work }));
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch (err) { /* ignore */ }
}
window.addEventListener('beforeunload', () => { if (O.loaded) writeDraft(); });

async function save() {
  if (!O.work || O.saving || !isDirty()) return;
  O.saving = true;
  updateDirty();
  $('objSaveBtn').textContent = 'Saving…';
  try {
    const res = await fetch('/api/world-objects?target=playground', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(O.work) });
    const out = await res.json().catch(() => ({ ok: false, error: 'Invalid server response' }));
    if (res.ok && out.ok) {
      O.baseline = clone(O.work);
      O.serverIssues = null;
      O.origins = out.origins || O.origins;
      O.hasPlayground = true;
      O.coverage = null;
      try { sessionStorage.removeItem(DRAFT_KEY); } catch (err) { /* ignore */ }
      status('Saved world objects to ' + String(out.savedPath).replace(/^.*?(data[\\/])/, '$1') + (out.warnings && out.warnings.length ? ' (' + out.warnings.length + ' warnings)' : ''));
      renderAll();
    } else {
      O.serverIssues = out.issues && out.issues.length ? out.issues : [{ path: '', message: out.error || 'Save failed', severity: 'error' }];
      status('Save rejected — ' + (out.error || 'validation failed') + '. Fix the highlighted fields.');
      const first = O.serverIssues.find((i) => i.severity === 'error');
      if (first) reveal(first.path);
    }
  } catch (err) {
    status('Save failed: ' + err.message);
  } finally {
    O.saving = false;
    $('objSaveBtn').textContent = 'Save Objects';
    renderIssues();
    updateDirty();
  }
}

function revert() {
  if (!isDirty()) return;
  O.work = clone(O.baseline);
  O.serverIssues = null;
  try { sessionStorage.removeItem(DRAFT_KEY); } catch (err) { /* ignore */ }
  if (!O.work.objects.some((d) => d.id === O.ui.selected)) O.ui.selected = O.work.objects[0] ? O.work.objects[0].id : '';
  validate();
  pushPreview();
  renderAll();
  status('Reverted to the last saved world-objects.json.');
}

async function promote() {
  const def = selDef();
  if (!def) return;
  if (isDirty()) { status('Save first — promoting copies the saved playground object to master.'); return; }
  if (!window.confirm('Promote "' + def.label + '" to master?\n\nIts definition moves into data/master/BaseCampaign/world-objects.json and its playground art is copied to data/master/Sprites/WorldObjects/.')) return;
  const res = await fetch('/api/world-objects/promote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [def.id] }) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || !out.ok) { status('Promote failed: ' + (out.error || res.status)); return; }
  await reloadFromServer();
  status('Promoted ' + def.id + ' to master' + (out.art && out.art.length ? ' (' + out.art.length + ' art file' + (out.art.length === 1 ? '' : 's') + ')' : '') + '.');
}

async function reloadFromServer() {
  const res = await fetch('/api/world-objects?scope=merged');
  const data = await res.json();
  if (!res.ok) return;
  applyLoaded(data);
  if (!O.work.objects.some((d) => d.id === O.ui.selected)) O.ui.selected = O.work.objects[0] ? O.work.objects[0].id : '';
  O.coverage = null;
  validate();
  pushPreview();
  renderAll();
}

// ------------------------------------------------------------------ edit plumbing

function validate() {
  O.issues = E.validateWorldObjects(O.work, O.refs).issues;
}

function showcaseOpts() {
  const def = selDef();
  if (!def) return null;
  return { id: def.id, epoch: epoch(), state: stateFor(def), compare: !!O.ui.compare, night: !!O.ui.night, grid: O.ui.grid !== false, scale: O.ui.scale !== false, foliage: !!O.ui.scene, interior: interiorOn(def) };
}

/** Interior backdrop: on for furniture unless switched off (or on for anything when switched on). */
function interiorOn(def) {
  return O.ui.interior === undefined || O.ui.interior === null ? def.category === 'furniture' : !!O.ui.interior;
}

function pushPreview() {
  if (!O.work) return;
  preview.setWorldObjects(O.work.objects);
  if (isObjectsMode()) preview.setShowcase(showcaseOpts());
}

function afterEdit(opts) {
  O.serverIssues = null;
  validate();
  pushPreview();
  updateDirty();
  clearTimeout(draftTimer);
  draftTimer = setTimeout(writeDraft, 300);
  if (opts && opts.rerender) renderSidebar();
  if (opts && opts.library) renderLibrary();
  else refreshLibraryRow(O.ui.selected);
  renderIssues();
  renderToolbar();
}

function setPath(path, value) { E.setAtPath(O.work, path, value); }
function deletePath(path) {
  const keys = E.parsePath(path);
  const last = keys.pop();
  let parent = O.work;
  for (let i = 0; i < keys.length && parent; i++) parent = parent[keys[i]];
  if (parent && typeof parent === 'object' && last !== undefined) {
    if (Array.isArray(parent) && typeof last === 'number') parent.splice(last, 1);
    else delete parent[last];
  }
}

/**
 * A control bound to a JSON path in `work`.
 * desc: { path, label, type: 'range'|'number'|'text'|'textarea'|'color'|'select'|'check'|'list',
 *         min, max, step, options, optional, hint, integer, placeholder, fallback, rerender, onChange }
 */
function field(desc) {
  const wrap = el('div', 'field field-' + desc.type);
  wrap.dataset.opath = desc.path;
  const head = el('div', 'field-head');
  const label = el('label', null, desc.label);
  if (desc.hint) label.title = desc.hint;
  head.appendChild(label);
  wrap.appendChild(head);
  const row = el('div', 'field-row');
  wrap.appendChild(row);
  let value = E.getAtPath(O.work, desc.path);
  if (value === undefined && desc.fallback !== undefined) {
    value = desc.fallback;
    wrap.classList.add('is-default');
  }
  function commit(v) {
    if (desc.optional && (v === '' || v === null || v === undefined)) {
      deletePath(desc.path);
      if (desc.fallback !== undefined) wrap.classList.add('is-default');
    } else {
      setPath(desc.path, v);
      wrap.classList.remove('is-default');
    }
    if (desc.onChange) desc.onChange(v);
    afterEdit({ rerender: desc.rerender, library: desc.library });
  }
  function parseNum(s) {
    if (s === '' || s === null) return desc.optional ? '' : NaN;
    const n = Number(s);
    return isFinite(n) ? (desc.integer ? Math.round(n) : n) : s;
  }
  if (desc.type === 'range') {
    const r = el('input'); r.type = 'range'; r.min = desc.min; r.max = desc.max; r.step = desc.step;
    const n = el('input', 'num'); n.type = 'number'; n.step = desc.step;
    const sync = (v) => { r.value = typeof v === 'number' ? String(v) : String(desc.min); n.value = typeof v === 'number' ? fmt(v, desc.step) : v === undefined ? '' : String(v); };
    sync(value);
    r.addEventListener('input', () => { const v = parseNum(r.value); n.value = fmt(v, desc.step); commit(v); });
    n.addEventListener('input', () => { const v = parseNum(n.value); if (typeof v === 'number') r.value = String(v); commit(v); });
    row.appendChild(r); row.appendChild(n);
  } else if (desc.type === 'check') {
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = !!value;
    cb.addEventListener('change', () => commit(cb.checked));
    row.appendChild(cb);
    if (desc.checkLabel) row.appendChild(el('span', 'muted', desc.checkLabel));
  } else if (desc.type === 'number' || desc.type === 'text') {
    const t = el('input', desc.type === 'number' ? 'num wide' : 'text');
    t.type = desc.type === 'number' ? 'number' : 'text';
    if (desc.step) t.step = desc.step;
    if (desc.placeholder) t.placeholder = desc.placeholder;
    t.spellcheck = false;
    t.value = value === undefined || value === null ? '' : String(value);
    t.addEventListener(desc.lazy ? 'change' : 'input', () => commit(desc.type === 'number' ? parseNum(t.value) : desc.parse ? desc.parse(t.value) : t.value));
    row.appendChild(t);
  } else if (desc.type === 'textarea') {
    const t = el('textarea', 'text');
    if (desc.placeholder) t.placeholder = desc.placeholder;
    t.value = value === undefined ? '' : String(value);
    t.addEventListener('input', () => commit(t.value));
    row.appendChild(t);
  } else if (desc.type === 'color') {
    const c = el('input'); c.type = 'color';
    const hex = el('input', 'text hex'); hex.type = 'text'; hex.spellcheck = false;
    hex.value = value === undefined ? '' : String(value);
    c.value = E.isHexColor(value) && String(value).length === 7 ? String(value).toLowerCase() : '#8a8f98';
    if (desc.optional) hex.placeholder = desc.placeholder || 'auto';
    if (desc.optional && value === undefined) c.classList.add('auto');
    c.addEventListener('input', () => { c.classList.remove('auto'); hex.value = c.value.toUpperCase(); commit(hex.value); });
    hex.addEventListener('input', () => { if (E.isHexColor(hex.value) && hex.value.length === 7) c.value = hex.value.toLowerCase(); commit(hex.value); });
    row.appendChild(c); row.appendChild(hex);
  } else if (desc.type === 'select') {
    const s = el('select');
    const opts = desc.options.slice();
    if (desc.optional) s.add(new Option(desc.placeholder || '—', ''));
    if (value !== undefined && value !== '' && opts.indexOf(value) < 0) opts.push(value);
    opts.forEach((o) => s.add(typeof o === 'object' ? new Option(o.label, o.value) : new Option(o, o)));
    s.value = value === undefined ? '' : String(value);
    s.addEventListener('change', () => commit(s.value));
    row.appendChild(s);
  } else if (desc.type === 'list') {
    const t = el('input', 'text'); t.type = 'text'; t.spellcheck = false;
    t.placeholder = desc.placeholder || 'comma separated';
    t.value = Array.isArray(value) ? value.join(', ') : '';
    t.addEventListener('change', () => {
      const list = t.value.split(',').map((x) => x.trim()).filter(Boolean);
      commit(list.length ? list : desc.optional ? '' : []);
    });
    row.appendChild(t);
  }
  wrap.appendChild(el('div', 'field-msg'));
  return wrap;
}

function panel(id, title, sub, nodes, defaultOpen) {
  const d = el('details', 'panel');
  d.id = 'objPanel_' + id;
  d.open = O.ui.open[id] === undefined ? defaultOpen !== false : !!O.ui.open[id];
  d.addEventListener('toggle', () => { O.ui.open[id] = d.open; saveUi(); });
  const s = el('summary');
  const h = el('h2', null, title);
  if (sub) h.appendChild(el('span', 'sub', ' ' + sub));
  s.appendChild(h);
  d.appendChild(s);
  nodes.forEach((n) => { if (n) d.appendChild(n); });
  return d;
}

function group(title, nodes, extra) {
  const g = el('div', 'group');
  const t = el('div', 'group-title', title);
  if (extra) t.appendChild(extra);
  g.appendChild(t);
  nodes.forEach((n) => { if (n) g.appendChild(n); });
  return g;
}

// ------------------------------------------------------------------ status / issues

let statusTimer = 0;
let holdUntil = 0;
function status(text) {
  const s = $('statusLine');
  if (!s) return;
  s.textContent = text;
  s.classList.add('note');
  holdUntil = performance.now() + 2600;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => s.classList.remove('note'), 2600);
}

function tickStatus() {
  if (isObjectsMode() && O.loaded && performance.now() > holdUntil) {
    const def = selDef();
    const st = preview.stats();
    let text = 'World Objects · ' + O.work.objects.length + ' objects';
    if (def) {
      const b = preview.objectBuild(def, epoch(), stateFor(def));
      const r = b.res;
      const bb = b.build.bounds || { w: 0, d: 0, h: 0 };
      text = def.label + ' · ' + epoch() + ' (' + (r.mode === 'swap' ? 'own art' : 'base + look') + ') · state ' + r.stateId + ' · ' + b.build.form +
        (b.build.form === 'folded' ? ' ' + b.build.parts.length + ' parts' : '') + ' · ' + bb.w + ' × ' + bb.d + ' × ' + bb.h + ' · ' + (b.build.lights || []).length + ' lights · ' + st.fps + ' fps' +
        (b.build.error ? ' · ✖ ' + b.build.error : '');
    }
    $('statusLine').textContent = text;
  }
  setTimeout(tickStatus, 450);
}

function issuePathLabel(p) {
  const m = /^objects\[(\d+)\](.*)$/.exec(p || '');
  if (!m) return p || '(file)';
  const def = O.work.objects[Number(m[1])];
  return (def && def.id ? def.id : 'objects[' + m[1] + ']') + (m[2] ? ' › ' + m[2].replace(/^\./, '') : '');
}

function currentIssues() { return O.serverIssues || O.issues; }
function issueMatches(issuePath, fieldPath) {
  return issuePath === fieldPath || issuePath.indexOf(fieldPath + '.') === 0 || issuePath.indexOf(fieldPath + '[') === 0;
}

function renderIssues() {
  if (!O.loaded) return;
  const issues = currentIssues();
  document.querySelectorAll('#objSidebar [data-opath]').forEach((f) => {
    const p = f.dataset.opath;
    const mine = issues.filter((i) => {
      if (!issueMatches(i.path, p)) return false;
      const nested = f.querySelectorAll('[data-opath]');
      for (let k = 0; k < nested.length; k++) if (issueMatches(i.path, nested[k].dataset.opath)) return false;
      return true;
    });
    const hasErr = mine.some((i) => i.severity === 'error');
    f.classList.toggle('has-error', hasErr);
    f.classList.toggle('has-warning', !hasErr && mine.some((i) => i.severity === 'warning'));
    let msg = null;
    for (let c = 0; c < f.children.length; c++) if (f.children[c].classList.contains('field-msg')) msg = f.children[c];
    if (msg) msg.textContent = mine.filter((i) => i.severity !== 'info').map((i) => { const rel = i.path.slice(p.length).replace(/^\./, ''); return (rel ? rel + ': ' : '') + i.message; }).join(' · ');
  });
  if (!isObjectsMode()) return;
  const list = $('validationList');
  list.innerHTML = '';
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  const infos = issues.filter((i) => i.severity === 'info');
  $('validationTitle').textContent = O.serverIssues ? 'Save rejected by server' : 'World objects · validation';
  $('validationPanel').classList.toggle('server', !!O.serverIssues);
  $('validationPanel').classList.toggle('ok', errors.length + warnings.length === 0);
  $('validationCounts').textContent = errors.length + warnings.length === 0 ? '✓ world-objects.json is valid' + (infos.length ? ' · ' + infos.length + ' notes' : '') :
    errors.length + ' error' + (errors.length === 1 ? '' : 's') + ' · ' + warnings.length + ' warning' + (warnings.length === 1 ? '' : 's');
  const sel = selIndex();
  const mineFirst = (a, b) => (a.path.indexOf('objects[' + sel + ']') === 0 ? -1 : 0) - (b.path.indexOf('objects[' + sel + ']') === 0 ? -1 : 0);
  errors.slice().sort(mineFirst).concat(warnings.slice().sort(mineFirst), infos.filter((i) => i.path.indexOf('objects[' + sel + ']') === 0)).slice(0, 80).forEach((i) => {
    const li = el('li', i.severity === 'info' ? 'warning' : i.severity);
    li.appendChild(el('span', 'sev', i.severity === 'error' ? '✖' : i.severity === 'warning' ? '⚠' : 'ℹ'));
    li.appendChild(el('code', null, issuePathLabel(i.path)));
    li.appendChild(el('span', 'msg', i.message));
    li.title = 'Show this field';
    li.addEventListener('click', () => reveal(i.path));
    list.appendChild(li);
  });
  const saveBtn = $('objSaveBtn');
  saveBtn.classList.toggle('warn', errors.length > 0);
  if (!O.saving) saveBtn.textContent = errors.length ? 'Save Objects (' + errors.length + ' error' + (errors.length === 1 ? '' : 's') + ')' : 'Save Objects';
}

/** Goes to the control for an issue path: selects the object, switches epoch / state, opens the panel. */
function reveal(path) {
  const m = /^objects\[(\d+)\]/.exec(path || '');
  if (!m) return;
  const def = O.work.objects[Number(m[1])];
  if (!def) return;
  if (O.ui.selected !== def.id) select(def.id);
  const em = /\.epochs\.([a-z_]+)/.exec(path);
  if (em && EPOCHS.indexOf(em[1]) >= 0 && em[1] !== epoch()) setEpoch(em[1]);
  const sm = /\.states\[(\d+)\]/.exec(path);
  if (sm && def.states && def.states[Number(sm[1])]) { O.ui.states[def.id] = def.states[Number(sm[1])].id; }
  renderSidebar();
  let best = null;
  document.querySelectorAll('#objSidebar [data-opath]').forEach((f) => {
    if (issueMatches(path, f.dataset.opath) && (!best || f.dataset.opath.length > best.dataset.opath.length)) best = f;
  });
  if (!best) return;
  let details = best.closest('details');
  while (details) { details.open = true; details = details.parentElement && details.parentElement.closest('details'); }
  best.scrollIntoView({ block: 'center', behavior: 'smooth' });
  best.classList.remove('flash'); void best.offsetWidth; best.classList.add('flash');
}

// ------------------------------------------------------------------ library

function defIssues(i) {
  const pre = 'objects[' + i + ']';
  return currentIssues().filter((x) => x.path === pre || x.path.indexOf(pre + '.') === 0 || x.path.indexOf(pre + '[') === 0);
}

function matchesFilter(def, i) {
  const f = O.ui.filter;
  if (f === 'issues') { if (!defIssues(i).some((x) => x.severity !== 'info')) return false; }
  else if (f === 'playground') { if (O.origins[def.id] !== 'playground' && !isNew(def.id)) return false; }
  else if (f === 'production') { if (def.status !== 'production') return false; }
  else if (f !== 'all' && def.scope !== f) return false;
  const q = (O.ui.search || '').trim().toLowerCase();
  if (!q) return true;
  const hay = [def.id, def.label, def.category, def.scope, def.description || '', (def.monument && def.monument.monumentId) || '']
    .concat((def.links || []).map((l) => l.catalogue + ':' + l.key)).join(' ').toLowerCase();
  return q.split(/\s+/).every((w) => hay.indexOf(w) >= 0);
}

function renderFilters() {
  const box = $('objFilters');
  box.innerHTML = '';
  FILTERS.forEach(([id, label]) => {
    const b = btn(label, 'filter-chip' + (O.ui.filter === id ? ' on' : ''), () => { O.ui.filter = id; saveUi(); renderFilters(); renderLibrary(); });
    b.dataset.filter = id;
    box.appendChild(b);
  });
}

function renderLibrary() {
  if (!O.loaded) return;
  document.querySelectorAll('#objLibTabs .seg-btn').forEach((b) => b.classList.toggle('on', b.dataset.view === O.ui.view));
  if (O.ui.view === 'coverage') { renderCoverage(); return; }
  const list = $('objList');
  list.innerHTML = '';
  const groups = {};
  O.work.objects.forEach((def, i) => {
    if (!def || !matchesFilter(def, i)) return;
    (groups[def.category] = groups[def.category] || []).push({ def, i });
  });
  let shown = 0;
  E.worldObjectCategories().concat(Object.keys(groups).filter((c) => E.worldObjectCategories().indexOf(c) < 0)).forEach((cat) => {
    const items = groups[cat];
    if (!items || !items.length) return;
    list.appendChild(el('div', 'obj-group', CAT_LABEL[cat] || cat));
    items.sort((a, b) => String(a.def.label).localeCompare(String(b.def.label))).forEach(({ def, i }) => {
      list.appendChild(libraryRow(def, i));
      shown++;
    });
  });
  if (!shown) list.appendChild(el('div', 'muted', 'No objects match.'));
  $('objCount').textContent = shown + ' / ' + O.work.objects.length;
  queueThumbs();
}

function libraryRow(def, i) {
  const row = el('button', 'obj-row' + (def.id === O.ui.selected ? ' on' : ''));
  row.type = 'button';
  row.dataset.id = def.id;
  const c = el('canvas');
  c.width = 88; c.height = 88;
  c.dataset.thumb = def.id;
  const cached = thumbCache.get(thumbKey(def));
  if (cached) { paintThumb(c, cached); c.dataset.ok = '1'; }
  row.appendChild(c);
  const mid = el('div');
  mid.style.minWidth = '0';
  mid.appendChild(el('div', 'obj-name', def.label || def.id));
  const links = (def.links || []).map((l) => l.key).slice(0, 2).join(', ');
  mid.appendChild(el('div', 'obj-sub', def.id + (links && links !== def.id ? ' · ' + links : '')));
  row.appendChild(mid);
  const flags = el('div', 'obj-flags');
  if (def.scope !== 'generic') flags.appendChild(el('span', 'scope-tag scope-' + def.scope, def.scope === 'monument' ? '★' : def.scope === 'town_monument' ? 'town' : def.scope === 'epoch_landmark' ? 'epoch' : def.scope === 'puzzle' ? 'puzzle' : def.scope));
  const iss = defIssues(i);
  if (iss.some((x) => x.severity === 'error')) flags.appendChild(el('span', 'dot err'));
  else if (iss.some((x) => x.severity === 'warning')) flags.appendChild(el('span', 'dot warn'));
  if (O.origins[def.id] === 'playground' || isNew(def.id)) { const d = el('span', 'dot pg'); d.title = isNew(def.id) ? 'new (unsaved)' : 'playground'; flags.appendChild(d); }
  if (def.status === 'production') flags.appendChild(el('span', 'status-production', '✓'));
  row.appendChild(flags);
  row.addEventListener('click', () => select(def.id));
  return row;
}

function refreshLibraryRow(id) {
  const row = document.querySelector('#objList .obj-row[data-id="' + CSS.escape(id) + '"]');
  const i = defIndex(id);
  if (!row || i < 0) return;
  const fresh = libraryRow(O.work.objects[i], i);
  row.replaceWith(fresh);
  if (!fresh.querySelector('canvas[data-ok]')) queueThumbs([id]);
}

let thumbQueue = [];
let thumbBusy = false;
/** Rendered thumbnails by definition + epoch + biome (survives library re-renders). */
const thumbCache = new Map();
function thumbKey(def) { return def.id + '|' + E.hashSeed(JSON.stringify(def)) + '|' + epoch() + '|' + biome(); }
function paintThumb(c, img) {
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
}
function queueThumbs(ids) {
  const want = ids || Array.from(document.querySelectorAll('#objList canvas[data-thumb]:not([data-ok])')).map((c) => c.dataset.thumb);
  want.forEach((id) => { if (thumbQueue.indexOf(id) < 0) thumbQueue.push(id); });
  if (!thumbBusy) { thumbBusy = true; setTimeout(drainThumbs, 0); }
}
function drainThumbs() {
  const t0 = performance.now();
  const ready = preview.debugState().look;
  while (thumbQueue.length && ready && performance.now() - t0 < 24) {
    const id = thumbQueue.shift();
    const def = O.work.objects[defIndex(id)];
    const c = document.querySelector('#objList canvas[data-thumb="' + CSS.escape(id) + '"]');
    if (!def || !c) continue;
    const img = preview.objectThumbnail(def, epoch(), statesOf(def)[0].id, 88);
    paintThumb(c, img);
    const b = preview.objectBuild(def, epoch(), statesOf(def)[0].id).build;
    if (b.form === 'sprite' && !preview.spriteReady(b.sprite)) setTimeout(() => queueThumbs([id]), 400);
    else {
      c.dataset.ok = '1';
      const copy = document.createElement('canvas');
      copy.width = 88; copy.height = 88;
      copy.getContext('2d').drawImage(img, 0, 0, 88, 88);
      thumbCache.set(thumbKey(def), copy);
      if (thumbCache.size > 600) thumbCache.delete(thumbCache.keys().next().value);
    }
  }
  // timers (not animation frames) so thumbnails bake between preview frames instead of competing with them
  if (thumbQueue.length) setTimeout(drainThumbs, ready ? 8 : 120);
  else thumbBusy = false;
}

function select(id) {
  O.ui.selected = id;
  O.importPreview = null;
  O.ai.candidates = [];
  saveUi();
  document.querySelectorAll('#objList .obj-row').forEach((r) => r.classList.toggle('on', r.dataset.id === id));
  pushPreview();
  renderSidebar();
  renderToolbar();
  renderIssues();
}

// ------------------------------------------------------------------ coverage

function coverageNote(row) {
  if (row.catalogue === 'overlay' && FOLIAGE_OVERLAY.indexOf(row.key) >= 0) return 'drawn by foliage cutouts';
  if (row.catalogue === 'hotspotTypes' && NON_VISUAL_HOTSPOTS.indexOf(row.key) >= 0) return 'no visual (zone)';
  if (SET_PIECE_KEYS[row.catalogue] && SET_PIECE_KEYS[row.catalogue].indexOf(row.key) >= 0) return 'drawn by set pieces';
  return '';
}

async function loadCoverage() {
  const res = await fetch('/api/world-objects/coverage');
  const data = await res.json();
  O.coverage = data.rows || [];
}

async function renderCoverage() {
  const list = $('objList');
  list.innerHTML = '';
  if (!O.coverage) {
    list.appendChild(el('div', 'muted', 'Loading coverage…'));
    await loadCoverage();
    if (O.ui.view !== 'coverage') return;
    list.innerHTML = '';
  }
  // the unsaved working copy decides which keys have objects
  const byLink = {};
  O.work.objects.forEach((d) => (d.links || []).forEach((l) => { const k = l.catalogue + ':' + l.key; (byLink[k] = byLink[k] || []).push(d); }));
  const q = (O.ui.search || '').trim().toLowerCase();
  let rows = O.coverage.filter((r) => !q || (r.catalogue + ':' + r.key + ' ' + r.label).toLowerCase().indexOf(q) >= 0);
  const todo = rows.filter((r) => !byLink[r.catalogue + ':' + r.key] && !coverageNote(r));
  const done = rows.filter((r) => byLink[r.catalogue + ':' + r.key]);
  const other = rows.filter((r) => !byLink[r.catalogue + ':' + r.key] && coverageNote(r));
  const placed = rows.filter((r) => r.placements > 0 && !coverageNote(r));
  const covered = placed.filter((r) => byLink[r.catalogue + ':' + r.key]).length;
  list.appendChild(el('div', 'muted', covered + ' of ' + placed.length + ' placed catalogue keys have a world object (' + Math.round((100 * covered) / Math.max(1, placed.length)) + '%).'));
  const section = (title, items, missing) => {
    if (!items.length) return;
    list.appendChild(el('div', 'obj-group', title + ' (' + items.length + ')'));
    items.forEach((r) => {
      const k = r.catalogue + ':' + r.key;
      const objs = byLink[k] || [];
      const row = el('div', 'cov-row' + (missing ? ' missing' : ''));
      const key = el('div', 'cov-key');
      key.appendChild(el('b', null, r.label + ' '));
      key.appendChild(el('code', null, k));
      const note = coverageNote(r);
      key.appendChild(el('div', 'cov-note', objs.length ? '→ ' + objs.map((d) => d.id).join(', ') : note || (r.usedBy.length ? 'used by ' + r.usedBy.slice(0, 3).join(', ') + (r.usedBy.length > 3 ? '…' : '') : 'not placed yet')));
      row.appendChild(key);
      const n = el('div', 'cov-n', String(r.placements));
      n.title = 'placements in stages / towns / puzzles';
      row.appendChild(n);
      const art = el('div', 'cov-art');
      if (objs.length) {
        const d = objs.find((o) => (o.links || []).some((l) => l.catalogue === r.catalogue && l.key === r.key && l.default)) || objs[0];
        EPOCHS.forEach((ep) => {
          const res = E.resolveWorldObject(d, ep);
          const ok = res.sourceType === 'procedural' || (res.sourceType === 'sprite' && O.refs.sprites && O.refs.sprites[res.sprite]);
          const dot = el('span', 'dot' + (ok ? ' ok' : ''));
          dot.title = ep + ': ' + (ok ? res.mode + ' · ' + res.sourceType : 'no art');
          art.appendChild(dot);
        });
        row.addEventListener('click', () => { O.ui.view = 'library'; saveUi(); renderLibrary(); select(d.id); });
        row.style.cursor = 'pointer';
      } else if (!note) {
        art.appendChild(btn('Create', 'ghost small', () => createForKey(r.catalogue, r.key)));
      }
      row.appendChild(art);
      list.appendChild(row);
    });
  };
  section('To do — no world object yet', todo, true);
  section('Covered', done, false);
  section('Drawn elsewhere / no visual', other, false);
}

// ------------------------------------------------------------------ creating objects

function uniqueId(base) {
  let id = String(base || 'object').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'object';
  if (!/^[a-z0-9]/.test(id)) id = 'o_' + id;
  let n = 1;
  let out = id;
  while (defIndex(out) >= 0) out = id + '_' + ++n;
  return out;
}

function addObject(def, message) {
  O.work.objects.push(def);
  O.ui.selected = def.id;
  O.ui.view = 'library';
  O.ui.filter = 'all';
  saveUi();
  validate();
  pushPreview();
  renderFilters();
  renderLibrary();
  renderSidebar();
  afterEdit();
  status(message || 'Created ' + def.id + ' (unsaved).');
  const row = document.querySelector('#objList .obj-row[data-id="' + CSS.escape(def.id) + '"]');
  if (row) row.scrollIntoView({ block: 'center' });
}

function createForKey(catalogue, key, monumentId) {
  const entry = catalogueEntry(catalogue, key) || { label: key };
  const def = E.newWorldObjectFor(catalogue, key, entry, uniqueId(key));
  if (monumentId) def.monument = { monumentId, role: 'hero' };
  addObject(def, 'Created ' + def.id + ' for ' + catalogue + ':' + key + ' — pick its look in the Look panel.');
}

function renderNewMenu() {
  const box = $('objNewMenu');
  box.innerHTML = '';
  // from a catalogue key
  const cat = el('select');
  E.worldObjectLinkCatalogues().forEach((c) => cat.add(new Option(c, c)));
  cat.value = 'specialObjects';
  const key = el('select');
  const fillKeys = () => {
    key.innerHTML = '';
    (O.catalogue[cat.value] || []).forEach((e) => key.add(new Option(e.label + ' (' + e.key + ')', e.key)));
  };
  fillKeys();
  cat.addEventListener('change', fillKeys);
  const mon = el('select');
  mon.add(new Option('— no monument —', ''));
  O.monuments.forEach((m) => mon.add(new Option(m.displayName || m.id, m.id)));
  const r1 = el('div', 'row'); r1.appendChild(el('span', 'muted', 'Key')); r1.appendChild(cat);
  const r2 = el('div', 'row'); r2.appendChild(key);
  const r3 = el('div', 'row'); r3.appendChild(el('span', 'muted', 'Monument')); r3.appendChild(mon);
  box.appendChild(el('b', null, 'New object for a catalogue key'));
  box.appendChild(r1); box.appendChild(r2); box.appendChild(r3);
  box.appendChild(btn('Create for key', null, () => { if (key.value) { createForKey(cat.value, key.value, mon.value); box.hidden = true; } }));
  // blank
  const gen = el('select');
  O.generators.forEach((g) => gen.add(new Option(g.label + ' (' + g.form + ')', g.id)));
  const idIn = el('input', 'text'); idIn.placeholder = 'new_object_id'; idIn.spellcheck = false;
  const r4 = el('div', 'row'); r4.appendChild(idIn); r4.appendChild(gen);
  box.appendChild(el('b', null, 'Blank object'));
  box.appendChild(r4);
  box.appendChild(btn('Create blank', null, () => {
    const g = O.genById[gen.value];
    const def = { id: uniqueId(idIn.value || gen.value), label: idIn.value || g.label, category: 'clutter', scope: 'generic', status: 'draft', links: [], size: { w: 1, d: 1, h: 1 }, biomes: ['*'], source: { type: 'procedural', generator: gen.value, params: {} } };
    addObject(def);
    box.hidden = true;
  }));
  const dup = selDef();
  if (dup) {
    box.appendChild(el('b', null, 'Duplicate'));
    box.appendChild(btn('Duplicate “' + dup.label + '”', null, () => { duplicate(); box.hidden = true; }));
  }
}

function duplicate() {
  const def = selDef();
  if (!def) return;
  const copy = clone(def);
  copy.id = uniqueId(def.id + '_copy');
  copy.label = def.label + ' (copy)';
  copy.status = 'draft';
  (copy.links || []).forEach((l) => { l.default = false; });
  addObject(copy, 'Duplicated ' + def.id + ' as ' + copy.id + ' (its links are not defaults).');
}

function removeSelected() {
  const i = selIndex();
  if (i < 0) return;
  const def = O.work.objects[i];
  if (!window.confirm('Delete world object "' + def.label + '" (' + def.id + ')?' + (O.origins[def.id] === 'master' ? '\n\nIt is a master object: saving hides it in the playground.' : ''))) return;
  O.work.objects.splice(i, 1);
  O.ui.selected = O.work.objects[Math.min(i, O.work.objects.length - 1)] ? O.work.objects[Math.min(i, O.work.objects.length - 1)].id : '';
  afterEdit({ rerender: true, library: true });
  pushPreview();
  status('Deleted ' + def.id + ' (unsaved).');
}

// ------------------------------------------------------------------ bake (Unity export input)

/** Renders every procedural epoch × state of `defs` (neutral print, 512 px) and stores the PNGs. */
async function bakeObjects(defs) {
  const jobs = [];
  defs.forEach((def) => EPOCHS.forEach((ep) => statesOf(def).forEach((st) => {
    const r = E.resolveWorldObject(def, ep, st.id);
    if (!r.hidden && r.sourceType === 'procedural') jobs.push({ def, ep, st: st.id });
  })));
  if (!jobs.length) { status('Nothing to bake — image art is exported as it is.'); return 0; }
  // animated objects get a second picture: the live base their effects play over in the game
  const all = [];
  jobs.forEach((j) => {
    all.push(Object.assign({ variant: 'still' }, j));
    const b = preview.objectBuild(j.def, j.ep, j.st).build;
    if (b && b.fx && b.fx.length) all.push(Object.assign({ variant: 'live' }, j));
  });
  let done = 0;
  for (const j of all) {
    const frame = {};
    const c = preview.renderObjectImage(j.def, j.ep, j.st, 512, { neutral: true, live: j.variant === 'live', frame });
    const res = await fetch('/api/world-objects/bake', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: j.def.id, epoch: j.ep, state: j.st, variant: j.variant, frame: frame.pivot ? frame : undefined, pngBase64: c.toDataURL('image/png').split(',')[1] }),
    });
    if (!res.ok) { const out = await res.json().catch(() => ({})); status('Bake failed for ' + j.def.id + ': ' + (out.error || res.status)); return done; }
    done++;
    if (done % 6 === 0 || done === all.length) status('Baked ' + done + ' / ' + all.length + ' PNGs…');
  }
  status('Baked ' + done + ' PNG' + (done === 1 ? '' : 's') + ' for ' + defs.length + ' object' + (defs.length === 1 ? '' : 's') + ' — export with node packages/stage-studio/src/exportWorldObjects.ts <Unity Resources>.');
  return done;
}

// ------------------------------------------------------------------ sidebar

function renderSidebar() {
  const box = $('objSidebar');
  if (!box) return;
  const scroll = box.scrollTop;
  box.innerHTML = '';
  const i = selIndex();
  const def = selDef();
  if (!def) {
    box.appendChild(el('div', 'obj-head', 'No object selected. Pick one in the library or create one.'));
    return;
  }
  box.appendChild(renderHead(def, i));
  box.appendChild(renderDefinition(def, i));
  box.appendChild(renderMonument(def, i));
  box.appendChild(renderLook(def, i));
  box.appendChild(renderStates(def, i));
  box.appendChild(renderMotion(def, i));
  box.appendChild(renderUsage(def, i));
  box.scrollTop = scroll;
  renderIssues();
}

function renderHead(def, i) {
  const head = el('div', 'obj-head');
  head.dataset.opath = basePath(i);
  const h = el('h2', null, def.label || def.id);
  head.appendChild(h);
  const r = el('div', 'row');
  r.appendChild(el('code', 'muted', def.id));
  r.appendChild(el('span', 'scope-tag scope-' + def.scope, SCOPE_LABEL[def.scope] || def.scope));
  const origin = isNew(def.id) ? 'new' : O.origins[def.id] || 'master';
  const oc = el('span', 'chip ' + (origin === 'master' ? 'master' : 'pg'), origin);
  oc.title = origin === 'new' ? 'Not saved yet' : origin === 'playground' ? 'Saved in the playground overlay' : 'From master world-objects.json';
  r.appendChild(oc);
  r.appendChild(el('span', 'spacer'));
  const stBtn = btn(def.status === 'production' ? '✓ Production' : 'Draft', 'ghost small' + (def.status === 'production' ? ' on' : ''), () => {
    const next = def.status === 'production' ? 'draft' : 'production';
    if (next === 'production') {
      const probe = clone(O.work);
      probe.objects[i].status = 'production';
      const errs = E.validateWorldObjects(probe, O.refs).issues.filter((x) => x.severity === 'error' && x.path.indexOf(basePath(i)) === 0);
      if (errs.length) { status('Not production ready: ' + errs[0].message); reveal(errs[0].path); return; }
    }
    setPath(basePath(i) + '.status', next);
    afterEdit({ rerender: true });
  }, 'Draft ↔ production ready (production needs art for every epoch and state)');
  r.appendChild(stBtn);
  head.appendChild(r);
  const r2 = el('div', 'row');
  r2.appendChild(btn('Duplicate', 'ghost small', duplicate));
  r2.appendChild(btn('Delete', 'ghost small danger', removeSelected));
  r2.appendChild(btn('Bake PNGs', 'ghost small', () => bakeObjects([def]), 'Render the procedural art of every epoch × state to PNGs for the Unity export'));
  const pr = btn('Promote to master', 'ghost small', promote, 'Copy this playground object and its art to master');
  pr.disabled = origin !== 'playground' || isDirty();
  r2.appendChild(pr);
  head.appendChild(r2);
  head.appendChild(el('div', 'field-msg'));
  return head;
}

function renderDefinition(def, i) {
  const p = basePath(i);
  const nodes = [];
  nodes.push(field({ path: p + '.label', label: 'Label', type: 'text', library: true }));
  if (isNew(def.id)) {
    nodes.push(field({
      path: p + '.id', label: 'Id (slug, fixed once saved)', type: 'text', lazy: true,
      onChange: (v) => { O.ui.selected = v; }, library: true, rerender: true,
    }));
  }
  nodes.push(field({ path: p + '.description', label: 'Description', type: 'textarea', optional: true, placeholder: 'What it is (used in AI prompts)' }));
  nodes.push(field({ path: p + '.category', label: 'Category', type: 'select', options: E.worldObjectCategories(), library: true }));
  nodes.push(field({ path: p + '.scope', label: 'Scope', type: 'select', options: E.worldObjectScopes(), library: true, rerender: true }));
  // size
  const sizeGroup = group('Size (bricks — 1 brick = 1 unit; Mortimer ≈ 2.4)', [
    field({ path: p + '.size.w', label: 'Width (across)', type: 'number', step: 0.1 }),
    field({ path: p + '.size.d', label: 'Depth', type: 'number', step: 0.1 }),
    field({ path: p + '.size.h', label: 'Height', type: 'number', step: 0.1 }),
  ], (() => {
    const l = (def.links || []).map((x) => catalogueEntry(x.catalogue, x.key)).find((e) => e && (e.footprint || typeof e.height === 'number'));
    if (!l) return null;
    return btn('Use catalogue size', 'ghost small', () => {
      const fp = l.footprint || { w: def.size.w, d: def.size.d };
      setPath(p + '.size', { w: fp.w || 1, d: fp.d || 1, h: typeof l.height === 'number' && l.height > 0 ? l.height : def.size.h });
      afterEdit({ rerender: true });
    }, 'Footprint and height of ' + l.catalogue + ':' + l.key);
  })());
  nodes.push(sizeGroup);
  // biomes
  const bf = el('div', 'field');
  bf.dataset.opath = p + '.biomes';
  bf.appendChild(el('div', 'field-head')).appendChild(el('label', null, 'Biomes'));
  const chips = el('div', 'epoch-checks');
  const biomes = ['*'].concat(O.refs.biomes || []);
  biomes.forEach((b) => {
    const l = el('label', 'tb-check');
    const cb = el('input'); cb.type = 'checkbox';
    cb.checked = Array.isArray(def.biomes) && def.biomes.indexOf(b) >= 0;
    cb.addEventListener('change', () => {
      let list = Array.isArray(def.biomes) ? def.biomes.slice() : [];
      if (cb.checked && list.indexOf(b) < 0) list.push(b);
      if (!cb.checked) list = list.filter((x) => x !== b);
      if (b === '*' && cb.checked) list = ['*'];
      if (b !== '*' && cb.checked) list = list.filter((x) => x !== '*');
      setPath(p + '.biomes', list);
      afterEdit({ rerender: true });
    });
    l.appendChild(cb); l.appendChild(document.createTextNode(' ' + (b === '*' ? 'any' : b)));
    chips.appendChild(l);
  });
  bf.appendChild(chips);
  bf.appendChild(el('div', 'field-msg'));
  nodes.push(bf);
  nodes.push(field({ path: p + '.tags', label: 'Tags', type: 'list', optional: true }));
  nodes.push(renderLinks(def, i));
  return panel('def', 'Definition', '', nodes);
}

function renderLinks(def, i) {
  const p = basePath(i) + '.links';
  const wrap = el('div', 'field');
  wrap.dataset.opath = p;
  wrap.appendChild(el('div', 'field-head')).appendChild(el('label', null, 'Links — the catalogue keys this object draws'));
  const chips = el('div', 'chips');
  (def.links || []).forEach((l, k) => {
    const c = el('span', 'link-chip');
    c.dataset.opath = p + '[' + k + ']';
    const star = btn('★', 'star' + (l.default ? ' on' : ''), () => { setPath(p + '[' + k + '].default', !l.default); afterEdit({ rerender: true }); }, l.default ? 'Default visual for this key' : 'Make this the default visual for the key');
    c.appendChild(star);
    c.appendChild(el('code', null, l.catalogue + ':' + l.key));
    c.appendChild(btn('×', 'x', () => { def.links.splice(k, 1); afterEdit({ rerender: true, library: true }); }, 'Remove link'));
    chips.appendChild(c);
  });
  if (!(def.links || []).length) chips.appendChild(el('span', 'muted', 'Not linked — nothing in the game uses it yet.'));
  wrap.appendChild(chips);
  const add = el('div', 'add-row');
  const cat = el('select');
  E.worldObjectLinkCatalogues().forEach((c) => cat.add(new Option(c, c)));
  const key = el('select');
  const fill = () => { key.innerHTML = ''; (O.catalogue[cat.value] || []).forEach((e) => key.add(new Option(e.key, e.key))); };
  cat.value = def.scope === 'monument' || def.scope === 'town_monument' ? 'specialObjects' : def.scope === 'epoch_landmark' ? 'landmarks' : def.scope === 'puzzle' ? 'prefabs' : 'objects';
  fill();
  cat.addEventListener('change', fill);
  add.appendChild(cat); add.appendChild(key);
  add.appendChild(btn('+ Link', 'ghost small', () => {
    if (!key.value) return;
    def.links = def.links || [];
    if (def.links.some((l) => l.catalogue === cat.value && l.key === key.value)) return;
    const taken = O.work.objects.some((d) => (d.links || []).some((l) => l.catalogue === cat.value && l.key === key.value && l.default));
    def.links.push({ catalogue: cat.value, key: key.value, default: !taken });
    afterEdit({ rerender: true, library: true });
  }));
  wrap.appendChild(add);
  wrap.appendChild(el('div', 'field-msg'));
  return wrap;
}

function renderMonument(def, i) {
  const p = basePath(i) + '.monument';
  const nodes = [];
  const m = def.monument && O.monById[def.monument.monumentId];
  const monSel = el('div', 'field');
  monSel.dataset.opath = p + '.monumentId';
  monSel.appendChild(el('div', 'field-head')).appendChild(el('label', null, 'Monument'));
  const row = el('div', 'field-row');
  const s = el('select');
  s.add(new Option('— not linked to a monument —', ''));
  O.monuments.forEach((mm) => s.add(new Option((mm.displayName || mm.id) + ' · ' + (mm.subtitle || ''), mm.id)));
  s.value = def.monument ? def.monument.monumentId : '';
  s.addEventListener('change', () => {
    if (!s.value) deletePath(p);
    else setPath(p, { monumentId: s.value, role: def.monument ? def.monument.role : 'hero', scenarioIds: [] });
    afterEdit({ rerender: true });
  });
  row.appendChild(s);
  monSel.appendChild(row);
  monSel.appendChild(el('div', 'field-msg'));
  nodes.push(monSel);
  if (def.monument) {
    nodes.push(field({ path: p + '.role', label: 'Role', type: 'select', options: ['hero', 'support'] }));
    if (m) {
      const sc = el('div', 'field');
      sc.dataset.opath = p + '.scenarioIds';
      sc.appendChild(el('div', 'field-head')).appendChild(el('label', null, 'Scenarios it appears in'));
      (m.scenarios || []).forEach((scn) => {
        const l = el('label', 'tb-check');
        const cb = el('input'); cb.type = 'checkbox';
        cb.checked = (def.monument.scenarioIds || []).indexOf(scn.id) >= 0;
        cb.addEventListener('change', () => {
          let list = (def.monument.scenarioIds || []).slice();
          if (cb.checked) list.push(scn.id); else list = list.filter((x) => x !== scn.id);
          setPath(p + '.scenarioIds', list);
          afterEdit();
        });
        l.appendChild(cb);
        l.appendChild(document.createTextNode(' ' + scn.title));
        l.title = scn.description;
        sc.appendChild(l);
        sc.appendChild(el('br'));
      });
      sc.appendChild(el('div', 'field-msg'));
      nodes.push(sc);
      const ep = epoch();
      const skin = m.epochSkins && m.epochSkins[ep];
      if (skin) {
        const lore = el('div', 'lore');
        const sw1 = el('span', 'swatch'); sw1.style.background = skin.paletteHex;
        const sw2 = el('span', 'swatch'); sw2.style.background = skin.accentHex;
        lore.appendChild(sw1); lore.appendChild(document.createTextNode(' ')); lore.appendChild(sw2);
        lore.appendChild(el('b', null, ' ' + EPOCH_LABEL[ep] + ': ' + String(skin.propTheme || '').replace(/_/g, ' ')));
        lore.appendChild(el('div', null, skin.loreText || ''));
        nodes.push(lore);
      }
      const r = el('div', 'add-row');
      r.appendChild(btn('Use monument colours', 'ghost small', () => {
        EPOCHS.forEach((e2) => {
          const sk = m.epochSkins && m.epochSkins[e2];
          if (!sk) return;
          const v = def.epochs && def.epochs[e2];
          if (v && v.mode === 'swap') setPath(basePath(i) + '.epochs.' + e2 + '.palette', Object.assign({}, v.palette || {}, { accent: sk.accentHex }));
          else if (e2 === 'fantasy') setPath(basePath(i) + '.palette', Object.assign({}, def.palette || {}, { accent: sk.accentHex }));
        });
        afterEdit({ rerender: true });
        status('Applied the monument accent colours to ' + def.id + '.');
      }, 'Set each epoch’s accent from the monument’s epoch skin'));
      r.appendChild(btn('Describe with AI', 'ghost small', () => describeWithAi(def, i, m), 'Ask the text model for label, size, states and epoch labels from the monument (uses your key)'));
      nodes.push(r);
    }
  }
  return panel('monument', 'Monument link', def.monument ? '· ' + def.monument.monumentId : '', nodes, !!def.monument || def.scope === 'monument');
}

// ------------------------------------------------------------------ look (art per epoch)

function setEpoch(ep) {
  const sel = $('epochSelect');
  if (!sel || sel.value === ep) return;
  sel.value = ep;
  sel.dispatchEvent(new Event('change'));
}

function suggestedSource(def, ep) {
  const base = def.source && def.source.type === 'procedural' ? clone(def.source) : { type: 'procedural', generator: 'crate', params: {} };
  const g = O.genById[base.generator];
  if (g && g.epochStyles && g.epochStyles[ep]) {
    base.params = Object.assign({}, base.params || {});
    const key = g.params.some((x) => x.key === 'style') ? 'style' : g.params.some((x) => x.key === 'shape') ? 'shape' : null;
    if (key) base.params[key] = g.epochStyles[ep];
  }
  return base;
}

function renderLook(def, i) {
  const ep = epoch();
  const t = artTarget(def, i);
  const src = E.getAtPath(O.work, t.path) || {};
  const nodes = [];
  const tabs = el('div', 'epoch-tabs');
  EPOCHS.forEach((e2) => {
    const v = def.epochs && def.epochs[e2];
    const b = btn(EPOCH_LABEL[e2] || e2, 'epoch-tab' + (e2 === ep ? ' on' : ''), () => setEpoch(e2));
    b.appendChild(el('span', 'mode', v && v.mode === 'swap' ? 'own art' : 'base + look'));
    b.dataset.epoch = e2;
    tabs.appendChild(b);
  });
  nodes.push(tabs);
  // look vs own art for this epoch
  const v = def.epochs && def.epochs[ep];
  const swapNow = !!(v && v.mode === 'swap');
  const modeRow = el('div', 'seg look-tabs');
  const mk = (label, on, fn, title) => { const b = btn(label, 'seg-btn' + (on ? ' on' : ''), fn, title); modeRow.appendChild(b); return b; };
  mk('Base art + epoch look', !swapNow, () => {
    if (!swapNow) return;
    const label = v.label;
    setPath(basePath(i) + '.epochs.' + ep, label ? { mode: 'look', label } : { mode: 'look' });
    afterEdit({ rerender: true });
  }, 'Use the base art; the epoch look tints it and adds moss / snow / circuits');
  mk('Own art for ' + (EPOCH_LABEL[ep] || ep), swapNow, () => {
    if (swapNow) return;
    const next = { mode: 'swap', source: suggestedSource(def, ep) };
    if (v && v.label) next.label = v.label;
    setPath(basePath(i) + '.epochs.' + ep, next);
    afterEdit({ rerender: true });
  }, 'This epoch gets its own art (the generator’s epoch style is suggested)');
  nodes.push(modeRow);
  nodes.push(field({ path: basePath(i) + '.epochs.' + ep + '.label', label: 'Name in ' + (EPOCH_LABEL[ep] || ep), type: 'text', optional: true, placeholder: def.label,
    onChange: () => { const e2 = E.getAtPath(O.work, basePath(i) + '.epochs.' + ep); if (e2 && !e2.mode) e2.mode = 'look'; } }));
  if (t.kind === 'state') nodes.push(el('div', 'notice', 'State “' + t.state + '” has its own art — you are editing that.'));
  else nodes.push(el('div', 'muted', swapNow ? 'Editing the ' + (EPOCH_LABEL[ep] || ep) + ' art.' : 'Editing the base art (used by every epoch set to “base + look”).'));
  // source tabs
  const tab = O.ui.lookTab || (src.type === 'sprite' ? (src.provenance && src.provenance.origin === 'ai' ? 'ai' : 'import') : 'procedural');
  const st = el('div', 'seg look-tabs');
  [['procedural', 'Procedural'], ['import', 'Import'], ['ai', 'AI (Gemini)']].forEach(([id, label]) => {
    const b = btn(label, 'seg-btn' + (tab === id ? ' on' : ''), () => { O.ui.lookTab = id; saveUi(); renderSidebar(); });
    b.dataset.tab = id;
    st.appendChild(b);
  });
  nodes.push(st);
  if (src.type === 'sprite') nodes.push(artBox(src, t));
  if (tab === 'procedural') nodes.push(...renderProcedural(def, i, t, src));
  else if (tab === 'import') nodes.push(...renderImport(def, i, t));
  else nodes.push(...renderAi(def, i, t));
  return panel('look', 'Look', '· ' + (EPOCH_LABEL[ep] || ep) + ' / ' + t.state, nodes);
}

function artBox(src, t) {
  const box = el('div', 'art-box');
  const sprite = src.states && src.states[t.state] ? src.states[t.state] : src.sprite;
  const def = selDef();
  const i = selIndex();
  const holder = el('div', 'anchor-holder');
  const img = el('img');
  img.src = '/api/sprite?path=' + encodeURIComponent(sprite + '.png');
  img.alt = sprite;
  img.title = 'Click the point where the object touches the floor (its anchor)';
  img.id = 'objArtImage';
  holder.appendChild(img);
  const mark = el('span', 'anchor-mark');
  holder.appendChild(mark);
  const place = () => {
    // the image is shown with object-fit: contain — map the anchor into the drawn picture
    const a = def && Array.isArray(def.anchor) ? def.anchor : [0.5, 1];
    const bw = img.clientWidth || 96;
    const bh = img.clientHeight || 96;
    const nw = img.naturalWidth || 1;
    const nh = img.naturalHeight || 1;
    const k = Math.min(bw / nw, bh / nh);
    const ox = (bw - nw * k) / 2;
    const oy = (bh - nh * k) / 2;
    mark.style.left = ox + a[0] * nw * k + 'px';
    mark.style.top = oy + a[1] * nh * k + 'px';
  };
  img.addEventListener('load', place);
  img.addEventListener('click', (e) => {
    if (!def) return;
    const r = img.getBoundingClientRect();
    const nw = img.naturalWidth || 1;
    const nh = img.naturalHeight || 1;
    const k = Math.min(r.width / nw, r.height / nh);
    const ox = (r.width - nw * k) / 2;
    const oy = (r.height - nh * k) / 2;
    const ax = Math.max(0, Math.min(1, (e.clientX - r.left - ox) / (nw * k)));
    const ay = Math.max(0, Math.min(1, (e.clientY - r.top - oy) / (nh * k)));
    setPath(basePath(i) + '.anchor', [Math.round(ax * 1000) / 1000, Math.round(ay * 1000) / 1000]);
    afterEdit({ rerender: true });
    status('Anchor set to ' + ax.toFixed(2) + ', ' + ay.toFixed(2) + ' — the object now stands on that point.');
  });
  box.appendChild(holder);
  const meta = el('div', 'meta');
  meta.appendChild(el('b', null, 'Image art'));
  meta.appendChild(el('code', null, sprite));
  const pv = src.provenance || {};
  meta.appendChild(el('span', null, 'from ' + (pv.origin || 'import') + (pv.model ? ' · ' + pv.model : '') + (pv.file ? ' · ' + pv.file : '') + (pv.createdAt ? ' · ' + pv.createdAt.slice(0, 10) : '')));
  if (O.refs.sprites && !O.refs.sprites[sprite]) meta.appendChild(el('span', 'key-state invalid', 'file not found'));
  const anchor = def && Array.isArray(def.anchor) ? def.anchor : null;
  const ar = el('span', null, 'anchor ' + (anchor ? anchor[0] + ', ' + anchor[1] : 'bottom centre') + ' ');
  if (anchor) ar.appendChild(btn('Reset', 'ghost small', () => { deletePath(basePath(i) + '.anchor'); afterEdit({ rerender: true }); }, 'Stand on the bottom centre of the image'));
  meta.appendChild(ar);
  box.appendChild(meta);
  return box;
}

function renderProcedural(def, i, t, src) {
  const nodes = [];
  if (src.type !== 'procedural') {
    nodes.push(el('div', 'muted', 'This art is an image. Switch back to a generator:'));
    nodes.push(btn('Use a generator instead', 'ghost small', () => {
      setPath(t.path, t.kind === 'epoch' ? suggestedSource(def, t.epoch) : { type: 'procedural', generator: 'crate', params: {} });
      afterEdit({ rerender: true });
    }));
    return nodes;
  }
  const g = O.genById[src.generator];
  nodes.push(field({
    path: t.path + '.generator', label: 'Generator', type: 'select', options: O.generators.map((x) => ({ value: x.id, label: x.label + ' · ' + x.form })), rerender: true,
    onChange: () => { setPath(t.path + '.params', {}); },
  }));
  if (g) {
    nodes.push(el('div', 'muted', g.description));
    const pickers = [];
    const tweaks = [];
    g.params.forEach((spec) => {
      const desc = { path: t.path + '.params.' + spec.key, label: spec.label, hint: spec.hint, optional: true, fallback: spec.default };
      if (spec.type === 'select') Object.assign(desc, { type: 'select', options: spec.options, optional: false });
      else if (spec.type === 'check') Object.assign(desc, { type: 'check', optional: false, checkLabel: spec.hint || '' });
      else Object.assign(desc, { type: 'range', min: spec.min, max: spec.max, step: spec.step, integer: spec.step >= 1 });
      if (E.getAtPath(O.work, desc.path) === undefined && spec.type !== 'range') desc.fallback = spec.default;
      (spec.group === 'picker' ? pickers : tweaks).push(field(desc));
    });
    const resetBtn = btn('Defaults', 'ghost small', () => { setPath(t.path + '.params', {}); afterEdit({ rerender: true }); }, 'Clear every parameter (generator defaults)');
    nodes.push(group('Setting pickers', pickers, resetBtn));
    nodes.push(group('Tweaks', tweaks));
    const st = statesOf(def).find((x) => x.id === t.state);
    if (st && st.params && Object.keys(st.params).length && t.kind !== 'state') {
      nodes.push(el('div', 'notice', 'State “' + (st.label || st.id) + '” overrides ' + Object.entries(st.params).map(([k, v]) => k + ' = ' + JSON.stringify(v)).join(', ') + ' (edit in States).'));
    }
    const seed = field({ path: t.path + '.seed', label: 'Seed', type: 'text', optional: true, placeholder: def.id });
    const roll = btn('🎲', 'ghost icon', () => { setPath(t.path + '.seed', def.id + '_' + Math.random().toString(36).slice(2, 6)); afterEdit({ rerender: true }); }, 'New seed');
    seed.querySelector('.field-row').appendChild(roll);
    nodes.push(seed);
  }
  if (t.palettePath) {
    const pal = E.getAtPath(O.work, t.palettePath) || {};
    const mat = (src.params && src.params.material) || (g && (g.params.find((x) => x.key === 'material') || {}).default) || 'wood';
    const auto = E.worldObjectPalette(mat, {}, '');
    const reset = btn('Clear', 'ghost small', () => { deletePath(t.palettePath); afterEdit({ rerender: true }); });
    nodes.push(group('Palette (' + (t.kind === 'epoch' ? EPOCH_LABEL[t.epoch] : 'base') + ')', ['main', 'dark', 'light', 'accent', 'trim', 'glow'].map((role) =>
      field({ path: t.palettePath + '.' + role, label: role, type: 'color', optional: true, placeholder: role === 'glow' ? 'auto' : auto[role] }))
    , Object.keys(pal).length ? reset : null));
  }
  return nodes;
}

// ------------------------------------------------------------------ import

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error || new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
}

/** Converts any browser-decodable image (webp, gif…) to PNG base64 via a canvas. */
async function normaliseImage(dataUrl) {
  if (/^data:image\/(png|jpe?g);/i.test(dataUrl)) return dataUrl;
  const img = await new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => reject(new Error('Unsupported image')); im.src = dataUrl; });
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  return c.toDataURL('image/png');
}

async function processArt(def, imageBase64, background, tolerance, dryRun, variant, state) {
  const res = await fetch('/api/world-objects/art', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: def.id, variant, state, imageBase64, background, tolerance: typeof tolerance === 'number' ? tolerance : undefined, dryRun: !!dryRun }),
  });
  const out = await res.json().catch(() => ({ ok: false, error: 'Invalid server response' }));
  if (!res.ok || !out.ok) throw new Error(out.error || 'Art processing failed');
  return out;
}

/** Stores saved art (`sprite`) as the current epoch / state art of the selected object. */
function applySprite(def, i, t, sprite, provenance) {
  const cur = E.getAtPath(O.work, t.path);
  const states = statesOf(def);
  let next;
  if (!cur || cur.type !== 'sprite') {
    next = { type: 'sprite', sprite, provenance };
    if (states.length > 1 && t.state !== states[0].id) next.states = { [t.state]: sprite };
  } else {
    next = clone(cur);
    if (states.length > 1 && t.state !== states[0].id) { next.states = next.states || {}; next.states[t.state] = sprite; }
    else next.sprite = sprite;
    next.provenance = provenance;
  }
  setPath(t.path, next);
  O.refs.sprites = O.refs.sprites || {};
  O.refs.sprites[sprite] = true;
  afterEdit({ rerender: true });
}

function renderImport(def, i, t) {
  const nodes = [];
  const drop = el('label', 'drop-zone');
  drop.appendChild(el('div', null, 'Drop a PNG / JPG here, or click to choose'));
  drop.appendChild(el('div', 'muted', 'Background removal cleans flat colours and painted checkerboards; the result is trimmed to the art.'));
  const input = el('input'); input.type = 'file'; input.accept = 'image/*'; input.hidden = true; input.id = 'objImportFile';
  drop.appendChild(input);
  const bg = el('select');
  [['auto', 'Remove background: auto'], ['solid', 'Flat colour'], ['checker', 'Painted checkerboard'], ['alpha', 'Already transparent'], ['off', 'Keep everything']].forEach(([v, l]) => bg.add(new Option(l, v)));
  bg.value = (O.importPreview && O.importPreview.background) || 'auto';
  const tol = el('input', 'num'); tol.type = 'number'; tol.placeholder = 'auto'; tol.title = 'Colour tolerance (blank = auto)';
  if (O.importPreview && typeof O.importPreview.tolerance === 'number') tol.value = String(O.importPreview.tolerance);
  const run = async (file) => {
    try {
      drop.classList.add('busy');
      const raw = file ? await normaliseImage(await fileToBase64(file)) : O.importPreview && O.importPreview.source;
      if (!raw) return;
      const tv = tol.value === '' ? undefined : Number(tol.value);
      const out = await processArt(def, raw, bg.value, tv, true, t.variant, t.state);
      O.importPreview = { source: raw, file: file ? file.name : O.importPreview && O.importPreview.file, background: bg.value, tolerance: tv, png: out.pngBase64, width: out.width, height: out.height, share: out.foregroundShare, warnings: out.warnings || [] };
      renderSidebar();
    } catch (err) {
      status('Import failed: ' + err.message);
    } finally {
      drop.classList.remove('busy');
    }
  };
  input.addEventListener('change', () => { if (input.files && input.files[0]) run(input.files[0]); });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) run(f); });
  nodes.push(drop);
  const r = el('div', 'add-row');
  r.appendChild(bg); r.appendChild(tol);
  r.appendChild(btn('Re-run', 'ghost small', () => run(null), 'Process the last image again with these settings'));
  nodes.push(r);
  if (O.importPreview && O.importPreview.png) {
    const ip = O.importPreview;
    const box = el('div', 'art-box');
    const img = el('img'); img.src = 'data:image/png;base64,' + ip.png; img.id = 'objImportPreview';
    box.appendChild(img);
    const meta = el('div', 'meta');
    meta.appendChild(el('b', null, ip.file || 'image'));
    meta.appendChild(el('span', null, ip.width + ' × ' + ip.height + ' px · art ' + Math.round(ip.share * 100) + '% of the picture'));
    (ip.warnings || []).forEach((w) => meta.appendChild(el('span', 'key-state saved', w)));
    const use = btn('Use for ' + (t.kind === 'epoch' ? EPOCH_LABEL[t.epoch] : t.kind === 'state' ? 'state ' + t.state : 'base art') + (statesOf(def).length > 1 ? ' · ' + t.state : ''), null, async () => {
      try {
        const out = await processArt(def, 'data:image/png;base64,' + ip.png, 'off', undefined, false, t.variant, t.state);
        applySprite(def, i, t, out.sprite, { origin: 'import', file: ip.file || undefined, createdAt: new Date().toISOString() });
        O.importPreview = null;
        O.ui.lookTab = 'import';
        renderSidebar();
        status('Imported art saved as ' + out.sprite + ' — remember to Save the object.');
      } catch (err) { status('Import failed: ' + err.message); }
    });
    use.id = 'objImportUse';
    meta.appendChild(use);
    box.appendChild(meta);
    nodes.push(box);
  }
  return nodes;
}

// ------------------------------------------------------------------ AI (Gemini, the attached key)

const AI = {
  key() { return localStorage.getItem(AI_KEY) || ''; },
  model() { return localStorage.getItem(AI_MODEL) || DEFAULT_IMAGE_MODELS[0]; },
  textModel() { return localStorage.getItem(AI_TEXT_MODEL) || DEFAULT_TEXT_MODELS[0]; },
  models() { try { const l = JSON.parse(localStorage.getItem(AI_MODELS) || '[]'); return l.length ? l : DEFAULT_IMAGE_MODELS; } catch (err) { return DEFAULT_IMAGE_MODELS; } },
  textModels() { try { const l = JSON.parse(localStorage.getItem(AI_TEXT_MODELS) || '[]'); return l.length ? l : DEFAULT_TEXT_MODELS; } catch (err) { return DEFAULT_TEXT_MODELS; } },
};

/** The attached key: EpochToolsHub's gemini-ai-key, served by the studio (never stored in data/). */
async function probeHubKey(force) {
  if (!force && (AI.key() || sessionStorage.getItem(AI_FORGOTTEN))) return false;
  try {
    const res = await fetch('/api/hub-gemini-key', { cache: 'no-store' });
    if (!res.ok) return false;
    const data = await res.json();
    if (data.available && data.key) {
      localStorage.setItem(AI_KEY, String(data.key).trim());
      sessionStorage.removeItem(AI_FORGOTTEN);
      O.ai.verified = null;
      O.ai.hub = true;
      return true;
    }
  } catch (err) { /* standalone */ }
  return false;
}

async function verifyKey() {
  const key = AI.key();
  if (!key) return;
  try {
    const req = buildListModelsRequest(key);
    const res = await fetch(req.url, req.init);
    const json = await res.json().catch(() => ({}));
    O.ai.verified = res.ok;
    if (res.ok) {
      const img = imageModelsFrom(json);
      const txt = textModelsFrom(json);
      if (img.length) localStorage.setItem(AI_MODELS, JSON.stringify(img));
      if (txt.length) localStorage.setItem(AI_TEXT_MODELS, JSON.stringify(txt));
      if (img.length && img.indexOf(AI.model()) < 0) localStorage.setItem(AI_MODEL, img[0]);
      status('Gemini key verified — ' + img.length + ' image models.');
    } else status('Gemini key rejected: ' + ((json.error && json.error.message) || res.status));
  } catch (err) {
    O.ai.verified = false;
    status('Could not reach Google: ' + err.message);
  }
  renderSidebar();
}

function keyPanel() {
  const wrap = el('div', 'group');
  wrap.appendChild(el('div', 'group-title', 'Gemini key'));
  const ks = keyStatus(AI.key(), O.ai.verified);
  const r = el('div', 'key-row');
  const input = el('input', 'text'); input.type = 'password'; input.placeholder = ks.hasKey ? ks.masked + (O.ai.hub ? ' (attached from EpochToolsHub)' : '') : 'Paste your Gemini API key (AIza…)';
  input.autocomplete = 'off';
  input.id = 'objAiKey';
  r.appendChild(input);
  r.appendChild(btn('Save', 'ghost small', () => {
    const v = input.value.trim();
    if (!v) return;
    if (!looksLikeKey(v) && !window.confirm('That does not look like a Google AI key (AIza…). Save it anyway?')) return;
    localStorage.setItem(AI_KEY, v);
    sessionStorage.removeItem(AI_FORGOTTEN);
    O.ai.verified = null;
    O.ai.hub = false;
    renderSidebar();
  }));
  r.appendChild(btn('Verify', 'ghost small', verifyKey, 'List the models this key can use (free)'));
  if (ks.hasKey) r.appendChild(btn('Forget', 'ghost small', () => { localStorage.removeItem(AI_KEY); sessionStorage.setItem(AI_FORGOTTEN, '1'); O.ai.verified = null; renderSidebar(); }));
  wrap.appendChild(r);
  wrap.appendChild(el('div', 'key-state ' + ks.state, ks.state === 'none' ? 'No key — AI tools are off. The key stays in this browser and goes only to Google.' :
    ks.state === 'verified' ? 'Verified.' : ks.state === 'invalid' ? 'Google rejected this key.' : 'Saved (not verified yet).'));
  return wrap;
}

function monumentFor(def) { return def.monument ? O.monById[def.monument.monumentId] || null : null; }

function promptFor(def, ep, state, reference) {
  return E.worldObjectPrompt(def, { epoch: ep, state, biome: biome(), notes: O.ai.notes, monument: monumentFor(def), reference });
}

function dataUrlOf(canvas) { return canvas.toDataURL('image/png'); }

async function generateImages(def, ep, state, n) {
  const key = AI.key();
  if (!key) throw new Error('No Gemini key — add one above.');
  const reference = !!O.ai.reference;
  const prompt = promptFor(def, ep, state, reference);
  const images = [];
  if (reference) {
    const c = preview.renderObjectImage(def, ep, state, 768);
    // white background, like the prompt asks for
    const w = document.createElement('canvas');
    w.width = c.width; w.height = c.height;
    const g = w.getContext('2d');
    g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, w.width, w.height); g.drawImage(c, 0, 0);
    images.push({ mimeType: 'image/png', data: dataUrlOf(w).split(',')[1] });
  }
  const out = [];
  for (let k = 0; k < n; k++) {
    const req = buildImageRequest(key, AI.model(), prompt, images, 'low');
    const res = await fetch(req.url, req.init);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((json.error && json.error.message) || 'Gemini error ' + res.status);
    const parsed = parseImageResponse(json);
    if (!parsed.images.length) throw new Error(parsed.blocked ? 'No image (' + parsed.blocked + ')' : 'The model returned no image' + (parsed.text ? ': ' + parsed.text.slice(0, 120) : ''));
    parsed.images.forEach((img) => out.push({ mime: img.mimeType, b64: img.data, epoch: ep, state, prompt }));
  }
  return out;
}

function renderAi(def, i, t) {
  const nodes = [keyPanel()];
  const ep = t.epoch;
  const opts = el('div', 'group');
  opts.appendChild(el('div', 'group-title', 'Generate'));
  const mr = el('div', 'add-row');
  const ms = el('select');
  AI.models().forEach((m) => ms.add(new Option(m, m)));
  ms.value = AI.model();
  ms.addEventListener('change', () => localStorage.setItem(AI_MODEL, ms.value));
  mr.appendChild(ms);
  const cnt = el('select');
  [1, 2, 3, 4].forEach((n) => cnt.add(new Option(n + ' candidate' + (n === 1 ? '' : 's'), String(n))));
  cnt.value = String(O.ai.count || 2);
  cnt.addEventListener('change', () => { O.ai.count = Number(cnt.value); });
  mr.appendChild(cnt);
  opts.appendChild(mr);
  const refL = el('label', 'tb-check');
  const ref = el('input'); ref.type = 'checkbox'; ref.checked = O.ai.reference !== false;
  ref.addEventListener('change', () => { O.ai.reference = ref.checked; renderSidebar(); });
  refL.appendChild(ref);
  refL.appendChild(document.createTextNode(' Send the current look as a mock-up (keeps the silhouette and proportions)'));
  opts.appendChild(refL);
  const notes = el('textarea', 'text'); notes.placeholder = 'Notes for the artist (optional): “rounder”, “more moss”, “brass lock”…';
  notes.value = O.ai.notes || '';
  notes.addEventListener('input', () => { O.ai.notes = notes.value; const pb = document.getElementById('objAiPrompt'); if (pb) pb.value = promptFor(def, ep, t.state, O.ai.reference !== false); });
  opts.appendChild(notes);
  const det = el('details', 'advanced');
  det.appendChild(el('summary', null, 'Prompt (prompt v' + E.WORLD_OBJECT_PROMPT_VERSION + ')'));
  const pb = el('textarea', 'prompt-box'); pb.readOnly = true; pb.id = 'objAiPrompt';
  pb.value = promptFor(def, ep, t.state, O.ai.reference !== false);
  det.appendChild(pb);
  opts.appendChild(det);
  const gr = el('div', 'add-row');
  const hasKey = !!AI.key();
  const go = btn('Generate for ' + (EPOCH_LABEL[ep] || ep) + ' · ' + t.state, null, async () => {
    const n = Number(cnt.value) || 1;
    if (!window.confirm('Generate ' + n + ' image' + (n === 1 ? '' : 's') + ' with ' + AI.model() + '?\n\nThis spends your Gemini credits.')) return;
    O.ai.busy = true; O.ai.error = ''; renderSidebar();
    try {
      O.ai.candidates = await generateImages(def, ep, t.state, n);
      status(O.ai.candidates.length + ' candidate' + (O.ai.candidates.length === 1 ? '' : 's') + ' — pick one to use it.');
    } catch (err) { O.ai.error = err.message; status('AI: ' + err.message); }
    O.ai.busy = false;
    renderSidebar();
  }, 'Ask the image model for candidates');
  go.id = 'objAiGenerate';
  go.disabled = !hasKey || O.ai.busy;
  gr.appendChild(go);
  const set = btn('Epoch set (3)', 'ghost small', () => generateEpochSet(def), 'One image per epoch, each stored as that epoch’s own art');
  set.disabled = !hasKey || O.ai.busy;
  gr.appendChild(set);
  opts.appendChild(gr);
  if (O.ai.busy) opts.appendChild(el('div', 'muted', 'Generating…'));
  if (O.ai.error) opts.appendChild(el('div', 'key-state invalid', O.ai.error));
  nodes.push(opts);
  if (O.ai.candidates.length) {
    const grid = el('div', 'candidates');
    O.ai.candidates.forEach((c, k) => {
      const cell = el('div', 'candidate');
      const img = el('img'); img.src = 'data:' + c.mime + ';base64,' + c.b64;
      cell.appendChild(img);
      const use = btn('Use', null, async () => {
        try {
          const out = await processArt(def, 'data:' + c.mime + ';base64,' + c.b64, 'auto', undefined, false, t.variant, t.state);
          applySprite(def, i, t, out.sprite, { origin: 'ai', model: AI.model(), prompt: c.prompt, promptVersion: E.WORLD_OBJECT_PROMPT_VERSION, createdAt: new Date().toISOString() });
          O.ai.candidates = [];
          O.ui.lookTab = 'ai';
          renderSidebar();
          status('AI art saved as ' + out.sprite + ' (background removed) — remember to Save the object.');
        } catch (err) { status('Could not use the image: ' + err.message); }
      });
      use.dataset.candidate = String(k);
      cell.appendChild(use);
      grid.appendChild(cell);
    });
    nodes.push(grid);
  }
  return nodes;
}

async function generateEpochSet(def) {
  const i = defIndex(def.id);
  if (!window.confirm('Generate 3 images (one per epoch) with ' + AI.model() + '?\n\nEach becomes that epoch’s own art. This spends your Gemini credits.')) return;
  O.ai.busy = true; O.ai.error = ''; renderSidebar();
  try {
    for (const ep of EPOCHS) {
      const state = stateFor(def);
      const imgs = await generateImages(def, ep, state, 1);
      const c = imgs[0];
      const out = await processArt(def, 'data:' + c.mime + ';base64,' + c.b64, 'auto', undefined, false, ep, state);
      const v = def.epochs && def.epochs[ep];
      const cur = v && v.mode === 'swap' ? v.source : null;
      const prov = { origin: 'ai', model: AI.model(), prompt: c.prompt, promptVersion: E.WORLD_OBJECT_PROMPT_VERSION, createdAt: new Date().toISOString() };
      const next = { mode: 'swap', source: cur && cur.type === 'sprite' ? Object.assign(clone(cur), { sprite: out.sprite, provenance: prov }) : { type: 'sprite', sprite: out.sprite, provenance: prov } };
      if (v && v.label) next.label = v.label;
      if (v && v.palette) next.palette = v.palette;
      setPath(basePath(i) + '.epochs.' + ep, next);
      O.refs.sprites = O.refs.sprites || {};
      O.refs.sprites[out.sprite] = true;
      afterEdit();
    }
    status('Epoch set generated for ' + def.id + ' — remember to Save.');
  } catch (err) { O.ai.error = err.message; status('AI: ' + err.message); }
  O.ai.busy = false;
  renderSidebar();
}

async function describeWithAi(def, i, m) {
  const key = AI.key();
  if (!key) { status('Add a Gemini key in Look → AI first.'); return; }
  const k = (def.links || []).map((l) => l.key)[0] || def.id;
  if (!window.confirm('Ask ' + AI.textModel() + ' to describe "' + def.label + '" from the monument? (one text request)')) return;
  try {
    const req = buildVisionJsonRequest(key, AI.textModel(), E.worldObjectDescribePrompt(m, k, def.label), [], 'low');
    const res = await fetch(req.url, req.init);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((json.error && json.error.message) || 'Gemini error ' + res.status);
    const parsed = parseJsonResponse(json);
    if (!parsed.data) throw new Error('No JSON in the answer');
    const next = E.applyWorldObjectDescription(def, parsed.data);
    O.work.objects[i] = next;
    afterEdit({ rerender: true, library: true });
    status('Applied the AI description to ' + def.id + ' — review label, size, states and epoch names.');
  } catch (err) { status('AI: ' + err.message); }
}

// ------------------------------------------------------------------ states, motion, usage

function renderStates(def, i) {
  const p = basePath(i) + '.states';
  const nodes = [];
  const wrap = el('div');
  wrap.dataset.opath = p;
  const list = Array.isArray(def.states) ? def.states : [];
  if (!list.length) wrap.appendChild(el('div', 'muted', 'One look (state “default”). Add states for open / closed, day / night, docked / absent…'));
  list.forEach((st, k) => {
    const sp = p + '[' + k + ']';
    const row = el('div', 'state-row');
    row.dataset.opath = sp;
    const r1 = el('div', 'row');
    const idIn = el('input', 'text'); idIn.value = st.id; idIn.title = 'State id'; idIn.spellcheck = false;
    idIn.addEventListener('change', () => { setPath(sp + '.id', idIn.value.trim()); afterEdit({ rerender: true }); });
    const lab = el('input', 'text'); lab.value = st.label || ''; lab.placeholder = 'Label';
    lab.addEventListener('input', () => { if (lab.value) setPath(sp + '.label', lab.value); else deletePath(sp + '.label'); afterEdit(); });
    r1.appendChild(idIn); r1.appendChild(lab);
    r1.appendChild(btn('👁', 'ghost small' + (stateFor(def) === st.id ? ' on' : ''), () => { O.ui.states[def.id] = st.id; saveUi(); pushPreview(); renderSidebar(); renderToolbar(); }, 'Preview this state'));
    r1.appendChild(btn('×', 'ct-remove', () => { def.states.splice(k, 1); if (!def.states.length) delete def.states; afterEdit({ rerender: true }); }, 'Remove state'));
    row.appendChild(r1);
    row.appendChild(field({ path: sp + '.when.flags', label: 'Shown while flags are set', type: 'list', optional: true, placeholder: 'e.g. harbor:ship_docked' }));
    row.appendChild(field({ path: sp + '.when.notFlags', label: '…and these are not', type: 'list', optional: true }));
    row.appendChild(field({ path: sp + '.hidden', label: 'Hidden', type: 'check', checkLabel: 'the object is not there in this state' }));
    const src = def.source || {};
    if (src.type === 'procedural' && !st.source) {
      const pj = field({ path: sp + '.params', label: 'Generator overrides (JSON)', type: 'text', optional: true, lazy: true, placeholder: '{ "open": 1 }', parse: (s) => { try { return s.trim() ? JSON.parse(s) : ''; } catch (err) { return s; } } });
      const input = pj.querySelector('input');
      input.value = st.params ? JSON.stringify(st.params) : '';
      row.appendChild(pj);
    }
    if (st.source) row.appendChild(el('div', 'muted', 'This state has its own art (edit it in Look while the state is previewed).'));
    else row.appendChild(btn('Give this state its own art', 'ghost small', () => { setPath(sp + '.source', clone(def.source)); afterEdit({ rerender: true }); }));
    row.appendChild(el('div', 'field-msg'));
    wrap.appendChild(row);
  });
  wrap.appendChild(btn('+ Add state', 'ghost small', () => {
    def.states = def.states || [];
    if (!def.states.length) def.states.push({ id: 'default', label: 'Default' });
    let n = def.states.length + 1;
    while (def.states.some((s) => s.id === 'state_' + n)) n++;
    def.states.push({ id: 'state_' + n, label: 'State ' + n });
    afterEdit({ rerender: true });
  }));
  wrap.appendChild(el('div', 'field-msg'));
  nodes.push(wrap);
  return panel('states', 'States', '· ' + statesOf(def).length, nodes, list.length > 0);
}

function renderMotion(def, i) {
  const p = basePath(i);
  const nodes = [
    field({ path: p + '.motion.sway', label: 'Sway (wind & cursor)', type: 'range', min: 0, max: 1, step: 0.05, optional: true, fallback: 0 }),
    field({ path: p + '.motion.flicker', label: 'Flicker (flames)', type: 'range', min: 0, max: 1, step: 0.05, optional: true, fallback: 0 }),
    field({ path: p + '.motion.bob', label: 'Bob (on water)', type: 'range', min: 0, max: 1, step: 0.05, optional: true, fallback: 0 }),
  ];
  const em = group('Emission (a glow that lights up at night)', [
    field({ path: p + '.emission.color', label: 'Colour', type: 'color', optional: true }),
    field({ path: p + '.emission.amount', label: 'Amount', type: 'range', min: 0, max: 2, step: 0.05, optional: true, fallback: 0 }),
  ], def.emission ? btn('Clear', 'ghost small', () => { deletePath(p + '.emission'); afterEdit({ rerender: true }); }) : null);
  nodes.push(em);
  return panel('motion', 'Motion & light', '', nodes, false);
}

function renderUsage(def, i) {
  const nodes = [];
  const list = el('div', 'usage-list');
  if (!O.coverage) {
    list.appendChild(el('span', null, 'Loading…'));
    loadCoverage().then(() => { if (selIndex() === i) renderSidebar(); });
  } else {
    (def.links || []).forEach((l) => {
      const row = O.coverage.find((r) => r.catalogue === l.catalogue && r.key === l.key);
      const line = el('div');
      line.appendChild(el('code', null, l.catalogue + ':' + l.key));
      line.appendChild(document.createTextNode(row ? ' — ' + row.placements + ' placement' + (row.placements === 1 ? '' : 's') + (row.usedBy.length ? ' in ' + row.usedBy.join(', ') : '') : ' — not in the catalogue'));
      list.appendChild(line);
    });
    if (!(def.links || []).length) list.appendChild(el('span', null, 'Not linked.'));
  }
  nodes.push(list);
  nodes.push(el('div', 'muted', 'Stages and monuments are edited in Stage Creator (npm run dev:stage-creator).'));
  return panel('usage', 'Usage', '', nodes, false);
}

// ------------------------------------------------------------------ toolbar

function renderToolbar() {
  const def = selDef();
  $('objTbName').textContent = def ? def.label : '—';
  const s = $('objStateSelect');
  s.innerHTML = '';
  if (def) statesOf(def).forEach((st) => s.add(new Option((st.label || st.id) + (st.hidden ? ' (hidden)' : ''), st.id)));
  s.value = def ? stateFor(def) : '';
  s.disabled = !def || statesOf(def).length < 2;
  $('objCompareBtn').classList.toggle('on', !!O.ui.compare);
  $('objNightBtn').classList.toggle('on', !!O.ui.night);
  $('objGridToggle').checked = O.ui.grid !== false;
  $('objScaleToggle').checked = O.ui.scale !== false;
  $('objSceneToggle').checked = !!O.ui.scene;
  $('objInteriorToggle').checked = def ? interiorOn(def) : false;
}

function initToolbar() {
  $('objStateSelect').addEventListener('change', () => {
    const def = selDef();
    if (!def) return;
    O.ui.states[def.id] = $('objStateSelect').value;
    saveUi(); pushPreview(); renderSidebar();
  });
  $('objCompareBtn').addEventListener('click', () => { O.ui.compare = !O.ui.compare; saveUi(); renderToolbar(); pushPreview(); });
  $('objNightBtn').addEventListener('click', () => { O.ui.night = !O.ui.night; saveUi(); renderToolbar(); pushPreview(); });
  $('objInteriorToggle').addEventListener('change', () => { O.ui.interior = $('objInteriorToggle').checked; saveUi(); pushPreview(); });
  [['objGridToggle', 'grid'], ['objScaleToggle', 'scale'], ['objSceneToggle', 'scene']].forEach(([id, k]) => {
    $(id).addEventListener('change', () => { O.ui[k] = $(id).checked; saveUi(); pushPreview(); });
  });
  $('objPlaceBtn').addEventListener('click', () => {
    const def = selDef();
    if (!def) return;
    setMode('foliage');
    preview.startPlacing('wo:' + def.id);
    studio.status('Click the stage floor to place ' + def.label + ' (Shift-click for several, Esc to stop).');
  });
}

// ------------------------------------------------------------------ foliage-mode hooks

/** World objects in the foliage toolbar's sprite picker (placeable props). */
function addPlaceOptions() {
  const sel = $('propSelect');
  if (!sel || !O.work) return;
  const old = sel.querySelector('optgroup[data-wo]');
  if (old) old.remove();
  const og = document.createElement('optgroup');
  og.label = 'World objects';
  og.dataset.wo = '1';
  O.work.objects.slice().sort((a, b) => String(a.label).localeCompare(String(b.label))).forEach((d) => og.appendChild(new Option(d.label, 'wo:' + d.id)));
  sel.appendChild(og);
  studio.renderPropsBar();
}

// ------------------------------------------------------------------ boot

function renderAll() {
  if (!O.loaded) return;
  updateDirty();
  renderFilters();
  renderLibrary();
  renderSidebar();
  renderToolbar();
  renderIssues();
}

function init() {
  studio = window.__stageStudio;
  preview = studio.preview;
  $('modeFoliage').addEventListener('click', () => setMode('foliage'));
  $('modeObjects').addEventListener('click', () => setMode('objects'));
  $('objSaveBtn').addEventListener('click', save);
  $('objRevertBtn').addEventListener('click', revert);
  $('objNewBtn').addEventListener('click', () => { const m = $('objNewMenu'); m.hidden = !m.hidden; if (!m.hidden) renderNewMenu(); });
  $('objBakeAllBtn').addEventListener('click', () => {
    const defs = O.work.objects.filter((d, i) => matchesFilter(d, i));
    if (!defs.length) return;
    if (!window.confirm('Bake PNGs for ' + defs.length + ' object' + (defs.length === 1 ? '' : 's') + ' (every epoch × state with procedural art)?')) return;
    bakeObjects(defs);
  });
  $('objSearch').value = O.ui.search || '';
  $('objSearch').addEventListener('input', () => { O.ui.search = $('objSearch').value; saveUi(); renderLibrary(); });
  document.querySelectorAll('#objLibTabs .seg-btn').forEach((b) => b.addEventListener('click', () => { O.ui.view = b.dataset.view; saveUi(); renderLibrary(); }));
  $('epochSelect').addEventListener('change', () => { if (!O.loaded) return; pushPreview(); renderSidebar(); renderLibrary(); });
  $('biomeSelect').addEventListener('change', () => { if (!O.loaded) return; pushPreview(); renderLibrary(); });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S') && isObjectsMode()) { e.preventDefault(); save(); }
  });
  initToolbar();
  probeHubKey(false);
  tickStatus();
  // world objects are also placeable in foliage mode, so load them either way
  ensureLoaded().then(() => {
    if (studio.applyView && studio.state.work) studio.applyView();
    const mode = localStorage.getItem(MODE_KEY) === 'objects' ? 'objects' : 'foliage';
    setMode(mode);
    if (mode === 'objects') renderAll();
  }).catch((err) => status('World objects: ' + err.message));
}

// app.js runs first (classic script); module scripts are deferred, so the studio hook is there.
function waitForStudio() {
  if (window.__stageStudio && window.__stageStudio.preview) init();
  else setTimeout(waitForStudio, 30);
}
waitForStudio();

// test / debugging hook
window.__worldObjects = { state: O, select, save, revert, setMode, reveal, renderAll, applySprite, processArt, generateImages, probeHubKey, bakeObjects };
