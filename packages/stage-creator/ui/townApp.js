/*
 * Stage Creator — town layout editor (2D side view). Same patterns as the stage editor: the layout JSON is the
 * single source of truth; edits go through begin()/commit() for undo and live validation (window.TownModel).
 */
(function () {
  'use strict';
  var TM = window.TownModel;
  var SM = window.StageModel;
  var $ = function (id) { return document.getElementById(id); };

  var TOOLS = [
    { id: 'select', label: '↖ Select', key: 'V', tip: 'Click to select, drag to move' },
    { id: 'ground', label: 'Ground', key: 'G', tip: 'Drag across columns to set the ground height' },
    { id: 'platform', label: 'Platform', key: 'P', tip: 'Drag sideways to lay a platform at that height' },
    { id: 'stairs', label: 'Stairs', key: 'S', tip: 'Drag from the foot sideways: one step up per column' },
    { id: 'ladder', label: 'Ladder', key: 'L', tip: 'Drag up or down a column between two surfaces' },
    { id: 'building', label: 'Building', key: 'B', tip: 'Click to place the chosen building on the surface' },
    { id: 'landmark', label: '★ Monument', key: 'M', tip: 'Click to place an in-town monument' },
    { id: 'spot', label: 'NPC / perch', key: 'N', tip: 'Click to place an NPC place or an eavesdrop perch' },
    { id: 'exit', label: 'Exit', key: 'X', tip: 'Click near the left or right edge to add a way out' },
    { id: 'erase', label: 'Erase', key: 'E', tip: 'Click something to delete it' },
  ];
  var LISTS = { platform: 'platforms', stairs: 'stairs', ladder: 'ladders', building: 'buildings', landmark: 'landmarks', spot: 'spots', exit: 'exits' };

  var A = {
    defs: null, refs: null, list: [], town: null, savedJson: null, undo: [], redo: [], pending: null,
    tool: 'select', pal: { building: 'house', required: false, landmark: 'statue_of_val', material: 'wood', spotKind: 'npc' },
    sel: null, drag: null, hover: null, overlay: {}, validation: null, reach: null, show: { grid: true, reach: true, labels: true },
  };

  // ------------------------------------------------------------------ helpers (same as the stage editor)
  function h(tag, props, children) {
    var e = document.createElement(tag);
    var p = props || {};
    Object.keys(p).forEach(function (k) {
      var v = p[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (k in e && typeof v !== 'string') e[k] = v;
      else e.setAttribute(k, v);
    });
    (children || []).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return e;
  }
  function row(label, control, extra) { return h('div', { class: 'row' }, [h('label', { text: label }), control].concat(extra || [])); }
  function textInput(value, onChange, o) {
    o = o || {};
    var i = h('input', { class: 'text' + (o.mono ? ' mono' : ''), value: value == null ? '' : String(value), placeholder: o.placeholder || '', spellcheck: false });
    i.addEventListener('change', function () { onChange(i.value, i); });
    i.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') i.blur(); ev.stopPropagation(); });
    return i;
  }
  function numInput(value, onChange, o) {
    o = o || {};
    var i = h('input', { class: 'num', type: 'number', value: value == null ? '' : String(value) });
    if (o.min !== undefined) i.min = o.min;
    if (o.max !== undefined) i.max = o.max;
    i.addEventListener('change', function () {
      var v = Math.round(Number(i.value));
      if (!isFinite(v)) return;
      if (o.min !== undefined) v = Math.max(o.min, v);
      if (o.max !== undefined) v = Math.min(o.max, v);
      onChange(v);
    });
    i.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    return i;
  }
  function selectEl(options, value, onChange) {
    var s = h('select', {}, options.map(function (o) { return h('option', { value: o.value, text: o.label }); }));
    s.value = value == null ? '' : String(value);
    s.addEventListener('change', function () { onChange(s.value); });
    s.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    return s;
  }
  function seg(options, value, onPick) {
    var s = h('div', { class: 'seg' });
    options.forEach(function (o) {
      s.appendChild(h('button', { type: 'button', class: 'seg-btn' + (value === o[0] ? ' on' : ''), onclick: function () { onPick(o[0]); } }, [o[1]]));
    });
    return s;
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function slugify(s) { return (String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64)) || 'town'; }
  function status(msg, kind) { var e = $('statusLine'); e.className = kind || ''; e.textContent = msg; }
  async function api(method, url, body) {
    var res = await fetch(url, { method: method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    var json = {};
    try { json = await res.json(); } catch (e) { /* empty */ }
    return { ok: res.ok, status: res.status, json: json };
  }

  // ------------------------------------------------------------------ view
  var view = window.TownView.create($('townCanvas'), { down: onDown, move: onMove, up: onUp, leave: function () { A.hover = null; $('hoverInfo').textContent = ''; render(); }, redraw: render });
  var queued = false;
  function render() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () {
      queued = false;
      if (!A.town) return;
      A.overlay = { selection: selectionBox(), preview: A.preview || null, hover: A.drag ? null : hoverBox() };
      view.render(A);
    });
  }

  // ------------------------------------------------------------------ edits
  function begin() { if (!A.pending) A.pending = JSON.stringify(A.town); }
  function commit() {
    if (!A.pending) return;
    var now = JSON.stringify(A.town);
    if (now !== A.pending) {
      A.undo.push(A.pending);
      if (A.undo.length > 100) A.undo.shift();
      A.redo = [];
    }
    A.pending = null;
    changed();
  }
  function edit(fn) { begin(); fn(); commit(); }
  function changed() { recompute(); render(); renderPanels(); }
  function isDirty() { return !!A.town && JSON.stringify(A.town) !== A.savedJson; }
  function recompute() {
    if (!A.town) return;
    A.validation = TM.validateTown(A.town, A.defs, A.refs);
    A.reach = TM.townReachability(A.town, A.defs);
    $('dirtyChip').hidden = !isDirty();
    $('saveBtn').disabled = !isDirty();
    $('revertBtn').disabled = !isDirty();
    $('undoBtn').disabled = !A.undo.length;
    $('redoBtn').disabled = !A.redo.length;
  }
  function undo() {
    if (!A.undo.length) return;
    A.redo.push(JSON.stringify(A.town));
    A.town = JSON.parse(A.undo.pop());
    fixSel();
    changed();
  }
  function redo() {
    if (!A.redo.length) return;
    A.undo.push(JSON.stringify(A.town));
    A.town = JSON.parse(A.redo.pop());
    fixSel();
    changed();
  }

  // ------------------------------------------------------------------ elements
  function getSel() {
    if (!A.sel || !A.town) return null;
    var list = A.town[LISTS[A.sel.kind]] || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === A.sel.id) return list[i];
    return null;
  }
  function fixSel() { if (A.sel && !getSel()) A.sel = null; }
  function select(kind, id) { A.sel = kind ? { kind: kind, id: id } : null; renderSelection(); renderElements(); render(); }
  /** Box { x, y, w, h } (bricks, y up) of an element. */
  function elementBox(kind, e) {
    var t = A.town;
    if (kind === 'building') { var b = TM.buildingBox(A.defs, e); return { x: e.x, y: e.y, w: b.w, h: b.h }; }
    if (kind === 'landmark') { var l = TM.landmarkBox(A.defs, e); return { x: e.x, y: e.y, w: l.w, h: l.h }; }
    if (kind === 'platform') return { x: e.x, y: e.y - 1, w: e.w, h: 1 };
    if (kind === 'stairs') { var x0 = e.dir === 'left' ? e.x - e.run + 1 : e.x; return { x: x0, y: e.y, w: e.run, h: e.run }; }
    if (kind === 'ladder') return { x: e.x, y: Math.min(e.y0, e.y1), w: 1, h: Math.abs(e.y1 - e.y0) + 1 };
    if (kind === 'spot') return { x: e.x, y: e.y, w: 1, h: 2 };
    if (kind === 'exit') return { x: e.side === 'right' ? t.size.width - 1 : 0, y: e.y, w: 1, h: 2 };
    return null;
  }
  function selectionBox() { var e = getSel(); return e ? elementBox(A.sel.kind, e) : null; }
  function hoverBox() {
    var c = A.hover;
    if (!c || !c.inside) return null;
    if (A.tool === 'building') {
      var bd = TM.townDefById(A.defs.townBuildings, A.pal.building);
      if (bd) return { x: c.x - Math.floor(bd.w / 2), y: TM.snapToSurface(A.town, c.x, c.y), w: bd.w, h: bd.h };
    }
    if (A.tool === 'landmark') {
      var lb = TM.landmarkBox(A.defs, { key: A.pal.landmark });
      return { x: c.x - Math.floor(lb.w / 2), y: TM.snapToSurface(A.town, c.x, c.y), w: lb.w, h: lb.h };
    }
    if (A.tool === 'spot') return { x: c.x, y: TM.snapToSurface(A.town, c.x, c.y), w: 1, h: 2 };
    return { x: c.x, y: c.y, w: 1, h: 1 };
  }
  /** The topmost element at a cell (spots, monuments, buildings, ladders, stairs, platforms, exits). */
  function hitTest(c) {
    var order = ['spot', 'exit', 'landmark', 'ladder', 'stairs', 'platform', 'building'];
    for (var k = 0; k < order.length; k++) {
      var kind = order[k];
      var list = A.town[LISTS[kind]];
      for (var i = list.length - 1; i >= 0; i--) {
        var b = elementBox(kind, list[i]);
        if (b && c.x >= b.x && c.x < b.x + b.w && c.y >= b.y && c.y < b.y + b.h) return { kind: kind, el: list[i] };
      }
    }
    return null;
  }
  function nextId(kind, prefix) { return TM.townNextId(A.town[LISTS[kind]], prefix); }

  // ------------------------------------------------------------------ pointer
  function onDown(c, ev) {
    if (!A.town || !c) return;
    var t = A.town;
    A.hover = c;
    if (A.tool === 'select' || A.tool === 'erase') {
      var hit = hitTest(c);
      if (!hit) return select(null);
      if (A.tool === 'erase') {
        edit(function () { t[LISTS[hit.kind]] = t[LISTS[hit.kind]].filter(function (x) { return x !== hit.el; }); });
        A.sel = null;
        return status('Deleted ' + hit.kind + ' ' + hit.el.id);
      }
      select(hit.kind, hit.el.id);
      A.drag = { kind: 'move', target: hit, start: c, orig: JSON.parse(JSON.stringify(hit.el)), moved: false };
      return;
    }
    if (!c.inside) return;
    if (A.tool === 'ground') {
      begin();
      A.drag = { kind: 'ground', last: c };
      groundAt(c);
      return render();
    }
    if (A.tool === 'platform' || A.tool === 'stairs' || A.tool === 'ladder') {
      A.drag = { kind: A.tool, start: c, end: c };
      return dragPreview();
    }
    if (A.tool === 'building') {
      var bd = TM.townDefById(A.defs.townBuildings, A.pal.building);
      if (!bd) return;
      var b = { id: nextId('building', bd.id), type: bd.id, x: clamp(c.x - Math.floor(bd.w / 2), 0, t.size.width - bd.w), y: TM.snapToSurface(t, c.x, c.y), required: A.pal.required };
      if (!b.required) b.chance = 50;
      edit(function () { t.buildings.push(b); });
      select('building', b.id);
      return status('Placed ' + bd.label + (b.required ? ' (required)' : ' (optional, 50%)'), 'ok');
    }
    if (A.tool === 'landmark') {
      var lb = TM.landmarkBox(A.defs, { key: A.pal.landmark });
      var l = { id: nextId('landmark', A.pal.landmark), key: A.pal.landmark, x: clamp(c.x - Math.floor(lb.w / 2), 0, t.size.width - lb.w), y: TM.snapToSurface(t, c.x, c.y), required: true };
      edit(function () { t.landmarks.push(l); });
      select('landmark', l.id);
      return status('Placed ' + (lb.def ? lb.def.label : l.key), 'ok');
    }
    if (A.tool === 'spot') {
      var s = { id: nextId('spot', A.pal.spotKind === 'perch' ? 'perch' : 'npc'), kind: A.pal.spotKind, x: c.x, y: TM.snapToSurface(t, c.x, c.y), label: A.pal.spotKind === 'perch' ? 'Eavesdrop perch' : 'NPC place', params: A.pal.spotKind === 'perch' ? {} : { required: false, chance: 100, weight: 1 } };
      edit(function () { t.spots.push(s); });
      return select('spot', s.id);
    }
    if (A.tool === 'exit') {
      var side = c.x < t.size.width / 2 ? 'left' : 'right';
      var col = side === 'right' ? t.size.width - 1 : 0;
      var e = { id: nextId('exit', side + '_exit'), side: side, y: TM.snapToSurface(t, col, c.y), required: false };
      edit(function () { t.exits.push(e); });
      select('exit', e.id);
      return status('Added an exit on the ' + side + ' at height ' + e.y, 'ok');
    }
  }
  function groundAt(c) {
    var t = A.town;
    if (c.x < 0 || c.x >= t.size.width) return;
    var old = t.ground[c.x];
    var v = clamp(c.y, 0, t.size.height - 2);
    if (old === v) return;
    t.ground[c.x] = v;
    // exits standing on the old ground at an edge follow it
    t.exits.forEach(function (e) {
      var col = e.side === 'right' ? t.size.width - 1 : 0;
      if (col === c.x && e.y === old) e.y = v;
    });
  }
  function onMove(c, ev) {
    if (!A.town) return;
    A.hover = c;
    if (c) $('hoverInfo').textContent = describe(c);
    var d = A.drag;
    if (!d || !c) return render();
    if (d.kind === 'ground') {
      // fill every column between the last pointer sample and this one (fast drags skip columns)
      var last = d.last || c;
      var n = Math.abs(c.x - last.x);
      for (var i = 1; i <= n; i++) {
        var f = i / n;
        groundAt({ x: Math.round(last.x + (c.x - last.x) * f), y: Math.round(last.y + (c.y - last.y) * f) });
      }
      if (!n) groundAt(c);
      d.last = c;
      recompute();
      return render();
    }
    if (d.kind === 'move') return moveDrag(d, c);
    d.end = c;
    dragPreview();
  }
  function onUp(c) {
    var d = A.drag;
    A.drag = null;
    A.preview = null;
    if (!d) return;
    var t = A.town;
    if (d.kind === 'ground') return commit();
    if (d.kind === 'move') {
      if (d.moved) commit();
      return render();
    }
    var p = dragShape(d);
    if (!p) return render();
    if (d.kind === 'platform') {
      var pl = { id: nextId('platform', 'platform'), x: p.x, y: p.y, w: p.w, material: A.pal.material };
      edit(function () { t.platforms.push(pl); });
      return select('platform', pl.id);
    }
    if (d.kind === 'stairs') {
      var st = { id: nextId('stairs', 'stairs'), x: p.sx, y: p.sy, run: p.run, dir: p.dir };
      edit(function () { t.stairs.push(st); });
      return select('stairs', st.id);
    }
    if (d.kind === 'ladder') {
      var ld = { id: nextId('ladder', 'ladder'), x: p.x, y0: p.y0, y1: p.y1 };
      edit(function () { t.ladders.push(ld); });
      return select('ladder', ld.id);
    }
  }
  function dragShape(d) {
    var t = A.town;
    var a = d.start;
    var b = d.end;
    if (d.kind === 'platform') {
      var y = clamp(a.y, 1, t.size.height - 2);
      var x0 = clamp(Math.min(a.x, b.x), 0, t.size.width - 1);
      var x1 = clamp(Math.max(a.x, b.x), 0, t.size.width - 1);
      return { x: x0, y: y, w: x1 - x0 + 1, box: { x: x0, y: y - 1, w: x1 - x0 + 1, h: 1 } };
    }
    if (d.kind === 'stairs') {
      var dir = b.x >= a.x ? 1 : -1;
      var run = Math.abs(b.x - a.x);
      if (run < 1) return null;
      var footY = TM.snapToSurface(t, a.x, a.y);
      var sx = a.x + dir;
      return { sx: sx, sy: footY, run: run, dir: dir > 0 ? 'right' : 'left', box: { x: dir > 0 ? sx : sx - run + 1, y: footY, w: run, h: run } };
    }
    if (d.kind === 'ladder') {
      var surf = TM.townSurfaces(t)[a.x] || [0];
      var snap = function (v) { var best = surf[0]; surf.forEach(function (s) { if (Math.abs(s - v) < Math.abs(best - v)) best = s; }); return best; };
      var y0 = snap(a.y);
      var y1 = snap(b.y);
      if (y0 === y1) return null;
      return { x: a.x, y0: Math.min(y0, y1), y1: Math.max(y0, y1), box: { x: a.x, y: Math.min(y0, y1), w: 1, h: Math.abs(y1 - y0) + 1 } };
    }
    return null;
  }
  function dragPreview() {
    var p = dragShape(A.drag);
    A.preview = p ? p.box : null;
    render();
  }
  function moveDrag(d, c) {
    var t = A.town;
    var dx = c.x - d.start.x;
    var dy = c.y - d.start.y;
    if (!dx && !dy && !d.moved) return;
    if (!d.moved) { begin(); d.moved = true; }
    var e = d.target.el;
    var o = d.orig;
    var k = d.target.kind;
    if (k === 'building' || k === 'landmark') {
      var w = elementBox(k, o).w;
      e.x = clamp(o.x + dx, 0, t.size.width - w);
      e.y = TM.snapToSurface(t, e.x + (k === 'building' ? TM.buildingBox(A.defs, e).door : 0), o.y + dy);
    } else if (k === 'spot') {
      e.x = clamp(o.x + dx, 0, t.size.width - 1);
      e.y = TM.snapToSurface(t, e.x, o.y + dy);
    } else if (k === 'platform') {
      e.x = clamp(o.x + dx, 0, t.size.width - o.w);
      e.y = clamp(o.y + dy, 1, t.size.height - 2);
    } else if (k === 'stairs') {
      e.x = clamp(o.x + dx, 0, t.size.width - 1);
      e.y = clamp(o.y + dy, 0, t.size.height - 2);
    } else if (k === 'ladder') {
      e.x = clamp(o.x + dx, 0, t.size.width - 1);
      e.y0 = o.y0 + dy;
      e.y1 = o.y1 + dy;
    } else if (k === 'exit') {
      e.y = TM.snapToSurface(t, e.side === 'right' ? t.size.width - 1 : 0, o.y + dy);
    }
    recompute();
    render();
  }
  function describe(c) {
    var t = A.town;
    if (!c.inside) return '';
    var surf = TM.townSurfaces(t)[c.x] || [];
    var hit = hitTest(c);
    return 'col ' + c.x + ', height ' + c.y + ' · surfaces ' + surf.join('/') + (hit ? ' · ' + hit.kind + ' ' + hit.el.id : '') +
      (A.reach && surf.indexOf(c.y) >= 0 ? (A.reach.reachable[c.x + ',' + c.y] ? ' · reachable' : ' · UNREACHABLE') : '');
  }

  // ------------------------------------------------------------------ panels
  function renderToolbar() {
    var ts = $('toolSeg');
    ts.innerHTML = '';
    TOOLS.forEach(function (tl) {
      ts.appendChild(h('button', { type: 'button', class: 'seg-btn' + (A.tool === tl.id ? ' on' : ''), title: tl.tip + ' (' + tl.key + ')', onclick: function () { setTool(tl.id); } }, [tl.label, h('span', { class: 'k', text: tl.key })]));
    });
    var ss = $('showSeg');
    ss.innerHTML = '';
    [['grid', 'Grid'], ['reach', 'Reach'], ['labels', 'Labels']].forEach(function (s) {
      ss.appendChild(h('button', { type: 'button', class: 'seg-btn' + (A.show[s[0]] ? ' on' : ''), onclick: function () { A.show[s[0]] = !A.show[s[0]]; renderToolbar(); render(); } }, [s[1]]));
    });
    var p = $('palette');
    p.innerHTML = '';
    if (!A.defs) return;
    if (A.tool === 'building') {
      p.appendChild(h('label', { class: 'tb-label' }, ['Building', selectEl((A.defs.townBuildings || []).map(function (b) { return { value: b.id, label: b.label + ' (' + b.w + '×' + b.h + ')' + (b.interiorKind ? ' ⌂' : '') }; }), A.pal.building, function (v) { A.pal.building = v; })]));
      p.appendChild(seg([[true, 'Required'], [false, 'Optional']], A.pal.required, function (v) { A.pal.required = v; renderToolbar(); }));
      p.appendChild(h('span', { class: 'hint', text: 'Optional buildings may be left out by the world builder (chance in the inspector) · ⌂ = has an interior' }));
    } else if (A.tool === 'landmark') {
      var specials = (A.defs.specialObjects || []).filter(function (s) { return s.sideView; });
      p.appendChild(h('label', { class: 'tb-label' }, ['Monument', selectEl(specials.map(function (s) { return { value: s.key, label: '★ ' + s.label }; }), A.pal.landmark, function (v) { A.pal.landmark = v; })]));
      p.appendChild(h('span', { class: 'hint', text: 'In-town monuments are special objects (keyed here, defined in the game)' }));
    } else if (A.tool === 'platform') {
      p.appendChild(h('label', { class: 'tb-label' }, ['Material', selectEl([{ value: 'wood', label: 'Wood' }, { value: 'stone', label: 'Stone' }, { value: 'rope', label: 'Rope bridge' }, { value: 'roof', label: 'Rooftop' }], A.pal.material, function (v) { A.pal.material = v; })]));
      p.appendChild(h('span', { class: 'hint', text: 'Platforms are one-way: jump up through them, drop down through them' }));
    } else if (A.tool === 'spot') {
      p.appendChild(seg([['npc', 'NPC place'], ['perch', 'Eavesdrop perch']], A.pal.spotKind, function (v) { A.pal.spotKind = v; renderToolbar(); }));
    } else {
      var tip = { select: 'Click to select · drag to move (things snap to surfaces) · Del deletes', ground: 'Drag across columns: the ground follows the pointer height', stairs: 'Drag from the foot sideways; steps rise one brick per column', ladder: 'Drag up or down a column between two surfaces', exit: 'Click near an edge at the height of the way out', erase: 'Click something to delete it' }[A.tool];
      p.appendChild(h('span', { class: 'hint', text: tip || '' }));
    }
  }
  function setTool(id) { A.tool = id; A.drag = null; A.preview = null; renderToolbar(); render(); }

  function renderPanels() {
    if (!A.town) return;
    var t = A.town;
    var ni = $('nameInput');
    if (document.activeElement !== ni) ni.value = t.name || '';
    $('idChip').textContent = t.id;
    $('sizeChip').textContent = t.size.width + ' × ' + t.size.height;
    Array.prototype.forEach.call($('statusSeg').children, function (b) { b.classList.toggle('on', b.dataset.status === t.status); });
    renderSelection();
    renderTown();
    renderElements();
    renderNpcs();
    renderLore();
    renderValidation();
    renderLibrary();
  }

  function renderSelection() {
    var panel = $('selPanel');
    var b = $('selBody');
    var e = getSel();
    panel.hidden = !e;
    if (!e) return;
    b.innerHTML = '';
    var t = A.town;
    var k = A.sel.kind;
    var mut = function (fn) { return function (v) { edit(function () { fn(v); }); }; };
    var del = h('button', { type: 'button', class: 'ghost small danger', onclick: function () { edit(function () { t[LISTS[k]] = t[LISTS[k]].filter(function (x) { return x !== e; }); }); select(null); } }, ['Delete']);
    var xy = [h('span', { text: 'x' }), numInput(e.x, mut(function (v) { e.x = v; }), { min: 0, max: t.size.width - 1 }), h('span', { text: 'y' }), numInput(e.y, mut(function (v) { e.y = v; }), { min: 0, max: t.size.height - 1 })];
    if (k === 'building') {
      var bx = TM.buildingBox(A.defs, e);
      $('selTitle').textContent = 'Building · ' + (e.label || (bx.def ? bx.def.label : e.type));
      b.appendChild(row('Id', h('span', { class: 'mono', text: e.id })));
      b.appendChild(row('Type', selectEl((A.defs.townBuildings || []).map(function (d) { return { value: d.id, label: d.label }; }), e.type, mut(function (v) { e.type = v; delete e.w; delete e.h; delete e.door; }))));
      b.appendChild(row('Label', textInput(e.label || '', mut(function (v) { if (v) e.label = v; else delete e.label; }), { placeholder: bx.def ? bx.def.label : '' })));
      b.appendChild(row('Position', h('span', { class: 'row' }, xy)));
      b.appendChild(row('Size', h('span', { class: 'row' }, [numInput(bx.w, mut(function (v) { e.w = v; }), { min: 1, max: 30 }), '×', numInput(bx.h, mut(function (v) { e.h = v; }), { min: 1, max: 30 }), h('span', { class: 'unit', text: 'bricks' })])));
      b.appendChild(row('Door', h('span', { class: 'row' }, [numInput(bx.door, mut(function (v) { e.door = v; }), { min: 0, max: bx.w - 1 }), h('span', { class: 'unit', text: 'bricks from the left edge' })])));
      b.appendChild(row('Keep it', seg([[true, 'Required'], [false, 'Optional']], !!e.required, function (v) { edit(function () { e.required = v; if (v) delete e.chance; else if (e.chance === undefined) e.chance = 50; }); })));
      if (!e.required) b.appendChild(row('Chance', numInput(typeof e.chance === 'number' ? e.chance : 50, mut(function (v) { e.chance = v; }), { min: 0, max: 100 }), [h('span', { class: 'unit', text: '% of towns include it' })]));
      var interiors = (A.refs.stages || []).filter(function (s) { return s.kind === 'interior'; });
      b.appendChild(row('Interior', selectEl([{ value: '', label: '— none (facade only) —' }].concat(interiors.map(function (s) { return { value: s.id, label: '🏠 ' + (s.name || s.id) }; })), e.interiorStageId || '', mut(function (v) { if (v) e.interiorStageId = v; else delete e.interiorStageId; }))));
      if (e.interiorStageId) b.appendChild(h('div', { class: 'btn-row' }, [h('a', { class: 'ghost small', href: '/#' + e.interiorStageId, text: 'Open interior in the stage editor →' })]));
    } else if (k === 'landmark') {
      var lb = TM.landmarkBox(A.defs, e);
      $('selTitle').textContent = '★ Monument · ' + (e.label || (lb.def ? lb.def.label : e.key));
      b.appendChild(row('Id', h('span', { class: 'mono', text: e.id })));
      b.appendChild(row('Monument', selectEl((A.defs.specialObjects || []).filter(function (s) { return s.sideView; }).map(function (s) { return { value: s.key, label: s.label }; }), e.key, mut(function (v) { e.key = v; }))));
      if (lb.def && lb.def.description) b.appendChild(h('div', { class: 'note', text: lb.def.description }));
      b.appendChild(row('Label', textInput(e.label || '', mut(function (v) { if (v) e.label = v; else delete e.label; }))));
      b.appendChild(row('Position', h('span', { class: 'row' }, xy)));
      b.appendChild(row('Keep it', seg([[true, 'Required'], [false, 'Optional']], !!e.required, function (v) { edit(function () { e.required = v; }); })));
    } else if (k === 'platform') {
      $('selTitle').textContent = 'Platform · ' + e.id;
      b.appendChild(row('Position', h('span', { class: 'row' }, xy)));
      b.appendChild(row('Width', numInput(e.w, mut(function (v) { e.w = v; }), { min: 1, max: t.size.width })));
      b.appendChild(row('Material', selectEl([{ value: 'wood', label: 'Wood' }, { value: 'stone', label: 'Stone' }, { value: 'rope', label: 'Rope bridge' }, { value: 'roof', label: 'Rooftop' }], e.material || 'wood', mut(function (v) { e.material = v; }))));
    } else if (k === 'stairs') {
      $('selTitle').textContent = 'Stairs · ' + e.id;
      b.appendChild(row('Foot', h('span', { class: 'row' }, xy)));
      b.appendChild(row('Run', numInput(e.run, mut(function (v) { e.run = v; }), { min: 1, max: t.size.height }), [h('span', { class: 'unit', text: 'steps (1 brick each)' })]));
      b.appendChild(row('Rises to', selectEl([{ value: 'right', label: 'the right' }, { value: 'left', label: 'the left' }], e.dir, mut(function (v) { e.dir = v; }))));
    } else if (k === 'ladder') {
      $('selTitle').textContent = 'Ladder · ' + e.id;
      b.appendChild(row('Column', numInput(e.x, mut(function (v) { e.x = v; }), { min: 0, max: t.size.width - 1 })));
      b.appendChild(row('From / to', h('span', { class: 'row' }, [numInput(e.y0, mut(function (v) { e.y0 = v; }), { min: 0 }), '→', numInput(e.y1, mut(function (v) { e.y1 = v; }), { min: 0 })])));
    } else if (k === 'spot') {
      $('selTitle').textContent = (e.kind === 'perch' ? 'Eavesdrop perch · ' : 'NPC place · ') + (e.label || e.id);
      b.appendChild(row('Label', textInput(e.label || '', mut(function (v) { e.label = v; }))));
      b.appendChild(row('Kind', selectEl([{ value: 'npc', label: 'NPC place' }, { value: 'perch', label: 'Eavesdrop perch' }], e.kind, mut(function (v) { e.kind = v; }))));
      b.appendChild(row('Position', h('span', { class: 'row' }, xy)));
      if (e.kind === 'npc') {
        var p = e.params || (e.params = {});
        var setP = function (key) { return mut(function (v) { if (v === '' || v === null) delete p[key]; else p[key] = v; }); };
        b.appendChild(row('NPC', selectEl([{ value: '', label: '— any NPC —' }].concat((A.refs.npcs || []).map(function (n) { return { value: n.id, label: n.name || n.id }; })), p.npcId || '', setP('npcId'))));
        b.appendChild(row('Keep it', seg([[true, 'Required'], [false, 'Chance']], !!p.required, function (v) { edit(function () { p.required = v; }); })));
        if (!p.required) b.appendChild(row('Chance', numInput(typeof p.chance === 'number' ? p.chance : 100, setP('chance'), { min: 0, max: 100 }), [h('span', { class: 'unit', text: '%' })]));
        b.appendChild(row('Group', textInput(p.group || '', setP('group'), { placeholder: 'same group = alternative places' })));
        b.appendChild(row('Weight', numInput(typeof p.weight === 'number' ? p.weight : 1, setP('weight'), { min: 1, max: 100 })));
      }
    } else if (k === 'exit') {
      $('selTitle').textContent = 'Exit · ' + e.id;
      b.appendChild(row('Side', selectEl([{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }], e.side, mut(function (v) { e.side = v; }))));
      b.appendChild(row('Height', numInput(e.y, mut(function (v) { e.y = v; }), { min: 0, max: t.size.height - 2 })));
      b.appendChild(row('Keep it', seg([[true, 'Required'], [false, 'Optional']], !!e.required, function (v) { edit(function () { e.required = v; }); })));
    }
    var issues = A.validation ? A.validation.issues.filter(function (i) { return i.path.indexOf(LISTS[k] + '[' + t[LISTS[k]].indexOf(e) + ']') === 0; }) : [];
    if (issues.length) b.appendChild(h('ul', { class: 'problems' }, issues.map(function (i) { return h('li', { text: (i.severity === 'warning' ? '⚠ ' : '') + i.message }); })));
    b.appendChild(h('div', { class: 'btn-row' }, [del]));
  }

  function renderTown() {
    var t = A.town;
    var b = $('townBody');
    b.innerHTML = '';
    var mut = function (fn) { return function (v) { edit(function () { fn(v); }); }; };
    b.appendChild(row('Name', textInput(t.name, mut(function (v) { t.name = v; }))));
    b.appendChild(row('Town', selectEl([{ value: '', label: '— not linked —' }].concat((A.refs.towns || []).map(function (x) { return { value: x.id, label: (x.name || x.id) + ' (' + x.id + ')' }; })), t.townId || '', mut(function (v) { t.townId = v || null; }))));
    b.appendChild(row('Biome', selectEl([{ value: '', label: '— none —' }].concat((A.refs.biomes || []).map(function (x) { return { value: x.id, label: x.name || x.id }; })), t.biomeId, mut(function (v) { t.biomeId = v; }))));
    b.appendChild(row('Ground', selectEl((A.defs.terrain || []).filter(function (x) { return x.walkable !== false; }).map(function (x) { return { value: x.id, label: x.label }; }), t.groundTerrain, mut(function (v) { t.groundTerrain = v; }))));
    b.appendChild(row('Size', h('span', { class: 'row' }, [
      numInput(t.size.width, mut(function (v) { resizeTown(v, t.size.height); }), { min: 16, max: 256 }), '×',
      numInput(t.size.height, mut(function (v) { resizeTown(t.size.width, v); }), { min: 6, max: 32 }),
      h('span', { class: 'unit', text: 'bricks (' + t.size.width * A.defs.grid.brickPx + ' px wide)' }),
    ])));
    b.appendChild(row('Tags', textInput((t.tags || []).join(', '), mut(function (v) { t.tags = v.split(',').map(function (x) { return x.trim(); }).filter(Boolean); }))));
    var cb = h('input', { type: 'checkbox' });
    cb.checked = t.canBeMirrored !== false;
    cb.addEventListener('change', function () { edit(function () { t.canBeMirrored = cb.checked; }); });
    b.appendChild(h('label', { class: 'check' }, [cb, '⇋ Can be mirrored (left ↔ right)']));
  }
  function resizeTown(W, H) {
    var t = A.town;
    var g = t.ground;
    var last = g[g.length - 1] || 2;
    while (g.length < W) g.push(last);
    g.length = W;
    t.size = { width: W, height: H };
    for (var x = 0; x < W; x++) g[x] = Math.min(g[x], H - 2);
    t.exits.forEach(function (e) { if (e.side === 'right') e.y = TM.snapToSurface(t, W - 1, e.y); });
  }

  function renderElements() {
    var t = A.town;
    if (!t) return;
    var b = $('elementsBody');
    b.innerHTML = '';
    var ul = h('ul', { class: 'el-list' });
    t.buildings.forEach(function (e) {
      var bx = TM.buildingBox(A.defs, e);
      ul.appendChild(h('li', { class: A.sel && A.sel.id === e.id ? 'on' : '', onclick: function () { select('building', e.id); } }, [
        h('span', { class: 'dot', style: 'background:' + (bx.def ? bx.def.color : '#888') }),
        h('span', { class: 'lbl', text: (e.label || (bx.def ? bx.def.label : e.type)) + (e.interiorStageId ? ' ⌂' : '') }),
        h('span', { class: 'tag', text: e.required ? 'required' : 'optional ' + (typeof e.chance === 'number' ? e.chance : 50) + '%' }),
      ]));
    });
    t.landmarks.forEach(function (e) {
      var lb = TM.landmarkBox(A.defs, e);
      ul.appendChild(h('li', { onclick: function () { select('landmark', e.id); } }, [
        h('span', { class: 'dot', style: 'background:#FACC15' }), h('span', { class: 'lbl', text: '★ ' + (e.label || (lb.def ? lb.def.label : e.key)) }), h('span', { class: 'tag', text: e.required ? 'required' : 'optional' }),
      ]));
    });
    t.exits.forEach(function (e) {
      ul.appendChild(h('li', { onclick: function () { select('exit', e.id); } }, [
        h('span', { class: 'dot', style: 'background:' + (e.required ? '#F59E0B' : '#38BDF8') }), h('span', { class: 'lbl', text: 'Exit ' + e.id }), h('span', { class: 'tag', text: e.side + ' · ' + (e.required ? 'required' : 'optional') }),
      ]));
    });
    b.appendChild(ul);
  }

  function renderNpcs() {
    var t = A.town;
    var b = $('npcBody');
    b.innerHTML = '';
    var plan = TM.townNpcPlan(t);
    var perches = t.spots.filter(function (s) { return s.kind === 'perch'; });
    $('npcCount').textContent = plan.length + (perches.length ? ' · ' + perches.length + ' perch' + (perches.length > 1 ? 'es' : '') : '');
    var names = {};
    (A.refs.npcs || []).forEach(function (n) { names[n.id] = n.name || n.id; });
    var ul = h('ul', { class: 'el-list npc-list' });
    plan.forEach(function (slot) {
      var who = slot.npcId ? names[slot.npcId] || slot.npcId : 'any NPC';
      ul.appendChild(h('li', { onclick: function () { select('spot', slot.places[0].id); } }, [
        h('span', { class: 'dot', style: 'background:' + (slot.required ? '#38bdf8' : '#64748b') }),
        h('span', { class: 'lbl' }, [h('strong', { text: (slot.group ? slot.group : slot.places[0].label) + ' — ' + who }), h('br'),
          h('span', { class: 'muted', text: (slot.required ? 'required' : slot.chance + '% chance') + ' · ' + (slot.places.length > 1 ? 'one of ' + slot.places.map(function (q) { return q.label + ' ' + q.share + '%'; }).join(' · ') : 'at ' + slot.places[0].label) })]),
      ]));
    });
    perches.forEach(function (s) {
      ul.appendChild(h('li', { onclick: function () { select('spot', s.id); } }, [h('span', { class: 'dot', style: 'background:#C084FC' }), h('span', { class: 'lbl', text: '👂 ' + (s.label || s.id) })]));
    });
    b.appendChild(plan.length || perches.length ? ul : h('div', { class: 'note', text: 'No NPC places yet — use the NPC / perch tool (N).' }));
  }

  function renderLore() {
    var t = A.town;
    var b = $('loreBody');
    b.innerHTML = '';
    $('loreCount').textContent = String(t.lore.length);
    t.lore.forEach(function (f, i) {
      var ta = h('textarea', { rows: 2 });
      ta.value = f.text || '';
      ta.addEventListener('change', function () { edit(function () { f.text = ta.value; }); });
      ta.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
      b.appendChild(h('div', { class: 'lore-item' }, [ta, h('div', { class: 'lore-foot' }, [h('span', { class: 'mono muted', text: f.id }), h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'ghost small danger', text: '✕', onclick: function () { edit(function () { t.lore.splice(i, 1); }); } })])]));
    });
    b.appendChild(h('button', { type: 'button', class: 'ghost small', onclick: function () { edit(function () { t.lore.push({ id: TM.townNextId(t.lore, t.id + '_lore'), text: '' }); }); } }, ['+ Add lore fact']));
  }

  function renderValidation() {
    var v = A.validation;
    var ul = $('valList');
    ul.innerHTML = '';
    if (!v) return;
    $('valCounts').textContent = v.errors.length + ' errors · ' + v.warnings.length + ' warnings';
    if (!v.issues.length) return ul.appendChild(h('li', { class: 'ok', text: '✓ No problems — ready for production.' }));
    var order = { error: 0, warning: 1, info: 2 };
    v.issues.slice().sort(function (a, b) { return order[a.severity] - order[b.severity]; }).forEach(function (i) {
      ul.appendChild(h('li', { class: i.severity, onclick: function () {
        var m = /^(buildings|landmarks|platforms|stairs|ladders|spots|exits)\[(\d+)\]/.exec(i.path);
        if (m) {
          var kind = Object.keys(LISTS).filter(function (k) { return LISTS[k] === m[1]; })[0];
          var el = A.town[m[1]][Number(m[2])];
          if (el) select(kind, el.id);
        }
        status(i.message, i.severity === 'error' ? 'err' : 'warn');
      } }, [h('span', { class: 'sev', text: i.severity === 'error' ? '✕' : i.severity === 'warning' ? '!' : 'i' }), h('span', { text: i.message })]));
    });
  }

  // ------------------------------------------------------------------ library, open, save
  async function refreshList() {
    var r = await api('GET', '/api/towns');
    A.list = r.ok ? r.json.towns : [];
    renderLibrary();
  }
  function renderLibrary() {
    var ul = $('libList');
    ul.innerHTML = '';
    var q = ($('libSearch').value || '').toLowerCase();
    A.list.filter(function (s) { return !q || (s.name || '').toLowerCase().indexOf(q) >= 0 || s.id.indexOf(q) >= 0; }).forEach(function (s) {
      ul.appendChild(h('li', { class: A.town && A.town.id === s.id ? 'on' : '', onclick: function () { openTown(s.id); } }, [
        h('span', { class: 'st ' + s.status }), h('span', { class: 'nm', text: '🏘 ' + (s.name || s.id) }),
        s.errorCount ? h('span', { class: 'badge-err', text: s.errorCount + '✕' }) : h('span'),
        h('span', { class: 'meta', text: s.id + ' · ' + (s.size ? s.size.width + '×' + s.size.height : '') + ' · ' + s.buildings + ' buildings (' + s.required + ' req.)' }),
      ]));
    });
    if (!A.list.length) ul.appendChild(h('li', { class: 'lib-empty', text: 'No town layouts yet' }));
  }
  async function openTown(id, force) {
    if (!force && A.town && A.town.id === id) return;
    if (!force && isDirty() && !window.confirm('Discard unsaved changes to "' + A.town.name + '"?')) return;
    var r = await api('GET', '/api/towns/' + encodeURIComponent(id));
    if (!r.ok) return status('Could not open ' + id + ': ' + (r.json.error || r.status), 'err');
    A.town = r.json.town;
    A.savedJson = JSON.stringify(A.town);
    A.undo = [];
    A.redo = [];
    A.sel = null;
    $('emptyState').hidden = true;
    history.replaceState(null, '', '/towns#' + id);
    try { localStorage.setItem('townCreator.last', id); } catch (e) { /* private mode */ }
    view.fit();
    recompute();
    renderPanels();
    render();
    status('Opened ' + id + ' — ' + (A.validation.valid ? 'valid' : A.validation.errors.length + ' error(s)'), A.validation.valid ? 'ok' : 'warn');
  }
  async function save() {
    if (!A.town || !isDirty()) return;
    var r = await api('PUT', '/api/towns/' + encodeURIComponent(A.town.id), A.town);
    if (r.ok) {
      A.savedJson = JSON.stringify(A.town);
      status('Saved ' + A.town.id + (A.town.status === 'production' ? ' (production ready)' : ' (draft)'), 'ok');
      await refreshList();
    } else {
      status('Save failed: ' + (r.json.error || r.status) + (r.json.issues && r.json.issues[0] ? ' — ' + r.json.issues[0].message : ''), 'err');
    }
    recompute();
  }
  function setStatus(st) {
    if (!A.town || A.town.status === st) return;
    if (st === 'production' && !A.validation.valid) return status('Fix ' + A.validation.errors.length + ' error(s) before marking production ready', 'err');
    edit(function () { A.town.status = st; });
    status(st === 'production' ? 'Marked production ready — Save to publish' : 'Marked draft — Save to apply', 'ok');
  }

  var dialogState = null;
  function openNew() {
    var f = {};
    var dlg = $('dialog');
    $('dialogTitle').textContent = 'New town layout';
    var body = $('dialogBody');
    body.innerHTML = '';
    f.from = selectEl([{ value: '', label: '— blank —' }].concat((A.refs.towns || []).map(function (x) { return { value: x.id, label: 'From ' + (x.name || x.id) }; })), '', function (v) { if (v && !f.id.value) f.id.value = slugify(v.replace(/^town_/, '')); });
    f.name = h('input', { class: 'text', placeholder: 'e.g. Harbour Row' });
    f.id = h('input', { class: 'text mono', placeholder: 'harbour_row' });
    f.name.addEventListener('input', function () { f.id.value = slugify(f.name.value); });
    f.w = h('input', { class: 'num', type: 'number', value: '64' });
    f.h = h('input', { class: 'num', type: 'number', value: '14' });
    body.appendChild(row('Start', f.from));
    body.appendChild(row('Name', f.name));
    body.appendChild(row('Id', f.id));
    body.appendChild(row('Size', h('span', { class: 'row' }, [f.w, '×', f.h, h('span', { class: 'unit', text: 'bricks (wide × tall)' })])));
    $('dialogError').hidden = true;
    dialogState = async function () {
      var id = f.id.value.trim();
      if (!/^[a-z0-9][a-z0-9_]{0,63}$/.test(id)) return 'Id must be lowercase letters, digits and _';
      var r = await api('POST', '/api/towns', f.from.value ? { id: id, fromTownId: f.from.value, width: Number(f.w.value), height: Number(f.h.value) } : { id: id, name: f.name.value || 'New Town', width: Number(f.w.value), height: Number(f.h.value) });
      if (!r.ok) return r.json.error || 'Could not create it';
      await refreshList();
      await openTown(id, true);
    };
    dlg.showModal();
  }
  $('dialogForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    if (!dialogState) return $('dialog').close();
    var r = await dialogState();
    if (typeof r === 'string') {
      $('dialogError').textContent = r;
      $('dialogError').hidden = false;
      return;
    }
    $('dialog').close();
  });
  $('dialogCancel').addEventListener('click', function () { $('dialog').close(); });

  // ------------------------------------------------------------------ wiring & boot
  function wire() {
    $('nameInput').addEventListener('change', function () { if (A.town) edit(function () { A.town.name = $('nameInput').value; }); });
    $('nameInput').addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    Array.prototype.forEach.call($('statusSeg').children, function (b) { b.addEventListener('click', function () { setStatus(b.dataset.status); }); });
    $('saveBtn').addEventListener('click', save);
    $('revertBtn').addEventListener('click', function () { if (A.town && window.confirm('Discard all unsaved changes?')) { A.savedJson = JSON.stringify(A.town); openTown(A.town.id, true); } });
    $('undoBtn').addEventListener('click', undo);
    $('redoBtn').addEventListener('click', redo);
    $('newBtn').addEventListener('click', openNew);
    $('emptyNewBtn').addEventListener('click', openNew);
    $('libSearch').addEventListener('input', renderLibrary);
    $('libSearch').addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    $('fitBtn').addEventListener('click', function () { view.fit(); render(); });
    $('delBtn').addEventListener('click', async function () {
      if (!A.town || !window.confirm('Delete town layout "' + A.town.name + '"?')) return;
      var id = A.town.id;
      await api('DELETE', '/api/towns/' + encodeURIComponent(id));
      A.town = null;
      await refreshList();
      if (A.list.length) openTown(A.list[0].id, true);
      else $('emptyState').hidden = false;
      status('Deleted ' + id);
    });
    window.addEventListener('resize', render);
    if (window.ResizeObserver) new ResizeObserver(render).observe($('townCanvas'));
    window.addEventListener('hashchange', function () {
      var id = decodeURIComponent((location.hash || '').slice(1));
      if (id && (!A.town || id !== A.town.id)) openTown(id);
    });
    document.addEventListener('keydown', function (ev) {
      var tag = ev.target && ev.target.tagName;
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); return save(); }
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !A.town) return;
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); return ev.shiftKey ? redo() : undo(); }
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if ((ev.key === 'Delete' || ev.key === 'Backspace') && getSel()) {
        ev.preventDefault();
        var k = A.sel.kind;
        var e = getSel();
        edit(function () { A.town[LISTS[k]] = A.town[LISTS[k]].filter(function (x) { return x !== e; }); });
        return select(null);
      }
      if (ev.key === 'Escape') return select(null);
      var t = TOOLS.filter(function (x) { return x.key === ev.key.toUpperCase(); })[0];
      if (t) setTool(t.id);
    });
  }

  async function boot() {
    wire();
    var r = await api('GET', '/api/stage-definitions');
    if (!r.ok) return status('Could not load the catalogue', 'err');
    A.defs = r.json.definitions;
    A.defs.grid = r.json.grid;
    A.refs = r.json.refs;
    renderToolbar();
    await refreshList();
    var want = decodeURIComponent((location.hash || '').slice(1));
    if (!want) { try { want = localStorage.getItem('townCreator.last') || ''; } catch (e) { /* private mode */ } }
    if (want && A.list.some(function (s) { return s.id === want; })) await openTown(want, true);
    else if (A.list.length) await openTown(A.list[0].id, true);
    else { $('emptyState').hidden = false; status('No town layouts yet — click “+ New”'); }
  }

  window.TownApp = { state: A, view: view, openTown: openTown, save: save, setTool: setTool, select: select, undo: undo, isDirty: isDirty };
  boot();
})();
