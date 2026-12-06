/*
 * Stage Creator — catalogue editor (window.CatalogueEditor).
 *
 * Edits the shared stage-definitions.json: grid & movement, terrain, overlay items, object types,
 * special-object keys, hot-spot types (with their parameters) and connector types (with their rules).
 * Works on a copy; Save PUTs it (server validates, refuses to drop entries stages still use, and reports
 * which stages would gain errors).
 */
(function () {
  'use strict';
  var SM = window.StageModel;

  var TABS = [
    { id: 'grid', label: 'Grid & movement' },
    { id: 'foliage', label: 'Foliage' },
    { id: 'terrain', label: 'Terrain' },
    { id: 'overlay', label: 'Overlay items' },
    { id: 'objects', label: 'Objects' },
    { id: 'specialObjects', label: '★ Special objects' },
    { id: 'hotspotTypes', label: 'Hot-spot types' },
    { id: 'connectorTypes', label: 'Connector types' },
    { id: 'townBuildings', label: '🏘 Town buildings' },
  ];
  var PARAM_TYPES = ['int', 'number', 'string', 'bool', 'enum', 'ref'];
  var REF_LISTS = ['factions', 'events', 'npcs', 'cards', 'biomes', 'epochs', 'monuments'];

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
    e.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    return e;
  }
  function text(obj, key, opts) {
    var o = opts || {};
    var i = h('input', { class: 'text' + (o.mono ? ' mono' : ''), value: obj[key] == null ? '' : String(obj[key]), placeholder: o.placeholder || '', spellcheck: false, readOnly: !!o.readOnly });
    if (o.width) i.style.width = o.width;
    i.addEventListener('input', function () {
      if (o.optional && i.value === '') delete obj[key];
      else obj[key] = i.value;
      if (o.onInput) o.onInput(i.value);
    });
    return i;
  }
  function num(obj, key, opts) {
    var o = opts || {};
    var i = h('input', { class: 'num', type: 'number', value: obj[key] == null ? '' : String(obj[key]), placeholder: o.placeholder || '', step: o.step || '1' });
    if (o.min !== undefined) i.min = String(o.min);
    i.addEventListener('input', function () {
      if (i.value === '') {
        if (o.optional) {
          delete obj[key];
          if (o.onInput) o.onInput();
        }
        return;
      }
      var v = Number(i.value);
      if (isFinite(v)) obj[key] = o.int === false ? v : Math.round(v);
      if (o.onInput) o.onInput();
    });
    return i;
  }
  function bool(obj, key, label, opts) {
    var o = opts || {};
    var i = h('input', { type: 'checkbox' });
    i.checked = !!obj[key];
    i.addEventListener('change', function () {
      if (o.omitFalse && !i.checked) delete obj[key];
      else obj[key] = i.checked;
    });
    return label ? h('label', { class: 'check', title: o.tip || '' }, [i, label]) : i;
  }
  function color(obj, key) {
    var i = h('input', { type: 'color', value: /^#[0-9a-fA-F]{6}$/.test(obj[key] || '') ? obj[key] : '#888888' });
    i.addEventListener('input', function () { obj[key] = i.value.toUpperCase(); });
    return i;
  }
  function select(obj, key, values, opts) {
    var o = opts || {};
    var s = h('select', {}, (o.empty ? [h('option', { value: '', text: o.empty })] : []).concat(values.map(function (v) { return h('option', { value: v, text: v }); })));
    s.value = obj[key] == null ? '' : String(obj[key]);
    s.addEventListener('change', function () {
      if (s.value === '' && o.empty) delete obj[key];
      else obj[key] = s.value;
      if (o.onChange) o.onChange(s.value);
    });
    return s;
  }

  var S = null; // editor state while open

  function ensureDialog() {
    var dlg = document.getElementById('catalogueDialog');
    if (dlg) return dlg;
    dlg = h('dialog', { id: 'catalogueDialog', class: 'wide' }, [
      h('div', { class: 'cat-shell' }, [
        h('div', { class: 'cat-head' }, [
          h('h3', { text: 'Catalogue' }),
          h('span', { class: 'note', text: 'stage-definitions.json — shared by every stage. Ids of saved entries are fixed (stages reference them); labels, colours and rules can change.' }),
        ]),
        h('div', { class: 'seg cat-tabs', id: 'catTabs' }),
        h('div', { class: 'cat-body', id: 'catBody' }),
        h('div', { class: 'dialog-error', id: 'catError', hidden: true }),
        h('div', { class: 'dialog-actions' }, [
          h('span', { class: 'note', id: 'catNote' }),
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'ghost', id: 'catCancel', text: 'Cancel', onclick: function () { dlg.close(); } }),
          h('button', { type: 'button', id: 'catSave', text: 'Save catalogue', onclick: save }),
        ]),
      ]),
    ]);
    document.body.appendChild(dlg);
    return dlg;
  }

  function usedBy(group, id) {
    var u = S.usage && S.usage[group] ? S.usage[group][id] : null;
    return u || [];
  }
  function isNew(group, d) {
    return S.newRows.indexOf(d) >= 0;
  }

  function renderTabs() {
    var tabs = document.getElementById('catTabs');
    tabs.innerHTML = '';
    TABS.forEach(function (t) {
      var n = t.id === 'grid' || t.id === 'foliage' ? '' : ' (' + (S.defs[t.id] || []).length + ')';
      tabs.appendChild(h('button', { type: 'button', class: 'seg-btn' + (S.tab === t.id ? ' on' : ''), onclick: function () { S.tab = t.id; renderTabs(); renderBody(); } }, [t.label + n]));
    });
  }

  function usedCell(group, id) {
    var list = usedBy(group, id);
    var towns = list.filter(function (u) { return u.indexOf('town:') === 0; }).length;
    var stages = list.length - towns;
    var parts = [];
    if (stages) parts.push(stages + ' stage' + (stages === 1 ? '' : 's'));
    if (towns) parts.push(towns + ' town' + (towns === 1 ? '' : 's'));
    return h('td', { class: 'used', title: list.length ? 'Used by: ' + list.join(', ') : 'Not used by any stage or town' }, [parts.length ? parts.join(' · ') : '—']);
  }
  function delCell(group, d, keyField) {
    var id = d[keyField];
    var used = usedBy(group, id).length > 0 && !isNew(group, d);
    return h('td', {}, [h('button', {
      type: 'button', class: 'ghost small danger', text: '✕', disabled: used,
      title: used ? 'In use — remove it from the stages / towns first' : 'Remove',
      onclick: function () {
        S.defs[group] = S.defs[group].filter(function (x) { return x !== d; });
        renderTabs();
        renderBody();
      },
    })]);
  }
  function idCell(group, d, keyField) {
    var fresh = isNew(group, d);
    return h('td', {}, [text(d, keyField, { mono: true, readOnly: !fresh, placeholder: 'new_id', width: '130px' })]);
  }

  /** Optional side-view size (w × h bricks) of a special object, used when it stands in a 2D town. */
  function sideViewCell(x) {
    var sv = { w: x.sideView ? x.sideView.w : undefined, h: x.sideView ? x.sideView.h : undefined };
    var sync = function () {
      if (sv.w > 0 && sv.h > 0) x.sideView = { w: sv.w, h: sv.h };
      else delete x.sideView;
    };
    return h('td', { class: 'nowrap', title: 'Set both to let the monument stand in 2D town layouts' }, [num(sv, 'w', { min: 1, optional: true, onInput: sync, placeholder: '—' }), ' × ', num(sv, 'h', { min: 1, optional: true, onInput: sync, placeholder: '—' })]);
  }

  function table(headers, rows) {
    return h('table', { class: 'cat-table' }, [
      h('thead', {}, [h('tr', {}, headers.map(function (t) { return h('th', { text: t }); }))]),
      h('tbody', {}, rows),
    ]);
  }

  function addButton(group, label, make) {
    return h('button', { type: 'button', class: 'ghost small', onclick: function () {
      var d = make();
      S.defs[group].push(d);
      S.newRows.push(d);
      renderTabs();
      renderBody();
      var inputs = document.querySelectorAll('#catBody tbody tr:last-child input.text');
      if (inputs[0]) inputs[0].focus();
    } }, ['+ ' + label]);
  }

  function renderBody() {
    var body = document.getElementById('catBody');
    body.innerHTML = '';
    var d = S.defs;
    if (S.tab === 'grid') {
      var g = d.grid;
      var t = d.traversal;
      var maxH = h('span', { class: 'unit' });
      var upd = function () { maxH.textContent = '= max ' + (g.bricksPerStory * g.maxStories) + ' bricks tall'; };
      upd();
      body.appendChild(h('div', { class: 'fields cat-grid' }, [
        h('div', { class: 'field-label', text: 'Brick scale' }),
        h('div', { class: 'row' }, [h('label', { text: 'Brick size' }), num(g, 'brickPx', { min: 1 }), h('span', { class: 'unit', text: 'px in game (bricks are cubes)' })]),
        h('div', { class: 'row' }, [h('label', { text: 'Story' }), num(g, 'bricksPerStory', { min: 1, onInput: upd }), h('span', { class: 'unit', text: 'bricks per story' })]),
        h('div', { class: 'row' }, [h('label', { text: 'Max stories' }), num(g, 'maxStories', { min: 1, onInput: upd }), maxH]),
        h('div', { class: 'row' }, [h('label', { text: 'Stage size' }), num(g, 'minSize', { min: 1 }), h('span', { text: 'to' }), num(g, 'maxSize', { min: 1 }), h('span', { class: 'unit', text: 'bricks per side' })]),
        h('div', { class: 'divider' }),
        h('div', { class: 'field-label', text: 'Movement without a connector (stages can override)' }),
        h('div', { class: 'row' }, [h('label', { text: 'Jump up' }), num(t, 'maxJumpUp', { min: 0 }), h('span', { class: 'unit', text: 'bricks' })]),
        h('div', { class: 'row' }, [h('label', { text: 'Drop down' }), num(t, 'maxDropDown', { min: 0 }), h('span', { class: 'unit', text: 'bricks' })]),
      ]));
      return;
    }
    if (S.tab === 'foliage') {
      if (!d.foliage) d.foliage = SM.resolveFoliage(d);
      var f = d.foliage;
      var rows = Object.keys(f.densities).map(function (lv) {
        var pct = h('input', { class: 'num', type: 'number', min: '0', max: '100', value: String(Math.round(f.densities[lv] * 100)) });
        pct.addEventListener('input', function () { var v = Number(pct.value); if (isFinite(v)) f.densities[lv] = Math.max(0, Math.min(100, v)) / 100; });
        return h('div', { class: 'row' }, [h('label', { text: lv }), pct, h('span', { class: 'unit', text: '% of free cells get random foliage' })]);
      });
      var mixRows = Object.keys(f.mixes).map(function (k) {
        var inp = h('input', { class: 'text mono', value: f.mixes[k].join(', '), style: 'width:360px' });
        inp.addEventListener('input', function () { f.mixes[k] = inp.value.split(',').map(function (x) { return x.trim(); }).filter(Boolean); });
        return h('div', { class: 'row' }, [h('label', { text: k }), inp]);
      });
      body.appendChild(h('div', { class: 'fields cat-grid' }, [
        h('div', { class: 'note', text: 'Foliage zones (the Foliage hot-spot type) tell the world builder how much random foliage to scatter. Cells outside every zone use the default level.' }),
        h('div', { class: 'field-label', text: 'Levels' }),
      ].concat(rows, [
        h('div', { class: 'row' }, [h('label', { text: 'Default' }), select(f, 'defaultDensity', Object.keys(f.densities)), h('span', { class: 'unit', text: 'outside foliage zones' })]),
        h('div', { class: 'field-label', text: 'Mixes (overlay item ids)' }),
      ], mixRows)));
      return;
    }
    if (S.tab === 'terrain') {
      body.appendChild(table(['Colour', 'Id', 'Label', 'Walkable', 'Liquid', 'Used', ''], d.terrain.map(function (x) {
        return h('tr', {}, [h('td', {}, [color(x, 'color')]), idCell('terrain', x, 'id'), h('td', {}, [text(x, 'label')]),
          h('td', {}, [bool(x, 'walkable')]), h('td', {}, [bool(x, 'liquid', null, { omitFalse: true })]), usedCell('terrain', x.id), delCell('terrain', x, 'id')]);
      })));
      body.appendChild(addButton('terrain', 'Terrain', function () { return { id: '', label: '', color: '#888888', walkable: true }; }));
      return;
    }
    if (S.tab === 'overlay') {
      body.appendChild(table(['Colour', 'Id', 'Label', 'Glyph', 'Height', 'Blocks movement', 'Used', ''], d.overlay.map(function (x) {
        return h('tr', {}, [h('td', {}, [color(x, 'color')]), idCell('overlay', x, 'id'), h('td', {}, [text(x, 'label')]),
          h('td', {}, [select(x, 'glyph', SM.overlayGlyphs(), { empty: '(dot)' })]), h('td', {}, [num(x, 'height', { min: 0, step: '0.1', int: false })]),
          h('td', {}, [bool(x, 'blocksMovement')]), usedCell('overlay', x.id), delCell('overlay', x, 'id')]);
      })));
      body.appendChild(addButton('overlay', 'Overlay item', function () { return { id: '', label: '', color: '#888888', blocksMovement: false, height: 0.5, glyph: 'bush' }; }));
      return;
    }
    if (S.tab === 'objects' || S.tab === 'specialObjects') {
      var special = S.tab === 'specialObjects';
      var key = special ? 'key' : 'id';
      var group = S.tab;
      if (special) body.appendChild(h('div', { class: 'note', text: 'Special objects are keyed here and custom-defined in the game (dialogue, behaviour). The export lists every key in use so the game team knows what to implement.' }));
      body.appendChild(table(['Colour', special ? 'Key' : 'Id', 'Label'].concat(special ? ['Notes for the game'] : []).concat(['Footprint', 'Height', 'Blocks']).concat(special ? ['Side view (towns)'] : []).concat(['Used', '']), d[group].map(function (x) {
        if (!x.footprint) x.footprint = { w: 1, d: 1 };
        return h('tr', {}, [h('td', {}, [color(x, 'color')]), idCell(group, x, key), h('td', {}, [text(x, 'label')])]
          .concat(special ? [h('td', {}, [text(x, 'description', { optional: true, width: '220px' })])] : [])
          .concat([
            h('td', { class: 'nowrap' }, [num(x.footprint, 'w', { min: 1 }), ' × ', num(x.footprint, 'd', { min: 1 })]),
            h('td', {}, [num(x, 'height', { min: 0, step: '1' })]),
            h('td', {}, [bool(x, 'blocksMovement')]),
          ]).concat(special ? [sideViewCell(x)] : []).concat([usedCell(group, x[key]), delCell(group, x, key)]));
      })));
      body.appendChild(addButton(group, special ? 'Special object' : 'Object type', function () {
        var o = { label: '', color: special ? '#A855F7' : '#999999', footprint: { w: 2, d: 2 }, height: 2, blocksMovement: true };
        o[key] = '';
        return o;
      }));
      return;
    }
    if (S.tab === 'townBuildings') {
      if (!Array.isArray(d.townBuildings)) d.townBuildings = [];
      body.appendChild(h('div', { class: 'note', text: 'Building facades for the 2D town layouts (/towns): size in bricks (wide × tall) and the door column. “Interior kind” hints which interior stage fits (tavern, inn, castle…).' }));
      body.appendChild(table(['Colour', 'Id', 'Label', 'Size (w × h)', 'Door', 'Interior kind', 'Used', ''], d.townBuildings.map(function (x) {
        return h('tr', {}, [h('td', {}, [color(x, 'color')]), idCell('townBuildings', x, 'id'), h('td', {}, [text(x, 'label')]),
          h('td', { class: 'nowrap' }, [num(x, 'w', { min: 1 }), ' × ', num(x, 'h', { min: 1 })]),
          h('td', {}, [num(x, 'door', { min: 0, optional: true })]),
          h('td', {}, [text(x, 'interiorKind', { optional: true, mono: true, width: '110px', placeholder: '(facade only)' })]),
          usedCell('townBuildings', x.id), delCell('townBuildings', x, 'id')]);
      })));
      body.appendChild(addButton('townBuildings', 'Town building', function () { return { id: '', label: '', color: '#A08060', w: 4, h: 4, door: 1 }; }));
      return;
    }
    if (S.tab === 'hotspotTypes') {
      d.hotspotTypes.forEach(function (x) {
        if (!x.params || typeof x.params !== 'object') x.params = {};
        var paramRows = Object.keys(x.params).map(function (pn) {
          var sp = x.params[pn];
          var extra = h('span', { class: 'row' });
          var fillExtra = function () {
            extra.innerHTML = '';
            if (sp.type === 'ref') extra.appendChild(select(sp, 'ref', REF_LISTS, { empty: '— list —' }));
            if (sp.type === 'enum') {
              var vals = h('input', { class: 'text', value: (sp.values || []).join(', '), placeholder: 'a, b, c' });
              vals.addEventListener('input', function () { sp.values = vals.value.split(',').map(function (v) { return v.trim(); }).filter(Boolean); });
              extra.appendChild(vals);
            }
            if (sp.type === 'int' || sp.type === 'number') {
              extra.appendChild(h('span', { class: 'unit', text: 'min' }));
              extra.appendChild(num(sp, 'min', { optional: true, int: sp.type === 'int' }));
              extra.appendChild(h('span', { class: 'unit', text: 'max' }));
              extra.appendChild(num(sp, 'max', { optional: true, int: sp.type === 'int' }));
              extra.appendChild(h('span', { class: 'unit', text: 'default' }));
              extra.appendChild(num(sp, 'default', { optional: true, int: sp.type === 'int' }));
            }
          };
          fillExtra();
          return h('div', { class: 'row param-row' }, [
            h('span', { class: 'mono pname', text: pn }),
            select(sp, 'type', PARAM_TYPES, { onChange: function () { delete sp.ref; delete sp.values; delete sp.min; delete sp.max; delete sp.default; fillExtra(); } }),
            extra,
            bool(sp, 'optional', 'optional', { omitFalse: true }),
            h('button', { type: 'button', class: 'ghost small danger', text: '✕', title: 'Remove parameter', onclick: function () { delete x.params[pn]; renderBody(); } }),
          ]);
        });
        var newName = h('input', { class: 'text mono', placeholder: 'newParam', style: 'width:120px' });
        var card = h('div', { class: 'cat-card' }, [
          h('div', { class: 'row' }, [color(x, 'color'), text(x, 'id', { mono: true, readOnly: !isNew('hotspotTypes', x), placeholder: 'new_id', width: '140px' }), text(x, 'label', { placeholder: 'Label' }),
            h('span', { class: 'used', title: usedBy('hotspotTypes', x.id).join(', ') || 'Not used', text: usedBy('hotspotTypes', x.id).length + ' stage(s)' })]),
          h('div', { class: 'row' }, [h('label', { text: 'Meaning' }), text(x, 'description', { optional: true, placeholder: 'What the world builder does with it' })]),
          h('div', { class: 'field-label', text: 'Parameters' }),
        ].concat(paramRows.length ? paramRows : [h('div', { class: 'note', text: 'No parameters.' })], [
          h('div', { class: 'row' }, [newName, h('button', { type: 'button', class: 'ghost small', text: '+ Parameter', onclick: function () {
            var n = newName.value.trim();
            if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(n) || x.params[n]) return;
            x.params[n] = { type: 'string', optional: true };
            renderBody();
          } }), h('span', { class: 'spacer' }), delCell('hotspotTypes', x, 'id').firstChild]),
        ]));
        body.appendChild(card);
      });
      body.appendChild(addButton('hotspotTypes', 'Hot-spot type', function () { return { id: '', label: '', color: '#38BDF8', description: '', params: {} }; }));
      return;
    }
    if (S.tab === 'connectorTypes') {
      body.appendChild(h('div', { class: 'note', text: 'Rules are checked when a connector is placed. Blank numbers = no limit. "Fill between" sets stepped heights on the cells between the landings (stairs, ramps).' }));
      body.appendChild(table(['Colour', 'Id', 'Label', 'Style', 'Rise min / max', '≤ per cell', 'Run min', 'Span max', 'Rules', 'Used', ''], d.connectorTypes.map(function (x) {
        return h('tr', {}, [
          h('td', {}, [color(x, 'color')]), idCell('connectorTypes', x, 'id'), h('td', {}, [text(x, 'label', { width: '110px' })]),
          h('td', {}, [select(x, 'style', SM.connectorStyles())]),
          h('td', { class: 'nowrap' }, [num(x, 'minRise', { optional: true, min: 0 }), ' / ', num(x, 'maxRise', { optional: true, min: 0 })]),
          h('td', {}, [num(x, 'maxRisePerCell', { optional: true, min: 0 })]),
          h('td', {}, [num(x, 'minRun', { optional: true, min: 0 })]),
          h('td', {}, [num(x, 'maxSpan', { optional: true, min: 0 })]),
          h('td', { class: 'rules' }, [
            bool(x, 'adjacentOnly', 'neighbours only', { omitFalse: true }), bool(x, 'sameLevel', 'level landings', { omitFalse: true }),
            bool(x, 'crossesGap', 'crosses a gap', { omitFalse: true }), bool(x, 'needsGround', 'needs ground', { omitFalse: true }),
            bool(x, 'fillBetween', 'fill between', { omitFalse: true }),
          ]),
          usedCell('connectorTypes', x.id), delCell('connectorTypes', x, 'id'),
        ]);
      })));
      body.appendChild(addButton('connectorTypes', 'Connector type', function () { return { id: '', label: '', color: '#A0703F', style: 'steps', minRise: 1 }; }));
    }
  }

  function showError(msg, issues) {
    var e = document.getElementById('catError');
    e.hidden = !msg;
    e.textContent = msg ? msg + (issues && issues.length ? '\n' + issues.slice(0, 12).map(function (i) { return '• ' + i.message; }).join('\n') : '') : '';
  }

  async function save() {
    showError('');
    // blank optional strings
    (S.defs.hotspotTypes || []).forEach(function (x) { if (x.description === '') delete x.description; });
    var local = SM.validateDefinitions(S.defs);
    if (!local.valid) return showError('Fix these first:', local.errors);
    var btn = document.getElementById('catSave');
    btn.disabled = true;
    var res = await fetch('/api/stage-definitions', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(S.defs) });
    var json = {};
    try { json = await res.json(); } catch (e) { /* empty */ }
    btn.disabled = false;
    if (!res.ok) return showError(json.error || 'Save failed (' + res.status + ')', json.issues);
    document.getElementById('catalogueDialog').close();
    S.ctx.onSaved(json);
  }

  async function open(ctx) {
    var dlg = ensureDialog();
    S = { ctx: ctx, defs: JSON.parse(JSON.stringify(ctx.defs)), tab: ctx.tab || S && S.tab || 'terrain', usage: null, newRows: [] };
    showError('');
    document.getElementById('catNote').textContent = 'Loading usage…';
    renderTabs();
    renderBody();
    dlg.showModal();
    try {
      var r = await fetch('/api/stage-definitions/usage');
      S.usage = (await r.json()).usage;
      document.getElementById('catNote').textContent = 'Entries used by a stage or town layout cannot be removed.';
    } catch (e) {
      document.getElementById('catNote').textContent = 'Could not load usage: ' + e;
    }
    renderBody();
  }

  window.CatalogueEditor = { open: open, state: function () { return S; } };
})();
