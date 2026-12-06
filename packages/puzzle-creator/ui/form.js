/* Puzzle Builder — form editor.
 *
 * window.PuzzleForm.create(root, hooks) -> form
 *   form.render(puzzle, ctx)     rebuild the form for a puzzle (the form edits that object in place)
 *   form.setIssues(issues)       refresh inline issue notes without rebuilding (keeps focus while typing)
 * hooks.onChange(puzzle, { structural })
 *   structural = true when the shape changed (add / remove / rename / select) and the form should be rebuilt;
 *   renames return a new puzzle object (references are rewritten by PuzzleEngine.renamePuzzleRef / renamePuzzleState).
 *
 * ctx: { abilities, items, epochs, biomes, setPieceTypes, elementKinds, animations }
 */
(function () {
  'use strict';

  var E = window.PuzzleEngine;
  var ID_RE = /^[a-z0-9_]+$/;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function list(v) { return v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]; }
  function uniqueId(base, taken) {
    var i = 1;
    while (taken.indexOf(base + '_' + i) >= 0) i++;
    return base + '_' + i;
  }
  function setOrDelete(obj, key, value) {
    if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) delete obj[key];
    else obj[key] = value;
  }
  function cleanEmpty(obj, key) {
    if (obj[key] && typeof obj[key] === 'object' && !Array.isArray(obj[key]) && Object.keys(obj[key]).length === 0) delete obj[key];
  }

  function create(root, hooks) {
    var F = { puzzle: null, ctx: null, open: { basics: true }, issues: [] };

    function emit(structural) {
      hooks.onChange(F.puzzle, { structural: !!structural });
      if (structural) render(F.puzzle, F.ctx);
    }
    function replace(next) {
      F.puzzle = next;
      emit(true);
    }

    // ---------------------------------------------------------------- field builders
    function row(label, control, hint) {
      var r = el('label', 'f-row');
      r.appendChild(el('span', 'f-label', label));
      r.appendChild(control);
      if (hint) r.appendChild(el('span', 'f-hint', hint));
      return r;
    }
    function text(label, value, onInput, opts) {
      opts = opts || {};
      var i = el(opts.multiline ? 'textarea' : 'input', 'f-input');
      if (!opts.multiline) i.type = 'text';
      i.value = value === undefined || value === null ? '' : String(value);
      if (opts.placeholder) i.placeholder = opts.placeholder;
      if (opts.path) i.dataset.path = opts.path;
      i.spellcheck = false;
      i.addEventListener('input', function () { onInput(i.value); emit(false); });
      return row(label, i, opts.hint);
    }
    function num(label, value, onInput, opts) {
      opts = opts || {};
      var i = el('input', 'f-input num');
      i.type = 'number';
      i.step = opts.step || 'any';
      if (opts.min !== undefined) i.min = opts.min;
      i.value = value === undefined || value === null ? '' : String(value);
      if (opts.placeholder) i.placeholder = opts.placeholder;
      if (opts.path) i.dataset.path = opts.path;
      i.addEventListener('input', function () {
        var v = i.value === '' ? undefined : Number(i.value);
        if (v !== undefined && !isFinite(v)) return;
        onInput(v);
        emit(!!opts.structural);
      });
      return row(label, i, opts.hint);
    }
    function select(label, options, value, onSelect, opts) {
      opts = opts || {};
      var s = el('select', 'f-input');
      if (opts.path) s.dataset.path = opts.path;
      options.forEach(function (o) {
        var op = el('option', null, o.label === undefined ? o.value : o.label);
        op.value = o.value;
        s.appendChild(op);
      });
      var v = value === undefined || value === null ? '' : String(value);
      if (!options.some(function (o) { return o.value === v; })) {
        var bad = el('option', null, v ? v + ' (missing)' : '—');
        bad.value = v;
        s.insertBefore(bad, s.firstChild);
      }
      s.value = v;
      s.addEventListener('change', function () { onSelect(s.value); emit(opts.structural !== false); });
      return row(label, s, opts.hint);
    }
    function check(label, value, onToggle, opts) {
      opts = opts || {};
      var w = el('label', 'f-check');
      var c = el('input');
      c.type = 'checkbox';
      c.checked = !!value;
      if (opts.path) c.dataset.path = opts.path;
      c.addEventListener('change', function () { onToggle(c.checked); emit(opts.structural !== false); });
      w.appendChild(c);
      w.appendChild(el('span', null, label));
      return w;
    }
    /** Chip multi-select. options: [{ value, label, title, cls }] */
    function chips(label, options, selected, onChange, opts) {
      opts = opts || {};
      var box = el('div', 'f-chips');
      if (opts.path) box.dataset.path = opts.path;
      options.forEach(function (o) {
        var on = selected.indexOf(o.value) >= 0;
        var b = el('button', 'f-chip' + (on ? ' on' : '') + (o.cls ? ' ' + o.cls : ''), o.label || o.value);
        b.type = 'button';
        b.dataset.value = o.value;
        if (o.title) b.title = o.title;
        b.addEventListener('click', function () {
          var next = selected.slice();
          var i = next.indexOf(o.value);
          if (i >= 0) next.splice(i, 1); else next.push(o.value);
          onChange(next);
          emit(true);
        });
        box.appendChild(b);
      });
      if (options.length === 0) box.appendChild(el('span', 'f-hint', opts.empty || 'nothing to pick'));
      return row(label, box, opts.hint);
    }
    /** Id input: commits a rename on change (blur / enter). */
    function idField(label, value, onRename, opts) {
      opts = opts || {};
      var i = el('input', 'f-input id');
      i.type = 'text';
      i.value = value || '';
      i.spellcheck = false;
      if (opts.path) i.dataset.path = opts.path;
      i.addEventListener('change', function () {
        var v = i.value.trim();
        if (!ID_RE.test(v)) { i.classList.add('bad'); i.title = 'snake_case: a-z, 0-9 and _'; return; }
        if (opts.taken && opts.taken.indexOf(v) >= 0 && v !== value) { i.classList.add('bad'); i.title = '"' + v + '" is already used'; return; }
        i.classList.remove('bad');
        onRename(v);
      });
      return row(label, i, opts.hint || 'renaming updates every reference');
    }
    function cellField(label, value, onSet, opts) {
      opts = opts || {};
      var w = el('span', 'f-cell');
      var xs = el('input', 'f-input num small'); xs.type = 'number'; xs.step = '1'; xs.placeholder = 'x';
      var ys = el('input', 'f-input num small'); ys.type = 'number'; ys.step = '1'; ys.placeholder = 'y';
      if (Array.isArray(value)) { xs.value = String(value[0]); ys.value = String(value[1]); }
      function commit() {
        if (xs.value === '' && ys.value === '') { onSet(undefined); emit(false); return; }
        if (xs.value === '' || ys.value === '') return;
        onSet([Math.round(Number(xs.value)), Math.round(Number(ys.value))]);
        emit(false);
      }
      xs.addEventListener('input', commit);
      ys.addEventListener('input', commit);
      w.appendChild(xs); w.appendChild(ys);
      return row(label, w, opts.hint);
    }
    function button(label, onClick, cls) {
      var b = el('button', 'f-btn' + (cls ? ' ' + cls : ''), label);
      b.type = 'button';
      b.addEventListener('click', onClick);
      return b;
    }

    // ---------------------------------------------------------------- vocab
    function zoneOptions(withNone, noneLabel) {
      var out = withNone ? [{ value: '', label: noneLabel || '(none)' }] : [];
      (F.puzzle.zones || []).forEach(function (z) { if (z) out.push({ value: z.id, label: (z.name ? z.name + ' — ' : '') + z.id }); });
      return out;
    }
    function stateful() {
      // Elements plus grid blocks / plates (usable in needs, goal and triggers).
      var out = [];
      (F.puzzle.elements || []).forEach(function (e) { if (e) out.push({ id: e.id, kind: 'element', states: e.states || [] }); });
      var g = F.puzzle.grid;
      if (g) {
        (g.blocks || []).forEach(function (b) { if (b) out.push({ id: b.id, kind: 'block', states: null }); });
        (g.plates || []).forEach(function (p) { if (p) out.push({ id: p.id, kind: 'plate', states: ['up', 'pressed'] }); });
      }
      return out;
    }
    function elementIds() { return (F.puzzle.elements || []).filter(Boolean).map(function (e) { return e.id; }); }
    function allPartIds() { return E.puzzlePartList(F.puzzle).map(function (x) { return x.id; }); }
    function allTags() {
      var tags = [];
      (F.ctx.items || []).forEach(function (it) { if (it.keyTag && tags.indexOf(it.keyTag) < 0) tags.push(it.keyTag); });
      (F.ctx.abilities || []).forEach(function (a) { (a.grantedByKeyTags || []).forEach(function (t) { if (tags.indexOf(t) < 0) tags.push(t); }); });
      (F.puzzle.actions || []).forEach(function (a) { list(a && a.needs && a.needs.keyTags).forEach(function (t) { if (tags.indexOf(t) < 0) tags.push(t); }); });
      return tags.map(function (t) {
        var items = (F.ctx.items || []).filter(function (i) { return i.keyTag === t; }).map(function (i) { return i.name; });
        return { value: t, label: t, title: items.length ? 'Carried by ' + items.join(', ') : 'No item carries this tag yet', cls: items.length ? 'tag' : 'tag ahead' };
      });
    }
    function abilityOptions() {
      return (F.ctx.abilities || []).map(function (a) {
        return { value: a.id, label: a.id, cls: a.baseline ? 'base' : 'granted', title: a.baseline ? 'Always available' : 'Needs an item tagged ' + (a.grantedByKeyTags || []).join(' / ') };
      });
    }

    /**
     * Editable map of id -> state(s) (needs.states, goal.states, trigger when / sets).
     * opts.multi: allow several accepted states; opts.elementsOnly: only real elements (sets).
     */
    function stateMap(label, map, onChange, opts) {
      opts = opts || {};
      var box = el('div', 'f-map');
      var ids = stateful().filter(function (x) { return !opts.elementsOnly || x.kind === 'element'; });
      var m = map || {};
      Object.keys(m).forEach(function (key) {
        var r = el('div', 'f-map-row');
        var ks = el('select', 'f-input');
        var info = ids.find(function (x) { return x.id === key; });
        ids.forEach(function (x) { var o = el('option', null, x.id + (x.kind !== 'element' ? ' (' + x.kind + ')' : '')); o.value = x.id; ks.appendChild(o); });
        if (!info) { var o = el('option', null, key + ' (missing)'); o.value = key; ks.insertBefore(o, ks.firstChild); }
        ks.value = key;
        ks.addEventListener('change', function () {
          var next = {};
          Object.keys(m).forEach(function (k) {
            if (k !== key) { next[k] = m[k]; return; }
            var ni = ids.find(function (x) { return x.id === ks.value; });
            next[ks.value] = ni && ni.states ? ni.states[0] : '0,0';
          });
          onChange(next);
          emit(true);
        });
        r.appendChild(ks);
        r.appendChild(el('span', 'f-op', opts.arrow ? '→' : '='));
        if (info && info.states) {
          if (opts.multi) {
            var cur = list(m[key]);
            var cbox = el('span', 'f-chips inline');
            info.states.forEach(function (st) {
              var on = cur.indexOf(st) >= 0;
              var b = el('button', 'f-chip' + (on ? ' on' : ''), st);
              b.type = 'button';
              b.addEventListener('click', function () {
                var nx = cur.slice();
                var i = nx.indexOf(st);
                if (i >= 0) { if (nx.length > 1) nx.splice(i, 1); } else nx.push(st);
                var next = Object.assign({}, m);
                next[key] = nx.length === 1 ? nx[0] : nx;
                onChange(next);
                emit(true);
              });
              cbox.appendChild(b);
            });
            r.appendChild(cbox);
          } else {
            var vs = el('select', 'f-input');
            info.states.forEach(function (st) { var o = el('option', null, st); o.value = st; vs.appendChild(o); });
            vs.value = String(m[key]);
            vs.addEventListener('change', function () { var next = Object.assign({}, m); next[key] = vs.value; onChange(next); emit(true); });
            r.appendChild(vs);
          }
        } else {
          var ti = el('input', 'f-input');
          ti.type = 'text';
          ti.value = list(m[key]).join(' | ');
          ti.placeholder = info && info.kind === 'block' ? '3,2 or sunk:3,2' : 'state';
          ti.addEventListener('input', function () {
            var parts = ti.value.split('|').map(function (x) { return x.trim(); }).filter(Boolean);
            var next = Object.assign({}, m);
            next[key] = parts.length === 1 ? parts[0] : parts;
            onChange(next);
            emit(false);
          });
          r.appendChild(ti);
        }
        r.appendChild(button('✕', function () { var next = Object.assign({}, m); delete next[key]; onChange(next); emit(true); }, 'ghost x'));
        box.appendChild(r);
      });
      var free = ids.filter(function (x) { return !(x.id in m); });
      if (free.length) {
        box.appendChild(button('+ condition', function () {
          var next = Object.assign({}, m);
          next[free[0].id] = free[0].states ? free[0].states[0] : '0,0';
          onChange(next);
          emit(true);
        }, 'ghost small'));
      } else if (ids.length === 0) {
        box.appendChild(el('span', 'f-hint', 'add elements first'));
      }
      return row(label, box, opts.hint);
    }

    // ---------------------------------------------------------------- sections
    function section(key, title, count, build, addLabel, onAdd) {
      var d = el('details', 'f-section');
      d.dataset.section = key;
      d.open = !!F.open[key];
      d.addEventListener('toggle', function () { F.open[key] = d.open; });
      var sum = el('summary');
      sum.appendChild(el('span', 'f-title', title));
      if (count !== null && count !== undefined) sum.appendChild(el('span', 'f-count', String(count)));
      sum.appendChild(el('span', 'f-issues-badge'));
      d.appendChild(sum);
      var body = el('div', 'f-body');
      build(body);
      if (addLabel) body.appendChild(button(addLabel, onAdd, 'add'));
      d.appendChild(body);
      return d;
    }
    function card(listKey, index, title, build, onRemove) {
      var c = el('div', 'f-card');
      c.dataset.path = listKey + '[' + index + ']';
      var head = el('div', 'f-card-head');
      head.appendChild(el('span', 'f-card-title', title));
      if (onRemove) head.appendChild(button('Remove', onRemove, 'ghost danger small'));
      c.appendChild(head);
      build(c);
      c.appendChild(el('div', 'f-issues'));
      return c;
    }
    function removeAt(arr, i) { arr.splice(i, 1); emit(true); }

    /** Entries generated by a piece (or area terrain) are shown read-only: edit the piece instead. */
    function generatedCard(listKey, index, item, title) {
      var c = el('div', 'f-card generated');
      c.dataset.path = listKey + '[' + index + ']';
      var head = el('div', 'f-card-head');
      head.appendChild(el('span', 'f-card-title', title));
      c.appendChild(head);
      var g = el('div', 'f-generated');
      var fromTerrain = item.source === '@terrain';
      g.appendChild(el('span', null, fromTerrain ? 'Worked out from the area heights.' : 'Generated by piece “' + item.source + '”.'));
      if (!fromTerrain && hooks.openPiece) g.appendChild(button('Edit in Build', function () { hooks.openPiece(item.source); }, 'ghost small'));
      c.appendChild(g);
      c.appendChild(el('div', 'f-issues'));
      return c;
    }

    function buildBasics(body) {
      var p = F.puzzle;
      var idRow = row('Id', (function () { var i = el('input', 'f-input id'); i.value = p.id; i.disabled = true; return i; })(), 'use Duplicate to copy under a new id');
      body.appendChild(idRow);
      body.appendChild(text('Name', p.name, function (v) { p.name = v; }, { path: 'name' }));
      body.appendChild(text('Description', p.description, function (v) { setOrDelete(p, 'description', v); }, { multiline: true, path: 'description' }));
      body.appendChild(text('Tags', (p.tags || []).join(', '), function (v) {
        setOrDelete(p, 'tags', v.split(',').map(function (x) { return x.trim(); }).filter(Boolean));
      }, { placeholder: 'traversal, elevation', path: 'tags' }));
      body.appendChild(select('Start zone', zoneOptions(false), p.start, function (v) { p.start = v; }, { path: 'start' }));
      p.goal = p.goal || {};
      body.appendChild(select('Goal zone', zoneOptions(true, '(no zone — states only)'), p.goal.zone, function (v) { setOrDelete(p.goal, 'zone', v); }, { path: 'goal.zone' }));
      body.appendChild(stateMap('Goal states', p.goal.states, function (m) { p.goal.states = m; cleanEmpty(p.goal, 'states'); }, { multi: true }));
      body.appendChild(text('Sets flags', (p.setsFlags || []).join(', '), function (v) {
        setOrDelete(p, 'setsFlags', v.split(',').map(function (x) { return x.trim(); }).filter(Boolean));
      }, { placeholder: p.id + ':solved', path: 'setsFlags' }));
      body.appendChild(chips('Epochs', (F.ctx.epochs || []).map(function (e) { return { value: e.id, label: e.name }; }), p.epochs || [], function (next) {
        var order = (F.ctx.epochs || []).map(function (e) { return e.id; });
        setOrDelete(p, 'epochs', next.slice().sort(function (a, b) { return order.indexOf(a) - order.indexOf(b); }));
      }, { hint: 'pick 2+ to span the time loop', path: 'epochs' }));
      var vari = function () { p.variation = p.variation || {}; return p.variation; };
      var cur = p.variation || {};
      body.appendChild(num('Min routes kept', cur.minSolutions, function (v) { setOrDelete(vari(), 'minSolutions', v); cleanEmpty(p, 'variation'); }, { min: 1, step: '1', path: 'variation.minSolutions', hint: 'per seed, by the generator' }));
      body.appendChild(num('Max routes kept', cur.maxSolutions, function (v) { setOrDelete(vari(), 'maxSolutions', v); cleanEmpty(p, 'variation'); }, { min: 1, step: '1', path: 'variation.maxSolutions' }));
    }

    function buildZones(body) {
      var p = F.puzzle;
      (p.zones || []).forEach(function (z, i) {
        if (!z) return;
        body.appendChild(card('zones', i, z.name || z.id, function (c) {
          c.appendChild(idField('Id', z.id, function (v) { replace(E.renamePuzzleRef(p, 'zone', z.id, v)); }, { taken: (p.zones || []).map(function (x) { return x && x.id; }), path: 'zones[' + i + '].id' }));
          c.appendChild(text('Name', z.name, function (v) { setOrDelete(z, 'name', v); }));
          c.appendChild(num('Elevation', z.elevation, function (v) { z.elevation = v === undefined ? 0 : v; }, { step: '1', min: 0, hint: 'level; 1 ≈ one jump' }));
          var lay = z.layout || {};
          var g = el('div', 'f-grid2');
          g.appendChild(num('x', lay.x, function (v) { z.layout = z.layout || {}; setOrDelete(z.layout, 'x', v); fixZoneLayout(z); }, { hint: 'centre' }));
          g.appendChild(num('width', lay.width, function (v) { z.layout = z.layout || {}; setOrDelete(z.layout, 'width', v); fixZoneLayout(z); }));
          c.appendChild(el('div', 'f-sub', 'Layout hint (stage units; leave empty for automatic)'));
          c.appendChild(g);
        }, function () { removeAt(p.zones, i); }));
      });
    }
    function fixZoneLayout(z) {
      if (z.layout && z.layout.x === undefined && z.layout.width === undefined) delete z.layout;
    }

    function buildElements(body) {
      var p = F.puzzle;
      var gridZone = p.grid && p.grid.zone;
      (p.elements || []).forEach(function (e, i) {
        if (!e) return;
        if (e.source) { body.appendChild(generatedCard('elements', i, e, (e.name || e.id) + ' · ' + e.kind)); return; }
        body.appendChild(card('elements', i, (e.name || e.id) + ' · ' + e.kind, function (c) {
          c.appendChild(idField('Id', e.id, function (v) { replace(E.renamePuzzleRef(p, 'part', e.id, v)); }, { taken: allPartIds(), path: 'elements[' + i + '].id' }));
          c.appendChild(text('Name', e.name, function (v) { setOrDelete(e, 'name', v); }));
          c.appendChild(select('Kind', (F.ctx.elementKinds || []).map(function (k) { return { value: k }; }), e.kind, function (v) { e.kind = v; }, { hint: 'prefab / look' }));
          c.appendChild(select('Zone', zoneOptions(false), e.zone, function (v) { e.zone = v; }));
          // States: rename in place, add, remove.
          var sbox = el('div', 'f-states');
          (e.states || []).forEach(function (st, si) {
            var w = el('span', 'f-state');
            var inp = el('input', 'f-input small');
            inp.value = st;
            inp.spellcheck = false;
            inp.addEventListener('change', function () {
              var v = inp.value.trim();
              if (!ID_RE.test(v) || (e.states.indexOf(v) >= 0 && v !== st)) { inp.classList.add('bad'); return; }
              replace(E.renamePuzzleState(p, e.id, st, v));
            });
            w.appendChild(inp);
            if (e.states.length > 1) {
              w.appendChild(button('✕', function () {
                e.states.splice(si, 1);
                if (e.initial === st) e.initial = e.states[0];
                emit(true);
              }, 'ghost x'));
            }
            sbox.appendChild(w);
          });
          sbox.appendChild(button('+ state', function () {
            e.states = e.states || [];
            e.states.push(uniqueId('state', e.states));
            emit(true);
          }, 'ghost small'));
          c.appendChild(row('States', sbox, 'renaming updates needs / sets / goal'));
          c.appendChild(select('Initial', (e.states || []).map(function (s) { return { value: s }; }), e.initial, function (v) { e.initial = v; }));
          var lay = e.layout || {};
          var setLay = function (k, v) { e.layout = e.layout || {}; setOrDelete(e.layout, k, v); if (Object.keys(e.layout).length === 0) delete e.layout; };
          c.appendChild(el('div', 'f-sub', 'Layout hint (side view)'));
          var g = el('div', 'f-grid3');
          g.appendChild(num('x', lay.x, function (v) { setLay('x', v); }));
          g.appendChild(num('width', lay.width, function (v) { setLay('width', v); }));
          g.appendChild(num('height', lay.height, function (v) { setLay('height', v); }));
          c.appendChild(g);
          if ((e.states || []).length > 1) {
            var bs = el('div', 'f-grid3');
            (e.states || []).forEach(function (st) {
              var cur = lay.byState && lay.byState[st] && lay.byState[st].x;
              bs.appendChild(num('x when ' + st, cur, function (v) {
                e.layout = e.layout || {};
                e.layout.byState = e.layout.byState || {};
                e.layout.byState[st] = e.layout.byState[st] || {};
                setOrDelete(e.layout.byState[st], 'x', v);
                if (Object.keys(e.layout.byState[st]).length === 0) delete e.layout.byState[st];
                if (Object.keys(e.layout.byState).length === 0) delete e.layout.byState;
              }, { placeholder: 'same' }));
            });
            c.appendChild(bs);
          }
          if (gridZone && e.zone === gridZone) {
            c.appendChild(cellField('Cell (top-down)', lay.cell, function (v) { setLay('cell', v); }, { hint: 'or use the room painter' }));
          }
          if ((p.epochs || []).length > 1) {
            var sh = el('div', 'f-map');
            (e.epochShifts || []).forEach(function (x, xi) {
              var r = el('div', 'f-map-row');
              var mk = function (vals, val, onSel) {
                var s = el('select', 'f-input');
                vals.forEach(function (v) { var o = el('option', null, v.label || v.value); o.value = v.value; s.appendChild(o); });
                s.value = val || '';
                s.addEventListener('change', function () { onSel(s.value); emit(true); });
                return s;
              };
              var stOpts = (e.states || []).map(function (s) { return { value: s }; });
              r.appendChild(mk(stOpts, x.from, function (v) { x.from = v; }));
              r.appendChild(el('span', 'f-op', 'becomes'));
              r.appendChild(mk(stOpts, x.to, function (v) { x.to = v; }));
              r.appendChild(el('span', 'f-op', 'entering'));
              r.appendChild(mk([{ value: '', label: 'any epoch' }].concat((p.epochs || []).map(function (ep) { return { value: ep }; })), x.toEpoch, function (v) { setOrDelete(x, 'toEpoch', v); }));
              r.appendChild(button('✕', function () { e.epochShifts.splice(xi, 1); if (!e.epochShifts.length) delete e.epochShifts; emit(true); }, 'ghost x'));
              sh.appendChild(r);
            });
            sh.appendChild(button('+ epoch shift', function () {
              e.epochShifts = e.epochShifts || [];
              e.epochShifts.push({ from: e.states[0], to: e.states[e.states.length - 1] });
              emit(true);
            }, 'ghost small'));
            c.appendChild(row('Epoch shifts', sh, 'state changes when the loop advances'));
          }
        }, function () { removeAt(p.elements, i); }));
      });
    }

    function buildActions(body) {
      var p = F.puzzle;
      var gridZone = p.grid && p.grid.zone;
      (p.actions || []).forEach(function (a, i) {
        if (!a) return;
        if (a.source) { body.appendChild(generatedCard('actions', i, a, (a.label || a.id) + (a.to ? '  ⇢ ' + a.to : ''))); return; }
        var isMove = a.to !== undefined;
        body.appendChild(card('actions', i, (a.label || a.id) + (isMove ? '  ⇢ ' + a.to : ''), function (c) {
          c.appendChild(idField('Id', a.id, function (v) { replace(E.renamePuzzleRef(p, 'action', a.id, v)); }, { taken: (p.actions || []).map(function (x) { return x && x.id; }), path: 'actions[' + i + '].id' }));
          c.appendChild(text('Label', a.label, function (v) { setOrDelete(a, 'label', v); }, { placeholder: 'Shown on the action button' }));
          c.appendChild(select('Type', [{ value: 'move', label: 'Move — player goes to another zone' }, { value: 'interact', label: 'Interaction — changes element states' }],
            isMove ? 'move' : 'interact', function (v) {
              if (v === 'move') { a.to = (p.zones || []).find(function (z) { return z && z.id !== a.at; }) ? (p.zones || []).find(function (z) { return z && z.id !== a.at; }).id : a.at; delete a.sets; }
              else { delete a.to; delete a.twoWay; delete a.toCell; }
            }));
          c.appendChild(select(isMove ? 'From zone' : 'At zone', zoneOptions(!isMove, 'anywhere'), a.at, function (v) { setOrDelete(a, 'at', v); if (v !== gridZone) delete a.atCell; }));
          if (gridZone && a.at === gridZone) c.appendChild(cellField('At cell', a.atCell, function (v) { setOrDelete(a, 'atCell', v); }, { hint: 'optional: stand on this cell' }));
          if (isMove) {
            c.appendChild(select('To zone', zoneOptions(false), a.to, function (v) { a.to = v; if (v !== gridZone) delete a.toCell; }));
            if (gridZone && a.to === gridZone) c.appendChild(cellField('Lands on cell', a.toCell, function (v) { setOrDelete(a, 'toCell', v); }, { hint: 'default: the room entry' }));
          }
          var targets = [{ value: '', label: '(none)' }].concat(stateful().map(function (x) { return { value: x.id, label: x.id + (x.kind !== 'element' ? ' (' + x.kind + ')' : '') }; }));
          c.appendChild(select('Target', targets, a.target, function (v) { setOrDelete(a, 'target', v); }, { hint: 'the action only exists while its target is built' }));
          // `needs` is created on demand and dropped again when empty.
          var needs = function () { a.needs = a.needs || {}; return a.needs; };
          var tidy = function () { if (a.needs && Object.keys(a.needs).length === 0) delete a.needs; };
          var n = a.needs || {};
          c.appendChild(el('div', 'f-sub', 'Needs'));
          c.appendChild(chips('Abilities', abilityOptions(), list(n.abilities), function (next) { setOrDelete(needs(), 'abilities', next); tidy(); }));
          c.appendChild(chips('Item tags', allTags(), list(n.keyTags), function (next) { setOrDelete(needs(), 'keyTags', next); tidy(); }));
          c.appendChild(stateMap('States', n.states, function (m) { needs().states = m; cleanEmpty(a.needs, 'states'); tidy(); }, { multi: true }));
          if ((p.epochs || []).length > 1) {
            c.appendChild(chips('Only in epochs', (p.epochs || []).map(function (ep) { return { value: ep }; }), list(n.epochs), function (next) { setOrDelete(needs(), 'epochs', next); tidy(); }));
          }
          if (!isMove) {
            c.appendChild(stateMap('Sets', a.sets, function (m) { a.sets = m; cleanEmpty(a, 'sets'); }, { elementsOnly: true, arrow: true }));
          } else {
            c.appendChild(check('Two-way (the reverse move uses the same needs)', a.twoWay, function (v) { setOrDelete(a, 'twoWay', v || undefined); }));
          }
          c.appendChild(select('Animation', [{ value: '', label: '(automatic)' }].concat((F.ctx.animations || []).map(function (x) { return { value: x }; })), a.animation, function (v) { setOrDelete(a, 'animation', v); }, { structural: false }));
        }, function () { removeAt(p.actions, i); }));
      });
    }

    function buildTriggers(body) {
      var p = F.puzzle;
      (p.triggers || []).forEach(function (t, i) {
        if (!t) return;
        if (t.source) { body.appendChild(generatedCard('triggers', i, t, t.id)); return; }
        body.appendChild(card('triggers', i, t.id, function (c) {
          c.appendChild(idField('Id', t.id, function (v) { replace(E.renamePuzzleRef(p, 'trigger', t.id, v)); }, { taken: (p.triggers || []).map(function (x) { return x && x.id; }) }));
          c.appendChild(stateMap('When', t.when, function (m) { t.when = m; }, { multi: true, hint: 'all must hold' }));
          c.appendChild(stateMap('Then set', t.sets, function (m) { t.sets = m; }, { elementsOnly: true, arrow: true }));
        }, function () { p.triggers.splice(i, 1); if (!p.triggers.length) delete p.triggers; emit(true); }));
      });
      if (!(p.triggers || []).length) body.appendChild(el('p', 'f-hint', 'Automatic rules checked after every move — e.g. when both plates are pressed, open the gate.'));
    }

    function buildSolutions(body) {
      var p = F.puzzle;
      var parts = E.puzzlePartList(p);
      (p.solutions || []).forEach(function (s, i) {
        if (!s) return;
        body.appendChild(card('solutions', i, s.name || s.id, function (c) {
          c.appendChild(idField('Id', s.id, function (v) { replace(E.renamePuzzleRef(p, 'solution', s.id, v)); }, { taken: (p.solutions || []).map(function (x) { return x && x.id; }), path: 'solutions[' + i + '].id' }));
          c.appendChild(text('Name', s.name, function (v) { s.name = v; }));
          c.appendChild(text('Description', s.description, function (v) { setOrDelete(s, 'description', v); }, { multiline: true }));
          s.loadout = s.loadout || {};
          c.appendChild(chips('Loadout abilities', abilityOptions(), list(s.loadout.abilities), function (next) { setOrDelete(s.loadout, 'abilities', next); }));
          c.appendChild(chips('Loadout item tags', allTags(), list(s.loadout.keyTags), function (next) { setOrDelete(s.loadout, 'keyTags', next); }));
          c.appendChild(chips('Parts', parts.map(function (x) { return { value: x.id, label: x.id, title: x.kind, cls: 'part ' + x.kind }; }), list(s.parts), function (next) { setOrDelete(s, 'parts', next); },
            { hint: 'route-only elements / features / blocks / plates — dropped with the route', empty: 'no parts yet' }));
          var stepsRow = text('Steps', (s.steps || []).join(', '), function (v) {
            setOrDelete(s, 'steps', v.split(',').map(function (x) { return x.trim(); }).filter(Boolean));
          }, { placeholder: 'optional: action ids in order', hint: 'checked by the validator' });
          c.appendChild(stepsRow);
          c.appendChild(button('Use the solver’s shortest path', function () {
            if (hooks.solverPath) {
              var path = hooks.solverPath(s.id);
              if (path) { s.steps = path; emit(true); }
            }
          }, 'ghost small'));
        }, function () { removeAt(p.solutions, i); }));
      });
    }

    function buildPlacement(body) {
      var p = F.puzzle;
      var setL = function (k, v) { p.layout = p.layout || {}; setOrDelete(p.layout, k, v); if (Object.keys(p.layout).length === 0) delete p.layout; };
      var lay = p.layout || {};
      var g = el('div', 'f-grid3');
      g.appendChild(num('Footprint width', lay.width, function (v) { setL('width', v); }, { path: 'layout.width' }));
      g.appendChild(num('depth', lay.depth, function (v) { setL('depth', v); }, { path: 'layout.depth' }));
      g.appendChild(num('level height', lay.levelHeight, function (v) { setL('levelHeight', v); }, { placeholder: 'file default' }));
      body.appendChild(g);

      body.appendChild(el('div', 'f-sub', 'Features — set pieces the host must have or the generator adds'));
      (p.features || []).forEach(function (f, i) {
        if (!f) return;
        if (f.source) { body.appendChild(generatedCard('features', i, f, f.id + ' · ' + f.type)); return; }
        body.appendChild(card('features', i, f.id + ' · ' + f.type, function (c) {
          c.appendChild(idField('Id', f.id, function (v) { replace(E.renamePuzzleRef(p, 'part', f.id, v)); }, { taken: allPartIds() }));
          c.appendChild(select('Type', (F.ctx.setPieceTypes || []).map(function (t) { return { value: t }; }), f.type, function (v) { f.type = v; }));
          c.appendChild(select('Holds zone', zoneOptions(true), f.zone, function (v) { setOrDelete(f, 'zone', v); }, { hint: 'the zone standing on top' }));
          c.appendChild(num('Min height', f.minHeight, function (v) { setOrDelete(f, 'minHeight', v); }, { placeholder: 'zone elevation × level height' }));
          var fl = f.layout || {};
          var setF = function (k, v) { f.layout = f.layout || {}; setOrDelete(f.layout, k, v); if (Object.keys(f.layout).length === 0) delete f.layout; };
          var gg = el('div', 'f-grid2');
          gg.appendChild(num('x', fl.x, function (v) { setF('x', v); }));
          gg.appendChild(num('z', fl.z, function (v) { setF('z', v); }));
          gg.appendChild(num('width', fl.width, function (v) { setF('width', v); }));
          gg.appendChild(num('depth', fl.depth, function (v) { setF('depth', v); }));
          c.appendChild(gg);
          c.appendChild(text('Note', f.note, function (v) { setOrDelete(f, 'note', v); }));
        }, function () { removeAt(p.features, i); if (!p.features.length) delete p.features; }));
      });
      body.appendChild(button('+ Feature', function () {
        p.features = p.features || [];
        p.features.push({ id: uniqueId('feature', allPartIds()), type: 'cliff' });
        emit(true);
      }, 'add'));

      body.appendChild(el('div', 'f-sub', 'Placement — where a generator may put it'));
      var place = function () { p.placement = p.placement || {}; return p.placement; };
      var pl = p.placement || {};
      var csv = function (v) { return v.split(',').map(function (x) { return x.trim(); }).filter(Boolean); };
      body.appendChild(chips('Biomes', (F.ctx.biomes || []).map(function (b) { return { value: b.id, label: b.name }; }), list(pl.biomeIds), function (next) { setOrDelete(place(), 'biomeIds', next); cleanEmpty(p, 'placement'); },
        { hint: 'none ticked = any biome' }));
      body.appendChild(text('Archetypes', list(pl.archetypes).join(', '), function (v) { setOrDelete(place(), 'archetypes', csv(v)); cleanEmpty(p, 'placement'); },
        { placeholder: 'any (e.g. landmark, basin, crossing)' }));
      body.appendChild(text('Backdrops', list(pl.backdropTypes).join(', '), function (v) { setOrDelete(place(), 'backdropTypes', csv(v)); cleanEmpty(p, 'placement'); },
        { placeholder: 'any (e.g. living_cliff)' }));
      body.appendChild(check('Keep out of safe havens', pl.excludeSafeHavens, function (v) { setOrDelete(place(), 'excludeSafeHavens', v || undefined); cleanEmpty(p, 'placement'); }));

      body.appendChild(el('div', 'f-sub', 'Reward slots — where the generator may put a reward'));
      (p.rewardSlots || []).forEach(function (r, i) {
        body.appendChild(card('rewardSlots', i, r.id + ' @ ' + r.zone, function (c) {
          c.appendChild(text('Id', r.id, function (v) { r.id = v; }));
          c.appendChild(select('Zone', zoneOptions(false), r.zone, function (v) { r.zone = v; }));
          c.appendChild(text('Accepts', list(r.accepts).join(', '), function (v) { setOrDelete(r, 'accepts', v.split(',').map(function (x) { return x.trim(); }).filter(Boolean)); }, { placeholder: 'Chest' }));
          c.appendChild(text('Note', r.note, function (v) { setOrDelete(r, 'note', v); }));
        }, function () { p.rewardSlots.splice(i, 1); if (!p.rewardSlots.length) delete p.rewardSlots; emit(true); }));
      });
      body.appendChild(button('+ Reward slot', function () {
        p.rewardSlots = p.rewardSlots || [];
        var goal = (p.goal && p.goal.zone) || p.start;
        p.rewardSlots.push({ id: uniqueId('reward', (p.rewardSlots || []).map(function (x) { return x.id; })), zone: goal, accepts: ['Chest'] });
        emit(true);
      }, 'add'));
    }

    // ---------------------------------------------------------------- render
    function render(puzzle, ctx) {
      F.puzzle = puzzle;
      F.ctx = ctx || F.ctx;
      var scroll = root.scrollTop;
      root.innerHTML = '';
      if (!puzzle) return;
      var p = puzzle;
      p.zones = p.zones || []; p.elements = p.elements || []; p.actions = p.actions || []; p.solutions = p.solutions || [];
      var note = el('p', 'b-intro', 'Advanced: the raw rules. Most puzzles never need this — build them from pieces in the Build tab. Rules generated by pieces are read-only here; add hand-written elements, actions and triggers for anything the pieces don’t cover.');
      root.appendChild(note);
      root.appendChild(section('basics', 'Puzzle', null, buildBasics));
      root.appendChild(section('zones', 'Zones', p.zones.length, buildZones, '+ Zone', function () {
        var id = uniqueId('zone', p.zones.map(function (z) { return z && z.id; }));
        var top = 0;
        p.zones.forEach(function (z) { if (z && z.elevation > top) top = z.elevation; });
        p.zones.push({ id: id, name: '', elevation: top + 1 });
        F.open.zones = true;
        emit(true);
      }));
      root.appendChild(section('elements', 'Elements', p.elements.length, buildElements, '+ Element', function () {
        p.elements.push({ id: uniqueId('element', allPartIds()), kind: 'generic', zone: p.start || (p.zones[0] && p.zones[0].id) || '', states: ['off', 'on'], initial: 'off' });
        F.open.elements = true;
        emit(true);
      }));
      root.appendChild(section('actions', 'Actions', p.actions.length, buildActions, '+ Action', function () {
        p.actions.push({ id: uniqueId('action', p.actions.map(function (a) { return a && a.id; })), label: '', at: p.start });
        F.open.actions = true;
        emit(true);
      }));
      root.appendChild(section('triggers', 'Triggers', (p.triggers || []).length, buildTriggers, '+ Trigger', function () {
        p.triggers = p.triggers || [];
        p.triggers.push({ id: uniqueId('trigger', p.triggers.map(function (t) { return t && t.id; })), when: {}, sets: {} });
        F.open.triggers = true;
        emit(true);
      }));
      root.appendChild(section('solutions', 'Routes', p.solutions.length, buildSolutions, '+ Route', function () {
        p.solutions.push({ id: uniqueId('route', p.solutions.map(function (s) { return s && s.id; })), name: 'New route', loadout: {} });
        F.open.solutions = true;
        emit(true);
      }));
      root.appendChild(section('placement', 'Layout & placement', null, buildPlacement));
      root.scrollTop = scroll;
      setIssues(F.issues);
    }

    /** Puts each issue under the card whose path prefixes it (or into the section badge). */
    function setIssues(issues) {
      F.issues = issues || [];
      Array.prototype.forEach.call(root.querySelectorAll('.f-issues'), function (n) { n.innerHTML = ''; });
      Array.prototype.forEach.call(root.querySelectorAll('.f-card'), function (n) { n.classList.remove('err', 'warn'); });
      var perSection = {};
      var cards = Array.prototype.slice.call(root.querySelectorAll('.f-card'));
      F.issues.forEach(function (is) {
        if (is.severity === 'info') return;
        var best = null;
        cards.forEach(function (c) {
          var cp = c.dataset.path;
          if (is.path === cp || is.path.indexOf(cp + '.') === 0) { if (!best || cp.length > best.dataset.path.length) best = c; }
        });
        var sectionKey = sectionFor(is.path);
        perSection[sectionKey] = perSection[sectionKey] || { error: 0, warning: 0 };
        perSection[sectionKey][is.severity]++;
        if (best) {
          best.classList.add(is.severity === 'error' ? 'err' : best.classList.contains('err') ? 'err' : 'warn');
          var note = el('div', 'f-issue ' + is.severity, is.message);
          best.querySelector('.f-issues').appendChild(note);
        }
      });
      Array.prototype.forEach.call(root.querySelectorAll('.f-section'), function (sec) {
        var badge = sec.querySelector('.f-issues-badge');
        var c = perSection[sec.dataset.section];
        badge.textContent = c ? (c.error ? c.error + ' ✗' : '') + (c.error && c.warning ? ' ' : '') + (c.warning ? c.warning + ' !' : '') : '';
        badge.className = 'f-issues-badge' + (c && c.error ? ' err' : c && c.warning ? ' warn' : '');
      });
    }
    function sectionFor(path) {
      var head = String(path || '').split(/[.[]/)[0];
      if (head === 'zones' || head === 'elements' || head === 'actions' || head === 'triggers') return head;
      if (head === 'solutions') return 'solutions';
      if (head === 'features' || head === 'layout' || head === 'placement' || head === 'rewardSlots') return 'placement';
      return 'basics';
    }

    return { render: render, setIssues: setIssues, state: function () { return F; } };
  }

  window.PuzzleForm = { create: create };
})();
