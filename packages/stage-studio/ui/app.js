/*
 * Stage Studio — editor wiring.
 *
 * The page holds two copies of foliage.json: `baseline` (last loaded / saved) and `work` (being
 * edited). Every control is bound to a dotted JSON path in `work` (data-path on its .field), so:
 *   edit → setAtPath(work) → validate (same validator as the server) → inline errors by path
 *        → preview.setConfig(work, kind) where kind decides what the preview recomputes:
 *          'wind' = nothing (read every frame), 'look' = re-bake textures, 'layout' = regenerate.
 * Save PUTs `work` to /api/foliage (playground); a 400 response's issues are shown the same way.
 * Unsaved edits survive page reloads (hot reload, refresh) via sessionStorage.
 */
(function () {
  'use strict';
  var E = window.StageEngine;
  var LAYERS = E.stageLayerOrder();
  var LAYER_LABEL = { back: 'Back', mid: 'Mid', ground: 'Ground', front: 'Front' };
  var DRAFT_KEY = 'stageStudio.draft';
  var UI_KEY = 'stageStudio.ui';

  function $(id) { return document.getElementById(id); }
  /** World Objects mode (ui/objects.js) owns the status line, validation list and Ctrl+S while it is active. */
  function objectsMode() { return document.body.classList.contains('mode-objects'); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function fmt(n, step) {
    if (typeof n !== 'number' || !isFinite(n)) return '';
    var dec = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
    return String(Number(n.toFixed(dec)));
  }

  var A = {
    baseline: null, work: null, biomes: [], epochs: [], source: 'master', hasPlayground: false,
    issues: [], serverIssues: null, cutoutInfo: [], catalog: null, saving: false,
    ui: {
      biome: '', epoch: '', seed: 'SEED_1', band: 'back', windOn: true,
      layers: { back: true, mid: true, ground: true, front: true },
      showZones: true, keepClear: true, showCast: true, enemyCount: 1, enemyCast: [], props: [], expanded: {},
    },
  };
  try { Object.assign(A.ui, JSON.parse(localStorage.getItem(UI_KEY) || '{}')); } catch (err) { /* ignore */ }
  A.ui.expanded = A.ui.expanded || {};

  var preview = window.StagePreview.create($('stage-canvas'), {
    onFrame: onFrame,
    onPick: onPick,
    onPropsChanged: function (props) { A.ui.props = props.map(function (p) { return Object.assign({}, p); }); saveUi(); renderPropsBar(); },
    onPieceSelected: function (index) { onPieceSelected(index); },
    onPieceMoved: function (index, x, z) { onPieceMoved(index, x, z); },
    onPieceDragEnd: function () { renderIssues(); },
    onPlacingChanged: function (placing) {
      var sprite = !!placing && String(placing).indexOf('placeable:') !== 0;
      $('placeBtn').classList.toggle('on', sprite); $('placeBtn').textContent = sprite ? 'Placing… (Esc)' : '+ Place';
      items('onPlacingChanged', placing);
    },
    // Items mode (ui/items.js) — placeables and town layouts
    onPlaceablePick: function (id, info) { items('onPlaceablePick', id, info); },
    onTownPropSelected: function (id, placeableId) { items('onTownPropSelected', id, placeableId); },
    onTownPropMoved: function (id, x, y) { items('onTownPropMoved', id, x, y); },
    onTownPropDragEnd: function (id) { items('onTownPropDragEnd', id); },
    onTownPropAdd: function (prop) { items('onTownPropAdd', prop); },
    onTownPropDelete: function (id) { items('onTownPropDelete', id); },
    onTownView: function (view) { items('onTownView', view); },
    onTownPiecePick: function (id) { items('onTownPiecePick', id); },
  });

  /** Forwards a preview event to the Items controller (ui/items.js) when it is loaded. */
  function items(name) {
    var ctl = window.StageItems;
    if (ctl && typeof ctl[name] === 'function') ctl[name].apply(ctl, Array.prototype.slice.call(arguments, 1));
  }

  function saveUi() {
    try { localStorage.setItem(UI_KEY, JSON.stringify(A.ui)); } catch (err) { /* ignore */ }
  }

  // ------------------------------------------------------------------ edit plumbing

  /** What the preview has to recompute after an edit at `path`. */
  function changeKind(path) {
    if (/^(wind|interaction|bend)\b/.test(path) || path === 'cardTilt' || /^biomes\.[^.]+\.floor\b/.test(path)) return 'wind';
    if (/^epochLooks\./.test(path) || /^biomes\.[^.]+\.(overlayScale|overlayOverride)/.test(path)) return 'look';
    return 'layout';
  }

  var draftTimer = 0;
  function afterEdit(path, opts) {
    A.serverIssues = null;
    validate();
    preview.setConfig(A.work, changeKind(path || ''));
    updateDirty();
    clearTimeout(draftTimer);
    draftTimer = setTimeout(writeDraft, 300);
    if (changeKind(path || '') === 'look') scheduleThumbs();
    if (opts && opts.rerender) renderLayers();
    updateShares();
  }

  function isDirty() {
    return !!A.work && JSON.stringify(A.work) !== JSON.stringify(A.baseline);
  }
  function updateDirty() {
    var d = isDirty();
    $('dirtyChip').hidden = !d;
    $('saveBtn').disabled = !d || A.saving;
    $('revertBtn').disabled = !d || A.saving;
    document.title = (d ? '● ' : '') + 'EpochDeckbuilder — Stage & Biome Foliage Workbench';
  }
  function writeDraft() {
    try {
      if (isDirty()) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ base: JSON.stringify(A.baseline), work: A.work }));
      else sessionStorage.removeItem(DRAFT_KEY);
    } catch (err) { /* ignore */ }
  }
  window.addEventListener('beforeunload', writeDraft);

  // ------------------------------------------------------------------ fields

  /**
   * desc: { path, label, type: 'range'|'number'|'color'|'select'|'pair'|'text', min, max, step,
   *         options, optional, hint, integer, placeholder, rerender }
   */
  function field(desc) {
    var wrap = el('div', 'field field-' + desc.type);
    wrap.dataset.path = desc.path;
    var head = el('div', 'field-head');
    var label = el('label', null, desc.label);
    if (desc.hint) label.title = desc.hint;
    head.appendChild(label);
    wrap.appendChild(head);
    var row = el('div', 'field-row');
    wrap.appendChild(row);
    var value = E.getAtPath(A.work, desc.path);
    // Unset optional settings show the engine default (dimmed) until edited.
    var usingFallback = value === undefined && desc.fallback !== undefined;
    if (usingFallback) {
      value = desc.fallback;
      wrap.classList.add('is-default');
      wrap.title = 'Not set in foliage.json — showing the default (' + String(desc.fallback) + '). Editing sets it.';
    }

    function commit(v) {
      if (desc.optional && (v === '' || v === null || v === undefined)) {
        deletePath(desc.path);
        if (desc.fallback !== undefined) wrap.classList.add('is-default');
      } else {
        E.setAtPath(A.work, desc.path, v);
        wrap.classList.remove('is-default');
        wrap.title = '';
      }
      afterEdit(desc.path, { rerender: desc.rerender });
      if (desc.onChange) desc.onChange(v);
    }
    function parseNum(s) {
      if (s === '' || s === null) return desc.optional ? '' : NaN;
      var n = Number(s);
      return isFinite(n) ? (desc.integer ? Math.round(n) : n) : s; // keep bad text so the validator flags it
    }

    if (desc.type === 'range') {
      var r = el('input'); r.type = 'range';
      r.min = desc.min; r.max = desc.max; r.step = desc.step;
      var n = el('input', 'num'); n.type = 'number'; n.step = desc.step;
      if (desc.placeholder) n.placeholder = desc.placeholder;
      function sync(v) {
        r.value = typeof v === 'number' ? String(v) : String(desc.min);
        n.value = typeof v === 'number' ? fmt(v, desc.step) : v === undefined ? '' : String(v);
      }
      sync(value);
      r.addEventListener('input', function () { var v = parseNum(r.value); n.value = fmt(v, desc.step); commit(v); });
      n.addEventListener('input', function () { var v = parseNum(n.value); if (typeof v === 'number') r.value = String(v); commit(v); });
      row.appendChild(r); row.appendChild(n);
      wrap._sync = function () { var cur = E.getAtPath(A.work, desc.path); sync(cur === undefined && desc.fallback !== undefined ? desc.fallback : cur); };
    } else if (desc.type === 'check') {
      var cb = el('input'); cb.type = 'checkbox';
      cb.checked = !!value;
      cb.addEventListener('change', function () { commit(cb.checked); });
      row.appendChild(cb);
      if (desc.checkLabel) row.appendChild(el('span', 'muted', desc.checkLabel));
    } else if (desc.type === 'number' || desc.type === 'text') {
      var t = el('input', desc.type === 'number' ? 'num wide' : 'text');
      t.type = desc.type === 'number' ? 'number' : 'text';
      if (desc.step) t.step = desc.step;
      if (desc.placeholder) t.placeholder = desc.placeholder;
      t.value = value === undefined ? '' : String(value);
      t.addEventListener('input', function () { commit(desc.type === 'number' ? parseNum(t.value) : t.value); });
      row.appendChild(t);
    } else if (desc.type === 'color') {
      var c = el('input'); c.type = 'color';
      var hex = el('input', 'text hex'); hex.type = 'text'; hex.spellcheck = false;
      hex.value = value === undefined ? '' : String(value);
      c.value = E.isHexColor(value) && String(value).length === 7 ? String(value).toLowerCase() : '#000000';
      if (desc.optional) hex.placeholder = 'auto';
      c.addEventListener('input', function () { hex.value = c.value.toUpperCase(); commit(hex.value); });
      hex.addEventListener('input', function () { if (E.isHexColor(hex.value) && hex.value.length === 7) c.value = hex.value.toLowerCase(); commit(hex.value); });
      if (desc.optional && value === undefined) { hex.value = ''; c.value = '#8a8f98'; c.classList.add('auto'); }
      c.addEventListener('input', function () { c.classList.remove('auto'); });
      row.appendChild(c); row.appendChild(hex);
    } else if (desc.type === 'select') {
      var s = el('select');
      var opts = desc.options.slice();
      if (value !== undefined && opts.indexOf(value) < 0) opts.push(value);
      opts.forEach(function (o) { s.add(new Option(o, o)); });
      s.value = value === undefined ? '' : String(value);
      s.addEventListener('change', function () { commit(s.value); });
      row.appendChild(s);
    } else if (desc.type === 'pair') {
      [0, 1].forEach(function (i) {
        var p = el('input', 'num'); p.type = 'number'; p.step = desc.step || 1;
        p.placeholder = desc.placeholder ? desc.placeholder[i] : i === 0 ? 'min' : 'max';
        p.value = Array.isArray(value) && value[i] !== undefined ? String(value[i]) : '';
        p.addEventListener('input', function () {
          var inputs = row.querySelectorAll('input');
          var a = inputs[0].value, b = inputs[1].value;
          if (desc.optional && a === '' && b === '') { commit(''); return; }
          commit([parseNum(a), parseNum(b)]);
        });
        row.appendChild(p);
        if (i === 0) row.appendChild(el('span', 'pair-sep', '–'));
      });
    }
    wrap.appendChild(el('div', 'field-msg'));
    return wrap;
  }

  function deletePath(path) {
    var keys = E.parsePath(path);
    var last = keys.pop();
    var parent = A.work;
    for (var i = 0; i < keys.length && parent; i++) parent = parent[keys[i]];
    if (parent && typeof parent === 'object' && last !== undefined) delete parent[last];
  }

  function group(title, nodes) {
    var g = el('div', 'group');
    g.appendChild(el('div', 'group-title', title));
    nodes.forEach(function (n) { g.appendChild(n); });
    return g;
  }

  // ------------------------------------------------------------------ Wind & Variation

  function renderWind() {
    var box = $('windFields');
    box.innerHTML = '';
    var dirField = el('div', 'field field-dir');
    dirField.dataset.path = 'wind.direction';
    var head = el('div', 'field-head');
    head.appendChild(el('label', null, 'Direction (x, z)'));
    dirField.appendChild(head);
    var dirRow = el('div', 'dir-row');
    var arrow = el('canvas', 'dir-arrow'); arrow.width = 52; arrow.height = 52;
    var sliders = el('div', 'dir-sliders');
    var fx = field({ path: 'wind.direction[0]', label: 'x (across stage)', type: 'range', min: -1, max: 1, step: 0.01 });
    var fz = field({ path: 'wind.direction[1]', label: 'z (depth)', type: 'range', min: -1, max: 1, step: 0.01 });
    sliders.appendChild(fx); sliders.appendChild(fz);
    dirRow.appendChild(arrow); dirRow.appendChild(sliders);
    dirField.appendChild(dirRow);
    dirField.appendChild(el('div', 'field-msg'));
    function drawArrow() {
      var d = (A.work.wind && A.work.wind.direction) || [0, 0];
      var g = arrow.getContext('2d');
      g.clearRect(0, 0, 52, 52);
      g.strokeStyle = '#334155'; g.beginPath(); g.arc(26, 26, 22, 0, Math.PI * 2); g.stroke();
      var len = Math.hypot(d[0], d[1]);
      if (!(len > 0)) return;
      // top-down view: +x right, +z (away from camera) up
      var ux = d[0] / len, uz = d[1] / len;
      g.strokeStyle = '#34d399'; g.fillStyle = '#34d399'; g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(26 - ux * 16, 26 + uz * 16); g.lineTo(26 + ux * 16, 26 - uz * 16); g.stroke();
      g.beginPath(); g.arc(26 + ux * 16, 26 - uz * 16, 4, 0, Math.PI * 2); g.fill();
    }
    drawArrow();
    [fx, fz].forEach(function (f) { f.addEventListener('input', drawArrow); });

    box.appendChild(group('Wind', [
      dirField,
      field({ path: 'wind.strength', label: 'Strength', type: 'range', min: 0, max: 0.5, step: 0.005, hint: 'Steady lean + sway amplitude (tip displacement per unit height)' }),
      field({ path: 'wind.speed', label: 'Speed', type: 'range', min: 0, max: 6, step: 0.05, hint: 'Sway frequency and how fast gust fronts travel' }),
      field({ path: 'wind.gustScale', label: 'Gust scale', type: 'range', min: 0, max: 0.5, step: 0.005, hint: 'Spatial frequency of gusts — small = broad fronts sweeping the stage' }),
      field({ path: 'wind.gustStrength', label: 'Gust strength', type: 'range', min: 0, max: 0.5, step: 0.005 }),
    ]));
    box.appendChild(group('Cursor interaction', [
      field({ path: 'interaction.radius', label: 'Radius', type: 'range', min: 0, max: 5, step: 0.05, hint: 'World units around the cursor that push foliage' }),
      field({ path: 'interaction.strength', label: 'Strength', type: 'range', min: 0, max: 2, step: 0.01 }),
    ]));
    box.appendChild(group('Variation (per instance)', [
      field({ path: 'variation.scale', label: 'Scale ±', type: 'range', min: 0, max: 0.8, step: 0.01 }),
      field({ path: 'variation.skew', label: 'Skew ±', type: 'range', min: 0, max: 0.6, step: 0.01 }),
      field({ path: 'variation.flipChance', label: 'Flip chance', type: 'range', min: 0, max: 1, step: 0.01 }),
      field({ path: 'variation.jitter', label: 'Position jitter', type: 'range', min: 0, max: 1, step: 0.01 }),
      field({ path: 'variation.cardSpread', label: 'Card spread', type: 'range', min: 0, max: 1, step: 0.01, hint: 'Yaw noise of the slotted cardboard cards' }),
      field({ path: 'variation.hueDegrees', label: 'Hue ± (°)', type: 'range', min: 0, max: 45, step: 0.5 }),
      field({ path: 'variation.saturation', label: 'Saturation ±', type: 'range', min: 0, max: 0.6, step: 0.01 }),
      field({ path: 'variation.value', label: 'Value ±', type: 'range', min: 0, max: 0.6, step: 0.01 }),
    ]));
    box.appendChild(group('Cards', [
      field({ path: 'cardTilt', label: 'Card tilt (°)', type: 'range', min: 0, max: 45, step: 0.5, hint: 'How far every card leans back from upright' }),
    ]));
    var bd = E.defaultBend();
    var bendGroup = group('Cardboard bend (wind & cursor)', [
      field({ path: 'bend.hinge', label: 'Hinge ⟷ curve', type: 'range', min: 0, max: 1, step: 0.01, fallback: bd.hinge, hint: '1 = stiff card folding only at its base and trunk crease · 0 = smooth rubbery curve' }),
      field({ path: 'bend.stiffness', label: 'Stiffness', type: 'range', min: 10, max: 600, step: 5, fallback: bd.stiffness, hint: 'How hard cards spring back (higher = snappier, stiffer card)' }),
      field({ path: 'bend.damping', label: 'Damping', type: 'range', min: 0, max: 2, step: 0.01, fallback: bd.damping, hint: '1 = no wobble (critically damped) · below 1 = springy overshoot · above 1 = sluggish' }),
      field({ path: 'bend.windResponse', label: 'Wind bend ×', type: 'range', min: 0, max: 3, step: 0.05, fallback: bd.windResponse }),
      field({ path: 'bend.cursorResponse', label: 'Cursor bend ×', type: 'range', min: 0, max: 3, step: 0.05, fallback: bd.cursorResponse }),
      field({ path: 'bend.maxBend', label: 'Max bend (°)', type: 'range', min: 0, max: 60, step: 1, fallback: bd.maxBend, hint: 'Largest lean of a card tip' }),
    ]);
    var resetBend = el('button', 'ghost small', 'Use defaults');
    resetBend.type = 'button';
    resetBend.title = 'Remove "bend" from foliage.json (engine defaults apply)';
    resetBend.addEventListener('click', function () { delete A.work.bend; afterEdit('bend'); renderWind(); renderIssues(); });
    bendGroup.querySelector('.group-title').appendChild(resetBend);
    box.appendChild(bendGroup);
  }

  // ------------------------------------------------------------------ Epoch Look

  function renderEpoch() {
    var box = $('epochFields');
    box.innerHTML = '';
    var ep = A.ui.epoch;
    $('epochPanelSub').textContent = ep ? '· ' + ep : '';
    var base = 'epochLooks.' + ep;
    if (!A.work.epochLooks || !A.work.epochLooks[ep]) { box.appendChild(el('p', 'muted', 'No look for this epoch.')); return; }
    var biome = A.work.biomes && A.work.biomes[A.ui.biome];
    var ov = biome && biome.overlayOverride;
    if (ov && Array.isArray(ov.epochs) && ov.epochs.indexOf(ep) >= 0) {
      box.appendChild(el('div', 'notice', 'Biome "' + A.ui.biome + '" overrides the overlay in this epoch (' + ov.type + ' ' + ov.amount + ') — see Biome Layers.'));
    }
    box.appendChild(group('Tint & colour', [
      field({ path: base + '.plantTint', label: 'Plant tint', type: 'color' }),
      field({ path: base + '.rockTint', label: 'Rock tint', type: 'color' }),
      field({ path: base + '.hueShift', label: 'Hue shift (°)', type: 'range', min: -90, max: 90, step: 0.5 }),
      field({ path: base + '.saturation', label: 'Saturation ×', type: 'range', min: 0, max: 2, step: 0.01 }),
      field({ path: base + '.value', label: 'Value ×', type: 'range', min: 0, max: 2, step: 0.01 }),
    ]));
    box.appendChild(group('Overlay', [
      field({ path: base + '.overlay.type', label: 'Type', type: 'select', options: E.knownOverlayTypes() }),
      field({ path: base + '.overlay.amount', label: 'Amount', type: 'range', min: 0, max: 1, step: 0.01 }),
      field({ path: base + '.overlayEmission', label: 'Emission', type: 'range', min: 0, max: 3, step: 0.05 }),
      field({ path: base + '.mossColor', label: 'Moss colour', type: 'color' }),
      field({ path: base + '.snowColor', label: 'Snow colour', type: 'color' }),
      field({ path: base + '.circuitColor', label: 'Circuit colour', type: 'color' }),
    ]));
    box.appendChild(group('Silhouette', [
      field({ path: base + '.silhouette.mode', label: 'Mode', type: 'select', options: E.knownSilhouetteModes(), hint: 'rough = scissor-cut · soft = rounded · quantize = chunky stepped cuts' }),
      field({ path: base + '.silhouette.amount', label: 'Amount', type: 'range', min: 0, max: 1, step: 0.01 }),
    ]));
    box.appendChild(group('Rim', [
      field({ path: base + '.rim.color', label: 'Colour', type: 'color' }),
      field({ path: base + '.rim.width', label: 'Width', type: 'range', min: 0, max: 0.2, step: 0.005 }),
      field({ path: base + '.rim.emission', label: 'Emission', type: 'range', min: 0, max: 3, step: 0.05 }),
    ]));
  }

  // ------------------------------------------------------------------ Biome Layers

  function renderLayers() {
    var biomeId = A.ui.biome;
    $('layersPanelSub').textContent = biomeId ? '· ' + biomeId : '';
    var fb = $('biomeFields');
    fb.innerHTML = '';
    var biome = A.work.biomes && A.work.biomes[biomeId];
    if (!biome) { fb.appendChild(el('p', 'muted', 'Unknown biome.')); $('bandTabs').innerHTML = ''; $('bandEditor').innerHTML = ''; return; }
    var base = 'biomes.' + biomeId;
    var ovWrap = el('div', 'override');
    var ovHead = el('label', 'tb-check');
    var ovToggle = el('input'); ovToggle.type = 'checkbox'; ovToggle.checked = !!biome.overlayOverride;
    ovHead.appendChild(ovToggle); ovHead.appendChild(document.createTextNode(' Override the epoch overlay in this biome'));
    ovWrap.appendChild(ovHead);
    ovToggle.addEventListener('change', function () {
      if (ovToggle.checked) biome.overlayOverride = { type: 'snow', amount: 0.6, epochs: [A.ui.epoch] };
      else delete biome.overlayOverride;
      afterEdit(base + '.overlayOverride');
      renderLayers(); renderEpoch(); renderIssues();
    });
    if (biome.overlayOverride) {
      ovWrap.appendChild(field({ path: base + '.overlayOverride.type', label: 'Type', type: 'select', options: E.knownOverlayTypes() }));
      ovWrap.appendChild(field({ path: base + '.overlayOverride.amount', label: 'Amount (absolute)', type: 'range', min: 0, max: 1, step: 0.01 }));
      var epochsField = el('div', 'field');
      epochsField.dataset.path = base + '.overlayOverride.epochs';
      epochsField.appendChild(el('div', 'field-head')).appendChild(el('label', null, 'In epochs'));
      var chips = el('div', 'epoch-checks');
      A.epochs.forEach(function (ep) {
        var l = el('label', 'tb-check');
        var cb = el('input'); cb.type = 'checkbox';
        cb.checked = Array.isArray(biome.overlayOverride.epochs) && biome.overlayOverride.epochs.indexOf(ep) >= 0;
        cb.addEventListener('change', function () {
          var list = Array.isArray(biome.overlayOverride.epochs) ? biome.overlayOverride.epochs.slice() : [];
          if (cb.checked && list.indexOf(ep) < 0) list.push(ep);
          if (!cb.checked) list = list.filter(function (x) { return x !== ep; });
          biome.overlayOverride.epochs = list;
          afterEdit(base + '.overlayOverride.epochs');
          renderEpoch(); renderIssues();
        });
        l.appendChild(cb); l.appendChild(document.createTextNode(' ' + ep));
        chips.appendChild(l);
      });
      epochsField.appendChild(chips);
      epochsField.appendChild(el('div', 'field-msg'));
      ovWrap.appendChild(epochsField);
    }
    fb.appendChild(group('Biome', [
      field({ path: base + '.overlayScale', label: 'Overlay scale ×', type: 'range', min: 0, max: 2, step: 0.01, hint: 'Multiplies the epoch overlay amount in this biome' }),
      ovWrap,
    ]));
    renderBandTabs();
    renderBand();
  }

  function renderBandTabs() {
    var tabs = $('bandTabs');
    tabs.innerHTML = '';
    var biome = A.work.biomes[A.ui.biome];
    LAYERS.forEach(function (layer) {
      var b = el('button', 'band-tab' + (A.ui.band === layer ? ' active' : '') + (biome[layer] ? '' : ' missing'));
      b.type = 'button';
      b.dataset.band = layer;
      b.appendChild(el('span', null, LAYER_LABEL[layer] + (biome[layer] ? '' : ' +')));
      b.appendChild(el('span', 'tab-count'));
      b.appendChild(el('span', 'tab-dot'));
      b.addEventListener('click', function () { A.ui.band = layer; saveUi(); renderBandTabs(); renderBand(); renderIssues(); });
      tabs.appendChild(b);
    });
  }

  function renderBand() {
    var box = $('bandEditor');
    box.innerHTML = '';
    var biomeId = A.ui.biome;
    var layer = A.ui.band;
    var biome = A.work.biomes[biomeId];
    var band = biome[layer];
    var base = 'biomes.' + biomeId + '.' + layer;
    var prof = E.defaultBandProfile(layer);
    box.dataset.path = base;
    if (!band) {
      var empty = el('div', 'band-empty');
      empty.appendChild(el('p', null, 'This biome has no ' + LAYER_LABEL[layer].toLowerCase() + ' band.' + (layer === 'front' ? ' Front cutouts stand between the camera and the fighters (outside the action zones).' : '')));
      var add = el('button', null, '+ Add ' + LAYER_LABEL[layer].toLowerCase() + ' band');
      add.type = 'button';
      add.addEventListener('click', function () {
        biome[layer] = { cutouts: [], density: 0.35, satellites: [0, 1] };
        afterEdit(base);
        renderBandTabs(); renderBand(); renderIssues();
      });
      empty.appendChild(add);
      box.appendChild(empty);
      return;
    }
    box.appendChild(el('div', 'band-meta', 'depth ' + (band.depth || prof.depth).join('…') + ' · spacing ' + (band.spacing || prof.spacing) + (layer === 'ground' || layer === 'front' ? ' · kept out of action zones' : '')));
    box.appendChild(field({ path: base + '.density', label: 'Density', type: 'range', min: 0, max: 1, step: 0.01, hint: 'Chance that each placement slot is filled' }));
    box.appendChild(field({ path: base + '.satellites', label: 'Satellites per cutout', type: 'pair', step: 1, integer: true, hint: 'Smaller cutouts clustered around each placed one [min, max]' }));
    var adv = el('details', 'advanced');
    adv.appendChild(el('summary', null, 'Placement overrides'));
    adv.appendChild(field({ path: base + '.spacing', label: 'Slot spacing', type: 'number', step: 0.1, optional: true, placeholder: 'default ' + prof.spacing }));
    adv.appendChild(field({ path: base + '.depth', label: 'Depth (z)', type: 'pair', step: 0.1, optional: true, placeholder: [String(prof.depth[0]), String(prof.depth[1])] }));
    adv.appendChild(field({ path: base + '.scale', label: 'Scale ×', type: 'pair', step: 0.05, optional: true, placeholder: ['1', '1'] }));
    if (band.spacing !== undefined || band.depth !== undefined || band.scale !== undefined) adv.open = true;
    box.appendChild(adv);

    var table = el('div', 'cutout-table');
    table.dataset.path = base + '.cutouts';
    var headRow = el('div', 'ct-head');
    ['', 'Cutout', 'Weight', 'Share', '#', ''].forEach(function (h) { headRow.appendChild(el('span', null, h)); });
    table.appendChild(headRow);
    var cutoutIndex = {};
    (A.work.cutouts || []).forEach(function (c, i) { if (c && c.id) cutoutIndex[c.id] = i; });
    (band.cutouts || []).forEach(function (entry, i) {
      table.appendChild(cutoutRow(base, band, entry, i, cutoutIndex));
    });
    if (!band.cutouts || band.cutouts.length === 0) table.appendChild(el('div', 'muted ct-empty', 'No cutouts yet — add one below.'));
    table.appendChild(el('div', 'field-msg'));
    box.appendChild(table);

    var addRow = el('div', 'add-row');
    var sel = el('select');
    sel.id = 'addCutoutSelect';
    var inBand = {};
    (band.cutouts || []).forEach(function (e) { inBand[e.id] = true; });
    var byKind = {};
    (A.work.cutouts || []).forEach(function (c) {
      if (!c || !c.id || inBand[c.id]) return;
      (byKind[c.kind] = byKind[c.kind] || []).push(c.id);
    });
    sel.add(new Option('Add a cutout…', ''));
    Object.keys(byKind).sort().forEach(function (kind) {
      var og = document.createElement('optgroup');
      og.label = kind;
      byKind[kind].sort().forEach(function (id) { og.appendChild(new Option(id, id)); });
      sel.appendChild(og);
    });
    var addBtn = el('button', null, '+ Add');
    addBtn.type = 'button';
    addBtn.id = 'addCutoutBtn';
    addBtn.disabled = true;
    sel.addEventListener('change', function () { addBtn.disabled = !sel.value; });
    addBtn.addEventListener('click', function () {
      if (!sel.value) return;
      band.cutouts = band.cutouts || [];
      band.cutouts.push({ id: sel.value, weight: 1 });
      afterEdit(base + '.cutouts');
      renderBand(); renderIssues();
    });
    addRow.appendChild(sel); addRow.appendChild(addBtn);
    box.appendChild(addRow);
    box.appendChild(bandObjects(base, band));
    if (layer === 'front') {
      var rm = el('button', 'ghost danger small', 'Remove front band');
      rm.type = 'button';
      rm.addEventListener('click', function () { delete biome.front; afterEdit(base); renderBandTabs(); renderBand(); renderIssues(); });
      box.appendChild(rm);
    }
    updateShares();
    scheduleThumbs();
  }

  /**
   * World objects this band scatters among its cutouts (`band.objects`, picked by weight like
   * cutouts): barrels by the path, fences, stalagmites… They come from Stage Studio → World Objects.
   */
  function bandObjects(base, band) {
    var wrap = el('div', 'group band-objects');
    wrap.dataset.path = base + '.objects';
    wrap.appendChild(el('div', 'group-title', 'World objects scattered in this band'));
    var defs = preview.debugState().woDefs || {};
    (band.objects || []).forEach(function (o, i) {
      var path = base + '.objects[' + i + ']';
      var row = el('div', 'ct-row-wrap');
      row.dataset.path = path;
      var r = el('div', 'add-row');
      var name = el('span', 'ct-id', (defs[o.id] ? defs[o.id].label : o.id) + ' ');
      name.title = o.id;
      r.appendChild(name);
      var w = el('input', 'num'); w.type = 'number'; w.step = 0.1; w.min = 0; w.value = String(o.weight);
      w.title = 'Weight (shares the band with its cutouts)';
      w.addEventListener('input', function () { var v = Number(w.value); o.weight = isFinite(v) ? v : w.value; afterEdit(path + '.weight'); renderIssues(); });
      r.appendChild(el('span', 'w-label', 'weight'));
      r.appendChild(w);
      var rm = el('button', 'ct-remove', '×'); rm.type = 'button'; rm.title = 'Stop scattering ' + o.id;
      rm.addEventListener('click', function () {
        band.objects.splice(i, 1);
        if (!band.objects.length) delete band.objects;
        afterEdit(base + '.objects'); renderBand(); renderIssues();
      });
      r.appendChild(rm);
      row.appendChild(r);
      row.appendChild(el('div', 'field-msg'));
      wrap.appendChild(row);
    });
    var add = el('div', 'add-row');
    var sel = el('select');
    sel.id = 'addBandObjectSelect';
    sel.add(new Option('Scatter a world object…', ''));
    var inBand = {};
    (band.objects || []).forEach(function (o) { inBand[o.id] = true; });
    Object.keys(defs).map(function (id) { return defs[id]; })
      .filter(function (d) { return !inBand[d.id] && ['clutter', 'container', 'fence', 'light', 'marker', 'structure'].indexOf(d.category) >= 0; })
      .sort(function (a, b) { return String(a.label).localeCompare(String(b.label)); })
      .forEach(function (d) { sel.add(new Option(d.label, d.id)); });
    var btn = el('button', 'ghost small', '+ Scatter');
    btn.type = 'button';
    btn.id = 'addBandObjectBtn';
    btn.addEventListener('click', function () {
      if (!sel.value) return;
      var d = defs[sel.value];
      band.objects = band.objects || [];
      band.objects.push({ id: sel.value, weight: 0.3, height: d && d.size ? d.size.h : 1 });
      afterEdit(base + '.objects'); renderBand(); renderIssues();
    });
    add.appendChild(sel); add.appendChild(btn);
    wrap.appendChild(add);
    wrap.appendChild(el('div', 'field-msg'));
    return wrap;
  }

  function cutoutRow(base, band, entry, i, cutoutIndex) {
    var path = base + '.cutouts[' + i + ']';
    var wrap = el('div', 'ct-row-wrap');
    wrap.dataset.path = path;
    wrap.dataset.cutout = entry.id;
    var row = el('div', 'ct-row');
    var thumb = el('canvas', 'thumb'); thumb.width = 40; thumb.height = 40; thumb.dataset.cutout = entry.id;
    row.appendChild(thumb);
    var name = el('button', 'ct-name');
    name.type = 'button';
    var def = cutoutIndex[entry.id] !== undefined ? A.work.cutouts[cutoutIndex[entry.id]] : null;
    name.appendChild(el('span', 'ct-id', entry.id));
    name.appendChild(el('span', 'kind kind-' + (def ? def.kind : 'missing'), def ? def.kind : 'missing'));
    name.title = 'Show / hide cutout settings';
    row.appendChild(name);
    var w = el('div', 'ct-weight');
    w.appendChild(el('span', 'w-label', 'weight'));
    var r = el('input'); r.type = 'range'; r.min = 0; r.max = 5; r.step = 0.1;
    var n = el('input', 'num'); n.type = 'number'; n.step = 0.1;
    r.value = String(entry.weight); n.value = String(entry.weight);
    r.addEventListener('input', function () { entry.weight = Number(r.value); n.value = r.value; afterEdit(path + '.weight'); });
    n.addEventListener('input', function () { var v = n.value === '' ? NaN : Number(n.value); entry.weight = isFinite(v) ? v : n.value; if (isFinite(v)) r.value = String(v); afterEdit(path + '.weight'); });
    w.appendChild(r); w.appendChild(n);
    row.appendChild(w);
    var share = el('div', 'share');
    share.appendChild(el('div', 'share-bar'));
    share.appendChild(el('span', 'share-pct'));
    row.appendChild(share);
    var count = el('span', 'ct-count', '0');
    count.title = 'Instances of this cutout in the preview';
    row.appendChild(count);
    var x = el('button', 'ct-remove', '×');
    x.type = 'button';
    x.title = 'Remove ' + entry.id + ' from this band';
    x.addEventListener('click', function () {
      band.cutouts.splice(i, 1);
      preview.setHighlight(null);
      afterEdit(base + '.cutouts');
      renderBand(); renderIssues();
    });
    row.appendChild(x);
    wrap.appendChild(row);
    wrap.appendChild(el('div', 'field-msg'));
    row.addEventListener('mouseenter', function () { preview.setHighlight(entry.id); });
    row.addEventListener('mouseleave', function () { preview.setHighlight(null); });

    var key = entry.id;
    var insp = el('div', 'ct-inspector');
    insp.hidden = !A.ui.expanded[key];
    name.addEventListener('click', function () {
      A.ui.expanded[key] = !A.ui.expanded[key];
      insp.hidden = !A.ui.expanded[key];
      saveUi();
      if (!insp.hidden && !insp.childNodes.length) fillInspector();
    });
    function fillInspector() {
      var idx = cutoutIndex[entry.id];
      if (idx === undefined) { insp.appendChild(el('p', 'muted', 'No cutout definition named "' + entry.id + '".')); return; }
      var cb = 'cutouts[' + idx + ']';
      insp.appendChild(el('div', 'ct-note', 'Shared cutout definition — changes apply in every biome that uses it.'));
      insp.appendChild(field({ path: cb + '.kind', label: 'Kind', type: 'select', options: E.knownCutoutKinds() }));
      insp.appendChild(field({ path: cb + '.form', label: 'Construction', type: 'select', options: ['slotted', 'stacked'], fallback: 'slotted', hint: 'slotted = cards cross on their centre line · stacked = parallel layers in depth (walk-through grass blocks)' }));
      insp.appendChild(field({ path: cb + '.stackDepth', label: 'Stack depth (units)', type: 'range', min: 0, max: 3, step: 0.05, fallback: 0.6, optional: true, hint: 'Stacked form: distance between front and back layer' }));
      if (A.work.cutouts[idx].kind === 'flower') insp.appendChild(field({ path: cb + '.face', label: 'Cute face', type: 'check', fallback: true, checkLabel: 'print a face on the flower head' }));
      insp.appendChild(field({ path: cb + '.sprite', label: 'Sprite', type: 'text' }));
      insp.appendChild(field({ path: cb + '.height', label: 'Height (units)', type: 'pair', step: 0.05 }));
      insp.appendChild(field({ path: cb + '.cards', label: 'Slotted cards', type: 'pair', step: 1, integer: true }));
      insp.appendChild(field({ path: cb + '.flex', label: 'Flex', type: 'range', min: 0, max: 1.5, step: 0.01, hint: 'How much the card bends in wind / under the cursor' }));
      insp.appendChild(field({ path: cb + '.trunk', label: 'Trunk (crease height)', type: 'range', min: 0, max: 1, step: 0.01, hint: 'Below this fraction of the height the card stays rigid' }));
    }
    if (!insp.hidden) fillInspector();
    wrap.appendChild(insp);
    return wrap;
  }

  function updateShares() {
    var biome = A.work && A.work.biomes && A.work.biomes[A.ui.biome];
    var band = biome && biome[A.ui.band];
    if (!band || !Array.isArray(band.cutouts)) return;
    var total = 0;
    band.cutouts.forEach(function (e) { var w = Number(e.weight); if (isFinite(w) && w > 0) total += w; });
    var rows = document.querySelectorAll('#bandEditor .ct-row-wrap');
    rows.forEach(function (row, i) {
      var e = band.cutouts[i];
      if (!e) return;
      var w = Number(e.weight);
      var pct = total > 0 && isFinite(w) && w > 0 ? (w / total) * 100 : 0;
      row.querySelector('.share-bar').style.width = pct.toFixed(1) + '%';
      row.querySelector('.share-pct').textContent = Math.round(pct) + '%';
    });
  }

  var thumbTimer = 0;
  function scheduleThumbs() {
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(function () {
      document.querySelectorAll('canvas.thumb').forEach(function (c) {
        var t = preview.thumbnail(c.dataset.cutout, 80);
        var g = c.getContext('2d');
        g.clearRect(0, 0, c.width, c.height);
        g.drawImage(t, 0, 0, c.width, c.height);
      });
    }, 120);
  }


  // ------------------------------------------------------------------ Stage Set (floor + set pieces)

  var PIECE_LABEL = { cliff: 'Mini cliff', tallCliff: 'Tall cliff', stairs: 'Stairs', house: 'House', village: 'Village', castle: 'Castle', castleWall: 'Castle wall' };
  var PIECE_SIZES = {
    cliff: { w: [0.5, 20], d: [0.5, 12], h: [0.2, 4] },
    tallCliff: { w: [2, 40], d: [1, 12], h: [2, 20] },
    stairs: { w: [0.4, 4], d: [0.4, 8], h: [0.2, 6] },
    house: { w: [0.8, 6], d: [0.8, 6], h: [0.6, 5] },
    village: { w: [3, 30], d: [2, 15], h: [0.8, 4] },
    castle: { w: [3, 30], d: [3, 20], h: [1, 10] },
    castleWall: { w: [1, 40], d: [0.2, 3], h: [0.5, 8] },
  };
  var ADD_BUTTONS = [
    ['cliff', 'Mini cliff', null], ['cliff', 'Cliff + stairs', { stairs: 'right' }], ['tallCliff', 'Tall cliff', null], ['stairs', 'Brick stairs', null],
    ['house', 'House', null], ['village', 'Village', null], ['castle', 'Castle', null], ['castleWall', 'Castle wall', null],
  ];

  function biomePiecesList() {
    var biome = A.work && A.work.biomes && A.work.biomes[A.ui.biome];
    return biome && Array.isArray(biome.setPieces) ? biome.setPieces : [];
  }

  function addPiece(type, extra) {
    var biome = A.work.biomes[A.ui.biome];
    if (!biome) return;
    if (!Array.isArray(biome.setPieces)) biome.setPieces = [];
    var ids = {};
    biome.setPieces.forEach(function (p) { ids[p.id] = true; });
    var n = 1;
    while (ids[type + '_' + n]) n++;
    var same = biome.setPieces.filter(function (p) { return p.type === type; }).length;
    var piece = Object.assign({ id: type + '_' + n, type: type }, E.setPieceDefaults(type), extra || {});
    if (same) piece.x = Math.round((piece.x + (same % 2 ? 1 : -1) * 3.5 * Math.ceil(same / 2)) * 20) / 20;
    biome.setPieces.push(piece);
    A.ui.piece = piece.id;
    saveUi();
    afterEdit('biomes.' + A.ui.biome + '.setPieces');
    renderStageSet(); renderIssues();
    preview.selectPiece(biome.setPieces.length - 1);
    status('Added ' + (PIECE_LABEL[type] || type) + ' "' + piece.id + '" — drag it on the stage or use the sliders.');
  }

  function renderStageSet() {
    var box = $('stageFields');
    box.innerHTML = '';
    var biomeId = A.ui.biome;
    $('stagePanelSub').textContent = biomeId ? '· ' + biomeId : '';
    var biome = A.work.biomes && A.work.biomes[biomeId];
    if (!biome) return;
    var base = 'biomes.' + biomeId;
    var fd = E.defaultFloor(biomeId);
    var floorGroup = group('Ground texture', [
      field({ path: base + '.floor.texture', label: 'Texture', type: 'select', options: E.floorTextures(), fallback: fd.texture }),
      field({ path: base + '.floor.color', label: 'Base colour', type: 'color', fallback: fd.color }),
      field({ path: base + '.floor.accent', label: 'Accent colour', type: 'color', fallback: fd.accent }),
      field({ path: base + '.floor.scale', label: 'Pattern scale', type: 'range', min: 0.3, max: 3, step: 0.05, fallback: fd.scale }),
      field({ path: base + '.floor.detail', label: 'Detail', type: 'range', min: 0, max: 1, step: 0.01, fallback: fd.detail }),
    ]);
    if (biome.floor) {
      var resetFloor = el('button', 'ghost small', 'Use default');
      resetFloor.type = 'button';
      resetFloor.addEventListener('click', function () { delete biome.floor; afterEdit(base + '.floor'); renderStageSet(); renderIssues(); });
      floorGroup.querySelector('.group-title').appendChild(resetFloor);
    }
    box.appendChild(floorGroup);

    var adds = el('div', 'add-grid');
    ADD_BUTTONS.forEach(function (b) {
      var btn = el('button', 'ghost small', '+ ' + b[1]);
      btn.type = 'button';
      btn.dataset.add = b[0] + (b[2] ? '+stairs' : '');
      btn.addEventListener('click', function () { addPiece(b[0], b[2]); });
      adds.appendChild(btn);
    });
    var piecesGroup = group('Set pieces', [adds]);
    var list = el('div', 'piece-list');
    list.dataset.path = base + '.setPieces';
    var pieces = biomePiecesList();
    if (!pieces.length) list.appendChild(el('div', 'muted', 'No set pieces yet. Cliffs carry foliage on top; stairs are cardboard bricks; buildings block foliage.'));
    pieces.forEach(function (piece, i) { list.appendChild(pieceRow(piece, i, base + '.setPieces[' + i + ']')); });
    list.appendChild(el('div', 'field-msg'));
    piecesGroup.appendChild(list);
    box.appendChild(piecesGroup);
  }

  function pieceRow(piece, i, path) {
    var wrap = el('div', 'piece-row' + (A.ui.piece === piece.id ? ' open' : ''));
    wrap.dataset.path = path;
    wrap.dataset.piece = piece.id;
    var head = el('div', 'piece-head');
    var title = el('button', 'piece-title');
    title.type = 'button';
    title.appendChild(el('span', 'piece-type piece-' + piece.type, PIECE_LABEL[piece.type] || String(piece.type)));
    title.appendChild(el('span', 'piece-id', piece.id));
    title.appendChild(el('span', 'piece-pos muted', 'x ' + fmt(Number(piece.x), 0.1) + ' · z ' + fmt(Number(piece.z), 0.1)));
    title.addEventListener('click', function () {
      A.ui.piece = A.ui.piece === piece.id ? null : piece.id;
      saveUi();
      preview.selectPiece(A.ui.piece ? i : null);
      renderStageSet(); renderIssues();
    });
    head.appendChild(title);
    var dup = el('button', 'ghost small', 'Copy');
    dup.type = 'button'; dup.title = 'Duplicate';
    dup.addEventListener('click', function () {
      var copy = JSON.parse(JSON.stringify(piece));
      delete copy.id;
      copy.x = Number(piece.x) + 2;
      addPiece(piece.type, copy);
    });
    var rm = el('button', 'ct-remove', '×');
    rm.type = 'button'; rm.title = 'Remove ' + piece.id;
    rm.addEventListener('click', function () {
      var biome = A.work.biomes[A.ui.biome];
      biome.setPieces.splice(i, 1);
      if (!biome.setPieces.length) delete biome.setPieces;
      preview.selectPiece(null);
      afterEdit('biomes.' + A.ui.biome + '.setPieces');
      renderStageSet(); renderIssues();
    });
    head.appendChild(dup); head.appendChild(rm);
    wrap.appendChild(head);
    wrap.appendChild(el('div', 'field-msg'));
    if (A.ui.piece !== piece.id) return wrap;
    var sz = PIECE_SIZES[piece.type] || PIECE_SIZES.house;
    var body = el('div', 'piece-body');
    var stairs = piece.type === 'stairs';
    var onMove = function () { var pos = wrap.querySelector('.piece-pos'); if (pos) pos.textContent = 'x ' + fmt(Number(piece.x), 0.1) + ' · z ' + fmt(Number(piece.z), 0.1); };
    body.appendChild(field({ path: path + '.x', label: 'X (across)', type: 'range', min: -16, max: 16, step: 0.05, onChange: onMove }));
    body.appendChild(field({ path: path + '.z', label: 'Z (depth)', type: 'range', min: -4, max: 40, step: 0.05, onChange: onMove, hint: '0 = action lane · larger = further back' }));
    body.appendChild(field({ path: path + '.width', label: stairs ? 'Width (across)' : 'Width', type: 'range', min: sz.w[0], max: sz.w[1], step: 0.05 }));
    body.appendChild(field({ path: path + '.depth', label: stairs ? 'Run (length)' : 'Depth', type: 'range', min: sz.d[0], max: sz.d[1], step: 0.05 }));
    body.appendChild(field({ path: path + '.height', label: 'Height', type: 'range', min: sz.h[0], max: sz.h[1], step: 0.05 }));
    if (piece.type === 'cliff' || piece.type === 'tallCliff') {
      body.appendChild(field({ path: path + '.covering', label: 'Covering', type: 'select', options: E.coveringTypes(), fallback: 'grass' }));
      body.appendChild(field({ path: path + '.stairs', label: 'Brick stairs', type: 'select', options: ['none', 'left', 'right', 'front'], fallback: 'none' }));
      body.appendChild(field({ path: path + '.color', label: 'Rock colour', type: 'color', optional: true }));
      body.appendChild(field({ path: path + '.accent', label: 'Covering colour', type: 'color', optional: true }));
      body.appendChild(field({ path: path + '.seed', label: 'Outline seed', type: 'text', optional: true, placeholder: piece.id }));
    } else if (stairs) {
      body.appendChild(field({ path: path + '.facing', label: 'Climbs towards', type: 'select', options: ['back', 'left', 'right'], fallback: 'back' }));
      body.appendChild(field({ path: path + '.color', label: 'Brick colour', type: 'color', optional: true }));
    } else if (piece.type === 'house') {
      body.appendChild(field({ path: path + '.color', label: 'Wall colour', type: 'color', optional: true }));
      body.appendChild(field({ path: path + '.accent', label: 'Roof colour', type: 'color', optional: true }));
      body.appendChild(field({ path: path + '.seed', label: 'Seed', type: 'text', optional: true, placeholder: piece.id }));
    } else if (piece.type === 'village') {
      body.appendChild(field({ path: path + '.count', label: 'Houses', type: 'range', min: 1, max: 12, step: 1, integer: true, fallback: 4 }));
      body.appendChild(field({ path: path + '.accent', label: 'Roof colour (all)', type: 'color', optional: true }));
      body.appendChild(field({ path: path + '.seed', label: 'Layout seed', type: 'text', optional: true, placeholder: piece.id }));
    } else if (piece.type === 'castle') {
      body.appendChild(field({ path: path + '.color', label: 'Stone colour', type: 'color', optional: true }));
      body.appendChild(field({ path: path + '.accent', label: 'Roof colour', type: 'color', optional: true }));
    } else if (piece.type === 'castleWall') {
      body.appendChild(field({ path: path + '.towers', label: 'End towers', type: 'check', fallback: false, checkLabel: 'square towers at both ends' }));
      body.appendChild(field({ path: path + '.color', label: 'Stone colour', type: 'color', optional: true }));
      body.appendChild(field({ path: path + '.accent', label: 'Tower roof colour', type: 'color', optional: true }));
    }
    wrap.appendChild(body);
    return wrap;
  }

  function onPieceSelected(index) {
    if (index === null || index === undefined) return;
    var piece = biomePiecesList()[index];
    if (!piece) return;
    if (A.ui.piece !== piece.id) {
      A.ui.piece = piece.id;
      saveUi();
      $('stagePanel').open = true;
      renderStageSet(); renderIssues();
    }
    var row = document.querySelector('#stageFields .piece-row[data-piece="' + piece.id + '"]');
    if (row) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function onPieceMoved(index, x, z) {
    var piece = biomePiecesList()[index];
    if (!piece) return;
    piece.x = x; piece.z = z;
    var path = 'biomes.' + A.ui.biome + '.setPieces[' + index + ']';
    afterEdit(path + '.x');
    [path + '.x', path + '.z'].forEach(function (p) {
      var f = document.querySelector('.field[data-path="' + p + '"]');
      if (f && f._sync) f._sync();
    });
    var pos = document.querySelector('#stageFields .piece-row[data-piece="' + piece.id + '"] .piece-pos');
    if (pos) pos.textContent = 'x ' + fmt(x, 0.1) + ' · z ' + fmt(z, 0.1);
  }

  // ------------------------------------------------------------------ validation display

  function validate() {
    A.issues = E.validateFoliageConfig(A.work).issues;
    renderIssues();
  }

  function currentIssues() { return A.serverIssues || A.issues; }

  function issueMatches(issuePath, fieldPath) {
    return issuePath === fieldPath || issuePath.indexOf(fieldPath + '.') === 0 || issuePath.indexOf(fieldPath + '[') === 0;
  }

  function renderIssues() {
    var issues = currentIssues();
    var fields = document.querySelectorAll('[data-path]');
    fields.forEach(function (f) {
      var p = f.dataset.path;
      // a field shows issues for its own path; containers only for issues no nested field claims
      var mine = issues.filter(function (i) {
        if (!issueMatches(i.path, p)) return false;
        var nested = f.querySelectorAll('[data-path]');
        for (var k = 0; k < nested.length; k++) if (issueMatches(i.path, nested[k].dataset.path)) return false;
        return true;
      });
      var hasErr = mine.some(function (i) { return i.severity === 'error'; });
      f.classList.toggle('has-error', hasErr);
      f.classList.toggle('has-warning', !hasErr && mine.length > 0);
      var msg = null;
      for (var c = 0; c < f.children.length; c++) if (f.children[c].classList.contains('field-msg')) msg = f.children[c];
      if (msg) {
        msg.textContent = mine.map(function (i) {
          var rel = i.path.slice(p.length).replace(/^\./, '');
          return (rel ? rel + ': ' : '') + i.message;
        }).join(' · ');
      }
    });
    // band tab dots & panel badges
    var biomePrefix = 'biomes.' + A.ui.biome + '.';
    document.querySelectorAll('.band-tab').forEach(function (t) {
      var p = biomePrefix + t.dataset.band;
      var errs = issues.filter(function (i) { return issueMatches(i.path, p); });
      t.classList.toggle('has-error', errs.some(function (i) { return i.severity === 'error'; }));
      t.classList.toggle('has-warning', errs.length > 0 && !errs.some(function (i) { return i.severity === 'error'; }));
    });
    [['windPanel', /^(wind|interaction|variation|cardTilt|bend)/], ['epochPanel', new RegExp('^epochLooks\\.' + escapeRe(A.ui.epoch) + '\\b')], ['layersPanel', new RegExp('^biomes\\.' + escapeRe(A.ui.biome) + '\\.(?!floor|setPieces)')], ['stagePanel', new RegExp('^biomes\\.' + escapeRe(A.ui.biome) + '\\.(floor|setPieces)')]].forEach(function (pair) {
      var n = issues.filter(function (i) { return i.severity === 'error' && pair[1].test(i.path); }).length;
      $(pair[0]).classList.toggle('has-error', n > 0);
    });
    if (objectsMode()) return;
    // list
    var list = $('validationList');
    list.innerHTML = '';
    var errors = issues.filter(function (i) { return i.severity === 'error'; });
    var warnings = issues.filter(function (i) { return i.severity !== 'error'; });
    $('validationTitle').textContent = A.serverIssues ? 'Save rejected by server' : 'Validation';
    $('validationPanel').classList.toggle('server', !!A.serverIssues);
    $('validationPanel').classList.toggle('ok', issues.length === 0);
    $('validationCounts').textContent = issues.length === 0 ? '✓ foliage.json is valid' :
      errors.length + ' error' + (errors.length === 1 ? '' : 's') + ' · ' + warnings.length + ' warning' + (warnings.length === 1 ? '' : 's');
    errors.concat(warnings).slice(0, 80).forEach(function (i) {
      var li = el('li', i.severity);
      li.appendChild(el('span', 'sev', i.severity === 'error' ? '✖' : '⚠'));
      li.appendChild(el('code', null, i.path || '(root)'));
      li.appendChild(el('span', 'msg', i.message));
      li.title = 'Show this field';
      li.addEventListener('click', function () { reveal(i.path); });
      list.appendChild(li);
    });
    var saveBtn = $('saveBtn');
    saveBtn.classList.toggle('warn', errors.length > 0);
    saveBtn.textContent = errors.length > 0 ? 'Save Foliage (' + errors.length + ' error' + (errors.length === 1 ? '' : 's') + ')' : 'Save Foliage';
  }

  function escapeRe(s) { return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  /** Navigates the editor to the control for `path` (switching biome / epoch / band as needed). */
  function reveal(path) {
    var keys = E.parsePath(path);
    var viewChanged = false;
    if (keys[0] === 'epochLooks' && typeof keys[1] === 'string' && A.epochs.indexOf(keys[1]) >= 0 && keys[1] !== A.ui.epoch) {
      A.ui.epoch = keys[1]; $('epochSelect').value = keys[1]; viewChanged = true;
    }
    if (keys[0] === 'biomes' && typeof keys[1] === 'string' && A.biomes.indexOf(keys[1]) >= 0) {
      if (keys[1] !== A.ui.biome) { A.ui.biome = keys[1]; $('biomeSelect').value = keys[1]; viewChanged = true; }
      if (typeof keys[2] === 'string' && LAYERS.indexOf(keys[2]) >= 0 && keys[2] !== A.ui.band) { A.ui.band = keys[2]; viewChanged = true; }
      if (keys[2] === 'setPieces' && typeof keys[3] === 'number') {
        var bp = A.work.biomes[keys[1]] && A.work.biomes[keys[1]].setPieces;
        var rp = bp && bp[keys[3]];
        if (rp && A.ui.piece !== rp.id) { A.ui.piece = rp.id; viewChanged = true; }
        $('stagePanel').open = true;
      }
      if (keys[2] === 'floor') $('stagePanel').open = true;
    }
    if (keys[0] === 'cutouts' && typeof keys[1] === 'number') {
      var cut = A.work.cutouts && A.work.cutouts[keys[1]];
      var loc = cut && findCutoutUse(cut.id);
      if (loc) {
        if (loc.biome !== A.ui.biome) { A.ui.biome = loc.biome; $('biomeSelect').value = loc.biome; }
        A.ui.band = loc.band;
        A.ui.expanded[cut.id] = true;
        viewChanged = true;
      }
    }
    if (viewChanged) { saveUi(); applyView(); }
    // longest data-path that prefixes the issue path
    var best = null;
    document.querySelectorAll('[data-path]').forEach(function (f) {
      if (issueMatches(path, f.dataset.path) && (!best || f.dataset.path.length > best.dataset.path.length)) best = f;
    });
    if (!best) return;
    var details = best.closest('details');
    while (details) { details.open = true; details = details.parentElement && details.parentElement.closest('details'); }
    best.scrollIntoView({ block: 'center', behavior: 'smooth' });
    best.classList.remove('flash'); void best.offsetWidth; best.classList.add('flash');
    var input = best.querySelector('input, select');
    if (input) input.focus({ preventScroll: true });
  }

  function findCutoutUse(cutoutId) {
    var order = [A.ui.biome].concat(A.biomes.filter(function (b) { return b !== A.ui.biome; }));
    for (var i = 0; i < order.length; i++) {
      var biome = A.work.biomes && A.work.biomes[order[i]];
      if (!biome) continue;
      var bands = [A.ui.band].concat(LAYERS.filter(function (l) { return l !== A.ui.band; }));
      for (var k = 0; k < bands.length; k++) {
        var band = biome[bands[k]];
        if (band && Array.isArray(band.cutouts) && band.cutouts.some(function (e) { return e.id === cutoutId; })) return { biome: order[i], band: bands[k] };
      }
    }
    return null;
  }

  // ------------------------------------------------------------------ preview feedback

  var lastStats = 0;
  function onFrame(stats) {
    if (objectsMode()) return;
    var now = performance.now();
    if (now - lastStats < 400) return;
    lastStats = now;
    var itemLine = window.StageItems && window.StageItems.statusLine ? window.StageItems.statusLine(stats) : null;
    if (itemLine) { $('statusLine').textContent = itemLine; return; }
    var per = stats.perLayer;
    $('statusLine').textContent = A.ui.biome + ' · ' + A.ui.epoch + ' · seed ' + A.ui.seed + ' — ' + stats.total + ' cutouts (' +
      LAYERS.map(function (l) { return LAYER_LABEL[l].toLowerCase() + ' ' + per[l]; }).join(' · ') + ') · ' + stats.fps + ' fps · ' + stats.frameMs + ' ms/frame';
    document.querySelectorAll('.band-tab').forEach(function (t) {
      var c = t.querySelector('.tab-count');
      if (c) c.textContent = per[t.dataset.band] ? String(per[t.dataset.band]) : '';
    });
    document.querySelectorAll('#bandEditor .ct-row-wrap').forEach(function (row) {
      var c = row.querySelector('.ct-count');
      if (c) c.textContent = String(stats.perCutout[A.ui.band + ':' + row.dataset.cutout] || 0);
    });
  }

  function onPick(inst) {
    A.ui.band = inst.layer;
    saveUi();
    $('layersPanel').open = true;
    renderBandTabs(); renderBand(); renderIssues();
    var row = document.querySelector('#bandEditor .ct-row-wrap[data-cutout="' + inst.cutoutId + '"]');
    if (row) {
      row.scrollIntoView({ block: 'center', behavior: 'smooth' });
      row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash');
    }
    preview.setHighlight(inst.cutoutId);
    setTimeout(function () { preview.setHighlight(null); }, 1400);
    status('Picked ' + inst.cutoutId + ' (' + inst.layer + ' band' + (inst.parentId ? ', satellite' : '') + ', height ' + inst.height.toFixed(2) + ', ' + inst.cards + ' card' + (inst.cards === 1 ? '' : 's') + ')');
  }

  var statusTimer = 0;
  function status(text) {
    var s = $('statusLine');
    s.textContent = text;
    s.classList.add('note');
    lastStats = performance.now() + 2500;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(function () { s.classList.remove('note'); }, 2500);
  }

  // ------------------------------------------------------------------ props bar

  function renderPropsBar() {
    var bar = $('propsBar');
    bar.innerHTML = '';
    var props = A.ui.props || [];
    bar.hidden = props.length === 0;
    if (!props.length) return;
    bar.appendChild(el('span', 'tb-label', 'Placed sprites'));
    props.forEach(function (p) {
      var chip = el('span', 'prop-chip');
      var def = A.catalog && findCatalog(p.defId);
      chip.appendChild(el('b', null, def ? def.label : p.defId));
      var sc = el('input', 'num'); sc.type = 'number'; sc.step = 0.1; sc.min = 0.1; sc.value = String(p.scale || 1); sc.title = 'Scale';
      sc.addEventListener('input', function () { var v = Number(sc.value); if (v > 0) { p.scale = v; preview.setProps(A.ui.props); saveUi(); } });
      var flip = el('button', 'ghost small', '⇋'); flip.type = 'button'; flip.title = 'Flip';
      flip.addEventListener('click', function () { p.flipped = !p.flipped; preview.setProps(A.ui.props); saveUi(); });
      var x = el('button', 'ct-remove', '×'); x.type = 'button'; x.title = 'Remove';
      x.addEventListener('click', function () { preview.removeProp(p.uid); });
      chip.addEventListener('mouseenter', function () { preview.selectProp(p.uid); });
      chip.appendChild(el('span', 'muted', 'scale')); chip.appendChild(sc); chip.appendChild(flip); chip.appendChild(x);
      bar.appendChild(chip);
    });
  }

  function findCatalog(defId) {
    if (!A.catalog) return null;
    var s = (A.catalog.sprites || []).find(function (x) { return x.id === defId; });
    // world objects (wo:<id>) are registered with the preview by ui/objects.js
    return s || preview.debugState().catalog[defId] || null;
  }

  // ------------------------------------------------------------------ view / load / save

  function applyView() {
    preview.setView({ biome: A.ui.biome, epoch: A.ui.epoch, seed: A.ui.seed });
    items('onView', { biome: A.ui.biome, epoch: A.ui.epoch, seed: A.ui.seed });
    renderEpoch();
    renderLayers();
    renderStageSet();
    renderIssues();
  }

  function renderAll() {
    renderWind();
    applyView();
    updateDirty();
  }

  function fillSelect(sel, values, current) {
    sel.innerHTML = '';
    values.forEach(function (v) { sel.add(new Option(v, v)); });
    if (values.indexOf(current) >= 0) sel.value = current;
  }

  async function loadFoliage() {
    var res = await fetch('/api/foliage?scope=playground');
    var data = await res.json();
    if (!res.ok) { status(data.error || 'Could not load foliage.json'); return; }
    A.baseline = data.foliage;
    A.work = clone(data.foliage);
    A.biomes = data.biomes;
    A.epochs = data.epochs;
    A.source = data.source;
    A.hasPlayground = data.hasPlayground;
    var restored = false, discarded = false;
    try {
      var draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
      if (draft && draft.base === JSON.stringify(A.baseline) && draft.work) { A.work = draft.work; restored = true; }
      else if (draft) { sessionStorage.removeItem(DRAFT_KEY); discarded = true; }
    } catch (err) { /* ignore */ }
    if (A.biomes.indexOf(A.ui.biome) < 0) A.ui.biome = A.biomes[0] || '';
    if (A.epochs.indexOf(A.ui.epoch) < 0) A.ui.epoch = A.epochs[0] || '';
    if (LAYERS.indexOf(A.ui.band) < 0) A.ui.band = 'back';
    fillSelect($('biomeSelect'), A.biomes, A.ui.biome);
    fillSelect($('epochSelect'), A.epochs, A.ui.epoch);
    $('seedInput').value = A.ui.seed;
    updateSourceChip();
    preview.setConfig(A.work, 'all');
    A.issues = E.validateFoliageConfig(A.work).issues;
    renderAll();
    status(restored ? 'Restored unsaved edits from before the reload.' :
      discarded ? 'foliage.json changed on disk, so unsaved edits from before the reload were discarded.' :
      'Loaded foliage.json (' + (A.source === 'playground' ? 'playground over master' : 'master') + ') — ' + A.biomes.length + ' biomes, ' + A.epochs.length + ' epochs, ' + data.cutoutIds.length + ' cutouts.');
  }

  function updateSourceChip() {
    var chip = $('sourceChip');
    chip.textContent = A.source === 'playground' ? 'playground' : 'master';
    chip.title = A.source === 'playground' ? 'Loaded data/playground/stage/foliage.json merged over master' : 'Loaded master foliage.json (no playground edits yet) — Save writes a playground copy';
    chip.className = 'chip foliage-only ' + (A.source === 'playground' ? 'pg' : 'master');
  }

  async function save() {
    if (!A.work || A.saving || !isDirty()) return;
    A.saving = true;
    updateDirty();
    $('saveBtn').textContent = 'Saving…';
    try {
      var res = await fetch('/api/foliage?target=playground', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(A.work),
      });
      var out = await res.json().catch(function () { return { ok: false, error: 'Invalid server response' }; });
      if (res.ok && out.ok) {
        A.baseline = clone(A.work);
        A.serverIssues = null;
        A.source = 'playground';
        A.hasPlayground = true;
        updateSourceChip();
        try { sessionStorage.removeItem(DRAFT_KEY); } catch (err) { /* ignore */ }
        status('Saved to ' + out.savedPath.replace(/^.*?(data[\\/])/, '$1') + (out.warnings && out.warnings.length ? ' (' + out.warnings.length + ' warning' + (out.warnings.length === 1 ? '' : 's') + ')' : ''));
      } else {
        A.serverIssues = out.issues && out.issues.length ? out.issues : [{ path: '', message: out.error || 'Save failed', severity: 'error' }];
        var firstErr = A.serverIssues.find(function (i) { return i.severity === 'error'; });
        status('Save rejected — ' + (out.error || 'validation failed') + '. Fix the highlighted fields.');
        if (firstErr) reveal(firstErr.path);
      }
    } catch (err) {
      status('Save failed: ' + err.message);
    } finally {
      A.saving = false;
      renderIssues();
      updateDirty();
    }
  }

  function revert() {
    if (!A.baseline || !isDirty()) return;
    A.work = clone(A.baseline);
    A.serverIssues = null;
    try { sessionStorage.removeItem(DRAFT_KEY); } catch (err) { /* ignore */ }
    preview.setConfig(A.work, 'all');
    A.issues = E.validateFoliageConfig(A.work).issues;
    renderAll();
    status('Reverted to the last saved foliage.json.');
  }

  // ------------------------------------------------------------------ toolbar

  function initToolbar() {
    var seg = $('layerToggles');
    LAYERS.forEach(function (l) {
      var b = el('button', 'seg-btn' + (A.ui.layers[l] !== false ? ' on' : ''), LAYER_LABEL[l]);
      b.type = 'button'; b.dataset.layer = l;
      b.title = 'Show / hide the ' + l + ' band';
      b.addEventListener('click', function () {
        A.ui.layers[l] = A.ui.layers[l] === false;
        b.classList.toggle('on', A.ui.layers[l] !== false);
        preview.setOptions({ layers: A.ui.layers });
        saveUi();
      });
      seg.appendChild(b);
    });
    var wind = $('windToggle');
    function syncWind() { wind.classList.toggle('on', A.ui.windOn); wind.innerHTML = A.ui.windOn ? '&#9646;&#9646; Wind' : '&#9654; Wind'; }
    syncWind();
    wind.addEventListener('click', function () { A.ui.windOn = !A.ui.windOn; syncWind(); preview.setOptions({ windOn: A.ui.windOn }); saveUi(); });
    [['zonesToggle', 'showZones'], ['keepClearToggle', 'keepClear'], ['castToggle', 'showCast']].forEach(function (pair) {
      var cb = $(pair[0]);
      cb.checked = A.ui[pair[1]] !== false;
      cb.addEventListener('change', function () { A.ui[pair[1]] = cb.checked; var o = {}; o[pair[1]] = cb.checked; preview.setOptions(o); saveUi(); });
    });
    var ec = $('enemyCount');
    ec.value = String(A.ui.enemyCount || 1);
    ec.addEventListener('change', function () { A.ui.enemyCount = Number(ec.value); preview.setOptions({ enemyCount: A.ui.enemyCount }); saveUi(); renderEnemyPickers(); });
    if (!Array.isArray(A.ui.enemyCast)) A.ui.enemyCast = [];
    preview.setOptions({ layers: A.ui.layers, windOn: A.ui.windOn, showZones: A.ui.showZones, keepClear: A.ui.keepClear, showCast: A.ui.showCast, enemyCount: A.ui.enemyCount, enemyCast: A.ui.enemyCast });
    preview.setProps(A.ui.props);

    $('placeBtn').addEventListener('click', function () {
      var v = $('propSelect').value;
      if (!v) return;
      preview.startPlacing($('placeBtn').classList.contains('on') ? null : v);
    });
    $('biomeSelect').addEventListener('change', function () { A.ui.biome = $('biomeSelect').value; saveUi(); applyView(); });
    $('epochSelect').addEventListener('change', function () { A.ui.epoch = $('epochSelect').value; saveUi(); applyView(); scheduleThumbs(); });
    $('seedInput').addEventListener('input', function () { A.ui.seed = $('seedInput').value || 'SEED_1'; saveUi(); preview.setView({ seed: A.ui.seed }); items('onView', { biome: A.ui.biome, epoch: A.ui.epoch, seed: A.ui.seed }); });
    $('reseedBtn').addEventListener('click', function () {
      A.ui.seed = 'SEED_' + Math.random().toString(36).slice(2, 7).toUpperCase();
      $('seedInput').value = A.ui.seed; saveUi(); preview.setView({ seed: A.ui.seed }); items('onView', { biome: A.ui.biome, epoch: A.ui.epoch, seed: A.ui.seed });
    });
    $('saveBtn').addEventListener('click', save);
    $('revertBtn').addEventListener('click', revert);
    window.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        if (typeof objectsMode === 'function' && objectsMode()) return;
        e.preventDefault();
        if (window.StageItems && window.StageItems.mode && window.StageItems.mode() === 'items') window.StageItems.save();
        else save();
      }
    });
  }

  /**
   * One picker per enemy slot: the arena's opponents first (default: they take turns, as in
   * Combat Studio), then every puppet / enemy sprite in the library.
   */
  function renderEnemyPickers() {
    var box = $('enemyPickers');
    box.innerHTML = '';
    if (!A.catalog) return;
    var opps = (A.catalog.cast && A.catalog.cast.opponents) || [];
    var sprites = (A.catalog.sprites || []).filter(function (s) { return s.group !== 'Items'; });
    for (var i = 0; i < (A.ui.enemyCount || 1); i++) {
      (function (slot) {
        var sel = el('select', 'enemy-pick');
        sel.dataset.slot = String(slot);
        sel.title = 'Enemy ' + (slot + 1);
        var arena = document.createElement('optgroup');
        arena.label = 'Arena opponents';
        opps.forEach(function (o) { arena.appendChild(new Option(o.label, 'cast:' + o.id)); });
        sel.appendChild(arena);
        var lib = document.createElement('optgroup');
        lib.label = 'Puppets & sprites';
        sprites.forEach(function (s2) { lib.appendChild(new Option(s2.label, s2.id)); });
        sel.appendChild(lib);
        var fallback = opps.length ? 'cast:' + opps[slot % opps.length].id : '';
        sel.value = A.ui.enemyCast[slot] || fallback;
        if (!sel.value) sel.value = fallback;
        sel.addEventListener('change', function () {
          A.ui.enemyCast[slot] = sel.value;
          preview.setOptions({ enemyCast: A.ui.enemyCast.slice() });
          saveUi();
        });
        var lbl = el('label', 'tb-label', 'E' + (slot + 1));
        lbl.appendChild(sel);
        box.appendChild(lbl);
      })(i);
    }
  }

  async function loadCatalog() {
    try {
      var res = await fetch('/api/stage-props');
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || 'failed');
      A.catalog = data;
      preview.setCatalog(data);
      renderEnemyPickers();
      var sel = $('propSelect');
      sel.innerHTML = '';
      var groups = {};
      (data.sprites || []).forEach(function (s) { (groups[s.group] = groups[s.group] || []).push(s); });
      Object.keys(groups).forEach(function (g) {
        var og = document.createElement('optgroup');
        og.label = g;
        groups[g].forEach(function (s) { og.appendChild(new Option(s.label, s.id)); });
        sel.appendChild(og);
      });
      renderPropsBar();
    } catch (err) {
      $('propSelect').innerHTML = '<option value="">No sprites</option>';
    }
    try {
      var cr = await fetch('/api/cutouts?scope=playground');
      var cd = await cr.json();
      A.cutoutInfo = cd.cutouts || [];
      preview.setCutoutArt(A.cutoutInfo);
    } catch (err) { /* optional */ }
  }

  fetch('/api/health')
    .then(function (r) { return r.json(); })
    .then(function (h) {
      var badge = $('hotReloadBadge');
      if (h.ok && badge) { badge.textContent = 'Hot Reload: Active'; badge.classList.add('ok'); }
    })
    .catch(function () { /* ignore */ });

  initToolbar();
  var readyPromise = loadFoliage().then(loadCatalog);

  /** Switches the biome from outside (the Items controller follows a town layout's biome). */
  function setBiome(biome) {
    if (!biome || A.biomes.indexOf(biome) < 0 || biome === A.ui.biome) return;
    A.ui.biome = biome;
    $('biomeSelect').value = biome;
    saveUi();
    applyView();
  }

  // test / debugging hook (also the Items & Objects controllers' handle on the page)
  window.__stageStudio = {
    state: A, preview: preview, reveal: reveal, save: save, revert: revert,
    renderIssues: typeof renderIssues === 'function' ? renderIssues : undefined,
    status: status, setBiome: setBiome,
    applyView: typeof applyView === 'function' ? applyView : undefined,
    renderPropsBar: typeof renderPropsBar === 'function' ? renderPropsBar : undefined,
    saveUi: typeof saveUi === 'function' ? saveUi : undefined,
    ready: readyPromise,
  };
})();
