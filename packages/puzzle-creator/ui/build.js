/* Puzzle Builder — the Build panel: the guided way to make a puzzle.
 *
 * 1 Goal · 2 Areas · 3 Room (optional top-down room) · 4 Pieces · 5 Routes (found by the solver) · 6 Where it can appear
 *
 * window.PuzzleBuild.create(root, hooks) -> build
 *   build.render(puzzle, ctx)                   rebuild for a puzzle (edits that object in place)
 *   build.setIssues(validationIssues, compileIssues)
 *   build.setDiscovery(discovery | null)        routes found by the solver (null = searching)
 *   build.select({ kind: 'zone' | 'piece', id })   scroll to and highlight a card (stage selection)
 *   build.paint(cell, phase)                    apply the current room tool to a cell (stage painting)
 * hooks: onChange(puzzle, { structural }), onArrange(view), onPickCell(pieceId, key), syncRoutes(), playRoute(id)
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
  function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'item'; }
  function uniqueId(base, taken) {
    if (taken.indexOf(base) < 0) return base;
    var i = 2;
    while (taken.indexOf(base + '_' + i) >= 0) i++;
    return base + '_' + i;
  }
  function setOrDelete(obj, key, value) {
    if (value === undefined || value === '' || value === null || (Array.isArray(value) && value.length === 0)) delete obj[key];
    else obj[key] = value;
  }

  var ROOM_TOOLS = [
    { id: 'wall', label: '▇ Wall', group: 'Room' }, { id: 'floor', label: '□ Floor', group: 'Room' }, { id: 'pit', label: '◍ Pit', group: 'Room' },
    { id: 'entry', label: '⌂ Entry', group: 'Room' },
    { id: 'crate', label: '▣ Crate', group: 'Push blocks' }, { id: 'plate', label: '◫ Plate', group: 'Push blocks' }, { id: 'heavy', label: '⚖ Heavy plate', group: 'Push blocks' },
    { id: 'laser', label: '◉ Emitter', group: 'Light' }, { id: 'mirror', label: '╱ Mirror', group: 'Light' }, { id: 'sensor', label: '◆ Light switch', group: 'Light' },
    { id: 'erase', label: '✕ Remove object', group: 'Room' },
  ];

  function create(root, hooks) {
    var B = {
      puzzle: null, ctx: null, open: { help: false, goal: true, areas: true, room: true, pieces: true, routes: true, where: false },
      issues: [], compileIssues: [], discovery: null, tool: 'wall', laserDir: 'E', mirrorAngle: '/', mirrorTurnable: true, selected: null,
    };

    function emit(structural) {
      hooks.onChange(B.puzzle, { structural: !!structural });
      if (structural) render(B.puzzle, B.ctx);
    }
    function replace(next) {
      B.puzzle = next;
      emit(true);
    }

    // ---------------------------------------------------------------- small controls
    function row(label, control, hint) {
      var r = el('label', 'f-row');
      r.appendChild(el('span', 'f-label', label));
      r.appendChild(control);
      if (hint) r.appendChild(el('span', 'f-hint', hint));
      return r;
    }
    function input(value, onInput, opts) {
      opts = opts || {};
      var i = el(opts.multiline ? 'textarea' : 'input', 'f-input' + (opts.cls ? ' ' + opts.cls : ''));
      if (!opts.multiline) i.type = opts.number ? 'number' : 'text';
      if (opts.number) i.step = opts.step || 'any';
      i.value = value === undefined || value === null ? '' : String(value);
      if (opts.placeholder) i.placeholder = opts.placeholder;
      if (opts.name) i.dataset.field = opts.name;
      i.spellcheck = false;
      i.addEventListener(opts.commit ? 'change' : 'input', function () {
        if (opts.number) {
          if (i.value === '') { onInput(undefined); emit(!!opts.structural); return; }
          var v = Number(i.value);
          if (!isFinite(v)) return;
          onInput(v);
        } else onInput(i.value);
        emit(!!opts.structural);
      });
      return i;
    }
    function select(options, value, onSelect, opts) {
      opts = opts || {};
      var s = el('select', 'f-input');
      if (opts.name) s.dataset.field = opts.name;
      options.forEach(function (o) {
        var op = el('option', null, o.label === undefined ? o.value : o.label);
        op.value = o.value;
        s.appendChild(op);
      });
      var v = value === undefined || value === null ? '' : String(value);
      if (!options.some(function (o) { return o.value === v; })) {
        var bad = el('option', null, v ? v + ' (missing)' : '— choose —');
        bad.value = v;
        s.insertBefore(bad, s.firstChild);
      }
      s.value = v;
      s.addEventListener('change', function () { onSelect(s.value); emit(opts.structural !== false); });
      return s;
    }
    function button(label, onClick, cls, title) {
      var b = el('button', 'f-btn' + (cls ? ' ' + cls : ''), label);
      b.type = 'button';
      if (title) b.title = title;
      b.addEventListener('click', onClick);
      return b;
    }
    function check(label, value, onToggle) {
      var w = el('label', 'f-check');
      var c = el('input');
      c.type = 'checkbox';
      c.checked = !!value;
      c.addEventListener('change', function () { onToggle(c.checked); emit(true); });
      w.appendChild(c);
      w.appendChild(el('span', null, label));
      return w;
    }
    function section(key, num, title, intro, build) {
      var d = el('details', 'f-section b-section');
      d.dataset.section = key;
      d.open = !!B.open[key];
      d.addEventListener('toggle', function () { B.open[key] = d.open; });
      var sum = el('summary');
      if (num) sum.appendChild(el('span', 'b-step', num));
      sum.appendChild(el('span', 'f-title', title));
      sum.appendChild(el('span', 'f-issues-badge'));
      d.appendChild(sum);
      var body = el('div', 'f-body');
      if (intro) body.appendChild(el('p', 'b-intro', intro));
      build(body);
      d.appendChild(body);
      return d;
    }

    // ---------------------------------------------------------------- vocab
    function zones() { return (B.puzzle.zones || []).filter(Boolean); }
    function zoneName(id) { var z = zones().find(function (x) { return x.id === id; }); return z ? z.name || z.id : id; }
    function zoneOptions() { return zones().map(function (z) { return { value: z.id, label: (z.name || z.id) + ' (level ' + z.elevation + ')' }; }); }
    function room() { return B.puzzle.grid || null; }
    function allIds() {
      var ids = E.puzzlePartList(B.puzzle).map(function (x) { return x.id; });
      (B.puzzle.pieces || []).forEach(function (p) { if (p && ids.indexOf(p.id) < 0) ids.push(p.id); });
      (B.puzzle.actions || []).forEach(function (a) { if (a && ids.indexOf(a.id) < 0) ids.push(a.id); });
      return ids;
    }
    function itemOptions() {
      var tags = [];
      (B.ctx.items || []).forEach(function (it) { if (it.keyTag && tags.indexOf(it.keyTag) < 0) tags.push(it.keyTag); });
      (B.ctx.abilities || []).forEach(function (a) { (a.grantedByKeyTags || []).forEach(function (t) { if (tags.indexOf(t) < 0) tags.push(t); }); });
      return tags.map(function (t) {
        var names = (B.ctx.items || []).filter(function (i) { return i.keyTag === t; }).map(function (i) { return i.name; });
        return { value: t, label: (names.length ? names.join(' / ') : 'no item yet') + ' — ' + t };
      });
    }
    function abilityOptions() {
      return (B.ctx.abilities || []).map(function (a) { return { value: a.id, label: a.name + (a.baseline ? ' (everyone)' : ' (needs an item)') }; });
    }
    function conditionSources() {
      var out = [];
      var g = room() || {};
      (g.plates || []).forEach(function (p) { out.push({ id: p.id, label: '◫ ' + (p.name || p.id), states: ['pressed', 'up'] }); });
      (g.sensors || []).forEach(function (s) { out.push({ id: s.id, label: '◆ ' + (s.name || s.id), states: ['lit', 'dark'] }); });
      (g.lasers || []).forEach(function (l) { out.push({ id: l.id, label: '◉ ' + (l.name || l.id), states: ['broken', 'on'] }); });
      (B.puzzle.elements || []).forEach(function (e) {
        if (e && e.states && e.states.length > 1) out.push({ id: e.id, label: (e.name || e.id), states: e.states });
      });
      return out;
    }

    // ---------------------------------------------------------------- 0 · help
    function buildHelp(body) {
      var ol = el('ol', 'b-help');
      [
        ['Goal', 'Name the puzzle and pick the area the player must reach.'],
        ['Areas', 'Add the places the player can stand: ground, ledges, cliff tops, a vault. Give each a height level (1 level ≈ one jump). Tick "Top-down room" for a push-block or light-beam room.'],
        ['Room', 'If you have a room, paint it: walls, floor, pits, crates, pressure plates, emitters, mirrors and light switches. Paint here or on the stage.'],
        ['Pieces', 'Connect the areas with pieces — a jump, a pushable step, a lift, a gate and what opens it. Every piece asks only for what it needs.'],
        ['Routes', 'The solver finds every way to solve the puzzle and what each needs (items, abilities, parts). Click "Use these routes". A generator keeps some of these routes per seed.'],
        ['Where', 'Say where it may appear. Terrain (cliffs, walls) is worked out from the areas automatically.'],
      ].forEach(function (s) {
        var li = el('li');
        li.appendChild(el('b', null, s[0] + ' — '));
        li.appendChild(document.createTextNode(s[1]));
        ol.appendChild(li);
      });
      body.appendChild(ol);
      body.appendChild(el('p', 'b-intro', 'Press ✎ Arrange above the stage to drag areas and pieces into place; ▶ Play to try it. The Test tab plays each route; Advanced shows the rules the pieces generate.'));
    }

    // ---------------------------------------------------------------- 1 · goal
    function buildGoal(body) {
      var p = B.puzzle;
      body.appendChild(row('Name', input(p.name, function (v) { p.name = v; }, { name: 'name' })));
      body.appendChild(row('Story', input(p.description, function (v) { setOrDelete(p, 'description', v); }, { multiline: true, placeholder: 'What the player sees and why it matters', name: 'description' })));
      p.goal = p.goal || {};
      body.appendChild(row('Player must reach', select(zoneOptions(), p.goal.zone, function (v) {
        p.goal.zone = v;
        (p.rewardSlots || []).forEach(function (r) { r.zone = v; });
      }, { name: 'goal' })));
      if (p.goal.states && Object.keys(p.goal.states).length) body.appendChild(el('p', 'f-hint', 'Also needs element states (edit in Advanced).'));
      var hasChest = (p.rewardSlots || []).length > 0;
      body.appendChild(check('A treasure chest waits in the goal area (a reward slot for the generator)', hasChest, function (on) {
        if (on) p.rewardSlots = [{ id: 'reward', zone: p.goal.zone || p.start, accepts: ['Chest'] }];
        else delete p.rewardSlots;
      }));
    }

    // ---------------------------------------------------------------- 2 · areas
    var LEVELS = ['Ground', '1 — one jump up', '2 — a step and a jump', '3 — a high cliff', '4', '5', '6'];
    function buildAreas(body) {
      var p = B.puzzle;
      zones().forEach(function (z, i) {
        var c = el('div', 'f-card b-card');
        c.dataset.zone = z.id;
        c.dataset.path = 'zones[' + i + ']';
        if (B.selected && B.selected.kind === 'zone' && B.selected.id === z.id) c.classList.add('selected');
        var head = el('div', 'f-card-head');
        var name = input(z.name || '', function (v) { z.name = v; }, { name: 'zoneName', placeholder: z.id });
        name.classList.add('b-title-input');
        head.appendChild(name);
        var isStart = p.start === z.id;
        head.appendChild(button(isStart ? '★ Start' : '☆ Start', function () { p.start = z.id; emit(true); }, 'ghost small' + (isStart ? ' on' : ''), 'The player enters here'));
        if (p.goal && p.goal.zone === z.id) head.appendChild(el('span', 'b-goal', '⚑ Goal'));
        head.appendChild(button('✕', function () {
          if (zones().length <= 1) return;
          p.zones = p.zones.filter(function (x) { return x !== z; });
          if (p.grid && p.grid.zone === z.id) delete p.grid;
          emit(true);
        }, 'ghost x', 'Remove area'));
        c.appendChild(head);
        var g = el('div', 'f-grid2');
        g.appendChild(row('Height', select(LEVELS.map(function (l, k) { return { value: String(k), label: k + ' · ' + l }; }), String(z.elevation), function (v) { z.elevation = Number(v); }, { name: 'elevation' })));
        g.appendChild(row('Terrain', select([{ value: 'auto', label: 'automatic' }, { value: 'cliff', label: 'cliff' }, { value: 'tallCliff', label: 'tall cliff' },
          { value: 'castleWall', label: 'castle wall' }, { value: 'none', label: 'none (already there)' }], z.terrain || 'auto', function (v) { setOrDelete(z, 'terrain', v === 'auto' ? undefined : v); })));
        c.appendChild(g);
        // Depth in the 3D world (optional): where along z (away from the camera) the area sits.
        var setL = function (k2, v) {
          z.layout = z.layout || {};
          if (v === undefined) delete z.layout[k2]; else z.layout[k2] = v;
        };
        var d3 = el('div', 'f-grid2');
        d3.appendChild(row('Depth: centre z', input(z.layout && z.layout.z, function (v) { setL('z', v); }, { number: true, placeholder: 'auto', name: 'zoneZ' })));
        d3.appendChild(row('Depth: size', input(z.layout && z.layout.depth, function (v) { setL('depth', v); }, { number: true, placeholder: 'auto', name: 'zoneDepth' })));
        c.appendChild(d3);
        var isRoom = !!(room() && room().zone === z.id);
        c.appendChild(check('Top-down room (push blocks, light beams)', isRoom, function (on) {
          if (on) {
            if (room() && room().zone !== z.id && !window.confirm('Only one room per puzzle: move the room to "' + (z.name || z.id) + '"?')) return;
            if (room()) room().zone = z.id;
            else {
              p.grid = E.gridTemplate(z.id);
              var taken = allIds();
              p.grid.blocks.forEach(function (b) { b.id = uniqueId('crate', taken); taken.push(b.id); b.name = 'Crate'; });
              (p.grid.plates || []).forEach(function (x) { x.id = uniqueId('plate', taken); taken.push(x.id); x.name = 'Plate'; });
            }
            B.open.room = true;
          } else if (!room() || window.confirm('Remove the room and everything painted in it?')) {
            delete p.grid;
          }
        }));
        var idRow = el('div', 'b-id');
        idRow.appendChild(el('span', 'f-hint', 'id'));
        idRow.appendChild(input(z.id, function (v) {
          v = v.trim();
          if (!ID_RE.test(v) || zones().some(function (x) { return x.id === v; })) return;
          replace(E.renamePuzzleRef(p, 'zone', z.id, v));
        }, { commit: true, cls: 'id small', name: 'zoneId' }));
        c.appendChild(idRow);
        c.appendChild(el('div', 'f-issues'));
        body.appendChild(c);
      });
      body.appendChild(button('+ Area', function () {
        var right = -Infinity;
        zones().forEach(function (z) { if (z.layout && typeof z.layout.x === 'number') right = Math.max(right, z.layout.x + (z.layout.width || 4) / 2); });
        var id = uniqueId('area', zones().map(function (z) { return z.id; }));
        var z = { id: id, name: 'New Area', elevation: 0, layout: { x: isFinite(right) ? right + 3 : 0, width: 4 } };
        p.zones.push(z);
        B.selected = { kind: 'zone', id: id };
        emit(true);
      }, 'add'));
    }

    // ---------------------------------------------------------------- 3 · room
    function buildRoom(body) {
      var p = B.puzzle, g = room();
      if (!g) {
        body.appendChild(el('p', 'b-intro', 'No room yet. Tick “Top-down room” on an area to add one: a grid where crates slide one cell per push, pressure plates react to weight, and emitters’ beams bounce off mirrors and the Ricochet Shield.'));
        return;
      }
      var bar = el('div', 'b-room-bar');
      bar.appendChild(button('🖌 Paint on the stage', function () { hooks.onArrange('room'); }, 'ghost small'));
      bar.appendChild(el('span', 'f-hint', 'Room: ' + zoneName(g.zone) + ' · ' + (g.map[0] || '').length + '×' + g.map.length));
      body.appendChild(bar);
      // Tools
      var groups = {};
      ROOM_TOOLS.forEach(function (t) { (groups[t.group] = groups[t.group] || []).push(t); });
      Object.keys(groups).forEach(function (gname) {
        var tb = el('div', 'f-tools');
        tb.appendChild(el('span', 'b-tool-group', gname));
        groups[gname].forEach(function (t) {
          var b = button(t.label, function () { B.tool = t.id; render(B.puzzle, B.ctx); }, 'tool' + (B.tool === t.id ? ' on' : ''));
          b.dataset.tool = t.id;
          tb.appendChild(b);
        });
        body.appendChild(tb);
      });
      if (B.tool === 'laser') {
        body.appendChild(row('Beam direction', select([{ value: 'N', label: '↑ north' }, { value: 'E', label: '→ east' }, { value: 'S', label: '↓ south' }, { value: 'W', label: '← west' }],
          B.laserDir, function (v) { B.laserDir = v; }, { structural: false })));
      }
      if (B.tool === 'mirror') {
        body.appendChild(row('Mirror angle', select([{ value: '/', label: '/  (turns the beam)' }, { value: '\\', label: '\\  (turns the beam)' }, { value: '|', label: '|  (sends east/west beams back)' }, { value: '-', label: '—  (sends north/south beams back)' }],
          B.mirrorAngle, function (v) { B.mirrorAngle = v; }, { structural: false })));
        var tw = el('label', 'f-check');
        var cb = el('input'); cb.type = 'checkbox'; cb.checked = B.mirrorTurnable;
        cb.addEventListener('change', function () { B.mirrorTurnable = cb.checked; });
        tw.appendChild(cb); tw.appendChild(el('span', null, 'The player can turn it'));
        body.appendChild(tw);
      }
      // Board
      var cols = g.map.length ? g.map[0].length : 0, rows = g.map.length;
      var board = el('div', 'f-board');
      board.style.gridTemplateColumns = 'repeat(' + cols + ', 24px)';
      for (var y = 0; y < rows; y++) for (var x = 0; x < cols; x++) board.appendChild(boardCell(x, y));
      body.appendChild(board);
      var size = el('div', 'f-size');
      size.appendChild(button('− col', function () { if (cols > 3) { g.map = g.map.map(function (r) { return r.slice(0, -2) + r.slice(-1); }); emit(true); } }, 'ghost small'));
      size.appendChild(button('+ col', function () { g.map = g.map.map(function (r, i) { return i === 0 || i === rows - 1 ? r + '#' : r.slice(0, -1) + '.#'; }); emit(true); }, 'ghost small'));
      size.appendChild(button('− row', function () { if (rows > 3) { g.map = g.map.slice(0, -2).concat([g.map[rows - 1]]); emit(true); } }, 'ghost small'));
      size.appendChild(button('+ row', function () { g.map = g.map.slice(0, -1).concat(['#' + new Array(cols - 1).join('.') + '#', g.map[rows - 1]]); emit(true); }, 'ghost small'));
      body.appendChild(row('Size', size));
      body.appendChild(check('Resettable — leaving and re-entering puts the crates back (no soft-locks)', g.resettable, function (on) { setOrDelete(g, 'resettable', on || undefined); }));
      var shieldOpts = [{ value: '', label: 'nothing (no held reflector)' }].concat(itemOptions());
      body.appendChild(row('The player can angle', select(shieldOpts, g.shield ? g.shield.keyTag : '', function (v) {
        if (v) g.shield = { keyTag: v }; else delete g.shield;
      }, { name: 'shield' }), 'as a mirror in the beam (e.g. the Ricochet Shield)'));
      // Objects
      var objs = [];
      (g.blocks || []).forEach(function (o) { objs.push({ kind: 'blocks', icon: '▣', o: o }); });
      (g.plates || []).forEach(function (o) { objs.push({ kind: 'plates', icon: o.heavy ? '⚖' : '◫', o: o }); });
      (g.lasers || []).forEach(function (o) { objs.push({ kind: 'lasers', icon: '◉', o: o }); });
      (g.mirrors || []).forEach(function (o) { objs.push({ kind: 'mirrors', icon: '╱', o: o }); });
      (g.sensors || []).forEach(function (o) { objs.push({ kind: 'sensors', icon: '◆', o: o }); });
      if (objs.length) {
        body.appendChild(el('div', 'f-sub', 'Objects in the room'));
        objs.forEach(function (ob) {
          var r = el('div', 'b-obj');
          r.dataset.object = ob.o.id;
          r.appendChild(el('span', 'b-obj-icon', ob.icon));
          var nm = input(ob.o.name || '', function (v) { setOrDelete(ob.o, 'name', v); }, { placeholder: ob.o.id });
          nm.classList.add('small');
          r.appendChild(nm);
          r.appendChild(el('span', 'f-hint', '@ ' + ob.o.at.join(',')));
          if (ob.kind === 'plates') {
            r.appendChild(select([{ value: 'light', label: 'player or crate' }, { value: 'heavy', label: 'crates only' }], ob.o.heavy ? 'heavy' : 'light', function (v) { setOrDelete(ob.o, 'heavy', v === 'heavy' || undefined); }));
          } else if (ob.kind === 'lasers') {
            r.appendChild(select(['N', 'E', 'S', 'W'].map(function (d) { return { value: d, label: '→ ' + d }; }), ob.o.dir, function (v) { ob.o.dir = v; }));
            var bl = el('label', 'f-check');
            var bc = el('input'); bc.type = 'checkbox'; bc.checked = !!ob.o.breakable;
            bc.addEventListener('change', function () { setOrDelete(ob.o, 'breakable', bc.checked || undefined); emit(true); });
            bl.appendChild(bc); bl.appendChild(el('span', null, 'breaks if hit'));
            r.appendChild(bl);
          } else if (ob.kind === 'mirrors') {
            r.appendChild(select(['/', '\\', '|', '-'].map(function (a) { return { value: a }; }), ob.o.angle, function (v) {
              ob.o.angle = v;
              if (ob.o.angles && ob.o.angles.indexOf(v) < 0) ob.o.angles = turnPair(v);
            }));
            var tl = el('label', 'f-check');
            var tc = el('input'); tc.type = 'checkbox'; tc.checked = !!(ob.o.angles && ob.o.angles.length > 1);
            tc.addEventListener('change', function () { if (tc.checked) ob.o.angles = turnPair(ob.o.angle); else delete ob.o.angles; emit(true); });
            tl.appendChild(tc); tl.appendChild(el('span', null, 'turnable'));
            r.appendChild(tl);
          }
          r.appendChild(button('✕', function () {
            g[ob.kind] = g[ob.kind].filter(function (x) { return x !== ob.o; });
            if (ob.kind !== 'blocks' && !g[ob.kind].length) delete g[ob.kind];
            emit(true);
          }, 'ghost x'));
          body.appendChild(r);
        });
      }
    }
    function turnPair(a) { return a === '/' || a === '\\' ? ['/', '\\'] : ['|', '-']; }

    function boardCell(x, y) {
      var g = room();
      var ch = g.map[y].charAt(x) || '#';
      var b = el('button', 'f-gcell ' + (ch === '#' ? 'wall' : ch === '~' ? 'pit' : 'floor'));
      b.type = 'button';
      b.dataset.cell = x + ',' + y;
      var at = function (c) { return Array.isArray(c) && c[0] === x && c[1] === y; };
      var marks = [];
      var find = function (k) { return (g[k] || []).find(function (o) { return o && at(o.at); }); };
      var plate = find('plates');
      if (plate) { b.classList.add(plate.heavy ? 'heavy' : 'plate'); marks.push(plate.heavy ? '⚖' : '◫'); }
      if (find('blocks')) { b.classList.add('block'); marks.push('▣'); }
      var las = find('lasers'); if (las) { b.classList.add('laser'); marks.push({ N: '⇡', E: '⇢', S: '⇣', W: '⇠' }[las.dir] || '◉'); }
      var mir = find('mirrors'); if (mir) { b.classList.add('mirror'); marks.push(mir.angle === '-' ? '—' : mir.angle); }
      if (find('sensors')) { b.classList.add('sensor'); marks.push('◆'); }
      if (at(g.entry)) { b.classList.add('entry'); marks.push('⌂'); }
      (B.puzzle.pieces || []).forEach(function (pc) { if (pc && at(pc.cell)) { b.classList.add('elem'); marks.push('✦'); } });
      b.textContent = marks.join('');
      b.title = x + ',' + y;
      b.addEventListener('click', function () { paint([x, y], 'start'); paint(null, 'end'); });
      return b;
    }

    /** Applies the current room tool to a cell (from the board or the stage). phase: start | drag | end. */
    function paint(cell, phase) {
      var p = B.puzzle, g = room();
      if (phase === 'end') { if (B.painted) { B.painted = false; emit(true); } return; }
      if (!g || !cell) return;
      var x = cell[0], y = cell[1];
      if (y < 0 || y >= g.map.length || x < 0 || x >= g.map[0].length) return;
      var t = B.tool;
      // Objects are placed on click only; terrain can be dragged across cells.
      if (phase === 'drag' && ['wall', 'floor', 'pit'].indexOf(t) < 0) return;
      var at = function (c) { return Array.isArray(c) && c[0] === x && c[1] === y; };
      var tile = g.map[y].charAt(x);
      var setChar = function (ch) { var r = g.map[y]; g.map[y] = r.slice(0, x) + ch + r.slice(x + 1); };
      var removeAt = function (kinds) {
        kinds.forEach(function (k) { if (g[k]) g[k] = g[k].filter(function (o) { return !at(o.at); }); });
        ['plates', 'lasers', 'mirrors', 'sensors'].forEach(function (k) { if (g[k] && !g[k].length) delete g[k]; });
      };
      var occupied = function () { return ['blocks', 'lasers', 'mirrors', 'sensors'].some(function (k) { return (g[k] || []).some(function (o) { return at(o.at); }); }); };
      var taken = allIds();
      var add = function (k, base, obj) {
        g[k] = g[k] || [];
        obj.id = uniqueId(base, taken);
        obj.at = [x, y];
        g[k].push(obj);
      };
      if (t === 'wall' || t === 'floor' || t === 'pit') {
        if (t !== 'floor' && at(g.entry)) return;
        setChar(t === 'wall' ? '#' : t === 'pit' ? '~' : '.');
        if (t !== 'floor') removeAt(t === 'wall' ? ['blocks', 'plates', 'mirrors'] : ['blocks', 'plates', 'mirrors', 'lasers', 'sensors']);
      } else if (t === 'entry') {
        if (tile !== '.' || occupied()) return;
        g.entry = [x, y];
      } else if (t === 'erase') {
        removeAt(['blocks', 'plates', 'lasers', 'mirrors', 'sensors']);
      } else if (t === 'crate') {
        if ((g.blocks || []).some(function (o) { return at(o.at); })) removeAt(['blocks']);
        else { if (tile !== '.' || occupied() || at(g.entry)) return; add('blocks', 'crate', { name: 'Crate' }); }
      } else if (t === 'plate' || t === 'heavy') {
        if ((g.plates || []).some(function (o) { return at(o.at); })) removeAt(['plates']);
        else { if (tile !== '.') return; add('plates', 'plate', t === 'heavy' ? { name: 'Heavy Plate', heavy: true } : { name: 'Plate' }); }
      } else if (t === 'laser') {
        if ((g.lasers || []).some(function (o) { return at(o.at); })) removeAt(['lasers']);
        else { if (tile === '~' || occupied() || at(g.entry)) return; add('lasers', 'emitter', { name: 'Emitter', dir: B.laserDir, breakable: true }); }
      } else if (t === 'mirror') {
        if ((g.mirrors || []).some(function (o) { return at(o.at); })) removeAt(['mirrors']);
        else {
          if (tile !== '.' || occupied() || at(g.entry)) return;
          var m = { name: 'Mirror', angle: B.mirrorAngle };
          if (B.mirrorTurnable) m.angles = turnPair(B.mirrorAngle);
          add('mirrors', 'mirror', m);
        }
      } else if (t === 'sensor') {
        if ((g.sensors || []).some(function (o) { return at(o.at); })) removeAt(['sensors']);
        else { if (tile === '~' || occupied() || at(g.entry)) return; add('sensors', 'light_switch', { name: 'Light Switch' }); }
      }
      B.painted = true;
      if (phase === 'start' && ['wall', 'floor', 'pit'].indexOf(t) < 0) { B.painted = false; emit(true); }
      else hooks.onChange(B.puzzle, { structural: false });
    }

    // ---------------------------------------------------------------- 4 · pieces
    function buildPieces(body) {
      var p = B.puzzle;
      p.pieces = p.pieces || [];
      var cat = E.pieceCatalog();
      var palette = el('div', 'b-palette');
      [['ways', 'Ways between areas'], ['openers', 'Things that open gates']].forEach(function (grp) {
        palette.appendChild(el('div', 'f-sub', grp[1]));
        var wrap = el('div', 'b-palette-grid');
        cat.filter(function (c) { return c.group === grp[0]; }).forEach(function (c) {
          var b = el('button', 'b-tile');
          b.type = 'button';
          b.dataset.pieceType = c.type;
          b.title = c.summary;
          b.appendChild(el('span', 'b-tile-icon', c.icon));
          var t = el('span', 'b-tile-text');
          t.appendChild(el('span', 'b-tile-name', c.name));
          t.appendChild(el('span', 'b-tile-sum', c.summary));
          b.appendChild(t);
          b.addEventListener('click', function () { addPiece(c); });
          wrap.appendChild(b);
        });
        palette.appendChild(wrap);
      });
      if (!p.pieces.length) body.appendChild(el('p', 'b-intro', 'No pieces yet. Pick one below to connect your areas.'));
      p.pieces.forEach(function (pc, i) { if (pc) body.appendChild(pieceCard(pc, i, cat)); });
      body.appendChild(palette);
    }

    function addPiece(c) {
      var p = B.puzzle;
      var zs = zones();
      var start = p.start || (zs[0] && zs[0].id);
      var startZone = zs.find(function (z) { return z.id === start; }) || zs[0];
      var other = zs.filter(function (z) { return z.id !== start; }).sort(function (a, b) { return b.elevation - a.elevation; })[0];
      var pc = { id: uniqueId(slug(c.type === 'remote_switch' ? 'switch' : c.type === 'opens_when' ? 'opener' : c.type), allIds()), type: c.type };
      var gates = (p.pieces || []).filter(function (q) { return q && q.type === 'gate'; });
      c.fields.forEach(function (f) {
        if (f.default !== undefined) pc[f.key] = f.default;
        if (f.key === 'from' || f.key === 'zone') pc[f.key] = start;
        if (f.key === 'to' && other) pc[f.key] = other.id;
        if (f.key === 'opens' && gates.length) pc[f.key] = gates[gates.length - 1].id;
        if (f.key === 'x' && startZone) pc.x = startZone.layout && typeof startZone.layout.x === 'number' ? startZone.layout.x : 0;
        if (f.key === 'when') pc.when = [];
      });
      if (c.type === 'push_step' && other && other.layout) pc.stepX = Math.round((other.layout.x + other.layout.width / 2 + 0.8) * 10) / 10;
      if (c.type === 'opens_when') {
        var src = conditionSources().filter(function (s) { return s.states[0] === 'pressed' || s.states[0] === 'lit' || s.states[0] === 'broken'; });
        pc.when = src.slice(0, 1).map(function (s) { return { id: s.id, state: s.states[0] }; });
      }
      p.pieces.push(pc);
      B.selected = { kind: 'piece', id: pc.id };
      B.open.pieces = true;
      emit(true);
      setTimeout(function () { selectCard(B.selected); }, 0);
    }

    function pieceCard(pc, i, cat) {
      var p = B.puzzle;
      var c = cat.find(function (x) { return x.type === pc.type; }) || { name: pc.type, icon: '?', summary: 'Unknown piece type', fields: [] };
      var card = el('div', 'f-card b-card b-piece');
      card.dataset.piece = pc.id;
      card.dataset.path = 'pieces[' + i + ']';
      if (B.selected && B.selected.kind === 'piece' && B.selected.id === pc.id) card.classList.add('selected');
      var head = el('div', 'f-card-head');
      head.appendChild(el('span', 'b-piece-icon', c.icon));
      var name = input(pc.name || '', function (v) { setOrDelete(pc, 'name', v); }, { placeholder: c.name, name: 'pieceName' });
      name.classList.add('b-title-input');
      head.appendChild(name);
      head.appendChild(button('✕', function () { p.pieces.splice(i, 1); emit(true); }, 'ghost x', 'Remove piece'));
      card.appendChild(head);
      card.appendChild(el('div', 'b-piece-sum', c.name + ' — ' + c.summary));
      var roomZone = room() && room().zone;
      c.fields.forEach(function (f) {
        if (f.roomOnly && !(roomZone && (pc.from === roomZone || pc.zone === roomZone || pc.to === roomZone))) return;
        if (f.key === 'x' && roomZone && (pc.from === roomZone || pc.zone === roomZone) && pc.cell) return;
        var ctl;
        var set = function (v) { setOrDelete(pc, f.key, v); };
        if (f.kind === 'zone') ctl = select(zoneOptions(), pc[f.key], set, { name: f.key });
        else if (f.kind === 'item') ctl = select(itemOptions(), pc[f.key], set, { name: f.key });
        else if (f.kind === 'ability') ctl = select(abilityOptions(), pc[f.key], set, { name: f.key });
        else if (f.kind === 'choice') ctl = select(f.options.map(function (o) { return { value: o }; }), pc[f.key] || f.default, set, { name: f.key });
        else if (f.kind === 'number') ctl = input(pc[f.key], set, { number: true, name: f.key, placeholder: 'auto' });
        else if (f.kind === 'piece') {
          var opts = (p.pieces || []).filter(function (q) { return q && q.type === f.pieceType; }).map(function (q) { return { value: q.id, label: q.name || q.id }; });
          ctl = opts.length ? select(opts, pc[f.key], set, { name: f.key }) : el('span', 'f-hint', 'Add a “Gate / door” piece first.');
        } else if (f.kind === 'cell') {
          ctl = el('span', 'f-cell');
          var xs = input(pc.cell ? pc.cell[0] : '', function () {}, { number: true, step: '1', cls: 'num small', placeholder: 'x' });
          var ys = input(pc.cell ? pc.cell[1] : '', function () {}, { number: true, step: '1', cls: 'num small', placeholder: 'y' });
          var commit = function () {
            if (xs.value === '' || ys.value === '') { if (xs.value === '' && ys.value === '') delete pc.cell; return; }
            pc.cell = [Math.round(Number(xs.value)), Math.round(Number(ys.value))];
          };
          xs.addEventListener('input', commit);
          ys.addEventListener('input', commit);
          ctl.appendChild(xs);
          ctl.appendChild(ys);
          ctl.appendChild(button('📍 Pick', function () { hooks.onPickCell(pc.id, 'cell'); }, 'ghost small', 'Click the cell on the stage'));
        } else if (f.kind === 'conditions') {
          ctl = conditionsEditor(pc);
        }
        if (ctl) card.appendChild(row(f.label, ctl, f.help));
      });
      card.appendChild(el('div', 'f-issues'));
      return card;
    }

    function conditionsEditor(pc) {
      var box = el('div', 'f-map');
      var src = conditionSources();
      pc.when = Array.isArray(pc.when) ? pc.when : [];
      pc.when.forEach(function (cnd, i) {
        var r = el('div', 'f-map-row');
        var idSel = el('select', 'f-input');
        src.forEach(function (s) { var o = el('option', null, s.label); o.value = s.id; idSel.appendChild(o); });
        if (!src.some(function (s) { return s.id === cnd.id; })) { var o = el('option', null, (cnd.id || '?') + ' (missing)'); o.value = cnd.id || ''; idSel.insertBefore(o, idSel.firstChild); }
        idSel.value = cnd.id || '';
        idSel.addEventListener('change', function () {
          var s = src.find(function (x) { return x.id === idSel.value; });
          pc.when[i] = { id: idSel.value, state: s ? s.states[0] : '' };
          emit(true);
        });
        r.appendChild(idSel);
        r.appendChild(el('span', 'f-op', 'is'));
        var s = src.find(function (x) { return x.id === cnd.id; });
        var stSel = el('select', 'f-input');
        (s ? s.states : [cnd.state]).forEach(function (st) { var o = el('option', null, st); o.value = st; stSel.appendChild(o); });
        stSel.value = cnd.state;
        stSel.addEventListener('change', function () { pc.when[i].state = stSel.value; emit(true); });
        r.appendChild(stSel);
        r.appendChild(button('✕', function () { pc.when.splice(i, 1); emit(true); }, 'ghost x'));
        box.appendChild(r);
      });
      if (src.length) {
        box.appendChild(button('+ condition', function () { pc.when.push({ id: src[0].id, state: src[0].states[0] }); emit(true); }, 'ghost small'));
      } else {
        box.appendChild(el('span', 'f-hint', 'Paint plates, light switches or emitters in a room first.'));
      }
      return box;
    }

    // ---------------------------------------------------------------- 5 · routes
    function sameRoute(sol, r) {
      var parts = list(sol.parts).slice().sort().join(',');
      return parts === r.parts.slice().sort().join(',') && E.loadoutAtoms(B.puzzle, B.ctx.abilities || [], sol.loadout || {}).join(',') === r.atoms.join(',');
    }
    function buildRoutes(body) {
      var p = B.puzzle;
      var d = B.discovery;
      var status = el('p', 'b-intro');
      body.appendChild(status);
      if (!d) { status.textContent = 'The solver is looking for every way to solve this puzzle…'; status.classList.add('analysing'); return; }
      if (d.error) { status.textContent = 'Fix the problems in the Issues tab so the solver can play the puzzle.'; return; }
      if (!d.routes.length) { status.textContent = 'The solver found no way to reach the goal yet. Add pieces that connect the start to the goal.'; return; }
      status.textContent = 'The solver found ' + d.routes.length + ' way' + (d.routes.length === 1 ? '' : 's') + ' to solve it' + (d.truncated ? ' (search stopped early — the puzzle is large)' : '') + '. Each is a route a generator can keep or drop per seed.';
      var declared = (p.solutions || []).filter(Boolean);
      var matched = {};
      // Exact matches first, then "the same route with different parts" (same items, overlapping parts).
      var pairs = d.routes.map(function (r) {
        var sol = declared.find(function (s) { return !matched[s.id] && sameRoute(s, r); });
        if (sol) matched[sol.id] = true;
        return { r: r, sol: sol, changed: false };
      });
      pairs.forEach(function (pr) {
        if (pr.sol) return;
        var atoms = pr.r.atoms.join(',');
        var best = null, score = 0;
        declared.forEach(function (s) {
          if (matched[s.id] || E.loadoutAtoms(p, B.ctx.abilities || [], s.loadout || {}).join(',') !== atoms) return;
          var a = list(s.parts), b = pr.r.parts;
          var inter = a.filter(function (x) { return b.indexOf(x) >= 0; }).length;
          var sc = inter / Math.max(1, new Set(a.concat(b)).size);
          if (sc > score) { score = sc; best = s; }
        });
        if (best && score >= 0.34) { matched[best.id] = true; pr.sol = best; pr.changed = true; }
      });
      pairs.forEach(function (pr) {
        var r = pr.r, sol = pr.sol;
        var card = el('div', 'f-card b-card b-route' + (sol ? (pr.changed ? ' changed' : '') : ' new'));
        card.dataset.route = r.id;
        var head = el('div', 'f-card-head');
        if (sol) {
          var nm = input(sol.name, function (v) { sol.name = v; }, { name: 'routeName' });
          nm.classList.add('b-title-input');
          head.appendChild(nm);
        } else {
          head.appendChild(el('span', 'f-card-title', r.name));
          head.appendChild(el('span', 'b-new', 'new'));
        }
        if (pr.changed) head.appendChild(el('span', 'b-new', 'updated'));
        var kindLabel = { movement: 'Movement', item: 'Item', both: 'Item + Movement', free: 'Free' }[r.kind] || r.kind;
        head.appendChild(el('span', 'kind ' + r.kind, kindLabel));
        card.appendChild(head);
        var req = el('div', 'req-row');
        if (!r.atoms.length) req.appendChild(el('span', 'req ability', 'jump / push only'));
        r.atoms.forEach(function (a) {
          var tag = a.indexOf('tag:') === 0 ? a.slice(4) : null;
          var it = tag ? (B.ctx.items || []).find(function (i) { return i.keyTag === tag; }) : null;
          var chip = el('span', 'req ' + (tag ? 'tag' : 'granted'));
          if (it && it.sprite) { var img = el('img'); img.src = '/api/sprite?path=' + encodeURIComponent(it.sprite); chip.appendChild(img); }
          chip.appendChild(document.createTextNode(tag ? (it ? it.name : tag + ' (no item)') : a.slice(8)));
          req.appendChild(chip);
        });
        card.appendChild(req);
        var steps = el('div', 'steps');
        E.summarizePath(r.path).forEach(function (id, i) {
          if (i) steps.appendChild(document.createTextNode('→'));
          steps.appendChild(el('span', 'st', id));
        });
        card.appendChild(steps);
        if (r.parts.length) card.appendChild(el('div', 'f-hint', 'Uses: ' + r.parts.join(', ') + ' — dropped when a generator drops this route.'));
        if (pr.changed) {
          var was = list(sol.parts);
          var added = r.parts.filter(function (x) { return was.indexOf(x) < 0; });
          var gone = was.filter(function (x) { return r.parts.indexOf(x) < 0; });
          card.appendChild(el('div', 'f-issue warning', 'Its parts changed' + (added.length ? ' — now also uses ' + added.join(', ') : '') + (gone.length ? ' — no longer uses ' + gone.join(', ') : '') + '. “Use these routes” updates it.'));
        }
        if (sol && sol.description !== undefined) card.appendChild(row('Note', input(sol.description, function (v) { setOrDelete(sol, 'description', v); }, { multiline: true })));
        body.appendChild(card);
      });
      var stale = declared.filter(function (s) { return !matched[s.id]; });
      stale.forEach(function (s) {
        var card = el('div', 'f-card b-card b-route stale');
        card.appendChild(el('div', 'f-card-title', s.name || s.id));
        card.appendChild(el('div', 'f-issue error', 'Declared, but the solver no longer finds this way (or it now needs different items / parts).'));
        body.appendChild(card);
      });
      var inSync = stale.length === 0 && pairs.every(function (pr) { return pr.sol && !pr.changed; });
      var bar = el('div', 'btn-row');
      var useBtn = button(inSync ? '✓ Routes up to date' : 'Use these routes', function () { hooks.syncRoutes(); }, inSync ? 'ghost' : '');
      useBtn.dataset.action = 'sync-routes';
      useBtn.disabled = inSync;
      bar.appendChild(useBtn);
      body.appendChild(bar);
      var v = p.variation || {};
      var n = Math.max(1, declared.length);
      var opts = [];
      for (var k = 1; k <= n; k++) opts.push({ value: String(k), label: k + (k === 1 ? ' route' : ' routes') });
      body.appendChild(row('Generator keeps at least', select(opts, String(v.minSolutions || 1), function (val) {
        p.variation = p.variation || {};
        p.variation.minSolutions = Number(val);
      }), 'per seed — fewer routes kept makes items matter more'));
    }

    // ---------------------------------------------------------------- 6 · where
    function buildWhere(body) {
      var p = B.puzzle;
      var pl = p.placement || {};
      var sites = el('div', 'f-chips');
      (B.ctx.siteKinds || []).forEach(function (k) {
        var on = list(pl.sites).indexOf(k.id) >= 0;
        var c = button(k.name, function () {
          p.placement = p.placement || {};
          var next = list(p.placement.sites).slice();
          var i = next.indexOf(k.id);
          if (i >= 0) next.splice(i, 1); else next.push(k.id);
          setOrDelete(p.placement, 'sites', next);
          if (!Object.keys(p.placement).length) delete p.placement;
          emit(true);
        }, 'f-chip' + (on ? ' on' : ''), k.notes);
        c.dataset.site = k.id;
        sites.appendChild(c);
      });
      body.appendChild(row('Kinds of places', sites, 'caves, houses, the overworld, monuments — none picked = anywhere it fits'));
      var chips = el('div', 'f-chips');
      (B.ctx.biomes || []).forEach(function (b) {
        var on = list(pl.biomeIds).indexOf(b.id) >= 0;
        var c = button(b.name, function () {
          p.placement = p.placement || {};
          var next = list(p.placement.biomeIds).slice();
          var i = next.indexOf(b.id);
          if (i >= 0) next.splice(i, 1); else next.push(b.id);
          setOrDelete(p.placement, 'biomeIds', next);
          if (!Object.keys(p.placement).length) delete p.placement;
          emit(true);
        }, 'f-chip' + (on ? ' on' : ''));
        c.dataset.value = b.id;
        chips.appendChild(c);
      });
      body.appendChild(row('Biomes', chips, 'none picked = any biome'));
      body.appendChild(check('Keep out of safe havens', pl.excludeSafeHavens, function (on) {
        p.placement = p.placement || {};
        setOrDelete(p.placement, 'excludeSafeHavens', on || undefined);
        if (!Object.keys(p.placement).length) delete p.placement;
      }));
      var lay = p.layout || {};
      var g = el('div', 'f-grid2');
      g.appendChild(row('Footprint width', input(lay.width, function (v) { p.layout = p.layout || {}; setOrDelete(p.layout, 'width', v); }, { number: true })));
      g.appendChild(row('depth', input(lay.depth, function (v) { p.layout = p.layout || {}; setOrDelete(p.layout, 'depth', v); }, { number: true })));
      body.appendChild(g);
      var terr = (p.features || []).filter(function (f) { return f && f.source === '@terrain'; });
      body.appendChild(el('p', 'f-hint', (terr.length ? 'Terrain worked out from the areas: ' + terr.map(function (f) { return f.type + ' under ' + zoneName(f.zone); }).join(', ') + '. ' : 'No terrain needed. ') +
        'The World tab checks headroom and whether a site can host it; ⬚ 3D plan shows the layout.'));
    }

    // ---------------------------------------------------------------- render / issues
    function render(puzzle, ctx) {
      B.puzzle = puzzle;
      B.ctx = ctx || B.ctx;
      var scroll = root.scrollTop;
      root.innerHTML = '';
      if (!puzzle) return;
      puzzle.zones = puzzle.zones || [];
      root.appendChild(section('help', '?', 'How to build a puzzle', null, buildHelp));
      root.appendChild(section('goal', '1', 'Goal', null, buildGoal));
      root.appendChild(section('areas', '2', 'Areas', 'Places the player can stand. Height is in levels: one level is about one jump.', buildAreas));
      root.appendChild(section('room', '3', 'Room', null, buildRoom));
      root.appendChild(section('pieces', '4', 'Pieces', 'Each piece is a ready-made mechanic. It only asks for what it needs.', buildPieces));
      root.appendChild(section('routes', '5', 'Routes', null, buildRoutes));
      root.appendChild(section('where', '6', 'Where it can appear', null, buildWhere));
      root.scrollTop = scroll;
      setIssues(B.issues, B.compileIssues);
    }

    function setIssues(issues, compileIssues) {
      B.issues = issues || [];
      B.compileIssues = compileIssues || [];
      Array.prototype.forEach.call(root.querySelectorAll('.b-card .f-issues'), function (n) { n.innerHTML = ''; });
      Array.prototype.forEach.call(root.querySelectorAll('.b-card'), function (n) { n.classList.remove('err', 'warn'); });
      var badge = {};
      var note = function (card, msg, sev) {
        if (!card) return;
        var box = card.querySelector('.f-issues');
        if (!box) return;
        card.classList.add(sev === 'error' ? 'err' : card.classList.contains('err') ? 'err' : 'warn');
        box.appendChild(el('div', 'f-issue ' + sev, msg));
      };
      B.compileIssues.forEach(function (is) {
        note(root.querySelector('.b-piece[data-piece="' + (is.pieceId || '') + '"]') || root.querySelectorAll('.b-piece')[is.piece], is.message, 'error');
        badge.pieces = (badge.pieces || 0) + 1;
      });
      B.issues.forEach(function (is) {
        if (is.severity === 'info') return;
        var m = /^zones\[(\d+)\]/.exec(is.path || '');
        if (m) { note(root.querySelector('.b-card[data-path="zones[' + m[1] + ']"]'), is.message, is.severity); badge.areas = (badge.areas || 0) + 1; return; }
        if (/^grid/.test(is.path || '')) badge.room = (badge.room || 0) + 1;
        else if (/^solutions/.test(is.path || '')) badge.routes = (badge.routes || 0) + 1;
        else if (/^(goal|start|name)/.test(is.path || '')) badge.goal = (badge.goal || 0) + 1;
      });
      Array.prototype.forEach.call(root.querySelectorAll('.b-section'), function (sec) {
        var b = sec.querySelector('.f-issues-badge');
        var n = badge[sec.dataset.section];
        b.textContent = n ? n + ' !' : '';
        b.className = 'f-issues-badge' + (n ? ' warn' : '');
      });
    }

    function setDiscovery(d) {
      B.discovery = d;
      var sec = root.querySelector('.b-section[data-section="routes"] .f-body');
      if (!sec) return;
      sec.innerHTML = '';
      buildRoutes(sec);
    }

    function selectCard(sel) {
      B.selected = sel;
      Array.prototype.forEach.call(root.querySelectorAll('.b-card.selected'), function (n) { n.classList.remove('selected'); });
      if (!sel) return;
      var q = sel.kind === 'zone' ? '.b-card[data-zone="' + sel.id + '"]' : '.b-card[data-piece="' + sel.id + '"]';
      var card = root.querySelector(q);
      if (!card) return;
      var sec = card.closest('details');
      if (sec && !sec.open) { sec.open = true; B.open[sec.dataset.section] = true; }
      card.classList.add('selected');
      card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    return {
      render: render, setIssues: setIssues, setDiscovery: setDiscovery, select: selectCard, paint: paint,
      tool: function () { return B.tool; },
      state: function () { return B; },
    };
  }

  window.PuzzleBuild = { create: create };
})();
