/*
 * Stage Creator — editor controller.
 *
 * State lives in `A`; the stage JSON (`A.stage`) is the single source of truth and is edited in place by
 * the tested model functions in window.StageModel (served from src/stageModel.ts). Every edit goes through
 * begin() / commit() so it lands on the undo stack, re-validates, and refreshes both views and the panels.
 */
(function () {
  'use strict';
  var SM = window.StageModel;
  var D = window.SCDraw;
  var $ = function (id) { return document.getElementById(id); };

  // ------------------------------------------------------------------------------------------ config

  var MODES = [
    { id: 'select', label: '↖ Select', key: 'V', tools: ['arrow', 'region'] },
    { id: 'base', label: 'Terrain', key: '1', tools: ['brush', 'rect', 'fill', 'pick', 'erase', 'tunnel'] },
    { id: 'overlay', label: 'Overlay', key: '2', tools: ['brush', 'rect', 'fill', 'pick', 'erase'] },
    { id: 'height', label: 'Height ▲▼', key: '3', tools: ['brush', 'rect', 'fill', 'pick'] },
    { id: 'objects', label: 'Objects', key: '4', tools: ['place'] },
    { id: 'hotspots', label: 'Hot spots', key: '5', tools: ['rect'] },
    { id: 'entrances', label: 'Entrances', key: '6', tools: ['edge', 'interior'] },
    { id: 'connectors', label: 'Connectors', key: '7', tools: ['draw'] },
    { id: 'locks', label: 'Locks', key: '8', tools: ['brush', 'rect', 'fill'] },
    { id: 'camera', label: '🎥 Camera', key: '9', tools: ['camWay'] },
  ];
  var TOOLS = {
    arrow: { label: '↖ Arrow', key: 'V', tip: 'Click a spot to see everything there; drag to move the top item' },
    region: { label: '⬚ Region', key: 'M', tip: 'Drag a region to copy / cut / clear it or save it as a prefab' },
    brush: { label: 'Brush', key: 'B', tip: 'Paint with the brush (Alt-click picks)' },
    rect: { label: 'Rect', key: 'R', tip: 'Drag a rectangle' },
    fill: { label: 'Fill', key: 'F', tip: 'Flood-fill the connected area' },
    pick: { label: 'Pick', key: 'I', tip: 'Pick the value under the cursor' },
    erase: { label: 'Erase', key: 'E', tip: 'Terrain: make void · Overlay: clear' },
    place: { label: 'Place', key: 'P', tip: 'Click to place the chosen object (click an object to select / drag it)' },
    edge: { label: 'Edge', key: 'G', tip: 'Click / drag along the stage edge to add an entrance' },
    interior: { label: 'Interior', key: 'N', tip: 'Click a cell to add a cave mouth / door / portal' },
    draw: { label: 'Draw', key: 'D', tip: 'Drag from one landing to the other' },
    tunnel: { label: '⛏ Tunnel', key: 'T', tip: 'Drag from one point to another to carve a winding tunnel (brush size = width) that slopes between their heights' },
    camWay: { label: 'Waypoint', key: 'C', tip: 'Click to drop a camera waypoint; drag existing waypoints to reposition' },
  };
  var SHOW = [
    { id: 'grid', label: 'Grid' },
    { id: 'hotspots', label: 'Hot spots' },
    { id: 'locks', label: 'Locks' },
    { id: 'reach', label: 'Reach', tip: 'Hatch walkable cells no entrance can reach' },
    { id: 'numbers', label: 'Levels', tip: 'Height numbers on the map' },
    { id: 'heightColors', label: 'Relief', tip: 'Colour the map by height' },
    { id: 'foliage', label: 'Foliage', tip: 'Preview the random foliage the world builder may scatter in the foliage zones (faint, never saved)' },
    { id: 'cameraFrame', label: 'Cam Frame', tip: 'Show fixed-Z Stage-Camera pan rail, north backdrop plane, south stage lip & north backdrop gaps' },
    { id: 'cameraTrack', label: 'Camera', tip: 'Show authored camera track waypoints and view-cone gizmos' },
  ];
  var UI_KEY = 'stageCreator.ui';
  var BACKUP_PREFIX = 'stageCreator.backup.';

  var A = {
    defs: null, grid: null, refs: null, list: [], filter: 'all', search: '',
    stage: null, savedJson: null, undo: [], redo: [], pending: null,
    mode: 'select',
    toolByMode: { select: 'arrow', base: 'brush', overlay: 'brush', height: 'brush', objects: 'place', hotspots: 'rect', entrances: 'edge', connectors: 'draw', locks: 'brush', camera: 'camWay' },
    brush: 1,
    pal: { foliageDensity: 'medium', foliageMix: 'any', base: 'grass', overlay: 'tree', heightOp: 'raise', heightValue: 1, objectType: 'house', hotspotType: 'no_enemies', connectorType: 'stairs', autoFill: true, lock: true, entranceRequired: false },
    show: { grid: true, hotspots: true, locks: true, reach: true, numbers: false, heightColors: false, foliage: false, cameraFrame: true, cameraTrack: true },
    split: 0.5, lastStage: null, activeSubStageId: null,
    sel: null, hover: null, drag: null, stroke: null, flash: null, preview: null, overlay: {},
    validation: null, reach: null, saving: false,
    variant: null, variantSeed: 'preview_1',
    region: null, paste: null, prefabs: [], stackPop: null,
  };

  function loadPrefs() {
    try {
      var p = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
      ['mode', 'brush', 'split', 'lastStage'].forEach(function (k) { if (p[k] !== undefined) A[k] = p[k]; });
      ['toolByMode', 'pal', 'show'].forEach(function (k) { if (p[k]) Object.assign(A[k], p[k]); });
    } catch (e) { /* ignore */ }
  }
  function savePrefs() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({ mode: A.mode, brush: A.brush, split: A.split, lastStage: A.stage ? A.stage.id : A.lastStage, toolByMode: A.toolByMode, pal: A.pal, show: A.show }));
    } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------------------------------------ helpers

  function h(tag, props, children) {
    var e = document.createElement(tag);
    var p = props || {};
    Object.keys(p).forEach(function (k) {
      var v = p[k];
      if (v === undefined || v === null) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (k === 'style') e.setAttribute('style', v);
      else if (k in e && typeof v !== 'string') e[k] = v;
      else e.setAttribute(k, v);
    });
    (children || []).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return e;
  }
  function row(label, control, extra) {
    return h('div', { class: 'row' }, [h('label', { text: label }), control].concat(extra || []));
  }
  function textInput(value, onChange, opts) {
    var o = opts || {};
    var i = h('input', { class: 'text' + (o.mono ? ' mono' : ''), value: value == null ? '' : String(value), placeholder: o.placeholder || '', spellcheck: false });
    i.addEventListener('change', function () { onChange(i.value, i); });
    i.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') i.blur(); ev.stopPropagation(); });
    return i;
  }
  function numInput(value, onChange, opts) {
    var o = opts || {};
    var i = h('input', { class: 'num', type: 'number', value: value == null ? '' : String(value), placeholder: o.placeholder || '' });
    if (o.min !== undefined) i.min = o.min;
    if (o.max !== undefined) i.max = o.max;
    i.step = o.step || 1;
    i.addEventListener('change', function () {
      if (i.value === '' && o.allowEmpty) return onChange(null, i);
      var v = Number(i.value);
      if (!isFinite(v)) return;
      if (o.min !== undefined) v = Math.max(o.min, v);
      if (o.max !== undefined) v = Math.min(o.max, v);
      if (o.int !== false) v = Math.round(v);
      i.value = String(v);
      onChange(v, i);
    });
    i.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    return i;
  }
  function selectEl(options, value, onChange) {
    var s = h('select', {}, options.map(function (o) {
      if (o.group) return h('optgroup', { label: o.group }, o.options.map(function (g) { return h('option', { value: g.value, text: g.label }); }));
      return h('option', { value: o.value, text: o.label });
    }));
    s.value = value == null ? '' : String(value);
    s.addEventListener('change', function () { onChange(s.value, s); });
    s.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    return s;
  }
  function checkbox(label, checked, onChange, tip) {
    var i = h('input', { type: 'checkbox' });
    i.checked = !!checked;
    i.addEventListener('change', function () { onChange(i.checked); });
    return h('label', { class: 'check', title: tip || '' }, [i, label]);
  }
  function slugify(s) {
    var out = String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
    return out || 'stage';
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function stories(n) { return Math.round((n / A.grid.bricksPerStory) * 10) / 10; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function status(msg, kind) {
    var e = $('statusLine');
    e.className = kind || '';
    e.textContent = msg;
  }

  async function api(method, url, body) {
    var res = await fetch(url, {
      method: method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    var json = {};
    try { json = await res.json(); } catch (e) { /* empty */ }
    return { ok: res.ok, status: res.status, json: json };
  }

  // ------------------------------------------------------------------------------------------ views

  var hooks = { down: onDown, move: onMove, up: onUp, leave: onLeave, redraw: function () { requestRender(false); } };
  var mapView = window.MapView.create($('mapCanvas'), hooks);
  var brickView = window.BrickView.create($('brickCanvas'), hooks);
  var renderQueued = false;

  function requestRender(scene) {
    if (scene) {
      mapView.invalidate();
      brickView.invalidate();
    }
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(function () {
      renderQueued = false;
      if (!A.stage) return;
      var VS = viewState();
      if (A.variant) {
        VS.overlay = { flash: A.flash, changed: A.variant.changedCells, changedSet: A.variant.changedSet, camera: brickView.angle() };
      } else {
        A.overlay = {
          flash: A.flash, selection: selectionCells(), preview: A.preview, hover: A.drag || A.stroke || A.paste ? null : hoverCells(), camera: brickView.angle(),
          region: A.region ? SM.rectCells(A.region.x, A.region.y, A.region.x + A.region.w - 1, A.region.y + A.region.h - 1) : null,
          handles: A.paste || (A.drag && A.drag.kind !== 'resize') ? null : selectionBox(),
        };
      }
      mapView.render(VS);
      brickView.render(VS);
    });
  }

  /** Planned-foliage symbols of a stage as { cellIndex: overlayId } (for the views). */
  function marksMap(stage) {
    var out = {};
    try {
      SM.foliageMarks(stage, A.defs).forEach(function (m) { out[m.y * stage.size.width + m.x] = m.id; });
    } catch (e) { /* malformed stage */ }
    return out;
  }
  /** What the views draw: the authored stage, or the variant being previewed (read-only). */
  function viewState() {
    if (!A.variant) return A;
    if (!A.variant.marks) A.variant.marks = marksMap(A.variant.result.stage);
    return Object.assign({}, A, { stage: A.variant.result.stage, reach: A.variant.reach, sel: null, foliageMarks: A.variant.marks, foliagePrev: null });
  }

  function rollVariant(seed) {
    if (!A.stage) return;
    A.variantSeed = seed;
    var t0 = performance.now();
    var r = SM.varyStage(A.stage, A.defs, seed, { refs: A.refs });
    var W = r.stage.size.width;
    var set = {};
    var cells = [];
    r.changes.forEach(function (c) {
      c.cells.forEach(function (p) {
        if (!SM.inBounds(r.stage, p[0], p[1]) || set[p[1] * W + p[0]]) return;
        set[p[1] * W + p[0]] = true;
        cells.push(p);
      });
    });
    A.variant = { seed: seed, result: r, reach: SM.stageReachability(r.stage, A.defs), changedSet: set, changedCells: cells };
    A.flash = null;
    A.drag = null;
    A.preview = null;
    requestRender(true);
    renderVariation();
    updateVariantBanner();
    status('Variant "' + seed + '": ' + r.changes.length + ' change(s)' + (r.rejected ? ', ' + r.rejected + ' rejected to keep the stage valid' : '') + ' · ' + Math.round(performance.now() - t0) + ' ms');
  }
  function previewMirror() {
    if (!A.stage || A.stage.canBeMirrored === false) return;
    var mirrored = SM.mirrorStage(A.stage);
    A.variant = { seed: 'mirror', mirror: true, result: { stage: mirrored, changes: [], rejected: 0, strength: 0 }, reach: SM.stageReachability(mirrored, A.defs), changedSet: {}, changedCells: [] };
    A.flash = null;
    requestRender(true);
    renderVariation();
    updateVariantBanner();
    status('Mirrored preview: the stage flipped left ↔ right, as the world builder may use it (read-only)');
  }
  function exitVariant(quiet) {
    if (!A.variant) return;
    A.variant = null;
    A.flash = null;
    requestRender(true);
    renderVariation();
    updateVariantBanner();
    if (!quiet) status('Back to the authored stage');
  }
  function randomSeed() {
    return 'seed_' + Math.floor(Math.random() * 1e6).toString(36);
  }
  function updateVariantBanner() {
    var b = $('variantBanner');
    if (!A.variant) {
      b.hidden = true;
      return;
    }
    var r = A.variant.result;
    b.hidden = false;
    $('variantText').textContent = A.variant.mirror ? '⇋ Mirrored preview (left ↔ right) — read-only' :
      'Variant preview · seed “' + A.variant.seed + '” · ' + r.changes.length + ' change(s) · strength ' + Math.round(r.strength * 100) + '% — read-only';
    $('variantReroll').hidden = !!A.variant.mirror;
  }

  function hoverCells() {
    var c = A.hover;
    if (!c || !c.inside) return null;
    var t = tool();
    if (A.mode === 'select' && t === 'arrow') {
      var st = SM.stackAt(A.stage, A.defs, c.x, c.y).filter(function (it) { return it.movable; });
      return (st.length && itemCells(st[st.length - 1])) || [[c.x, c.y]];
    }
    if (isPaintMode(A.mode) && (t === 'brush' || t === 'erase')) return SM.brushCells(A.stage, c.x, c.y, A.brush);
    if (A.preview) return null;
    return [[c.x, c.y]];
  }

  // ------------------------------------------------------------------------------------------ edits

  function begin() {
    if (A.variant) exitVariant(true);
    if (A.stackPop && !(A.drag && A.drag.kind === 'grab')) hideStack();
    if (!A.pending) A.pending = JSON.stringify(A.stage);
  }
  function commit() {
    if (!A.pending) return;
    if (A.stage && A.activeSubStageId && Array.isArray(A.stage.subStages) && SM.syncRootToSubStage) {
      SM.syncRootToSubStage(A.stage, A.activeSubStageId);
    }
    var now = JSON.stringify(A.stage);
    if (now !== A.pending) {
      A.undo.push(A.pending);
      if (A.undo.length > 100) A.undo.shift();
      A.redo = [];
    }
    A.pending = null;
    changed();
  }
  function edit(fn) {
    begin();
    fn();
    commit();
  }
  function changed() {
    recompute();
    requestRender(true);
    renderPanels();
    scheduleBackup();
  }
  function undo() {
    if (!A.undo.length) return;
    A.redo.push(JSON.stringify(A.stage));
    A.stage = JSON.parse(A.undo.pop());
    fixSelection();
    changed();
    status('Undo');
  }
  function redo() {
    if (!A.redo.length) return;
    A.undo.push(JSON.stringify(A.stage));
    A.stage = JSON.parse(A.redo.pop());
    fixSelection();
    changed();
    status('Redo');
  }
  function isDirty() {
    return !!A.stage && JSON.stringify(A.stage) !== A.savedJson;
  }

  function recompute() {
    if (!A.stage) return;
    A.validation = SM.validateStage(A.stage, A.defs, A.refs);
    try {
      A.reach = SM.gridShapeOk(A.stage) ? SM.stageReachability(A.stage, A.defs) : null;
    } catch (e) {
      A.reach = null;
    }
    A.foliageMarks = marksMap(A.stage);
    A.foliagePrev = null;
    if (A.show.foliage && A.reach) {
      try {
        var fp = SM.foliagePreview(A.stage, A.defs, A.stage.id);
        var fmap = {};
        fp.items.forEach(function (it) { fmap[it.y * A.stage.size.width + it.x] = it.id; });
        A.foliagePrev = { map: fmap, count: fp.items.length, byLevel: fp.byLevel };
      } catch (e) { A.foliagePrev = null; }
    }
    var dirty = isDirty();
    $('dirtyChip').hidden = !dirty;
    $('saveBtn').disabled = !dirty || A.saving;
    $('revertBtn').disabled = !dirty;
    $('undoBtn').disabled = !A.undo.length;
    $('redoBtn').disabled = !A.redo.length;
    document.title = (dirty ? '● ' : '') + (A.stage.name || A.stage.id) + ' — Stage Creator';
  }

  var backupTimer = null;
  function scheduleBackup() {
    clearTimeout(backupTimer);
    backupTimer = setTimeout(function () {
      if (!A.stage) return;
      var key = BACKUP_PREFIX + A.stage.id;
      try {
        if (isDirty()) localStorage.setItem(key, JSON.stringify({ json: JSON.stringify(A.stage), base: A.savedJson, at: Date.now() }));
        else localStorage.removeItem(key);
      } catch (e) { /* quota — ignore */ }
    }, 400);
  }

  // ------------------------------------------------------------------------------------------ selection

  var KIND_LIST = { object: 'objects', hotspot: 'hotspots', entrance: 'entrances', connector: 'connectors' };
  var KIND_MODE = { object: 'objects', hotspot: 'hotspots', entrance: 'entrances', connector: 'connectors' };

  function getSel() {
    if (!A.sel || !A.stage) return null;
    if (A.sel.kind === 'overlay') {
      var id = SM.cellOverlay(A.stage, A.sel.x, A.sel.y);
      return id ? { kind: 'overlay', id: id, x: A.sel.x, y: A.sel.y } : null;
    }
    var list = A.stage[KIND_LIST[A.sel.kind]] || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === A.sel.id) return list[i];
    return null;
  }
  function select(kind, id, extra) {
    A.sel = kind ? Object.assign({ kind: kind, id: id }, extra || {}) : null;
    renderSelection();
    renderElements();
    requestRender(false);
  }
  /** Selects a selection-stack entry (terrain entries clear the selection). */
  function selectItem(item) {
    if (!item || item.kind === 'terrain') return select(null);
    if (item.kind === 'overlay') return select('overlay', item.id, { x: item.x, y: item.y });
    select(item.kind, item.id, item.kind === 'hotspot' ? { rectIndex: item.rectIndex } : null);
  }
  function sameAsSel(item) {
    if (!A.sel || !item) return false;
    if (item.kind === 'overlay') return A.sel.kind === 'overlay' && A.sel.x === item.x && A.sel.y === item.y;
    return A.sel.kind === item.kind && A.sel.id === item.id;
  }
  function fixSelection() {
    if (A.sel && !getSel()) A.sel = null;
  }
  function itemCells(item) {
    if (!item) return null;
    if (item.kind === 'overlay' || item.kind === 'terrain') return [[item.x, item.y]];
    var e = SM.stackElement(A.stage, item);
    if (!e) return null;
    switch (item.kind) {
      case 'object': return SM.objectCells(e);
      case 'hotspot': return SM.rectListCells(item.rectIndex !== undefined && e.rects[item.rectIndex] ? [e.rects[item.rectIndex]] : e.rects);
      case 'entrance': return SM.entranceCells(A.stage, e);
      case 'connector': return e.from && e.to ? SM.connectorCells(e) : null;
    }
    return null;
  }
  function selectionCells() {
    var e = getSel();
    if (!e) return null;
    switch (A.sel.kind) {
      case 'overlay': return [[A.sel.x, A.sel.y]];
      case 'object': return SM.objectCells(e);
      case 'hotspot': return SM.rectListCells(e.rects);
      case 'entrance': return SM.entranceCells(A.stage, e);
      case 'connector': return e.from && e.to ? SM.connectorCells(e) : null;
    }
    return null;
  }
  function deleteSelection() {
    var e = getSel();
    if (!e) return;
    var kind = A.sel.kind;
    var sx = A.sel.x;
    var sy = A.sel.y;
    A.sel = null;
    hideStack();
    if (kind === 'overlay') {
      edit(function () { SM.setCellValue(A.stage, 'overlay', sx, sy, null); });
      return status('Removed ' + e.id + ' at ' + sx + ', ' + sy);
    }
    var listName = KIND_LIST[kind];
    edit(function () {
      A.stage[listName] = A.stage[listName].filter(function (x) { return x !== e; });
    });
    status('Deleted ' + kind + ' ' + e.id);
  }
  /** Moves the selection by one cell (arrow keys). */
  function nudgeSelection(dx, dy) {
    var e = getSel();
    if (!e) return false;
    var item = A.sel.kind === 'overlay' ? { kind: 'overlay', x: A.sel.x, y: A.sel.y } : { kind: A.sel.kind, id: A.sel.id, rectIndex: A.sel.rectIndex || 0 };
    var orig = A.sel.kind === 'overlay' ? { x: A.sel.x, y: A.sel.y } : JSON.parse(JSON.stringify(e));
    var moved;
    edit(function () { moved = SM.moveStackItem(A.stage, item, orig, dx, dy); });
    if (A.sel && A.sel.kind === 'overlay' && moved) { A.sel.x = moved.x; A.sel.y = moved.y; }
    renderSelection();
    return true;
  }

  /** The selection as a resize target: `{ item, box }` for hot-spot areas, objects and edge entrances. */
  var RESIZE_MODES = { select: true, hotspots: true, objects: true, entrances: true };
  function selectionItem() {
    if (!A.sel || A.sel.kind === 'overlay' || !getSel()) return null;
    return { kind: A.sel.kind, id: A.sel.id, rectIndex: A.sel.rectIndex || 0, label: A.sel.id };
  }
  function selectionBox() {
    if (!RESIZE_MODES[A.mode]) return null;
    var item = selectionItem();
    return item ? SM.itemBox(A.stage, item) : null;
  }
  var HANDLE_CURSOR = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };
  function startResize(handle) {
    var item = selectionItem();
    hideStack();
    A.drag = { kind: 'resize', item: item, handle: handle, orig: JSON.parse(JSON.stringify(SM.stackElement(A.stage, item))), changed: false };
  }
  function resizeMove(cell) {
    var d = A.drag;
    if (!cell || cell.fx === undefined) return;
    var before = JSON.stringify(SM.itemBox(A.stage, d.item));
    if (!d.changed) begin();
    var box = SM.resizeStackItem(A.stage, d.item, d.orig, d.handle, cell.fx, cell.fy);
    if (JSON.stringify(box) !== before) d.changed = true;
    requestRender(true);
    renderSelection();
    if (box) status('Resizing ' + d.item.id + ': ' + (box.x1 - box.x0) + ' × ' + (box.y1 - box.y0) + ' at ' + box.x0 + ', ' + box.y0);
  }
  /** Shift+arrows: move the right / bottom edge of the selection by one cell. */
  function growSelection(dw, dh) {
    var item = selectionItem();
    var box = item ? SM.itemBox(A.stage, item) : null;
    if (!box) return false;
    var orig = JSON.parse(JSON.stringify(SM.stackElement(A.stage, item)));
    edit(function () {
      if (dw && box.handles.indexOf('e') >= 0) SM.resizeStackItem(A.stage, item, orig, 'e', box.x1 + dw, 0);
      if (dh && box.handles.indexOf('s') >= 0) SM.resizeStackItem(A.stage, item, JSON.parse(JSON.stringify(SM.stackElement(A.stage, item))), 's', 0, box.y1 + dh);
    });
    renderSelection();
    return true;
  }
  function coverWhole(hotspotId) {
    edit(function () { SM.coverWholeStage(A.stage, hotspotId); });
    if (A.sel && A.sel.kind === 'hotspot') A.sel.rectIndex = 0;
    renderSelection();
    status('Hot spot ' + hotspotId + ' now covers the whole stage (' + A.stage.size.width + ' × ' + A.stage.size.depth + ')', 'ok');
  }

  // ------------------------------------------------------------------------------------------ selection stack popover

  var STACK_ICON = { terrain: '▭', overlay: '✿', hotspot: '◌', connector: '⇅', entrance: '⚑', object: '■' };
  function stackColor(item) {
    var d = A.defs;
    if (item.kind === 'terrain') { var t = SM.defById(d.terrain, item.id); return t ? t.color : '#111'; }
    if (item.kind === 'overlay') { var o = SM.defById(d.overlay, item.id); return o ? o.color : '#888'; }
    if (item.kind === 'hotspot') { var hs = SM.defById(d.hotspotTypes, item.type); return hs ? hs.color : '#888'; }
    if (item.kind === 'connector') { var c = SM.defById(d.connectorTypes, item.type); return c ? c.color : '#888'; }
    if (item.kind === 'entrance') return '#38bdf8';
    var e = SM.stackElement(A.stage, item);
    var od = e ? SM.objectDef(d, e) : null;
    return od ? od.color : '#888';
  }
  function showStack(cell, clientX, clientY) {
    var pop = $('stackPop');
    var stack = SM.stackAt(A.stage, A.defs, cell.x, cell.y);
    A.stackPop = { cell: cell, x: clientX, y: clientY };
    pop.innerHTML = '';
    var ground = stack[0];
    pop.appendChild(h('div', { class: 'sp-head' }, [
      h('strong', { text: 'At ' + cell.x + ', ' + cell.y }),
      h('span', { class: 'muted', text: ground && ground.id ? ' · level ' + ground.level + (ground.level ? ' (' + stories(ground.level) + ' st)' : '') + (ground.locked ? ' · 🔒 cell' : '') : '' }),
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'ghost small', text: '✕', title: 'Close (Esc)', onclick: hideStack }),
    ]));
    var ul = h('ul', { class: 'sp-list' });
    var topIdx = -1;
    stack.forEach(function (it, i) { if (it.movable) topIdx = i; });
    stack.forEach(function (it, i) {
      var on = sameAsSel(it) || (!A.sel && it.kind === 'terrain');
      var kindLabel = it.kind === 'terrain' ? 'ground' : it.kind === 'hotspot' ? 'hot spot' : it.kind === 'overlay' ? 'overlay item' : it.kind;
      ul.appendChild(h('li', { class: (on ? 'on ' : '') + (it.movable ? 'movable' : 'fixed'), title: it.movable ? 'Select — then drag on the map to move it' : 'Terrain is painted, not moved',
        onclick: function () { selectItem(it); A.stickySel = it.movable; showStack(cell, clientX, clientY); } }, [
        h('span', { class: 'dot', style: 'background:' + stackColor(it) }),
        h('span', { class: 'ic', text: STACK_ICON[it.kind] || '•' }),
        h('span', { class: 'lbl', text: (it.special ? '★ ' : '') + it.label }),
        it.locked && it.kind !== 'terrain' ? h('span', { class: 'tag', text: '🔒' }) : null,
        h('span', { class: 'tag', text: i === topIdx ? kindLabel + ' · top' : kindLabel }),
        it.kind === 'hotspot' ? h('button', { type: 'button', class: 'ghost small', title: 'Make this hot spot cover the whole stage', onclick: function (ev) {
          ev.stopPropagation();
          selectItem(it);
          coverWhole(it.id);
          hideStack();
        } }, ['⤢ all']) : null,
      ]));
    });
    pop.appendChild(ul);
    pop.appendChild(h('div', { class: 'sp-foot', text: topIdx >= 0 ? 'Drag to move the selected item · ↑↓←→ nudge · Del deletes' : 'Only ground here — paint it in the Terrain / Height modes' }));
    pop.hidden = false;
    var r = pop.getBoundingClientRect();
    pop.style.left = Math.min(window.innerWidth - r.width - 8, clientX + 14) + 'px';
    pop.style.top = Math.min(window.innerHeight - r.height - 8, clientY + 10) + 'px';
  }
  function hideStack() {
    A.stackPop = null;
    var pop = $('stackPop');
    if (pop) pop.hidden = true;
  }

  function selectDown(cell, ev) {
    hideStack();
    if (!cell || !cell.inside) return select(null);
    if (tool() === 'region') {
      A.region = null;
      A.drag = { kind: 'region', start: cell, end: cell };
      rectPreview();
      return;
    }
    var stack = SM.stackAt(A.stage, A.defs, cell.x, cell.y);
    // An item just picked from the stack list is grabbed even when something else is on top of it;
    // otherwise the click always takes the top item.
    var target = A.stickySel ? stack.filter(function (it) { return it.movable && sameAsSel(it); }).pop() || null : null;
    A.stickySel = false;
    if (!target) target = stack.filter(function (it) { return it.movable; }).pop() || null;
    if (target) selectItem(target);
    else select(null);
    var orig = null;
    if (target) orig = target.kind === 'overlay' ? { x: target.x, y: target.y } : JSON.parse(JSON.stringify(SM.stackElement(A.stage, target)));
    A.drag = { kind: 'grab', item: target, orig: orig, start: cell, moved: false, clientX: ev.clientX, clientY: ev.clientY };
  }
  function grabMove(cell) {
    var d = A.drag;
    if (!d.item || !cell) return;
    var dx = cell.x - d.start.x;
    var dy = cell.y - d.start.y;
    if (!d.moved && !dx && !dy) return;
    if (!d.moved) {
      begin();
      d.moved = true;
    }
    d.item = SM.moveStackItem(A.stage, d.item, d.orig, dx, dy);
    if (d.item.kind === 'overlay') A.sel = { kind: 'overlay', id: d.item.id, x: d.item.x, y: d.item.y };
    requestRender(true);
    status('Moving ' + d.item.label + (dx || dy ? ' by ' + dx + ', ' + dy : ''));
  }
  function grabEnd(d, cell, ev) {
    if (d.moved) {
      commit();
      renderSelection();
      status('Moved ' + d.item.label, 'ok');
      return;
    }
    if (d.start) showStack(d.start, ev.clientX, ev.clientY);
    requestRender(false); // the selection's resize handles appear once the drag is over
  }

  // ------------------------------------------------------------------------------------------ modes & tools

  function isPaintMode(m) { return m === 'base' || m === 'overlay' || m === 'height' || m === 'locks'; }
  function modeDef(m) { return MODES.filter(function (x) { return x.id === m; })[0] || MODES[0]; }
  function tool() {
    var t = A.toolByMode[A.mode];
    return modeDef(A.mode).tools.indexOf(t) >= 0 ? t : modeDef(A.mode).tools[0];
  }
  function setMode(m, keepSel) {
    if (!modeDef(m) || A.mode === m) {
      if (!keepSel) renderToolbar();
      return;
    }
    A.mode = m;
    A.drag = null;
    A.preview = null;
    hideStack();
    updateCursorBadge();
    if (!keepSel && A.sel && m !== 'select' && KIND_MODE[A.sel.kind] && KIND_MODE[A.sel.kind] !== m) select(null);
    renderToolbar();
    requestRender(true);
    savePrefs();
  }
  function setTool(t) {
    A.toolByMode[A.mode] = t;
    A.drag = null;
    A.preview = null;
    renderToolbar();
    requestRender(false);
    savePrefs();
  }

  function renderToolbar() {
    var ms = $('modeSeg');
    ms.innerHTML = '';
    MODES.forEach(function (m) {
      ms.appendChild(h('button', { type: 'button', class: 'seg-btn' + (A.mode === m.id ? ' on' : ''), title: m.label + ' (' + m.key + ')', onclick: function () { setMode(m.id); } }, [m.label, h('span', { class: 'k', text: m.key })]));
    });
    var ts = $('toolSeg');
    ts.innerHTML = '';
    var cur = tool();
    modeDef(A.mode).tools.forEach(function (t) {
      ts.appendChild(h('button', { type: 'button', class: 'seg-btn' + (cur === t ? ' on' : ''), title: TOOLS[t].tip + ' (' + TOOLS[t].key + ')', onclick: function () { setTool(t); } }, [TOOLS[t].label, h('span', { class: 'k', text: TOOLS[t].key })]));
    });
    $('brushWrap').hidden = !(isPaintMode(A.mode) && (cur === 'brush' || cur === 'erase' || cur === 'tunnel'));
    $('brushSize').value = String(A.brush);
    $('brushVal').textContent = String(A.brush);
    renderPalette();
    var ss = $('showSeg');
    ss.innerHTML = '';
    SHOW.forEach(function (s) {
      ss.appendChild(h('button', {
        type: 'button', class: 'seg-btn' + (A.show[s.id] ? ' on' : ''), title: s.tip || 'Show ' + s.label.toLowerCase(),
        onclick: function () {
          A.show[s.id] = !A.show[s.id];
          if (s.id === 'foliage' || s.id === 'hotspots') recompute();
          if (s.id === 'foliage' && A.foliagePrev) status('Foliage preview: ' + A.foliagePrev.count + ' random item(s) — ' + Object.keys(A.foliagePrev.byLevel).map(function (k) { return k + ' ' + A.foliagePrev.byLevel[k]; }).join(', ') + ' (faint; never saved)');
          renderToolbar();
          requestRender(true);
          savePrefs();
        },
      }, [s.label]));
    });
  }

  function swatch(label, color, on, onclick, opts) {
    var o = opts || {};
    return h('button', { type: 'button', class: 'swatch' + (on ? ' on' : ''), title: o.tip || label, onclick: onclick }, [
      h('span', { class: 'dot' + (o.void ? ' void' : ''), style: o.void ? '' : 'background:' + color }),
      label,
    ]);
  }

  function renderPalette() {
    var p = $('palette');
    p.innerHTML = '';
    if (!A.defs) return;
    var defs = A.defs;
    var m = A.mode;
    if (m === 'select') {
      if (tool() === 'arrow') {
        p.appendChild(h('span', { class: 'hint', text: 'Click a spot to see everything stacked there · drag to move the top item (or the one you picked) · Del deletes · arrows nudge' }));
      } else {
        p.appendChild(h('button', { type: 'button', class: 'ghost small', disabled: !A.region, onclick: copyRegion, title: 'Ctrl+C' }, ['Copy']));
        p.appendChild(h('button', { type: 'button', class: 'ghost small', disabled: !A.region, onclick: cutRegion, title: 'Ctrl+X' }, ['Cut']));
        p.appendChild(h('button', { type: 'button', class: 'ghost small', disabled: !readClipboard(), onclick: startPasteFromClipboard, title: 'Ctrl+V' }, ['Paste']));
        p.appendChild(h('button', { type: 'button', class: 'ghost small', disabled: !A.region, onclick: clearRegionNow, title: 'Del — removes overlay items and elements inside, keeps the ground' }, ['Clear']));
        p.appendChild(h('button', { type: 'button', class: 'ghost small', disabled: !A.region, onclick: openPrefabDialog }, ['Save as prefab…']));
        p.appendChild(h('span', { class: 'hint', text: A.region ? 'Region ' + A.region.w + '×' + A.region.h + ' at ' + A.region.x + ',' + A.region.y : 'Drag on the map to mark a region' }));
      }
    } else if (m === 'base') {
      defs.terrain.forEach(function (t) {
        p.appendChild(swatch(t.label, t.color, A.pal.base === t.id, function () { A.pal.base = t.id; renderPalette(); savePrefs(); }, { tip: t.label + (t.walkable === false ? ' (not walkable)' : '') }));
      });
      p.appendChild(swatch('Void', '', A.pal.base === null, function () { A.pal.base = null; renderPalette(); }, { void: true, tip: 'Outside the stage (for non-rectangular shapes)' }));
      p.appendChild(h('span', { class: 'tb-sep' }));
      p.appendChild(h('button', { type: 'button', class: 'ghost small height-jump', title: 'Raise or lower the ground (Height mode, key 3)', onclick: function () { setMode('height'); } }, ['▲▼ Raise / lower ground']));
    } else if (m === 'overlay') {
      defs.overlay.forEach(function (o) {
        p.appendChild(swatch(o.label, o.color, A.pal.overlay === o.id, function () { A.pal.overlay = o.id; renderPalette(); savePrefs(); }, { tip: o.label + (o.blocksMovement ? ' — blocks movement' : ' — walkable') }));
      });
    } else if (m === 'height') {
      p.appendChild(h('span', { class: 'tb-label strong', text: 'Click does:' }));
      var seg = h('div', { class: 'seg height-ops' });
      [['raise', '▲ Raise', 'Each click / brush stroke raises the ground one brick (+)'], ['lower', '▼ Lower', 'Each click / brush stroke lowers the ground one brick (−)'], ['set', '＝ Set to', 'Clicks set the ground to this level']].forEach(function (o) {
        seg.appendChild(h('button', { type: 'button', class: 'seg-btn op-' + o[0] + (A.pal.heightOp === o[0] ? ' on' : ''), title: o[2], onclick: function () { setHeightOp(o[0]); } }, [o[1]]));
      });
      p.appendChild(seg);
      var hv = numInput(A.pal.heightValue, function (v) { A.pal.heightValue = v; setHeightOp('set'); }, { min: 0, max: A.grid.maxHeight });
      p.appendChild(hv);
      p.appendChild(h('span', { class: 'hint', text: 'Works in both views · hold Shift for the opposite · + / − keys switch · 1 brick = 1 jump · ' + A.grid.bricksPerStory + ' bricks = 1 story · max ' + A.grid.maxHeight }));
    } else if (m === 'objects') {
      var opts = [
        { group: 'Objects', options: defs.objects.map(function (o) { return { value: o.id, label: o.label + ' (' + o.footprint.w + '×' + o.footprint.d + ', ' + o.height + ' high)' }; }) },
        { group: 'Special — keyed here, defined in the game', options: defs.specialObjects.map(function (o) { return { value: 'special:' + o.key, label: '★ ' + o.label + ' [' + o.key + ']' }; }) },
      ];
      p.appendChild(h('label', { class: 'tb-label' }, ['Place', selectEl(opts, A.pal.objectType, function (v) { A.pal.objectType = v; setTool('place'); savePrefs(); })]));
      p.appendChild(h('button', { type: 'button', class: 'ghost small', title: 'Register a new special object key (e.g. a big talking tree)', onclick: openSpecialDialog }, ['+ Special key…']));
      p.appendChild(h('span', { class: 'hint', text: 'click to place · drag to move · R rotates · Del deletes' }));
    } else if (m === 'hotspots') {
      defs.hotspotTypes.forEach(function (t) {
        p.appendChild(swatch(t.label, t.color, A.pal.hotspotType === t.id, function () { A.pal.hotspotType = t.id; renderPalette(); savePrefs(); }, { tip: t.description || t.label }));
      });
      if (A.pal.hotspotType === 'foliage') {
        var fol = SM.resolveFoliage(A.defs);
        var fseg = h('div', { class: 'seg' });
        SM.foliageLevels(A.defs).forEach(function (lv) {
          fseg.appendChild(h('button', { type: 'button', class: 'seg-btn' + (A.pal.foliageDensity === lv ? ' on' : ''), title: Math.round(fol.densities[lv] * 100) + '% of free cells', onclick: function () { A.pal.foliageDensity = lv; renderPalette(); savePrefs(); } }, [lv]));
        });
        p.appendChild(h('span', { class: 'tb-label', text: 'Amount' }));
        p.appendChild(fseg);
        p.appendChild(h('label', { class: 'tb-label' }, ['Mix', selectEl(Object.keys(fol.mixes).map(function (k) { return { value: k, label: k + ' (' + fol.mixes[k].join(', ') + ')' }; }), A.pal.foliageMix, function (v) { A.pal.foliageMix = v; savePrefs(); })]));
        p.appendChild(h('span', { class: 'hint', text: 'Outside zones: ' + fol.defaultDensity + ' · "none" keeps hand-placed trees the only foliage' }));
      } else {
        p.appendChild(h('span', { class: 'hint', text: 'Shift+drag adds an area to the selected hot spot' }));
      }
    } else if (m === 'entrances') {
      var eseg = h('div', { class: 'seg' });
      [[true, 'Required'], [false, 'Optional']].forEach(function (o) {
        eseg.appendChild(h('button', { type: 'button', class: 'seg-btn' + (!!A.pal.entranceRequired === o[0] ? ' on' : ''), title: o[0] ? 'Always kept' : 'The world builder may remove it', onclick: function () { A.pal.entranceRequired = o[0]; renderPalette(); savePrefs(); } }, [o[1]]));
      });
      p.appendChild(h('span', { class: 'tb-label', text: 'New entrances:' }));
      p.appendChild(eseg);
      p.appendChild(h('span', { class: 'hint', text: 'Edge: click / drag along (or just outside) the border · Interior: caves, doors, portals' }));
    } else if (m === 'connectors') {
      defs.connectorTypes.forEach(function (t) {
        p.appendChild(swatch(t.label, t.color, A.pal.connectorType === t.id, function () { A.pal.connectorType = t.id; renderPalette(); savePrefs(); }, { tip: connectorTip(t) }));
      });
      p.appendChild(checkbox('Auto-fill steps', A.pal.autoFill, function (v) { A.pal.autoFill = v; savePrefs(); }, 'Stairs / ramps set stepped heights on the cells between the landings'));
      p.appendChild(h('span', { class: 'hint', text: 'drag from landing to landing' }));
    } else if (m === 'locks') {
      var ls = h('div', { class: 'seg' });
      [[true, '🔒 Lock'], [false, 'Unlock']].forEach(function (o) {
        ls.appendChild(h('button', { type: 'button', class: 'seg-btn' + (A.pal.lock === o[0] ? ' on' : ''), onclick: function () { A.pal.lock = o[0]; renderPalette(); savePrefs(); } }, [o[1]]));
      });
      p.appendChild(ls);
      p.appendChild(h('span', { class: 'hint', text: 'Locked cells are never varied by the generator · Shift inverts' }));
    } else if (m === 'camera' && A.stage) {
      var ct = A.stage.cameraTrack || { mode: 'none', blendOutSeconds: 0.6, waypoints: [] };
      p.appendChild(h('label', { class: 'tb-label' }, ['Mode', selectEl([
        { value: 'none', label: 'None' },
        { value: 'playerProgress', label: 'Player Progress' },
        { value: 'entrySweep', label: 'Entry Sweep' },
      ], ct.mode || 'none', function (v) {
        edit(function () {
          if (!A.stage.cameraTrack) A.stage.cameraTrack = { mode: v, blendOutSeconds: 0.6, waypoints: [] };
          else A.stage.cameraTrack.mode = v;
        });
        renderPalette();
      })]));
      p.appendChild(h('label', { class: 'tb-label' }, ['Cue', selectEl([
        { value: 'canyon_descent', label: 'Canyon Descent' },
        { value: 'bridge_drop', label: 'Bridge Drop' },
        { value: 'cliff_glide', label: 'Cliff Glide' },
        { value: 'doorway_zoom', label: 'Doorway Zoom' },
        { value: 'custom', label: 'Custom' },
      ], ct.cueType || 'canyon_descent', function (v) {
        edit(function () {
          if (!A.stage.cameraTrack) A.stage.cameraTrack = { mode: 'playerProgress', blendOutSeconds: 0.6, returnToStageCamera: true, cueType: v, waypoints: [] };
          else A.stage.cameraTrack.cueType = v;
        });
      })]));
      p.appendChild(checkbox('Return to Stage Cam', ct.returnToStageCamera !== false, function (v) {
        edit(function () {
          if (!A.stage.cameraTrack) A.stage.cameraTrack = { mode: 'playerProgress', blendOutSeconds: 0.6, returnToStageCamera: v, waypoints: [] };
          else A.stage.cameraTrack.returnToStageCamera = v;
        });
      }, 'Swing straight back to the fixed-Z stage camera when this dramatic beat finishes'));
      p.appendChild(h('label', { class: 'tb-label' }, ['Blend Out (s)', numInput(ct.blendOutSeconds != null ? ct.blendOutSeconds : 0.6, function (v) {
        edit(function () {
          if (!A.stage.cameraTrack) A.stage.cameraTrack = { mode: 'playerProgress', blendOutSeconds: v || 0.6, waypoints: [] };
          else A.stage.cameraTrack.blendOutSeconds = Math.max(0.05, v || 0.6);
        });
      }, { min: 0.1, max: 5, step: 0.1 })]));
      var selIdx = A.sel && A.sel.kind === 'camWp' ? A.sel.idx : -1;
      var selWp = ct.waypoints && selIdx >= 0 ? ct.waypoints[selIdx] : null;
      if (selWp) {
        p.appendChild(h('label', { class: 'tb-label' }, ['yOff', numInput(selWp.yOffset, function (v) { edit(function () { selWp.yOffset = v; }); }, { min: -5, max: 25, step: 0.5 })]));
        p.appendChild(h('label', { class: 'tb-label' }, ['Pitch', numInput(selWp.pitch, function (v) { edit(function () { selWp.pitch = v; }); }, { min: -35, max: 60, step: 1 })]));
        p.appendChild(h('label', { class: 'tb-label' }, ['Zoom', numInput(selWp.zoom, function (v) { edit(function () { selWp.zoom = v; }); }, { min: 6, max: 45, step: 0.5 })]));
        p.appendChild(h('label', { class: 'tb-label' }, ['Handoff R', numInput(selWp.handoffRadius, function (v) { edit(function () { selWp.handoffRadius = Math.max(0.5, v); }); }, { min: 0.5, max: 20, step: 0.5 })]));
        p.appendChild(h('button', { type: 'button', class: 'ghost small', onclick: function () {
          edit(function () { A.stage.cameraTrack.waypoints.splice(selIdx, 1); A.sel = null; });
          renderPalette();
        } }, ['Delete Waypoint']));
      } else {
        p.appendChild(h('span', { class: 'hint', text: 'Click map to drop waypoints · drag to move · click waypoint to tune pitch/zoom/handoffRadius' }));
      }
      if (ct.waypoints && ct.waypoints.length) {
        p.appendChild(h('button', { type: 'button', class: 'ghost small', onclick: function () {
          edit(function () { delete A.stage.cameraTrack; A.sel = null; });
          renderPalette();
        } }, ['Clear Track']));
      }
    }
    if (CATALOGUE_TAB[m] && m !== 'height' && m !== 'entrances' && m !== 'locks') {
      p.appendChild(h('button', { type: 'button', class: 'ghost small', title: 'Edit these in the catalogue', onclick: function () { openCatalogue(CATALOGUE_TAB[m]); } }, ['⚙ Catalogue']));
    }
  }

  var CATALOGUE_TAB = { base: 'terrain', overlay: 'overlay', height: 'grid', objects: 'objects', hotspots: 'hotspotTypes', entrances: 'grid', connectors: 'connectorTypes', locks: 'grid' };
  function openCatalogue(tab) {
    window.CatalogueEditor.open({
      defs: A.defs,
      tab: tab,
      onSaved: function (json) {
        A.defs = json.definitions;
        A.grid = json.grid;
        if (A.pal.base !== null && !SM.defById(A.defs.terrain, A.pal.base)) A.pal.base = A.defs.terrain.length ? A.defs.terrain[0].id : null;
        if (!SM.defById(A.defs.overlay, A.pal.overlay) && A.defs.overlay.length) A.pal.overlay = A.defs.overlay[0].id;
        if (!SM.defById(A.defs.hotspotTypes, A.pal.hotspotType) && A.defs.hotspotTypes.length) A.pal.hotspotType = A.defs.hotspotTypes[0].id;
        if (!SM.defById(A.defs.connectorTypes, A.pal.connectorType) && A.defs.connectorTypes.length) A.pal.connectorType = A.defs.connectorTypes[0].id;
        if (A.variant) exitVariant(true);
        recompute();
        renderToolbar();
        renderPanels();
        requestRender(true);
        refreshList();
        var imp = json.impact || [];
        if (imp.length) status('Catalogue saved — ' + imp.length + ' stage(s) now have new errors: ' + imp.map(function (i) { return i.id + ' (' + i.firstError + ')'; }).join('; '), 'warn');
        else status('Catalogue saved', 'ok');
      },
    });
  }

  function setHeightOp(op) {
    A.pal.heightOp = op;
    renderPalette();
    savePrefs();
    updateCursorBadge();
    status(op === 'raise' ? '▲ Clicks now raise the ground' : op === 'lower' ? '▼ Clicks now lower the ground' : '＝ Clicks now set the ground to level ' + A.pal.heightValue);
  }
  /** The little "what a click does" badge next to the pointer (Height mode). */
  var cursorState = { x: 0, y: 0, over: false, shift: false };
  function updateCursorBadge() {
    var b = $('cursorBadge');
    if (!b) return;
    if (!cursorState.over || A.mode !== 'height' || A.variant || A.paste || tool() === 'pick') {
      b.hidden = true;
      return;
    }
    var op = A.pal.heightOp;
    if (cursorState.shift && op !== 'set') op = op === 'raise' ? 'lower' : 'raise';
    b.hidden = false;
    b.className = 'cursor-badge op-' + op;
    b.textContent = op === 'raise' ? '▲ +1' : op === 'lower' ? '▼ −1' : '＝ ' + A.pal.heightValue;
    b.style.left = cursorState.x + 14 + 'px';
    b.style.top = cursorState.y + 12 + 'px';
  }

  function connectorTip(t) {
    var parts = [t.label + ':'];
    if (t.adjacentOnly) parts.push('joins neighbouring cells');
    if (t.maxRisePerCell) parts.push('climbs ≤ ' + t.maxRisePerCell + ' brick per cell');
    if (t.maxRise) parts.push('climbs ≤ ' + t.maxRise + ' bricks');
    if (t.sameLevel) parts.push('level landings');
    if (t.crossesGap) parts.push('crosses a gap');
    if (t.maxSpan) parts.push('spans ≤ ' + t.maxSpan);
    return parts.join(' ');
  }

  // ------------------------------------------------------------------------------------------ pointer

  function clampCell(c) {
    return { x: clamp(c.x, 0, A.stage.size.width - 1), y: clamp(c.y, 0, A.stage.size.depth - 1), inside: true };
  }
  function linePoints(a, b) {
    var pts = [];
    var x0 = a.x, y0 = a.y, x1 = b.x, y1 = b.y;
    var dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    var sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    var err = dx + dy;
    for (var guard = 0; guard < 1000; guard++) {
      pts.push({ x: x0, y: y0 });
      if (x0 === x1 && y0 === y1) break;
      var e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
    return pts;
  }

  function applyCells(cells, ev) {
    var s = A.stage;
    var m = A.mode;
    var t = tool();
    var solid = cells.filter(function (c) { return !SM.isVoid(s, c[0], c[1]); });
    if (m === 'height') {
      var op = A.pal.heightOp;
      if (ev && ev.shiftKey && op !== 'set') op = op === 'raise' ? 'lower' : 'raise';
      if (op === 'set') return SM.paintCells(s, 'height', solid, clamp(A.pal.heightValue, 0, A.grid.maxHeight));
      return SM.adjustHeights(s, solid, op === 'raise' ? 1 : -1, A.grid.maxHeight);
    }
    if (m === 'locks') {
      var v = t === 'erase' ? false : A.pal.lock;
      if (ev && ev.shiftKey) v = !v;
      return SM.paintCells(s, 'locks', solid, v);
    }
    if (m === 'overlay') return SM.paintCells(s, 'overlay', solid, t === 'erase' ? null : A.pal.overlay);
    if (m === 'base') return SM.paintCells(s, 'base', cells, t === 'erase' ? null : A.pal.base);
    return 0;
  }

  function paintAt(cell) {
    var st = A.stroke;
    var pts = st.last && (st.last.x !== cell.x || st.last.y !== cell.y) ? linePoints(st.last, cell) : [cell];
    var cells = [];
    pts.forEach(function (p) {
      SM.brushCells(A.stage, p.x, p.y, A.brush).forEach(function (c) {
        var k = c[0] + ',' + c[1];
        if (st.visited[k]) return;
        st.visited[k] = true;
        cells.push(c);
      });
    });
    st.last = { x: cell.x, y: cell.y };
    if (cells.length) applyCells(cells, st.ev);
  }

  function pickFrom(cell) {
    var s = A.stage;
    if (A.mode === 'base') A.pal.base = SM.cellTerrain(s, cell.x, cell.y);
    else if (A.mode === 'overlay') {
      var o = SM.cellOverlay(s, cell.x, cell.y);
      if (o) A.pal.overlay = o;
    } else if (A.mode === 'height') {
      A.pal.heightValue = SM.cellHeight(s, cell.x, cell.y);
      A.pal.heightOp = 'set';
    } else if (A.mode === 'locks') A.pal.lock = SM.cellLocked(s, cell.x, cell.y);
    if (tool() === 'pick') A.toolByMode[A.mode] = 'brush';
    renderToolbar();
    savePrefs();
    status('Picked ' + describeCell(cell));
  }

  function onDown(cell, ev, view) {
    if (!A.stage) return;
    if (A.paste) {
      if (cell && cell.inside) placePaste(cell, ev);
      return;
    }
    if (A.variant) {
      exitVariant(true);
      status('Left the variant preview — you are editing the authored stage again', 'warn');
      return;
    }
    A.flash = null;
    A.hover = cell;
    var m = A.mode;
    var t = tool();
    if (view === 'map' && selectionBox()) {
      var handle = mapView.handleAt(ev);
      if (handle) return startResize(handle);
    }
    if (isPaintMode(m)) {
      if (!cell || !cell.inside) return;
      if (ev.altKey || t === 'pick') return pickFrom(cell);
      if (t === 'brush' || t === 'erase') {
        begin();
        A.stroke = { visited: {}, last: null, ev: { shiftKey: ev.shiftKey } };
        paintAt(cell);
        requestRender(true);
        return;
      }
      if (t === 'rect') {
        A.drag = { kind: 'paintRect', start: cell, end: cell, ev: { shiftKey: ev.shiftKey } };
        rectPreview();
        return;
      }
      if (t === 'tunnel') {
        A.drag = { kind: 'tunnel', start: cell, end: cell };
        tunnelPreview();
        return;
      }
      if (t === 'fill') {
        var layer = m === 'locks' ? 'locks' : m;
        var cells = SM.floodFillCells(A.stage, layer, cell.x, cell.y);
        edit(function () { applyCells(cells, ev); });
        status('Filled ' + cells.length + ' cell(s)');
        return;
      }
    }
    if (m === 'select') return selectDown(cell, ev);
    if (m === 'objects') return objectsDown(cell, ev);
    if (m === 'hotspots') return hotspotsDown(cell, ev);
    if (m === 'entrances') return entrancesDown(cell, ev, view);
    if (m === 'connectors') return connectorsDown(cell, ev);
    if (m === 'camera') return cameraDown(cell, ev);
  }

  function onMove(cell, ev, view) {
    if (!A.stage) return;
    cursorState.x = ev.clientX;
    cursorState.y = ev.clientY;
    cursorState.over = !!cell;
    cursorState.shift = ev.shiftKey;
    updateCursorBadge();
    if (view === 'map') {
      var hn = !A.drag && selectionBox() ? mapView.handleAt(ev) : A.drag && A.drag.kind === 'resize' ? A.drag.handle : null;
      $('mapCanvas').style.cursor = hn ? HANDLE_CURSOR[hn] : '';
    }
    A.hover = cell;
    updateHoverInfo(cell);
    if (A.stroke) {
      if (cell && cell.inside) {
        paintAt(cell);
        requestRender(true);
      }
      return;
    }
    if (A.drag) {
      dragMove(cell, ev);
      return;
    }
    hoverPreview(cell);
    requestRender(false);
  }

  function onUp(cell, ev) {
    if (A.stroke) {
      A.stroke = null;
      commit();
      return;
    }
    if (A.drag) dragEnd(cell, ev);
  }

  function onLeave() {
    cursorState.over = false;
    updateCursorBadge();
    A.hover = null;
    if (!A.drag) A.preview = null;
    $('hoverInfo').textContent = '';
    requestRender(false);
  }

  function describeCell(c) {
    var s = viewState().stage;
    if (!c || !c.inside) return '';
    var t = SM.cellTerrain(s, c.x, c.y);
    var parts = ['x ' + c.x + ', y ' + c.y];
    if (!t) return parts.concat(['void']).join(' · ');
    var lvl = SM.cellHeight(s, c.x, c.y);
    parts.push(t);
    parts.push('level ' + lvl + (lvl ? ' (' + stories(lvl) + ' st)' : ''));
    var o = SM.cellOverlay(s, c.x, c.y);
    if (o) parts.push(o);
    var ob = null;
    for (var oi = s.objects.length - 1; oi >= 0 && !ob; oi--) {
      var so = s.objects[oi];
      if (c.x >= so.x && c.y >= so.y && c.x < so.x + so.w && c.y < so.y + so.d) ob = so;
    }
    if (ob) parts.push((ob.type === 'special' ? '★ ' : '') + SM.objectLabel(A.defs, ob));
    if (SM.cellLocked(s, c.x, c.y)) parts.push('🔒');
    var R = viewState().reach;
    if (R && R.walk) {
      var i = c.y * s.size.width + c.x;
      parts.push(!R.walk[i] ? 'blocked' : R.reachable[i] ? 'reachable' : 'UNREACHABLE');
    }
    if (A.variant && A.variant.changedSet[c.y * s.size.width + c.x]) parts.push('varied');
    return parts.join(' · ');
  }
  function updateHoverInfo(cell) {
    $('hoverInfo').textContent = describeCell(cell);
  }

  function rectFromDrag(d) {
    var a = clampCell(d.start);
    var b = clampCell(d.end);
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 };
  }
  function tunnelPreview() {
    var d = A.drag;
    var cells = SM.rectCells(d.start.x, d.start.y, d.start.x, d.start.y);
    var n = Math.max(Math.abs(d.end.x - d.start.x), Math.abs(d.end.y - d.start.y));
    for (var i = 1; i <= n; i++) cells.push([Math.round(d.start.x + ((d.end.x - d.start.x) * i) / n), Math.round(d.start.y + ((d.end.y - d.start.y) * i) / n)]);
    A.preview = { cells: cells, ok: true };
    status('Tunnel ' + d.start.x + ',' + d.start.y + ' → ' + d.end.x + ',' + d.end.y + ' (winds on release; width ' + A.brush + ')');
    requestRender(false);
  }
  function rectPreview() {
    var r = rectFromDrag(A.drag);
    A.preview = { cells: SM.rectCells(r.x, r.y, r.x + r.w - 1, r.y + r.h - 1), ok: true };
    status(r.w + ' × ' + r.h + ' cells');
    requestRender(false);
  }

  function hoverPreview(cell) {
    A.preview = null;
    if (!cell) return;
    if (A.paste) {
      if (cell.inside) A.preview = { cells: pastePreviewCells(cell), ok: true };
      return;
    }
    if (A.mode === 'objects' && tool() === 'place' && cell.inside && !objectAt(cell.x, cell.y)) {
      var spec = objectSpec(A.pal.objectType);
      if (spec.def) {
        var pos = placePos(cell, spec.def.footprint.w, spec.def.footprint.d);
        var probe = { x: pos.x, y: pos.y, w: spec.def.footprint.w, d: spec.def.footprint.d };
        var cells = SM.objectCells(probe);
        var ok = cells.every(function (c) { return !SM.isVoid(A.stage, c[0], c[1]) && !objectAt(c[0], c[1]); });
        A.preview = { cells: cells, ok: ok };
      }
    }
    if (A.mode === 'entrances' && tool() === 'edge' && A.stage) {
      var side = sideFor(cell);
      if (side) {
        var cc = clampCell(cell);
        var pos2 = side === 'north' || side === 'south' ? cc.x : cc.y;
        A.preview = { cells: SM.entranceCells(A.stage, { side: side, start: pos2, width: 1 }), ok: true };
      }
    }
  }

  function dragMove(cell, ev) {
    var d = A.drag;
    if (!cell) return;
    if (d.kind === 'grab') return grabMove(cell);
    if (d.kind === 'tunnel') {
      if (!cell.inside) return;
      d.end = cell;
      return tunnelPreview();
    }
    if (d.kind === 'resize') return resizeMove(cell);
    if (d.kind === 'region') {
      d.end = cell;
      return rectPreview();
    }
    if (d.kind === 'paintRect' || d.kind === 'hsRect') {
      d.end = cell;
      rectPreview();
      return;
    }
    if (d.kind === 'moveObj') {
      var o = findById(A.stage.objects, d.id);
      if (!o || !cell.inside) return;
      var nx = clamp(cell.x - d.dx, 0, A.stage.size.width - o.w);
      var ny = clamp(cell.y - d.dy, 0, A.stage.size.depth - o.d);
      if (nx === o.x && ny === o.y) return;
      if (!d.moved) {
        begin();
        d.moved = true;
      }
      o.x = nx;
      o.y = ny;
      requestRender(true);
      status('Moving ' + SM.objectLabel(A.defs, o) + ' to ' + nx + ', ' + ny);
      return;
    }
    if (d.kind === 'entrance') {
      var cc = clampCell(cell);
      d.b = d.side === 'north' || d.side === 'south' ? cc.x : cc.y;
      entrancePreview();
      return;
    }
    if (d.kind === 'conn') {
      if (!cell.inside) return;
      d.to = snapStraight(d.from, cell, A.pal.connectorType);
      connPreview();
    }
    if (d.kind === 'camWp') {
      var ct = A.stage.cameraTrack;
      if (!ct || !ct.waypoints || !ct.waypoints[d.idx]) return;
      var nx = clamp(cell.x + 0.5, 0, A.stage.size.width);
      var nz = clamp(cell.y + 0.5, 0, A.stage.size.depth);
      if (!d.moved) { begin(); d.moved = true; }
      ct.waypoints[d.idx].x = Math.round(nx * 10) / 10;
      ct.waypoints[d.idx].z = Math.round(nz * 10) / 10;
      requestRender(false);
    }
  }

  function dragEnd(cell, ev) {
    var d = A.drag;
    A.drag = null;
    A.preview = null;
    if (d.kind === 'paintRect') {
      var r = rectFromDrag(d);
      var cells = SM.rectCells(r.x, r.y, r.x + r.w - 1, r.y + r.h - 1);
      edit(function () { applyCells(cells, d.ev); });
      status('Painted ' + cells.length + ' cell(s)');
      return;
    }
    if (d.kind === 'hsRect') return finishHotspotRect(d);
    if (d.kind === 'grab') return grabEnd(d, cell, ev);
    if (d.kind === 'tunnel') {
      if (d.start.x === d.end.x && d.start.y === d.end.y) return status('Drag from one point to another to carve a tunnel', 'warn');
      var floor = A.pal.base || 'cave_floor';
      var floorDef = SM.defById(A.defs.terrain, floor);
      if (!floorDef || floorDef.walkable === false) floor = 'cave_floor';
      var res;
      edit(function () {
        res = SM.carveTunnel(A.stage, { x: d.start.x, y: d.start.y }, { x: d.end.x, y: d.end.y }, { width: A.brush, floor: floor, meander: 0.55, seed: A.stage.id + '|' + A.undo.length, defs: A.defs });
      });
      return status('Carved a ' + A.brush + '-wide tunnel: ' + res.carved + ' cells of ' + floor + ', sloping ' + SM.cellHeight(A.stage, d.start.x, d.start.y) + ' → ' + SM.cellHeight(A.stage, d.end.x, d.end.y), 'ok');
    }
    if (d.kind === 'resize') {
      if (d.changed) {
        commit();
        var bx = SM.itemBox(A.stage, d.item);
        status('Resized ' + d.item.id + (bx ? ' to ' + (bx.x1 - bx.x0) + ' × ' + (bx.y1 - bx.y0) : ''), 'ok');
      } else if (A.pending) {
        A.pending = null;
      }
      renderSelection();
      requestRender(true);
      return;
    }
    if (d.kind === 'region') {
      A.region = rectFromDrag(d);
      renderPalette();
      renderPrefabs();
      requestRender(false);
      return status('Region ' + A.region.w + ' × ' + A.region.h + ' at ' + A.region.x + ', ' + A.region.y + ' — Ctrl+C copy · Ctrl+X cut · Del clear · or save it as a prefab', 'ok');
    }
    if (d.kind === 'moveObj') {
      if (d.moved) commit();
      requestRender(false);
      return;
    }
    if (d.kind === 'camWp') {
      if (d.moved) commit();
      renderPalette();
      return;
    }
    if (d.kind === 'entrance') return finishEntrance(d);
    if (d.kind === 'conn') return finishConnector(d);
  }

  // ------------------------------------------------------------------------------------------ objects

  function findById(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function objectAt(x, y) {
    var list = A.stage.objects;
    for (var i = list.length - 1; i >= 0; i--) {
      var o = list[i];
      if (x >= o.x && y >= o.y && x < o.x + o.w && y < o.y + o.d) return o;
    }
    return null;
  }
  function objectSpec(value) {
    if (typeof value === 'string' && value.indexOf('special:') === 0) {
      var key = value.slice(8);
      return { type: 'special', key: key, def: SM.specialDef(A.defs, key) };
    }
    return { type: value, key: null, def: SM.defById(A.defs.objects, value) };
  }
  function placePos(cell, w, d) {
    return {
      x: clamp(cell.x - Math.floor((w - 1) / 2), 0, Math.max(0, A.stage.size.width - w)),
      y: clamp(cell.y - Math.floor((d - 1) / 2), 0, Math.max(0, A.stage.size.depth - d)),
    };
  }
  function objectsDown(cell) {
    if (!cell || !cell.inside) return select(null);
    var o = objectAt(cell.x, cell.y);
    if (o) {
      select('object', o.id);
      A.drag = { kind: 'moveObj', id: o.id, dx: cell.x - o.x, dy: cell.y - o.y, moved: false };
      return;
    }
    var spec = objectSpec(A.pal.objectType);
    if (!spec.def) return status('Choose an object type to place', 'warn');
    var fp = spec.def.footprint;
    var pos = placePos(cell, fp.w, fp.d);
    var ob = { id: SM.nextId(A.stage.objects, spec.key || spec.type), type: spec.type, x: pos.x, y: pos.y, w: fp.w, d: fp.d, height: spec.def.height, facing: 'south', locked: spec.type === 'special' };
    if (spec.key) {
      ob.key = spec.key;
      ob.label = spec.def.label;
    }
    edit(function () { A.stage.objects.push(ob); });
    select('object', ob.id);
    status('Placed ' + SM.objectLabel(A.defs, ob) + (spec.key ? ' — special key "' + spec.key + '" must be implemented in the game' : ''), 'ok');
  }
  function rotateObject(o) {
    edit(function () {
      var w = o.w;
      o.w = o.d;
      o.d = w;
      var sides = ['north', 'east', 'south', 'west'];
      o.facing = sides[(sides.indexOf(o.facing || 'south') + 1) % 4];
      o.x = clamp(o.x, 0, Math.max(0, A.stage.size.width - o.w));
      o.y = clamp(o.y, 0, Math.max(0, A.stage.size.depth - o.d));
    });
  }

  // ------------------------------------------------------------------------------------------ hot spots

  function hotspotsAt(x, y) {
    return A.stage.hotspots.filter(function (hs) {
      return (hs.rects || []).some(function (r) { return SM.rectContains(r, x, y); });
    }).reverse();
  }
  function hotspotsDown(cell, ev) {
    if (!cell || !cell.inside) return;
    A.drag = { kind: 'hsRect', start: cell, end: cell, add: ev.shiftKey && A.sel && A.sel.kind === 'hotspot' && getSel() };
    rectPreview();
  }
  function defaultParams(typeId) {
    var def = SM.defById(A.defs.hotspotTypes, typeId);
    var out = {};
    if (def && def.params) Object.keys(def.params).forEach(function (k) { if (def.params[k].default !== undefined) out[k] = def.params[k].default; });
    return out;
  }
  function finishHotspotRect(d) {
    var r = rectFromDrag(d);
    if (!d.add && r.w === 1 && r.h === 1) {
      var here = hotspotsAt(r.x, r.y);
      if (here.length) {
        var ri = here[0].rects.findIndex(function (q) { return SM.rectContains(q, r.x, r.y); });
        return select('hotspot', here[0].id, { rectIndex: Math.max(0, ri) });
      }
    }
    if (d.add) {
      var target = d.add;
      edit(function () { target.rects.push(r); });
      select('hotspot', target.id);
      status('Added a ' + r.w + '×' + r.h + ' area to ' + target.id);
      return;
    }
    var def = SM.defById(A.defs.hotspotTypes, A.pal.hotspotType);
    var params = defaultParams(A.pal.hotspotType);
    if (A.pal.hotspotType === 'foliage') {
      params.density = A.pal.foliageDensity || 'medium';
      params.mix = A.pal.foliageMix || 'any';
    }
    var hs = { id: SM.nextId(A.stage.hotspots, A.pal.hotspotType), type: A.pal.hotspotType, label: '', rects: [r], params: params, locked: false };
    edit(function () { A.stage.hotspots.push(hs); });
    select('hotspot', hs.id);
    status('Added ' + (def ? def.label : hs.type) + ' hot spot ' + hs.id, 'ok');
  }

  // ------------------------------------------------------------------------------------------ entrances

  function entranceAt(x, y) {
    var list = A.stage.entrances;
    for (var i = list.length - 1; i >= 0; i--) {
      var cells = SM.entranceCells(A.stage, list[i]);
      for (var k = 0; k < cells.length; k++) if (cells[k][0] === x && cells[k][1] === y) return list[i];
    }
    return null;
  }
  function sideFor(cell) {
    var W = A.stage.size.width;
    var Dp = A.stage.size.depth;
    if (cell.y < 0) return 'north';
    if (cell.y >= Dp) return 'south';
    if (cell.x < 0) return 'west';
    if (cell.x >= W) return 'east';
    return SM.edgeSideOf(A.stage, cell.x, cell.y);
  }
  function entrancesDown(cell) {
    if (!cell) return;
    var cc = clampCell(cell);
    var existing = entranceAt(cc.x, cc.y);
    var t = tool();
    if (existing) return select('entrance', existing.id);
    if (t === 'interior') {
      if (!cell.inside) return;
      var e = { id: SM.nextId(A.stage.entrances, 'interior'), side: 'interior', at: { x: cell.x, y: cell.y }, facing: 'south', tags: [], required: A.pal.entranceRequired, locked: false };
      edit(function () { A.stage.entrances.push(e); });
      select('entrance', e.id);
      return status('Added interior entrance ' + e.id, 'ok');
    }
    var side = sideFor(cell);
    if (!side) return status('Click on (or just outside) the stage edge to add an edge entrance — use Interior for caves and doors', 'warn');
    var pos = side === 'north' || side === 'south' ? cc.x : cc.y;
    A.drag = { kind: 'entrance', side: side, a: pos, b: pos };
    entrancePreview();
  }
  function entrancePreview() {
    var d = A.drag;
    var start = Math.min(d.a, d.b);
    var width = Math.abs(d.a - d.b) + 1;
    A.preview = { cells: SM.entranceCells(A.stage, { side: d.side, start: start, width: width }), ok: true };
    status(d.side + ' entrance, ' + width + ' wide');
    requestRender(false);
  }
  function finishEntrance(d) {
    var e = { id: SM.nextId(A.stage.entrances, d.side), side: d.side, start: Math.min(d.a, d.b), width: Math.abs(d.a - d.b) + 1, tags: ['overworld'], required: A.pal.entranceRequired, locked: false };
    edit(function () { A.stage.entrances.push(e); });
    select('entrance', e.id);
    status('Added ' + d.side + ' entrance ' + e.id, 'ok');
  }

  // ------------------------------------------------------------------------------------------ connectors

  function connectorAt(x, y) {
    var list = A.stage.connectors;
    for (var i = list.length - 1; i >= 0; i--) {
      var cells = list[i].from && list[i].to ? SM.connectorCells(list[i]) : [];
      for (var k = 0; k < cells.length; k++) if (cells[k][0] === x && cells[k][1] === y) return list[i];
    }
    return null;
  }
  function snapStraight(from, cell, typeId) {
    var dx = cell.x - from.x;
    var dy = cell.y - from.y;
    var to = Math.abs(dx) >= Math.abs(dy) ? { x: cell.x, y: from.y } : { x: from.x, y: cell.y };
    var def = SM.defById(A.defs.connectorTypes, typeId);
    if (def && def.adjacentOnly) {
      to = { x: from.x + Math.sign(to.x - from.x), y: from.y + Math.sign(to.y - from.y) };
    }
    return to;
  }
  function cameraDown(cell, ev) {
    if (!cell || !A.stage) return;
    var ct = A.stage.cameraTrack;
    var wps = ct && ct.waypoints ? ct.waypoints : [];
    var wx = cell.x + 0.5;
    var wz = cell.y + 0.5;
    for (var i = 0; i < wps.length; i++) {
      if (Math.hypot(wps[i].x - wx, wps[i].z - wz) <= 1.2) {
        A.sel = { kind: 'camWp', idx: i };
        A.drag = { kind: 'camWp', idx: i, moved: false };
        renderPalette();
        requestRender(false);
        return;
      }
    }
    edit(function () {
      if (!A.stage.cameraTrack) A.stage.cameraTrack = { mode: 'playerProgress', blendOutSeconds: 0.6, waypoints: [] };
      if (A.stage.cameraTrack.mode === 'none') A.stage.cameraTrack.mode = 'playerProgress';
      A.stage.cameraTrack.waypoints.push({ x: wx, z: wz, yOffset: 4, pitch: 18, zoom: 18, handoffRadius: 3.5 });
      A.sel = { kind: 'camWp', idx: A.stage.cameraTrack.waypoints.length - 1 };
    });
    renderPalette();
    requestRender(false);
  }

  function connectorsDown(cell) {
    if (!cell || !cell.inside) return;
    var existing = connectorAt(cell.x, cell.y);
    A.drag = { kind: 'conn', from: { x: cell.x, y: cell.y }, to: { x: cell.x, y: cell.y }, existing: existing };
    connPreview();
  }
  function connSummary(c) {
    var hf = SM.cellHeight(A.stage, c.from.x, c.from.y);
    var ht = SM.cellHeight(A.stage, c.to.x, c.to.y);
    var line = SM.connectorLine(c.from, c.to);
    return 'rise ' + Math.abs(ht - hf) + ' brick' + (Math.abs(ht - hf) === 1 ? '' : 's') + ' over ' + line.dist + ' cell' + (line.dist === 1 ? '' : 's');
  }
  function connPreview() {
    var d = A.drag;
    if (d.to.x === d.from.x && d.to.y === d.from.y) {
      A.preview = { cells: [[d.from.x, d.from.y]], ok: true };
      status('Drag to the other landing');
      return requestRender(false);
    }
    var cand = { id: '_preview', type: A.pal.connectorType, from: d.from, to: d.to };
    var problems = SM.connectorProblems(A.stage, A.defs, cand);
    var def = SM.defById(A.defs.connectorTypes, cand.type);
    A.preview = { cells: SM.connectorCells(cand), ok: problems.length === 0 };
    var autoNote = def && def.fillBetween && A.pal.autoFill ? ' (steps auto-filled)' : '';
    if (problems.length && def && def.fillBetween && A.pal.autoFill) {
      // heights between the landings get auto-filled, so only report problems that survive that
      var probe = SM.cloneStage(A.stage);
      SM.autoFillConnectorHeights(probe, cand, A.defs);
      problems = SM.connectorProblems(probe, A.defs, cand);
      A.preview.ok = problems.length === 0;
    }
    status((def ? def.label : cand.type) + ': ' + connSummary(cand) + autoNote + (problems.length ? ' — ' + problems[0] : ' ✓'), problems.length ? 'err' : 'ok');
    requestRender(false);
  }
  function finishConnector(d) {
    if (d.to.x === d.from.x && d.to.y === d.from.y) {
      if (d.existing) return select('connector', d.existing.id);
      return status('Drag from one landing to the other to place a connector', 'warn');
    }
    var type = A.pal.connectorType;
    var def = SM.defById(A.defs.connectorTypes, type);
    var c = { id: SM.nextId(A.stage.connectors, type), type: type, from: d.from, to: d.to, width: 1, locked: false };
    edit(function () {
      A.stage.connectors.push(c);
      if (A.pal.autoFill && def && def.fillBetween) SM.autoFillConnectorHeights(A.stage, c, A.defs);
    });
    select('connector', c.id);
    var problems = SM.connectorProblems(A.stage, A.defs, c);
    status('Added ' + (def ? def.label.toLowerCase() : type) + ' ' + c.id + (problems.length ? ' — ' + problems[0] : ''), problems.length ? 'warn' : 'ok');
  }

  // ------------------------------------------------------------------------------------------ regions, clipboard, prefabs

  var CLIP_KEY = 'stageCreator.clipboard';
  function readClipboard() {
    try { return JSON.parse(localStorage.getItem(CLIP_KEY) || 'null'); } catch (e) { return null; }
  }
  function copyRegion() {
    if (!A.region) return status('Mark a region first (Select → Region, M)', 'warn');
    var clip = SM.extractRegion(A.stage, A.region);
    try { localStorage.setItem(CLIP_KEY, JSON.stringify({ clip: clip, from: A.stage.id, at: Date.now() })); } catch (e) { return status('Could not store the clipboard: ' + e, 'err'); }
    renderPalette();
    renderPrefabs();
    status('Copied ' + clip.size.width + '×' + clip.size.depth + ' (' + clip.objects.length + ' objects, ' + clip.hotspots.length + ' hot spots, ' + clip.connectors.length + ' connectors) — Ctrl+V to paste, here or in another stage', 'ok');
    return true;
  }
  function clearRegionNow() {
    if (!A.region) return;
    var rep;
    edit(function () { rep = SM.clearRegion(A.stage, A.region); });
    fixSelection();
    renderSelection();
    status('Cleared ' + rep.overlay + ' overlay item(s), ' + rep.objects + ' object(s), ' + rep.hotspots + ' hot-spot area(s), ' + rep.connectors + ' connector(s), ' + rep.entrances + ' entrance(s)');
  }
  function cutRegion() {
    if (copyRegion()) clearRegionNow();
  }
  function startPaste(clip, label) {
    hideStack();
    A.paste = { clip: clip, label: label };
    A.drag = null;
    updatePasteBanner();
    status('Pasting ' + label + ' (' + clip.size.width + '×' + clip.size.depth + ') — click to place · Shift-click places several · R rotates · Esc cancels');
    hoverPreview(A.hover);
    requestRender(false);
  }
  function startPasteFromClipboard() {
    var cb = readClipboard();
    if (!cb || !cb.clip) return status('The clipboard is empty — copy a region first', 'warn');
    startPaste(cb.clip, 'clipboard from ' + cb.from);
  }
  function stopPaste() {
    A.paste = null;
    A.preview = null;
    updatePasteBanner();
    requestRender(false);
  }
  function pasteOrigin(cell) {
    var c = A.paste.clip;
    return { x: cell.x - Math.floor((c.size.width - 1) / 2), y: cell.y - Math.floor((c.size.depth - 1) / 2) };
  }
  function pastePreviewCells(cell) {
    var c = A.paste.clip;
    var o = pasteOrigin(cell);
    var cells = [];
    for (var y = 0; y < c.size.depth; y++) for (var x = 0; x < c.size.width; x++) {
      if (!SM.cellTerrain(c, x, y)) continue;
      if (SM.inBounds(A.stage, o.x + x, o.y + y)) cells.push([o.x + x, o.y + y]);
    }
    return cells;
  }
  function placePaste(cell, ev) {
    var o = pasteOrigin(cell);
    var rep;
    var clip = A.paste.clip;
    edit(function () { rep = SM.pasteClip(A.stage, clip, o.x, o.y); });
    status('Pasted at ' + o.x + ', ' + o.y + ': ' + rep.cells + ' cells, ' + rep.objects + ' objects, ' + rep.hotspots + ' hot spots, ' + rep.connectors + ' connectors' + (rep.skipped.length ? ' — skipped (outside the stage): ' + rep.skipped.join(', ') : ''), rep.skipped.length ? 'warn' : 'ok');
    if (!ev.shiftKey) stopPaste();
  }
  function updatePasteBanner() {
    var b = $('pasteBanner');
    if (!A.paste) { b.hidden = true; return; }
    b.hidden = false;
    $('pasteText').textContent = 'Pasting ' + A.paste.label + ' · ' + A.paste.clip.size.width + '×' + A.paste.clip.size.depth + ' — click to place · Shift-click for more · R rotates';
  }
  function rotatePaste() {
    if (!A.paste) return;
    A.paste.clip = SM.rotateClip(A.paste.clip);
    updatePasteBanner();
    hoverPreview(A.hover);
    requestRender(false);
  }

  async function loadPrefabs() {
    var r = await api('GET', '/api/prefabs');
    A.prefabs = r.ok ? r.json.prefabs : [];
    renderPrefabs();
  }
  /** A tiny top-down picture of a clip. */
  function clipThumb(clip, maxW, maxH) {
    var cv = document.createElement('canvas');
    var cell = Math.max(1, Math.floor(Math.min(maxW / clip.size.width, maxH / clip.size.depth)));
    cv.width = clip.size.width * cell;
    cv.height = clip.size.depth * cell;
    var ctx = cv.getContext('2d');
    for (var y = 0; y < clip.size.depth; y++) for (var x = 0; x < clip.size.width; x++) {
      var t = SM.cellTerrain(clip, x, y);
      if (!t) continue;
      var td = SM.defById(A.defs.terrain, t);
      ctx.fillStyle = D.shade(td ? td.color : '#f0f', (SM.cellHeight(clip, x, y) / A.grid.maxHeight) * 0.5);
      ctx.fillRect(x * cell, y * cell, cell, cell);
      var ov = SM.cellOverlay(clip, x, y);
      if (ov) {
        var ovd = SM.defById(A.defs.overlay, ov);
        ctx.fillStyle = ovd ? ovd.color : '#888';
        ctx.fillRect(x * cell + cell * 0.25, y * cell + cell * 0.25, cell * 0.5, cell * 0.5);
      }
    }
    (clip.objects || []).forEach(function (o) {
      var od = SM.objectDef(A.defs, o);
      ctx.fillStyle = od ? od.color : '#888';
      ctx.fillRect(o.x * cell, o.y * cell, o.w * cell, o.d * cell);
      ctx.strokeStyle = o.type === 'special' ? '#facc15' : 'rgba(0,0,0,0.5)';
      ctx.strokeRect(o.x * cell + 0.5, o.y * cell + 0.5, o.w * cell - 1, o.d * cell - 1);
    });
    cv.className = 'thumb';
    return cv;
  }
  function renderPrefabs() {
    var b = $('prefabBody');
    if (!b || !A.defs) return;
    b.innerHTML = '';
    $('prefabCount').textContent = String(A.prefabs.length);
    var cb = readClipboard();
    b.appendChild(h('div', { class: 'btn-row' }, [
      h('button', { type: 'button', class: 'ghost small', onclick: function () { setMode('select'); setTool('region'); } }, ['⬚ Mark region (M)']),
      h('button', { type: 'button', class: 'ghost small', disabled: !A.region, onclick: copyRegion }, ['Copy']),
      h('button', { type: 'button', class: 'ghost small', disabled: !cb, onclick: startPasteFromClipboard }, ['Paste']),
      h('button', { type: 'button', class: 'ghost small', disabled: !A.region, onclick: openPrefabDialog }, ['Save region as prefab…']),
    ]));
    if (cb && cb.clip) b.appendChild(h('div', { class: 'note', text: 'Clipboard: ' + cb.clip.size.width + '×' + cb.clip.size.depth + ' from ' + cb.from + ' (shared between stages).' }));
    if (!A.prefabs.length) {
      b.appendChild(h('div', { class: 'note', text: 'No prefabs yet. Mark a region and save it as a prefab to reuse it as a stamp in any stage.' }));
      return;
    }
    var ul = h('ul', { class: 'prefab-list' });
    A.prefabs.forEach(function (p) {
      ul.appendChild(h('li', {}, [
        clipThumb(p.clip, 64, 44),
        h('div', { class: 'pf-meta' }, [
          h('strong', { text: p.name }),
          h('span', { class: 'muted', text: p.clip.size.width + '×' + p.clip.size.depth + (p.clip.objects.length ? ' · ' + p.clip.objects.length + ' obj' : '') + (p.tags && p.tags.length ? ' · ' + p.tags.join(', ') : '') }),
        ]),
        h('button', { type: 'button', class: 'small', title: 'Stamp it into this stage', onclick: function () { startPaste(JSON.parse(JSON.stringify(p.clip)), 'prefab “' + p.name + '”'); } }, ['Stamp']),
        h('button', { type: 'button', class: 'ghost small danger', title: 'Delete prefab', onclick: async function () {
          if (!window.confirm('Delete prefab "' + p.name + '"?')) return;
          var r = await api('DELETE', '/api/prefabs/' + encodeURIComponent(p.id));
          if (!r.ok) return status('Delete failed: ' + r.json.error, 'err');
          await loadPrefabs();
          status('Deleted prefab ' + p.id);
        } }, ['✕']),
      ]));
    });
    b.appendChild(ul);
  }
  function openPrefabDialog() {
    if (!A.region) return status('Mark a region first', 'warn');
    var clip = SM.extractRegion(A.stage, A.region);
    var f = {};
    var touched = false;
    openDialog({
      title: 'Save region as prefab',
      ok: 'Save prefab',
      build: function (body) {
        body.appendChild(h('div', { class: 'row' }, [clipThumb(clip, 160, 100), h('div', { class: 'note', text: clip.size.width + '×' + clip.size.depth + ' · ' + clip.objects.length + ' objects · ' + clip.hotspots.length + ' hot spots · ' + clip.connectors.length + ' connectors. Void cells are transparent when stamped.' })]));
        f.name = h('input', { class: 'text', placeholder: 'e.g. Watch tower on a rise' });
        f.id = h('input', { class: 'text mono', placeholder: 'watch_tower_rise' });
        f.tags = h('input', { class: 'text', placeholder: 'forest, tower…' });
        f.name.addEventListener('input', function () { if (!touched) f.id.value = slugify(f.name.value); });
        f.id.addEventListener('input', function () { touched = true; });
        body.appendChild(row('Name', f.name));
        body.appendChild(row('Id', f.id));
        body.appendChild(row('Tags', f.tags));
        setTimeout(function () { f.name.focus(); }, 0);
      },
      onOk: async function () {
        var id = f.id.value.trim() || slugify(f.name.value);
        if (!f.name.value.trim()) return 'Give the prefab a name';
        if (!SM.isSlug(id)) return 'Id must be lowercase letters, digits and _';
        if (A.prefabs.some(function (p) { return p.id === id; }) && !window.confirm('Replace the existing prefab "' + id + '"?')) return 'Choose another id';
        var prefab = { id: id, name: f.name.value.trim(), tags: f.tags.value.split(',').map(function (t) { return t.trim(); }).filter(Boolean), clip: clip };
        var r = await api('PUT', '/api/prefabs/' + encodeURIComponent(id), prefab);
        if (!r.ok) return (r.json.error || 'Save failed') + (r.json.issues ? '\n' + r.json.issues.map(function (i) { return i.message; }).join('\n') : '');
        await loadPrefabs();
        $('prefabPanel').open = true;
        status('Saved prefab "' + prefab.name + '" — stamp it from the Prefabs panel', 'ok');
      },
    });
  }

  // ------------------------------------------------------------------------------------------ panels

  function renderPanels() {
    if (!A.stage) return;
    renderTopbar();
    renderSelection();
    renderStagePanel();
    renderMonument();
    renderNpcs();
    renderLore();
    renderElements();
    renderVariation();
    renderValidation();
    renderPrefabs();
  }

  function renderTopbar() {
    var s = A.stage;
    var ni = $('nameInput');
    if (document.activeElement !== ni) ni.value = s.name || '';
    $('idChip').textContent = s.id;
    $('sizeChip').textContent = s.size.width + ' × ' + s.size.depth;
    var camChip = $('camWarnChip');
    if (camChip && SM.stageCameraFraming) {
      var fr = SM.stageCameraFraming(s);
      camChip.hidden = fr.safeRatio || s.kind === 'cave' || s.kind === 'interior';
      camChip.textContent = fr.depth > fr.maxSafeDepth ? '⚠ Depth ' + fr.depth + ' > ' + fr.maxSafeDepth : '⚠ W ≤ D';
      camChip.title = fr.warnings.join(' · ');
    }
    renderSubStageBar();
    $('monumentChip').hidden = !s.isMonument;
    var ms = monumentSync(s);
    $('monumentChip').textContent = '★ Monument' + (ms ? (ms.state === 'in_sync' ? ' ✓' : ms.state === 'new' ? ' ＋' : ' ●') : '');
    $('monumentChip').title = !ms ? 'Monument — set its monument id to publish it' : ms.state === 'in_sync' ? 'monuments.json is in sync with this stage' :
      ms.state === 'new' ? 'New monument — added to monuments.json when saved as production ready' : 'Saving as production ready updates monuments.json: ' + ms.diff.join(', ');
    var blocked = A.validation && !A.validation.valid;
    Array.prototype.forEach.call($('statusSeg').children, function (b) {
      b.classList.toggle('on', b.dataset.status === s.status);
      if (b.dataset.status === 'production') {
        b.classList.toggle('blocked', !!blocked && s.status !== 'production');
        b.title = blocked ? 'Fix ' + A.validation.errors.length + ' error(s) first' : 'Mark as production ready (exported to the world builder)';
      }
    });
    var grid = A.grid;
    var maxLvl = 0;
    s.layers.height.forEach(function (r) { r.forEach(function (v) { if (v > maxLvl) maxLvl = v; }); });
    $('scaleInfo').textContent = 'brick ' + grid.brickPx + 'px · ' + grid.bricksPerStory + '/story · ' +
      s.size.width * grid.brickPx + '×' + s.size.depth * grid.brickPx + 'px · tallest ' + maxLvl + ' (' + stories(maxLvl) + ' st)';
    $('scaleInfo').title = '1 brick = ' + grid.brickPx + ' px in game (bricks are cubes) · 1 brick = 1 jump · ' + grid.bricksPerStory +
      ' bricks = 1 story · max ' + grid.maxHeight + ' bricks (' + grid.maxStories + ' stories)';
  }

  function renderSubStageBar() {
    var bar = $('subStageBar');
    if (!bar || !A.stage) return;
    var s = A.stage;
    var subs = Array.isArray(s.subStages) ? s.subStages : [];
    bar.innerHTML = '';
    if (!subs.length) {
      bar.hidden = false;
      bar.appendChild(h('span', { class: 'muted', text: 'Single-screen stage' }));
      bar.appendChild(h('button', { type: 'button', class: 'ghost small', title: 'Add a linked sub-stage screen to compose a Multi-Stage Monument/Area', onclick: function () {
        edit(function () {
          SM.ensureSubStages(s);
          var added = SM.createSubStage(s, A.defs, { label: 'Screen 2' });
          A.activeSubStageId = added.subStageId;
          SM.loadSubStageIntoRoot(s, added.subStageId);
        });
        mapView.fit();
        brickView.fit();
        status('Added linked sub-stage "' + A.activeSubStageId + '"', 'ok');
      } }, ['+ Multi-Stage Screen']));
      return;
    }
    bar.hidden = false;
    if (!A.activeSubStageId || !subs.some(function (x) { return x.subStageId === A.activeSubStageId; })) {
      A.activeSubStageId = subs[0].subStageId;
    }
    bar.appendChild(h('span', { class: 'muted', text: 'Screens (' + subs.length + '):' }));
    subs.forEach(function (ss) {
      var links = (ss.entrances || []).filter(function (e) { return e && e.kind === 'internal' && e.targetSubStageId; })
        .map(function (e) { return (e.side || '?')[0].toUpperCase() + '→' + e.targetSubStageId; });
      var pill = h('button', {
        type: 'button',
        class: 'substage-pill' + (ss.subStageId === A.activeSubStageId ? ' on' : ''),
        title: 'Click to edit screen · double-click to rename',
        onclick: function () {
          if (ss.subStageId === A.activeSubStageId) return;
          if (A.activeSubStageId) SM.syncRootToSubStage(s, A.activeSubStageId);
          A.activeSubStageId = ss.subStageId;
          SM.loadSubStageIntoRoot(s, ss.subStageId);
          A.sel = null;
          mapView.fit();
          brickView.fit();
          recompute();
          renderPanels();
          requestRender(true);
        },
        ondblclick: function () {
          var next = window.prompt('Sub-stage label:', ss.label || ss.subStageId);
          if (next && next.trim()) edit(function () { ss.label = next.trim(); });
        },
      }, [
        ss.label || ss.subStageId,
        links.length ? h('span', { class: 'sub-link', text: ' [' + links.join(', ') + ']' }) : null,
      ]);
      bar.appendChild(pill);
    });
    bar.appendChild(h('button', { type: 'button', class: 'ghost small', onclick: function () {
      var name = window.prompt('New sub-stage label (e.g. Graveyard, Farmhouse):', 'Screen ' + (subs.length + 1));
      if (!name || !name.trim()) return;
      edit(function () {
        if (A.activeSubStageId) SM.syncRootToSubStage(s, A.activeSubStageId);
        var added = SM.createSubStage(s, A.defs, { label: name.trim(), subStageId: name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_') });
        A.activeSubStageId = added.subStageId;
        SM.loadSubStageIntoRoot(s, added.subStageId);
      });
      mapView.fit();
      brickView.fit();
      status('Added sub-stage "' + name.trim() + '"', 'ok');
    } }, ['+ Add Screen']));
  }

  function idField(el, listName) {
    return textInput(el.id, function (v, input) {
      if (v === el.id) return;
      if (!SM.isSlug(v)) { input.classList.add('invalid'); return status('Ids are lowercase letters, digits and _', 'err'); }
      if (findById(A.stage[listName], v)) { input.classList.add('invalid'); return status('Id "' + v + '" is already used', 'err'); }
      edit(function () { el.id = v; });
      A.sel.id = v;
      renderPanels();
    }, { mono: true });
  }
  function lockField(el) {
    return checkbox('🔒 Locked — the generator keeps this exactly as authored', el.locked, function (v) { edit(function () { el.locked = v; }); });
  }
  function issuesFor(listName, el) {
    if (!A.validation) return [];
    var idx = A.stage[listName].indexOf(el);
    var prefix = listName + '[' + idx + ']';
    return A.validation.issues.filter(function (i) { return i.path === prefix || i.path.indexOf(prefix + '.') === 0; });
  }
  function issueList(issues) {
    if (!issues.length) return null;
    return h('ul', { class: 'problems' }, issues.map(function (i) { return h('li', { text: (i.severity === 'warning' ? '⚠ ' : '') + i.message }); }));
  }

  /** Flags worth suggesting: everything this stage sets or checks, plus the monuments' flags. */
  function knownFlags() {
    var set = {};
    var f = SM.stageFlags(A.stage);
    f.sets.concat(f.needs).forEach(function (x) { set[x] = true; });
    (A.refs.monuments || []).forEach(function (m) {
      (m.setsFlags || []).forEach(function (x) { set[x] = true; });
      (m.scenarios || []).forEach(function (sc) { (sc.setsFlags || []).forEach(function (x) { set[x] = true; }); });
    });
    return Object.keys(set).sort();
  }

  /** "Only when" condition and trigger editors shared by objects and hot spots. */
  function conditionFields(el) {
    var wrap = h('div', { class: 'cond-box' });
    var list = function (v) { return v.split(',').map(function (t) { return t.trim(); }).filter(Boolean); };
    var setWhen = function (k) {
      return function (v) {
        edit(function () {
          var w = Object.assign({}, el.when || {});
          var l = list(v);
          if (l.length) w[k] = l; else delete w[k];
          if (Object.keys(w).length) el.when = w; else delete el.when;
        });
      };
    };
    var setTrig = function (k, kind) {
      return function (v) {
        edit(function () {
          var t = Object.assign({}, el.trigger || {});
          var val = kind === 'list' ? list(v) : v;
          if ((kind === 'list' && val.length) || (kind !== 'list' && val)) t[k] = val; else delete t[k];
          if (Object.keys(t).length) el.trigger = t; else delete el.trigger;
        });
      };
    };
    var flagsIn = function (value, onChange, ph) {
      var i = textInput(value, onChange, { mono: true, placeholder: ph });
      i.setAttribute('list', 'knownFlags');
      return i;
    };
    wrap.appendChild(h('datalist', { id: 'knownFlags' }, knownFlags().map(function (f) { return h('option', { value: f }); })));
    wrap.appendChild(h('div', { class: 'field-label', text: '⚑ Only present / active when' }));
    wrap.appendChild(row('Flags set', flagsIn((el.when && el.when.flags || []).join(', '), setWhen('flags'), 'e.g. harbor:ship_docked')));
    wrap.appendChild(row('Flags not set', flagsIn((el.when && el.when.notFlags || []).join(', '), setWhen('notFlags'), 'e.g. harbor:storm')));
    wrap.appendChild(h('div', { class: 'field-label', text: '⚡ Trigger — when the player uses / enters it' }));
    var events = [{ value: '', label: '— no event —' }].concat((A.refs.events || []).map(function (ev) { return { value: ev.id, label: (ev.name || ev.id) + ' (' + ev.id + ')' }; }));
    wrap.appendChild(row('Fires event', selectEl(events, el.trigger && el.trigger.eventId || '', setTrig('eventId'))));
    wrap.appendChild(row('Sets flags', flagsIn((el.trigger && el.trigger.setsFlags || []).join(', '), setTrig('setsFlags', 'list'), 'e.g. harbor:boarded_ship')));
    wrap.appendChild(row('Note for game', textInput(el.trigger && el.trigger.note || '', setTrig('note'), { placeholder: 'what the game does (shop, travel, cutscene…)' })));
    return wrap;
  }

  function renderSelection() {
    var panel = $('selPanel');
    var body = $('selBody');
    var e = getSel();
    if (!e) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    panel.open = true;
    body.innerHTML = '';
    var kind = A.sel.kind;
    var s = A.stage;
    var W = s.size.width;
    var Dp = s.size.depth;
    var mut = function (fn) { return function (v) { edit(function () { fn(v); }); }; };
    var del = h('button', { type: 'button', class: 'ghost small danger', onclick: deleteSelection }, ['Delete']);

    if (kind === 'overlay') {
      var ovd = SM.defById(A.defs.overlay, e.id);
      $('selTitle').textContent = 'Overlay item · ' + (ovd ? ovd.label : e.id);
      body.appendChild(row('Position', h('span', { class: 'mono', text: e.x + ', ' + e.y })));
      body.appendChild(row('Item', selectEl(A.defs.overlay.map(function (o) { return { value: o.id, label: o.label }; }), e.id, function (v) {
        edit(function () { SM.setCellValue(A.stage, 'overlay', e.x, e.y, v); });
      })));
      body.appendChild(h('div', { class: 'note', text: ovd && ovd.blocksMovement ? 'Blocks movement.' : 'Walkable.' }));
      body.appendChild(h('div', { class: 'btn-row' }, [del]));
      return;
    }
    if (kind === 'object') {
      var od = SM.objectDef(A.defs, e);
      var special = e.type === 'special';
      $('selTitle').textContent = (special ? '★ Special object · ' : 'Object · ') + SM.objectLabel(A.defs, e);
      body.appendChild(row('Id', idField(e, 'objects')));
      var typeOpts = [
        { group: 'Objects', options: A.defs.objects.map(function (o) { return { value: o.id, label: o.label }; }) },
        { group: 'Special', options: A.defs.specialObjects.map(function (o) { return { value: 'special:' + o.key, label: '★ ' + o.label }; }) },
      ];
      body.appendChild(row('Type', selectEl(typeOpts, special ? 'special:' + e.key : e.type, function (v) {
        var spec = objectSpec(v);
        edit(function () {
          e.type = spec.type;
          if (spec.key) { e.key = spec.key; } else { delete e.key; }
          if (spec.def) {
            e.w = Math.min(spec.def.footprint.w, W);
            e.d = Math.min(spec.def.footprint.d, Dp);
            e.height = spec.def.height;
            e.x = clamp(e.x, 0, W - e.w);
            e.y = clamp(e.y, 0, Dp - e.d);
          }
        });
      })));
      if (special) {
        body.appendChild(h('div', { class: 'note', html: 'Game key <code>' + esc(e.key) + '</code> — its behaviour is custom-defined in the game.' + (od && od.description ? '<br>' + esc(od.description) : '') }));
      }
      body.appendChild(row('Label', textInput(e.label || '', mut(function (v) { if (v) e.label = v; else delete e.label; }), { placeholder: od ? od.label : '' })));
      body.appendChild(row('Position', h('span', { class: 'row' }, [
        'x', numInput(e.x, mut(function (v) { e.x = clamp(v, 0, W - e.w); }), { min: 0, max: W - 1 }),
        'y', numInput(e.y, mut(function (v) { e.y = clamp(v, 0, Dp - e.d); }), { min: 0, max: Dp - 1 }),
      ])));
      body.appendChild(row('Footprint', h('span', { class: 'row' }, [
        numInput(e.w, mut(function (v) { e.w = clamp(v, 1, W - e.x); }), { min: 1, max: W }), '×',
        numInput(e.d, mut(function (v) { e.d = clamp(v, 1, Dp - e.y); }), { min: 1, max: Dp }), h('span', { class: 'unit', text: 'bricks' }),
      ])));
      body.appendChild(h('div', { class: 'note', text: 'Drag the white handles on the map to resize the footprint.' }));
      body.appendChild(row('Height', numInput(e.height, mut(function (v) { e.height = v; }), { min: 1, max: 60 }), [h('span', { class: 'unit', text: 'bricks ≈ ' + stories(e.height) + ' stories' })]));
      body.appendChild(row('Facing', selectEl(SM.stageSides().map(function (x) { return { value: x, label: x }; }), e.facing || 'south', mut(function (v) { e.facing = v; })), [
        h('button', { type: 'button', class: 'ghost small', title: 'Rotate 90° (R)', onclick: function () { rotateObject(e); } }, ['⟳ Rotate']),
      ]));
      var blocksVal = typeof e.blocksMovement === 'boolean' ? String(e.blocksMovement) : '';
      body.appendChild(row('Blocks', selectEl([
        { value: '', label: 'Type default (' + (od && od.blocksMovement === false ? 'walkable' : 'blocks movement') + ')' },
        { value: 'true', label: 'Blocks movement' },
        { value: 'false', label: 'Walkable' },
      ], blocksVal, mut(function (v) { if (v === '') delete e.blocksMovement; else e.blocksMovement = v === 'true'; }))));
      body.appendChild(conditionFields(e));
      body.appendChild(lockField(e));
      body.appendChild(issueList(issuesFor('objects', e)) || h('span'));
      body.appendChild(h('div', { class: 'btn-row' }, [
        od ? h('button', { type: 'button', class: 'ghost small', onclick: function () { edit(function () { e.w = Math.min(od.footprint.w, W); e.d = Math.min(od.footprint.d, Dp); e.height = od.height; e.x = clamp(e.x, 0, W - e.w); e.y = clamp(e.y, 0, Dp - e.d); }); } }, ['Reset size']) : null,
        del,
      ]));
    } else if (kind === 'hotspot') {
      var hd = SM.defById(A.defs.hotspotTypes, e.type);
      $('selTitle').textContent = 'Hot spot · ' + (e.label || (hd ? hd.label : e.type));
      body.appendChild(row('Id', idField(e, 'hotspots')));
      body.appendChild(row('Label', textInput(e.label || '', mut(function (v) { e.label = v; }), { placeholder: 'e.g. Shrine terrace' })));
      body.appendChild(row('Type', selectEl(A.defs.hotspotTypes.map(function (t) { return { value: t.id, label: t.label }; }), e.type, mut(function (v) {
        e.type = v;
        var keep = {};
        var nd = SM.defById(A.defs.hotspotTypes, v);
        var defaults = defaultParams(v);
        Object.keys(defaults).forEach(function (k) { keep[k] = e.params && e.params[k] !== undefined ? e.params[k] : defaults[k]; });
        if (nd && e.params) Object.keys(nd.params || {}).forEach(function (k) { if (e.params[k] !== undefined) keep[k] = e.params[k]; });
        e.params = keep;
      }))));
      if (hd && hd.description) body.appendChild(h('div', { class: 'note', text: hd.description }));
      if (hd) {
        Object.keys(hd.params || {}).forEach(function (name) {
          var spec = hd.params[name];
          var cur = e.params ? e.params[name] : undefined;
          var setP = function (v) { edit(function () { if (v === null || v === '' || v === undefined) delete e.params[name]; else e.params[name] = v; }); };
          var ctl;
          if (spec.type === 'ref') {
            var list = (A.refs && A.refs[spec.ref]) || [];
            ctl = selectEl([{ value: '', label: spec.optional ? '— any —' : '— choose —' }].concat(list.map(function (r) { return { value: r.id, label: r.name && r.name !== r.id ? r.name + ' (' + r.id + ')' : r.id }; })), cur || '', setP);
          } else if (spec.type === 'enum') {
            ctl = selectEl([{ value: '', label: '—' }].concat((spec.values || []).map(function (v) { return { value: v, label: v }; })), cur || '', setP);
          } else if (spec.type === 'bool') {
            ctl = checkbox('', !!cur, setP);
          } else if (spec.type === 'int' || spec.type === 'number') {
            ctl = numInput(cur, setP, { min: spec.min, max: spec.max, int: spec.type === 'int', allowEmpty: true, placeholder: spec.default !== undefined ? String(spec.default) : '' });
          } else {
            ctl = textInput(cur || '', setP);
            if (name === 'group') {
              var groups = {};
              A.stage.hotspots.forEach(function (o) { if (o.type === e.type && o.params && o.params.group) groups[o.params.group] = true; });
              ctl.setAttribute('list', 'npcGroups');
              ctl.placeholder = 'share a group name = alternative places';
              body.appendChild(h('datalist', { id: 'npcGroups' }, Object.keys(groups).map(function (g) { return h('option', { value: g }); })));
            }
          }
          body.appendChild(row(name, ctl));
        });
      }
      var covers = e.rects.length === 1 && e.rects[0].x === 0 && e.rects[0].y === 0 && e.rects[0].w === W && e.rects[0].h === Dp;
      body.appendChild(h('div', { class: 'row' }, [
        h('span', { class: 'field-label', text: 'Areas (' + e.rects.length + ')' }),
        h('span', { class: 'spacer' }),
        covers ? h('span', { class: 'note', text: '✓ covers the whole stage' })
          : h('button', { type: 'button', class: 'ghost small', title: 'Replace the areas with one that covers the whole stage', onclick: function () { coverWhole(e.id); } }, ['⤢ Cover whole stage']),
      ]));
      e.rects.forEach(function (r, ri) {
        var setR = function (k, max) {
          return function (v) {
            edit(function () {
              var q = Object.assign({}, e.rects[ri]);
              q[k] = v;
              q.x = clamp(q.x, 0, W - 1);
              q.y = clamp(q.y, 0, Dp - 1);
              q.w = clamp(q.w, 1, W - q.x);
              q.h = clamp(q.h, 1, Dp - q.y);
              e.rects[ri] = q;
            });
            A.sel.rectIndex = ri;
          };
        };
        var active = (A.sel.rectIndex || 0) === ri;
        body.appendChild(h('div', { class: 'row area-row' + (active ? ' on' : ''), title: 'Drag the white handles on the map to resize' }, [
          h('button', { type: 'button', class: 'ghost small', title: 'Show this area\'s resize handles', onclick: function () { A.sel.rectIndex = ri; renderSelection(); requestRender(false); } }, [active ? '●' : '○']),
          'x', numInput(r.x, setR('x'), { min: 0, max: W - 1 }),
          'y', numInput(r.y, setR('y'), { min: 0, max: Dp - 1 }),
          numInput(r.w, setR('w'), { min: 1, max: W }), '×', numInput(r.h, setR('h'), { min: 1, max: Dp }),
          h('button', { type: 'button', class: 'ghost small', title: 'Make this area the whole stage', onclick: function () { edit(function () { e.rects[ri] = { x: 0, y: 0, w: W, h: Dp }; }); } }, ['⤢']),
          e.rects.length > 1 ? h('button', { type: 'button', class: 'ghost small danger', title: 'Remove this area', onclick: function () { edit(function () { e.rects.splice(ri, 1); }); A.sel.rectIndex = 0; } }, ['✕']) : null,
        ]));
      });
      body.appendChild(h('div', { class: 'note', text: 'Drag the white handles on the map to resize · Shift+arrows grow / shrink · Shift+drag with the Rect tool adds another area.' }));
      body.appendChild(conditionFields(e));
      body.appendChild(lockField(e));
      body.appendChild(issueList(issuesFor('hotspots', e)) || h('span'));
      body.appendChild(h('div', { class: 'btn-row' }, [del]));
    } else if (kind === 'entrance') {
      $('selTitle').textContent = 'Entrance · ' + e.id;
      body.appendChild(row('Id', idField(e, 'entrances')));
      body.appendChild(row('Side', selectEl(SM.stageSides().concat(['interior']).map(function (x) { return { value: x, label: x }; }), e.side, mut(function (v) {
        if (v === 'interior') {
          var cells = SM.entranceCells(A.stage, e);
          var c0 = cells[0] || [0, 0];
          e.at = { x: clamp(c0[0], 0, W - 1), y: clamp(c0[1], 0, Dp - 1) };
          e.facing = e.facing || 'south';
          delete e.start;
          delete e.width;
        } else {
          if (e.side === 'interior') {
            e.start = 0;
            e.width = 1;
            delete e.at;
            delete e.facing;
          }
          var len = v === 'north' || v === 'south' ? W : Dp;
          e.start = clamp(e.start || 0, 0, len - 1);
          e.width = clamp(e.width || 1, 1, len - e.start);
        }
        e.side = v;
      }))));
      if (e.side === 'interior') {
        body.appendChild(row('Cell', h('span', { class: 'row' }, [
          'x', numInput(e.at ? e.at.x : 0, mut(function (v) { e.at = { x: clamp(v, 0, W - 1), y: e.at ? e.at.y : 0 }; }), { min: 0, max: W - 1 }),
          'y', numInput(e.at ? e.at.y : 0, mut(function (v) { e.at = { x: e.at ? e.at.x : 0, y: clamp(v, 0, Dp - 1) }; }), { min: 0, max: Dp - 1 }),
        ])));
        body.appendChild(row('Facing', selectEl(SM.stageSides().map(function (x) { return { value: x, label: x }; }), e.facing || 'south', mut(function (v) { e.facing = v; }))));
      } else {
        var len = e.side === 'north' || e.side === 'south' ? W : Dp;
        body.appendChild(row('Span', h('span', { class: 'row' }, [
          'from', numInput(e.start, mut(function (v) { e.start = clamp(v, 0, len - 1); e.width = clamp(e.width, 1, len - e.start); }), { min: 0, max: len - 1 }),
          'width', numInput(e.width, mut(function (v) { e.width = clamp(v, 1, len - e.start); }), { min: 1, max: len }),
        ])));
      }
      body.appendChild(row('Kind', selectEl([
        { value: 'external', label: 'External (Overworld)' },
        { value: 'internal', label: 'Internal (Linked Sub-Stage)' },
      ], e.kind === 'internal' ? 'internal' : 'external', mut(function (v) {
        if (v === 'internal') e.kind = 'internal';
        else { delete e.kind; delete e.targetSubStageId; delete e.targetEntranceId; }
      }))));
      if (e.kind === 'internal' && Array.isArray(s.subStages) && s.subStages.length > 1) {
        var otherSubs = s.subStages.filter(function (ss) { return ss.subStageId !== A.activeSubStageId; });
        body.appendChild(row('Target screen', selectEl(
          [{ value: '', label: '— pick sub-stage —' }].concat(otherSubs.map(function (ss) { return { value: ss.subStageId, label: (ss.label || ss.subStageId) + ' (' + ss.subStageId + ')' }; })),
          e.targetSubStageId || '',
          mut(function (v) { e.targetSubStageId = v || undefined; delete e.targetEntranceId; })
        )));
        var tgtSub = otherSubs.filter(function (ss) { return ss.subStageId === e.targetSubStageId; })[0];
        if (tgtSub) {
          body.appendChild(row('Target exit', selectEl(
            [{ value: '', label: '— pick entrance —' }].concat((tgtSub.entrances || []).map(function (te) { return { value: te.id, label: te.id + ' (' + te.side + ')' }; })),
            e.targetEntranceId || '',
            mut(function (v) { e.targetEntranceId = v || undefined; })
          )));
        }
        body.appendChild(h('div', { class: 'btn-row' }, [
          h('button', { type: 'button', class: 'small', onclick: function () {
            if (A.activeSubStageId) SM.syncRootToSubStage(A.stage, A.activeSubStageId);
            var res = SM.snapEntranceToMatch(A.stage, A.activeSubStageId, e.id);
            if (res.ok) {
              edit(function () { SM.loadSubStageIntoRoot(A.stage, A.activeSubStageId); });
              status(res.message, 'ok');
            } else {
              status(res.message, 'warn');
            }
          } }, ['⚡ Snap to Match Linked Stage']),
        ]));
      }
      body.appendChild(row('Tags', textInput((e.tags || []).join(', '), mut(function (v) { e.tags = v.split(',').map(function (t) { return t.trim(); }).filter(Boolean); }), { placeholder: 'overworld, road…' })));
      var lt = e.leadsTo || {};
      var targets = [{ value: '', label: '— the overworld / map —' }]
        .concat((A.refs.stages || []).filter(function (st) { return st.id !== s.id; }).map(function (st) { return { value: 'stage:' + st.id, label: (st.kind === 'interior' ? '🏠 ' : st.kind === 'cave' ? '⛰ ' : '') + (st.name || st.id) + ' (' + st.id + ')' }; }))
        .concat((A.refs.townLayouts || []).map(function (t) { return { value: 'town:' + t.id, label: '🏘 ' + (t.name || t.id) + ' (town)' }; }));
      body.appendChild(row('Leads to', selectEl(targets, lt.stageId ? 'stage:' + lt.stageId : lt.townId ? 'town:' + lt.townId : '', mut(function (v) {
        if (!v) delete e.leadsTo;
        else if (v.indexOf('stage:') === 0) e.leadsTo = { stageId: v.slice(6) };
        else e.leadsTo = { townId: v.slice(5), buildingId: (e.leadsTo && e.leadsTo.buildingId) || '' };
      }))));
      if (lt.townId) body.appendChild(row('Building', textInput(lt.buildingId || '', mut(function (v) { e.leadsTo = { townId: lt.townId, buildingId: v }; }), { mono: true, placeholder: 'building id in the town' })));
      body.appendChild(row('Role', selectEl([
        { value: 'both', label: 'In and out' },
        { value: 'entry', label: 'Entry — players arrive here' },
        { value: 'exit', label: 'Exit — players leave here' },
      ], SM.entranceRole(e), mut(function (v) { if (v === 'both') delete e.role; else e.role = v; }))));
      var reqSeg = h('div', { class: 'seg' });
      [[true, 'Required'], [false, 'Optional']].forEach(function (o) {
        reqSeg.appendChild(h('button', { type: 'button', class: 'seg-btn' + (!!e.required === o[0] ? ' on' : ''), onclick: function () { edit(function () { e.required = o[0]; }); } }, [o[1]]));
      });
      body.appendChild(row('Keep it', reqSeg));
      body.appendChild(h('div', { class: 'note', text: e.required
        ? 'Required: always part of the stage, and connected to every other required entrance.'
        : 'Optional: the world builder may remove it when the map doesn\'t need a way in / out on this side (e.g. keep the crossing on the far side of the stream, drop the others).' +
          (A.stage.canBeMirrored !== false ? ' Mirroring keeps this setting with the entrance when east and west swap.' : '') }));
      body.appendChild(lockField(e));
      if (A.reach && A.reach.perEntrance && A.reach.perEntrance[e.id] && A.reach.walkable) {
        var r = A.reach.perEntrance[e.id];
        var n = 0;
        r.forEach(function (v) { if (v) n++; });
        body.appendChild(h('div', { class: 'note', text: 'Reaches ' + n + ' of ' + A.reach.walkable + ' walkable cells (' + Math.round((100 * n) / A.reach.walkable) + '%).' }));
      }
      body.appendChild(issueList(issuesFor('entrances', e)) || h('span'));
      body.appendChild(h('div', { class: 'btn-row' }, [del]));
    } else if (kind === 'connector') {
      var cd = SM.defById(A.defs.connectorTypes, e.type);
      $('selTitle').textContent = 'Connector · ' + (cd ? cd.label : e.type) + ' · ' + e.id;
      body.appendChild(row('Id', idField(e, 'connectors')));
      body.appendChild(row('Type', selectEl(A.defs.connectorTypes.map(function (t) { return { value: t.id, label: t.label }; }), e.type, mut(function (v) { e.type = v; }))));
      body.appendChild(row('Obstacle tag', selectEl([
        { value: '', label: '— none —' },
        { value: 'rope_bridge', label: 'Rope Bridge (Cardstock)' },
        { value: 'glide_dropoff', label: 'Glide Dropoff (One-Way)' },
        { value: 'deep_water_snorkel', label: 'Deep Water Snorkel' },
      ], e.obstacleTag || '', mut(function (v) {
        if (!v) delete e.obstacleTag;
        else {
          e.obstacleTag = v;
          if (e.cardCost === undefined) e.cardCost = v === 'rope_bridge' ? 5 : v === 'glide_dropoff' ? 1 : 2;
        }
      }))));
      body.appendChild(row('Card cost', numInput(e.cardCost != null ? e.cardCost : '', mut(function (v) {
        if (v === null || v === '') delete e.cardCost;
        else e.cardCost = Math.max(0, Math.round(v));
      }), { min: 0, max: 20, allowEmpty: true, placeholder: '0' })));
      if (cd) body.appendChild(h('div', { class: 'note', text: connectorTip(cd) }));
      ['from', 'to'].forEach(function (end) {
        body.appendChild(row(end === 'from' ? 'From' : 'To', h('span', { class: 'row' }, [
          'x', numInput(e[end].x, mut(function (v) { e[end] = { x: clamp(v, 0, W - 1), y: e[end].y }; }), { min: 0, max: W - 1 }),
          'y', numInput(e[end].y, mut(function (v) { e[end] = { x: e[end].x, y: clamp(v, 0, Dp - 1) }; }), { min: 0, max: Dp - 1 }),
          h('span', { class: 'unit', text: 'level ' + SM.cellHeight(s, e[end].x, e[end].y) }),
        ])));
      });
      body.appendChild(row('Width', numInput(e.width || 1, mut(function (v) { e.width = v; }), { min: 1, max: 16 }), [h('span', { class: 'unit', text: 'lanes' })]));
      body.appendChild(h('div', { class: 'note', text: connSummary(e) }));
      body.appendChild(lockField(e));
      var probs = SM.connectorProblems(s, A.defs, e);
      body.appendChild(probs.length ? h('ul', { class: 'problems' }, probs.map(function (p) { return h('li', { text: p }); })) : h('ul', { class: 'problems ok' }, [h('li', { text: '✓ Valid ' + (cd ? cd.label.toLowerCase() : 'connector') })]));
      body.appendChild(h('div', { class: 'btn-row' }, [
        cd && cd.fillBetween ? h('button', { type: 'button', class: 'ghost small', title: 'Set stepped heights on the cells between the landings', onclick: function () { edit(function () { SM.autoFillConnectorHeights(A.stage, e, A.defs); }); } }, ['Fill steps']) : null,
        h('button', { type: 'button', class: 'ghost small', onclick: function () { edit(function () { var f = e.from; e.from = e.to; e.to = f; }); } }, ['Swap ends']),
        del,
      ]));
    }
  }

  function renderStagePanel() {
    var s = A.stage;
    var b = $('stageBody');
    b.innerHTML = '';
    var mut = function (fn) { return function (v) { edit(function () { fn(v); }); }; };
    b.appendChild(row('Name', textInput(s.name, mut(function (v) { s.name = v; }))));
    b.appendChild(row('Id', h('span', { class: 'mono', text: s.id }), [h('button', { type: 'button', class: 'ghost small', onclick: renameStage }, ['Rename…'])]));
    b.appendChild(row('Kind', selectEl([
      { value: 'area', label: 'Area (overworld)' }, { value: 'interior', label: '🏠 Interior (inside a building)' }, { value: 'cave', label: '⛰ Cave / dungeon' },
    ], s.kind || 'area', mut(function (v) { s.kind = v; }))));
    var biomes = (A.refs.biomes || []).map(function (x) { return { value: x.id, label: x.name || x.id }; });
    b.appendChild(row('Biome', selectEl([{ value: '', label: '— none —' }].concat(biomes), s.biomeId, mut(function (v) { s.biomeId = v; }))));
    b.appendChild(row('Size', h('span', { class: 'mono', text: s.size.width + ' × ' + s.size.depth + ' bricks' }), [h('button', { type: 'button', class: 'ghost small', onclick: openResizeDialog }, ['Resize…'])]));
    if (SM.stageCameraPresets) {
      var presets = SM.stageCameraPresets();
      var pRow = h('div', { class: 'btn-row' }, presets.map(function (pr) {
        return h('button', {
          type: 'button',
          class: 'ghost small',
          title: 'Resize to fixed-Z Stage-Camera safe preset ' + pr.width + '×' + pr.depth,
          onclick: function () {
            edit(function () {
              var resized = SM.resizeStage(s, pr.width, pr.depth, 'sw', 'grass').stage;
              Object.assign(s, resized);
            });
            mapView.fit();
            brickView.fit();
            status('Applied Stage-Camera preset ' + pr.label, 'ok');
          },
        }, [pr.width + '×' + pr.depth]);
      }));
      b.appendChild(row('Cam presets', pRow));
    }
    var am = s.areaMeta || {};
    var setAm = function (k) {
      return mut(function (v) {
        var next = Object.assign({}, s.areaMeta || {});
        if (v === '' || v === null || v === undefined || v === false) delete next[k];
        else next[k] = v;
        if (Object.keys(next).length) s.areaMeta = next;
        else delete s.areaMeta;
      });
    };
    b.appendChild(row('Area role', selectEl([
      { value: '', label: '— default —' },
      { value: 'monument', label: 'Monument' },
      { value: 'named_place', label: 'Named Place' },
      { value: 'wilderness', label: 'Wilderness' },
      { value: 'crossing', label: 'Crossing' },
    ], am.role || '', setAm('role'))));
    b.appendChild(checkbox('Lock biome (area wrapper)', !!am.biomeLock, setAm('biomeLock'), 'Keep this biome locked across all linked sub-stages'));
    b.appendChild(row('Mood / Audio', h('span', { class: 'row' }, [
      textInput(am.mood || '', setAm('mood'), { placeholder: 'mood / lighting…' }),
      textInput(am.ambientAudio || '', setAm('ambientAudio'), { placeholder: 'ambient audio…' }),
    ])));
    b.appendChild(h('div', { class: 'divider' }));
    b.appendChild(checkbox('★ This stage is a monument', s.isMonument, function (v) {
      edit(function () {
        s.isMonument = v;
        if (v) {
          if (!s.monumentId) s.monumentId = s.id;
          SM.normalizeStage(s);
        }
      });
      if (v) $('monumentPanel').open = true;
    }, 'This stage is the source of truth for its monuments.json record'));
    if (s.isMonument) b.appendChild(h('div', { class: 'note', text: 'Edit its gameplay details in the Monument panel below. Saving as Production ready publishes it to monuments.json.' }));
    else if (s.monumentId) b.appendChild(h('div', { class: 'note warn', text: 'monumentId ' + s.monumentId + ' is set but the stage is not flagged as a monument.' }));
    b.appendChild(h('div', { class: 'divider' }));
    b.appendChild(checkbox('⇋ Can be mirrored (left ↔ right)', s.canBeMirrored !== false, function (v) { edit(function () { s.canBeMirrored = v; }); if (!v && A.variant && A.variant.mirror) exitVariant(); },
      'The world builder may flip this stage left ↔ right (east ↔ west) to add variety. Only left / right — never top / bottom.'));
    b.appendChild(h('div', { class: 'row' }, [
      h('span', { class: 'note', text: s.canBeMirrored !== false ? 'The world builder may flip this stage east ↔ west (left ↔ right only — north stays north).' : 'This stage is always used as authored (never flipped).' }),
      s.canBeMirrored !== false ? h('button', { type: 'button', class: 'ghost small', title: 'Show the stage flipped left ↔ right (read-only)', onclick: previewMirror }, ['Preview']) : null,
    ]));
    b.appendChild(h('div', { class: 'divider' }));
    b.appendChild(row('Tags', textInput((s.tags || []).join(', '), mut(function (v) { s.tags = v.split(',').map(function (t) { return t.trim(); }).filter(Boolean); }), { placeholder: 'river, shrine…' })));
    var trav = SM.resolveTraversal(null, A.defs);
    var st = s.traversal || {};
    var setTrav = function (k) {
      return mut(function (v) {
        var t = Object.assign({}, s.traversal || {});
        if (v === null) delete t[k]; else t[k] = v;
        if (Object.keys(t).length) s.traversal = t; else delete s.traversal;
      });
    };
    b.appendChild(row('Jump up', numInput(st.maxJumpUp, setTrav('maxJumpUp'), { min: 0, max: 12, allowEmpty: true, placeholder: String(trav.maxJumpUp) }), [h('span', { class: 'unit', text: 'bricks' })]));
    b.appendChild(row('Drop down', numInput(st.maxDropDown, setTrav('maxDropDown'), { min: 0, max: 12, allowEmpty: true, placeholder: String(trav.maxDropDown) }), [h('span', { class: 'unit', text: 'bricks (blank = default)' })]));
    b.appendChild(h('div', { class: 'note', text: 'Without a connector players can jump up ' + SM.resolveTraversal(s, A.defs).maxJumpUp + ' and drop down ' + SM.resolveTraversal(s, A.defs).maxDropDown + ' bricks. Connectors link any two landings.' }));
  }

  /** The published record, what this stage would publish, and how they differ. */
  function monumentSync(s) {
    if (!s || !s.isMonument || !SM.isSlug(s.monumentId) || !s.monument) return null;
    var published = (A.refs.monuments || []).filter(function (m) { return m.id === s.monumentId; })[0] || null;
    var rec = SM.monumentRecord(s, A.defs);
    var diff = published ? SM.monumentDiff(rec, published) : [];
    return { published: published, record: rec, diff: diff, state: !published ? 'new' : diff.length ? 'pending' : 'in_sync' };
  }

  function renderMonument() {
    var panel = $('monumentPanel');
    var s = A.stage;
    if (!s || !s.isMonument) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    if (!s.monument) SM.normalizeStage(s);
    var m = s.monument;
    var b = $('monumentBody');
    b.innerHTML = '';
    var mut = function (fn) { return function (v) { edit(function () { fn(v); }); }; };
    var list = function (v) { return v.split(',').map(function (t) { return t.trim(); }).filter(Boolean); };
    var sync = monumentSync(s);
    var syncText = !sync ? 'Set a monument id to publish.' :
      sync.state === 'in_sync' ? '✓ monuments.json is in sync with this stage.' :
      sync.state === 'new' ? '＋ New monument — added to monuments.json when saved as Production ready.' :
      '● Saving as Production ready updates monuments.json: ' + sync.diff.join(', ');
    $('monumentSub').textContent = sync ? (sync.state === 'in_sync' ? '✓ in sync' : sync.state === 'new' ? 'new' : sync.diff.length + ' change(s) to publish') : '';
    b.appendChild(h('div', { class: 'note sync-' + (sync ? sync.state : 'none'), text: syncText + (sync && sync.state !== 'in_sync' && s.status !== 'production' ? ' (currently a draft)' : '') }));

    // Monument Mini-Map preview & editor
    if (SM.buildStageMiniMap) {
      var mm = s.miniMap && Array.isArray(s.miniMap.rooms) && s.miniMap.rooms.length ? s.miniMap : SM.buildStageMiniMap(s);
      var maxGX = 0, maxGY = 0;
      mm.rooms.forEach(function (rm) { if (rm.gridX > maxGX) maxGX = rm.gridX; if (rm.gridY > maxGY) maxGY = rm.gridY; });
      var mmGrid = h('div', {
        class: 'monument-minimap',
        style: 'grid-template-columns: repeat(' + (maxGX + 1) + ', minmax(88px, 1fr));',
      });
      mm.rooms.forEach(function (rm) {
        var isCur = rm.subStageId === A.activeSubStageId || (!A.activeSubStageId && rm.isEntry);
        var cell = h('button', {
          type: 'button',
          class: 'mm-room' + (isCur ? ' on' : '') + (rm.isEntry ? ' entry' : ''),
          style: 'grid-column:' + (rm.gridX + 1) + ';grid-row:' + (rm.gridY + 1) + ';',
          title: rm.label + ' (' + rm.width + '×' + rm.depth + ') · ' + (rm.pois ? rm.pois.length : 0) + ' POI(s) · click to edit screen',
          onclick: function () {
            if (!Array.isArray(s.subStages) || !s.subStages.length || rm.subStageId === A.activeSubStageId) return;
            if (A.activeSubStageId) SM.syncRootToSubStage(s, A.activeSubStageId);
            A.activeSubStageId = rm.subStageId;
            SM.loadSubStageIntoRoot(s, rm.subStageId);
            A.sel = null;
            mapView.fit();
            brickView.fit();
            recompute();
            renderPanels();
            requestRender(true);
          },
        }, [
          h('span', { class: 'mm-title', text: (rm.isEntry ? '⚑ ' : '') + rm.label }),
          h('span', { class: 'mm-meta', text: rm.width + '×' + rm.depth + (rm.pois && rm.pois.length ? ' · ★' + rm.pois.length : '') + (rm.exits && rm.exits.length ? ' · ' + rm.exits.map(function (x) { return x.side[0].toUpperCase(); }).join('') : '') }),
        ]);
        mmGrid.appendChild(cell);
      });
      b.appendChild(h('div', { class: 'mm-wrap' }, [
        h('div', { class: 'mm-head' }, [
          h('strong', { text: 'Mini-Map (' + mm.rooms.length + ' room' + (mm.rooms.length === 1 ? '' : 's') + ', ' + mm.edges.length + ' link' + (mm.edges.length === 1 ? '' : 's') + ')' }),
          h('button', {
            type: 'button',
            class: 'ghost small',
            title: 'Recompute mini-map rooms, grid layout, POIs, and edges from sub-stages',
            onclick: function () {
              edit(function () {
                if (A.activeSubStageId) SM.syncRootToSubStage(s, A.activeSubStageId);
                delete s.miniMap;
                s.miniMap = SM.buildStageMiniMap(s);
              });
              status('Rebuilt monument mini-map (' + s.miniMap.rooms.length + ' rooms)', 'ok');
            },
          }, ['↻ Rebuild']),
        ]),
        mmGrid,
      ]));
    }

    if (s.publishedMonumentId && s.monumentId && s.publishedMonumentId !== s.monumentId) {
      var rn = h('div', { class: 'note warn', text: 'Published as "' + s.publishedMonumentId + '". Saving as Production ready renames it to "' + s.monumentId + '" in monuments.json and in every campaign file that refers to it (checking…)' });
      b.appendChild(rn);
      api('GET', '/api/monuments/' + encodeURIComponent(s.publishedMonumentId) + '/references').then(function (r) {
        if (!r.ok) return;
        var refsList = r.json.references || [];
        rn.textContent = 'Published as "' + s.publishedMonumentId + '". Saving as Production ready renames it to "' + s.monumentId + '" in monuments.json' +
          (refsList.length ? ' and updates ' + refsList.reduce(function (t, x) { return t + x.count; }, 0) + ' reference(s) in ' + refsList.map(function (x) { return x.file; }).join(', ') : ' (no other campaign file refers to it)') +
          '. Flag names such as "' + s.publishedMonumentId + ':…" stay as they are.';
      });
    } else if (s.publishedMonumentId) {
      b.appendChild(h('div', { class: 'note', text: 'Published as "' + s.publishedMonumentId + '" — the scenario builder shows it under this id.' }));
    }
    if ((A.refs.playgroundMonumentOverrides || []).indexOf(s.monumentId) >= 0) {
      b.appendChild(h('div', { class: 'note warn' }, [
        'The narrative playground has its own copy of "' + s.monumentId + '", which hides this stage\'s published record in the scenario builder\'s merged view. ',
        h('button', { type: 'button', class: 'ghost small', onclick: async function () {
          if (!window.confirm('Remove the playground copy of "' + s.monumentId + '" (data/playground/scenarios/monuments.json)?')) return;
          var r = await api('DELETE', '/api/monuments/' + encodeURIComponent(s.monumentId) + '/playground-override');
          if (!r.ok) return status('Could not remove it: ' + (r.json.error || r.status), 'err');
          await refreshRefs();
          recompute();
          renderPanels();
          status('Removed the playground copy — the scenario builder now shows the published monument', 'ok');
        } }, ['Remove playground copy']),
      ]));
    }
    var ids = (A.refs.monuments || []).map(function (r) { return r.id; });
    var idIn = textInput(s.monumentId || '', function (v, input) {
      if (v && !SM.isSlug(v)) { input.classList.add('invalid'); return status('Monument ids are lowercase letters, digits and _', 'err'); }
      edit(function () { s.monumentId = v || null; });
    }, { mono: true, placeholder: s.id });
    idIn.setAttribute('list', 'monumentIds');
    b.appendChild(row('Monument id', idIn, [h('datalist', { id: 'monumentIds' }, ids.map(function (id) { return h('option', { value: id }); }))]));

    // derived from the layout
    var d = SM.monumentDerived(s, A.defs);
    var dv = function (label, value, tip) { return h('div', { class: 'derived', title: tip }, [h('span', { class: 'muted', text: label }), h('strong', { text: value })]); };
    b.appendChild(h('div', { class: 'field-label', text: 'From the layout (edit the stage to change these)' }));
    b.appendChild(h('div', { class: 'derived-grid' }, [
      dv('Stage size', d.stageSize.width + ' × ' + d.stageSize.depth, 'The stage size'),
      dv('Elevation levels', d.elevationLevels.join(', '), 'Stories that walkable ground stands on (level ÷ ' + A.grid.bricksPerStory + ', rounded down)'),
      dv('Entry sides', d.entrySides.join(', ') || '—', 'Sides with an edge entrance, in entrance order'),
      dv('Safe haven', d.isSafeHaven ? 'yes' : 'no', 'Yes when there is a Rest point hot spot'),
      dv('Roaming enemies', d.allowRoamingEnemies ? 'allowed' : 'none', 'None when No-enemies hot spots cover every walkable cell'),
      dv('Rope bridge', d.hasRopeBridge ? 'yes' : 'no', 'Yes when a rope-bridge connector exists'),
    ]));

    // authored details
    b.appendChild(h('div', { class: 'field-label', text: 'Monument details' }));
    b.appendChild(row('Subtitle', textInput(m.subtitle, mut(function (v) { m.subtitle = v; }), { placeholder: 'e.g. Erana\'s Peace Haven' })));
    var arche = SM.monumentArchetypes().slice();
    if (m.archetype && arche.indexOf(m.archetype) < 0) arche.push(m.archetype);
    b.appendChild(row('Archetype', selectEl(arche.map(function (x) { return { value: x, label: x }; }), m.archetype, mut(function (v) { m.archetype = v; }))));
    var back = SM.monumentBackdrops().slice();
    if (m.backdropType && back.indexOf(m.backdropType) < 0) back.push(m.backdropType);
    b.appendChild(row('Backdrop', selectEl(back.map(function (x) { return { value: x, label: x }; }), m.backdropType, mut(function (v) { m.backdropType = v; }))));
    b.appendChild(row('Initial state', textInput(m.initialState, mut(function (v) { m.initialState = v; }), { mono: true, placeholder: 'glade_serene' })));
    b.appendChild(row('Day / night', textInput(m.dayNightBehavior, mut(function (v) { m.dayNightBehavior = v; }), { mono: true, placeholder: 'calm_sanctuary' })));
    b.appendChild(row('Key tags', textInput((m.requiredKeyTags || []).join(', '), mut(function (v) { m.requiredKeyTags = list(v); }), { placeholder: 'required key tags' })));
    b.appendChild(row('Sets flags', textInput((m.setsFlags || []).join(', '), mut(function (v) { m.setsFlags = list(v); }), { mono: true, placeholder: 'sunlit_glade:rested' })));
    b.appendChild(checkbox('Has a hidden alcove', m.hasHiddenAlcove, function (v) { edit(function () { m.hasHiddenAlcove = v; }); }));

    // visual variant pools
    var vp = m.visualVariantPools;
    b.appendChild(h('div', { class: 'field-label', text: 'Visual variation pools' }));
    var tints = h('div', { class: 'row wrap' });
    (vp.paletteTints || []).forEach(function (c, i) {
      var ci = h('input', { type: 'color', value: /^#[0-9a-fA-F]{6}$/.test(c) ? c : '#888888', title: c });
      ci.addEventListener('change', function () { edit(function () { vp.paletteTints[i] = ci.value.toUpperCase(); }); });
      tints.appendChild(h('span', { class: 'tint' }, [ci, h('button', { type: 'button', class: 'ghost small', text: '✕', title: 'Remove', onclick: function () { edit(function () { vp.paletteTints.splice(i, 1); }); } })]));
    });
    tints.appendChild(h('button', { type: 'button', class: 'ghost small', onclick: function () { edit(function () { vp.paletteTints.push('#CCCCCC'); }); } }, ['+ Tint']));
    b.appendChild(row('Palette tints', tints));
    var mr = vp.mistDensityRange || [0, 0];
    b.appendChild(row('Mist density', h('span', { class: 'row' }, [
      numInput(mr[0], mut(function (v) { vp.mistDensityRange = [v, (vp.mistDensityRange || [0, 0])[1]]; }), { min: 0, max: 1, step: 0.01, int: false }), 'to',
      numInput(mr[1], mut(function (v) { vp.mistDensityRange = [(vp.mistDensityRange || [0, 0])[0], v]; }), { min: 0, max: 1, step: 0.01, int: false }),
    ])));
    b.appendChild(row('Foliage jitter', numInput(vp.foliageJitter, mut(function (v) { vp.foliageJitter = v; }), { min: 0, max: 1, step: 0.05, int: false })));
    b.appendChild(checkbox('Allow slope flip', vp.allowSlopeFlip, function (v) { edit(function () { vp.allowSlopeFlip = v; }); }));

    // scenarios
    b.appendChild(h('div', { class: 'field-label', text: 'Scenarios (' + m.scenarios.length + ') — the game rolls one per visit, by weight' }));
    var cards = [{ value: '', label: '— none —' }].concat((A.refs.cards || []).map(function (c) { return { value: c.id, label: (c.name || c.id) + ' (' + c.id + ')' }; }));
    var totalW = m.scenarios.reduce(function (t, sc) { return t + (Number(sc.weight) || 0); }, 0);
    m.scenarios.forEach(function (sc, i) {
      var kinds = SM.scenarioKinds().slice();
      if (sc.kind && kinds.indexOf(sc.kind) < 0) kinds.push(sc.kind);
      var smut = function (fn) { return function (v) { edit(function () { fn(v); }); }; };
      var desc = h('textarea', { rows: 2 });
      desc.value = sc.description || '';
      desc.addEventListener('change', function () { edit(function () { sc.description = desc.value; }); });
      var rumor = h('textarea', { rows: 2, placeholder: 'Rumour text' });
      rumor.value = sc.rumorText || '';
      rumor.addEventListener('change', function () { edit(function () { sc.rumorText = rumor.value; }); });
      [desc, rumor].forEach(function (t) { t.addEventListener('keydown', function (ev) { ev.stopPropagation(); }); });
      var pct = totalW > 0 ? Math.round(((Number(sc.weight) || 0) / totalW) * 100) : 0;
      var det = h('details', { class: 'scenario' }, [
        h('summary', {}, [h('strong', { text: sc.title || sc.id || 'Untitled' }), h('span', { class: 'muted', text: ' · ' + (sc.kind || '—') + ' · ' + pct + '%' })]),
        h('div', { class: 'fields' }, [
          row('Id', textInput(sc.id, smut(function (v) { sc.id = v; }), { mono: true })),
          row('Title', textInput(sc.title, smut(function (v) { sc.title = v; }))),
          row('Kind', selectEl(kinds.map(function (k) { return { value: k, label: k }; }), sc.kind || '', smut(function (v) { sc.kind = v; }))),
          row('Weight', numInput(sc.weight, smut(function (v) { sc.weight = v; }), { min: 1, max: 1000 }), [h('span', { class: 'unit', text: pct + '% of rolls' })]),
          row('Description', desc),
          row('Needs key tag', textInput(sc.requiredKeyTag || '', smut(function (v) { sc.requiredKeyTag = v; }), { mono: true, placeholder: 'none' })),
          row('Reward card', selectEl(cards, sc.rewardCardId || '', smut(function (v) { sc.rewardCardId = v; }))),
          row('NPC', textInput(sc.npcId || '', smut(function (v) { sc.npcId = v; }), { mono: true, placeholder: 'npc id' })),
          row('Encounter', textInput(sc.encounterId || '', smut(function (v) { sc.encounterId = v; }), { mono: true, placeholder: 'encounter id' })),
          row('Rumour', rumor),
          row('Sets flags', textInput((sc.setsFlags || []).join(', '), smut(function (v) { sc.setsFlags = list(v); }), { mono: true })),
          h('div', { class: 'btn-row' }, [
            h('button', { type: 'button', class: 'ghost small', disabled: i === 0, onclick: function () { edit(function () { m.scenarios.splice(i - 1, 0, m.scenarios.splice(i, 1)[0]); }); } }, ['↑']),
            h('button', { type: 'button', class: 'ghost small', disabled: i === m.scenarios.length - 1, onclick: function () { edit(function () { m.scenarios.splice(i + 1, 0, m.scenarios.splice(i, 1)[0]); }); } }, ['↓']),
            h('button', { type: 'button', class: 'ghost small danger', onclick: function () { edit(function () { m.scenarios.splice(i, 1); }); } }, ['Delete scenario']),
          ]),
        ]),
      ]);
      b.appendChild(det);
    });
    b.appendChild(h('button', { type: 'button', class: 'ghost small', onclick: function () {
      edit(function () {
        var sid = SM.nextId(m.scenarios, (s.monumentId || s.id) + '_scenario');
        m.scenarios.push({ id: sid, title: 'New scenario', kind: 'ambient', weight: 10, description: '', requiredKeyTag: '', rewardCardId: '', npcId: '', encounterId: '', rumorText: '', setsFlags: [] });
      });
      var all = $('monumentBody').querySelectorAll('details.scenario');
      if (all.length) all[all.length - 1].open = true;
    } }, ['+ Scenario']));

    // epoch skins
    b.appendChild(h('div', { class: 'field-label', text: 'Epoch skins' }));
    (A.refs.epochs || []).forEach(function (ep) {
      var sk = m.epochSkins[ep.id];
      var ensure = function () {
        if (!m.epochSkins[ep.id]) m.epochSkins[ep.id] = { paletteHex: '#888888', accentHex: '#CCCCCC', propTheme: '', loreText: '' };
        return m.epochSkins[ep.id];
      };
      var lore = h('textarea', { rows: 2, placeholder: 'How the monument looks and feels in ' + (ep.name || ep.id) });
      lore.value = sk ? sk.loreText || '' : '';
      lore.addEventListener('change', function () { edit(function () { ensure().loreText = lore.value; }); });
      lore.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
      var col = function (key, fallback) {
        var ci = h('input', { type: 'color', value: sk && /^#[0-9a-fA-F]{6}$/.test(sk[key] || '') ? sk[key] : fallback });
        ci.addEventListener('change', function () { edit(function () { ensure()[key] = ci.value.toUpperCase(); }); });
        return ci;
      };
      b.appendChild(h('details', { class: 'scenario' }, [
        h('summary', {}, [h('strong', { text: ep.name || ep.id }), h('span', { class: 'muted', text: sk && sk.loreText ? ' · ' + sk.propTheme : ' · not set' })]),
        h('div', { class: 'fields' }, [
          row('Colours', h('span', { class: 'row' }, [col('paletteHex', '#888888'), h('span', { class: 'unit', text: 'palette' }), col('accentHex', '#CCCCCC'), h('span', { class: 'unit', text: 'accent' })])),
          row('Prop theme', textInput(sk ? sk.propTheme : '', function (v) { edit(function () { ensure().propTheme = v; }); }, { mono: true })),
          row('Lore', lore),
        ]),
      ]));
    });
  }

  function renderNpcs() {
    var panel = $('npcPanel');
    var plan = SM.npcPlan(A.stage);
    panel.hidden = !plan.length;
    if (!plan.length) return;
    $('npcCount').textContent = String(plan.length);
    var b = $('npcBody');
    b.innerHTML = '';
    var names = {};
    (A.refs.npcs || []).forEach(function (n) { names[n.id] = n.name || n.id; });
    var ul = h('ul', { class: 'el-list npc-list' });
    plan.forEach(function (slot) {
      var who = slot.npcId ? names[slot.npcId] || slot.npcId : 'any NPC';
      var odds = slot.required ? 'required' : slot.chance + '% chance';
      var where = slot.places.length === 1 ? 'at ' + slot.places[0].label : 'one of ' + slot.places.length + ' places: ' + slot.places.map(function (q) { return q.label + ' ' + q.share + '%'; }).join(' · ');
      ul.appendChild(h('li', { title: 'Click to select', onclick: function () { setMode('hotspots', true); select('hotspot', slot.places[0].id); } }, [
        h('span', { class: 'dot', style: 'background:' + (slot.required ? '#38bdf8' : '#64748b') }),
        h('span', { class: 'lbl' }, [h('strong', { text: (slot.group ? slot.group.replace(/_/g, ' ') : slot.places[0].label) + ' — ' + who }), h('br'), h('span', { class: 'muted', text: odds + ' · ' + where })]),
      ]));
    });
    b.appendChild(ul);
    b.appendChild(h('div', { class: 'note', text: 'Set these on each NPC place (Hot spots → NPC place): required or a chance, and a shared group name to make places alternatives for one NPC (weight = preference).' }));
  }

  function renderLore() {
    var s = A.stage;
    var b = $('loreBody');
    b.innerHTML = '';
    $('loreCount').textContent = String(s.lore.length);
    var epochs = A.refs.epochs || [];
    s.lore.forEach(function (f, i) {
      var ta = h('textarea', { rows: 2, placeholder: 'A lore fact about this place…' });
      ta.value = f.text || '';
      ta.addEventListener('change', function () { edit(function () { f.text = ta.value; }); });
      ta.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
      var chips = epochs.map(function (ep) {
        var on = Array.isArray(f.epochs) && f.epochs.indexOf(ep.id) >= 0;
        return h('button', { type: 'button', class: 'epoch-chip' + (on ? ' on' : ''), title: on ? 'Only true in ' + ep.name : 'Click: only true in ' + ep.name, onclick: function () {
          edit(function () {
            var list = Array.isArray(f.epochs) ? f.epochs.slice() : [];
            var k = list.indexOf(ep.id);
            if (k >= 0) list.splice(k, 1); else list.push(ep.id);
            if (list.length) f.epochs = list; else delete f.epochs;
          });
        } }, [ep.name || ep.id]);
      });
      var idIn = textInput(f.id, function (v, input) {
        if (!SM.isSlug(v) || s.lore.some(function (o) { return o !== f && o.id === v; })) { input.classList.add('invalid'); return status('Lore ids must be unique slugs', 'err'); }
        edit(function () { f.id = v; });
      }, { mono: true });
      idIn.classList.add('lore-id');
      b.appendChild(h('div', { class: 'lore-item' }, [
        ta,
        h('div', { class: 'lore-foot' }, [h('span', { class: 'note', text: 'True in:' })].concat(chips, [
          h('span', { class: 'note', text: Array.isArray(f.epochs) && f.epochs.length ? '' : '(all epochs)' }),
        ])),
        h('div', { class: 'lore-foot' }, [
          idIn,
          h('button', { type: 'button', class: 'ghost small', title: 'Move up', disabled: i === 0, onclick: function () { edit(function () { s.lore.splice(i - 1, 0, s.lore.splice(i, 1)[0]); }); } }, ['↑']),
          h('button', { type: 'button', class: 'ghost small', title: 'Move down', disabled: i === s.lore.length - 1, onclick: function () { edit(function () { s.lore.splice(i + 1, 0, s.lore.splice(i, 1)[0]); }); } }, ['↓']),
          h('button', { type: 'button', class: 'ghost small danger', title: 'Delete this fact', onclick: function () { edit(function () { s.lore.splice(i, 1); }); } }, ['✕']),
        ]),
      ]));
    });
    b.appendChild(h('button', { type: 'button', class: 'ghost small', onclick: function () {
      edit(function () { s.lore.push({ id: SM.nextId(s.lore, s.id + '_lore'), text: '' }); });
      var tas = $('loreBody').querySelectorAll('textarea');
      if (tas.length) tas[tas.length - 1].focus();
    } }, ['+ Add lore fact']));
  }

  function renderElements() {
    if (!A.stage) return;
    var s = A.stage;
    var b = $('elementsBody');
    b.innerHTML = '';
    var groups = [
      { kind: 'object', list: 'objects', title: 'Objects', color: function (e) { var d = SM.objectDef(A.defs, e); return d ? d.color : '#f0f'; }, label: function (e) { return (e.type === 'special' ? '★ ' : '') + SM.objectLabel(A.defs, e); }, tag: function (e) { return e.w + '×' + e.d + ' @' + e.x + ',' + e.y; } },
      { kind: 'hotspot', list: 'hotspots', title: 'Hot spots', color: function (e) { var d = SM.defById(A.defs.hotspotTypes, e.type); return d ? d.color : '#f0f'; }, label: function (e) { var d = SM.defById(A.defs.hotspotTypes, e.type); return e.label || (d ? d.label : e.type); }, tag: function (e) { return e.type; } },
      { kind: 'entrance', list: 'entrances', title: 'Entrances', color: function (e) { return e.required ? '#f59e0b' : '#38bdf8'; }, label: function (e) { return e.id; }, tag: function (e) { return e.side + (e.role ? ' · ' + e.role : '') + (e.required ? ' · required' : ' · optional'); } },
      { kind: 'connector', list: 'connectors', title: 'Connectors', color: function (e) { var d = SM.defById(A.defs.connectorTypes, e.type); return d ? d.color : '#f0f'; }, label: function (e) { return e.id; }, tag: function (e) { return e.type; } },
    ];
    groups.forEach(function (g) {
      var items = s[g.list];
      var ul = h('ul', { class: 'el-list' });
      items.forEach(function (e) {
        var hasErr = issuesFor(g.list, e).some(function (i) { return i.severity === 'error'; });
        var on = A.sel && A.sel.kind === g.kind && A.sel.id === e.id;
        ul.appendChild(h('li', { class: on ? 'on' : '', onclick: function () { setMode(KIND_MODE[g.kind], true); select(g.kind, e.id); } }, [
          h('span', { class: 'dot', style: 'background:' + g.color(e) }),
          h('span', { class: 'lbl' + (hasErr ? ' err' : ''), text: g.label(e) }),
          e.when ? h('span', { class: 'tag', text: '⚑', title: 'Only present when: ' + [].concat(e.when.flags || [], (e.when.notFlags || []).map(function (f) { return 'not ' + f; })).join(', ') }) : null,
          e.trigger ? h('span', { class: 'tag', text: '⚡', title: 'Trigger' }) : null,
          e.locked ? h('span', { class: 'tag', text: '🔒' }) : null,
          h('span', { class: 'tag', text: g.tag(e) }),
        ]));
      });
      b.appendChild(h('div', { class: 'el-group' }, [h('h3', {}, [h('span', { text: g.title }), h('span', { text: String(items.length) })]), items.length ? ul : h('div', { class: 'note', text: 'None yet — use the ' + g.title + ' mode.' })]));
    });
  }

  function renderVariation() {
    var s = A.stage;
    var b = $('variationBody');
    b.innerHTML = '';
    if (!s) return;
    // edits made here re-roll the preview (if one is open) so the effect is visible straight away
    var editVar = function (fn) {
      var seed = A.variant ? A.variant.seed : null;
      edit(fn);
      if (seed) rollVariant(seed);
    };
    b.appendChild(h('div', { class: 'note', text: 'The world builder may vary unlocked content for the aspects ticked below. Locked cells and locked elements are always kept exactly as authored, and a variant is never allowed to break the stage.' }));
    var labels = { terrain: 'Terrain borders', overlay: 'Overlay items', height: 'Cliff edges', objects: 'Objects', hotspots: 'Hot spots', entrances: 'Entrances (open / slide)', connectors: 'Connector types' };
    var grid = h('div', { class: 'row wrap' });
    SM.variationAspects().forEach(function (k) {
      grid.appendChild(checkbox(labels[k] || k, s.variation.allow[k], function (v) { editVar(function () { s.variation.allow[k] = v; }); }));
    });
    b.appendChild(h('div', { class: 'field-label', text: 'Generator may vary' }));
    b.appendChild(grid);
    var pct = Math.round(SM.variationStrength(s) * 100);
    var slider = h('input', { type: 'range', min: '0', max: '100', value: String(pct), style: 'flex:1' });
    var pctLabel = h('span', { class: 'unit mono', text: pct + '%' });
    slider.addEventListener('input', function () { pctLabel.textContent = slider.value + '%'; });
    slider.addEventListener('change', function () { editVar(function () { s.variation.strength = Number(slider.value) / 100; }); });
    b.appendChild(row('Strength', slider, [pctLabel]));

    // preview
    b.appendChild(h('div', { class: 'divider' }));
    var seedIn = textInput(A.variant && !A.variant.mirror ? A.variant.seed : A.variantSeed, function (v) { if (v) rollVariant(v); }, { mono: true, placeholder: 'seed' });
    b.appendChild(row('Preview', seedIn, [
      h('button', { type: 'button', class: 'ghost small', title: 'Roll a new random seed', onclick: function () { rollVariant(randomSeed()); } }, ['🎲']),
      A.variant
        ? h('button', { type: 'button', class: 'ghost small', onclick: function () { exitVariant(); } }, ['Exit'])
        : h('button', { type: 'button', class: 'small', onclick: function () { rollVariant(seedIn.value || A.variantSeed); } }, ['Preview']),
    ]));
    if (A.variant && !A.variant.mirror) {
      var r = A.variant.result;
      b.appendChild(h('div', { class: 'note', text: r.changes.length ? r.changes.length + ' change(s)' + (r.rejected ? ' · ' + r.rejected + ' rejected (would have broken the stage)' : '') + ' — click one to find it:' : 'No changes for this seed — unlock cells / elements or tick more aspects.' }));
      var ul = h('ul', { class: 'el-list change-list' });
      r.changes.forEach(function (c) {
        ul.appendChild(h('li', { onclick: function () { A.flash = c.cells; requestRender(false); } }, [
          h('span', { class: 'aspect aspect-' + c.aspect, text: c.aspect }),
          h('span', { class: 'lbl', text: c.message, title: c.message }),
        ]));
      });
      b.appendChild(ul);
    } else {
      b.appendChild(h('div', { class: 'note', text: 'Preview shows a seeded variant in both views (read-only) with the varied cells highlighted.' }));
    }

    // locks
    var total = 0;
    var locked = 0;
    for (var y = 0; y < s.size.depth; y++) {
      for (var x = 0; x < s.size.width; x++) {
        if (SM.isVoid(s, x, y)) continue;
        total++;
        if (SM.cellLocked(s, x, y)) locked++;
      }
    }
    b.appendChild(h('div', { class: 'divider' }));
    b.appendChild(row('Cells', h('span', { text: locked + ' of ' + total + ' locked' }), [
      h('button', { type: 'button', class: 'ghost small', onclick: function () { setMode('locks'); } }, ['Paint…']),
    ]));
    b.appendChild(h('div', { class: 'btn-row' }, [
      h('button', { type: 'button', class: 'ghost small', onclick: function () { editVar(function () { SM.paintCells(s, 'locks', allSolidCells(), true); }); } }, ['Lock all cells']),
      h('button', { type: 'button', class: 'ghost small', onclick: function () { editVar(function () { SM.paintCells(s, 'locks', allSolidCells(), false); }); } }, ['Unlock all cells']),
    ]));
    var els = [].concat(s.objects, s.hotspots, s.entrances, s.connectors);
    var lockedEls = els.filter(function (e) { return e.locked; }).length;
    b.appendChild(row('Elements', h('span', { text: lockedEls + ' of ' + els.length + ' locked' })));
    b.appendChild(h('div', { class: 'btn-row' }, [
      h('button', { type: 'button', class: 'ghost small', onclick: function () { editVar(function () { els.forEach(function (e) { e.locked = true; }); }); } }, ['Lock all elements']),
      h('button', { type: 'button', class: 'ghost small', onclick: function () { editVar(function () { els.forEach(function (e) { e.locked = false; }); }); } }, ['Unlock all elements']),
    ]));
  }
  function allSolidCells() {
    var out = [];
    var s = A.stage;
    for (var y = 0; y < s.size.depth; y++) for (var x = 0; x < s.size.width; x++) if (!SM.isVoid(s, x, y)) out.push([x, y]);
    return out;
  }

  function renderValidation() {
    var v = A.validation;
    var ul = $('valList');
    ul.innerHTML = '';
    if (!v) return;
    $('valCounts').textContent = v.errors.length + ' errors · ' + v.warnings.length + ' warnings' + (v.infos.length ? ' · ' + v.infos.length + ' notes' : '');
    if (!v.issues.length) {
      ul.appendChild(h('li', { class: 'ok', text: '✓ No problems — ready for production.' }));
      return;
    }
    var order = { error: 0, warning: 1, info: 2 };
    v.issues.slice().sort(function (a, b) { return order[a.severity] - order[b.severity]; }).forEach(function (i) {
      ul.appendChild(h('li', { class: i.severity, title: i.path, onclick: function () { navigate(i); } }, [
        h('span', { class: 'sev', text: i.severity === 'error' ? '✕' : i.severity === 'warning' ? '!' : 'i' }),
        h('span', {}, [i.message, i.path ? h('span', { class: 'path', text: '  ' + i.path }) : null]),
      ]));
    });
  }

  function navigate(issue) {
    var m = /^(objects|hotspots|entrances|connectors)\[(\d+)\]/.exec(issue.path);
    var kindOf = { objects: 'object', hotspots: 'hotspot', entrances: 'entrance', connectors: 'connector' };
    if (m) {
      var e = A.stage[m[1]][Number(m[2])];
      if (e) {
        setMode(KIND_MODE[kindOf[m[1]]], true);
        select(kindOf[m[1]], e.id);
      }
    } else if (issue.path.indexOf('lore') === 0) {
      $('lorePanel').open = true;
      $('lorePanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else if (issue.path === 'name') {
      $('nameInput').focus();
    } else if (issue.path.indexOf('variation') === 0) {
      $('variationPanel').open = true;
    } else if (issue.path === 'biomeId' || issue.path === 'monumentId') {
      $('stagePanel').open = true;
    }
    A.flash = issue.cells || (m ? selectionCells() : null);
    requestRender(false);
    status(issue.message, issue.severity === 'error' ? 'err' : issue.severity === 'warning' ? 'warn' : '');
  }

  // ------------------------------------------------------------------------------------------ dialogs

  var dialogState = null;
  function openDialog(opts) {
    var dlg = $('dialog');
    $('dialogTitle').textContent = opts.title;
    var body = $('dialogBody');
    body.innerHTML = '';
    opts.build(body);
    $('dialogError').hidden = true;
    $('dialogOk').textContent = opts.ok || 'OK';
    $('dialogOk').hidden = !!opts.noOk;
    $('dialogCancel').textContent = opts.noOk ? 'Close' : 'Cancel';
    dialogState = opts;
    dlg.showModal();
  }
  function dialogError(msg) {
    var e = $('dialogError');
    e.textContent = msg;
    e.hidden = !msg;
  }
  $('dialogForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    if (!dialogState) return $('dialog').close();
    try {
      var r = await dialogState.onOk();
      if (typeof r === 'string') return dialogError(r);
      $('dialog').close();
    } catch (err) {
      dialogError(err && err.message ? err.message : String(err));
    }
  });
  $('dialogCancel').addEventListener('click', function () { $('dialog').close(); });
  $('dialog').addEventListener('keydown', function (ev) { ev.stopPropagation(); });

  function openNewDialog() {
    var mode = 'blank';
    var idTouched = false;
    var f = {};
    openDialog({
      title: 'New stage',
      ok: 'Create',
      build: function (body) {
        var tabs = h('div', { class: 'seg tabs' });
        var blank = h('div', { class: 'fields' });
        var fromMon = h('div', { class: 'fields', hidden: true });
        var fromCave = h('div', { class: 'fields', hidden: true });
        [['blank', 'Blank'], ['monument', '★ From monument'], ['cave', '⛰ Cave from scenario']].forEach(function (t) {
          tabs.appendChild(h('button', { type: 'button', class: 'seg-btn' + (t[0] === 'blank' ? ' on' : ''), onclick: function (ev) {
            mode = t[0];
            Array.prototype.forEach.call(tabs.children, function (b) { b.classList.remove('on'); });
            ev.currentTarget.classList.add('on');
            blank.hidden = mode !== 'blank';
            fromMon.hidden = mode !== 'monument';
            fromCave.hidden = mode !== 'cave';
            if (mode === 'cave') previewCave();
          } }, [t[1]]));
        });
        body.appendChild(tabs);
        f.name = h('input', { class: 'text', placeholder: 'e.g. Old Quarry' });
        f.id = h('input', { class: 'text mono', placeholder: 'old_quarry' });
        f.name.addEventListener('input', function () { if (!idTouched) f.id.value = slugify(f.name.value); });
        f.id.addEventListener('input', function () { idTouched = true; });
        f.w = h('input', { class: 'num', type: 'number', value: '24', min: String(A.grid.minSize), max: String(A.grid.maxSize) });
        f.d = h('input', { class: 'num', type: 'number', value: '16', min: String(A.grid.minSize), max: String(A.grid.maxSize) });
        f.base = selectEl(A.defs.terrain.filter(function (t) { return t.walkable !== false; }).map(function (t) { return { value: t.id, label: t.label }; }), 'grass', function () {});
        f.biome = selectEl([{ value: '', label: '— none —' }].concat((A.refs.biomes || []).map(function (b) { return { value: b.id, label: b.name || b.id }; })), '', function () {});
        blank.appendChild(row('Name', f.name));
        blank.appendChild(row('Id', f.id));
        blank.appendChild(row('Size', h('span', { class: 'row' }, [f.w, '×', f.d, h('span', { class: 'unit', text: 'bricks (width × depth, ' + A.grid.minSize + '–' + A.grid.maxSize + ')' })])));
        f.kind = selectEl([{ value: 'area', label: 'Area (overworld)' }, { value: 'interior', label: '🏠 Interior (inside a building)' }, { value: 'cave', label: '⛰ Cave / dungeon (hand-built)' }], 'area', function (v) {
          if (v === 'interior') f.base.value = 'wood_floor';
          if (v === 'cave') f.base.value = 'cave_floor';
        });
        blank.appendChild(row('Kind', f.kind));
        blank.appendChild(row('Terrain', f.base));
        blank.appendChild(row('Biome', f.biome));
        var existing = {};
        A.list.forEach(function (s) { if (s.monumentId) existing[s.monumentId] = s.id; });
        f.mon = selectEl((A.refs.monuments || []).map(function (m) {
          return { value: m.id, label: (m.displayName || m.name || m.id) + (existing[m.id] ? '  (has stage ' + existing[m.id] + ')' : '') };
        }), '', function () {});
        f.monId = h('input', { class: 'text mono', placeholder: 'defaults to the monument id' });
        f.monBase = selectEl(A.defs.terrain.filter(function (t) { return t.walkable !== false; }).map(function (t) { return { value: t.id, label: t.label }; }), 'grass', function () {});
        fromMon.appendChild(row('Monument', f.mon));
        fromMon.appendChild(row('Stage id', f.monId));
        fromMon.appendChild(row('Terrain', f.monBase));
        fromMon.appendChild(h('div', { class: 'note', text: 'Starts from the monument record: stage size, one entrance per entry side, lore from each epoch skin, and no-enemy / rest hot spots for havens.' }));
        // cave from a scenario: live preview of the generated layout
        f.caveSc = selectEl((A.caveScenarios || []).map(function (c) { return { value: c.id, label: c.name }; }), (A.caveScenarios[0] || {}).id || '', function () { previewCave(); });
        f.caveSeed = h('input', { class: 'text mono', value: 'cave_' + Math.floor(Math.random() * 1e5).toString(36) });
        f.caveSeed.addEventListener('input', function () { previewCave(); });
        f.caveName = h('input', { class: 'text', placeholder: 'defaults to the scenario name' });
        f.caveId = h('input', { class: 'text mono', placeholder: 'e.g. cave_hollow_deep' });
        f.caveDesc = h('div', { class: 'note' });
        f.cavePrev = h('div', { class: 'cave-preview' });
        fromCave.appendChild(row('Scenario', f.caveSc));
        fromCave.appendChild(f.caveDesc);
        fromCave.appendChild(row('Seed', f.caveSeed, [h('button', { type: 'button', class: 'ghost small', onclick: function () { f.caveSeed.value = 'cave_' + Math.floor(Math.random() * 1e5).toString(36); previewCave(); } }, ['🎲'])]));
        fromCave.appendChild(row('Name', f.caveName));
        fromCave.appendChild(row('Id', f.caveId));
        fromCave.appendChild(f.cavePrev);
        function previewCave() {
          var sc = (A.caveScenarios || []).filter(function (c) { return c.id === f.caveSc.value; })[0];
          if (!sc) return;
          f.caveDesc.textContent = sc.description || '';
          var r = SM.generateCave(sc, A.defs, f.caveSeed.value || 'seed', { prefabs: A.prefabs });
          f.cavePrev.innerHTML = '';
          f.cavePrev.appendChild(clipThumb(r.stage, 300, 200));
          f.cavePrev.appendChild(h('div', { class: 'note', text: r.stage.size.width + '×' + r.stage.size.depth + ' · ' + r.report.chambers.length + ' chambers (' +
            r.report.chambers.map(function (c) { return c.id + ' L' + c.level + (c.prefab ? ' ★' + c.prefab : ''); }).join(', ') + ') · treasure in ' + r.report.loot }));
          if (!f.caveId.value || f.caveId.dataset.auto) { f.caveId.value = slugify('cave_' + sc.id + '_' + f.caveSeed.value); f.caveId.dataset.auto = '1'; }
        }
        f.caveId.addEventListener('input', function () { delete f.caveId.dataset.auto; });
        body.appendChild(blank);
        body.appendChild(fromMon);
        body.appendChild(fromCave);
        setTimeout(function () { f.name.focus(); }, 0);
      },
      onOk: async function () {
        var body;
        if (mode === 'blank') {
          body = { id: f.id.value.trim() || slugify(f.name.value), name: f.name.value.trim() || 'New Stage', kind: f.kind.value, width: Number(f.w.value), depth: Number(f.d.value), baseTile: f.base.value, biomeId: f.biome.value };
        } else if (mode === 'cave') {
          body = { id: f.caveId.value.trim(), name: f.caveName.value.trim() || undefined, fromCaveScenario: f.caveSc.value, seed: f.caveSeed.value || 'seed' };
        } else {
          if (!f.mon.value) return 'Choose a monument';
          body = { id: f.monId.value.trim() || f.mon.value, fromMonumentId: f.mon.value, baseTile: f.monBase.value };
        }
        if (!SM.isSlug(body.id)) return 'Id must be lowercase letters, digits and _ (e.g. old_quarry)';
        if (!(await confirmDiscard())) return;
        var r = await api('POST', '/api/stages', body);
        if (!r.ok) return r.json.error || 'Could not create the stage';
        await refreshRefs();
        await refreshList();
        await openStage(body.id, true);
        status('Created stage ' + body.id, 'ok');
      },
    });
  }

  function openResizeDialog() {
    var s = A.stage;
    var anchor = 'nw';
    var f = {};
    var report = h('div', { class: 'note' });
    var update = function () {
      var w = clamp(Number(f.w.value) || s.size.width, A.grid.minSize, A.grid.maxSize);
      var d = clamp(Number(f.d.value) || s.size.depth, A.grid.minSize, A.grid.maxSize);
      var r = SM.resizeStage(s, w, d, anchor, f.fill.value === '_void' ? null : f.fill.value).report;
      var parts = [];
      if (r.removed.length) parts.push('Removes: ' + r.removed.join(', '));
      if (r.clipped.length) parts.push('Clips: ' + r.clipped.join(', '));
      report.textContent = (w + ' × ' + d + ' bricks (' + w * A.grid.brickPx + ' × ' + d * A.grid.brickPx + ' px). ') + (parts.length ? parts.join(' · ') : 'Nothing is removed.');
      report.className = 'note' + (r.removed.length ? ' warn' : '');
    };
    openDialog({
      title: 'Resize stage',
      ok: 'Resize',
      build: function (body) {
        f.w = h('input', { class: 'num', type: 'number', value: String(s.size.width), min: String(A.grid.minSize), max: String(A.grid.maxSize) });
        f.d = h('input', { class: 'num', type: 'number', value: String(s.size.depth), min: String(A.grid.minSize), max: String(A.grid.maxSize) });
        f.w.addEventListener('input', update);
        f.d.addEventListener('input', update);
        var ag = h('div', { class: 'anchor-grid' });
        var arrows = { nw: '↖', n: '↑', ne: '↗', w: '←', c: '•', e: '→', sw: '↙', s: '↓', se: '↘' };
        SM.stageAnchors().forEach(function (a) {
          ag.appendChild(h('button', { type: 'button', class: a === anchor ? 'on' : '', title: 'Keep content pinned ' + a, onclick: function (ev) {
            anchor = a;
            Array.prototype.forEach.call(ag.children, function (b) { b.classList.remove('on'); });
            ev.currentTarget.classList.add('on');
            update();
          } }, [arrows[a]]));
        });
        f.fill = selectEl([{ value: '_void', label: 'Void (outside the stage)' }].concat(A.defs.terrain.map(function (t) { return { value: t.id, label: t.label }; })), SM.cellTerrain(s, 0, 0) || 'grass', update);
        body.appendChild(row('Size', h('span', { class: 'row' }, [f.w, '×', f.d, h('span', { class: 'unit', text: 'bricks' })])));
        body.appendChild(row('Anchor', ag, [h('span', { class: 'note', text: 'Existing content stays pinned to this side / corner.' })]));
        body.appendChild(row('New cells', f.fill));
        body.appendChild(report);
        update();
      },
      onOk: function () {
        var w = clamp(Number(f.w.value) || s.size.width, A.grid.minSize, A.grid.maxSize);
        var d = clamp(Number(f.d.value) || s.size.depth, A.grid.minSize, A.grid.maxSize);
        var res = SM.resizeStage(s, w, d, anchor, f.fill.value === '_void' ? null : f.fill.value);
        begin();
        A.stage = res.stage;
        commit();
        fixSelection();
        mapView.fit();
        brickView.fit();
        renderPanels();
        status('Resized to ' + w + ' × ' + d + (res.report.removed.length ? ' — removed ' + res.report.removed.join(', ') : ''), 'ok');
      },
    });
  }

  function openSpecialDialog() {
    var f = {};
    openDialog({
      title: 'Register a special object',
      ok: 'Register',
      build: function (body) {
        body.appendChild(h('div', { class: 'note', text: 'Special objects are labelled and keyed here; the game defines what they do (dialogue, behaviour). The key is shared by every stage that uses it.' }));
        f.label = h('input', { class: 'text', placeholder: 'e.g. Big Talking Tree' });
        f.key = h('input', { class: 'text mono', placeholder: 'big_talking_tree' });
        var keyTouched = false;
        f.label.addEventListener('input', function () { if (!keyTouched) f.key.value = slugify(f.label.value); });
        f.key.addEventListener('input', function () { keyTouched = true; });
        f.desc = h('textarea', { rows: 2, placeholder: 'What the game does with it (for the game team)' });
        f.color = h('input', { type: 'color', value: '#a855f7' });
        f.w = h('input', { class: 'num', type: 'number', value: '2', min: '1', max: '32' });
        f.d = h('input', { class: 'num', type: 'number', value: '2', min: '1', max: '32' });
        f.h = h('input', { class: 'num', type: 'number', value: '3', min: '1', max: '60' });
        f.blocks = h('input', { type: 'checkbox', checked: true });
        body.appendChild(row('Label', f.label));
        body.appendChild(row('Key', f.key));
        body.appendChild(row('Notes', f.desc));
        body.appendChild(row('Colour', f.color));
        body.appendChild(row('Footprint', h('span', { class: 'row' }, [f.w, '×', f.d, h('span', { class: 'unit', text: 'bricks' })])));
        body.appendChild(row('Height', h('span', { class: 'row' }, [f.h, h('span', { class: 'unit', text: 'bricks' })])));
        body.appendChild(h('label', { class: 'check' }, [f.blocks, 'Blocks movement']));
        setTimeout(function () { f.label.focus(); }, 0);
      },
      onOk: async function () {
        var key = f.key.value.trim();
        if (!SM.isSlug(key)) return 'Key must be lowercase letters, digits and _';
        if (!f.label.value.trim()) return 'Label is required';
        if (SM.specialDef(A.defs, key)) return 'Key "' + key + '" is already registered';
        var defs = JSON.parse(JSON.stringify(A.defs));
        var entry = { key: key, label: f.label.value.trim(), color: f.color.value.toUpperCase(), footprint: { w: Math.max(1, Number(f.w.value) || 1), d: Math.max(1, Number(f.d.value) || 1) }, height: Math.max(1, Number(f.h.value) || 1), blocksMovement: f.blocks.checked };
        if (f.desc.value.trim()) entry.description = f.desc.value.trim();
        defs.specialObjects.push(entry);
        var r = await api('PUT', '/api/stage-definitions', defs);
        if (!r.ok) return r.json.error + (r.json.issues ? '\n' + r.json.issues.map(function (i) { return i.message; }).join('\n') : '');
        A.defs = defs;
        A.pal.objectType = 'special:' + key;
        setMode('objects');
        setTool('place');
        recompute();
        renderPanels();
        status('Registered special object "' + key + '" — click the map to place it', 'ok');
      },
    });
  }

  function openHelp() {
    var rows = [
      ['V', 'Select (arrow): click a spot to see everything there, drag to move the top item'],
      ['M', 'Region: mark a rectangle to copy / cut / clear / save as prefab'],
      ['Ctrl+C / X / V', 'Copy / cut the region · paste (works across stages) — R rotates, Shift-click places several'],
      ['1 – 8', 'Modes: terrain, overlay, height, objects, hot spots, entrances, connectors, locks'],
      ['B R F I E', 'Brush, rect, fill, pick, erase'],
      ['P', 'Place (objects)'],
      ['G N D', 'Edge / interior entrance, draw connector'],
      ['[  ]', 'Brush size'],
      ['Alt-click', 'Pick the value under the cursor'],
      ['3 then ▲ / ▼', 'Height mode: choose Raise or Lower (or + / − keys); the badge at the pointer shows what a click does'],
      ['Shift', 'Height: the opposite of the chosen ▲ / ▼ · Locks: invert · Hot spots: add an area'],
      ['R', 'Objects: rotate the selected object'],
      ['Arrows', 'Nudge the selected item'],
      ['Shift+arrows', 'Resize the selected hot-spot area / object (right and bottom edges)'],
      ['Handles', 'Drag the white handles of a selected hot-spot area, object or edge entrance to resize it'],
      ['Del', 'Delete the selection'],
      ['Q / Shift+Q', 'Rotate the brick view'],
      ['Wheel · right-drag', 'Zoom · pan (Space+drag also pans the map)'],
      ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'],
      ['Ctrl+S', 'Save'],
      ['Esc', 'Cancel / deselect'],
    ];
    openDialog({
      title: 'Keyboard & mouse',
      noOk: true,
      build: function (body) {
        body.appendChild(h('table', { class: 'shortcut-table' }, rows.map(function (r) { return h('tr', {}, [h('td', { text: r[0] }), h('td', { text: r[1] })]); })));
      },
      onOk: function () {},
    });
  }

  // ------------------------------------------------------------------------------------------ library

  async function refreshRefs() {
    var r = await api('GET', '/api/stage-definitions');
    if (r.ok) A.refs = r.json.refs;
  }

  async function refreshList() {
    var r = await api('GET', '/api/stages');
    A.list = r.ok ? r.json.stages : [];
    await loadMonuments();
    renderLibrary();
  }

  function renderLibrary() {
    var ul = $('libList');
    ul.innerHTML = '';
    var q = A.search.toLowerCase();
    var items = A.list.filter(function (s) {
      if (A.filter === 'draft' && s.status !== 'draft') return false;
      if (A.filter === 'production' && s.status !== 'production') return false;
      if (A.filter === 'monument' && !s.isMonument) return false;
      if (A.filter === 'interior' && s.kind !== 'interior') return false;
      if (A.filter === 'cave' && s.kind !== 'cave') return false;
      return !q || (s.name || '').toLowerCase().indexOf(q) >= 0 || s.id.indexOf(q) >= 0;
    });
    if (!items.length && A.filter !== 'monument') ul.appendChild(h('li', { class: 'lib-empty', text: A.list.length ? 'No matches' : 'No stages yet' }));
    var SYNC = { in_sync: ' · ✓ published', pending: ' · ● unpublished changes', new: ' · ＋ not published yet' };
    items.forEach(function (s) {
      var cur = A.stage && A.stage.id === s.id;
      ul.appendChild(h('li', { class: cur ? 'on' : '', title: s.loadError || s.id, 'data-id': s.id, onclick: function () { openStage(s.id); } }, [
        h('span', { class: 'st ' + s.status, title: s.status === 'production' ? 'Production ready' : 'Draft' }),
        h('span', { class: 'nm' }, [s.isMonument ? h('span', { class: 'star', text: '★ ' }) : s.kind === 'interior' ? h('span', { text: '🏠 ' }) : s.kind === 'cave' ? h('span', { text: '⛰ ' }) : null, s.name || s.id]),
        s.errorCount ? h('span', { class: 'badge-err', text: s.errorCount + '✕' }) : h('span'),
        h('span', { class: 'meta', text: s.id + (s.size ? ' · ' + s.size.width + '×' + s.size.depth : '') + (s.biomeId ? ' · ' + s.biomeId : '') + (s.monumentSync ? SYNC[s.monumentSync] || '' : '') }),
      ]));
    });
    if (A.filter === 'monument') {
      var missing = (A.monuments || []).filter(function (m) { return m.sync === 'no_stage'; });
      if (missing.length) {
        ul.appendChild(h('li', { class: 'lib-section' }, [
          h('span', { text: 'In monuments.json, no stage yet (' + missing.length + ')' }),
          h('button', { type: 'button', class: 'ghost small', onclick: function (ev) { ev.stopPropagation(); importMonuments(null); } }, ['Import all']),
        ]));
        missing.forEach(function (m) {
          ul.appendChild(h('li', { class: 'lib-missing', title: 'Create a draft stage from this monuments.json record' }, [
            h('span', { class: 'st' }),
            h('span', { class: 'nm' }, [h('span', { class: 'star', text: '☆ ' }), m.name]),
            h('button', { type: 'button', class: 'ghost small', onclick: function (ev) { ev.stopPropagation(); importMonuments([m.id]); } }, ['Import']),
            h('span', { class: 'meta', text: m.id + ' · record only' }),
          ]));
        });
      } else if (!items.length) {
        ul.appendChild(h('li', { class: 'lib-empty', text: 'No monuments yet' }));
      }
    }
  }

  async function loadMonuments() {
    var r = await api('GET', '/api/monuments');
    A.monuments = r.ok ? r.json.monuments : [];
  }
  async function importMonuments(ids) {
    if (!(await confirmDiscard())) return;
    var r = await api('POST', '/api/monuments/import', ids ? { ids: ids } : {});
    if (!r.ok) return status('Import failed: ' + (r.json.error || r.status), 'err');
    await refreshRefs();
    await refreshList();
    if (r.json.created.length) await openStage(r.json.created[0], true);
    status('Imported ' + r.json.created.length + ' monument(s) as draft stages: ' + r.json.created.join(', ') + ' — build their layouts, then save as Production ready to publish', 'ok');
  }

  async function confirmDiscard() {
    if (!isDirty()) return true;
    return window.confirm('Discard unsaved changes to "' + (A.stage.name || A.stage.id) + '"?');
  }

  async function openStage(id, skipConfirm) {
    if (!skipConfirm && A.stage && A.stage.id === id) return;
    if (!skipConfirm && !(await confirmDiscard())) return;
    var r = await api('GET', '/api/stages/' + encodeURIComponent(id));
    if (!r.ok) {
      status('Could not open ' + id + ': ' + (r.json.error || r.status), 'err');
      return;
    }
    A.variant = null;
    updateVariantBanner();
    A.region = null;
    hideStack();
    A.stage = r.json.stage;
    A.activeSubStageId = Array.isArray(A.stage.subStages) && A.stage.subStages.length ? A.stage.subStages[0].subStageId : null;
    if (A.activeSubStageId && SM.loadSubStageIntoRoot) SM.loadSubStageIntoRoot(A.stage, A.activeSubStageId);
    renderToolbar();
    A.savedJson = JSON.stringify(A.stage);
    A.undo = [];
    A.redo = [];
    A.pending = null;
    A.sel = null;
    A.flash = null;
    A.preview = null;
    try {
      var bk = JSON.parse(localStorage.getItem(BACKUP_PREFIX + id) || 'null');
      if (bk && bk.json && bk.json !== A.savedJson) {
        var when = new Date(bk.at).toLocaleString();
        var stale = bk.base !== A.savedJson ? '\n(The file has changed on disk since then.)' : '';
        if (window.confirm('Restore unsaved edits to "' + id + '" from ' + when + '?' + stale)) {
          A.undo.push(A.savedJson);
          A.stage = JSON.parse(bk.json);
        } else {
          localStorage.removeItem(BACKUP_PREFIX + id);
        }
      }
    } catch (e) { /* ignore */ }
    $('emptyState').hidden = true;
    history.replaceState(null, '', '#' + id);
    mapView.fit();
    brickView.fit();
    recompute();
    renderPanels();
    renderLibrary();
    requestRender(true);
    savePrefs();
    var v = A.validation;
    status('Opened ' + id + ' — ' + (v.valid ? 'valid' : v.errors.length + ' error(s)') + (v.warnings.length ? ', ' + v.warnings.length + ' warning(s)' : ''), v.valid ? 'ok' : 'warn');
  }

  function showEmpty() {
    A.stage = null;
    $('emptyState').hidden = false;
    $('nameInput').value = '';
    $('idChip').textContent = '—';
    $('sizeChip').textContent = '—';
    ['selBody', 'stageBody', 'loreBody', 'elementsBody', 'variationBody', 'valList'].forEach(function (id) { $(id).innerHTML = ''; });
    $('selPanel').hidden = true;
  }

  async function save() {
    if (!A.stage || A.saving) return;
    if (!isDirty()) return status('Nothing to save');
    if (A.stage.status === 'production' && A.validation && !A.validation.valid) {
      status('Production stages must be valid — fix ' + A.validation.errors.length + ' error(s) or switch back to Draft', 'err');
      $('validationPanel').open = true;
      return;
    }
    A.saving = true;
    $('saveBtn').disabled = true;
    SM.tidyStage(A.stage);
    var r = await api('PUT', '/api/stages/' + encodeURIComponent(A.stage.id), A.stage);
    A.saving = false;
    if (r.ok) {
      A.savedJson = JSON.stringify(A.stage);
      try { localStorage.removeItem(BACKUP_PREFIX + A.stage.id); } catch (e) { /* ignore */ }
      var v = r.json.validation;
      var mon = r.json.monument;
      await refreshRefs();
      if (mon && mon.action !== 'unchanged') {
        if (A.stage.publishedMonumentId !== A.stage.monumentId) {
          A.stage.publishedMonumentId = A.stage.monumentId;
          A.savedJson = JSON.stringify(A.stage);
        }
        await refreshList();
        recompute();
        renderPanels();
        status('Saved ' + A.stage.id + ' and published monument "' + A.stage.monumentId + '" to monuments.json (' + mon.action +
          (mon.action === 'renamed' ? ' from "' + mon.renamedFrom + '"' + (mon.references && mon.references.length ? ', updated references in ' + mon.references.map(function (x) { return x.file; }).join(', ') : '') : '') +
          (mon.action === 'updated' ? ': ' + mon.changed.join(', ') : '') + ')', 'ok');
        return;
      }
      status('Saved ' + A.stage.id + (A.stage.status === 'production' ? ' (production ready)' : ' (draft)') + (v && v.errors.length ? ' — ' + v.errors.length + ' error(s) to fix before production' : ''), 'ok');
      await refreshList();
      recompute();
      renderPanels();
    } else {
      status('Save failed: ' + (r.json.error || r.status) + (r.json.issues && r.json.issues.length ? ' — ' + r.json.issues[0].message : ''), 'err');
    }
    recompute();
    renderTopbar();
  }

  async function revert() {
    if (!A.stage || !isDirty()) return;
    if (!window.confirm('Discard all unsaved changes?')) return;
    try { localStorage.removeItem(BACKUP_PREFIX + A.stage.id); } catch (e) { /* ignore */ }
    A.savedJson = JSON.stringify(A.stage); // suppress the second confirm
    await openStage(A.stage.id, true);
    status('Reverted to the saved version');
  }

  async function renameStage() {
    if (isDirty()) return status('Save your changes before renaming', 'warn');
    var newId = window.prompt('New id (file name) for "' + A.stage.name + '":', A.stage.id);
    if (!newId || newId === A.stage.id) return;
    if (!SM.isSlug(newId)) return status('Ids are lowercase letters, digits and _', 'err');
    var r = await api('POST', '/api/stages/' + encodeURIComponent(A.stage.id) + '/rename', { newId: newId });
    if (!r.ok) return status('Rename failed: ' + r.json.error, 'err');
    await refreshRefs();
    await refreshList();
    await openStage(newId, true);
    status('Renamed to ' + newId, 'ok');
  }

  async function duplicateStage() {
    if (!A.stage) return;
    if (isDirty()) return status('Save your changes before duplicating', 'warn');
    var newId = window.prompt('Id for the copy:', A.stage.id + '_copy');
    if (!newId) return;
    if (!SM.isSlug(newId)) return status('Ids are lowercase letters, digits and _', 'err');
    var r = await api('POST', '/api/stages/' + encodeURIComponent(A.stage.id) + '/duplicate', { newId: newId });
    if (!r.ok) return status('Duplicate failed: ' + r.json.error, 'err');
    await refreshList();
    await openStage(newId, true);
    status('Duplicated as ' + newId + ' (draft)', 'ok');
  }

  async function deleteStage() {
    if (!A.stage) return;
    if (!window.confirm('Delete stage "' + (A.stage.name || A.stage.id) + '" (' + A.stage.id + '.json)? This cannot be undone.')) return;
    var id = A.stage.id;
    var r = await api('DELETE', '/api/stages/' + encodeURIComponent(id));
    if (!r.ok) return status('Delete failed: ' + r.json.error, 'err');
    try { localStorage.removeItem(BACKUP_PREFIX + id); } catch (e) { /* ignore */ }
    A.savedJson = JSON.stringify(A.stage);
    await refreshRefs();
    await refreshList();
    if (A.list.length) await openStage(A.list[0].id, true);
    else showEmpty();
    status('Deleted ' + id);
  }

  async function exportStages() {
    if (isDirty()) status('Note: export uses the saved files — unsaved changes are not included', 'warn');
    var r = await api('GET', '/api/export');
    if (!r.ok) {
      openDialog({
        title: 'Export blocked',
        noOk: true,
        build: function (body) {
          body.appendChild(h('div', { class: 'note warn', text: r.json.error || 'Export failed' }));
          body.appendChild(h('ul', { class: 'problems' }, (r.json.issues || []).slice(0, 30).map(function (i) { return h('li', { text: i.path + ' — ' + i.message }); })));
        },
        onOk: function () {},
      });
      return;
    }
    var n = r.json.stages.length;
    if (!n) return status('No production-ready stages to export yet — mark a valid stage as Production ready and save it', 'warn');
    var blob = new Blob([SM.formatStageJson(r.json)], { type: 'application/json' });
    var a = h('a', { href: URL.createObjectURL(blob), download: 'stages.json' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    status('Exported ' + n + ' production stage(s)' + (r.json.specialObjects.length ? ' · special keys for the game: ' + r.json.specialObjects.map(function (s) { return s.key; }).join(', ') : ''), 'ok');
  }

  function setStatus(st) {
    if (!A.stage || A.stage.status === st) return;
    if (st === 'production' && A.validation && !A.validation.valid) {
      $('validationPanel').open = true;
      var first = A.validation.errors[0];
      if (first) navigate(first);
      status('Fix ' + A.validation.errors.length + ' error(s) before marking production ready', 'err');
      return;
    }
    edit(function () { A.stage.status = st; });
    status(st === 'production' ? 'Marked production ready — Save to publish it to the world builder' : 'Marked draft — Save to apply', 'ok');
  }

  // ------------------------------------------------------------------------------------------ wiring

  function wire() {
    $('nameInput').addEventListener('change', function () { if (A.stage) edit(function () { A.stage.name = $('nameInput').value; }); });
    $('nameInput').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') ev.target.blur(); ev.stopPropagation(); });
    $('idChip').addEventListener('click', function () { if (A.stage) renameStage(); });
    Array.prototype.forEach.call($('statusSeg').children, function (b) { b.addEventListener('click', function () { setStatus(b.dataset.status); }); });
    $('saveBtn').addEventListener('click', save);
    $('revertBtn').addEventListener('click', revert);
    $('exportBtn').addEventListener('click', exportStages);
    $('catalogueBtn').addEventListener('click', function () { openCatalogue(CATALOGUE_TAB[A.mode]); });
    $('helpBtn').addEventListener('click', openHelp);
    $('undoBtn').addEventListener('click', undo);
    $('redoBtn').addEventListener('click', redo);
    $('newBtn').addEventListener('click', openNewDialog);
    $('emptyNewBtn').addEventListener('click', openNewDialog);
    $('dupBtn').addEventListener('click', duplicateStage);
    $('delBtn').addEventListener('click', deleteStage);
    $('libSearch').addEventListener('input', function () { A.search = $('libSearch').value; renderLibrary(); });
    $('libSearch').addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    Array.prototype.forEach.call($('libFilter').children, function (b) {
      b.addEventListener('click', function () {
        A.filter = b.dataset.filter;
        Array.prototype.forEach.call($('libFilter').children, function (x) { x.classList.toggle('on', x === b); });
        renderLibrary();
      });
    });
    $('brushSize').addEventListener('input', function () { A.brush = Number($('brushSize').value); $('brushVal').textContent = String(A.brush); savePrefs(); });
    $('mapFit').addEventListener('click', function () { mapView.fit(); requestRender(true); });
    $('brickFit').addEventListener('click', function () { brickView.fit(); requestRender(true); });
    $('variantExit').addEventListener('click', function () { exitVariant(); });
    $('pasteRotate').addEventListener('click', rotatePaste);
    $('pasteCancel').addEventListener('click', function () { stopPaste(); status('Paste cancelled'); });
    document.addEventListener('pointerdown', function (ev) {
      if (A.stackPop && !$('stackPop').contains(ev.target) && ev.target.tagName !== 'CANVAS') hideStack();
    });
    $('variantReroll').addEventListener('click', function () { rollVariant(randomSeed()); });
    $('rotL').addEventListener('click', function () { brickView.rotate(-1); requestRender(true); });
    $('rotR').addEventListener('click', function () { brickView.rotate(1); requestRender(true); });

    // splitter
    var views = $('views');
    var applySplit = function () {
      $('mapPane').style.flex = '0 0 calc(' + (A.split * 100).toFixed(2) + '% - 4px)';
      $('brickPane').style.flex = '1 1 0';
    };
    applySplit();
    $('splitter').addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      var rect = views.getBoundingClientRect();
      var move = function (e) {
        A.split = clamp((e.clientX - rect.left) / rect.width, 0.15, 0.85);
        applySplit();
        requestRender(false);
      };
      var up = function () {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        savePrefs();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(function () { requestRender(false); });
      ro.observe($('mapCanvas'));
      ro.observe($('brickCanvas'));
    }
    window.addEventListener('resize', function () { requestRender(false); });
    // #<stageId> links open that stage
    window.addEventListener('hashchange', function () {
      var id = decodeURIComponent((location.hash || '').slice(1));
      if (id && A.stage && id !== A.stage.id && A.list.some(function (s) { return s.id === id; })) openStage(id);
    });
    window.addEventListener('beforeunload', function (ev) {
      if (isDirty()) {
        ev.preventDefault();
        ev.returnValue = '';
      }
    });

    var trackShift = function (ev) {
      if (cursorState.shift !== ev.shiftKey) {
        cursorState.shift = ev.shiftKey;
        updateCursorBadge();
      }
    };
    document.addEventListener('keyup', trackShift);
    document.addEventListener('keydown', trackShift);
    document.addEventListener('keydown', function (ev) {
      var tag = ev.target && ev.target.tagName;
      var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      var k = ev.key;
      var mod = ev.ctrlKey || ev.metaKey;
      if (mod && k.toLowerCase() === 's') {
        ev.preventDefault();
        save();
        return;
      }
      if (typing || !A.stage) return;
      if (mod && k.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) redo(); else undo();
        return;
      }
      if (mod && k.toLowerCase() === 'y') {
        ev.preventDefault();
        redo();
        return;
      }
      if (mod && k.toLowerCase() === 'c') {
        if (A.region) { ev.preventDefault(); copyRegion(); }
        return;
      }
      if (mod && k.toLowerCase() === 'x') {
        if (A.region) { ev.preventDefault(); cutRegion(); }
        return;
      }
      if (mod && k.toLowerCase() === 'v') {
        ev.preventDefault();
        startPasteFromClipboard();
        return;
      }
      if (mod || ev.altKey) return;
      if (A.paste) {
        if (k === 'Escape') { stopPaste(); status('Paste cancelled'); return; }
        if (k === 'r' || k === 'R') return rotatePaste();
      }
      if (k === 'Escape' && A.stackPop) return hideStack();
      if (/^[1-8]$/.test(k)) return setMode(MODES[Number(k)].id);
      if (A.mode === 'height' && (k === '+' || k === '=')) return setHeightOp('raise');
      if (A.mode === 'height' && (k === '-' || k === '_')) return setHeightOp('lower');
      if (k === 'v' || k === 'V') { setMode('select'); return setTool('arrow'); }
      if (k === 'm' || k === 'M') { setMode('select'); return setTool('region'); }
      if (k === 'Escape' && A.variant) return exitVariant();
      if (k === 'Escape') {
        A.drag = null;
        A.preview = null;
        A.flash = null;
        if (A.region && !getSel()) { A.region = null; renderPalette(); renderPrefabs(); }
        if (A.stroke) { A.stroke = null; commit(); }
        select(null);
        return;
      }
      if (k === 'Delete' || k === 'Backspace') {
        ev.preventDefault();
        if (!getSel() && A.region) return clearRegionNow();
        return deleteSelection();
      }
      if (k === '[' || k === ']') {
        A.brush = clamp(A.brush + (k === ']' ? 1 : -1), 1, 9);
        renderToolbar();
        requestRender(false);
        return savePrefs();
      }
      if (k === 'q' || k === 'Q') {
        brickView.rotate(ev.shiftKey ? 1 : -1);
        return requestRender(true);
      }
      var sel = getSel();
      if (sel) {
        if (A.sel.kind === 'object' && (k === 'r' || k === 'R')) return rotateObject(sel);
        var mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
        if (mv) {
          ev.preventDefault();
          hideStack();
          if (ev.shiftKey && growSelection(mv[0], mv[1])) return;
          return nudgeSelection(mv[0], mv[1]);
        }
      }
      var upper = k.toUpperCase();
      var tools = modeDef(A.mode).tools;
      for (var i = 0; i < tools.length; i++) {
        if (TOOLS[tools[i]].key === upper) return setTool(tools[i]);
      }
    });
  }

  // ------------------------------------------------------------------------------------------ boot

  async function boot() {
    loadPrefs();
    wire();
    var r = await api('GET', '/api/stage-definitions');
    if (!r.ok) {
      status('Could not load stage-definitions.json: ' + (r.json.error || r.status), 'err');
      return;
    }
    A.defs = r.json.definitions;
    A.grid = r.json.grid;
    A.refs = r.json.refs;
    if (A.pal.base !== null && !SM.defById(A.defs.terrain, A.pal.base)) A.pal.base = A.defs.terrain[0].id;
    renderToolbar();
    var cs = await api('GET', '/api/cave-scenarios');
    A.caveScenarios = cs.ok ? cs.json.scenarios : [];
    await loadPrefabs();
    await refreshList();
    var want = decodeURIComponent((location.hash || '').slice(1)) || A.lastStage;
    var ids = A.list.map(function (s) { return s.id; });
    if (want && ids.indexOf(want) >= 0) await openStage(want, true);
    else if (ids.length) await openStage(ids[0], true);
    else {
      showEmpty();
      status('No stages yet — click “+ New” to create one');
    }
  }

  window.StageCreatorApp = { state: A, openCatalogue: openCatalogue, views: { map: mapView, brick: brickView }, isDirty: isDirty, rollVariant: rollVariant, exitVariant: exitVariant, openStage: openStage, save: save, setMode: setMode, setTool: setTool, select: select, undo: undo, redo: redo, refreshList: refreshList };
  boot();
})();
