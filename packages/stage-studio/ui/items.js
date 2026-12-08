/*
 * Stage Studio — Items mode (placeables): in-world and in-town items.
 *
 *  - Library (left): every placeable, drafts and production, with filters, thumbnails and completeness.
 *  - Inspector (right): a live "solo" preview next to the player for scale, and tabs — Look (procedural
 *    archetype sliders or imported images, per epoch), Size (identity, contexts, footprint / side view),
 *    Placement (biomes, epochs, bands, town slots, scenario flags), Interaction (known interaction kinds),
 *    Prompts (art / data / Unity / batch prompts, editable, copy / download / send to Gemini) and Checks
 *    (validation, completeness, draft → production).
 *  - Stage: items stand on the preview like foliage — scattered in the wild scene, hand-placed, or placed in a
 *    town layout (Town scene; props are saved into towns/<id>.json) with an optional auto-dressing roll.
 *
 * Everything model-side comes from window.StageEngine (placeableModel / placeableShapes / placeableScene), the
 * same code the Node tests run. Exposes window.StageItems (hooks from the preview and app.js).
 */
(function () {
  'use strict';
  var E = window.StageEngine;
  var studio = window.__stageStudio;
  var preview = studio.preview;
  var AI = window.StageAI;
  var PREFS_KEY = 'stageStudio.items';
  var DRAFT_KEY = 'stageStudio.items.draft';
  var TABS = [['look', 'Look'], ['size', 'Identity'], ['placement', 'Placement'], ['interaction', 'Interaction'], ['prompts', 'Prompts'], ['checks', 'Checks']];
  var BANDS = [['back', 'Back'], ['mid', 'Mid'], ['ground', 'Ground'], ['front', 'Front']];
  var ROLES = [['main', 'Body'], ['trim', 'Trim'], ['accent', 'Accent'], ['detail', 'Detail']];
  var ROLE_TO_PALETTE = { main: 'main', trim: 'trunk', accent: 'accent', detail: 'center' };

  // ------------------------------------------------------------------ tiny DOM helpers

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function btn(text, cls, onClick, title) {
    var b = el('button', cls || 'ghost', text);
    b.type = 'button';
    if (title) b.title = title;
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }
  function clone(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }
  function fmt(n, step) {
    if (typeof n !== 'number' || !isFinite(n)) return '';
    var dec = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
    return String(Number(n.toFixed(dec)));
  }
  function titleCase(s) { return String(s || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); }); }
  function getPath(obj, p) { return E.getAtPath(obj, p); }
  function setPath(obj, p, v) { E.setAtPath(obj, p, v); }
  function deletePath(obj, p) {
    var keys = E.parsePath(p);
    var last = keys.pop();
    var parent = keys.length ? E.getAtPath(obj, keys.map(function (k) { return typeof k === 'number' ? '[' + k + ']' : k; }).join('.').replace(/\.\[/g, '[')) : obj;
    if (parent && typeof parent === 'object') {
      if (Array.isArray(parent) && typeof last === 'number') parent.splice(last, 1);
      else delete parent[last];
    }
  }
  function status(text) { if (studio.status) studio.status(text); }
  var toastTimer = 0;
  function toast(text, kind) {
    var t = $('toast');
    t.textContent = text;
    t.className = 'toast' + (kind ? ' ' + kind : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, kind === 'error' ? 6000 : 3200);
  }

  async function api(method, url, body) {
    var init = { method: method, headers: {} };
    if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    var res = await fetch(url, init);
    var data = await res.json().catch(function () { return { ok: false, error: 'Invalid server response (' + res.status + ')' }; });
    if (!res.ok) {
      var err = new Error(data.error || 'Request failed (' + res.status + ')');
      err.status = res.status;
      err.details = data.details;
      throw err;
    }
    return data;
  }

  // ------------------------------------------------------------------ modal

  function modal(title, body, buttons, opts) {
    var o = opts || {};
    var root = $('modalRoot');
    var back = el('div', 'modal-back');
    var box = el('div', 'modal' + (o.wide ? ' wide' : ''));
    var head = el('div', 'modal-head');
    head.appendChild(el('h3', null, title));
    var x = btn('×', 'modal-x', function () { close(); }, 'Close (Esc)');
    head.appendChild(x);
    box.appendChild(head);
    var content = el('div', 'modal-body');
    if (body) content.appendChild(body);
    box.appendChild(content);
    var foot = el('div', 'modal-foot');
    (buttons || []).forEach(function (b) { foot.appendChild(b); });
    box.appendChild(foot);
    back.appendChild(box);
    root.appendChild(back);
    function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }
    document.addEventListener('keydown', onKey, true);
    function close() {
      document.removeEventListener('keydown', onKey, true);
      if (back.parentNode) back.parentNode.removeChild(back);
      if (o.onClose) o.onClose();
    }
    back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
    return { close: close, body: content, foot: foot, box: box };
  }

  function confirmBox(title, text, okLabel) {
    return new Promise(function (resolve) {
      var p = el('p', 'modal-text', text);
      var m;
      // settle first: closing the modal (Esc, ×, backdrop, Cancel) resolves false through onClose
      var ok = btn(okLabel || 'OK', '', function () { resolve(true); m.close(); });
      var cancel = btn('Cancel', 'ghost', function () { resolve(false); m.close(); });
      m = modal(title, p, [cancel, ok], { onClose: function () { resolve(false); } });
      ok.focus();
    });
  }

  function askText(title, label, value, okLabel) {
    return new Promise(function (resolve) {
      var wrap = el('div');
      wrap.appendChild(el('label', 'modal-label', label));
      var inp = el('input', 'text wide');
      inp.value = value || '';
      wrap.appendChild(inp);
      var m;
      var done = false;
      var ok = btn(okLabel || 'OK', '', function () { done = true; m.close(); resolve(inp.value.trim()); });
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') ok.click(); });
      m = modal(title, wrap, [btn('Cancel', 'ghost', function () { m.close(); }), ok], { onClose: function () { if (!done) resolve(null); } });
      setTimeout(function () { inp.focus(); inp.select(); }, 0);
    });
  }

  // ------------------------------------------------------------------ state

  var I = {
    mode: 'foliage', loaded: false, loading: null,
    summaries: [], items: {}, catalogue: null, refs: null, usage: {}, dressing: null, dressingBase: '',
    selected: null, work: null, baseline: '', undo: [], redo: [], lastEditPath: '', lastEditAt: 0,
    validation: null, completeness: null, saving: false,
    towns: [], defs: null, town: null,
    view: { biome: '', epoch: '', seed: 'SEED_1' },
    prompt: { kind: 'art', slot: '', text: '', edited: false, notes: '', result: null, busy: false, target: '', count: 6, reference: true },
    placing: null,
    prefs: { tab: 'look', scope: 'all', solo: 'states', filters: { status: 'all', context: 'all', category: '', q: '', needsArt: false, openRequests: false },
      scene: 'wild', townId: '', zoom: 30, showItems: true, includeDrafts: true, markDrafts: true, autoDress: false, rollTown: false, labels: true, libOpen: { town: true, dressing: false } },
  };
  try { Object.assign(I.prefs, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')); } catch (e) { /* ignore */ }
  I.prefs.filters = Object.assign({ status: 'all', context: 'all', category: '', q: '', needsArt: false, openRequests: false }, I.prefs.filters || {});
  I.prefs.libOpen = Object.assign({ town: true, dressing: false }, I.prefs.libOpen || {});
  function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(I.prefs)); } catch (e) { /* ignore */ } }

  function epochs() { return (I.refs && I.refs.epochs || []).map(function (e) { return e.id; }); }
  function epochName(id) { var e = (I.refs && I.refs.epochs || []).find(function (x) { return x.id === id; }); return e ? e.name : titleCase(id); }
  function catalogueList(name) { return (I.catalogue && I.catalogue[name]) || []; }
  function kindDef(id) { return catalogueList('interactionKinds').find(function (k) { return k.id === id; }) || null; }
  function isDirty() { return !!I.work && JSON.stringify(I.work) !== I.baseline; }
  function currentItems() {
    // the library with the item being edited swapped for its working copy (fresh object → preview re-bakes)
    return Object.keys(I.items).sort().map(function (id) { return id === I.selected && I.work ? clone(I.work) : I.items[id]; });
  }

  // ------------------------------------------------------------------ mode

  /** The top-bar mode: foliage (foliage.json) or items (placeables). */
  function setMode(mode) {
    I.mode = mode === 'items' ? 'items' : 'foliage';
    document.querySelectorAll('#modeSwitch .seg-btn').forEach(function (b) { b.classList.toggle('on', b.dataset.mode === I.mode); });
    var items = I.mode === 'items';
    $('workspace').classList.toggle('items-mode', items);
    $('itemsLibrary').hidden = !items;
    $('itemsPanel').hidden = !items;
    ['windPanel', 'epochPanel', 'layersPanel', 'stagePanel', 'validationPanel'].forEach(function (id) { var n = $(id); if (n) n.hidden = items; });
    $('foliageControls').hidden = items;
    document.body.classList.toggle('items-mode', items);
    try { localStorage.setItem('stageStudio.mode', I.mode); } catch (e) { /* ignore */ }
    if (items) ensureLoaded().then(function () { renderAll(); });
    preview.setPlaceableOptions({ dimOthers: false });
    window.dispatchEvent(new Event('resize'));
  }

  // ------------------------------------------------------------------ loading

  function ensureLoaded() {
    if (I.loaded) return Promise.resolve();
    if (!I.loading) I.loading = reload().catch(function (err) { I.loading = null; toast('Could not load items: ' + err.message, 'error'); throw err; });
    return I.loading;
  }

  async function reload(keepSelection) {
    var out = await Promise.all([api('GET', '/api/placeables'), api('GET', '/api/town-layouts'), I.defs ? Promise.resolve(I.defs) : api('GET', '/api/stage-definitions')]);
    var lib = out[0];
    I.summaries = lib.items;
    I.items = {};
    (lib.placeables || []).forEach(function (it) { I.items[it.id] = it; });
    I.catalogue = lib.catalogue;
    I.refs = lib.refs;
    I.usage = lib.usage || {};
    I.dressing = lib.dressing;
    I.dressingBase = JSON.stringify(lib.dressing);
    I.towns = out[1].towns || [];
    I.defs = out[2];
    I.loaded = true;
    if (I.selected && !I.items[I.selected]) { I.selected = null; I.work = null; }
    if (I.selected && !keepSelection) loadWork(I.selected);
    syncPreview();
    if (I.prefs.scene === 'town') await selectTown(I.prefs.townId || (I.towns[0] && I.towns[0].id), true);
    else applyScene();
  }

  /** Re-reads one item (after a server-side change) without touching the rest. */
  async function refreshItem(id, item) {
    if (item) I.items[id] = item;
    var lib = await api('GET', '/api/placeables');
    I.summaries = lib.items;
    I.refs = lib.refs;
    I.usage = lib.usage || {};
    (lib.placeables || []).forEach(function (it) { I.items[it.id] = it; });
    Object.keys(I.items).forEach(function (k) { if (!(lib.placeables || []).some(function (p) { return p.id === k; })) delete I.items[k]; });
  }

  // ------------------------------------------------------------------ preview sync

  function syncPreview() {
    if (!I.loaded) return;
    preview.setPlaceables(currentItems(), { catalogue: I.catalogue, dressing: I.dressing });
    preview.setPlaceableOptions({
      showScatter: I.prefs.showItems, includeDrafts: I.prefs.includeDrafts, markDrafts: I.prefs.markDrafts,
      autoDress: I.prefs.autoDress, rollTown: I.prefs.rollTown, labels: I.prefs.labels,
    });
    preview.setSelectedPlaceable(I.mode === 'items' ? I.selected : null);
  }

  function applyScene() {
    var town = I.prefs.scene === 'town' && I.town && I.town.layout;
    document.querySelectorAll('#sceneSwitch .seg-btn').forEach(function (b) { b.classList.toggle('on', b.dataset.scene === (town ? 'town' : 'wild')); });
    $('townSelect').hidden = !town && I.prefs.scene !== 'town';
    $('townOptions').hidden = !town;
    if (town) {
      preview.setScene({ kind: 'town', layout: I.town.layout, defs: I.defs, props: I.town.props });
      preview.setZoom(I.prefs.zoom);
      if (I.town.layout.biomeId) studio.setBiome(I.town.layout.biomeId);
    } else {
      preview.setScene({ kind: 'wild' });
      preview.setZoom(15);
    }
    syncTownControls();
    if (I.mode === 'items') renderLibraryFooter();
  }

  // ------------------------------------------------------------------ library (left column)

  function renderAll() {
    renderLibrary();
    renderInspector();
  }

  function filteredSummaries() {
    var f = I.prefs.filters;
    var q = String(f.q || '').toLowerCase();
    return I.summaries.filter(function (s) {
      if (s.loadError) return true;
      if (f.status !== 'all' && s.status !== f.status) return false;
      if (f.context !== 'all' && (s.contexts || []).indexOf(f.context) < 0) return false;
      if (f.category && s.category !== f.category) return false;
      if (f.needsArt && !s.needsArt) return false;
      if (f.openRequests && !s.openRequests) return false;
      if (q && (s.id + ' ' + (s.name || '') + ' ' + (s.archetype || '') + ' ' + (s.interaction || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }

  function renderLibrary() {
    var root = $('itemsLibrary');
    root.innerHTML = '';
    var head = el('div', 'lib-head');
    var title = el('div', 'lib-title');
    title.appendChild(el('h2', null, 'Items'));
    title.appendChild(el('span', 'sub', I.summaries.length + ' placeable' + (I.summaries.length === 1 ? '' : 's')));
    head.appendChild(title);
    var actions = el('div', 'lib-actions');
    actions.appendChild(btn('+ New', '', openNewDialog, 'Create an item from an archetype (sliders) or from an image'));
    actions.appendChild(btn('⤓ Import', 'ghost', function () { openImportDialog({}); }, 'Import an image or JSON (items, lists, agent bundles)'));
    actions.appendChild(btn('⇪ Export', 'ghost', openExportDialog, 'Production-only bundle for the game'));
    head.appendChild(actions);
    root.appendChild(head);

    var f = I.prefs.filters;
    var search = el('input', 'text lib-search');
    search.placeholder = 'Search items…';
    search.value = f.q || '';
    search.addEventListener('input', function () { f.q = search.value; savePrefs(); renderLibraryList(); });
    root.appendChild(search);
    var chips = el('div', 'lib-filters');
    function seg(options, key) {
      var s = el('span', 'seg');
      options.forEach(function (o) {
        var b = btn(o[1], 'seg-btn' + (f[key] === o[0] ? ' on' : ''), function () { f[key] = o[0]; savePrefs(); renderLibrary(); });
        b.dataset.value = o[0];
        s.appendChild(b);
      });
      return s;
    }
    chips.appendChild(seg([['all', 'All'], ['draft', 'Draft'], ['production', 'Production']], 'status'));
    chips.appendChild(seg([['all', 'Any'], ['world', 'World'], ['town', 'Town']], 'context'));
    var cat = el('select', 'lib-cat');
    cat.appendChild(new Option('All categories', ''));
    catalogueList('categories').forEach(function (c) { cat.appendChild(new Option((c.icon ? c.icon + ' ' : '') + c.label, c.id)); });
    cat.value = f.category || '';
    cat.addEventListener('change', function () { f.category = cat.value; savePrefs(); renderLibraryList(); });
    chips.appendChild(cat);
    [['needsArt', 'Needs art'], ['openRequests', 'Open requests']].forEach(function (pair) {
      var lab = el('label', 'tb-check');
      var cb = el('input');
      cb.type = 'checkbox';
      cb.checked = !!f[pair[0]];
      cb.addEventListener('change', function () { f[pair[0]] = cb.checked; savePrefs(); renderLibraryList(); });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(' ' + pair[1]));
      chips.appendChild(lab);
    });
    root.appendChild(chips);
    var list = el('div', 'lib-list');
    list.id = 'itemsList';
    root.appendChild(list);
    var footer = el('div', 'lib-footer');
    footer.id = 'libFooter';
    root.appendChild(footer);
    renderLibraryList();
    renderLibraryFooter();
  }

  function renderLibraryList() {
    var list = $('itemsList');
    if (!list) return;
    list.innerHTML = '';
    var rows = filteredSummaries();
    if (!rows.length) list.appendChild(el('div', 'muted lib-empty', I.summaries.length ? 'No items match the filters.' : 'No items yet — create one with + New.'));
    rows.forEach(function (s) {
      var row = el('button', 'lib-row' + (s.id === I.selected ? ' active' : ''));
      row.type = 'button';
      row.dataset.id = s.id;
      var thumb = el('canvas', 'lib-thumb');
      thumb.width = 44; thumb.height = 44;
      row.appendChild(thumb);
      var mid = el('span', 'lib-main');
      var name = el('span', 'lib-name', s.id === I.selected && I.work ? I.work.name || s.id : s.name || s.id);
      mid.appendChild(name);
      var meta = el('span', 'lib-meta');
      if (s.loadError) meta.appendChild(el('span', 'badge-err', 'unreadable JSON'));
      else {
        (s.contexts || []).forEach(function (c) { meta.appendChild(el('span', 'ctx ctx-' + c, c)); });
        if (s.interaction) { var k = kindDef(s.interaction); meta.appendChild(el('span', 'ix', (k && k.icon ? k.icon + ' ' : '') + (k ? k.label : s.interaction))); }
      }
      mid.appendChild(meta);
      row.appendChild(mid);
      var right = el('span', 'lib-right');
      right.appendChild(el('span', 'st st-' + (s.status || 'draft'), s.status === 'production' ? 'PROD' : 'DRAFT'));
      if (!s.loadError) {
        var bar = el('span', 'lib-progress' + (s.ready ? ' ready' : ''));
        bar.title = s.done + ' / ' + s.total + ' checks' + (s.ready ? ' — ready for production' : '') + (s.errorCount ? ' · ' + s.errorCount + ' error(s)' : '');
        var fill = el('span', 'fill');
        fill.style.width = Math.round((100 * s.done) / Math.max(1, s.total)) + '%';
        bar.appendChild(fill);
        right.appendChild(bar);
        var flags = el('span', 'lib-flags');
        if (s.errorCount) flags.appendChild(el('span', 'dot err', '●'));
        if (s.needsArt) flags.appendChild(el('span', 'needs', '🎨'));
        if (s.openRequests) flags.appendChild(el('span', 'req', '✉' + s.openRequests));
        if (s.id === I.selected && isDirty()) flags.appendChild(el('span', 'dirty-dot', '●'));
        right.appendChild(flags);
      }
      row.appendChild(right);
      row.addEventListener('click', function () { trySelect(s.id); });
      list.appendChild(row);
      drawThumb(thumb, s.id === I.selected && I.work ? I.work : I.items[s.id]);
    });
  }

  function drawThumb(canvas, item) {
    if (!item) return;
    var c = preview.renderPlaceable(item, canvas.width, canvas.height, { pad: 3 });
    var g = canvas.getContext('2d');
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.drawImage(c, 0, 0);
    if (c.pending) c.pending.then(function () { setTimeout(function () { drawThumb(canvas, item); }, 30); });
  }

  function renderLibraryFooter() {
    var f = $('libFooter');
    if (!f) return;
    f.innerHTML = '';
    if (I.prefs.scene === 'town' && I.town) f.appendChild(renderTownPanel());
    f.appendChild(renderDressingPanel());
  }

  function trySelect(id) {
    if (id === I.selected) return;
    if (isDirty()) {
      confirmBox('Unsaved changes', 'Discard your unsaved changes to "' + (I.work.name || I.selected) + '"?', 'Discard').then(function (ok) { if (ok) { clearDraft(); select(id); } });
      return;
    }
    select(id);
  }

  function select(id) {
    I.selected = id || null;
    if (id) loadWork(id);
    else { I.work = null; I.baseline = ''; }
    I.prompt.result = null;
    I.prompt.edited = false;
    I.prompt.slot = '';
    syncPreview();
    renderLibraryList();
    renderInspector();
    if (I.prefs.scene === 'town') renderLibraryFooter();
  }

  function loadWork(id) {
    var item = I.items[id];
    if (!item) return;
    I.work = clone(item);
    I.baseline = JSON.stringify(item);
    I.undo = []; I.redo = [];
    try {
      var d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
      if (d && d.id === id && d.base === I.baseline && d.work) { I.work = d.work; status('Restored unsaved edits to ' + id + '.'); }
    } catch (e) { /* ignore */ }
    validateWork();
  }

  function writeDraft() {
    try {
      if (I.work && isDirty()) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ id: I.selected, base: I.baseline, work: I.work }));
      else sessionStorage.removeItem(DRAFT_KEY);
    } catch (e) { /* ignore */ }
  }
  function clearDraft() { try { sessionStorage.removeItem(DRAFT_KEY); } catch (e) { /* ignore */ } }

  // ------------------------------------------------------------------ editing

  function validateWork() {
    if (!I.work) { I.validation = null; I.completeness = null; return; }
    I.validation = E.validatePlaceable(I.work, I.catalogue, I.refs);
    I.completeness = E.placeableCompleteness(I.work, I.catalogue, I.refs);
  }

  var previewTimer = 0;
  /**
   * Applies an edit to the working copy. `fn` mutates I.work (or path + value sets it). opts: { rerender, coalesce }.
   */
  function edit(path, value, opts) {
    if (!I.work) return;
    var o = opts || {};
    var now = performance.now();
    var before = JSON.stringify(I.work);
    if (!(o.coalesce !== false && path === I.lastEditPath && now - I.lastEditAt < 700)) {
      I.undo.push(before);
      if (I.undo.length > 120) I.undo.shift();
      I.redo = [];
    }
    I.lastEditPath = path; I.lastEditAt = now;
    if (typeof value === 'function') value(I.work);
    else if (value === undefined) deletePath(I.work, path);
    else setPath(I.work, path, value);
    afterEdit(o.rerender);
  }

  function afterEdit(rerender) {
    validateWork();
    clearTimeout(previewTimer);
    previewTimer = setTimeout(syncPreview, 40);
    writeDraft();
    renderHeader();
    renderSolo();
    renderTabBadges();
    var row = document.querySelector('#itemsList .lib-row[data-id="' + I.selected + '"]');
    if (row) {
      var t = row.querySelector('canvas');
      if (t) drawThumb(t, I.work);
      var n = row.querySelector('.lib-name');
      if (n) n.textContent = I.work.name || I.selected;
    }
    if (rerender) renderTab();
    else refreshFieldIssues();
  }

  function undo() {
    if (!I.undo.length || !I.work) return;
    I.redo.push(JSON.stringify(I.work));
    I.work = JSON.parse(I.undo.pop());
    I.lastEditPath = '';
    afterEdit(true);
  }
  function redo() {
    if (!I.redo.length || !I.work) return;
    I.undo.push(JSON.stringify(I.work));
    I.work = JSON.parse(I.redo.pop());
    I.lastEditPath = '';
    afterEdit(true);
  }

  function revert() {
    if (!I.selected) return;
    I.work = JSON.parse(I.baseline);
    I.undo = []; I.redo = [];
    clearDraft();
    afterEdit(true);
    status('Reverted ' + I.selected + ' to the saved version.');
  }

  async function save() {
    if (!I.work || I.saving) return;
    if (!isDirty()) { status('Nothing to save.'); return; }
    I.saving = true;
    renderHeader();
    try {
      var out = await api('PUT', '/api/placeables/' + encodeURIComponent(I.selected), I.work);
      I.items[I.selected] = clone(I.work);
      I.baseline = JSON.stringify(I.work);
      clearDraft();
      await refreshItem(I.selected);
      validateWork();
      toast('Saved ' + I.selected + (out.validation && out.validation.warnings.length ? ' (' + out.validation.warnings.length + ' warning(s))' : ''), 'ok');
    } catch (err) {
      toast('Save refused: ' + err.message, 'error');
      if (err.details && err.details.errors) { I.prefs.tab = 'checks'; savePrefs(); }
    } finally {
      I.saving = false;
      syncPreview();
      renderLibraryList();
      renderInspector();
    }
  }

  // ------------------------------------------------------------------ field helpers (bound to paths of I.work)

  function issuesAt(path) {
    if (!I.validation) return [];
    return I.validation.issues.filter(function (i) { return i.severity !== 'info' && (i.path === path || i.path.indexOf(path + '.') === 0 || i.path.indexOf(path + '[') === 0); });
  }

  function fieldWrap(label, path, cls, hint) {
    var w = el('div', 'field ' + (cls || ''));
    if (path) w.dataset.path = path;
    var head = el('div', 'field-head');
    var l = el('label', null, label);
    if (hint) l.title = hint;
    head.appendChild(l);
    w.appendChild(head);
    w._head = head;
    return w;
  }
  function addMsg(w) {
    var m = el('div', 'field-msg');
    w.appendChild(m);
    return w;
  }

  function refreshFieldIssues() {
    document.querySelectorAll('#itemsPanel .field[data-path]').forEach(function (f) {
      var mine = issuesAt(f.dataset.path);
      var msg = f.querySelector('.field-msg');
      var hasErr = mine.some(function (i) { return i.severity === 'error'; });
      f.classList.toggle('has-error', hasErr);
      f.classList.toggle('has-warning', !hasErr && mine.length > 0);
      if (msg) msg.textContent = mine.map(function (i) { return i.message; }).join(' · ');
    });
  }

  /** Range + number. opts: { min, max, step, int, get (value shown), set (value → edit), fallback }. */
  function fRange(label, path, opts) {
    var o = opts || {};
    var w = fieldWrap(label, o.issuePath || path, 'field-range', o.hint);
    var row = el('div', 'field-row');
    var r = el('input'); r.type = 'range'; r.min = o.min; r.max = o.max; r.step = o.step || 0.01;
    var n = el('input', 'num'); n.type = 'number'; n.min = o.min; n.max = o.max; n.step = o.step || 0.01;
    var cur = o.get ? o.get() : getPath(I.work, path);
    if (typeof cur !== 'number') cur = o.fallback;
    r.value = String(cur); n.value = fmt(cur, o.step || 0.01);
    if (o.auto) w.classList.add('is-default');
    function commit(v) {
      if (typeof v !== 'number' || !isFinite(v)) return;
      if (o.int) v = Math.round(v);
      w.classList.remove('is-default');
      if (o.set) o.set(v); else edit(path, v);
    }
    r.addEventListener('input', function () { var v = Number(r.value); n.value = fmt(v, o.step || 0.01); commit(v); });
    n.addEventListener('input', function () { var v = n.value === '' ? NaN : Number(n.value); if (isFinite(v)) r.value = String(v); commit(v); });
    row.appendChild(r); row.appendChild(n);
    if (o.reset) row.appendChild(btn('↺', 'ghost small', o.reset, 'Back to the base / default value'));
    w.appendChild(row);
    return addMsg(w);
  }

  /** [min, max] pair of numbers. */
  function fPair(label, path, opts) {
    var o = opts || {};
    var w = fieldWrap(label, path, 'field-pair', o.hint);
    var row = el('div', 'field-row');
    var cur = getPath(I.work, path);
    var pair = Array.isArray(cur) ? cur.slice() : [o.min || 0, o.min || 0];
    [0, 1].forEach(function (i) {
      var n = el('input', 'num'); n.type = 'number'; n.step = o.step || 0.05; n.min = o.min; n.max = o.max;
      n.value = fmt(pair[i], o.step || 0.05);
      n.addEventListener('input', function () {
        var v = Number(n.value);
        if (!isFinite(v) || n.value === '') return;
        if (o.int) v = Math.round(v);
        var now = (getPath(I.work, path) || pair).slice();
        now[i] = v;
        edit(path, now);
      });
      row.appendChild(n);
      if (i === 0) row.appendChild(el('span', 'pair-sep', o.sep || '–'));
    });
    if (o.unit) row.appendChild(el('span', 'muted', o.unit));
    w.appendChild(row);
    return addMsg(w);
  }

  function fNumber(label, path, opts) {
    var o = opts || {};
    var w = fieldWrap(label, path, 'field-number', o.hint);
    var row = el('div', 'field-row');
    var n = el('input', 'num'); n.type = 'number'; n.step = o.step || 1; if (o.min !== undefined) n.min = o.min; if (o.max !== undefined) n.max = o.max;
    var cur = getPath(I.work, path);
    n.value = typeof cur === 'number' ? String(cur) : '';
    n.addEventListener('input', function () { var v = Number(n.value); if (n.value !== '' && isFinite(v)) edit(path, o.int ? Math.round(v) : v); });
    row.appendChild(n);
    if (o.unit) row.appendChild(el('span', 'muted', o.unit));
    w.appendChild(row);
    return addMsg(w);
  }

  function fText(label, path, opts) {
    var o = opts || {};
    var w = fieldWrap(label, path, 'field-text', o.hint);
    var t = o.area ? el('textarea', 'text area') : el('input', 'text');
    if (o.area) t.rows = o.rows || 3;
    t.placeholder = o.placeholder || '';
    var cur = o.get ? o.get() : getPath(I.work, path);
    t.value = cur === undefined || cur === null ? '' : String(cur);
    if (o.list) t.setAttribute('list', o.list);
    t.addEventListener('input', function () { if (o.set) o.set(t.value); else edit(path, t.value); });
    w.appendChild(t);
    return addMsg(w);
  }

  /** options: [[value, label]]; value '' = remove the key when opts.optional. */
  function fSelect(label, path, options, opts) {
    var o = opts || {};
    var w = fieldWrap(label, path, 'field-select', o.hint);
    var s = el('select');
    options.forEach(function (op) { s.appendChild(new Option(op[1], op[0])); });
    var cur = o.get ? o.get() : getPath(I.work, path);
    s.value = cur === undefined || cur === null ? '' : String(cur);
    s.addEventListener('change', function () {
      var v = s.value;
      if (o.set) o.set(v);
      else edit(path, v === '' && o.optional ? undefined : o.number ? Number(v) : v, { rerender: !!o.rerender });
    });
    w.appendChild(s);
    return addMsg(w);
  }

  function fCheck(label, path, opts) {
    var o = opts || {};
    var w = fieldWrap('', path, 'field-check', o.hint);
    w.removeChild(w._head);
    var lab = el('label', 'check');
    var cb = el('input'); cb.type = 'checkbox';
    var cur = o.get ? o.get() : getPath(I.work, path);
    cb.checked = !!cur;
    if (o.disabled) cb.disabled = true;
    cb.addEventListener('change', function () { if (o.set) o.set(cb.checked); else edit(path, cb.checked, { rerender: !!o.rerender }); });
    lab.appendChild(cb);
    lab.appendChild(document.createTextNode(' ' + label));
    w.appendChild(lab);
    return addMsg(w);
  }

  /** Multi-select chips editing an array of ids. options: [[id, label, disabled?, title?]]. */
  function fChips(label, path, options, opts) {
    var o = opts || {};
    var w = fieldWrap(label, path, 'field-chips', o.hint);
    var box = el('div', 'chips');
    var cur = getPath(I.work, path);
    var list = Array.isArray(cur) ? cur : [];
    options.forEach(function (op) {
      var on = list.indexOf(op[0]) >= 0;
      var c = btn(op[1], 'chip-btn' + (on ? ' on' : '') + (op[2] ? ' disabled' : ''), function () {
        if (op[2]) return;
        var now = (getPath(I.work, path) || []).slice();
        var i = now.indexOf(op[0]);
        if (i >= 0) now.splice(i, 1); else now.push(op[0]);
        edit(path, now, { rerender: o.rerender !== false, coalesce: false });
      }, op[3]);
      box.appendChild(c);
    });
    w.appendChild(box);
    return addMsg(w);
  }

  /** Comma-separated list of strings. */
  function fList(label, path, opts) {
    var o = opts || {};
    return fText(label, path, {
      hint: o.hint, placeholder: o.placeholder || 'comma, separated', list: o.list,
      get: function () { var v = getPath(I.work, path); return Array.isArray(v) ? v.join(', ') : ''; },
      set: function (text) {
        var arr = text.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
        if (o.optional && !arr.length) edit(path, undefined);
        else edit(path, arr);
      },
    });
  }

  function group(title, nodes, opts) {
    var g = el('div', 'group');
    var t = el('div', 'group-title', title);
    if (opts && opts.action) t.appendChild(opts.action);
    g.appendChild(t);
    nodes.forEach(function (n) { if (n) g.appendChild(n); });
    return g;
  }

  function note(text, cls) { return el('div', 'notice ' + (cls || ''), text); }

  // ------------------------------------------------------------------ inspector

  function renderInspector() {
    var root = $('itemsPanel');
    if (!root) return;
    root.innerHTML = '';
    if (!I.loaded) { root.appendChild(el('div', 'muted', 'Loading items…')); return; }
    if (!I.work) {
      var empty = el('div', 'items-empty');
      empty.appendChild(el('h2', null, 'Items (placeables)'));
      empty.appendChild(el('p', 'muted', 'In-world and in-town items that stand on the stage like foliage. Pick one in the library, or create one from an archetype, an image or JSON.'));
      empty.appendChild(btn('+ New item', '', openNewDialog));
      empty.appendChild(btn('⤓ Import image / JSON', 'ghost', function () { openImportDialog({}); }));
      empty.appendChild(btn('✉ Batch prompt (dress a place)', 'ghost', openBatchDialog, 'Ask an agent (or Gemini) for a set of new draft items for a town, monument or biome'));
      root.appendChild(empty);
      return;
    }
    var head = el('div', 'insp-head');
    head.id = 'inspHead';
    root.appendChild(head);
    var solo = el('div', 'solo');
    solo.id = 'soloBox';
    root.appendChild(solo);
    var tabs = el('div', 'insp-tabs');
    tabs.id = 'inspTabs';
    TABS.forEach(function (t) {
      var b = btn(t[1], 'insp-tab' + (I.prefs.tab === t[0] ? ' active' : ''), function () { I.prefs.tab = t[0]; savePrefs(); renderTabsBar(); renderTab(); });
      b.dataset.tab = t[0];
      b.appendChild(el('span', 'tab-dot'));
      tabs.appendChild(b);
    });
    root.appendChild(tabs);
    var body = el('div', 'insp-body');
    body.id = 'inspBody';
    root.appendChild(body);
    renderHeader();
    renderSoloFrame();
    renderTab();
    renderTabBadges();
  }

  function renderTabsBar() {
    document.querySelectorAll('#inspTabs .insp-tab').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === I.prefs.tab); });
  }

  function tabOfPath(p) {
    if (/^visual/.test(p)) return 'look';
    if (/^(placement)/.test(p)) return 'placement';
    if (/^interaction/.test(p)) return 'interaction';
    if (/^requests/.test(p)) return 'prompts';
    if (/^status/.test(p)) return 'checks';
    return 'size';
  }

  function renderTabBadges() {
    if (!I.validation) return;
    var byTab = {};
    I.validation.issues.forEach(function (i) {
      if (i.severity === 'info') return;
      var t = tabOfPath(i.path);
      byTab[t] = byTab[t] === 'error' || i.severity === 'error' ? 'error' : 'warning';
    });
    (I.completeness ? I.completeness.checks : []).forEach(function (c) {
      if (c.ok || !c.blocking) return;
      var t = c.kind === 'art' ? 'look' : tabOfPath(c.path || '');
      if (!byTab[t]) byTab[t] = 'todo';
    });
    document.querySelectorAll('#inspTabs .insp-tab').forEach(function (b) {
      b.classList.remove('has-error', 'has-warning', 'has-todo');
      var s = byTab[b.dataset.tab];
      if (s) b.classList.add('has-' + s);
    });
  }

  function renderHeader() {
    var head = $('inspHead');
    if (!head || !I.work) return;
    head.innerHTML = '';
    var left = el('div', 'ih-left');
    var nm = el('div', 'ih-name', I.work.name || I.work.id);
    left.appendChild(nm);
    var sub = el('div', 'ih-sub');
    sub.appendChild(el('code', null, I.work.id));
    var st = el('span', 'st st-' + I.work.status, I.work.status === 'production' ? 'PRODUCTION' : 'DRAFT');
    sub.appendChild(st);
    if (I.completeness) {
      var c = el('span', 'ih-ready' + (I.completeness.ready ? ' ok' : ''), I.completeness.ready ? '✓ complete' : I.completeness.missing.length + ' missing');
      c.title = I.completeness.ready ? 'Everything production needs is there' : 'Missing: ' + I.completeness.missing.join(', ');
      c.addEventListener('click', function () { I.prefs.tab = 'checks'; savePrefs(); renderTabsBar(); renderTab(); });
      sub.appendChild(c);
    }
    var used = I.usage[I.work.id] || [];
    if (used.length) { var u = el('span', 'muted', 'used by ' + used.length); u.title = used.join(', '); sub.appendChild(u); }
    left.appendChild(sub);
    head.appendChild(left);
    var right = el('div', 'ih-actions');
    var dirty = isDirty();
    if (dirty) right.appendChild(el('span', 'chip dirty', '● Unsaved'));
    var undoB = btn('↶', 'ghost icon', undo, 'Undo (Ctrl+Z)'); undoB.disabled = !I.undo.length; right.appendChild(undoB);
    var redoB = btn('↷', 'ghost icon', redo, 'Redo (Ctrl+Shift+Z)'); redoB.disabled = !I.redo.length; right.appendChild(redoB);
    var rv = btn('Revert', 'ghost', revert, 'Discard unsaved changes'); rv.disabled = !dirty || I.saving; right.appendChild(rv);
    var errs = I.validation ? I.validation.errors.length : 0;
    var sv = btn(I.saving ? 'Saving…' : 'Save item' + (errs ? ' (' + errs + ' error' + (errs === 1 ? '' : 's') + ')' : ''), errs ? 'warn' : '', save, 'Save to data/master/BaseCampaign/placeables/' + I.work.id + '.json (Ctrl+S)');
    sv.id = 'itemSaveBtn';
    sv.disabled = !dirty || I.saving;
    right.appendChild(sv);
    var more = el('select', 'ih-more');
    more.title = 'More actions';
    [['', '⋯'], ['place', 'Place on stage'], ['duplicate', 'Duplicate'], ['rename', 'Rename id…'], [I.work.status === 'production' ? 'demote' : 'promote', I.work.status === 'production' ? 'Back to draft' : 'Mark production ready'], ['delete', 'Delete…']].forEach(function (o) { more.appendChild(new Option(o[1], o[0])); });
    more.addEventListener('change', function () { var v = more.value; more.value = ''; itemAction(v); });
    right.appendChild(more);
    head.appendChild(right);
  }

  // ------------------------------------------------------------------ solo preview (the item next to the player)

  function renderSoloFrame() {
    var box = $('soloBox');
    if (!box) return;
    box.innerHTML = '';
    var bar = el('div', 'solo-bar');
    var seg = el('span', 'seg');
    [['states', 'States'], ['epochs', 'Epochs']].forEach(function (o) {
      seg.appendChild(btn(o[1], 'seg-btn' + (I.prefs.solo === o[0] ? ' on' : ''), function () { I.prefs.solo = o[0]; savePrefs(); renderSoloFrame(); }));
    });
    bar.appendChild(seg);
    bar.appendChild(el('span', 'muted', I.prefs.solo === 'states' ? epochName(I.view.epoch) + ' look' : 'Base look in every epoch it appears in'));
    var place = btn(I.placing === I.selected ? 'Placing… (Esc)' : '⊕ Place on stage', 'ghost small' + (I.placing === I.selected ? ' on' : ''), function () { itemAction('place'); }, 'Click the stage to stand it there (Shift-click for several). In the Town scene it is saved into the town layout.');
    place.id = 'soloPlaceBtn';
    bar.appendChild(place);
    box.appendChild(bar);
    var c = el('canvas', 'solo-canvas');
    c.id = 'soloCanvas';
    c.width = 900; c.height = 330;
    box.appendChild(c);
    renderSolo();
  }

  var soloTimer = 0;
  function renderSolo() {
    clearTimeout(soloTimer);
    soloTimer = setTimeout(drawSolo, 30);
  }

  function drawSolo() {
    var c = $('soloCanvas');
    if (!c || !I.work) return;
    var g = c.getContext('2d');
    var W = c.width, H = c.height;
    g.clearRect(0, 0, W, H);
    var bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#1d2736'); bg.addColorStop(1, '#121a26');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    var floorY = H - 34;
    g.fillStyle = '#3b2f22'; g.fillRect(0, floorY, W, H - floorY);
    g.fillStyle = '#5b4128'; g.fillRect(0, floorY, W, 3);
    var item = I.work;
    var look = E.resolvePlaceableLook(item, I.view.epoch, '');
    var itemH = look.height[1];
    var player = preview.playerCard();
    var playerH = player ? player.height : 2.43;
    var cards = [];
    if (I.prefs.solo === 'epochs') {
      var eps = (item.placement && item.placement.epochs && item.placement.epochs.length ? item.placement.epochs : epochs());
      eps.forEach(function (ep) { cards.push({ epoch: ep, state: E.placeableInitialState(item, I.catalogue), label: epochName(ep) }); });
    } else {
      var states = E.placeableStates(item, I.catalogue);
      if (!states.length) cards.push({ epoch: I.view.epoch, state: '', label: epochName(I.view.epoch) });
      states.forEach(function (s) { cards.push({ epoch: I.view.epoch, state: s, label: s }); });
    }
    var gap = 22;
    var playerW0 = player ? player.canvas.width / player.canvas.height : 0.5;
    // scale so the tallest thing fits the height and everything fits the width
    var byH = (floorY - 22) / Math.max(itemH * 1.06, playerH * 1.04, 0.8);
    var totalUnitsW = playerW0 * playerH + cards.length * look.aspect * itemH;
    var byW = (W - 40 - gap * cards.length) / Math.max(0.5, totalUnitsW);
    var ppu = Math.min(byH, byW, 260);
    var contentW = playerW0 * playerH * ppu + gap + cards.length * (look.aspect * itemH * ppu + gap) - gap;
    var x = Math.max(12, (W - contentW) / 2);
    g.font = '22px ui-sans-serif, system-ui, sans-serif';
    if (player) {
      var ph = playerH * ppu, pw = playerW0 * ph;
      g.globalAlpha = 0.6;
      g.drawImage(player.canvas, x, floorY - ph, pw, ph);
      g.globalAlpha = 1;
      g.fillStyle = '#94a3b8';
      g.fillText('player · ' + playerH.toFixed(1) + ' u', x, floorY + 24);
      x += pw + gap;
    }
    cards.forEach(function (cd) {
      var bw = Math.ceil(look.aspect * itemH * ppu) + 12;
      var bh = Math.ceil(itemH * ppu) + 12;
      var cv = preview.renderPlaceable(item, bw, bh, { epoch: cd.epoch, state: cd.state, pad: 6 });
      g.drawImage(cv, x - 6, floorY - bh + 6);
      if (cv.pending) cv.pending.then(function () { setTimeout(renderSolo, 30); });
      g.fillStyle = '#e2e8f0';
      g.fillText(cd.label, x, floorY + 24);
      x += bw - 12 + gap;
    });
    g.strokeStyle = 'rgba(148,163,184,0.35)'; g.setLineDash([3, 4]);
    var topY = floorY - itemH * ppu;
    g.beginPath(); g.moveTo(8, topY); g.lineTo(W - 8, topY); g.stroke();
    g.setLineDash([]);
    g.fillStyle = '#94a3b8';
    g.fillText(itemH.toFixed(2) + ' u', W - 90, topY - 6);
  }

  // ------------------------------------------------------------------ tabs

  function renderTab() {
    var body = $('inspBody');
    if (!body || !I.work) return;
    var scroll = body.scrollTop;
    body.innerHTML = '';
    var t = I.prefs.tab;
    if (t === 'look') renderLookTab(body);
    else if (t === 'size') renderSizeTab(body);
    else if (t === 'placement') renderPlacementTab(body);
    else if (t === 'interaction') renderInteractionTab(body);
    else if (t === 'prompts') renderPromptsTab(body);
    else renderChecksTab(body);
    refreshFieldIssues();
    body.scrollTop = scroll;
  }

  function archetypeOptions(withBase) {
    var out = withBase ? [['', '(same as base)']] : [];
    E.placeableArchetypes().forEach(function (a) { out.push([a.id, a.icon + ' ' + a.label + ' — ' + a.contexts.join('/')]); });
    return out;
  }

  // ---- Look

  function renderLookTab(body) {
    var w = I.work;
    var scope = I.prefs.scope;
    if (scope !== 'all' && epochs().indexOf(scope) < 0) scope = I.prefs.scope = 'all';
    var scopeBar = el('div', 'scope-bar');
    scopeBar.appendChild(el('span', 'tb-label', 'Editing'));
    var seg = el('span', 'seg');
    [['all', 'All epochs']].concat(epochs().map(function (e) { return [e, epochName(e)]; })).forEach(function (o) {
      var has = o[0] !== 'all' && w.visual.epochs && w.visual.epochs[o[0]] && Object.keys(w.visual.epochs[o[0]]).length;
      var b = btn(o[1] + (has ? ' •' : ''), 'seg-btn' + (scope === o[0] ? ' on' : ''), function () { I.prefs.scope = o[0]; savePrefs(); renderTab(); }, o[0] === 'all' ? 'The base look (every epoch unless overridden)' : 'Overrides for ' + o[1] + ' only');
      seg.appendChild(b);
    });
    scopeBar.appendChild(seg);
    body.appendChild(scopeBar);

    if (scope === 'all') {
      var modeRow = el('div', 'mode-row');
      var ms = el('span', 'seg');
      [['procedural', '✏ Procedural (sliders)'], ['sprite', '🖼 Image']].forEach(function (o) {
        ms.appendChild(btn(o[1], 'seg-btn' + (w.visual.mode === o[0] ? ' on' : ''), function () {
          edit('visual.mode', o[0], { rerender: true, coalesce: false });
          if (o[0] === 'procedural' && !w.visual.procedural) edit('visual.procedural', { archetype: 'crate', params: {}, palette: {}, seed: w.id }, { rerender: true, coalesce: false });
        }));
      });
      modeRow.appendChild(ms);
      body.appendChild(modeRow);
      if (w.visual.mode === 'procedural') renderProcedural(body, 'visual.procedural', null);
      else renderSpriteSlots(body, null);
      body.appendChild(group('Cardboard & motion', [
        fSelect('Form', 'visual.form', [['standee', 'Standee (one card on a slotted foot)'], ['slotted', 'Slotted (cards crossing)'], ['stacked', 'Stacked (parallel layers)']], { rerender: true }),
        w.visual.form === 'standee' ? null : fPair('Cards', 'visual.cards', { min: 1, max: 4, step: 1, int: true }),
        fRange('Flex (bends in the wind)', 'visual.flex', { min: 0, max: 1, step: 0.01, hint: '0 = rigid (crates), 0.3 = cloth / signs, 0.8 = grass' }),
        fRange('Rigid base share', 'visual.trunk', { min: 0, max: 1, step: 0.01, hint: 'Part above this share of the height bends' }),
        fCheck('May be mirrored (no text / handed details)', 'visual.flip'),
      ]));
      return;
    }
    // ---- epoch scope
    var ovPath = 'visual.epochs.' + scope;
    var ov = w.visual.epochs && w.visual.epochs[scope];
    var kind = !ov || !Object.keys(ov).length ? 'base' : ov.mode === 'sprite' ? 'sprite' : 'procedural';
    var row = el('div', 'mode-row');
    var s2 = el('span', 'seg');
    [['base', 'Same as base'], ['procedural', '✏ Tweak'], ['sprite', '🖼 Own image']].forEach(function (o) {
      s2.appendChild(btn(o[1], 'seg-btn' + (kind === o[0] ? ' on' : ''), function () {
        if (o[0] === 'base') edit(ovPath, undefined, { rerender: true, coalesce: false });
        else if (o[0] === 'procedural') edit(ovPath, function (x) { x.visual.epochs = x.visual.epochs || {}; var cur = x.visual.epochs[scope] || {}; delete cur.mode; cur.procedural = cur.procedural || {}; x.visual.epochs[scope] = cur; }, { rerender: true, coalesce: false });
        else edit(ovPath, function (x) { x.visual.epochs = x.visual.epochs || {}; var cur = x.visual.epochs[scope] || {}; cur.mode = 'sprite'; x.visual.epochs[scope] = cur; }, { rerender: true, coalesce: false });
      }));
    });
    row.appendChild(s2);
    body.appendChild(row);
    var listed = (w.placement && w.placement.epochs || []).indexOf(scope) >= 0;
    if (!listed) body.appendChild(note(epochName(scope) + ' is not in this item\'s placement epochs, so it never appears there (no art needed).', 'warn'));
    if (kind === 'base') {
      body.appendChild(note('Uses the base look. Procedural items still follow the epoch automatically (' + E.placeableEpochArtNote(scope, I.refs).split(' — ')[1] + ')'));
      if (w.visual.mode === 'procedural') renderProcedural(body, ovPath + '.procedural', scope, true);
    } else if (kind === 'procedural') renderProcedural(body, ovPath + '.procedural', scope);
    else renderSpriteSlots(body, scope);
  }

  /** Procedural controls. path = the procedural block being edited (base or epoch override); epoch = null for base. */
  function renderProcedural(body, path, epoch, readOnly) {
    var w = I.work;
    var look = E.resolvePlaceableLook(w, epoch || I.view.epoch, '');
    var block = getPath(w, path) || {};
    var baseArch = w.visual.procedural ? w.visual.procedural.archetype : '';
    var archId = block.archetype || baseArch;
    var spec = E.placeableArchetype(archId);
    var nodes = [];
    if (!readOnly) {
      nodes.push(fSelect('Archetype', path + '.archetype', archetypeOptions(!!epoch), {
        optional: !!epoch,
        set: function (v) {
          if (!epoch) {
            edit(path, function (x) {
              var p = getPath(x, path) || {};
              p.archetype = v;
              p.params = E.placeableParams(v, {});
              setPath(x, path, p);
            }, { rerender: true, coalesce: false });
          } else edit(path + '.archetype', v || undefined, { rerender: true, coalesce: false });
        },
      }));
      if (epoch) {
        nodes.push(fSelect('Style', path + '.style', [['', 'Auto (' + epochName(epoch) + ')']].concat(E.placeableStyles().map(function (s) { return [s, 'Draw as ' + epochName(s)]; })), { optional: true, rerender: true }));
      }
    }
    if (spec && !epoch) {
      var def = btn('Use its default size & motion', 'ghost small', function () {
        edit('size', function (x) {
          x.size = { height: spec.size.height.slice(), width: spec.size.width };
          x.visual.form = spec.visual.form === 'slotted' || spec.visual.form === 'stacked' ? spec.visual.form : 'standee';
          x.visual.cards = spec.visual.cards.slice(); x.visual.flex = spec.visual.flex; x.visual.trunk = spec.visual.trunk;
          if (x.footprint) x.footprint = { w: spec.footprint.w, d: spec.footprint.d, blocksMovement: spec.footprint.blocksMovement };
          if (x.sideView) x.sideView = { w: spec.sideView.w, h: spec.sideView.h, mount: spec.sideView.mount };
        }, { rerender: true, coalesce: false });
      }, spec.label + ': ' + spec.size.height.join('–') + ' u tall, ' + spec.size.width + ' u wide');
      nodes.push(def);
    }
    if (spec) nodes.push(el('div', 'muted arch-desc', spec.description + (spec.states.length ? ' Draws states: ' + spec.states.join(', ') + '.' : '')));
    body.appendChild(group(readOnly ? 'Automatic ' + epochName(epoch) + ' look' : 'Shape', nodes));
    if (!spec) { body.appendChild(note('Unknown archetype "' + archId + '".', 'err')); return; }
    if (readOnly) return;
    // params
    var pnodes = [];
    spec.params.forEach(function (p) {
      var pPath = path + '.params.' + p.id;
      var own = block.params && block.params[p.id] !== undefined;
      var eff = look.params[p.id];
      var reset = epoch && own ? function () { edit(pPath, undefined, { rerender: true, coalesce: false }); } : null;
      var label = p.label + (epoch && !own ? ' · base' : '');
      if (p.type === 'bool') pnodes.push(fCheck(label, pPath, { get: function () { return eff; }, set: function (v) { edit(pPath, v, { rerender: !!epoch }); } }));
      else if (p.type === 'select') pnodes.push(fSelect(label, pPath, p.options.map(function (x) { return [x, titleCase(x)]; }), { get: function () { return eff; }, set: function (v) { edit(pPath, v, { rerender: !!epoch }); } }));
      else pnodes.push(fRange(label, pPath, { min: p.min, max: p.max, step: p.step || (p.type === 'int' ? 1 : 0.01), int: p.type === 'int', get: function () { return eff; }, set: function (v) { edit(pPath, v); }, auto: epoch && !own, reset: reset }));
    });
    var dice = btn('🎲 Surprise me', 'ghost small', function () {
      edit(path + '.params', function (x) {
        var ps = {};
        spec.params.forEach(function (p) {
          if (p.type === 'bool') ps[p.id] = Math.random() < 0.5;
          else if (p.type === 'select') ps[p.id] = p.options[Math.floor(Math.random() * p.options.length)];
          else { var v = p.min + Math.random() * (p.max - p.min); ps[p.id] = p.type === 'int' ? Math.round(v) : Math.round(v / (p.step || 0.01)) * (p.step || 0.01); }
        });
        var cur = getPath(x, path) || {};
        cur.params = ps;
        if (!epoch) cur.seed = (x.id + '_' + Math.random().toString(36).slice(2, 6));
        setPath(x, path, cur);
      }, { rerender: true, coalesce: false });
    }, 'Random settings (undo with Ctrl+Z)');
    body.appendChild(group('Settings', pnodes, { action: dice }));
    // palette
    var cnodes = [];
    var style = look.style;
    ROLES.forEach(function (r) {
      var cPath = path + '.palette.' + r[0];
      var own = block.palette && block.palette[r[0]];
      var effective = look.palette ? look.palette[ROLE_TO_PALETTE[r[0]]] : '#888888';
      var wrap = fieldWrap(r[1] + (own ? '' : ' · auto'), cPath, 'field-color');
      var row = el('div', 'field-row');
      var c = el('input'); c.type = 'color'; c.value = String(own || effective).toLowerCase();
      if (!own) c.classList.add('auto');
      var hex = el('input', 'num hex'); hex.value = String(own || effective).toUpperCase();
      c.addEventListener('input', function () { hex.value = c.value.toUpperCase(); c.classList.remove('auto'); edit(cPath, hex.value); });
      hex.addEventListener('input', function () { if (E.isHexColor(hex.value) && hex.value.length === 7) { c.value = hex.value.toLowerCase(); edit(cPath, hex.value.toUpperCase()); } });
      row.appendChild(c); row.appendChild(hex);
      if (own) row.appendChild(btn('auto', 'ghost small', function () { edit(cPath, undefined, { rerender: true, coalesce: false }); }, 'Back to the archetype\'s ' + epochName(style) + ' colour'));
      wrap.appendChild(row);
      cnodes.push(addMsg(wrap));
    });
    body.appendChild(group('Paint (' + (epoch ? epochName(epoch) : 'all epochs') + ')', cnodes));
    if (!epoch) {
      var seedRow = fText('Variation seed', path + '.seed', { hint: 'Procedural details (cracks, goods, flags) follow the seed' });
      seedRow.querySelector('.text').style.width = '60%';
      seedRow.appendChild(btn('🎲', 'ghost icon', function () { edit(path + '.seed', w.id + '_' + Math.random().toString(36).slice(2, 6), { rerender: true, coalesce: false }); }, 'New seed'));
      body.appendChild(group('Details', [seedRow]));
    }
  }

  /** Image slots (base + visual states) for the base look (epoch null) or an epoch override. */
  function renderSpriteSlots(body, epoch) {
    var w = I.work;
    var states = E.placeableStates(w, I.catalogue);
    var initial = E.placeableInitialState(w, I.catalogue);
    var kd = w.interaction ? kindDef(w.interaction.kind) : null;
    var slots = [{ state: '', label: 'Base look' + (initial ? ' (' + initial + ')' : '') }];
    states.forEach(function (s) { if (s !== initial) slots.push({ state: s, label: 'State: ' + s + (kd && !kd.visualStates ? ' (optional)' : '') }); });
    var nodes = [];
    slots.forEach(function (slot) {
      var basePath = epoch ? 'visual.epochs.' + epoch : 'visual';
      var path = slot.state ? basePath + '.stateSprites.' + slot.state : basePath + '.sprite';
      var cur = getPath(w, path);
      var row = el('div', 'slot-row field');
      row.dataset.path = path;
      var th = el('div', 'slot-thumb');
      if (cur) {
        var img = el('img');
        img.src = '/api/sprite?path=' + encodeURIComponent(cur + '.png') + '&v=' + I.artVersion;
        img.alt = cur;
        img.onerror = function () { th.classList.add('missing'); th.textContent = 'missing'; };
        th.appendChild(img);
      } else th.textContent = epoch ? 'base' : 'none';
      row.appendChild(th);
      var mid = el('div', 'slot-main');
      mid.appendChild(el('div', 'slot-label', slot.label));
      mid.appendChild(el('code', 'slot-path', cur ? cur + '.png' : epoch ? '(uses the base image)' : '(no image yet)'));
      var acts = el('div', 'slot-acts');
      acts.appendChild(btn('Import image…', 'ghost small', function () { openImportDialog({ tab: 'image', targetId: w.id, slot: { epoch: epoch || undefined, state: slot.state || undefined } }); }));
      acts.appendChild(btn('Request art…', 'ghost small', function () { I.prefs.tab = 'prompts'; I.prompt.kind = 'art'; I.prompt.slot = (epoch || I.view.epoch) + ':' + (slot.state || ''); I.prompt.edited = false; savePrefs(); renderTabsBar(); renderTab(); }));
      if (cur) acts.appendChild(btn('✕', 'ghost small', function () { edit(path, undefined, { rerender: true, coalesce: false }); }, 'Remove this image from the item (the file stays)'));
      mid.appendChild(acts);
      row.appendChild(mid);
      row.appendChild(el('div', 'field-msg'));
      nodes.push(row);
    });
    body.appendChild(group(epoch ? epochName(epoch) + ' images' : 'Images', nodes));
    if (!epoch && w.visual.procedural) body.appendChild(note('The procedural design (' + (E.placeableArchetype(w.visual.procedural.archetype) || { label: w.visual.procedural.archetype }).label + ') is kept — switch back to Procedural any time, or use it as the art reference in Prompts.'));
  }

  // ---- Size & identity

  function renderSizeTab(body) {
    var w = I.work;
    var nameRow = fText('Name', 'name');
    var idRow = el('div', 'field');
    var idHead = el('div', 'field-head');
    idHead.appendChild(el('label', null, 'Id (file name)'));
    idRow.appendChild(idHead);
    var idLine = el('div', 'field-row');
    idLine.appendChild(el('code', 'id-code', w.id));
    idLine.appendChild(btn('Rename…', 'ghost small', function () { itemAction('rename'); }));
    idRow.appendChild(idLine);
    var contexts = catalogueList('contexts').map(function (c) { return [c.id, c.label, !c.enabled, c.description + (c.enabled ? '' : ' (planned)')]; });
    body.appendChild(group('Identity', [
      nameRow, idRow,
      fSelect('Category', 'category', catalogueList('categories').map(function (c) { return [c.id, (c.icon ? c.icon + ' ' : '') + c.label]; })),
      fChips('Contexts', 'contexts', contexts, { hint: 'Where the item can be placed' }),
      fList('Tags', 'tags'),
      fText('Description', 'description', { area: true, rows: 3, placeholder: 'What it is and why it is there (prompts and tooltips use this)' }),
      fText('Notes', 'notes', { area: true, rows: 2, placeholder: 'Internal notes (optional)' }),
    ]));
    body.appendChild(group('Size (world units · player = 2.4)', [
      fPair('Height', 'size.height', { min: 0.05, max: 30, step: 0.05, unit: 'u' }),
      fRange('Width', 'size.width', { min: 0.1, max: 12, step: 0.05 }),
    ]));
    var ctx = w.contexts || [];
    if (ctx.indexOf('world') >= 0) {
      if (!w.footprint) body.appendChild(btn('+ Grid footprint', 'ghost', function () { edit('footprint', { w: 1, d: 1, blocksMovement: true }, { rerender: true, coalesce: false }); }));
      else body.appendChild(group('Stage grid footprint (in-world, bricks)', [
        fNumber('Width (w)', 'footprint.w', { min: 1, max: 8, int: true, unit: 'bricks' }),
        fNumber('Depth (d)', 'footprint.d', { min: 1, max: 8, int: true, unit: 'bricks' }),
        fCheck('Blocks movement', 'footprint.blocksMovement'),
      ]));
    }
    if (ctx.indexOf('town') >= 0) {
      if (!w.sideView) body.appendChild(btn('+ Side-view size', 'ghost', function () { edit('sideView', { w: 1, h: 1, mount: 'ground' }, { rerender: true, coalesce: false }); }));
      else body.appendChild(group('Town side view (in-town, bricks = ' + (I.catalogue.brickUnits || 1.2) + ' u)', [
        fNumber('Width (w)', 'sideView.w', { min: 1, max: 12, int: true, unit: 'bricks' }),
        fNumber('Height (h)', 'sideView.h', { min: 1, max: 12, int: true, unit: 'bricks' }),
        fSelect('Mount', 'sideView.mount', catalogueList('mounts').map(function (m) { return [m.id, m.label]; })),
      ]));
    }
  }

  // ---- Placement

  function renderPlacementTab(body) {
    var w = I.work;
    var pl = w.placement || {};
    body.appendChild(group('When & where', [
      fChips('Epochs it appears in', 'placement.epochs', (I.refs.epochs || []).map(function (e) { return [e.id, e.name]; }), { hint: 'Art is only required for these epochs' }),
    ]));
    var any = pl.biomes === 'any';
    var bnodes = [fCheck('Any biome', 'placement.biomes', { get: function () { return any; }, set: function (v) {
      edit('placement.biomes', v ? 'any' : (function () { var o = {}; (I.refs.biomes || []).forEach(function (b) { o[b.id] = 1; }); return o; })(), { rerender: true, coalesce: false });
    } })];
    if (!any) (I.refs.biomes || []).forEach(function (b) {
      bnodes.push(fRange(b.name + ' weight', 'placement.biomes.' + b.id, { min: 0, max: 3, step: 0.05, fallback: 0, hint: '0 = never in this biome' }));
    });
    body.appendChild(group('Biomes', bnodes));
    body.appendChild(group('How often', [fRange('Frequency', 'placement.frequency', { min: 0, max: 1, step: 0.01, hint: 'Relative weight among the items that fit a spot' })]));
    var ctx = w.contexts || [];
    if (ctx.indexOf('world') >= 0) body.appendChild(group('In the wild (stage bands)', [
      fChips('Bands', 'placement.bands', BANDS),
      fPair('Cluster (copies together)', 'placement.cluster', { min: 1, max: 8, step: 1, int: true }),
      fRange('Spacing between copies', 'placement.spacing', { min: 0, max: 12, step: 0.1 }),
      fNumber('Max per stage (0 = no limit)', 'placement.maxPerStage', { min: 0, max: 99, int: true }),
    ]));
    if (ctx.indexOf('town') >= 0) body.appendChild(group('In towns (slots)', [
      fChips('Town slots', 'placement.town.slots', catalogueList('townSlots').map(function (s) { return [s.id, s.label, false, s.description]; })),
    ]));
    body.appendChild(group('Neighbours', [
      fChips('Likes to be near', 'placement.near', catalogueList('nearTags').map(function (t) { return [t.id, t.label]; })),
      fChips('Keeps away from', 'placement.avoid', catalogueList('avoidTags').map(function (t) { return [t.id, t.label]; })),
    ]));
    var when = pl.when;
    var wnodes = [fCheck('Only while scenario flags hold', 'placement.when', { get: function () { return !!when; }, set: function (v) { edit('placement.when', v ? { flags: [], notFlags: [] } : undefined, { rerender: true, coalesce: false }); } })];
    if (when) {
      wnodes.push(fList('All of these flags are set', 'placement.when.flags', { list: 'itemsFlagList', placeholder: 'e.g. oasis_sand_choked' }));
      wnodes.push(fList('…and none of these', 'placement.when.notFlags', { list: 'itemsFlagList' }));
      wnodes.push(el('div', 'muted', 'Flags come from scenarios, towns, monuments and stage triggers (' + (I.refs.flags || []).length + ' known).'));
    }
    body.appendChild(group('Scenario condition', wnodes));
    body.appendChild(flagDatalist());
  }

  function flagDatalist() {
    var dl = el('datalist');
    dl.id = 'itemsFlagList';
    (I.refs.flags || []).forEach(function (f) { dl.appendChild(new Option(f, f)); });
    return dl;
  }

  // ---- Interaction

  function refOptions(ref) {
    var list = (I.refs && I.refs[ref]) || [];
    return [['', '—']].concat(list.map(function (r) { return [r.id, r.name && r.name !== r.id ? r.id + ' — ' + r.name : r.id]; }));
  }

  function renderInteractionTab(body) {
    var w = I.work;
    var cur = w.interaction ? w.interaction.kind : '';
    var grid = el('div', 'kind-grid');
    var none = btn('∅ None', 'kind-card' + (!cur ? ' on' : ''), function () { edit('interaction', null, { rerender: true, coalesce: false }); }, 'Decoration only');
    none.dataset.kind = '';
    grid.appendChild(none);
    catalogueList('interactionKinds').forEach(function (k) {
      var b = btn((k.icon ? k.icon + ' ' : '') + k.label, 'kind-card' + (cur === k.id ? ' on' : ''), function () {
        if (cur === k.id) return;
        var params = {};
        Object.keys(k.params || {}).forEach(function (pid) { if (k.params[pid].default !== undefined) params[pid] = k.params[pid].default; });
        edit('interaction', { kind: k.id, params: params }, { rerender: true, coalesce: false });
      }, k.description);
      b.dataset.kind = k.id;
      grid.appendChild(b);
    });
    body.appendChild(group('What the player can do with it', [grid]));
    if (!cur) { body.appendChild(note('Decoration only: it stands, bends in the wind and respects its footprint.')); return; }
    var k = kindDef(cur);
    if (!k) { body.appendChild(note('Unknown interaction kind "' + cur + '".', 'err')); return; }
    var info = el('div', 'kind-info');
    info.appendChild(el('p', null, k.description));
    var facts = [];
    if (k.states && k.states.length) facts.push('States: ' + k.states.join(' → ') + (k.visualStates ? ' (each needs its own look)' : ''));
    if (k.animation) facts.push('Player animation: ' + k.animation);
    var h = k.handoff || {};
    var known = [h.hotspot && 'hot spot “' + h.hotspot + '”', h.prefab && 'puzzle prefab “' + h.prefab + '”', h.puppetProp && 'puppet prop “' + h.puppetProp + '”', h.townSpot && 'town spot “' + h.townSpot + '”'].filter(Boolean);
    if (known.length) facts.push('The game already has: ' + known.join(', '));
    if (k.oneShot) facts.push('One-shot per loop');
    facts.forEach(function (f) { info.appendChild(el('div', 'muted', '• ' + f)); });
    body.appendChild(info);
    var pnodes = [];
    Object.keys(k.params || {}).forEach(function (pid) {
      var spec = k.params[pid];
      var path = 'interaction.params.' + pid;
      var label = (spec.label || pid) + (spec.required ? ' *' : '');
      if (spec.type === 'bool') pnodes.push(fCheck(label, path, { hint: spec.hint, rerender: true }));
      else if (spec.type === 'int' || spec.type === 'number') pnodes.push(fNumber(label, path, { min: spec.min, max: spec.max, int: spec.type === 'int', hint: spec.hint }));
      else if (spec.type === 'enum') pnodes.push(fSelect(label, path, spec.options.map(function (o) { return [o, titleCase(o)]; }), { hint: spec.hint, rerender: true }));
      else if (spec.type === 'ref') pnodes.push(fSelect(label, path, refOptions(spec.ref), { optional: true, hint: spec.hint }));
      else if (spec.type === 'flag') pnodes.push(fText(label, path, { list: 'itemsFlagList', hint: spec.hint, placeholder: spec.hint || '' }));
      else pnodes.push(fText(label, path, { area: spec.type === 'text', rows: 2, hint: spec.hint, placeholder: spec.hint || '' }));
      if (spec.hint && spec.type !== 'text' && spec.type !== 'flag' && spec.type !== 'string') pnodes[pnodes.length - 1].appendChild(el('div', 'muted hint', spec.hint));
    });
    if (pnodes.length) body.appendChild(group('Settings', pnodes));
    if (k.states && k.states.length) body.appendChild(group('State', [fSelect('Starts as', 'interaction.initialState', [['', k.states[0] + ' (first)']].concat(k.states.map(function (s) { return [s, s]; })), { optional: true })]));
    var tr = w.interaction.trigger;
    var tnodes = [];
    if (!tr) tnodes.push(btn('+ Add trigger (event / flags / note)', 'ghost', function () { edit('interaction.trigger', { setsFlags: [] }, { rerender: true, coalesce: false }); }));
    else {
      tnodes.push(fSelect('Fires event', 'interaction.trigger.eventId', refOptions('events'), { optional: true }));
      tnodes.push(fList('Sets flags', 'interaction.trigger.setsFlags', { list: 'itemsFlagList', placeholder: 'e.g. lever:pulled' }));
      tnodes.push(fText('Note (game-defined behaviour)', 'interaction.trigger.note', { area: true, rows: 2 }));
      tnodes.push(btn('Remove trigger', 'ghost small danger', function () { edit('interaction.trigger', undefined, { rerender: true, coalesce: false }); }));
    }
    body.appendChild(group('Trigger' + (k.needsTrigger ? ' (required)' : ' (optional)'), tnodes));
    if (k.visualStates && k.states && k.states.length) {
      var arch = w.visual.procedural ? E.placeableArchetype(w.visual.procedural.archetype) : null;
      var drawn = arch ? k.states.filter(function (s) { return arch.states.indexOf(s) >= 0; }) : [];
      var missing = k.states.filter(function (s) { return drawn.indexOf(s) < 0; });
      body.appendChild(note(w.visual.mode === 'procedural' && arch
        ? arch.label + ' draws: ' + (drawn.join(', ') || 'no states') + (missing.length ? '. Needs images for: ' + missing.join(', ') + ' (Look → Image, or request art).' : '.')
        : 'Each state needs its own image (Look → Image, or request art).', missing.length ? 'warn' : ''));
    }
    body.appendChild(flagDatalist());
  }

  // ---- Prompts

  function artSlotOptions() {
    var comp = I.completeness;
    var out = [['', 'All missing art' + (comp ? ' (' + comp.checks.filter(function (c) { return c.kind === 'art' && !c.ok; }).length + ')' : '')]];
    E.placeableArtSlots(I.work, I.catalogue).forEach(function (s) {
      var has = E.placeableSlotHasArt(I.work, s, I.refs);
      out.push([s.epoch + ':' + (s.state || ''), (has.ok ? '✓ ' : '✗ ') + (s.state ? s.state : 'base') + ' · ' + epochName(s.epoch)]);
    });
    return out;
  }

  function parseSlotKey(key) {
    if (!key) return null;
    var parts = String(key).split(':');
    return { epoch: parts[0] || undefined, state: parts[1] || undefined };
  }

  function buildPrompt() {
    var P = I.prompt;
    if (!I.work) return '';
    if (P.kind === 'art') {
      var slot = parseSlotKey(P.slot);
      return E.placeableArtPrompt(I.work, I.catalogue, I.refs, { slots: slot ? [{ epoch: slot.epoch, state: slot.state }] : undefined, single: !!slot, hasReference: P.reference && hasProcedural(), pixelHeight: P.pixelHeight || 768 });
    }
    if (P.kind === 'data') return E.placeableDataPrompt(I.work, I.catalogue, I.refs, { notes: P.notes });
    return E.placeableUnityPrompt(I.work, I.catalogue, I.refs);
  }

  function hasProcedural() { return !!(I.work && I.work.visual && I.work.visual.procedural && E.placeableArchetype(I.work.visual.procedural.archetype)); }

  /** The procedural render of the item for a slot, as a PNG data URL (reference image for image agents). */
  function referenceDataUrl(slot) {
    if (!hasProcedural()) return null;
    var copy = clone(I.work);
    copy.visual.mode = 'procedural';
    if (copy.visual.epochs && slot && slot.epoch && copy.visual.epochs[slot.epoch]) delete copy.visual.epochs[slot.epoch].mode;
    var look = E.resolvePlaceableLook(copy, (slot && slot.epoch) || I.view.epoch, (slot && slot.state) || '');
    var h = 512, w = Math.max(64, Math.round(h * look.aspect));
    var c = preview.renderPlaceable(copy, w + 16, h + 16, { epoch: (slot && slot.epoch) || I.view.epoch, state: (slot && slot.state) || '', pad: 8 });
    var out = document.createElement('canvas');
    out.width = c.width; out.height = c.height;
    var g = out.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, out.width, out.height);
    g.drawImage(c, 0, 0);
    return out.toDataURL('image/png');
  }

  function renderPromptsTab(body) {
    var P = I.prompt;
    var w = I.work;
    var kindBar = el('div', 'mode-row');
    var seg = el('span', 'seg');
    [['art', '🎨 Art'], ['data', '🧾 Data (JSON)'], ['unity', '🛠 Unity']].forEach(function (o) {
      seg.appendChild(btn(o[1], 'seg-btn' + (P.kind === o[0] ? ' on' : ''), function () { P.kind = o[0]; P.edited = false; P.result = null; renderTab(); }));
    });
    kindBar.appendChild(seg);
    kindBar.appendChild(btn('✉ Batch prompt…', 'ghost small', openBatchDialog, 'Ask for a set of new items that dress a town, monument or biome'));
    body.appendChild(kindBar);
    var what = {
      art: 'For an image agent or artist: the style guide, exact sizes, colours and file names for the art this item still needs. Gemini returns an image you can drop straight into a slot.',
      data: 'For an LLM agent: the item JSON, the rules and every valid id. It answers with a JSON bundle that goes straight into Import.',
      unity: 'For a coding agent in the Unity project: the prefab and the interaction handler this item needs.',
    }[P.kind];
    body.appendChild(el('p', 'muted prompt-what', what));
    var missing = I.completeness ? I.completeness.checks.filter(function (c) { return !c.ok && (P.kind === 'art' ? c.kind === 'art' : P.kind === 'unity' ? c.kind === 'unity' : c.kind === 'data'); }) : [];
    var mbox = el('div', 'missing-box');
    mbox.appendChild(el('b', null, missing.length ? 'Still missing (' + missing.length + ')' : 'Nothing missing for this kind'));
    missing.slice(0, 8).forEach(function (m) { mbox.appendChild(el('div', 'muted', '✗ ' + m.label + (m.detail ? ' — ' + m.detail : ''))); });
    body.appendChild(mbox);
    var opts = [];
    if (P.kind === 'art') {
      opts.push(selectInline('Target', artSlotOptions(), P.slot || '', function (v) { P.slot = v; P.edited = false; renderTab(); }));
      opts.push(selectInline('Size', [['512', '512 px tall'], ['768', '768 px tall'], ['1024', '1024 px tall']], String(P.pixelHeight || 768), function (v) { P.pixelHeight = Number(v); P.edited = false; renderTab(); }));
      if (hasProcedural()) {
        var lab = el('label', 'tb-check');
        var cb = el('input'); cb.type = 'checkbox'; cb.checked = !!P.reference;
        cb.addEventListener('change', function () { P.reference = cb.checked; P.edited = false; renderTab(); });
        lab.appendChild(cb); lab.appendChild(document.createTextNode(' Attach the procedural render as a reference'));
        opts.push(lab);
      }
    }
    if (P.kind === 'data') {
      var nt = el('textarea', 'text area');
      nt.rows = 2; nt.placeholder = 'Notes for the agent (optional): what to focus on…';
      nt.value = P.notes || '';
      nt.addEventListener('input', function () { P.notes = nt.value; if (!P.edited) { P.text = buildPrompt(); var ta = $('promptText'); if (ta) ta.value = P.text; } });
      opts.push(nt);
    }
    if (opts.length) { var ob = el('div', 'prompt-opts'); opts.forEach(function (o) { ob.appendChild(o); }); body.appendChild(ob); }
    if (!P.edited) P.text = buildPrompt();
    var promptHead = el('div', 'prompt-head');
    promptHead.appendChild(el('b', null, 'Full prompt'));
    var editedChip = el('span', 'chip' + (P.edited ? ' dirty' : ''), P.edited ? '● edited' : 'generated');
    editedChip.id = 'promptEditedChip';
    promptHead.appendChild(editedChip);
    promptHead.appendChild(el('span', 'muted', P.text.length + ' chars'));
    promptHead.appendChild(btn('↻ Regenerate', 'ghost small', function () { P.edited = false; renderTab(); }, 'Rebuild the prompt from the item (drops your edits)'));
    body.appendChild(promptHead);
    var ta = el('textarea', 'prompt-text');
    ta.id = 'promptText';
    ta.spellcheck = false;
    ta.value = P.text;
    ta.addEventListener('input', function () {
      P.text = ta.value;
      if (!P.edited) { P.edited = true; var chip = $('promptEditedChip'); if (chip) { chip.textContent = '● edited'; chip.className = 'chip dirty'; } }
    });
    body.appendChild(ta);
    var acts = el('div', 'prompt-actions');
    acts.appendChild(btn('📋 Copy', '', function () { copyPrompt(); }, 'Copy the prompt and log it as an open request'));
    acts.appendChild(btn('⤓ Download .md', 'ghost', function () { downloadPrompt(); }));
    var send = btn('✨ Send to Gemini', 'ghost gemini', function () { sendPrompt(); }, 'Uses your own Gemini API key (stored only in this browser)');
    send.id = 'sendGeminiBtn';
    send.disabled = P.busy;
    if (P.busy) send.textContent = 'Waiting for Gemini…';
    acts.appendChild(send);
    body.appendChild(acts);
    body.appendChild(renderAiSettings());
    if (P.result && P.result.kind === P.kind) body.appendChild(renderPromptResult(P.result));
    body.appendChild(renderRequests());
  }

  function selectInline(label, options, value, onChange) {
    var wrap = el('label', 'tb-label');
    wrap.appendChild(document.createTextNode(label + ' '));
    var s = el('select');
    options.forEach(function (o) { s.appendChild(new Option(o[1], o[0])); });
    s.value = value;
    s.addEventListener('change', function () { onChange(s.value); });
    wrap.appendChild(s);
    return wrap;
  }

  function renderAiSettings() {
    var st = AI.status();
    var d = el('details', 'ai-settings');
    d.id = 'aiSettings';
    if (!st.hasKey || I.prompt.openSettings) d.open = true;
    var sum = el('summary');
    sum.appendChild(el('b', null, 'Gemini settings '));
    var chip = el('span', 'chip ai-' + st.state, st.state === 'none' ? 'no key' : st.state === 'verified' ? '✓ key verified' : st.state === 'invalid' ? '✗ key rejected' : 'key saved (' + st.masked + ')');
    chip.id = 'aiKeyChip';
    sum.appendChild(chip);
    d.appendChild(sum);
    d.appendChild(el('p', 'muted', 'Your Google AI (Gemini) API key is stored only in this browser and sent only to Google — never to the studio server or into data/. Every send asks first, because it spends your credits.'));
    var row = el('div', 'field-row');
    var inp = el('input', 'text');
    inp.type = 'password';
    inp.id = 'aiKeyInput';
    inp.placeholder = st.hasKey ? 'Saved: ' + st.masked + ' — paste a new key to replace it' : 'Paste your API key (AIza…)';
    inp.autocomplete = 'off';
    row.appendChild(inp);
    row.appendChild(btn('Save key', '', function () {
      var k = inp.value.trim();
      if (!k) { toast('Paste a key first.', 'error'); return; }
      AI.setKey(k);
      I.prompt.openSettings = true;
      toast(/^AIza[0-9A-Za-z\-_]{30,}$/.test(k) ? 'Key saved in this browser.' : 'Key saved — it does not look like a Google AI key (AIza…), check it.', /^AIza/.test(k) ? 'ok' : '');
      renderTab();
    }));
    d.appendChild(row);
    var row2 = el('div', 'field-row');
    var verify = btn('Verify (free)', 'ghost small', function () {
      verify.disabled = true; verify.textContent = 'Checking…';
      AI.verify().then(function (m) { toast('Key works — ' + m.imageModels.length + ' image and ' + m.textModels.length + ' text models.', 'ok'); })
        .catch(function (err) { toast(err.message, 'error'); })
        .then(function () { I.prompt.openSettings = true; renderTab(); });
    }, 'Lists the models your key can use (costs nothing)');
    verify.disabled = !st.hasKey;
    row2.appendChild(verify);
    var forget = btn('Forget key', 'ghost small danger', function () { AI.forget(); I.prompt.openSettings = true; renderTab(); });
    forget.disabled = !st.hasKey;
    row2.appendChild(forget);
    row2.appendChild(el('a', 'muted link', 'Get a key ↗')).href = 'https://aistudio.google.com/apikey';
    row2.lastChild.target = '_blank';
    row2.lastChild.rel = 'noopener';
    d.appendChild(row2);
    var row3 = el('div', 'field-row models');
    row3.appendChild(selectInline('Image model', st.imageModels.map(function (m) { return [m, m]; }), st.imageModel, function (v) { AI.setModels(v, null); }));
    row3.appendChild(selectInline('Text model', st.textModels.map(function (m) { return [m, m]; }), st.textModel, function (v) { AI.setModels(null, v); }));
    d.appendChild(row3);
    d.addEventListener('toggle', function () { I.prompt.openSettings = d.open; });
    return d;
  }

  async function logRequest(via) {
    if (!I.work) return null;
    var P = I.prompt;
    try {
      var out = await api('POST', '/api/placeables/' + encodeURIComponent(I.selected) + '/requests', {
        kind: P.kind, prompt: P.text, via: via, missing: E.placeableRequestMissing(I.work, I.catalogue, I.refs, P.kind),
      });
      // keep local edits: only take the new request list from the server copy
      I.items[I.selected] = Object.assign(clone(I.items[I.selected]), { requests: out.item.requests });
      var base = JSON.parse(I.baseline);
      base.requests = out.item.requests;
      I.baseline = JSON.stringify(base);
      I.work.requests = clone(out.item.requests);
      validateWork();
      refreshItem(I.selected).then(renderLibraryList);
      return out.request;
    } catch (err) {
      toast('Could not log the request: ' + err.message, 'error');
      return null;
    }
  }

  /** Copies the prompt (clipboard API when allowed, else the textarea fallback) and logs an open request. */
  function copyPrompt() {
    var text = I.prompt.text;
    var copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) { navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); }); copied = true; }
    } catch (e) { copied = false; }
    if (!copied) fallbackCopy(text);
    toast('Prompt copied — logged as an open ' + I.prompt.kind + ' request.', 'ok');
    logRequest('copy').then(function () { renderTab(); renderHeader(); });
  }
  function fallbackCopy(text) {
    var ta = el('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    document.body.removeChild(ta);
  }
  function download(name, text, type) {
    var a = el('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/markdown' }));
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function downloadPrompt() {
    download(I.selected + '-' + I.prompt.kind + '-prompt.md', I.prompt.text);
    logRequest('download').then(function () { renderTab(); renderHeader(); });
  }

  async function sendPrompt() {
    var P = I.prompt;
    var st = AI.status();
    if (!st.hasKey) { P.openSettings = true; renderTab(); toast('Add your Gemini API key first (Gemini settings).', 'error'); var k = $('aiKeyInput'); if (k) k.focus(); return; }
    var slot = parseSlotKey(P.slot);
    if (P.kind === 'art' && !slot) {
      var firstMissing = I.completeness.checks.find(function (c) { return c.kind === 'art' && !c.ok; });
      var first = firstMissing ? { epoch: firstMissing.epoch, state: firstMissing.state || undefined } : { epoch: I.view.epoch };
      P.slot = first.epoch + ':' + (first.state || '');
      P.edited = false;
      renderTab();
      toast('Image models draw one picture per request — targeting ' + (first.state || 'base') + ' · ' + epochName(first.epoch) + '. Check the prompt and send again.', '');
      return;
    }
    var model = P.kind === 'art' ? st.imageModel : st.textModel;
    var ok = await confirmBox('Send to Gemini?', 'This sends the ' + P.kind + ' prompt' + (P.kind === 'art' && P.reference && hasProcedural() ? ' and the reference image' : '') + ' from your browser to Google Gemini (model ' + model + ') using YOUR API key, and spends your Google AI credits.', 'Send');
    if (!ok) return;
    P.busy = true; P.result = null; renderTab();
    try {
      if (P.kind === 'art') {
        var images = [];
        if (P.reference && hasProcedural()) { var ref = AI.inlineFromDataUrl(referenceDataUrl(slot)); if (ref) images.push(ref); }
        var out = await AI.generateImage(P.text, images);
        if (!out.images.length) throw new Error(out.blocked ? 'No image (' + out.blocked + '). ' + out.text : 'No image returned. ' + out.text.slice(0, 300));
        P.result = { kind: 'art', slot: slot, images: out.images.map(function (im) { return 'data:' + im.mimeType + ';base64,' + im.data; }), text: out.text, usage: out.usage };
      } else if (P.kind === 'data') {
        var j = await AI.generateJson(P.text);
        P.result = { kind: 'data', text: j.data ? JSON.stringify(j.data, null, 2) : j.text, parsed: !!j.data, usage: j.usage };
      } else {
        var t = await AI.generateText(P.text);
        P.result = { kind: 'unity', text: t.text, usage: t.usage };
      }
      var req = await logRequest('gemini');
      if (P.result && req) P.result.requestId = req.id;
      toast('Gemini answered' + (P.result.usage && P.result.usage.totalTokens ? ' (' + P.result.usage.totalTokens + ' tokens)' : '') + '.', 'ok');
    } catch (err) {
      toast('Gemini: ' + err.message, 'error');
    } finally {
      P.busy = false;
      if (I.prefs.tab === 'prompts') renderTab();
    }
  }

  function renderPromptResult(r) {
    var box = el('div', 'prompt-result');
    box.appendChild(el('b', null, 'Gemini’s answer'));
    if (r.kind === 'art') {
      var grid = el('div', 'result-images');
      r.images.forEach(function (src) {
        var cell = el('div', 'result-cell');
        var img = el('img'); img.src = src; cell.appendChild(img);
        var slotLabel = (r.slot.state || 'base') + ' · ' + epochName(r.slot.epoch);
        var useSlot = r.slot.epoch && r.slot.epoch !== 'all' ? chooseSlotFor(r.slot) : {};
        cell.appendChild(btn('Use as ' + (useSlot.epoch ? slotLabel : (r.slot.state || 'base') + ' (all epochs)'), '', function () {
          importImageCommit({ dataUrl: src, id: I.selected, slot: useSlot, removeBackground: 'auto', requestId: r.requestId }).then(function () { I.prompt.result = null; renderTab(); });
        }, 'Removes the background, trims and saves it into the item (as a draft change you can undo by re-importing)'));
        cell.appendChild(btn('Review cut-out…', 'ghost small', function () { openImportDialog({ tab: 'image', targetId: I.selected, slot: useSlot, dataUrl: src, requestId: r.requestId }); }));
        grid.appendChild(cell);
      });
      box.appendChild(grid);
      if (r.text) box.appendChild(el('div', 'muted', r.text.slice(0, 400)));
    } else {
      var ta = el('textarea', 'prompt-text result');
      ta.value = r.text || '';
      box.appendChild(ta);
      if (r.kind === 'data') {
        box.appendChild(btn('Review & import…', '', function () { openImportDialog({ tab: 'json', text: ta.value, requestId: r.requestId }); }, r.parsed ? '' : 'The answer was not clean JSON — review it first'));
      }
      box.appendChild(btn('📋 Copy answer', 'ghost', function () { fallbackCopy(ta.value); toast('Copied.', 'ok'); }));
    }
    return box;
  }

  /**
   * Where a generated image goes: the base slot applies to all epochs when the item has no per-epoch images yet
   * (one image serves every epoch); otherwise to that epoch only.
   */
  function chooseSlotFor(slot) {
    var v = I.work.visual || {};
    var perEpoch = v.epochs && Object.keys(v.epochs).some(function (e) { return v.epochs[e] && v.epochs[e].mode === 'sprite'; });
    var baseHasImage = v.mode === 'sprite' && v.sprite;
    if (!perEpoch && !baseHasImage) return { state: slot.state || undefined };
    return { epoch: slot.epoch, state: slot.state || undefined };
  }

  function renderRequests() {
    var reqs = (I.work.requests || []).slice().reverse();
    var box = el('div', 'requests');
    box.appendChild(el('div', 'group-title', 'Requests to other agents (' + reqs.length + ')'));
    if (!reqs.length) box.appendChild(el('div', 'muted', 'Copying, downloading or sending a prompt logs a request here. Importing the answer closes it.'));
    reqs.forEach(function (r) {
      var row = el('div', 'req-row ' + r.status);
      row.appendChild(el('span', 'req-kind', r.kind));
      row.appendChild(el('span', 'req-status', r.status === 'open' ? '● open' : '✓ done'));
      row.appendChild(el('span', 'muted', new Date(r.createdAt).toLocaleString() + (r.via ? ' · ' + r.via : '') + (r.missing && r.missing.length ? ' · ' + r.missing.length + ' missing' : '')));
      var acts = el('span', 'req-acts');
      acts.appendChild(btn(r.status === 'open' ? 'Mark done' : 'Reopen', 'ghost small', function () { updateRequest(r.id, { status: r.status === 'open' ? 'done' : 'open' }); }));
      if (r.prompt) acts.appendChild(btn('Prompt', 'ghost small', function () { I.prompt.kind = r.kind === 'batch' ? 'data' : r.kind; I.prompt.text = r.prompt; I.prompt.edited = true; renderTab(); }, 'Load this prompt into the editor'));
      acts.appendChild(btn('✕', 'ghost small', function () { updateRequest(r.id, { delete: true }); }, 'Remove from the log'));
      row.appendChild(acts);
      box.appendChild(row);
    });
    return box;
  }

  async function updateRequest(reqId, patch) {
    try {
      var out = await api('PUT', '/api/placeables/' + encodeURIComponent(I.selected) + '/requests/' + encodeURIComponent(reqId), patch);
      var base = JSON.parse(I.baseline);
      base.requests = out.item.requests;
      I.baseline = JSON.stringify(base);
      I.work.requests = clone(out.item.requests);
      I.items[I.selected] = Object.assign(clone(I.items[I.selected]), { requests: out.item.requests });
      validateWork();
      await refreshItem(I.selected);
      renderLibraryList();
      renderHeader();
      renderTab();
    } catch (err) { toast(err.message, 'error'); }
  }

  // ---- Checks

  function renderChecksTab(body) {
    var w = I.work;
    var comp = I.completeness;
    var v = I.validation;
    var sbox = el('div', 'status-box ' + w.status);
    if (w.status === 'production') {
      sbox.appendChild(el('b', null, '✓ Production ready'));
      sbox.appendChild(el('p', 'muted', 'Exported to the game and used by the world builder. Edits are saved only while it stays valid and complete.'));
      sbox.appendChild(btn('Back to draft', 'ghost', function () { itemAction('demote'); }));
    } else {
      sbox.appendChild(el('b', null, 'Draft'));
      sbox.appendChild(el('p', 'muted', 'Drafts show on the stage (toggle “Drafts”) but are never exported. Mark it production ready when every blocking check passes.'));
      var can = comp && comp.ready && v && v.errors.length === 0;
      var pr = btn('Mark production ready', can ? '' : 'ghost', function () { itemAction('promote'); }, can ? '' : 'Fix the blocking checks first');
      pr.id = 'promoteBtn';
      pr.disabled = !can;
      sbox.appendChild(pr);
      if (!can && comp) sbox.appendChild(el('div', 'muted', comp.missing.length ? 'Missing: ' + comp.missing.join(' · ') : v.errors.length + ' validation error(s)'));
    }
    body.appendChild(sbox);
    var list = el('div', 'check-list');
    (comp ? comp.checks : []).forEach(function (c) {
      var row = el('div', 'check-row ' + (c.ok ? 'ok' : c.blocking ? 'todo' : 'info'));
      row.appendChild(el('span', 'ck', c.ok ? '✓' : c.blocking ? '✗' : '○'));
      var txt = el('span', 'ck-label', c.label);
      row.appendChild(txt);
      row.appendChild(el('span', 'ck-kind', c.kind));
      if (c.detail) row.appendChild(el('div', 'ck-detail muted', c.detail));
      row.title = c.blocking ? 'Blocks production' : 'Nice to have';
      row.addEventListener('click', function () {
        var t = c.kind === 'art' ? 'look' : c.kind === 'unity' ? 'prompts' : tabOfPath(c.path || '');
        if (c.id === 'requests:open') t = 'prompts';
        if (c.kind === 'art' && c.epoch) { I.prefs.scope = 'all'; }
        if (c.kind === 'unity') I.prompt.kind = 'unity';
        I.prefs.tab = t; savePrefs(); renderTabsBar(); renderTab();
      });
      list.appendChild(row);
    });
    body.appendChild(group('Completeness (' + (comp ? comp.done + ' / ' + comp.total : '') + ')', [list]));
    var issues = v ? v.issues.filter(function (i) { return i.severity !== 'info'; }) : [];
    var ilist = el('ul', 'issue-list');
    if (!issues.length) ilist.appendChild(el('li', 'ok', '✓ No validation errors or warnings'));
    issues.forEach(function (i) {
      var li = el('li', i.severity);
      li.appendChild(el('span', 'sev', i.severity === 'error' ? '✖' : '⚠'));
      li.appendChild(el('code', null, i.path || '(root)'));
      li.appendChild(el('span', 'msg', i.message));
      li.addEventListener('click', function () { I.prefs.tab = tabOfPath(i.path); savePrefs(); renderTabsBar(); renderTab(); });
      ilist.appendChild(li);
    });
    body.appendChild(group('Validation', [ilist]));
    var used = I.usage[w.id] || [];
    body.appendChild(group('Used by', [used.length ? el('div', null, used.join(', ')) : el('div', 'muted', 'Not placed in any town layout or dressing list yet.')]));
  }

  // ------------------------------------------------------------------ item actions

  async function itemAction(action) {
    if (!I.work || !action) return;
    var id = I.selected;
    try {
      if (action === 'place') {
        if (preview.placingPlaceable() === id) { preview.startPlacingPlaceable(null); return; }
        preview.startPlacingPlaceable(id);
        status(preview.sceneKind() === 'town' ? 'Click the street to place ' + (I.work.name || id) + ' in ' + I.town.layout.name + ' (Shift-click for several, Esc to stop).' : 'Click the stage floor to stand ' + (I.work.name || id) + ' there (Shift-click for several, Esc to stop).');
        return;
      }
      if (action === 'duplicate') {
        var d = await api('POST', '/api/placeables/' + id + '/duplicate', {});
        await reloadAndSelect(d.item.id);
        toast('Duplicated as ' + d.item.id, 'ok');
        return;
      }
      if (action === 'rename') {
        if (isDirty()) { toast('Save or revert your changes before renaming.', 'error'); return; }
        var newId = await askText('Rename ' + id, 'New id (lowercase letters, digits, _). Town layouts and dressing lists that use it are updated.', id, 'Rename');
        if (!newId || newId === id) return;
        var r = await api('POST', '/api/placeables/' + id + '/rename', { newId: newId });
        await reloadAndSelect(newId);
        if (I.town && r.towns && r.towns.indexOf(I.town.id) >= 0) await selectTown(I.town.id, true);
        toast('Renamed to ' + newId + (r.towns && r.towns.length ? ' (updated ' + r.towns.join(', ') + ')' : ''), 'ok');
        return;
      }
      if (action === 'promote' || action === 'demote') {
        if (isDirty()) {
          var saveFirst = await confirmBox('Unsaved changes', 'Save your changes first?', 'Save');
          if (!saveFirst) return;
          await save();
          if (isDirty()) return;
        }
        var out = await api('POST', '/api/placeables/' + id + '/' + action, {});
        I.items[id] = out.item;
        loadWork(id);
        await refreshItem(id);
        syncPreview();
        renderLibraryList();
        renderInspector();
        toast(action === 'promote' ? I.work.name + ' is production ready.' : I.work.name + ' is a draft again.', 'ok');
        return;
      }
      if (action === 'delete') {
        var used = I.usage[id] || [];
        var ok = await confirmBox('Delete ' + id + '?', 'Deletes placeables/' + id + '.json and its images.' + (used.length ? ' It is still used by ' + used.join(', ') + ' — those references will dangle.' : ''), 'Delete');
        if (!ok) return;
        await api('DELETE', '/api/placeables/' + id + (used.length ? '?force=1' : ''));
        clearDraft();
        delete I.items[id];
        I.selected = null; I.work = null;
        await reload(true);
        renderAll();
        toast('Deleted ' + id, 'ok');
      }
    } catch (err) {
      toast(err.message + (err.details && err.details.errors ? ' — ' + err.details.errors.map(function (e) { return e.message; }).slice(0, 3).join(' · ') : ''), 'error');
      if (action === 'promote') { I.prefs.tab = 'checks'; savePrefs(); renderInspector(); }
    }
  }

  async function reloadAndSelect(id) {
    await reload(true);
    select(id);
    renderLibrary();
    var row = document.querySelector('#itemsList .lib-row[data-id="' + id + '"]');
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  async function importImageCommit(body) {
    try {
      var out = await api('POST', '/api/placeables/import/image?commit=1', body);
      I.artVersion++;
      preview.refreshPlaceableArt();
      var id = out.item.id;
      if (id === I.selected && I.work) {
        // merge the server's visual / size changes into the working copy (other edits stay)
        var keepDirty = isDirty();
        var saved = out.item;
        if (keepDirty) {
          I.work.visual = clone(saved.visual);
          I.work.requests = clone(saved.requests);
          I.baseline = JSON.stringify(saved);
          I.items[id] = saved;
        } else {
          I.items[id] = saved;
          loadWork(id);
        }
      }
      await refreshItem(id, out.item);
      if (id !== I.selected) { I.items[id] = out.item; select(id); }
      validateWork();
      syncPreview();
      renderLibrary();
      renderInspector();
      toast('Image saved to ' + out.sprite + '.png' + (out.stats && out.stats.backgroundRemoved ? ' (background removed)' : ''), 'ok');
      return out;
    } catch (err) {
      toast('Import failed: ' + err.message, 'error');
      throw err;
    }
  }

  // ------------------------------------------------------------------ dialogs

  function openNewDialog() {
    var body = el('div', 'new-dialog');
    var state = { ctx: 'all', archetype: null, name: '', contexts: null };
    var tabs = el('div', 'seg');
    var grid = el('div', 'arch-grid');
    var nameIn = el('input', 'text wide');
    nameIn.placeholder = 'Name';
    var ctxBox = el('div', 'chips');
    function renderCtx() {
      ctxBox.innerHTML = '';
      catalogueList('contexts').forEach(function (c) {
        var on = (state.contexts || []).indexOf(c.id) >= 0;
        ctxBox.appendChild(btn(c.label, 'chip-btn' + (on ? ' on' : '') + (c.enabled ? '' : ' disabled'), function () {
          if (!c.enabled) return;
          var l = (state.contexts || []).slice();
          var i = l.indexOf(c.id);
          if (i >= 0) l.splice(i, 1); else l.push(c.id);
          state.contexts = l; renderCtx();
        }, c.description));
      });
    }
    function renderGrid() {
      grid.innerHTML = '';
      E.placeableArchetypes().forEach(function (a) {
        if (state.ctx !== 'all' && a.contexts.indexOf(state.ctx) < 0) return;
        var card = btn('', 'arch-card' + (state.archetype === a.id ? ' on' : ''), function () {
          state.archetype = a.id;
          if (!nameIn.value || nameIn.dataset.auto === '1') { nameIn.value = a.label; nameIn.dataset.auto = '1'; }
          state.contexts = a.contexts.slice();
          renderGrid(); renderCtx();
        }, a.description);
        card.dataset.archetype = a.id;
        var cv = el('canvas'); cv.width = 84; cv.height = 84;
        var sample = E.createPlaceable({ archetype: a.id }, I.refs);
        var img = preview.renderPlaceable(sample, 84, 84, { pad: 4 });
        cv.getContext('2d').drawImage(img, 0, 0);
        card.appendChild(cv);
        card.appendChild(el('span', 'arch-label', a.label));
        card.appendChild(el('span', 'arch-ctx', a.contexts.join(' · ') + (a.interaction ? ' · ' + a.interaction.kind : '')));
        grid.appendChild(card);
      });
    }
    [['all', 'All'], ['world', 'In-world'], ['town', 'In-town']].forEach(function (o) {
      tabs.appendChild(btn(o[1], 'seg-btn' + (state.ctx === o[0] ? ' on' : ''), function (e) {
        state.ctx = o[0];
        tabs.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.remove('on'); });
        e.currentTarget.classList.add('on');
        renderGrid();
      }));
    });
    nameIn.addEventListener('input', function () { nameIn.dataset.auto = '0'; });
    body.appendChild(el('p', 'muted', 'Pick an archetype, then tune it with sliders in the Look tab. Every archetype draws itself in all three epochs.'));
    body.appendChild(tabs);
    body.appendChild(grid);
    var row = el('div', 'new-row');
    row.appendChild(el('label', 'modal-label', 'Name'));
    row.appendChild(nameIn);
    row.appendChild(el('label', 'modal-label', 'Contexts'));
    row.appendChild(ctxBox);
    body.appendChild(row);
    renderGrid(); renderCtx();
    var m;
    var create = btn('Create draft', '', async function () {
      if (!state.archetype) { toast('Pick an archetype first.', 'error'); return; }
      create.disabled = true;
      try {
        var out = await api('POST', '/api/placeables', { archetype: state.archetype, name: nameIn.value.trim() || undefined, contexts: state.contexts && state.contexts.length ? state.contexts : undefined });
        m.close();
        await reloadAndSelect(out.item.id);
        toast('Created ' + out.item.id + ' (draft)', 'ok');
      } catch (err) { toast(err.message, 'error'); create.disabled = false; }
    });
    create.id = 'newCreateBtn';
    m = modal('New item', body, [btn('From an image…', 'ghost', function () { m.close(); openImportDialog({ tab: 'image' }); }), btn('Cancel', 'ghost', function () { m.close(); }), create], { wide: true });
  }

  /**
   * Import: image (new item or a slot of an existing one), JSON (items / bundles), or an existing foliage cutout /
   * puppet prop. opts: { tab, targetId, slot, dataUrl, text, requestId }.
   */
  function openImportDialog(opts) {
    var o = opts || {};
    var st = { tab: o.tab || 'image', dataUrl: o.dataUrl || null, fileName: '', processed: null, jsonText: o.text || '', review: null, resolutions: {} };
    var body = el('div', 'import-dialog');
    var tabs = el('div', 'seg');
    var pane = el('div', 'import-pane');
    body.appendChild(tabs);
    body.appendChild(pane);
    var m;
    var primary = btn('Import', '', function () { doImport(); });
    primary.id = 'importCommitBtn';
    function setTab(t) { st.tab = t; tabs.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === t); }); render(); }
    [['image', '🖼 Image'], ['json', '🧾 JSON'], ['existing', '♻ From existing']].forEach(function (x) {
      var b = btn(x[1], 'seg-btn', function () { setTab(x[0]); });
      b.dataset.tab = x[0];
      tabs.appendChild(b);
    });

    // --- image
    var target = { mode: o.targetId ? 'existing' : 'new', id: o.targetId || I.selected || '', slotKey: slotKeyOf(o.slot), name: '', contexts: ['world'], category: 'decor', height: 1.2, removeBackground: 'auto', fitSize: true };
    function slotKeyOf(s) { return s ? (s.epoch ? 'epoch:' + s.epoch : '') + (s.epoch && s.state ? ':' : '') + (s.state ? 'state:' + s.state : '') : ''; }
    function slotFromKey(k) { return k ? E.parseImageSlot(k) : {}; }
    function slotOptions(id) {
      var it = I.items[id] && id === I.selected && I.work ? I.work : I.items[id];
      var out = [['', 'Base look (all epochs)']];
      if (!it) return out;
      var states = E.placeableStates(it, I.catalogue);
      var initial = E.placeableInitialState(it, I.catalogue);
      states.forEach(function (s) { if (s !== initial) out.push(['state:' + s, 'State ' + s + ' (all epochs)']); });
      epochs().forEach(function (e) {
        out.push(['epoch:' + e, epochName(e) + ' base']);
        states.forEach(function (s) { if (s !== initial) out.push(['epoch:' + e + ':state:' + s, epochName(e) + ' · ' + s]); });
      });
      return out;
    }
    function readFile(file) {
      if (!file) return;
      if (file.size > 30 * 1024 * 1024) { toast('That file is over 30 MB.', 'error'); return; }
      var r = new FileReader();
      r.onload = function () {
        if (/json/.test(file.type) || /\.json$/i.test(file.name)) { st.jsonText = String(r.result); setTab('json'); return; }
        st.dataUrl = String(r.result); st.fileName = file.name; st.processed = null;
        if (target.mode === 'new' && !target.name) target.name = titleCase(file.name.replace(/\.[a-z]+$/i, ''));
        render();
      };
      if (/json/.test(file.type) || /\.json$/i.test(file.name)) r.readAsText(file); else r.readAsDataURL(file);
    }
    function renderImage() {
      var grid = el('div', 'img-import');
      var drop = el('label', 'drop-zone' + (st.dataUrl ? ' has' : ''));
      var fi = el('input'); fi.type = 'file'; fi.accept = 'image/png,image/jpeg'; fi.hidden = true;
      fi.id = 'importFileInput';
      fi.addEventListener('change', function () { readFile(fi.files[0]); });
      drop.appendChild(fi);
      if (st.dataUrl) { var img = el('img'); img.src = st.dataUrl; drop.appendChild(img); }
      else drop.appendChild(el('span', null, 'Drop a PNG / JPEG here, click to choose, or paste (Ctrl+V)'));
      drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('over'); });
      drop.addEventListener('dragleave', function () { drop.classList.remove('over'); });
      drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('over'); readFile(e.dataTransfer.files[0]); });
      grid.appendChild(drop);
      var res = el('div', 'cutout-view');
      if (st.processed) {
        var pimg = el('img'); pimg.src = st.processed.preview; res.appendChild(pimg);
        var s = st.processed.stats;
        res.appendChild(el('div', 'muted', s.width + ' × ' + s.height + ' px' + (s.backgroundRemoved ? ' · background removed' : ' · kept transparency') + (s.warnings && s.warnings.length ? ' · ' + s.warnings.join(' ') : '')));
      } else res.appendChild(el('span', 'muted', 'The cut-out (background removed, trimmed, base on the bottom edge) shows here.'));
      grid.appendChild(res);
      pane.appendChild(grid);
      var form = el('div', 'import-form');
      var modeSeg = el('span', 'seg');
      [['new', 'New item'], ['existing', 'Into an existing item']].forEach(function (x) {
        modeSeg.appendChild(btn(x[1], 'seg-btn' + (target.mode === x[0] ? ' on' : ''), function () { target.mode = x[0]; render(); }));
      });
      form.appendChild(modeSeg);
      if (target.mode === 'existing') {
        var ids = Object.keys(I.items).sort();
        form.appendChild(selectInline('Item', ids.map(function (x) { return [x, (I.items[x].name || x) + ' (' + x + ')']; }), target.id || ids[0] || '', function (v) { target.id = v; target.slotKey = ''; render(); }));
        if (!target.id && ids.length) target.id = ids[0];
        form.appendChild(selectInline('Slot', slotOptions(target.id), target.slotKey, function (v) { target.slotKey = v; }));
        var fit = el('label', 'tb-check'); var fcb = el('input'); fcb.type = 'checkbox'; fcb.checked = target.fitSize;
        fcb.addEventListener('change', function () { target.fitSize = fcb.checked; });
        fit.appendChild(fcb); fit.appendChild(document.createTextNode(' Fit the item width to the image (base slot)'));
        form.appendChild(fit);
      } else {
        var nm = el('input', 'text'); nm.placeholder = 'Name'; nm.value = target.name;
        nm.addEventListener('input', function () { target.name = nm.value; });
        var nmL = el('label', 'tb-label', 'Name '); nmL.appendChild(nm); form.appendChild(nmL);
        form.appendChild(selectInline('Contexts', [['world', 'In-world'], ['town', 'In-town'], ['world,town', 'Both']], target.contexts.join(','), function (v) { target.contexts = v.split(','); }));
        form.appendChild(selectInline('Category', catalogueList('categories').map(function (c) { return [c.id, c.label]; }), target.category, function (v) { target.category = v; }));
        var hL = el('label', 'tb-label', 'Height (units) ');
        var h = el('input', 'num'); h.type = 'number'; h.step = 0.1; h.min = 0.1; h.value = target.height;
        h.addEventListener('input', function () { target.height = Number(h.value) || 1.2; });
        hL.appendChild(h); hL.appendChild(el('span', 'muted', ' player = 2.4'));
        form.appendChild(hL);
      }
      form.appendChild(selectInline('Background', [['auto', 'Auto (remove unless transparent)'], ['true', 'Remove'], ['false', 'Keep as is']], String(target.removeBackground), function (v) { target.removeBackground = v === 'auto' ? 'auto' : v === 'true'; st.processed = null; }));
      var prev = btn('Preview cut-out', 'ghost', async function () {
        if (!st.dataUrl) { toast('Choose an image first.', 'error'); return; }
        prev.disabled = true; prev.textContent = 'Processing…';
        try {
          st.processed = await api('POST', '/api/placeables/import/image', { dataUrl: st.dataUrl, removeBackground: target.removeBackground });
        } catch (err) { toast(err.message, 'error'); }
        render();
      });
      form.appendChild(prev);
      pane.appendChild(form);
      primary.textContent = target.mode === 'new' ? 'Create item from image' : 'Save into item';
    }
    // --- json
    function renderJson() {
      var ta = el('textarea', 'prompt-text json-in');
      ta.id = 'importJsonText';
      ta.placeholder = 'Paste a placeable, a list, {"placeables": [...]}, or an agent bundle {"placeable": {...}, "images": {"base": "data:image/png;base64,…"}}';
      ta.value = st.jsonText;
      ta.addEventListener('input', function () { st.jsonText = ta.value; st.review = null; });
      pane.appendChild(ta);
      var row = el('div', 'field-row');
      var fi = el('input'); fi.type = 'file'; fi.accept = 'application/json,.json';
      fi.addEventListener('change', function () { readFile(fi.files[0]); });
      row.appendChild(fi);
      var rv = btn('Review', 'ghost', async function () {
        try {
          st.review = await api('POST', '/api/placeables/import/json', { text: st.jsonText });
          st.resolutions = {};
          st.review.entries.forEach(function (e) { st.resolutions[e.key] = e.action; });
        } catch (err) { toast(err.message, 'error'); }
        render();
      });
      rv.id = 'importReviewBtn';
      row.appendChild(rv);
      pane.appendChild(row);
      if (st.review) {
        var r = st.review;
        (r.errors || []).forEach(function (e) { pane.appendChild(note(e, 'err')); });
        var table = el('div', 'review-table');
        r.entries.forEach(function (e) {
          var row2 = el('div', 'review-row');
          row2.appendChild(el('b', null, e.name || e.id));
          row2.appendChild(el('code', null, e.id));
          row2.appendChild(el('span', 'muted', e.exists ? 'exists (' + e.existingStatus + ')' : 'new'));
          var acts = e.exists ? [['replace', 'Replace (as draft)'], ['copy', 'Import as copy'], ['skip', 'Skip']] : [['new', 'Create'], ['skip', 'Skip']];
          row2.appendChild(selectInline('', acts, st.resolutions[e.key], function (v) { st.resolutions[e.key] = v; }));
          var facts = [];
          if (e.images.length) facts.push(e.images.length + ' image(s)');
          if (e.diff.length) facts.push('changes: ' + e.diff.slice(0, 6).join(', ') + (e.diff.length > 6 ? '…' : ''));
          facts.push(e.validation.errors.length ? e.validation.errors.length + ' error(s)' : 'valid');
          facts.push(e.completeness.ready ? 'complete' : e.completeness.missing.length + ' missing');
          row2.appendChild(el('div', 'muted review-facts', facts.join(' · ')));
          if (e.validation.errors.length) row2.appendChild(el('div', 'review-errs', e.validation.errors.slice(0, 3).map(function (x) { return x.path + ': ' + x.message; }).join(' · ')));
          table.appendChild(row2);
        });
        pane.appendChild(table);
      }
      primary.textContent = st.review ? 'Import ' + st.review.entries.length + ' item' + (st.review.entries.length === 1 ? '' : 's') : 'Review first';
    }
    // --- existing
    function renderExisting() {
      pane.appendChild(el('p', 'muted', 'Turn something the project already has into a draft placeable.'));
      var props = (I.refs.puppetProps || []);
      var cuts = (I.refs.foliageCutouts || []);
      var r1 = el('div', 'field-row');
      r1.appendChild(selectInline('Puppet prop', props.map(function (p) { return [p.id, p.name + ' (' + p.kind + ')']; }), props[0] ? props[0].id : '', function (v) { st.prop = v; }));
      st.prop = st.prop || (props[0] && props[0].id);
      r1.appendChild(btn('Import prop', 'ghost', function () { importFrom('prop', st.prop); }));
      pane.appendChild(r1);
      var r2 = el('div', 'field-row');
      r2.appendChild(selectInline('Foliage cutout', cuts.map(function (c) { return [c, c]; }), cuts[0] || '', function (v) { st.cut = v; }));
      st.cut = st.cut || cuts[0];
      r2.appendChild(btn('Import cutout', 'ghost', function () { importFrom('foliage', st.cut); }));
      pane.appendChild(r2);
      primary.textContent = 'Close';
    }
    async function importFrom(kind, id) {
      if (!id) return;
      try {
        var out = await api('POST', '/api/placeables/import/from', { from: kind, id: id });
        m.close();
        await reloadAndSelect(out.item.id);
        toast('Imported ' + out.item.id + ' (draft)', 'ok');
      } catch (err) { toast(err.message, 'error'); }
    }
    function render() {
      pane.innerHTML = '';
      tabs.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === st.tab); });
      if (st.tab === 'image') renderImage();
      else if (st.tab === 'json') renderJson();
      else renderExisting();
    }
    async function doImport() {
      if (st.tab === 'existing') { m.close(); return; }
      primary.disabled = true;
      try {
        if (st.tab === 'image') {
          if (!st.dataUrl) { toast('Choose an image first.', 'error'); return; }
          var body2 = { dataUrl: st.dataUrl, removeBackground: target.removeBackground, requestId: o.requestId };
          if (target.mode === 'existing') {
            if (target.id === I.selected && isDirty()) {
              var ok = await confirmBox('Unsaved changes', 'The image is saved straight into ' + target.id + '. Your other unsaved edits stay in the editor.', 'Continue');
              if (!ok) return;
            }
            body2.id = target.id; body2.slot = slotFromKey(target.slotKey); body2.fitSize = target.fitSize;
          } else body2.create = { name: target.name || 'Imported item', contexts: target.contexts, category: target.category, height: target.height, fileName: st.fileName };
          m.close();
          await importImageCommit(body2);
          return;
        }
        if (!st.review) { toast('Review the JSON first.', 'error'); return; }
        var out = await api('POST', '/api/placeables/import/json?commit=1', { text: st.jsonText, resolutions: st.resolutions, requestId: o.requestId });
        m.close();
        I.artVersion++;
        preview.refreshPlaceableArt();
        await reload(true);
        if (out.committed.length) select(out.committed.indexOf(I.selected) >= 0 ? I.selected : out.committed[0]);
        if (I.selected) loadWork(I.selected);
        renderAll();
        syncPreview();
        toast('Imported ' + out.committed.length + ' item(s)' + (out.skipped.length ? ', skipped ' + out.skipped.length : ''), 'ok');
      } catch (err) {
        toast(err.message, 'error');
      } finally { primary.disabled = false; }
    }
    function onPaste(e) {
      var items = (e.clipboardData && e.clipboardData.items) || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') === 0) { readFile(items[i].getAsFile()); e.preventDefault(); return; }
      }
    }
    document.addEventListener('paste', onPaste);
    m = modal('Import', body, [btn('Cancel', 'ghost', function () { m.close(); }), primary], { wide: true, onClose: function () { document.removeEventListener('paste', onPaste); } });
    render();
  }

  async function openExportDialog() {
    try {
      var b = await api('GET', '/api/placeables/export');
      var body = el('div');
      body.appendChild(el('p', null, b.placeables.length + ' production item(s) · ' + b.bake.length + ' procedural image(s) to bake · ' + b.sprites.length + ' image(s) to copy · ' + b.drafts + ' draft(s) left out.'));
      if (b.errors.length) body.appendChild(note(b.errors.length + ' production item(s) have errors: ' + b.errors.map(function (e) { return e.id; }).join(', '), 'err'));
      var dir = el('input', 'text wide'); dir.placeholder = 'Target directory (default: dist/placeables)';
      body.appendChild(dir);
      var m;
      var go = btn('Write bundle', '', async function () {
        try {
          var out = await api('POST', '/api/placeables/export', dir.value.trim() ? { targetDir: dir.value.trim() } : {});
          m.close();
          toast('Wrote ' + out.path + ' (' + out.count + ' items, ' + out.baked + ' baked)', 'ok');
        } catch (err) { toast(err.message, 'error'); }
      });
      go.disabled = !b.placeables.length || b.errors.length > 0;
      m = modal('Export placeables', body, [btn('Download JSON', 'ghost', function () { download('placeables.json', JSON.stringify(b, null, 2), 'application/json'); }), btn('Cancel', 'ghost', function () { m.close(); }), go]);
    } catch (err) { toast(err.message, 'error'); }
  }

  /** Batch brief: new draft items that dress a town layout, monument or biome. */
  function openBatchDialog() {
    var st = { target: I.prompt.target || (I.town ? 'town:' + I.town.id : I.towns[0] ? 'town:' + I.towns[0].id : 'biome:' + (I.view.biome || 'forest')), count: I.prompt.count || 6, epoch: '', notes: '', text: '', edited: false, busy: false, result: null };
    var body = el('div', 'batch-dialog');
    var opts = [];
    I.towns.forEach(function (t) { opts.push(['town:' + t.id, '🏘 ' + (t.name || t.id)]); });
    (I.refs.monuments || []).forEach(function (mo) { opts.push(['monument:' + mo.id, '★ ' + mo.name]); });
    (I.refs.biomes || []).forEach(function (b) { opts.push(['biome:' + b.id, '🌲 ' + b.name + ' (wild)']); });
    var form = el('div', 'prompt-opts');
    form.appendChild(selectInline('Dress', opts, st.target, function (v) { st.target = v; st.edited = false; build(); }));
    var cnt = el('input', 'num'); cnt.type = 'number'; cnt.min = 1; cnt.max = 20; cnt.value = st.count;
    cnt.addEventListener('input', function () { st.count = Number(cnt.value) || 6; st.edited = false; build(); });
    var cl = el('label', 'tb-label', 'Items '); cl.appendChild(cnt); form.appendChild(cl);
    form.appendChild(selectInline('Epoch', [['', 'All epochs']].concat(epochs().map(function (e) { return [e, epochName(e)]; })), '', function (v) { st.epoch = v; st.edited = false; build(); }));
    body.appendChild(form);
    var notes = el('textarea', 'text area'); notes.rows = 2; notes.placeholder = 'Designer notes (optional): mood, story beats, must-haves…';
    notes.addEventListener('input', function () { st.notes = notes.value; st.edited = false; build(); });
    body.appendChild(notes);
    var ta = el('textarea', 'prompt-text');
    ta.id = 'batchPromptText';
    ta.addEventListener('input', function () { st.text = ta.value; st.edited = true; });
    body.appendChild(ta);
    var resultBox = el('div');
    body.appendChild(resultBox);
    var ctxCache = {};
    async function build() {
      if (st.edited) return;
      try {
        var ctx = ctxCache[st.target] || (ctxCache[st.target] = await api('GET', '/api/placeables/brief-context?target=' + encodeURIComponent(st.target)));
        st.text = E.placeableBatchPrompt(ctx, I.catalogue, I.refs, { count: st.count, epoch: st.epoch || undefined, notes: st.notes });
        ta.value = st.text;
      } catch (err) { ta.value = 'Could not build the brief: ' + err.message; }
    }
    var m;
    var send = btn('✨ Send to Gemini', 'ghost gemini', async function () {
      if (!AI.status().hasKey) { toast('Add your Gemini API key first (Prompts → Gemini settings).', 'error'); return; }
      var ok = await confirmBox('Send to Gemini?', 'This sends the batch brief from your browser to Google Gemini (model ' + AI.status().textModel + ') using YOUR API key, and spends your Google AI credits.', 'Send');
      if (!ok) return;
      send.disabled = true; send.textContent = 'Waiting for Gemini…';
      try {
        var j = await AI.generateJson(st.text);
        resultBox.innerHTML = '';
        var rt = el('textarea', 'prompt-text result'); rt.value = j.data ? JSON.stringify(j.data, null, 2) : j.text;
        resultBox.appendChild(el('b', null, 'Gemini’s answer'));
        resultBox.appendChild(rt);
        resultBox.appendChild(btn('Review & import…', '', function () { m.close(); openImportDialog({ tab: 'json', text: rt.value }); }));
      } catch (err) { toast('Gemini: ' + err.message, 'error'); }
      send.disabled = false; send.textContent = '✨ Send to Gemini';
    });
    m = modal('Batch prompt — dress a place', body, [
      btn('📋 Copy', 'ghost', function () { fallbackCopy(st.text); toast('Batch prompt copied.', 'ok'); }),
      btn('⤓ Download .md', 'ghost', function () { download('batch-' + st.target.replace(':', '-') + '.md', st.text); }),
      btn('Paste the answer…', 'ghost', function () { m.close(); openImportDialog({ tab: 'json' }); }),
      send,
    ], { wide: true });
    build();
  }

  // ------------------------------------------------------------------ town layouts (Town scene)

  async function selectTown(id, quiet) {
    if (!id) { I.town = null; applyScene(); return; }
    if (I.town && I.town.id !== id && townDirty()) {
      var ok = await confirmBox('Unsaved town changes', 'Discard the unsaved prop changes in ' + I.town.layout.name + '?', 'Discard');
      if (!ok) { $('townSelect').value = I.town.id; return; }
    }
    try {
      var out = await api('GET', '/api/town-layouts/' + encodeURIComponent(id));
      var props = clone(out.town.props || []);
      I.town = { id: id, layout: out.town, props: props, baseline: JSON.stringify(props), selectedProp: null, errors: [] };
      I.prefs.townId = id; savePrefs();
      applyScene();
      if (!quiet) status('Town scene: ' + out.town.name + ' (' + out.town.size.width + ' bricks) — scroll with the mouse wheel, Ctrl + wheel zooms.');
    } catch (err) { toast('Could not load town layout: ' + err.message, 'error'); }
  }

  function townDirty() { return !!I.town && JSON.stringify(I.town.props) !== I.town.baseline; }

  function pushTownProps() {
    if (!I.town) return;
    preview.setTownProps(I.town.props);
    renderLibraryFooter();
  }

  function nextPropId(placeableId) {
    var base = (placeableId || 'prop').replace(/[^a-z0-9_]/g, '_').slice(0, 40);
    var n = 1;
    var ids = I.town.props.map(function (p) { return p.id; });
    while (ids.indexOf(base + '_' + n) >= 0) n++;
    return base + '_' + n;
  }

  async function saveTown() {
    if (!I.town) return;
    try {
      var out = await api('PUT', '/api/town-layouts/' + encodeURIComponent(I.town.id) + '/props', { props: I.town.props });
      I.town.layout = out.town;
      I.town.baseline = JSON.stringify(I.town.props);
      I.town.errors = [];
      var lib = await api('GET', '/api/placeables');
      I.usage = lib.usage || {};
      I.summaries = lib.items;
      toast('Saved ' + I.town.props.length + ' prop(s) into towns/' + I.town.id + '.json', 'ok');
    } catch (err) {
      I.town.errors = Array.isArray(err.details) ? err.details : [];
      toast('Town save refused: ' + err.message, 'error');
    }
    renderLibraryFooter();
    if (I.work) renderHeader();
  }

  function revertTown() {
    if (!I.town) return;
    I.town.props = JSON.parse(I.town.baseline);
    I.town.selectedProp = null;
    preview.selectTownProp(null);
    pushTownProps();
  }

  function renderTownPanel() {
    var T = I.town;
    var box = el('details', 'lib-section town-panel');
    box.open = I.prefs.libOpen.town;
    box.addEventListener('toggle', function () { I.prefs.libOpen.town = box.open; savePrefs(); });
    var sum = el('summary');
    sum.appendChild(el('b', null, '🏘 ' + T.layout.name));
    sum.appendChild(el('span', 'muted', ' ' + T.props.length + ' prop' + (T.props.length === 1 ? '' : 's') + (townDirty() ? ' · ● unsaved' : '')));
    box.appendChild(sum);
    var acts = el('div', 'field-row');
    var place = btn(I.selected ? '⊕ Place ' + (I.work ? I.work.name : I.selected) : 'Select an item to place it', 'ghost small' + (I.placing === I.selected && I.selected ? ' on' : ''), function () { if (I.selected) itemAction('place'); });
    place.disabled = !I.selected;
    place.id = 'townPlaceBtn';
    acts.appendChild(place);
    var sv = btn('Save town', '', saveTown, 'Writes the props into towns/' + T.id + '.json (validated like in the Stage Creator)');
    sv.id = 'townSaveBtn';
    sv.disabled = !townDirty();
    acts.appendChild(sv);
    var rv = btn('Revert', 'ghost small', revertTown);
    rv.disabled = !townDirty();
    acts.appendChild(rv);
    box.appendChild(acts);
    (T.errors || []).forEach(function (e) { box.appendChild(note((e.path || '') + ': ' + e.message, 'err')); });
    if (!T.props.length) box.appendChild(el('div', 'muted', 'No props yet. Select an item, press Place, then click the street. Drag placed props to move them; Delete removes the selected one.'));
    T.props.forEach(function (p, idx) {
      var item = I.items[p.placeableId];
      var row = el('div', 'prop-row' + (T.selectedProp === p.id ? ' active' : ''));
      var head = el('div', 'prop-head');
      var name = btn((item ? item.name : p.placeableId + ' (missing)'), 'prop-name', function () {
        T.selectedProp = p.id; preview.selectTownProp(p.id); preview.scrollTown(p.x);
        if (item && p.placeableId !== I.selected) trySelect(p.placeableId);
        renderLibraryFooter();
      });
      head.appendChild(name);
      head.appendChild(el('span', 'muted', 'x ' + p.x + ' · y ' + p.y));
      head.appendChild(btn('✕', 'ct-remove', function () { T.props.splice(idx, 1); if (T.selectedProp === p.id) T.selectedProp = null; pushTownProps(); }, 'Remove from the town'));
      row.appendChild(head);
      if (T.selectedProp === p.id) {
        var f = el('div', 'prop-fields');
        f.appendChild(selectInline('Depth', [['back', 'Back (facades)'], ['street', 'Street'], ['front', 'Front']], p.depth || 'street', function (v) { p.depth = v; pushTownProps(); }));
        var lift = el('input', 'num'); lift.type = 'number'; lift.step = 0.25; lift.min = 0; lift.value = p.lift || 0;
        lift.addEventListener('input', function () { var v = Number(lift.value); if (isFinite(v) && v >= 0) { if (v) p.lift = v; else delete p.lift; preview.setTownProps(T.props); } });
        var ll = el('label', 'tb-label', 'Lift '); ll.appendChild(lift); f.appendChild(ll);
        var flip = el('label', 'tb-check'); var fcb = el('input'); fcb.type = 'checkbox'; fcb.checked = !!p.flip;
        fcb.addEventListener('change', function () { if (fcb.checked) p.flip = true; else delete p.flip; preview.setTownProps(T.props); });
        flip.appendChild(fcb); flip.appendChild(document.createTextNode(' Flip')); f.appendChild(flip);
        var req = el('label', 'tb-check'); var rcb = el('input'); rcb.type = 'checkbox'; rcb.checked = p.required !== false && p.chance === undefined;
        rcb.addEventListener('change', function () { if (rcb.checked) { delete p.required; delete p.chance; } else { p.required = false; p.chance = 50; } pushTownProps(); });
        req.appendChild(rcb); req.appendChild(document.createTextNode(' Always there')); f.appendChild(req);
        if (p.chance !== undefined) {
          var ch = el('input', 'num'); ch.type = 'number'; ch.min = 0; ch.max = 100; ch.step = 5; ch.value = p.chance;
          ch.addEventListener('input', function () { var v = Math.round(Number(ch.value)); if (v >= 0 && v <= 100) { p.chance = v; } });
          var cl = el('label', 'tb-label', 'Chance % '); cl.appendChild(ch); f.appendChild(cl);
        }
        var states = item ? E.placeableStates(item, I.catalogue) : [];
        if (states.length) f.appendChild(selectInline('State', [['', 'initial']].concat(states.map(function (s) { return [s, s]; })), p.state || '', function (v) { if (v) p.state = v; else delete p.state; pushTownProps(); }));
        row.appendChild(f);
      }
      box.appendChild(row);
    });
    return box;
  }

  // ------------------------------------------------------------------ dressing (scatter settings per biome)

  function dressingDirty() { return I.dressing && JSON.stringify(I.dressing) !== I.dressingBase; }

  function renderDressingPanel() {
    var box = el('details', 'lib-section dressing-panel');
    box.open = I.prefs.libOpen.dressing;
    box.addEventListener('toggle', function () { I.prefs.libOpen.dressing = box.open; savePrefs(); });
    var biome = I.prefs.scene === 'town' && I.town ? I.town.layout.biomeId || I.view.biome : I.view.biome;
    var sum = el('summary');
    sum.appendChild(el('b', null, '🌾 Dressing · ' + (biome || '?')));
    if (dressingDirty()) sum.appendChild(el('span', 'muted', ' ● unsaved'));
    box.appendChild(sum);
    if (!I.dressing) return box;
    I.dressing.biomes = I.dressing.biomes || {};
    var b = I.dressing.biomes[biome] || (I.dressing.biomes[biome] = {});
    box.appendChild(el('p', 'muted', 'How densely the world builder scatters items here. With no list, every eligible item is picked by its own placement rules.'));
    [['wild', 'Wild stages'], ['town', 'Towns (auto-dress)']].forEach(function (pair) {
      var sc = b[pair[0]] || (b[pair[0]] = { density: pair[0] === 'wild' ? 0.2 : 0.35, spacing: pair[0] === 'wild' ? 3.5 : 1.5, entries: [] });
      var g = el('div', 'dress-scene');
      g.appendChild(el('div', 'group-title', pair[1]));
      [['density', 'Density', 0, 1, 0.01], ['spacing', pair[0] === 'wild' ? 'Slot spacing (u)' : 'Min gap (bricks)', 0, 12, 0.1]].forEach(function (f) {
        var row = el('div', 'field-row');
        row.appendChild(el('span', 'muted dress-label', f[1]));
        var r = el('input'); r.type = 'range'; r.min = f[2]; r.max = f[3]; r.step = f[4]; r.value = sc[f[0]];
        var n = el('span', 'dress-val', fmt(sc[f[0]], f[4]));
        r.addEventListener('input', function () { sc[f[0]] = Number(r.value); n.textContent = fmt(sc[f[0]], f[4]); preview.setPlaceables(currentItems(), { dressing: I.dressing }); });
        r.addEventListener('change', function () { renderLibraryFooter(); });
        row.appendChild(r); row.appendChild(n);
        g.appendChild(row);
      });
      sc.entries.forEach(function (e, i) {
        var row = el('div', 'field-row');
        row.appendChild(el('span', 'dress-entry', (I.items[e.id] ? I.items[e.id].name : e.id)));
        var w = el('input', 'num'); w.type = 'number'; w.min = 0; w.step = 0.1; w.value = e.weight;
        w.addEventListener('input', function () { e.weight = Math.max(0, Number(w.value) || 0); preview.setPlaceables(currentItems(), { dressing: I.dressing }); });
        row.appendChild(w);
        row.appendChild(btn('✕', 'ct-remove', function () { sc.entries.splice(i, 1); preview.setPlaceables(currentItems(), { dressing: I.dressing }); renderLibraryFooter(); }));
        g.appendChild(row);
      });
      var add = el('select');
      add.appendChild(new Option(sc.entries.length ? '+ add item…' : '+ limit to a list of items…', ''));
      Object.keys(I.items).sort().forEach(function (id) {
        if (sc.entries.some(function (e) { return e.id === id; })) return;
        var it = I.items[id];
        if ((it.contexts || []).indexOf(pair[0] === 'wild' ? 'world' : 'town') < 0) return;
        add.appendChild(new Option(it.name || id, id));
      });
      add.addEventListener('change', function () { if (!add.value) return; sc.entries.push({ id: add.value, weight: 1 }); preview.setPlaceables(currentItems(), { dressing: I.dressing }); renderLibraryFooter(); });
      g.appendChild(add);
      box.appendChild(g);
    });
    var acts = el('div', 'field-row');
    var sv = btn('Save dressing', '', async function () {
      try {
        await api('PUT', '/api/dressing', I.dressing);
        I.dressingBase = JSON.stringify(I.dressing);
        toast('Saved dressing.json', 'ok');
      } catch (err) { toast(err.message + (Array.isArray(err.details) ? ' — ' + err.details.slice(0, 3).join(' · ') : ''), 'error'); }
      renderLibraryFooter();
    });
    sv.disabled = !dressingDirty();
    acts.appendChild(sv);
    var rv = btn('Revert', 'ghost small', function () { I.dressing = JSON.parse(I.dressingBase); preview.setPlaceables(currentItems(), { dressing: I.dressing }); renderLibraryFooter(); });
    rv.disabled = !dressingDirty();
    acts.appendChild(rv);
    box.appendChild(acts);
    return box;
  }

  // ------------------------------------------------------------------ toolbar & hooks

  function syncTownControls() {
    var sel = $('townSelect');
    var cur = I.town ? I.town.id : I.prefs.townId;
    sel.innerHTML = '';
    I.towns.forEach(function (t) { sel.appendChild(new Option((t.name || t.id) + (t.status === 'production' ? '' : ' (draft)'), t.id)); });
    if (cur) sel.value = cur;
    $('autoDressToggle').checked = !!I.prefs.autoDress;
    $('rollTownToggle').checked = !!I.prefs.rollTown;
    $('labelsToggle').checked = I.prefs.labels !== false;
    $('townZoom').value = String(I.prefs.zoom || 18);
    var v = preview.townView();
    if (v) { $('townScroll').max = String(v.width); $('townScroll').value = String(Math.round(v.centerBricks * 4) / 4); }
  }

  function initToolbar() {
    document.querySelectorAll('#modeSwitch .seg-btn').forEach(function (b) {
      b.addEventListener('click', function () { setMode(b.dataset.mode); });
    });
    document.querySelectorAll('#sceneSwitch .seg-btn').forEach(function (b) {
      b.addEventListener('click', async function () {
        I.prefs.scene = b.dataset.scene; savePrefs();
        if (I.prefs.scene === 'town') {
          await ensureLoaded();
          await selectTown(I.prefs.townId && I.towns.some(function (t) { return t.id === I.prefs.townId; }) ? I.prefs.townId : I.towns[0] && I.towns[0].id);
        } else applyScene();
      });
    });
    $('townSelect').addEventListener('change', function () { selectTown($('townSelect').value); });
    [['itemsToggle', 'showItems'], ['draftsToggle', 'includeDrafts'], ['markDraftsToggle', 'markDrafts'], ['autoDressToggle', 'autoDress'], ['rollTownToggle', 'rollTown'], ['labelsToggle', 'labels']].forEach(function (pair) {
      var cb = $(pair[0]);
      cb.checked = I.prefs[pair[1]] !== false && (pair[1] !== 'autoDress' && pair[1] !== 'rollTown' ? true : !!I.prefs[pair[1]]);
      cb.addEventListener('change', function () {
        I.prefs[pair[1]] = cb.checked; savePrefs();
        if (!I.loaded && cb.checked) { ensureLoaded().then(syncPreview); return; }
        syncPreview();
      });
    });
    $('townScroll').addEventListener('input', function () { preview.scrollTown(Number($('townScroll').value)); });
    $('townZoom').addEventListener('input', function () { I.prefs.zoom = Number($('townZoom').value); savePrefs(); preview.setZoom(I.prefs.zoom); });
    window.addEventListener('keydown', function (e) {
      if (I.mode !== 'items') return;
      var tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) { e.preventDefault(); redo(); }
    });
    window.addEventListener('beforeunload', function (e) {
      writeDraft();
      if (townDirty() || dressingDirty()) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  window.StageItems = {
    mode: function () { return I.mode; },
    setMode: setMode,
    save: save,
    state: I,
    select: function (id) { return ensureLoaded().then(function () { select(id); }); },
    reload: function () { return reload(); },
    ready: function () { return ensureLoaded(); },
    selectTown: selectTown,
    saveTown: saveTown,
    openNewDialog: openNewDialog,
    openImportDialog: openImportDialog,
    openBatchDialog: openBatchDialog,
    buildPrompt: buildPrompt,
    itemAction: itemAction,
    edit: edit,

    statusLine: function (stats) {
      if (preview.sceneKind() === 'town') {
        var sv = preview.townView();
        var sl = $('townScroll');
        if (sv && sl && document.activeElement !== sl) { sl.max = String(sv.width); sl.value = String(Math.round(sv.centerBricks * 4) / 4); }
      }
      if (I.mode !== 'items' && preview.sceneKind() !== 'town') return null;
      var ps = preview.placeableStats();
      var parts = [];
      if (preview.sceneKind() === 'town' && I.town) {
        var v = preview.townView();
        parts.push('Town ' + I.town.layout.name + (v ? ' · street ' + Math.round(v.centerBricks) + ' / ' + v.width : ''));
        parts.push(ps.props + ' prop' + (ps.props === 1 ? '' : 's') + (ps.auto ? ' + ' + ps.auto + ' auto-dressed' : ''));
      } else {
        parts.push(I.view.biome + ' · ' + I.view.epoch + ' · seed ' + I.view.seed);
        parts.push(ps.scatter + ' scattered' + (ps.handPlaced ? ' · ' + ps.handPlaced + ' hand-placed' : ''));
      }
      if (ps.drafts) parts.push(ps.drafts + ' draft' + (ps.drafts === 1 ? '' : 's'));
      if (I.mode === 'items' && I.work) parts.push('editing ' + I.work.id + (isDirty() ? ' ●' : ''));
      parts.push(stats.fps + ' fps');
      return parts.join(' — ');
    },
    onView: function (view) {
      var epochChanged = view.epoch !== I.view.epoch;
      var biomeChanged = view.biome !== I.view.biome;
      I.view = Object.assign({}, view);
      if (!I.loaded || I.mode !== 'items') return;
      if (epochChanged) { renderLibraryList(); renderSoloFrame(); if (I.prefs.tab === 'look' || I.prefs.tab === 'prompts') renderTab(); }
      if (biomeChanged) renderLibraryFooter();
    },
    onPlacingChanged: function (placing) {
      I.placing = placing && String(placing).indexOf('placeable:') === 0 ? String(placing).slice(10) : null;
      var b = $('soloPlaceBtn');
      if (b) { b.classList.toggle('on', I.placing === I.selected && !!I.selected); b.textContent = I.placing === I.selected && I.selected ? 'Placing… (Esc)' : '⊕ Place on stage'; }
      var tb = $('townPlaceBtn');
      if (tb) tb.classList.toggle('on', I.placing === I.selected && !!I.selected);
    },
    onPlaceablePick: function (id, info) {
      if (!id) {
        if (info && info.building) status('Building stand-in: ' + info.building);
        return;
      }
      if (I.mode !== 'items') setMode('items');
      ensureLoaded().then(function () {
        trySelect(id);
        var row = document.querySelector('#itemsList .lib-row[data-id="' + id + '"]');
        if (row) row.scrollIntoView({ block: 'nearest' });
        status('Picked ' + id + (info && info.auto ? ' (auto-dressed in slot ' + info.slot + ')' : info && info.scatter ? ' (scattered by its placement rules)' : ''));
      });
    },
    onTownPropSelected: function (id, placeableId) {
      if (!I.town) return;
      I.town.selectedProp = id;
      if (id && placeableId && I.mode === 'items' && placeableId !== I.selected && I.items[placeableId] && !isDirty()) select(placeableId);
      renderLibraryFooter();
    },
    onTownPropMoved: function (id, x, y) {
      if (!I.town) return;
      var p = I.town.props.find(function (q) { return q.id === id; });
      if (p) { p.x = x; p.y = y; }
    },
    onTownPropDragEnd: function () { renderLibraryFooter(); },
    onTownPropAdd: function (prop) {
      if (!I.town) return;
      var item = I.items[prop.placeableId];
      var p = { id: nextPropId(prop.placeableId), placeableId: prop.placeableId, x: prop.x, y: prop.y, depth: prop.depth };
      if (prop.lift) p.lift = prop.lift;
      I.town.props.push(p);
      I.town.selectedProp = p.id;
      preview.selectTownProp(p.id);
      pushTownProps();
      if (item && (item.contexts || []).indexOf('town') < 0) toast((item.name || item.id) + ' is not an in-town item yet — add the Town context (Size & identity).', '');
      status('Placed ' + (item ? item.name : prop.placeableId) + ' at x ' + p.x + ', y ' + p.y + ' — Save town to keep it.');
    },
    onTownPropDelete: function (id) {
      if (!I.town) return;
      I.town.props = I.town.props.filter(function (p) { return p.id !== id; });
      I.town.selectedProp = null;
      preview.selectTownProp(null);
      pushTownProps();
    },
    onTownView: function () { syncTownControls(); },
    onTownPiecePick: function (id) {
      if (!I.town) return;
      var b = I.town.layout.buildings.find(function (x) { return x.id === String(id).replace(/^building_/, ''); });
      if (b) status('Building: ' + (b.label || b.type) + (b.required ? ' (required)' : ' (optional, ' + (b.chance === undefined ? 50 : b.chance) + '%)') + (b.interiorStageId ? ' → interior ' + b.interiorStageId : ''));
    },
  };

  I.artVersion = 0;
  initToolbar();
  var startMode = 'foliage';
  try { startMode = localStorage.getItem('stageStudio.mode') || 'foliage'; } catch (e) { /* ignore */ }
  Promise.resolve(studio.ready).then(function () {
    I.view = { biome: studio.state.ui.biome, epoch: studio.state.ui.epoch, seed: studio.state.ui.seed };
    // items are visible in both modes: load them right away so the stage shows them
    ensureLoaded().then(function () {
      if (startMode === 'items') setMode('items');
    }).catch(function () { /* reported */ });
  });
})();
