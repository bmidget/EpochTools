/* Puzzle Builder — page controller. Engine: window.PuzzleEngine (/ui/engine.js), stage: window.PuzzleStage. */
(function () {
  'use strict';

  var E = window.PuzzleEngine;
  var DRAFT_PREFIX = 'puzzle-builder:draft:';
  var LAST_KEY = 'puzzle-builder:last';
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function stripOrigin(p) { var c = clone(p); delete c.origin; return c; }
  function canon(p) { return JSON.stringify(stripOrigin(p)); }
  function titleCase(id) { return String(id || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); }); }

  var S = {
    data: null,
    abilities: [],
    levelHeight: 1.2,
    ctx: null,
    items: [],
    itemSprites: {},
    masterIds: [],
    puzzles: {},
    saved: {},
    origin: {},
    id: null,
    puzzle: null,
    validation: null,
    layout: null,
    variant: null,
    kept: [],
    loadout: { keyTags: [], abilities: [] },
    state: null,
    history: [],
    busy: false,
    reachedGoal: false,
    roll: null,
    stage: null,
    form: null,
    build: null,
    discovery: null,
    compileIssues: [],
    arrange: { on: false, view: 'side' },
    planMode: false,
    kit: null,
    prefabs: { prefabs: [], animations: [] },
    sites: { siteKinds: [], examples: [] },
    world: null,
    pickCell: null,
    worker: null,
    seq: 0,
    pending: false,
    mins: null,
  };

  // ------------------------------------------------------------------------------------ boot
  function boot() {
    S.stage = window.PuzzleStage.create($('stageCanvas'), {
      onPick: onPick,
      onEpoch: function (ep) { banner(epochName(ep), 'epoch'); },
      onArrange: onStageArrange,
      onSelect: function (sel) { if (sel) { showTab('build'); S.build.select(sel); } },
      onPaint: onStagePaint,
    });
    S.build = window.PuzzleBuild.create($('buildRoot'), {
      onChange: function (p, info) { onEdit(p, info, 'build'); },
      onArrange: function (view) { setMode(true, view); },
      onPickCell: function (pieceId, key) {
        S.pickCell = { pieceId: pieceId, key: key };
        setMode(true, 'room');
        toast('Click the wall cell in the room for this piece.');
      },
      syncRoutes: function () { syncRoutes(false); },
    });
    S.form = window.PuzzleForm.create($('formRoot'), {
      onChange: function (p, info) { onEdit(p, info, 'form'); },
      openPiece: function (pieceId) { showTab('build'); S.build.select({ kind: 'piece', id: pieceId }); },
      solverPath: function (solId) {
        var r = S.validation && S.validation.analysis && S.validation.analysis.solutions.find(function (x) { return x && x.id === solId; });
        if (!r || !r.solved) { toast('The solver has no path for this route yet.', true); return null; }
        return r.path.slice();
      },
    });
    try {
      S.worker = new Worker('/ui/worker.js');
      S.worker.onmessage = onWorkerResult;
      S.worker.onerror = function () { S.worker = null; analyse(); };
    } catch (e) { S.worker = null; }
    Promise.all([
      fetch('/api/puzzles').then(function (r) { return r.json(); }),
      fetch('/api/puzzles?scope=master').then(function (r) { return r.json(); }),
    ]).then(function (res) {
      var data = res[0];
      S.masterIds = (res[1].file.puzzles || []).map(function (p) { return p.id; });
      S.data = data;
      S.abilities = data.file.abilities || [];
      S.levelHeight = data.file.levelHeight || 1.2;
      S.ctx = Object.assign({}, data.context, { abilities: S.abilities });
      S.prefabs = data.prefabs || S.prefabs;
      S.sites = data.sites || S.sites;
      S.world = data.world || null;
      S.formCtx = {
        abilities: S.abilities, items: data.items || [], epochs: data.epochs || [], biomes: data.biomes || [],
        setPieceTypes: data.context.setPieceTypes || [], elementKinds: E.puzzleDefaults().elementKinds, animations: E.puzzleDefaults().animations,
        siteKinds: (data.sites && data.sites.siteKinds) || [],
      };
      S.items = data.items || [];
      S.items.forEach(function (it) {
        if (!it.sprite || S.itemSprites[it.keyTag]) return;
        var img = new Image();
        img.src = '/api/sprite?path=' + encodeURIComponent(it.sprite);
        S.itemSprites[it.keyTag] = img;
      });
      (data.file.puzzles || []).forEach(function (p) {
        S.puzzles[p.id] = compileCopy(stripOrigin(p));
        S.saved[p.id] = canon(p);
        S.origin[p.id] = p.origin || 'master';
      });
      // Unsaved drafts (survive reloads / hot reload).
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf(DRAFT_PREFIX) !== 0) continue;
        try {
          var d = JSON.parse(localStorage.getItem(k));
          if (d && d.id) {
            S.puzzles[d.id] = compileCopy(d);
            if (!S.origin[d.id]) S.origin[d.id] = 'draft';
          }
        } catch (e) { /* ignore broken drafts */ }
      }
      fillHosts();
      wire();
      var want = (location.hash || '').slice(1) || localStorage.getItem(LAST_KEY);
      var ids = Object.keys(S.puzzles);
      selectPuzzle(S.puzzles[want] ? want : ids[0] || null);
      loadPlayer();
    }).catch(function (err) {
      toast('Could not load puzzles: ' + err.message, true);
    });
  }

  function loadPlayer() {
    fetch('/api/cast').then(function (r) { return r.json(); }).then(function (cast) {
      var v = cast && cast.player && cast.player.visual;
      if (!v) return;
      if (v.kind === 'rig') {
        window.PuzzleStage.renderRig(v.rig).then(function (r) {
          if (r) S.stage.setPlayer({ image: r.canvas, heightUnits: v.heightUnits * r.heightScale });
        });
      } else if (v.kind === 'image') {
        var img = new Image();
        img.onload = function () { S.stage.setPlayer({ image: img, heightUnits: v.heightUnits }); };
        img.src = '/api/sprite?path=' + encodeURIComponent(v.sprite);
      }
    }).catch(function () { /* paper-doll fallback */ });
  }

  function epochName(id) {
    var e = (S.data.epochs || []).find(function (x) { return x.id === id; });
    return e ? e.name : titleCase(id);
  }

  // ------------------------------------------------------------------------------------ puzzle selection & refresh
  function fillPuzzleSelect() {
    var sel = $('puzzleSelect');
    sel.innerHTML = '';
    Object.keys(S.puzzles).sort().forEach(function (id) {
      var o = el('option', null, (S.puzzles[id].name || id) + '  (' + id + ')' + (isDirty(id) ? ' ●' : ''));
      o.value = id;
      sel.appendChild(o);
    });
    sel.value = S.id || '';
  }

  function selectPuzzle(id) {
    S.id = id;
    S.discovery = null;
    S.compileIssues = [];
    S.puzzle = id ? S.puzzles[id] : null;
    if (id) { localStorage.setItem(LAST_KEY, id); history.replaceState(null, '', '#' + id); }
    S.kept = S.puzzle ? (S.puzzle.solutions || []).map(function (s) { return s.id; }) : [];
    S.roll = null;
    $('planBox').innerHTML = '';
    $('applyRollBtn').disabled = true;
    fillPuzzleSelect();
    refresh(true);
    setJsonText();
    renderForm();
  }

  function renderForm() {
    if (S.form && S.puzzle) S.form.render(S.puzzle, S.formCtx);
    if (S.build && S.puzzle) S.build.render(S.puzzle, S.formCtx);
    if (S.build) S.build.setDiscovery(S.discovery);
  }

  /** Rebuilds the rules generated by pieces, keeping the object (panels hold a reference to it). */
  function compileInPlace(p) {
    var c = E.compilePuzzle(p);
    S.compileIssues = c.issues || [];
    if (c.puzzle === p) return p;
    Object.keys(p).forEach(function (k) { if (!(k in c.puzzle)) delete p[k]; });
    Object.keys(c.puzzle).forEach(function (k) { p[k] = c.puzzle[k]; });
    return p;
  }
  function compileCopy(p) { return E.compilePuzzle(p).puzzle; }

  /**
   * Any edit (Build panel, Advanced form, stage arrange): compile, keep drafts / JSON in sync, refresh the preview.
   * The panel that made a structural edit re-renders itself; the other one is refreshed here.
   */
  function onEdit(p, info, sourcePanel) {
    var hadSolutions = (S.puzzle.solutions || []).map(function (s) { return s && s.id; });
    compileInPlace(p);
    S.puzzle = p;
    S.puzzles[S.id] = p;
    (p.solutions || []).forEach(function (s) { if (s && hadSolutions.indexOf(s.id) < 0 && S.kept.indexOf(s.id) < 0) S.kept.push(s.id); });
    saveDraft();
    setJsonText();
    refresh(!!(info && info.structural) && !stateFitsAfterEdit());
    if (info && info.structural) {
      if (sourcePanel !== 'form' && S.form) S.form.render(S.puzzle, S.formCtx);
      if (sourcePanel !== 'build' && S.build) { S.build.render(S.puzzle, S.formCtx); S.build.setDiscovery(S.discovery); }
    }
  }

  /** Declared routes := the routes the solver found (names kept where the route is the same). */
  function syncRoutes(auto) {
    if (!S.discovery || !S.discovery.routes) return;
    S.puzzle.solutions = E.syncSolutions(S.puzzle, S.discovery.routes, S.abilities);
    S.kept = S.puzzle.solutions.map(function (x) { return x.id; });
    onEdit(S.puzzle, { structural: true }, null);
    if (auto) toast('Found ' + S.puzzle.solutions.length + ' route(s) and added them — rename them in Build › Routes.');
  }

  // ------------------------------------------------------------------------------------ play / arrange modes
  function setPlanMode(on) {
    S.planMode = !!on;
    document.body.classList.toggle('planning', S.planMode);
    $('planCanvas').hidden = !S.planMode;
    $('planLegend').hidden = !S.planMode;
    $('modePlan').classList.toggle('on', S.planMode);
    if (S.planMode) {
      $('modePlay').classList.remove('on');
      $('modeArrange').classList.remove('on');
      $('arrangeViews').hidden = true;
      drawPlan();
    } else {
      $('modePlay').classList.toggle('on', !S.arrange.on);
      $('modeArrange').classList.toggle('on', S.arrange.on);
    }
  }

  function setMode(arrange, view) {
    if (S.planMode) setPlanMode(false);
    S.arrange.on = !!arrange;
    if (view) S.arrange.view = view;
    if (S.arrange.view === 'room' && !(S.puzzle && S.puzzle.grid)) S.arrange.view = 'side';
    S.stage.setArrange({ on: S.arrange.on, view: S.arrange.view, tool: S.build ? S.build.tool() : '' });
    $('modePlay').classList.toggle('on', !S.arrange.on);
    $('modeArrange').classList.toggle('on', S.arrange.on);
    $('arrangeViews').hidden = !S.arrange.on || !(S.puzzle && S.puzzle.grid);
    $('viewSide').classList.toggle('on', S.arrange.view === 'side');
    $('viewRoom').classList.toggle('on', S.arrange.view === 'room');
    document.body.classList.toggle('arranging', S.arrange.on);
    if (!S.arrange.on) S.pickCell = null;
    if (S.variant) {
      S.state = E.initialPuzzleState(S.puzzle, S.variant);
      S.history = [];
      S.reachedGoal = false;
      S.stage.setState(S.state);
      renderActions();
    }
  }

  /** Drags on the stage: zones move / resize / change height, pieces slide along x. */
  function onStageArrange(ev) {
    var p = S.puzzle;
    if (ev.done) { onEdit(p, { structural: true }, null); return; }
    if (ev.kind === 'zone') {
      var z = (p.zones || []).find(function (x) { return x && x.id === ev.id; });
      if (!z) return;
      if (!z.layout) {
        var l = S.layout && S.layout.zones[z.id];
        z.layout = l ? { x: Math.round((l.x0 + l.x1) / 2 * 10) / 10, width: Math.round((l.x1 - l.x0) * 10) / 10 } : { x: 0, width: 4 };
      }
      if (ev.x !== undefined) z.layout.x = ev.x;
      if (ev.width !== undefined) z.layout.width = ev.width;
      if (ev.elevation !== undefined) z.elevation = ev.elevation;
    } else if (ev.kind === 'piece') {
      var pc = (p.pieces || []).find(function (x) { return x && x.id === ev.id; });
      if (!pc) return;
      pc[ev.key] = ev.value;
    }
    // Light refresh while dragging; the full analysis runs on release.
    compileInPlace(p);
    S.layout = E.layoutPuzzle(p, { levelHeight: S.levelHeight });
    S.variant = E.puzzleVariant(p, S.kept);
    S.state = E.initialPuzzleState(p, S.variant);
    S.stage.setScene({ puzzle: p, layout: S.layout, variant: S.variant, biome: previewBiome(), itemSprites: S.itemSprites });
    S.stage.setState(S.state);
  }

  function onStagePaint(cell, phase) {
    if (S.pickCell) {
      if (!cell || phase !== 'start') return;
      var pc = (S.puzzle.pieces || []).find(function (x) { return x && x.id === S.pickCell.pieceId; });
      if (pc) pc[S.pickCell.key] = cell.slice();
      S.pickCell = null;
      onEdit(S.puzzle, { structural: true }, null);
      toast('Cell ' + cell.join(',') + ' set.');
      return;
    }
    S.build.paint(cell, phase);
  }
  function stateFitsAfterEdit() {
    if (S.arrange && S.arrange.on) return false;
    try { S.variant = E.puzzleVariant(S.puzzle, S.kept); return stateFits(S.state); } catch (e) { return false; }
  }

  /** Re-validates, re-lays out and re-renders. resetPlay: back to the start state. */
  function refresh(resetPlay) {
    if (!S.puzzle) return;
    var p = S.puzzle;
    // Structural checks are instant; the solver analysis runs in the worker (see analyse()).
    S.structure = E.validatePuzzle(p, Object.assign({}, S.ctx, { skipAnalysis: true }));
    (S.compileIssues || []).forEach(function (ci) {
      S.structure.issues.unshift({ path: 'pieces[' + ci.piece + '].' + ci.field, code: 'PIECE_INCOMPLETE', message: (ci.pieceId ? ci.pieceId + ': ' : '') + ci.message, severity: 'error' });
    });
    var structural = !S.structure.playable;
    S.kept = S.kept.filter(function (id) { return (p.solutions || []).some(function (s) { return s && s.id === id; }); });
    if (!structural) {
      S.layout = E.layoutPuzzle(p, { levelHeight: S.levelHeight });
      S.variant = E.puzzleVariant(p, S.kept);
      if (resetPlay || !stateFits(S.state)) {
        S.state = E.initialPuzzleState(p, S.variant);
        S.history = [];
        S.reachedGoal = false;
      }
      S.stage.setScene({ puzzle: p, layout: S.layout, variant: S.variant, biome: previewBiome(), itemSprites: S.itemSprites });
      S.stage.setState(S.state);
    }
    if (structural) { S.variant = null; S.state = null; S.stage.setHotspots([]); }
    if (S.arrange.on) S.stage.setArrange({ on: true, view: S.arrange.view, tool: S.build ? S.build.tool() : '' });
    $('arrangeViews').hidden = !S.arrange.on || !p.grid;
    bakeKit();
    renderHeader();
    renderLoadout();
    renderActions();
    analyse();
    renderWorld();
    if (S.roll) renderPlan();
    if (S.planMode) drawPlan();
  }

  // ------------------------------------------------------------------------------------ 3D world kit
  function bakeKit() {
    S.kit = null;
    if (!S.structure || !S.structure.playable) return;
    try {
      S.kit = E.bakeWorldKit(S.puzzle, { world: S.world, levelHeight: S.levelHeight, prefabs: S.prefabs.prefabs, animations: S.prefabs.animations });
    } catch (e) {
      S.kit = null;
      toast('World bake failed: ' + e.message, true);
    }
  }

  function prefabStatus(id) {
    var d = (S.prefabs.prefabs || []).find(function (x) { return x.id === id; });
    return d ? d.status : 'missing';
  }

  function renderWorld() {
    var box = $('worldBox');
    if (!box) return;
    box.innerHTML = '';
    var k = S.kit;
    if (!k) { box.appendChild(el('div', 'empty', 'Fix the puzzle errors to bake it into the world.')); return; }
    var errs = k.issues.filter(function (i) { return i.severity === 'error'; }).length;
    box.appendChild(el('div', 'verdict ' + (errs ? 'no' : 'ok'), errs ? '✗ ' + errs + ' problem(s) laying this puzzle out in 3D' : '✓ Lays out cleanly on the 3D grid'));
    var r = k.requirements;
    var facts = el('div', 'note');
    facts.textContent = 'Footprint ' + r.footprint.width + ' × ' + r.footprint.depth + ' u (' + k.footprint.cellsWide + ' × ' + k.footprint.cellsDeep + ' cells) · headroom ' + r.clearance +
      ' u · ' + k.areas.length + ' areas · ' + k.objects.length + ' objects · ' + k.links.length + ' links · sites: ' + (r.sites ? r.sites.join(', ') : 'any');
    box.appendChild(facts);
    k.issues.forEach(function (i) { box.appendChild(el('div', 'note ' + (i.severity === 'error' ? 'err' : 'warn'), i.message)); });
    box.appendChild(el('h3', null, 'Production objects (prefabs)'));
    var pr = el('div', 'req-row');
    r.prefabs.forEach(function (id) {
      var st = prefabStatus(id);
      var c = el('span', 'req');
      c.appendChild(document.createTextNode(id));
      c.appendChild(el('span', 'chip-status st-' + st, st));
      pr.appendChild(c);
    });
    box.appendChild(pr);
    box.appendChild(el('h3', null, 'Animations'));
    var an = el('div', 'req-row');
    r.animations.forEach(function (id) {
      var d = (S.prefabs.animations || []).find(function (x) { return x.id === id; });
      var c = el('span', 'req');
      c.appendChild(document.createTextNode(id + (d ? ' → ' + d.puppetState + (d.itemAction ? ' + item ' + d.itemAction : '') : '')));
      c.appendChild(el('span', 'chip-status st-' + (d ? d.status : 'missing'), d ? d.status : 'missing'));
      an.appendChild(c);
    });
    box.appendChild(an);
    var det = el('details');
    det.appendChild(el('summary', null, 'World Kit JSON (what a game importer reads)'));
    det.appendChild(el('pre', 'snippet', JSON.stringify(k, null, 2)));
    box.appendChild(det);
  }

  var planApi = null;
  function drawPlan() {
    if (!S.planMode) return;
    planApi = window.PuzzlePlan.draw($('planCanvas'), S.kit, { kept: S.kept, hover: S.planHover || null });
  }
  function describeCell(c) {
    var k = S.kit;
    if (!k || !c) return '';
    var cell = (k.cells || []).find(function (x) { return x.cell[0] === c[0] && x.cell[1] === c[1]; });
    var bits = ['cell ' + c[0] + ',' + c[1]];
    if (cell) bits.push(cell.wall ? 'room wall' : (k.areas.find(function (a) { return a.id === cell.area; }) || {}).name + ' (y ' + (k.areas.find(function (a) { return a.id === cell.area; }) || {}).y + ')');
    k.objects.forEach(function (o) { if (o.cell && o.cell[0] === c[0] && o.cell[1] === c[1]) bits.push(o.prefab + ' “' + o.id + '”' + (o.routes ? ' [' + o.routes.join(', ') + ']' : '')); });
    k.links.forEach(function (l) { if (l.start.cell[0] === c[0] && l.start.cell[1] === c[1]) bits.push(l.animation + ' → ' + l.to + ' (' + l.id + ')'); });
    return bits.join(' · ');
  }

  /** Full validation + solver analysis, off the main thread when possible. Stale answers are dropped. */
  var analyseTimer = 0;
  function analyse() {
    if (!S.puzzle) return;
    S.seq++;
    S.pending = true;
    S.discovering = true;
    if (S.build) S.build.setDiscovery(null);
    $('routeStatus').textContent = 'analysing…';
    clearTimeout(analyseTimer);
    analyseTimer = setTimeout(runAnalysis, 200);
  }
  function runAnalysis() {
    if (!S.structure.playable) {
      onAnalysed({ validation: S.structure, mins: null });
      onDiscovered({ routes: [], error: 'not playable' });
      return;
    }
    var msg = { id: S.seq, puzzle: JSON.parse(JSON.stringify(S.puzzle)), ctx: S.ctx, kept: S.kept.slice() };
    if (S.worker) {
      S.worker.postMessage(msg);
    } else {
      var id = S.seq;
      setTimeout(function () {
        if (id !== S.seq) return;
        var v = E.validatePuzzle(msg.puzzle, msg.ctx);
        var mins = v.analysis ? E.minimalLoadouts(msg.puzzle, { abilities: S.abilities, variant: E.puzzleVariant(msg.puzzle, msg.kept) }).loadouts : null;
        onAnalysed({ validation: v, mins: mins });
        onDiscovered(E.discoverRoutes(msg.puzzle, msg.ctx));
      }, 0);
    }
  }
  function onWorkerResult(ev) {
    var d = ev.data || {};
    if (d.id !== S.seq) return;
    if (d.error) { toast('Analysis failed: ' + d.error, true); return; }
    if (d.discovery) { onDiscovered(d.discovery); return; }
    onAnalysed(d);
  }
  function onDiscovered(disc) {
    S.discovery = disc;
    S.discovering = false;
    if (S.build) S.build.setDiscovery(disc);
    // A puzzle with no routes yet (new, from a template) adopts what the solver found.
    if (disc && !disc.error && disc.routes.length && !(S.puzzle.solutions || []).length) syncRoutes(true);
  }
  function onAnalysed(d) {
    if (d.validation && S.compileIssues && S.compileIssues.length && d.validation.issues) {
      var pre = S.structure.issues.filter(function (i) { return i.code === 'PIECE_INCOMPLETE'; });
      d.validation.issues = pre.concat(d.validation.issues.filter(function (i) { return i.code !== 'PIECE_INCOMPLETE'; }));
    }
    S.validation = d.validation;
    S.mins = d.mins;
    S.pending = false;
    $('routeStatus').textContent = '';
    renderRoutes();
    renderIssues();
    if (S.form) S.form.setIssues(S.validation.issues);
    if (S.build) S.build.setIssues(S.validation.issues, S.compileIssues);
  }

  /** A play state survives an edit when its zone and element states still exist in the variant. */
  function stateFits(st) {
    if (!st || !S.puzzle) return false;
    var p = S.puzzle;
    if (!(p.zones || []).some(function (z) { return z && z.id === st.zone; })) return false;
    if (S.variant.zones[st.zone] === false) return false;
    // Same ids as a fresh start (elements, blocks, plates) …
    var init;
    try { init = E.initialPuzzleState(p, S.variant); } catch (e) { return false; }
    if (Object.keys(st.states).sort().join(',') !== Object.keys(init.states).sort().join(',')) return false;
    // … the player has a cell exactly when standing in the room, on a cell that still exists …
    var info = E.gridInfo(p);
    var inRoom = !!info && st.zone === info.zone;
    if (inRoom !== !!st.cell) return false;
    var okCell = function (k) {
      var c = E.parseCell(k);
      var t = c ? E.gridTile(info, c[0], c[1]) : null;
      return t !== null && t !== '#';
    };
    if (inRoom && !okCell(st.cell)) return false;
    // … and every element / block is in a state that still exists.
    return Object.keys(st.states).every(function (k) {
      var e = (p.elements || []).find(function (x) { return x && x.id === k; });
      if (e) return (e.states || []).indexOf(st.states[k]) >= 0;
      var isBlock = p.grid && (p.grid.blocks || []).some(function (b) { return b && b.id === k; });
      return isBlock ? okCell(st.states[k]) : true;
    });
  }

  function previewBiome() {
    var host = currentHost();
    if (host) return host.biomeId;
    var b = S.puzzle && S.puzzle.placement && S.puzzle.placement.biomeIds;
    return b && b.length ? b[0] : 'desert';
  }

  function isDirty(id) {
    var p = S.puzzles[id];
    if (!p) return false;
    return S.saved[id] === undefined || canon(p) !== S.saved[id];
  }

  function renderHeader() {
    var id = S.id;
    var chip = $('originChip');
    var origin = S.saved[id] === undefined ? 'draft' : S.origin[id];
    chip.className = 'chip ' + (origin === 'playground' ? 'pg' : origin === 'master' ? 'master' : 'draft');
    chip.textContent = origin === 'playground' ? 'Playground' : origin === 'master' ? 'Master' : 'New — not saved';
    chip.title = origin === 'playground'
      ? 'Saved in data/playground/puzzles/puzzles.json' + (S.masterIds.indexOf(id) >= 0 ? ' (overrides master)' : '')
      : origin === 'master' ? 'From data/master/BaseCampaign/puzzles.json (exported to Unity)' : 'Only in this browser until saved';
    $('dirtyChip').hidden = !isDirty(id);
    var opt = $('puzzleSelect').querySelector('option[value="' + id + '"]');
    if (opt) opt.textContent = (S.puzzle.name || id) + '  (' + id + ')' + (isDirty(id) ? ' ●' : '');
    var g = S.puzzle.goal || {};
    var goalText = [];
    if (g.zone) {
      var z = (S.puzzle.zones || []).find(function (x) { return x && x.id === g.zone; });
      goalText.push('reach <b>' + esc((z && z.name) || g.zone) + '</b>');
    }
    Object.keys(g.states || {}).forEach(function (k) { goalText.push('<b>' + esc(k) + '</b> is ' + esc([].concat(g.states[k]).join(' / '))); });
    $('goalLine').innerHTML = '<span class="muted">' + esc(S.puzzle.name || id) + ' — goal:</span> ' + (goalText.join(' and ') || '<i>none</i>');
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  // ------------------------------------------------------------------------------------ loadout
  function grantingItems(abilityId) {
    var a = S.abilities.find(function (x) { return x.id === abilityId; });
    var tags = (a && a.grantedByKeyTags) || [];
    return S.items.filter(function (it) { return tags.indexOf(it.keyTag) >= 0; });
  }

  function renderLoadout() {
    var base = E.baselineAbilities(S.abilities);
    var row = $('baselineRow');
    row.innerHTML = '';
    row.appendChild(el('span', 'muted', 'Always:'));
    base.forEach(function (a) {
      var c = el('span', 'ability-chip base', a);
      c.title = (S.abilities.find(function (x) { return x.id === a; }) || {}).description || '';
      row.appendChild(c);
    });

    var items = $('itemRow');
    items.innerHTML = '';
    S.items.forEach(function (it) {
      var on = S.loadout.keyTags.indexOf(it.keyTag) >= 0;
      var b = el('button', 'item-card' + (on ? ' on' : ''));
      b.type = 'button';
      b.dataset.keyTag = it.keyTag;
      b.title = it.name + ' — overworld key tag "' + it.keyTag + '"' + (it.origin === 'playground' ? ' (playground item)' : '');
      if (it.sprite) { var img = el('img'); img.src = '/api/sprite?path=' + encodeURIComponent(it.sprite); img.alt = ''; b.appendChild(img); }
      else b.appendChild(el('span', 'ph'));
      var txt = el('span');
      txt.appendChild(el('div', 'nm', it.name));
      var grants = S.abilities.filter(function (a) { return (a.grantedByKeyTags || []).indexOf(it.keyTag) >= 0; }).map(function (a) { return a.id; });
      txt.appendChild(el('div', 'tg', it.keyTag + (grants.length ? ' → ' + grants.join(', ') : '')));
      b.appendChild(txt);
      b.addEventListener('click', function () { toggleTag(it.keyTag); });
      items.appendChild(b);
    });

    // Design-ahead: item-granted abilities with no item yet, and puzzle key tags no item carries.
    var ahead = $('aheadRow');
    ahead.innerHTML = '';
    var any = false;
    S.abilities.filter(function (a) { return !a.baseline; }).forEach(function (a) {
      if (grantingItems(a.id).length > 0) return;
      any = true;
      var on = S.loadout.abilities.indexOf(a.id) >= 0;
      var c = el('span', 'ability-chip toggle' + (on ? ' on' : ''), a.id + ' (no item yet)');
      c.dataset.ability = a.id;
      c.title = 'Pretend the player has ' + a.id + '. Granted by key tag ' + (a.grantedByKeyTags || []).join(' / ') + ', which no item in items.json carries yet.';
      c.addEventListener('click', function () { toggleAbility(a.id); });
      ahead.appendChild(c);
    });
    var itemTags = S.items.map(function (i) { return i.keyTag; });
    E.puzzleAtoms(S.puzzle, S.abilities).forEach(function (atom) {
      if (atom.indexOf('tag:') !== 0) return;
      var t = atom.slice(4);
      if (itemTags.indexOf(t) >= 0) return;
      any = true;
      var on = S.loadout.keyTags.indexOf(t) >= 0;
      var c = el('span', 'ability-chip toggle' + (on ? ' on' : ''), 'tag ' + t + ' (no item yet)');
      c.addEventListener('click', function () { toggleTag(t); });
      ahead.appendChild(c);
    });
    if (any) ahead.insertBefore(el('span', 'muted', 'Design-ahead:'), ahead.firstChild);

    var eff = E.effectiveAbilities(S.abilities, S.loadout);
    $('abilitySummary').textContent = '— can ' + eff.join(', ');
  }

  function toggleTag(t) {
    var i = S.loadout.keyTags.indexOf(t);
    if (i >= 0) S.loadout.keyTags.splice(i, 1); else S.loadout.keyTags.push(t);
    renderLoadout();
    renderActions();
  }
  function toggleAbility(a) {
    var i = S.loadout.abilities.indexOf(a);
    if (i >= 0) S.loadout.abilities.splice(i, 1); else S.loadout.abilities.push(a);
    renderLoadout();
    renderActions();
  }

  // ------------------------------------------------------------------------------------ actions / play
  function currentMoves() {
    if (!S.state || !S.variant) return [];
    return E.listPuzzleMoves(S.puzzle, S.state, { variant: S.variant, loadout: S.loadout, abilities: S.abilities })
      .filter(function (m) { return !m.noop; });
  }

  function renderActions() {
    var list = $('actionList');
    list.innerHTML = '';
    var hot = [];
    if (!S.state || !S.variant) {
      list.appendChild(el('div', 'empty', 'Fix the errors in the Issues tab to play this puzzle.'));
      S.stage.setHotspots([]);
      return;
    }
    var all = currentMoves();
    var gridSteps = all.filter(function (m) { return m.move.grid && m.move.grid.kind !== 'reset'; });
    var moves = all.filter(function (m) { return !(m.move.grid && m.move.grid.kind !== 'reset'); })
      .sort(function (a, b) { return (b.ok ? 1 : 0) - (a.ok ? 1 : 0); });
    if (S.state.cell) {
      // Push-block room: a d-pad (arrow keys / WASD work too) and clickable cells on the stage.
      var pad = el('div', 'dpad');
      [['N', '↑'], ['W', '←'], ['S', '↓'], ['E', '→']].forEach(function (d) {
        var m = gridSteps.find(function (x) { return x.move.grid.dir === d[0]; });
        var b = el('button', 'dpad-btn d' + d[0] + (m && m.move.grid.kind === 'push' ? ' push' : ''), d[1]);
        b.type = 'button';
        b.dataset.dir = d[0];
        b.title = m ? m.move.label : 'blocked';
        b.disabled = !m || S.busy;
        if (m) b.addEventListener('click', function () { doMove(m.move); });
        pad.appendChild(b);
      });
      var info = el('div', 'dpad-info');
      info.appendChild(el('div', null, 'Cell ' + S.state.cell));
      var pushes = gridSteps.filter(function (x) { return x.move.grid.kind === 'push'; }).map(function (x) { return x.move.label; });
      info.appendChild(el('div', 'muted', pushes.length ? pushes.join(' · ') : 'Arrow keys / WASD · click a cell to walk there'));
      var wrap = el('div', 'dpad-wrap');
      wrap.appendChild(pad);
      wrap.appendChild(info);
      list.appendChild(wrap);
      gridSteps.forEach(function (m) { hot.push({ kind: 'cell', id: m.move.grid.to, label: m.move.label, moveId: m.move.id }); });
    }
    if (moves.length === 0 && !S.state.cell) list.appendChild(el('div', 'empty', 'Nothing to do here.'));
    moves.forEach(function (m) {
      var b = el('button', 'action-btn' + (m.ok ? '' : ' blocked') + (m.move.id === '@epoch' ? ' epoch' : ''));
      b.type = 'button';
      b.dataset.move = m.move.id;
      b.appendChild(el('span', null, m.move.label));
      var why = m.ok ? needsSummary(m.move) : m.blockers.map(function (x) { return x.message; }).join(' · ');
      if (why) b.appendChild(el('span', 'why', why));
      if (m.ok) b.addEventListener('click', function () { doMove(m.move); });
      else b.disabled = true;
      list.appendChild(b);
      if (!m.ok || m.move.id === '@epoch') return;
      if (S.state.cell) {
        // In the room: exits glow on their cell, interactions on their element.
        if (m.move.to && m.move.atCell) hot.push({ kind: 'cell', id: m.move.atCell, label: m.move.label, moveId: m.move.id });
        else if (m.move.target) hot.push({ kind: 'element', id: m.move.target, label: m.move.label, moveId: m.move.id });
        return;
      }
      if (m.move.target && !hot.some(function (h) { return h.kind === 'element' && h.id === m.move.target; })) {
        hot.push({ kind: 'element', id: m.move.target, label: m.move.label, moveId: m.move.id });
      }
      if (m.move.to && !hot.some(function (h) { return h.kind === 'zone' && h.id === m.move.to; })) {
        hot.push({ kind: 'zone', id: m.move.to, label: m.move.label, moveId: m.move.id });
      }
    });
    S.stage.setHotspots(S.busy ? [] : hot);
    S.hot = hot;
    S.stage.setExits(gridExits());
    var z = (S.puzzle.zones || []).find(function (x) { return x && x.id === S.state.zone; });
    $('zoneChip').textContent = '📍 ' + ((z && z.name) || S.state.zone);
    $('stepChip').textContent = S.history.length + (S.history.length === 1 ? ' step' : ' steps');
    $('epochChip').hidden = !S.state.epoch;
    if (S.state.epoch) $('epochChip').textContent = '⌛ ' + epochName(S.state.epoch);
    $('undoBtn').disabled = S.busy || S.history.length === 0;
    $('resetBtn').disabled = S.busy;
    var goal = E.puzzleGoalReached(S.puzzle, S.state);
    $('goalLine').classList.toggle('done', goal);
    $('actionsHint').textContent = goal ? '— goal reached ✓' : '';
  }

  /** Exit markers for the room view: moves out of the grid zone that start from a cell. */
  function gridExits() {
    var g = S.puzzle && S.puzzle.grid;
    if (!g || !S.variant) return [];
    return E.puzzleMoves(S.puzzle, S.variant).filter(function (m) { return m.at === g.zone && m.to && m.to !== g.zone && m.atCell; })
      .map(function (m) {
        var z = (S.puzzle.zones || []).find(function (x) { return x && x.id === m.to; });
        return { cell: m.atCell, label: (z && z.name) || m.to };
      });
  }

  function needsSummary(move) {
    var n = move.needs || {};
    var parts = [];
    (n.abilities || []).forEach(function (a) { parts.push(a); });
    (n.keyTags || []).forEach(function (t) {
      var it = S.items.find(function (i) { return i.keyTag === t; });
      parts.push(it ? it.name : t);
    });
    return parts.length ? 'uses ' + parts.join(' + ') : '';
  }

  function onPick(hit) {
    var h = (S.hot || []).find(function (x) { return x.kind === hit.kind && x.id === hit.id; });
    if (h) {
      var m = currentMoves().find(function (x) { return x.ok && x.move.id === h.moveId; });
      if (m) { doMove(m.move); return; }
    }
    if (hit.kind === 'cell' && S.state && S.state.cell) walkTo(hit.id);
  }

  /** Walks the player to a cell of the room (no pushing), step by step. */
  function walkTo(cell) {
    var path = E.gridWalkPath(S.puzzle, S.state, cell);
    if (!path) { toast('No free path to ' + cell + '.', true); return Promise.resolve(false); }
    var ids = path.slice();
    function next() {
      if (!ids.length) return Promise.resolve(true);
      var id = ids.shift();
      var m = currentMoves().find(function (x) { return x.ok && x.move.id === id; });
      if (!m) return Promise.resolve(false);
      return doMove(m.move).then(next);
    }
    return next();
  }

  function gridKey(dir) {
    if (S.busy || !S.state || !S.state.cell) return false;
    var m = currentMoves().find(function (x) { return x.ok && x.move.grid && x.move.grid.dir === dir; });
    if (m) doMove(m.move);
    return true;
  }

  function doMove(move) {
    if (S.busy) return Promise.resolve();
    var from = S.state;
    var to = E.applyPuzzleMove(S.puzzle, from, move);
    S.busy = true;
    S.history.push(from);
    renderActions();
    return S.stage.play(move, from, to, { itemTags: (move.needs && move.needs.keyTags) || [] }).then(function () {
      S.state = to;
      S.busy = false;
      var goal = E.puzzleGoalReached(S.puzzle, S.state);
      if (goal && !S.reachedGoal) banner('Goal reached in ' + S.history.length + ' steps!');
      S.reachedGoal = goal;
      renderActions();
    });
  }

  function undo() {
    if (S.busy || S.history.length === 0) return;
    S.state = S.history.pop();
    S.reachedGoal = E.puzzleGoalReached(S.puzzle, S.state);
    S.stage.setState(S.state);
    renderActions();
  }

  function resetPlay() {
    if (S.busy || !S.variant) return;
    S.state = E.initialPuzzleState(S.puzzle, S.variant);
    S.history = [];
    S.reachedGoal = false;
    S.stage.setState(S.state);
    renderActions();
  }

  var bannerTimer = 0;
  function banner(text, cls) {
    var b = $('banner');
    b.textContent = text;
    b.className = 'banner' + (cls ? ' ' + cls : '');
    b.hidden = false;
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { b.hidden = true; }, 2600);
  }

  // ------------------------------------------------------------------------------------ routes
  function renderRoutes() {
    var box = $('routeList');
    box.innerHTML = '';
    var an = S.validation && S.validation.analysis;
    var base = E.baselineAbilities(S.abilities);
    (S.puzzle.solutions || []).forEach(function (s) {
      if (!s) return;
      var r = an ? an.solutions.find(function (x) { return x && x.id === s.id; }) : null;
      var kept = S.kept.indexOf(s.id) >= 0;
      var card = el('div', 'route' + (kept ? '' : ' off') + (r && !r.ok ? ' bad' : ''));
      card.dataset.route = s.id;
      var head = el('div', 'route-head');
      var cb = el('input');
      cb.type = 'checkbox';
      cb.checked = kept;
      cb.title = 'Include this route (and its parts) in the preview';
      cb.addEventListener('change', function () {
        if (cb.checked) S.kept.push(s.id); else S.kept = S.kept.filter(function (x) { return x !== s.id; });
        refresh(true);
      });
      head.appendChild(cb);
      head.appendChild(el('span', 'route-name', s.name || s.id));
      if (r) {
        var kindLabel = { movement: 'Movement', item: 'Item', both: 'Item + Movement', free: 'Free' }[r.kind] || r.kind;
        head.appendChild(el('span', 'kind ' + r.kind, kindLabel));
      }
      card.appendChild(head);
      if (s.description) card.appendChild(el('div', 'route-desc', s.description));

      var req = el('div', 'req-row');
      var l = s.loadout || {};
      (l.abilities || []).forEach(function (a) {
        var granted = base.indexOf(a) < 0;
        var chip = el('span', 'req ' + (granted ? 'granted' : 'ability'), a);
        if (granted) {
          var its = grantingItems(a);
          chip.title = its.length ? 'Granted by ' + its.map(function (i) { return i.name; }).join(', ') : 'Needs an item (none yet)';
          chip.textContent = a + (its.length ? ' ← ' + its[0].name : ' ← item needed');
        }
        req.appendChild(chip);
      });
      (l.keyTags || []).forEach(function (t) {
        var it = S.items.find(function (i) { return i.keyTag === t; });
        var chip = el('span', 'req tag');
        if (it && it.sprite) { var img = el('img'); img.src = '/api/sprite?path=' + encodeURIComponent(it.sprite); chip.appendChild(img); }
        chip.appendChild(document.createTextNode(it ? it.name : t + ' (no item)'));
        chip.title = 'key tag ' + t;
        req.appendChild(chip);
      });
      if (!req.childNodes.length) req.appendChild(el('span', 'req', 'baseline only'));
      card.appendChild(req);

      if (r && r.path.length) {
        var steps = el('div', 'steps');
        E.summarizePath(r.path).forEach(function (id, i) {
          if (i) steps.appendChild(document.createTextNode('→'));
          steps.appendChild(el('span', 'st', id));
        });
        card.appendChild(steps);
      }
      if (r) {
        if (!r.solved) card.appendChild(el('div', 'note err', 'Does not reach the goal on its own with this loadout.'));
        else if (r.stepsCheck && !r.stepsCheck.ok) card.appendChild(el('div', 'note err', 'Declared steps: ' + r.stepsCheck.message));
        r.unnecessary.forEach(function (u) { card.appendChild(el('div', 'note warn', 'Also works without ' + E.describeAtoms([u]) + '.')); });
        r.alternatives.forEach(function (alt) { card.appendChild(el('div', 'note warn', 'Can also be beaten with ' + E.describeAtoms(alt) + '.')); });
      }
      var foot = el('div', 'route-foot');
      foot.appendChild(el('span', r ? (r.ok ? 'status-ok' : 'status-bad') : 'muted', r ? (r.ok ? '✓ Works on its own' : '✗ Broken') : 'not analysed'));
      var play = el('button', 'small', '▶ Play route');
      play.type = 'button';
      play.disabled = !r || !r.solved;
      play.addEventListener('click', function () { playRoute(s, r); });
      foot.appendChild(play);
      card.appendChild(foot);
      box.appendChild(card);
    });
    renderAnalysis();
  }

  function renderAnalysis() {
    var box = $('analysisBox');
    box.innerHTML = '';
    var an = S.validation && S.validation.analysis;
    if (!an) return;
    box.appendChild(el('h3', null, 'With the ticked routes, the player needs one of'));
    var mins = { loadouts: S.mins || [] };
    if (mins.loadouts.length === 0) box.appendChild(el('div', 'note err', 'Nothing — no route is built, or none works.'));
    mins.loadouts.forEach(function (l) {
      var line = el('div', 'note', E.describeAtoms(l).replace(/\btag:/g, ''));
      box.appendChild(line);
    });
    if (mins.loadouts.some(function (l) { return l.length === 0; })) {
      box.appendChild(el('div', 'help', 'A baseline-only route is ticked, so every player can get up. Untick it to make items matter.'));
    }
    if (an.coreShortcuts.length) {
      box.appendChild(el('h3', null, 'Core shortcuts'));
      an.coreShortcuts.forEach(function (l) { box.appendChild(el('div', 'note warn', 'Always beatable with ' + E.describeAtoms(l))); });
    }
    if (an.deadEnds.length) {
      box.appendChild(el('h3', null, 'Soft-locks'));
      an.deadEnds.forEach(function (d) { box.appendChild(el('div', 'note warn', d.solution + ': ' + d.path.join(' → '))); });
    }
    box.appendChild(el('div', 'help', 'Explored ' + an.exploredStates + ' states with every item. Variation keeps at least ' + an.minSolutions + ' route(s) per seed.'));
  }

  /** Loads the route's loadout, builds it, resets and animates its shortest path. */
  function playRoute(sol, r) {
    if (S.busy) return;
    var base = E.baselineAbilities(S.abilities);
    var l = sol.loadout || {};
    S.loadout = { keyTags: (l.keyTags || []).slice(), abilities: [] };
    (l.abilities || []).forEach(function (a) {
      if (base.indexOf(a) >= 0) return;
      var its = grantingItems(a);
      if (its.length) { if (S.loadout.keyTags.indexOf(its[0].keyTag) < 0) S.loadout.keyTags.push(its[0].keyTag); }
      else S.loadout.abilities.push(a);
    });
    // Routes are analysed on their own (core + their parts), so they are played that way too.
    var others = S.kept.filter(function (id) { return id !== sol.id; });
    S.kept = [sol.id];
    refresh(true);
    renderRoutes();
    if (others.length) toast('Playing "' + (sol.name || sol.id) + '" on its own — tick the other routes to bring them back.');
    var ids = r.path.slice();
    function next() {
      if (!ids.length) return;
      var id = ids.shift();
      var m = currentMoves().find(function (x) { return x.move.id === id && x.ok; });
      if (!m) { toast('Route stopped: "' + id + '" is not possible here.', true); return; }
      doMove(m.move).then(function () { setTimeout(next, m.move.grid ? 40 : 180); });
    }
    setTimeout(next, 250);
  }

  // ------------------------------------------------------------------------------------ issues
  function renderIssues() {
    var list = $('issueList');
    list.innerHTML = '';
    var issues = ((S.validation && S.validation.issues) || []).concat(((S.kit && S.kit.issues) || []).map(function (i) {
      return { severity: i.severity, code: i.code, message: '3D world: ' + i.message, path: 'world' + (i.ref ? ' · ' + i.ref : '') };
    }));
    var errs = issues.filter(function (i) { return i.severity === 'error'; }).length;
    var warns = issues.filter(function (i) { return i.severity === 'warning'; }).length;
    var c = $('issueCount');
    c.textContent = errs ? String(errs) : warns ? String(warns) : '✓';
    c.className = 'count' + (errs ? ' err' : warns ? ' warn' : '');
    if (!issues.length) list.appendChild(el('div', 'empty', 'No issues — every route checks out.'));
    var order = { error: 0, warning: 1, info: 2 };
    issues.slice().sort(function (a, b) { return order[a.severity] - order[b.severity]; }).forEach(function (i) {
      var row = el('div', 'issue ' + i.severity);
      row.appendChild(el('span', 'sev', i.severity));
      var body = el('div');
      body.appendChild(el('div', 'msg', i.message));
      body.appendChild(el('div', 'path', (i.path || '(puzzle)') + ' · ' + i.code));
      row.appendChild(body);
      list.appendChild(row);
    });
  }

  // ------------------------------------------------------------------------------------ JSON editor
  function setJsonText() {
    if (document.activeElement === $('jsonEditor')) return;
    $('jsonEditor').value = S.puzzle ? JSON.stringify(S.puzzle, null, 2) : '';
    $('jsonEditor').classList.remove('bad');
    $('jsonStatus').textContent = '';
    $('jsonStatus').className = 'json-status';
  }

  var jsonTimer = 0;
  function onJsonInput() {
    clearTimeout(jsonTimer);
    jsonTimer = setTimeout(applyJson, 350);
  }
  function applyJson() {
    var txt = $('jsonEditor').value;
    var st = $('jsonStatus');
    var parsed;
    try {
      parsed = JSON.parse(txt);
    } catch (e) {
      $('jsonEditor').classList.add('bad');
      st.textContent = 'JSON error: ' + e.message;
      st.className = 'json-status bad';
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      st.textContent = 'A puzzle must be a JSON object.';
      st.className = 'json-status bad';
      return;
    }
    if (parsed.id !== S.id) {
      $('jsonEditor').classList.add('bad');
      st.textContent = 'The id is fixed here ("' + S.id + '") — use Duplicate to copy under a new id.';
      st.className = 'json-status bad';
      return;
    }
    $('jsonEditor').classList.remove('bad');
    var hadSolutions = (S.puzzle.solutions || []).map(function (s) { return s && s.id; });
    compileInPlace(parsed);
    S.puzzle = parsed;
    S.puzzles[S.id] = parsed;
    // New routes start ticked.
    (parsed.solutions || []).forEach(function (s) { if (s && hadSolutions.indexOf(s.id) < 0 && S.kept.indexOf(s.id) < 0) S.kept.push(s.id); });
    saveDraft();
    refresh(!stateFitsAfterEdit());
    renderForm();
    var errs = S.structure.issues.filter(function (i) { return i.severity === 'error'; }).length;
    st.textContent = errs ? errs + ' error(s) — see Issues' : 'Applied ✓';
    st.className = 'json-status' + (errs ? ' bad' : '');
  }

  function saveDraft() {
    if (!S.id) return;
    if (isDirty(S.id)) localStorage.setItem(DRAFT_PREFIX + S.id, JSON.stringify(S.puzzle));
    else localStorage.removeItem(DRAFT_PREFIX + S.id);
  }

  // ------------------------------------------------------------------------------------ generator
  function fillHosts() {
    var sel = $('hostSelect');
    sel.innerHTML = '';
    (S.data.hosts || []).forEach(function (h) {
      var kind = (S.sites.siteKinds || []).find(function (k) { return k.id === h.kind; });
      var o = el('option', null, h.name + ' — ' + (kind ? kind.name : h.kind) + ' · ' + h.biomeId + (h.width ? ' · ' + h.width + '×' + h.depth : '') + (h.isSafeHaven ? ' (haven)' : ''));
      o.value = h.id;
      sel.appendChild(o);
    });
    var pref = (S.data.hosts || []).find(function (h) { return h.backdropType === 'living_cliff' && !h.isSafeHaven; });
    if (pref) sel.value = pref.id;
  }
  function currentHost() {
    var id = $('hostSelect').value;
    return (S.data && S.data.hosts || []).find(function (h) { return h.id === id; }) || null;
  }

  function roll() {
    if (!S.puzzle || !S.structure || !S.structure.playable) { toast('Fix the puzzle errors first.', true); return; }
    var guarantee = $('guaranteeCheck').checked;
    var r = E.rollPuzzleVariant(S.puzzle, $('seedInput').value || 'SEED', {
      abilities: S.abilities,
      playerLoadout: guarantee ? S.loadout : undefined,
    });
    S.roll = r;
    $('applyRollBtn').disabled = false;
    renderPlan();
  }

  function renderPlan() {
    var box = $('planBox');
    box.innerHTML = '';
    var host = currentHost();
    if (!S.roll || !host) return;
    if (!S.kit) return;
    var plan = E.planKitPlacement(S.puzzle, S.kit, host, { kept: S.roll.kept, siteKinds: S.sites.siteKinds });
    var v = el('div', 'verdict ' + (plan.placeable ? 'ok' : 'no'),
      plan.placeable ? '✓ Can go in ' + host.name + (plan.additions.length ? ' — after adding ' + plan.additions.length + ' set piece(s)' : '') : '✗ Cannot go in ' + host.name);
    box.appendChild(v);
    box.appendChild(el('h3', null, 'Routes for seed "' + S.roll.seed + '"'));
    var rr = el('div', 'req-row');
    S.roll.kept.forEach(function (id) { rr.appendChild(el('span', 'req ability', '✓ ' + id)); });
    S.roll.dropped.forEach(function (id) { rr.appendChild(el('span', 'req', '✗ ' + id)); });
    box.appendChild(rr);
    if (S.roll.swappedInForPlayer) box.appendChild(el('div', 'help', 'Swapped in "' + S.roll.swappedInForPlayer + '" so the current loadout can finish it.'));
    box.appendChild(el('h3', null, 'Checks'));
    plan.checks.forEach(function (c) {
      var line = el('div', 'check-line ' + c.status);
      line.appendChild(el('span', 'ic', c.status === 'ok' ? '✓' : c.status === 'add' ? '+' : '✗'));
      line.appendChild(el('span', null, c.message));
      box.appendChild(line);
    });
    if (plan.additions.length) {
      box.appendChild(el('h3', null, 'Terrain to add (Stage Studio set pieces, kit-local)'));
      plan.additions.forEach(function (a) { box.appendChild(el('pre', 'snippet', JSON.stringify(a, null, 2))); });
    }
    var rewards = (S.kit.anchors && S.kit.anchors.rewards) || [];
    if (rewards.length) {
      box.appendChild(el('h3', null, 'Reward slots'));
      rewards.forEach(function (r) {
        box.appendChild(el('div', 'note', r.id + ' @ ' + r.zone + (r.accepts.length ? ' — accepts ' + r.accepts.join(', ') : '') + (r.position ? ' · at ' + r.position.join(', ') : '')));
      });
    }
  }

  // ------------------------------------------------------------------------------------ save / revert / new
  function save() {
    if (!S.puzzle) return;
    var body = stripOrigin(S.puzzle);
    fetch('/api/puzzles/' + encodeURIComponent(S.id), {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then(function (r) { return r.json().then(function (j) { return { status: r.status, body: j }; }); }).then(function (res) {
      if (res.status !== 200 || !res.body.ok) {
        toast('Not saved: ' + (res.body.error || 'error'), true);
        showTab('issues');
        return;
      }
      S.saved[S.id] = canon(S.puzzle);
      S.origin[S.id] = 'playground';
      localStorage.removeItem(DRAFT_PREFIX + S.id);
      renderHeader();
      toast('Saved to data/playground/puzzles/puzzles.json');
    }).catch(function (err) { toast('Save failed: ' + err.message, true); });
  }

  function revert() {
    if (!S.puzzle) return;
    var id = S.id;
    if (isDirty(id)) {
      if (!confirm('Discard unsaved edits to "' + id + '"?')) return;
      localStorage.removeItem(DRAFT_PREFIX + id);
      if (S.saved[id] === undefined) {
        delete S.puzzles[id];
        delete S.origin[id];
        selectPuzzle(Object.keys(S.puzzles)[0] || null);
      } else {
        S.puzzles[id] = JSON.parse(S.saved[id]);
        selectPuzzle(id);
      }
      return;
    }
    if (S.origin[id] !== 'playground') { toast('Nothing to revert — this is the master version.'); return; }
    var inMaster = S.masterIds.indexOf(id) >= 0;
    if (!confirm(inMaster ? 'Drop the playground copy of "' + id + '" and go back to master?' : 'Delete the playground puzzle "' + id + '"?')) return;
    fetch('/api/puzzles/' + encodeURIComponent(id), { method: 'DELETE' }).then(function () {
      location.reload();
    });
  }

  function askId(promptText, suggestion) {
    var id = prompt(promptText, suggestion);
    if (id === null) return null;
    id = id.trim();
    if (!/^[a-z0-9_]+$/.test(id)) { toast('Use snake_case: a-z, 0-9 and _.', true); return null; }
    if (S.puzzles[id]) { toast('"' + id + '" already exists.', true); return null; }
    return id;
  }

  /** New puzzle dialog: pick a template, name it. */
  function newPuzzle() {
    var modal = $('newModal');
    var list = $('templateList');
    list.innerHTML = '';
    var chosen = 'reach_high';
    E.puzzleTemplateList().forEach(function (t) {
      var b = el('button', 'tpl' + (t.key === chosen ? ' on' : ''));
      b.type = 'button';
      b.dataset.template = t.key;
      b.appendChild(el('b', null, t.name));
      b.appendChild(el('span', null, t.summary));
      b.addEventListener('click', function () {
        chosen = t.key;
        Array.prototype.forEach.call(list.children, function (x) { x.classList.toggle('on', x === b); });
      });
      list.appendChild(b);
    });
    var nameIn = $('newName'), idIn = $('newId');
    nameIn.value = '';
    idIn.value = '';
    var autoId = true;
    nameIn.oninput = function () { if (autoId) idIn.value = nameIn.value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); };
    idIn.oninput = function () { autoId = false; };
    $('newError').textContent = '';
    modal.hidden = false;
    nameIn.focus();
    $('newCancel').onclick = function () { modal.hidden = true; };
    $('newCreate').onclick = function () {
      var id = idIn.value.trim();
      if (!/^[a-z0-9_]+$/.test(id)) { $('newError').textContent = 'Give it a name (the id is snake_case: a-z, 0-9, _).'; return; }
      if (S.puzzles[id]) { $('newError').textContent = '"' + id + '" already exists.'; return; }
      modal.hidden = true;
      S.puzzles[id] = compileCopy(E.puzzleFromTemplate(chosen, id, nameIn.value.trim() || undefined));
      S.origin[id] = 'draft';
      selectPuzzle(id);
      saveDraft();
      showTab('build');
    };
  }

  function duplicate() {
    if (!S.puzzle) return;
    var id = askId('Copy "' + S.id + '" as (snake_case id):', S.id + '_copy');
    if (!id) return;
    var c = stripOrigin(S.puzzle);
    c.id = id;
    c.name = (c.name || S.id) + ' (copy)';
    S.puzzles[id] = c;
    S.origin[id] = 'draft';
    selectPuzzle(id);
    saveDraft();
  }

  // ------------------------------------------------------------------------------------ production list
  function openProduction() {
    $('productionModal').hidden = false;
    var body = $('productionBody');
    body.innerHTML = '';
    body.appendChild(el('div', 'empty', 'Baking every puzzle…'));
    fetch('/api/production').then(function (r) { return r.json(); }).then(function (d) { renderProduction(d); })
      .catch(function (e) { body.innerHTML = ''; body.appendChild(el('div', 'note err', e.message)); });
  }
  function renderProduction(d) {
    var body = $('productionBody');
    body.innerHTML = '';
    var counts = {};
    d.prefabs.forEach(function (x) { counts[x.status] = (counts[x.status] || 0) + 1; });
    body.appendChild(el('div', 'note', d.prefabs.length + ' prefabs · ' + Object.keys(counts).map(function (k) { return counts[k] + ' ' + k; }).join(' · ') +
      (d.missing.length ? ' · ' + d.missing.length + ' used but not defined' : '')));
    if (d.missing.length) {
      body.appendChild(el('h3', null, 'Used by puzzles but not defined yet'));
      d.missing.forEach(function (m) {
        var row = el('div', 'note err');
        row.appendChild(document.createTextNode(m.id + ' — used by ' + m.usedBy.join(', ') + (m.statesUsed.length ? ' · states ' + m.statesUsed.join(', ') : '') + ' '));
        var b = el('button', 'small', 'Define');
        b.type = 'button';
        b.dataset.define = m.id;
        b.addEventListener('click', function () {
          var states = {};
          (m.statesUsed.length ? m.statesUsed : ['default']).forEach(function (st) { states[st] = 'TODO: describe the ' + st + ' look.'; });
          savePrefab('prefabs', { id: m.id, name: titleCase(m.id), category: 'mechanism', status: 'needed', unity: { prefab: '' }, size: { cells: [1, 1], height: 1.2 }, collision: 'solid', states: states });
        });
        row.appendChild(b);
        body.appendChild(row);
      });
    }
    body.appendChild(el('h3', null, 'Prefabs'));
    var t = el('table');
    var head = el('tr');
    ['Prefab', 'Name', 'Category', 'Status', 'Unity prefab', 'States', 'Used by', ''].forEach(function (h) { head.appendChild(el('th', null, h)); });
    t.appendChild(head);
    d.prefabs.forEach(function (x) {
      var tr = el('tr');
      tr.dataset.prefab = x.id;
      tr.appendChild(el('td', 'id', x.id));
      var nm = el('input', 'f-input'); nm.value = x.name; tr.appendChild(cell(nm));
      tr.appendChild(el('td', null, x.category));
      var st = el('select', 'f-input');
      ['needed', 'in_progress', 'ready', 'procedural'].forEach(function (v) { var o = el('option', null, v); o.value = v; st.appendChild(o); });
      st.value = x.status;
      tr.appendChild(cell(st));
      var up = el('input', 'f-input'); up.value = (x.unity && x.unity.prefab) || ''; up.placeholder = 'Assets/… or addressable key'; tr.appendChild(cell(up));
      var sts = el('td');
      sts.appendChild(el('div', 'states', Object.keys(x.states || {}).join(', ')));
      var miss = (x.statesUsed || []).filter(function (s2) { return !(x.states && x.states[s2] !== undefined) && x.id !== 'crate' && x.id !== 'mirror'; });
      if (miss.length) sts.appendChild(el('div', 'warnstates', 'used but undefined: ' + miss.join(', ')));
      tr.appendChild(sts);
      tr.appendChild(el('td', null, x.usedBy.length ? x.usedBy.join(', ') : '—'));
      var save = el('button', 'small ghost', 'Save');
      save.type = 'button';
      save.addEventListener('click', function () {
        var def = JSON.parse(JSON.stringify(x));
        delete def.usedBy; delete def.statesUsed; delete def.origin;
        def.name = nm.value; def.status = st.value; def.unity = Object.assign({}, def.unity || {}, { prefab: up.value });
        savePrefab('prefabs', def);
      });
      tr.appendChild(cell(save));
      t.appendChild(tr);
    });
    body.appendChild(t);
    body.appendChild(el('h3', null, 'Animations (puppet states the puzzle actions need)'));
    var ta = el('table');
    var ah = el('tr');
    ['Action', 'Puppet state', 'Item action', 'Status', 'Used by', 'Notes'].forEach(function (h) { ah.appendChild(el('th', null, h)); });
    ta.appendChild(ah);
    d.animations.forEach(function (a) {
      var tr = el('tr');
      tr.appendChild(el('td', 'id', a.id));
      tr.appendChild(el('td', null, a.puppetState));
      tr.appendChild(el('td', null, a.itemAction || '—'));
      var c = el('td'); c.appendChild(el('span', 'chip-status st-' + a.status, a.status)); tr.appendChild(c);
      tr.appendChild(el('td', null, a.usedBy.length ? a.usedBy.join(', ') : '—'));
      tr.appendChild(el('td', 'states', a.notes || ''));
      ta.appendChild(tr);
    });
    body.appendChild(ta);
    (d.missingAnimations || []).forEach(function (m) { body.appendChild(el('div', 'note err', 'Animation “' + m.id + '” is used by ' + m.usedBy.join(', ') + ' but not defined.')); });
  }
  function cell(node) { var td = el('td'); td.appendChild(node); return td; }
  function savePrefab(kind, def) {
    fetch('/api/' + kind + '/' + encodeURIComponent(def.id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(def) })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res.ok) { toast('Not saved: ' + res.error, true); return; }
        toast('Saved “' + def.id + '” to the playground production list.');
        return fetch('/api/puzzles').then(function (r) { return r.json(); }).then(function (data) {
          S.prefabs = data.prefabs;
          refresh(false);
          openProduction();
        });
      });
  }

  // ------------------------------------------------------------------------------------ misc UI
  function showTab(name) {
    Array.prototype.forEach.call(document.querySelectorAll('#tabs button'), function (b) { b.classList.toggle('active', b.dataset.tab === name); });
    Array.prototype.forEach.call(document.querySelectorAll('.tab-body'), function (b) { b.hidden = b.dataset.tab !== name; });
  }

  var toastTimer = 0;
  function toast(msg, bad) {
    var t = $('toast');
    t.textContent = msg;
    t.className = 'toast' + (bad ? ' bad' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 3500);
  }

  function wire() {
    $('puzzleSelect').addEventListener('change', function () { selectPuzzle($('puzzleSelect').value); });
    $('tabs').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-tab]');
      if (!b) return;
      showTab(b.dataset.tab);
      // Panels are only refreshed on structural edits; bring the one being opened up to date.
      if (b.dataset.tab === 'advanced') S.form.render(S.puzzle, S.formCtx);
      if (b.dataset.tab === 'build') { S.build.render(S.puzzle, S.formCtx); S.build.setDiscovery(S.discovery); if (S.validation) S.build.setIssues(S.validation.issues, S.compileIssues); }
    });
    $('undoBtn').addEventListener('click', undo);
    $('modePlay').addEventListener('click', function () { setMode(false); });
    $('modeArrange').addEventListener('click', function () { setMode(true); });
    $('modePlan').addEventListener('click', function () { setMode(false); setPlanMode(true); });
    $('productionBtn').addEventListener('click', openProduction);
    $('productionClose').addEventListener('click', function () { $('productionModal').hidden = true; });
    $('planCanvas').addEventListener('mousemove', function (ev) {
      if (!planApi) return;
      var r = $('planCanvas').getBoundingClientRect();
      var c = planApi.cellAt(ev.clientX - r.left, ev.clientY - r.top);
      var keyNow = c ? c.join(',') : '';
      if (keyNow === (S.planHover ? S.planHover.join(',') : '')) return;
      S.planHover = c;
      $('planHover').textContent = describeCell(c);
      drawPlan();
    });
    window.addEventListener('resize', function () { if (S.planMode) drawPlan(); });
    $('viewSide').addEventListener('click', function () { setMode(true, 'side'); });
    $('viewRoom').addEventListener('click', function () { setMode(true, 'room'); });
    $('resetBtn').addEventListener('click', resetPlay);
    $('saveBtn').addEventListener('click', save);
    $('revertBtn').addEventListener('click', revert);
    $('newBtn').addEventListener('click', newPuzzle);
    $('dupBtn').addEventListener('click', duplicate);
    $('jsonEditor').addEventListener('input', onJsonInput);
    $('formatBtn').addEventListener('click', function () {
      try { $('jsonEditor').value = JSON.stringify(JSON.parse($('jsonEditor').value), null, 2); } catch (e) { toast('Fix the JSON first.', true); }
    });
    $('rollBtn').addEventListener('click', roll);
    $('applyRollBtn').addEventListener('click', function () {
      if (!S.roll) return;
      S.kept = S.roll.kept.slice();
      refresh(true);
      showTab('test');
    });
    $('hostSelect').addEventListener('change', function () {
      if (S.layout) S.stage.setScene({ puzzle: S.puzzle, layout: S.layout, variant: S.variant, biome: previewBiome(), itemSprites: S.itemSprites });
      if (S.state) S.stage.setState(S.state);
      renderPlan();
    });
    document.addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 's') { ev.preventDefault(); save(); }
      else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'z' && document.activeElement !== $('jsonEditor')) { ev.preventDefault(); undo(); }
      else if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && !isTyping()) {
        var dir = { ArrowUp: 'N', ArrowDown: 'S', ArrowLeft: 'W', ArrowRight: 'E', w: 'N', s: 'S', a: 'W', d: 'E' }[ev.key];
        if (dir && gridKey(dir)) ev.preventDefault();
      }
    });
  }

  function isTyping() {
    var a = document.activeElement;
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
  }

  // Test hook (UI tests drive the page through this).
  window.PuzzleBuilder = {
    state: function () { return S; },
    walkTo: walkTo,
    setPlanMode: setPlanMode,
    analysed: function () { return !S.pending; },
    discovered: function () { return !S.pending && !S.discovering; },
    setMode: setMode,
    doMoveById: function (id) {
      var m = currentMoves().find(function (x) { return x.ok && x.move.id === id; });
      return m ? doMove(m.move).then(function () { return true; }) : Promise.resolve(false);
    },
  };

  boot();
})();
