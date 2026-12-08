/*
 * World Generator (`npm run dev:world-gen`) — the page.
 *
 *  🛠 Generate
 *  - Left: the generation rules (world-rules.json, the source of truth; every rule shows whether it comes from the
 *    original spec or is a decision of this tool), a multi-seed audit and the spec document.
 *  - Centre: the generated map — terrace rows snaking north, zones by biome, pockets and dead ends, passages and
 *    portals, Start / Boss, static combat, town gates, key items, key-gated obstacles, authored monuments / stages —
 *    with a progression playback, the spec checks and the generation log (every decision, filterable); or a town
 *    drawn flat in 2D (🏘 Town) — towns are 2D side-view layouts.
 *  - Right: what is selected. A town gate shows how its 2D town was put together (matched layout, seed, optional
 *    buildings, NPC places, props, mirroring).
 *
 *  ▶ What can I do now — play.js (window.WGPlay): a play state evaluated against every rule in the world.
 *
 * The generator runs on the server (packages/world-gen/src/worldGen.ts via /api/world/generate); this page draws and
 * explains its JSON. Exposes window.WG.
 */
(function () {
  'use strict';
  var E = window.StageEngine;
  var PREFS_KEY = 'worldGen.prefs';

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
  function titleCase(s) { return String(s || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); }); }
  function toast(text, kind) {
    var t = $('toast');
    if (!t) return;
    t.textContent = text;
    t.className = 'toast' + (kind ? ' ' + kind : '');
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, kind === 'error' ? 6000 : 3000);
  }
  async function api(method, url, body) {
    var init = { method: method, headers: {} };
    if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    var res = await fetch(url, init);
    var data = await res.json().catch(function () { return { error: 'Invalid server response (' + res.status + ')' }; });
    if (!res.ok) { var err = new Error(data.error || 'Request failed (' + res.status + ')'); err.details = data.details; throw err; }
    return data;
  }
  function status(text) {
    var s = $('worldStatus');
    if (s) { s.textContent = text; s.title = text; }
  }
  function getPath(o, p) { return E.getAtPath(o, p); }
  function setPath(o, p, v) { E.setAtPath(o, p, v); }

  var W = {
    active: false, loaded: false,
    rules: null, base: '', specs: [], problems: [], defs: null,
    world: null, busy: false, audit: null, spec: null, ctx: null,
    sel: null, hover: null, step: -1, stageThumbs: {}, townBoxes: [],
    prefs: {
      seed: 'LOOP_1', includeDraftStages: false, tab: 'rules', view: 'map', layers: { spine: true, labels: true, clusters: true, grid: true, npcs: true },
      logStep: '', logSel: false, auditCount: 100, townView: 'rolled', mode: 'generate', townGate: '', epoch: 'fantasy', townScale: 100, townLabels: true,
    },
  };
  try { Object.assign(W.prefs, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')); } catch (e) { /* ignore */ }
  if (W.prefs.view !== 'map' && W.prefs.view !== 'town') W.prefs.view = 'map';
  if (W.prefs.mode !== 'play') W.prefs.mode = 'generate';
  W.prefs.layers = Object.assign({ spine: true, labels: true, clusters: true, grid: true, npcs: true }, W.prefs.layers || {});
  function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(W.prefs)); } catch (e) { /* ignore */ } }
  function rulesDirty() { return !!W.rules && JSON.stringify(W.rules) !== W.base; }

  // ------------------------------------------------------------------ activation

  function playOn() { return W.prefs.mode === 'play' && !!window.WGPlay && !!W.ctx; }

  function setMode(mode) {
    W.prefs.mode = mode === 'play' ? 'play' : 'generate';
    savePrefs();
    document.querySelectorAll('#modeSwitch .seg-btn').forEach(function (b) { b.classList.toggle('on', b.dataset.mode === W.prefs.mode); });
    document.body.classList.toggle('mode-play', W.prefs.mode === 'play');
    if (playOn() && W.world) window.WGPlay.onWorld(W.world);
    if (window.WGPlay) window.WGPlay.applyLayout();
    if (!playOn() && window.WGSeq && window.WGSeq.isOpen()) window.WGSeq.close();
    renderAll();
  }

  function renderAll() {
    renderLeft();
    renderCenter();
    renderPanel();
    renderStatus();
  }

  async function boot() {
    document.querySelectorAll('#modeSwitch .seg-btn').forEach(function (b) { b.addEventListener('click', function () { setMode(b.dataset.mode); }); });
    var seed = $('worldSeed');
    seed.value = W.prefs.seed;
    seed.addEventListener('change', function () { W.prefs.seed = seed.value.trim() || 'LOOP_1'; savePrefs(); generate(); });
    seed.addEventListener('keydown', function (e) { if (e.key === 'Enter') seed.dispatchEvent(new Event('change')); });
    $('reseedBtn').addEventListener('click', function () { generate('LOOP_' + Math.floor(Math.random() * 100000)); });
    $('worldGenerateBtn').addEventListener('click', function () { generate(); });
    fetch('/api/health').then(function (r) { return r.json(); }).then(function (h) {
      var badge = $('hotReloadBadge');
      if (h.ok && badge) { badge.textContent = 'Hot Reload: Active'; badge.classList.add('ok'); }
    }).catch(function () { /* ignore */ });
    document.body.classList.toggle('mode-play', W.prefs.mode === 'play');
    document.querySelectorAll('#modeSwitch .seg-btn').forEach(function (b) { b.classList.toggle('on', b.dataset.mode === W.prefs.mode); });
    try {
      await ensureLoaded();
    } catch (err) {
      toast('Could not load the world rules: ' + err.message, 'error');
      return;
    }
    if (window.WGPlay) window.WGPlay.init(WG);
    renderAll();
    await generate();
    W.ready = true;
  }

  async function ensureLoaded() {
    if (W.loaded) return;
    var info = await api('GET', '/api/world-rules');
    W.rules = info.rules;
    W.base = JSON.stringify(info.rules);
    W.specs = info.specs;
    W.problems = info.problems;
    W.resolvedDefaults = info.resolved;
    W.defs = await api('GET', '/api/stage-definitions');
    W.ctx = await api('GET', '/api/world/play-context');
    W.loaded = true;
  }

  // ------------------------------------------------------------------ generate / audit / save

  async function generate(seed) {
    if (seed !== undefined) { W.prefs.seed = String(seed); savePrefs(); }
    var si = $('worldSeed');
    if (si) si.value = W.prefs.seed;
    W.busy = true;
    renderStatus();
    try {
      var body = { seed: W.prefs.seed, includeDraftStages: !!W.prefs.includeDraftStages };
      if (rulesDirty()) body.rules = W.rules;
      W.world = await api('POST', '/api/world/generate', body);
      W.step = -1;
      if (W.sel && !selectionExists(W.sel)) W.sel = null;
      var fails = W.world.checks.filter(function (c) { return !c.ok; }).length;
      if (window.WGPlay && W.ctx) window.WGPlay.onWorld(W.world);
      if (W.prefs.townGate && !W.world.towns.some(function (t) { return t.id === W.prefs.townGate; })) W.prefs.townGate = '';
      status('World "' + W.world.seed + '": ' + W.world.zones.length + ' rooms, ' + W.world.clusters.length + ' clusters, ' + W.world.towns.length + ' towns' + (fails ? ' — ' + fails + ' spec check(s) failed' : ' — all spec checks pass'));
    } catch (err) {
      toast('Generation failed: ' + err.message, 'error');
    } finally {
      W.busy = false;
      renderAll();
    }
  }

  function selectionExists(sel) {
    var w = W.world;
    if (!w || !sel) return false;
    if (sel.kind === 'zone') return w.zones.some(function (z) { return z.id === sel.id; });
    if (sel.kind === 'town') return w.towns.some(function (t) { return t.id === sel.id; });
    if (sel.kind === 'edge') return w.edges.some(function (e) { return e.id === sel.id; });
    return true;
  }

  async function runAudit() {
    W.audit = { busy: true };
    renderLeft();
    try {
      var body = { count: W.prefs.auditCount, prefix: 'AUDIT_', includeDraftStages: !!W.prefs.includeDraftStages, play: !!W.prefs.auditPlay };
      if (rulesDirty()) body.rules = W.rules;
      W.audit = await api('POST', '/api/world/audit', body);
    } catch (err) {
      W.audit = null;
      toast('Audit failed: ' + err.message, 'error');
    }
    renderLeft();
  }

  async function saveRules() {
    try {
      var out = await api('PUT', '/api/world-rules', W.rules);
      W.base = JSON.stringify(W.rules);
      W.problems = out.problems;
      toast('Saved world-rules.json', 'ok');
    } catch (err) {
      toast('Rules not saved: ' + err.message + (Array.isArray(err.details) ? ' — ' + err.details.map(function (d) { return d.path + ': ' + d.message; }).join(' · ') : ''), 'error');
    }
    renderLeft();
  }

  async function saveWorld() {
    if (!W.world) return;
    try {
      var out = await api('POST', '/api/worlds', W.world);
      toast('Saved ' + out.path.replace(/^.*?(data[\\/])/, '$1'), 'ok');
    } catch (err) { toast(err.message, 'error'); }
  }

  function downloadWorld() {
    if (!W.world) return;
    var a = el('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(W.world, null, 2)], { type: 'application/json' }));
    a.download = 'world-' + W.world.seed.replace(/[^A-Za-z0-9_-]+/g, '_') + '.json';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /** The engine-facing package (epoch.world — docs/unity-importer/schemas/world-package.schema.json). */
  async function exportPackage() {
    if (!W.world) return;
    try {
      var body = { seed: W.prefs.seed, includeDraftStages: !!W.prefs.includeDraftStages };
      if (rulesDirty()) body.rules = W.rules;
      var pkg = await api('POST', '/api/world/package', body);
      var a = el('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' }));
      a.download = 'world-' + W.world.seed.replace(/[^A-Za-z0-9_-]+/g, '_') + '.epoch.json';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      toast('Exported the world package (epoch.world v' + pkg.formatVersion + ', generator v' + pkg.generator.version + ')', 'ok');
    } catch (err) { toast('Export failed: ' + err.message, 'error'); }
  }

  // ------------------------------------------------------------------ left column: seed, rules, audit, spec

  function renderLeft() {
    var root = $('worldLeft');
    if (!root || !W.loaded) return;
    var scroll = root.scrollTop;
    root.innerHTML = '';
    if (playOn()) {
      window.WGPlay.renderLeft(root);
      root.scrollTop = scroll;
      return;
    }
    var head = el('div', 'wl-head');
    head.appendChild(el('h2', null, '🛠 Generation rules'));
    var opts = el('label', 'tb-check');
    var cb = el('input'); cb.type = 'checkbox'; cb.checked = !!W.prefs.includeDraftStages;
    cb.id = 'worldDraftStages';
    cb.addEventListener('change', function () { W.prefs.includeDraftStages = cb.checked; savePrefs(); generate(); });
    opts.appendChild(cb);
    opts.appendChild(document.createTextNode(' Treat draft stages as production (preview only)'));
    head.appendChild(opts);
    var acts = el('div', 'field-row');
    var ex = btn('⤓ Export for the game', 'small', exportPackage, 'The engine-facing world package (epoch.world): rooms, connections, stages, towns, spawns, NPCs, items, locks, paths — no debug data');
    ex.id = 'worldExportBtn';
    acts.appendChild(ex);
    acts.appendChild(btn('⤓ Download JSON', 'ghost small', downloadWorld, 'The whole generated world with its trace (layout, content, towns, NPCs, stages, progression, trace)'));
    acts.appendChild(btn('Save to playground', 'ghost small', saveWorld, 'data/playground/worlds/<seed>.json'));
    head.appendChild(acts);
    root.appendChild(head);
    var tabs = el('div', 'seg wl-tabs');
    [['rules', 'Rules' + (rulesDirty() ? ' ●' : '')], ['audit', 'Audit'], ['spec', 'Spec']].forEach(function (t) {
      var b = btn(t[1], 'seg-btn' + (W.prefs.tab === t[0] ? ' on' : ''), function () { W.prefs.tab = t[0]; savePrefs(); renderLeft(); });
      b.dataset.tab = t[0];
      tabs.appendChild(b);
    });
    root.appendChild(tabs);
    var body = el('div', 'wl-body');
    root.appendChild(body);
    if (W.prefs.tab === 'rules') renderRules(body);
    else if (W.prefs.tab === 'audit') renderAudit(body);
    else renderSpec(body);
    root.scrollTop = scroll;
  }

  function specOf(path) { return W.specs.find(function (s) { return s.path === path; }) || null; }

  function ruleField(spec) {
    var w = el('div', 'rule');
    var head = el('div', 'rule-head');
    head.appendChild(el('span', 'rule-label', spec.label));
    var badge = el('span', 'origin origin-' + spec.origin, spec.origin === 'spec' ? 'spec' : 'tool decision');
    badge.title = spec.origin === 'spec' ? 'From WORLD_GENERATION.md (the Unity WorldGenerator)' : 'The spec is silent here — this tool made a choice. Confirm it against the game.';
    head.appendChild(badge);
    w.appendChild(head);
    var cur = getPath(W.rules, spec.path);
    if (cur === undefined) cur = getPath(W.resolvedDefaults || {}, spec.path);
    var onChange = function (v) { setPath(W.rules, spec.path, v); scheduleRegen(); };
    var row = el('div', 'field-row');
    if (spec.type === 'bool') {
      var c = el('input'); c.type = 'checkbox'; c.checked = !!cur;
      c.addEventListener('change', function () { onChange(c.checked); });
      row.appendChild(c);
    } else if (spec.type === 'int' || spec.type === 'number') {
      var r = el('input'); r.type = 'range'; r.min = spec.min; r.max = spec.max; r.step = spec.step || 1; r.value = cur;
      var n = el('input', 'num'); n.type = 'number'; n.min = spec.min; n.max = spec.max; n.step = spec.step || 1; n.value = cur;
      var commit = function (v) { if (!isFinite(v)) return; if (spec.type === 'int') v = Math.round(v); onChange(v); };
      r.addEventListener('input', function () { n.value = r.value; commit(Number(r.value)); });
      n.addEventListener('input', function () { if (n.value === '') return; r.value = n.value; commit(Number(n.value)); });
      row.appendChild(r); row.appendChild(n);
    } else if (spec.type === 'pair') {
      [0, 1].forEach(function (i) {
        var n2 = el('input', 'num'); n2.type = 'number'; n2.step = spec.step || 1; n2.value = cur ? cur[i] : '';
        n2.addEventListener('input', function () { var v = Number(n2.value); if (!isFinite(v) || n2.value === '') return; var now = (getPath(W.rules, spec.path) || [0, 0]).slice(); now[i] = v; onChange(now); });
        row.appendChild(n2);
        if (!i) row.appendChild(el('span', 'pair-sep', '–'));
      });
    } else if (spec.type === 'intList') {
      var t = el('input', 'text'); t.value = Array.isArray(cur) ? cur.join(', ') : '';
      t.addEventListener('change', function () { onChange(t.value.split(',').map(function (x) { return Math.round(Number(x.trim())); }).filter(function (x) { return isFinite(x); })); });
      row.appendChild(t);
    } else if (spec.path === 'towns.gates') {
      row.appendChild(listEditor(cur || [], [['role', 'text'], ['at', 'number'], ['state', 'text']], function (v) { onChange(v); }));
    } else if (spec.path === 'anchors.combatZones') {
      row.appendChild(listEditor(cur || [], [['id', 'text'], ['from', 'number'], ['to', 'number']], function (v) { onChange(v); }));
    } else {
      var t2 = el('input', 'text'); t2.value = Array.isArray(cur) ? cur.join(', ') : String(cur === undefined ? '' : cur);
      t2.addEventListener('change', function () { onChange(t2.value.split(',').map(function (x) { return x.trim(); }).filter(Boolean)); });
      row.appendChild(t2);
    }
    w.appendChild(row);
    w.appendChild(el('div', 'rule-help', spec.help));
    var prob = (W.problems || []).filter(function (p) { return p.path.indexOf(spec.path) === 0; });
    if (prob.length) w.appendChild(el('div', 'rule-err', prob.map(function (p) { return p.message; }).join(' · ')));
    return w;
  }

  /** A small table editor for lists of objects (town gates, combat zones). */
  function listEditor(list, cols, onChange) {
    var box = el('div', 'list-editor');
    var data = clone(list);
    data.forEach(function (rowData, i) {
      var r = el('div', 'le-row');
      cols.forEach(function (c) {
        var inp = el('input', c[1] === 'number' ? 'num' : 'text');
        if (c[1] === 'number') { inp.type = 'number'; inp.step = 0.05; inp.min = 0; inp.max = 1; }
        inp.value = rowData[c[0]] === undefined ? '' : rowData[c[0]];
        inp.placeholder = c[0];
        inp.title = c[0];
        inp.addEventListener('change', function () { rowData[c[0]] = c[1] === 'number' ? Number(inp.value) : inp.value; onChange(clone(data)); });
        r.appendChild(inp);
      });
      r.appendChild(btn('✕', 'ct-remove', function () { data.splice(i, 1); onChange(clone(data)); renderLeft(); }));
      box.appendChild(r);
    });
    box.appendChild(btn('+ add', 'ghost small', function () { var o = {}; cols.forEach(function (c) { o[c[0]] = c[1] === 'number' ? 0.5 : ''; }); data.push(o); onChange(clone(data)); renderLeft(); }));
    return box;
  }

  var regenTimer = 0;
  function scheduleRegen() {
    clearTimeout(regenTimer);
    regenTimer = setTimeout(function () {
      // local validation mirrors the server's
      W.problems = [];
      generate();
      var t = document.querySelector('.wl-tabs .seg-btn[data-tab="rules"]');
      if (t) t.textContent = 'Rules' + (rulesDirty() ? ' ●' : '');
      var sv = $('worldSaveRules');
      if (sv) sv.disabled = !rulesDirty();
    }, 350);
  }

  function renderRules(body) {
    var bar = el('div', 'field-row');
    var sv = btn('Save rules', '', saveRules, 'Write data/master/BaseCampaign/world-rules.json');
    sv.id = 'worldSaveRules';
    sv.disabled = !rulesDirty();
    bar.appendChild(sv);
    var rv = btn('Revert', 'ghost small', function () { W.rules = JSON.parse(W.base); renderLeft(); generate(); });
    rv.disabled = !rulesDirty();
    bar.appendChild(rv);
    body.appendChild(bar);
    body.appendChild(el('p', 'muted', 'world-rules.json is the source of truth for world building. Edits regenerate the preview at once; Save writes them for everyone. Rules marked “tool decision” fill gaps in the original spec — confirm them against the game.'));
    var groups = {};
    var order = [];
    W.specs.forEach(function (s) {
      var g = s.path.split('.')[0];
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(s);
    });
    var names = { layout: 'Pass 1 — Macro layout', biomes: 'Biomes', anchors: 'Anchors', towns: 'Towns', content: 'Branch content & obstacles', authored: 'Authored stages & monuments', verification: 'Progression' };
    order.forEach(function (g) {
      var d = el('details', 'rule-group');
      d.open = g === 'layout' || g === 'towns';
      d.appendChild(el('summary', null, names[g] || titleCase(g)));
      groups[g].forEach(function (s) { d.appendChild(ruleField(s)); });
      body.appendChild(d);
    });
  }

  function renderAudit(body) {
    var bar = el('div', 'field-row');
    var cnt = el('select');
    [25, 50, 100, 200, 500].forEach(function (n) { cnt.appendChild(new Option(n + ' seeds', n)); });
    cnt.value = String(W.prefs.auditCount);
    cnt.addEventListener('change', function () { W.prefs.auditCount = Number(cnt.value); savePrefs(); });
    bar.appendChild(cnt);
    var go = btn(W.audit && W.audit.busy ? 'Running…' : 'Run audit', '', runAudit, 'Generate many worlds with the current rules and check every one against the spec');
    go.id = 'worldAuditBtn';
    go.disabled = !!(W.audit && W.audit.busy);
    bar.appendChild(go);
    body.appendChild(bar);
    var pl = el('label', 'tb-check');
    var pc = el('input'); pc.type = 'checkbox'; pc.checked = !!W.prefs.auditPlay;
    pc.id = 'worldAuditPlay';
    pc.addEventListener('change', function () { W.prefs.auditPlay = pc.checked; savePrefs(); });
    pl.appendChild(pc);
    pl.appendChild(document.createTextNode(' Also play each world to the end (slower): boss, keys, quests, flags nothing sets'));
    body.appendChild(pl);
    body.appendChild(el('p', 'muted', 'Generates AUDIT_1 … AUDIT_n with the current rules (unsaved edits included) and reports how often each spec check passes — the quickest way to see what a rule change does.'));
    var a = W.audit;
    if (!a || a.busy) return;
    body.appendChild(el('div', 'muted', a.count + ' worlds in ' + a.ms + ' ms · ' + a.softLocks + ' soft-lock' + (a.softLocks === 1 ? '' : 's') + ' · area ' + Math.round(a.area.min) + ' / ' + Math.round(a.area.median) + ' / ' + Math.round(a.area.max) + ' u² (min / median / max)'));
    var list = el('div', 'audit-checks');
    a.checks.forEach(function (c) {
      var row = el('div', 'audit-row' + (c.rate < 1 ? ' bad' : ''));
      row.appendChild(el('span', 'ck', c.rate === 1 ? '✓' : '✗'));
      row.appendChild(el('span', 'audit-label', c.label));
      var bar2 = el('span', 'audit-bar');
      var fill = el('span', 'fill');
      fill.style.width = Math.round(c.rate * 100) + '%';
      bar2.appendChild(fill);
      row.appendChild(bar2);
      row.appendChild(el('span', 'audit-rate', Math.round(c.rate * 1000) / 10 + '%'));
      if (c.failSeeds.length) {
        var seeds = el('div', 'audit-seeds');
        c.failSeeds.forEach(function (s) { seeds.appendChild(btn(s, 'chip-btn', function () { generate(s); })); });
        row.appendChild(seeds);
      }
      list.appendChild(row);
    });
    body.appendChild(list);
    var dists = el('div', 'audit-dists');
    Object.keys(a.distributions).forEach(function (k) { dists.appendChild(histogram(titleCase(k.replace(/([A-Z])/g, ' $1')), a.distributions[k], a.count)); });
    dists.appendChild(histogram('Authored stage use', a.usage.stages, a.count));
    dists.appendChild(histogram('Town layouts (role:layout)', a.usage.towns, a.count));
    body.appendChild(dists);
    if (a.play) {
      var pb = el('div', 'audit-play');
      pb.id = 'auditPlay';
      pb.appendChild(el('div', 'group-title', 'Played to the end (every epoch and loop)'));
      [['Boss reached', a.play.bossReached], ['Every key collected', a.play.allKeys], ['Every room reached', a.play.allRooms]].concat(a.play.quests.map(function (q) { return ['Quest: ' + q.title, q.rate]; })).forEach(function (r) {
        var row = el('div', 'audit-row' + (r[1] < 1 ? ' bad' : ''));
        row.appendChild(el('span', 'ck', r[1] === 1 ? '✓' : '✗'));
        row.appendChild(el('span', 'audit-label', r[0]));
        var bar3 = el('span', 'audit-bar'); var f3 = el('span', 'fill'); f3.style.width = Math.round(r[1] * 100) + '%'; bar3.appendChild(f3); row.appendChild(bar3);
        row.appendChild(el('span', 'audit-rate', Math.round(r[1] * 1000) / 10 + '%'));
        pb.appendChild(row);
      });
      pb.appendChild(el('div', 'muted', 'About ' + Math.round(a.play.avgSteps) + ' actions per play-through.'));
      if (a.play.neverSet.length) {
        pb.appendChild(el('div', 'group-title', 'Flags something reads but nothing in the world sets'));
        a.play.neverSet.forEach(function (f) { pb.appendChild(el('div', 'audit-gap', f.id + ' — ' + Math.round(f.rate * 100) + '% of worlds')); });
      }
      if (a.play.neverAvailable.length) {
        pb.appendChild(el('div', 'group-title', 'Things no play-through can do'));
        a.play.neverAvailable.forEach(function (x) { pb.appendChild(el('div', 'audit-gap', x.label + ' — ' + Math.round(x.rate * 100) + '%')); });
      }
      body.appendChild(pb);
    }
  }

  function histogram(title, obj, total) {
    var box = el('div', 'hist');
    box.appendChild(el('div', 'group-title', title));
    var keys = Object.keys(obj).sort(function (x, y) { var a = Number(x), b = Number(y); return isFinite(a) && isFinite(b) ? a - b : obj[y] - obj[x]; });
    keys.forEach(function (k) {
      var row = el('div', 'hist-row');
      row.appendChild(el('span', 'hist-key', k));
      var bar = el('span', 'hist-bar');
      var f = el('span', 'fill');
      f.style.width = Math.round((obj[k] / total) * 100) + '%';
      bar.appendChild(f);
      row.appendChild(bar);
      row.appendChild(el('span', 'hist-val', String(obj[k])));
      box.appendChild(row);
    });
    return box;
  }

  async function renderSpec(body) {
    if (!W.spec) {
      body.appendChild(el('div', 'muted', 'Loading…'));
      try { W.spec = await api('GET', '/api/world/spec'); } catch (err) { W.spec = { text: 'Could not load the spec: ' + err.message }; }
      if (W.prefs.tab === 'spec') renderLeft();
      return;
    }
    body.appendChild(el('div', 'muted', W.spec.path || ''));
    body.appendChild(renderMarkdown(W.spec.text || ''));
  }

  /** Tiny markdown: headings, tables, lists, code, bold. Enough for the spec. */
  function renderMarkdown(text) {
    var box = el('div', 'md');
    var lines = text.split('\n');
    var i = 0;
    function inline(s) {
      var span = el('span');
      var parts = s.split(/(`[^`]+`|\*\*[^*]+\*\*)/);
      parts.forEach(function (p) {
        if (/^`.*`$/.test(p)) span.appendChild(el('code', null, p.slice(1, -1)));
        else if (/^\*\*.*\*\*$/.test(p)) span.appendChild(el('b', null, p.slice(2, -2)));
        else if (p) span.appendChild(document.createTextNode(p));
      });
      return span;
    }
    while (i < lines.length) {
      var l = lines[i];
      if (/^#{1,4} /.test(l)) { var lvl = l.match(/^#+/)[0].length; var h = el('h' + Math.min(6, lvl + 2)); h.appendChild(inline(l.replace(/^#+ /, ''))); box.appendChild(h); i++; continue; }
      if (/^\|/.test(l)) {
        var table = el('table');
        var first = true;
        while (i < lines.length && /^\|/.test(lines[i])) {
          var cells = lines[i].split('|').slice(1, -1).map(function (c) { return c.trim(); });
          if (!cells.every(function (c) { return /^-+$/.test(c); })) {
            var tr = el('tr');
            cells.forEach(function (c) { var td = el(first ? 'th' : 'td'); td.appendChild(inline(c)); tr.appendChild(td); });
            table.appendChild(tr);
            first = false;
          }
          i++;
        }
        box.appendChild(table);
        continue;
      }
      if (/^\s*[-*] /.test(l) || /^\s*\d+\. /.test(l)) {
        var ul = el('ul');
        while (i < lines.length && (/^\s*[-*] /.test(lines[i]) || /^\s*\d+\. /.test(lines[i]))) {
          var li = el('li');
          li.style.marginLeft = (lines[i].match(/^\s*/)[0].length * 6) + 'px';
          li.appendChild(inline(lines[i].replace(/^\s*([-*]|\d+\.) /, '')));
          ul.appendChild(li);
          i++;
        }
        box.appendChild(ul);
        continue;
      }
      if (/^---/.test(l) || !l.trim()) { i++; continue; }
      var para = el('p');
      para.appendChild(inline(l));
      box.appendChild(para);
      i++;
    }
    return box;
  }

  // ------------------------------------------------------------------ centre: toolbar, map, checks, log

  var ROLE_COLORS = { start: '#34d399', boss: '#f87171', town: '#fbbf24', combat: '#ef4444', key: '#facc15', treasure: '#f59e0b', field: '#86efac' };
  var KEY_COLORS = ['#facc15', '#38bdf8', '#f472b6', '#a78bfa', '#fb923c', '#4ade80'];

  function renderCenter() {
    var root = $('worldCenter');
    if (!root || !W.loaded) return;
    root.innerHTML = '';
    var bar = el('div', 'preview-toolbar world-toolbar');
    var seg = el('span', 'seg');
    seg.id = 'viewSwitch';
    [['map', '🗺 Map'], ['town', '🏘 Town (2D)']].forEach(function (v) {
      var b = btn(v[1], 'seg-btn' + (W.prefs.view === v[0] ? ' on' : ''), function () { setView(v[0]); });
      b.dataset.view = v[0];
      seg.appendChild(b);
    });
    bar.appendChild(seg);
    bar.appendChild(el('span', 'tb-sep'));
    if (W.prefs.view === 'town') {
      var ts = el('select');
      ts.id = 'townSelect';
      ts.title = 'Which of this world\'s towns to show';
      (W.world ? W.world.towns : []).forEach(function (t) { ts.appendChild(new Option((t.townName || t.layoutId || t.id) + ' — ' + t.role + (t.state === 'ruined' ? ' (ruined)' : ''), t.id)); });
      var cur = viewTown();
      if (cur) ts.value = cur.id;
      ts.addEventListener('change', function () { W.prefs.townGate = ts.value; savePrefs(); select({ kind: 'town', id: ts.value }); });
      bar.appendChild(ts);
      if (!playOn()) {
        var es = el('select');
        es.id = 'townEpoch';
        es.title = 'Epoch the town is drawn in (placed items change look per epoch)';
        (W.ctx ? W.ctx.epochs : []).forEach(function (e) { es.appendChild(new Option(e.name || e.id, e.id)); });
        es.value = W.prefs.epoch;
        es.addEventListener('change', function () { W.prefs.epoch = es.value; savePrefs(); drawTown(); });
        bar.appendChild(es);
        var sg = el('span', 'seg');
        [['rolled', 'As built'], ['options', 'All options']].forEach(function (v) {
          var b = btn(v[1], 'seg-btn' + (W.prefs.townView === v[0] ? ' on' : ''), function () { W.prefs.townView = v[0]; savePrefs(); renderCenter(); renderPanel(); }, v[0] === 'rolled' ? 'The town as this world builds it' : 'Every optional building / NPC place / prop, with its roll (absent ones dashed)');
          b.dataset.townView = v[0];
          sg.appendChild(b);
        });
        bar.appendChild(sg);
      }
      var lab = el('label', 'tb-check');
      var lc = el('input'); lc.type = 'checkbox'; lc.checked = W.prefs.townLabels !== false;
      lc.addEventListener('change', function () { W.prefs.townLabels = lc.checked; savePrefs(); drawTown(); });
      lab.appendChild(lc); lab.appendChild(document.createTextNode(' Labels'));
      bar.appendChild(lab);
      var zl = el('label', 'tb-label', 'Zoom ');
      zl.title = '100% fits the town to the view height; scroll sideways along the street';
      var z = el('input'); z.type = 'range'; z.min = 50; z.max = 250; z.step = 5; z.value = W.prefs.townScale;
      z.id = 'townZoom';
      var zv = el('span', 'muted', W.prefs.townScale + '%');
      z.addEventListener('input', function () { W.prefs.townScale = Number(z.value); zv.textContent = z.value + '%'; savePrefs(); drawTown(); });
      zl.appendChild(z);
      zl.appendChild(zv);
      bar.appendChild(zl);
    } else if (!playOn()) {
      [['spine', 'Spine'], ['labels', 'Labels'], ['clusters', 'Clusters'], ['grid', 'Rows'], ['npcs', 'NPCs']].forEach(function (l) {
        var lab2 = el('label', 'tb-check');
        var c2 = el('input'); c2.type = 'checkbox'; c2.checked = W.prefs.layers[l[0]] !== false;
        c2.addEventListener('change', function () { W.prefs.layers[l[0]] = c2.checked; savePrefs(); drawMap(); });
        lab2.appendChild(c2);
        lab2.appendChild(document.createTextNode(' ' + l[1]));
        bar.appendChild(lab2);
      });
      if (W.world && !playOn()) {
        bar.appendChild(el('span', 'tb-sep'));
        var passes = W.world.progression.iterations.length;
        var pl = el('label', 'tb-label', 'Progression ');
        var r = el('input'); r.type = 'range'; r.min = -1; r.max = passes - 1; r.step = 1; r.value = W.step;
        r.id = 'worldStep';
        r.title = 'Step through VerifyProgression: rooms reached in each pass (keys collected, obstacles unlocked)';
        var lbl = el('span', 'muted', W.step < 0 ? 'all' : 'pass ' + (W.step + 1) + '/' + passes);
        r.addEventListener('input', function () { W.step = Number(r.value); lbl.textContent = W.step < 0 ? 'all' : 'pass ' + (W.step + 1) + '/' + passes; drawMap(); renderStepNote(); });
        pl.appendChild(r); pl.appendChild(lbl);
        bar.appendChild(pl);
      }
    }
    if (playOn()) {
      bar.appendChild(el('span', 'tb-sep'));
      window.WGPlay.renderToolbar(bar);
    }
    root.appendChild(bar);
    var view = el('div', 'wg-view');
    if (W.prefs.view === 'town') {
      var tw = el('div', 'town-wrap');
      tw.id = 'townWrap';
      var tc = el('canvas');
      tc.id = 'townCanvas';
      tw.appendChild(tc);
      var tip0 = el('div', 'world-tip');
      tip0.id = 'townTip';
      tip0.hidden = true;
      tw.appendChild(tip0);
      view.appendChild(tw);
      var tt = el('div', 'town-title');
      tt.id = 'townTitle';
      view.appendChild(tt);
      bindTown(tc);
    } else {
      var wrap = el('div', 'world-map-wrap');
      wrap.id = 'worldMapWrap';
      var c = el('canvas');
      c.id = 'worldCanvas';
      wrap.appendChild(c);
      var tip = el('div', 'world-tip');
      tip.id = 'worldTip';
      tip.hidden = true;
      wrap.appendChild(tip);
      var note = el('div', 'world-step-note');
      note.id = 'worldStepNote';
      wrap.appendChild(note);
      view.appendChild(wrap);
      bindMap(c);
    }
    root.appendChild(view);
    var bottom = el('div', 'wg-bottom');
    bottom.id = 'worldBottom';
    root.appendChild(bottom);
    renderBottom();
    renderStepNote();
    requestAnimationFrame(function () {
      if (W.prefs.view === 'town') drawTown(); else drawMap();
      if (window.WGSeq) window.WGSeq.refresh();
    });
  }

  /** Under the view: the spec checks + generation log (Generate), or the "What can I do now" list (play). */
  function renderBottom() {
    var bottom = $('worldBottom');
    if (!bottom) return;
    var scroll = bottom.scrollTop;
    bottom.innerHTML = '';
    if (playOn()) {
      window.WGPlay.renderBottom(bottom);
      bottom.scrollTop = scroll;
      return;
    }
    var checks = el('div', 'world-checks');
    checks.id = 'worldChecks';
    bottom.appendChild(checks);
    var log = el('div', 'world-log');
    log.id = 'worldLog';
    bottom.appendChild(log);
    renderChecks();
    renderLog();
  }

  function setView(view) {
    if (view === 'town' && !viewTown()) { toast('This world has no towns.', ''); return; }
    W.prefs.view = view === 'town' ? 'town' : 'map';
    if (W.prefs.view === 'town') {
      var t = viewTown();
      if (t) W.prefs.townGate = t.id;
    }
    savePrefs();
    renderCenter();
  }

  /** The town the 2D view shows: the selected one, else the last one shown, else the first. */
  function viewTown() {
    if (!W.world || !W.world.towns.length) return null;
    var t = currentTown();
    if (t) return t;
    return W.world.towns.find(function (x) { return x.id === W.prefs.townGate; }) || W.world.towns[0];
  }

  function renderStatus() {
    var b = $('worldGenerateBtn');
    if (b) { b.textContent = W.busy ? 'Generating…' : 'Generate'; b.disabled = W.busy; }
  }

  function renderStepNote() {
    var n = $('worldStepNote');
    if (!n) return;
    if (!W.world || W.step < 0) { n.hidden = true; return; }
    var it = W.world.progression.iterations[W.step];
    n.hidden = false;
    n.textContent = 'Pass ' + (W.step + 1) + ': +' + it.reached.length + ' room(s)' + (it.unlocked.length ? ' · unlocked ' + it.unlocked.length : '') + (it.keys.length ? ' · collected ' + it.keys.join(', ') : ' · no new keys → fixed point');
  }

  function renderChecks() {
    var box = $('worldChecks');
    if (!box) return;
    box.innerHTML = '';
    if (!W.world) return;
    W.world.checks.forEach(function (c) {
      var chip = el('span', 'wcheck ' + (c.ok ? 'ok' : 'bad'), (c.ok ? '✓ ' : '✗ ') + c.label);
      chip.title = c.detail;
      box.appendChild(chip);
    });
  }

  /** The generation log; filtered by step, or to the entries about the selection. */
  function renderLog() {
    var box = $('worldLog');
    if (!box) return;
    box.innerHTML = '';
    if (!W.world) return;
    var head = el('div', 'wlog-head');
    head.appendChild(el('b', null, 'Generation log'));
    var steps = [];
    W.world.trace.forEach(function (t) { if (steps.indexOf(t.step) < 0) steps.push(t.step); });
    var sel = el('select');
    sel.appendChild(new Option('All steps (' + W.world.trace.length + ')', ''));
    steps.forEach(function (s) { sel.appendChild(new Option(s, s)); });
    sel.value = W.prefs.logStep;
    sel.addEventListener('change', function () { W.prefs.logStep = sel.value; savePrefs(); renderLog(); });
    head.appendChild(sel);
    var lab = el('label', 'tb-check');
    var cb = el('input'); cb.type = 'checkbox'; cb.checked = !!W.prefs.logSel;
    cb.addEventListener('change', function () { W.prefs.logSel = cb.checked; savePrefs(); renderLog(); });
    lab.appendChild(cb);
    lab.appendChild(document.createTextNode(' Only the selection'));
    head.appendChild(lab);
    box.appendChild(head);
    var refs = selectionRefs();
    var list = el('ol', 'wlog-list');
    W.world.trace.forEach(function (t, i) {
      if (W.prefs.logStep && t.step !== W.prefs.logStep) return;
      var related = refs.length && t.refs.some(function (r) { return refs.indexOf(r) >= 0; });
      if (W.prefs.logSel && refs.length && !related) return;
      var li = el('li', 'wlog ' + (t.level || 'info') + (related ? ' related' : ''));
      li.appendChild(el('span', 'wlog-step', t.step));
      li.appendChild(el('span', 'wlog-msg', t.message));
      li.title = t.refs.join(', ');
      li.addEventListener('click', function () { selectRef(t.refs); });
      li.dataset.i = String(i);
      list.appendChild(li);
    });
    box.appendChild(list);
  }

  /** Ids the current selection is known by in the trace. */
  function selectionRefs() {
    var s = W.sel;
    if (!s || !W.world) return [];
    if (playOn()) {
      var pr = window.WGPlay.selectionRefs();
      if (pr) return pr;
    }
    if (s.kind === 'zone') {
      var z = zoneById(s.id);
      var out = [s.id];
      if (z) out.push(z.clusterId);
      var c = clusterById(z && z.clusterId);
      if (c && c.authored) out.push('stage:' + c.authored.stageId);
      W.world.edges.forEach(function (e) { if (e.from === s.id || e.to === s.id) out.push(e.id); });
      W.world.towns.forEach(function (t) { if (t.zoneId === s.id) out.push(t.id); });
      return out;
    }
    if (s.kind === 'town') {
      var t = W.world.towns.find(function (x) { return x.id === s.id; });
      return t ? [t.id, t.zoneId, 'layout:' + t.layoutId, 'town:' + t.townId] : [s.id];
    }
    return [s.id];
  }

  function selectRef(refs) {
    var w = W.world;
    for (var i = 0; i < refs.length; i++) {
      var r = refs[i];
      if (w.towns.some(function (t) { return t.id === r; })) return select({ kind: 'town', id: r });
      if (zoneById(r)) return select({ kind: 'zone', id: r });
      if (w.edges.some(function (e) { return e.id === r; })) return select({ kind: 'edge', id: r });
      var c = clusterById(r);
      if (c) return select({ kind: 'zone', id: c.zones[0] });
    }
  }

  function select(sel) {
    W.sel = sel;
    if (W.prefs.view === 'town') {
      var t = currentTown();
      if (t && t.id !== W.prefs.townGate) {
        W.prefs.townGate = t.id;
        savePrefs();
        var ts = $('townSelect');
        if (ts) ts.value = t.id;
        var tw = $('townWrap');
        if (tw) tw.scrollLeft = 0;
      }
    }
    renderPanel();
    if (playOn()) window.WGPlay.onSelect();
    else renderLog();
    redraw();
  }

  function redraw() {
    if (W.prefs.view === 'town') drawTown();
    else drawMap();
  }

  function zoneById(id) { return W.world ? W.world.zones.find(function (z) { return z.id === id; }) : null; }
  function clusterById(id) { return W.world ? W.world.clusters.find(function (c) { return c.id === id; }) : null; }
  function biomeColor(id) {
    var b = W.world && W.world.biomes.find(function (x) { return x.id === id; });
    return (b && b.color) || '#64748b';
  }
  function keyColor(tag) {
    var tags = W.world ? W.world.items.map(function (i) { return i.keyTag; }) : [];
    var i = tags.indexOf(tag);
    return KEY_COLORS[(i < 0 ? 0 : i) % KEY_COLORS.length];
  }

  // ---- map geometry

  var M = { scale: 1, ox: 0, oy: 0, W: 0, H: 0, dpr: 1, boxes: [] };

  function mapTransform(c) {
    var w = W.world;
    var rect = c.getBoundingClientRect();
    var dpr = window.devicePixelRatio || 1;
    c.width = Math.max(300, Math.round(rect.width * dpr));
    c.height = Math.max(200, Math.round(rect.height * dpr));
    var b = w.stats.bounds;
    var padX = 18 * dpr, padTop = 40 * dpr, padBottom = 26 * dpr;
    var sx = (c.width - padX * 2) / Math.max(1, b.x1 - b.x0);
    var sy = (c.height - padTop - padBottom) / Math.max(1, b.z1 - b.z0);
    M.scale = Math.min(sx, sy * 1.0);
    M.dpr = dpr;
    M.W = c.width; M.H = c.height;
    M.ox = (c.width - (b.x1 - b.x0) * M.scale) / 2 - b.x0 * M.scale;
    M.oy = padTop + ((c.height - padTop - padBottom) - (b.z1 - b.z0) * M.scale) / 2 + b.z1 * M.scale;
  }
  function mx(x) { return M.ox + x * M.scale; }
  function my(z) { return M.oy - z * M.scale; }

  function reachedUpTo() {
    if (W.step < 0 || !W.world) return null;
    var set = {};
    for (var i = 0; i <= W.step; i++) W.world.progression.iterations[i].reached.forEach(function (id) { set[id] = true; });
    return set;
  }

  function drawMap() {
    var c = $('worldCanvas');
    if (!c || !W.world || W.prefs.view !== 'map') return;
    mapTransform(c);
    var g = c.getContext('2d');
    var w = W.world;
    var d = M.dpr;
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = '#2b2320';
    g.fillRect(0, 0, c.width, c.height);
    // rock grain
    g.fillStyle = 'rgba(255,255,255,0.025)';
    for (var i = 0; i < 220; i++) g.fillRect((i * 97) % c.width, (i * 61) % c.height, 2 * d, 2 * d);
    M.boxes = [];
    var reached = reachedUpTo();
    var selRefs = selectionRefs();
    var fs = Math.max(9, Math.round(10 * d));
    // ▶ What can I do now: everything desaturated and quiet; only what you can do glows (play.js draws the markers)
    var focus = playOn();
    var reach = focus ? window.WGPlay.reach() : null;
    // row bands
    if (W.prefs.layers.grid && !focus) {
      w.rows.forEach(function (r) {
        g.fillStyle = 'rgba(0,0,0,0.18)';
        g.fillRect(0, my(r.z1) - 2 * d, c.width, (r.z1 - r.z0) * M.scale + 4 * d);
        g.fillStyle = 'rgba(226,232,240,0.45)';
        g.font = 'bold ' + fs + 'px ui-sans-serif, system-ui, sans-serif';
        g.fillText('Row ' + r.index + ' · ' + r.kind + ' · ' + (r.dir === 'east' ? '→' : '←'), 6 * d, my(r.z1) + fs);
      });
    }
    // clusters (authored stages, safe havens)
    if (W.prefs.layers.clusters && !focus) {
      w.clusters.forEach(function (cl) {
        if (!cl.authored && !cl.start && !cl.boss) return;
        var b = cl.bounds;
        var x0 = mx(b.x0) - 4 * d, x1 = mx(b.x1) + 4 * d, y0 = my(b.z1) - 4 * d, y1 = my(b.z0) + 4 * d;
        g.save();
        g.strokeStyle = cl.authored ? (cl.authored.isMonument ? '#c084fc' : '#60a5fa') : cl.start ? ROLE_COLORS.start : ROLE_COLORS.boss;
        g.lineWidth = 2 * d;
        g.setLineDash(cl.authored ? [] : [5 * d, 4 * d]);
        roundRect(g, x0, y0, x1 - x0, y1 - y0, 6 * d);
        g.stroke();
        g.restore();
      });
    }
    // zones
    w.zones.forEach(function (z) {
      var x0 = mx(z.x0), x1 = mx(z.x1), y0 = my(z.z1), y1 = my(z.z0);
      var dim = focus ? false : reached && !reached[z.id];
      var base = biomeColor(z.biomeId);
      g.save();
      g.globalAlpha = dim ? 0.22 : 1;
      if (focus) g.fillStyle = reach[z.id] ? E.mixColor('#8a8580', base, 0.07) : '#3b3634';
      else g.fillStyle = E.mixColor(base, '#f5efe0', z.role === 'pocket' || z.role === 'dead_end' ? 0.5 : 0.35);
      roundRect(g, x0, y0, x1 - x0, y1 - y0, 3 * d);
      g.fill();
      if (z.role === 'dead_end' || z.role === 'pocket') {
        g.save();
        roundRect(g, x0, y0, x1 - x0, y1 - y0, 3 * d);
        g.clip();
        g.strokeStyle = 'rgba(60,40,20,0.18)';
        g.lineWidth = 1 * d;
        for (var hx = x0 - (y1 - y0); hx < x1; hx += 7 * d) { g.beginPath(); g.moveTo(hx, y1); g.lineTo(hx + (y1 - y0), y0); g.stroke(); }
        g.restore();
      }
      var selected = W.sel && W.sel.kind === 'zone' && W.sel.id === z.id;
      var related = selRefs.indexOf(z.id) >= 0 || selRefs.indexOf(z.clusterId) >= 0;
      g.strokeStyle = selected ? '#ffffff' : related ? '#bfdbfe' : focus ? 'rgba(20,16,14,0.9)' : 'rgba(40,25,10,0.75)';
      g.lineWidth = (selected ? 3 : related ? 2 : 1.2) * d;
      g.setLineDash(z.role === 'pocket' ? [4 * d, 3 * d] : []);
      roundRect(g, x0, y0, x1 - x0, y1 - y0, 3 * d);
      g.stroke();
      g.setLineDash([]);
      // back wall strip (town gates sit on it)
      g.fillStyle = 'rgba(60,40,20,0.22)';
      g.fillRect(x0 + 1, y0 + 1, x1 - x0 - 2, Math.max(2, 3 * d));
      if (W.prefs.layers.labels && x1 - x0 > 26 * d && !focus) {
        g.fillStyle = 'rgba(30,20,10,0.75)';
        g.font = Math.round(9 * d) + 'px ui-monospace, monospace';
        g.fillText(z.id, x0 + 3 * d, y1 - 3 * d);
      }
      g.restore();
      M.boxes.push({ kind: 'zone', id: z.id, x0: x0, y0: y0, x1: x1, y1: y1 });
    });
    // authored badges
    if (W.prefs.layers.clusters && !focus) {
      w.clusters.forEach(function (cl) {
        if (!cl.authored) return;
        var b = cl.bounds;
        var label = (cl.authored.isMonument ? '★ ' : '▣ ') + cl.authored.name + (cl.authored.mirror ? ' ⇋' : '') + (cl.safe ? ' · safe' : '');
        badge(g, mx((b.x0 + b.x1) / 2), my(b.z1) + fs + 5 * d, label, cl.authored.isMonument ? '#7e22ce' : '#1d4ed8', '#f5f3ff', fs);
      });
    }
    // spine
    if (W.prefs.layers.spine && !focus) {
      g.save();
      g.strokeStyle = 'rgba(255,255,255,0.55)';
      g.lineWidth = 1.6 * d;
      g.setLineDash([2 * d, 4 * d]);
      g.beginPath();
      var prev = null;
      w.spine.forEach(function (id, k) {
        var z = zoneById(id);
        var edge = prev ? w.edges.find(function (e) { return e.from === prev.id && e.to === id && e.type === 'passage'; }) : null;
        var cy = my((z.z0 + z.z1) / 2);
        if (!prev) g.moveTo(mx((z.x0 + z.x1) / 2), cy);
        else if (edge) { g.lineTo(mx(edge.x), my((prev.z0 + prev.z1) / 2)); g.lineTo(mx(edge.x), cy); g.lineTo(mx((z.x0 + z.x1) / 2), cy); }
        else g.lineTo(mx((z.x0 + z.x1) / 2), cy);
        prev = z;
        void k;
      });
      g.stroke();
      g.restore();
    }
    // passages, portals, obstacles
    w.edges.forEach(function (e) {
      var a = zoneById(e.from), b = zoneById(e.to);
      if (!a || !b) return;
      var sel = W.sel && W.sel.kind === 'edge' && W.sel.id === e.id;
      if (e.type === 'passage') {
        var x = mx(e.x);
        var ya = e.direction === 'south' ? my(a.z0) : my(a.z1);
        var yb = e.direction === 'south' ? my(b.z1) : my(b.z0);
        var open = focus && e.obstacle && window.WGPlay.state.flags['world:cleared:' + e.id];
        g.save();
        g.strokeStyle = focus ? (e.obstacle && !open ? '#a8a29e' : 'rgba(214,211,209,0.45)') : e.obstacle ? keyColor(e.obstacle.keyTag) : e.portal ? '#e2e8f0' : '#94a3b8';
        g.lineWidth = (sel ? 4 : focus ? 1.8 : 2.4) * d;
        g.beginPath(); g.moveTo(x, ya); g.lineTo(x, yb); g.stroke();
        var dir = yb < ya ? -1 : 1;
        g.fillStyle = g.strokeStyle;
        g.beginPath(); g.moveTo(x, yb); g.lineTo(x - 4 * d, yb - dir * 7 * d); g.lineTo(x + 4 * d, yb - dir * 7 * d); g.closePath(); g.fill();
        if (e.portal && !focus) { g.fillStyle = '#0f172a'; g.beginPath(); g.arc(x, (ya + yb) / 2, 3 * d, 0, Math.PI * 2); g.fill(); g.strokeStyle = '#e2e8f0'; g.lineWidth = 1.2 * d; g.stroke(); }
        g.restore();
        M.boxes.push({ kind: 'edge', id: e.id, x0: x - 6 * d, x1: x + 6 * d, y0: Math.min(ya, yb), y1: Math.max(ya, yb) });
        if (e.obstacle && !open) lockIcon(g, x + 7 * d, (ya + yb) / 2, e.obstacle.keyTag, fs, d, focus);
      } else if (e.obstacle) {
        // a lock on the walk boundary between a row zone and its dead end
        var bx = mx(Math.abs(a.x1 - b.x0) < 0.01 ? a.x1 : a.x0);
        var by = my((a.z0 + a.z1) / 2);
        if (focus && window.WGPlay.state.flags['world:cleared:' + e.id]) return;
        g.save();
        g.strokeStyle = focus ? '#a8a29e' : keyColor(e.obstacle.keyTag);
        g.lineWidth = 4 * d;
        g.beginPath(); g.moveTo(bx, my(a.z1) + 2 * d); g.lineTo(bx, my(a.z0) - 2 * d); g.stroke();
        g.restore();
        lockIcon(g, bx, by - 10 * d, e.obstacle.keyTag, fs, d, focus);
        M.boxes.push({ kind: 'edge', id: e.id, x0: bx - 6 * d, x1: bx + 6 * d, y0: my(a.z1), y1: my(a.z0) });
      }
    });
    // content icons
    w.zones.forEach(function (z) {
      var icons = focus ? [] : z.content.filter(function (c) { return c.kind !== 'town'; });
      var cx = mx((z.x0 + z.x1) / 2);
      var cy = my((z.z0 + z.z1) / 2);
      var sz = Math.max(7 * d, Math.min(11 * d, (z.z1 - z.z0) * M.scale * 0.22));
      icons.forEach(function (c, k) {
        var x = cx + (k - (icons.length - 1) / 2) * sz * 2.3;
        contentIcon(g, c, x, cy, sz, d);
      });
      z.content.filter(function (c) { return c.kind === 'town'; }).forEach(function (c) {
        var tx = mx(c.x), ty = my(z.z1) + 1 * d;
        var town = w.towns.find(function (t) { return t.id === c.townGateId; });
        var sel = W.sel && W.sel.kind === 'town' && W.sel.id === c.townGateId;
        houseIcon(g, tx, ty + sz * 1.6, sz * 1.35, c.state === 'ruined' || focus, sel, d);
        if (W.prefs.layers.labels && !focus) badge(g, tx, ty - 3 * d, (town && town.townName ? town.townName : 'Town') + (c.state === 'ruined' ? ' (ruined)' : ''), c.state === 'ruined' ? '#57534e' : '#92400e', '#fef3c7', fs);
        M.boxes.push({ kind: 'town', id: c.townGateId, x0: tx - sz * 1.6, x1: tx + sz * 1.6, y0: ty - fs - 8 * d, y1: ty + sz * 3 });
      });
    });
    // NPCs scattered by the town / stage / scenario rules
    if (W.prefs.layers.npcs && w.npcs && !playOn()) {
      var perZone = {};
      w.npcs.forEach(function (n) { var k = n.place && n.place.zoneId; if (k) (perZone[k] = perZone[k] || []).push(n); });
      Object.keys(perZone).forEach(function (zid) {
        var z = zoneById(zid);
        if (!z) return;
        var list = perZone[zid];
        g.save();
        g.font = 'bold ' + Math.round(9.5 * d) + 'px ui-sans-serif, system-ui, sans-serif';
        var txt = '👤 ' + list.length;
        var tw = g.measureText(txt).width + 8 * d;
        var x = mx(z.x1) - tw - 4 * d, y = my(z.z0) - 17 * d;
        g.fillStyle = 'rgba(12,74,110,0.88)';
        roundRect(g, x, y, tw, 13 * d, 6 * d);
        g.fill();
        g.fillStyle = '#e0f2fe';
        g.textBaseline = 'middle';
        g.fillText(txt, x + 4 * d, y + 7 * d);
        g.restore();
      });
    }
    if (focus) {
      window.WGPlay.drawMapOverlay(g, { mx: mx, my: my, d: d, fs: fs, badge: badge, roundRect: roundRect, addBox: function (b) { M.boxes.push(b); } });
      g.font = Math.round(10.5 * d) + 'px ui-sans-serif, system-ui, sans-serif';
      g.fillStyle = 'rgba(226,232,240,0.8)';
      g.fillText('Glowing = you can do it now · amber = one step away · grey rooms are out of reach · click a marker to see what it leads to', 8 * d, c.height - 9 * d);
      return;
    }
    // legend
    var lx = 8 * d, ly = c.height - 9 * d;
    g.font = Math.round(10 * d) + 'px ui-sans-serif, system-ui, sans-serif';
    w.biomes.forEach(function (b) {
      g.fillStyle = E.mixColor(b.color || '#64748b', '#f5efe0', 0.35);
      g.fillRect(lx, ly - 9 * d, 10 * d, 10 * d);
      g.fillStyle = '#e2e8f0';
      g.fillText(b.name, lx + 14 * d, ly);
      lx += g.measureText(b.name).width + 28 * d;
    });
    g.fillStyle = 'rgba(226,232,240,0.7)';
    g.fillText('S start · B boss · ⚔ combat · K key · $ treasure · F field · 🔒 obstacle · ★ monument · ▣ area stage · ◆ portal · N ↑', lx + 10 * d, ly);
  }

  function roundRect(g, x, y, w, h, r) {
    var rr = Math.max(0, Math.min(r, w / 2, h / 2));
    g.beginPath();
    g.moveTo(x + rr, y);
    g.arcTo(x + w, y, x + w, y + h, rr);
    g.arcTo(x + w, y + h, x, y + h, rr);
    g.arcTo(x, y + h, x, y, rr);
    g.arcTo(x, y, x + w, y, rr);
    g.closePath();
  }

  function badge(g, x, y, text, bg, fg, fs) {
    g.save();
    g.font = 'bold ' + fs + 'px ui-sans-serif, system-ui, sans-serif';
    var w = g.measureText(text).width + fs;
    g.fillStyle = bg;
    roundRect(g, x - w / 2, y - fs - 2, w, fs + 6, 4);
    g.fill();
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.fillText(text, x, y);
    g.restore();
  }

  function contentIcon(g, c, x, y, r, d) {
    var map = { start: ['S', ROLE_COLORS.start], boss: ['B', ROLE_COLORS.boss], combat: ['⚔', ROLE_COLORS.combat], key: ['K', c.keyTag ? keyColor(c.keyTag) : ROLE_COLORS.key], treasure: ['$', ROLE_COLORS.treasure], field: ['F', ROLE_COLORS.field] };
    var m = map[c.kind];
    if (!m) return;
    g.save();
    g.fillStyle = m[1];
    g.strokeStyle = 'rgba(20,12,4,0.8)';
    g.lineWidth = 1.2 * d;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = '#1c1209';
    g.font = 'bold ' + Math.round(r * 1.15) + 'px ui-sans-serif, system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(m[0], x, y + 0.5 * d);
    g.restore();
  }

  function houseIcon(g, x, y, s, ruined, selected, d) {
    g.save();
    g.fillStyle = ruined ? '#a8a29e' : ROLE_COLORS.town;
    g.strokeStyle = selected ? '#ffffff' : 'rgba(20,12,4,0.85)';
    g.lineWidth = (selected ? 2.5 : 1.2) * d;
    g.beginPath();
    g.moveTo(x - s, y); g.lineTo(x - s, y - s * 0.9); g.lineTo(x, y - s * 1.7); g.lineTo(x + s, y - s * 0.9); g.lineTo(x + s, y);
    g.closePath(); g.fill(); g.stroke();
    g.fillStyle = 'rgba(20,12,4,0.8)';
    g.fillRect(x - s * 0.25, y - s * 0.6, s * 0.5, s * 0.6);
    if (ruined) { g.strokeStyle = '#44403c'; g.beginPath(); g.moveTo(x - s * 0.8, y - s * 1.2); g.lineTo(x + s * 0.5, y - s * 0.2); g.stroke(); }
    g.restore();
  }

  function lockIcon(g, x, y, tag, fs, d, grey) {
    g.save();
    var col = grey ? '#a8a29e' : keyColor(tag);
    g.fillStyle = col;
    g.strokeStyle = 'rgba(20,12,4,0.9)';
    g.lineWidth = 1.2 * d;
    g.fillRect(x - 5 * d, y - 3 * d, 10 * d, 8 * d);
    g.strokeRect(x - 5 * d, y - 3 * d, 10 * d, 8 * d);
    g.beginPath(); g.arc(x, y - 3 * d, 3.5 * d, Math.PI, 0); g.stroke();
    g.font = Math.round(fs * 0.9) + 'px ui-monospace, monospace';
    g.fillStyle = col;
    g.fillText(tag, x + 8 * d, y + 4 * d);
    g.restore();
  }

  function hitMap(ev) {
    var c = $('worldCanvas');
    var r = c.getBoundingClientRect();
    var x = (ev.clientX - r.left) * M.dpr, y = (ev.clientY - r.top) * M.dpr;
    var order = ['marker', 'town', 'edge', 'zone'];
    for (var k = 0; k < order.length; k++) {
      for (var i = M.boxes.length - 1; i >= 0; i--) {
        var b = M.boxes[i];
        if (b.kind === order[k] && x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) return { box: b, x: ev.clientX - r.left, y: ev.clientY - r.top };
      }
    }
    return null;
  }

  function bindMap(c) {
    c.addEventListener('mousemove', function (ev) {
      var h = hitMap(ev);
      var tip = $('worldTip');
      c.style.cursor = h ? 'pointer' : 'default';
      if (!h) { tip.hidden = true; return; }
      tip.hidden = false;
      tip.textContent = describe(h.box);
      tip.style.left = Math.min(h.x + 14, c.clientWidth - 240) + 'px';
      tip.style.top = (h.y + 14) + 'px';
    });
    c.addEventListener('mouseleave', function () { $('worldTip').hidden = true; });
    c.addEventListener('click', function (ev) {
      var h = hitMap(ev);
      if (playOn()) { if (h) window.WGPlay.mapClick(h.box); return; }
      if (!h) { select(null); return; }
      select({ kind: h.box.kind, id: h.box.id });
    });
  }

  function describe(b) {
    var w = W.world;
    if (b.kind === 'marker') return b.label;
    if (playOn() && window.WGPlay.mapTip(b)) return window.WGPlay.mapTip(b);
    if (b.kind === 'zone') {
      var z = zoneById(b.id);
      var cl = clusterById(z.clusterId);
      var people = (w.npcs || []).filter(function (n) { return n.place.zoneId === z.id; }).map(function (n) { return n.name; });
      return z.id + ' · ' + z.role.replace('_', ' ') + ' · ' + z.width.toFixed(1) + ' u · ' + z.biomeId + (cl && cl.authored ? ' · ' + cl.authored.name : '') + (z.content.length ? ' · ' + z.content.map(function (c) { return c.label; }).join(', ') : '') + (people.length ? ' · 👤 ' + people.join(', ') : '');
    }
    if (b.kind === 'town') {
      var t = w.towns.find(function (x) { return x.id === b.id; });
      return (t.townName || 'Town') + ' — ' + t.role + ' town (' + t.state + '), layout ' + t.layoutId + (t.mirrored ? ', mirrored' : '');
    }
    var e = w.edges.find(function (x) { return x.id === b.id; });
    return e.id + ' · ' + e.type + (e.direction ? ' ' + e.direction : '') + (e.portal ? ' · portal' : '') + (e.obstacle ? ' · locked: ' + e.obstacle.keyTag : '');
  }

  window.addEventListener('resize', function () { if (W.loaded) redraw(); });

  // ------------------------------------------------------------------ right panel

  function renderPanel() {
    var root = $('worldPanel');
    if (!root || !W.loaded) return;
    var scroll = root.scrollTop;
    root.innerHTML = '';
    if (!W.world) { root.appendChild(el('div', 'muted', W.busy ? 'Generating…' : 'Generate a world.')); return; }
    var s = W.sel;
    if (playOn() && window.WGPlay.renderPanel(root)) { root.scrollTop = scroll; return; }
    if (s && s.kind === 'town') renderTownPanel(root, W.world.towns.find(function (t) { return t.id === s.id; }));
    else if (s && s.townGate) renderThingPanel(root, s);
    else if (s && s.kind === 'zone') renderZonePanel(root, zoneById(s.id));
    else if (s && s.kind === 'edge') renderEdgePanel(root, W.world.edges.find(function (e) { return e.id === s.id; }));
    else renderSummary(root);
  }

  function section(root, title, nodes) {
    var d = el('div', 'wp-section');
    d.appendChild(el('div', 'group-title', title));
    nodes.forEach(function (n) { if (n) d.appendChild(typeof n === 'string' ? el('div', null, n) : n); });
    root.appendChild(d);
    return d;
  }
  function kv(rows) {
    var t = el('div', 'kv');
    rows.forEach(function (r) {
      if (r[1] === undefined || r[1] === null || r[1] === '') return;
      t.appendChild(el('span', 'k', r[0]));
      var v = el('span', 'v');
      if (r[1] instanceof Node) v.appendChild(r[1]); else v.textContent = String(r[1]);
      t.appendChild(v);
    });
    return t;
  }
  function link(text, fn) { var a = btn(text, 'linkish', fn); return a; }

  function renderSummary(root) {
    var w = W.world;
    var head = el('div', 'wp-head');
    head.appendChild(el('h2', null, 'World "' + w.seed + '"'));
    head.appendChild(el('div', 'muted', w.options && w.options.rulesSource === 'editor (unsaved)' ? 'Generated with unsaved rule edits' : 'Generated from world-rules.json · rules #' + w.rulesHash));
    root.appendChild(head);
    var fails = w.checks.filter(function (c) { return !c.ok; });
    section(root, 'At a glance', [kv([
      ['Rooms', w.zones.length + ' (' + w.spine.length + ' on the spine, ' + w.stats.deadEnds + ' dead ends, ' + w.stats.pockets + ' pockets)'],
      ['Clusters', w.clusters.length + ' · ' + w.portals.length + ' portals'],
      ['Walkable area', Math.round(w.stats.walkableArea) + ' u² (layout attempt ' + w.stats.layoutAttempt + ')'],
      ['Biomes', w.biomes.map(function (b) { return b.name; }).join(' → ')],
      ['Spec checks', fails.length ? fails.length + ' failed: ' + fails.map(function (c) { return c.label; }).join('; ') : 'all ' + w.checks.length + ' pass'],
      ['Progression', w.progression.ok ? 'no soft-locks (' + w.progression.iterations.length + ' passes)' : 'SOFT-LOCK: ' + w.progression.unreachable.join(', ')],
      ['Identity', 'seed “' + w.seed + '” · rules #' + w.rulesHash + ' · content #' + (w.contentHash || '—') + ' · generator v' + (w.generatorVersion || '?')],
    ])]);
    var walk = el('div', 'walkthrough');
    walk.id = 'worldWalkthrough';
    [['Critical path (Start → Boss)', E.worldCriticalPath(w)], ['Completion path (every key and branch room)', E.worldCriticalPath(w, { all: true })]].forEach(function (p) {
      walk.appendChild(el('div', 'group-title', p[0]));
      var ol = el('ol', 'path-list');
      (p[1] || []).forEach(function (st) {
        var li = el('li', 'path-' + st.kind, st.label);
        li.addEventListener('click', function () { select({ kind: 'zone', id: st.zoneId }); });
        ol.appendChild(li);
      });
      if (!p[1]) ol.appendChild(el('li', 'bad', 'Unreachable — a soft-lock'));
      walk.appendChild(ol);
    });
    section(root, 'Walkthrough (what the game must allow)', [walk]);
    var towns = el('div', 'wp-list');
    w.towns.forEach(function (t) {
      var row = btn('', 'wp-row', function () { select({ kind: 'town', id: t.id }); });
      row.appendChild(el('b', null, (t.townName || '—') + (t.state === 'ruined' ? ' (ruined)' : '')));
      row.appendChild(el('span', 'muted', t.role + ' · gate in ' + t.zoneId + ' · layout ' + (t.layoutId || 'none') + (t.mirrored ? ' · mirrored' : '')));
      towns.appendChild(row);
    });
    section(root, 'Towns — click one to see how it was put together', [towns]);
    var stages = el('div', 'wp-list');
    w.clusters.filter(function (c) { return c.authored; }).forEach(function (c) {
      var row = btn('', 'wp-row', function () { select({ kind: 'zone', id: c.zones[0] }); });
      row.appendChild(el('b', null, (c.authored.isMonument ? '★ ' : '▣ ') + c.authored.name));
      row.appendChild(el('span', 'muted', c.id + ' · ' + c.authored.why + (c.authored.scenario ? ' · scenario “' + c.authored.scenario.title + '”' : '')));
      stages.appendChild(row);
    });
    if (!stages.children.length) stages.appendChild(el('div', 'muted', 'No authored stage placed.'));
    section(root, 'Monuments & area stages', [stages]);
    var keys = el('div', 'wp-list');
    w.items.forEach(function (it) {
      var locks = w.obstacles.filter(function (o) { return o.keyTag === it.keyTag; });
      var row = btn('', 'wp-row', function () { select({ kind: 'zone', id: it.zoneId }); });
      var dot = el('span', 'keydot'); dot.style.background = keyColor(it.keyTag);
      row.appendChild(dot);
      row.appendChild(el('b', null, it.name));
      row.appendChild(el('span', 'muted', it.keyTag + ' · in ' + it.zoneId + (locks.length ? ' · opens ' + locks.map(function (o) { return o.zoneId; }).join(', ') : ' · opens nothing in this world')));
      keys.appendChild(row);
    });
    section(root, 'Key items & obstacles', [keys]);
    var npcs = el('div', 'wp-list');
    npcs.id = 'worldNpcs';
    (w.npcs || []).forEach(function (n) {
      var row = btn('', 'wp-row', function () {
        if (n.place.townGateId) { W.prefs.townGate = n.place.townGateId; select({ kind: 'npc', id: n.id, townGate: n.place.townGateId }); if (W.prefs.view !== 'town') setView('town'); }
        else select({ kind: 'zone', id: n.place.zoneId });
      });
      row.appendChild(el('b', null, '👤 ' + n.name + (n.wanderer ? ' ✦ wanderer' : '')));
      row.appendChild(el('span', 'muted', n.place.kind + ' · ' + n.place.label + ' · ' + n.place.zoneId + ' · ' + n.rule + (n.when ? ' · while ' + JSON.stringify(n.when) : '')));
      npcs.appendChild(row);
    });
    if (!(w.npcs || []).length) npcs.appendChild(el('div', 'muted', 'No NPC places in this world.'));
    section(root, 'NPCs (' + (w.npcs || []).length + ', ' + (w.stats.namedNpcs || 0) + ' named) — scattered by the town, stage and scenario rules', [npcs]);
  }

  function contentList(z) {
    var box = el('div', 'wp-list');
    z.content.forEach(function (c) {
      var row = el('div', 'wp-item');
      row.textContent = c.label + (c.kind === 'key' ? '' : '');
      if (c.kind === 'town') { row.classList.add('clickable'); row.addEventListener('click', function () { select({ kind: 'town', id: c.townGateId }); }); }
      box.appendChild(row);
    });
    if (!z.content.length) box.appendChild(el('div', 'muted', 'Nothing placed here.'));
    return box;
  }

  function renderZonePanel(root, z) {
    if (!z) { renderSummary(root); return; }
    var w = W.world;
    var cl = clusterById(z.clusterId);
    var head = el('div', 'wp-head');
    head.appendChild(el('h2', null, z.id + ' · ' + z.role.replace('_', ' ')));
    head.appendChild(link('← world summary', function () { select(null); }));
    root.appendChild(head);
    if (playOn()) window.WGPlay.placeActions(root, { zoneId: z.id });
    section(root, 'Zone', [kv([
      ['Row / band', z.role === 'pocket' ? 'band ' + z.band + ' (pocket off row ' + z.row + ')' : 'row ' + z.row],
      ['Spine', z.onSpine ? (z.spineIndex + 1) + ' of ' + w.spine.length : 'branch off ' + z.attachedTo],
      ['Width', z.width.toFixed(1) + ' u  (x ' + z.x0.toFixed(1) + ' … ' + z.x1.toFixed(1) + ')'],
      ['Biome', z.biomeId],
      ['Cluster', z.clusterId],
      ['Reached in pass', (function () { var it = w.progression.iterations; for (var i = 0; i < it.length; i++) if (it[i].reached.indexOf(z.id) >= 0) return String(i + 1); return 'never'; })()],
    ]), contentList(z)]);
    if (cl && cl.authored) renderAuthored(root, cl);
    else if (cl) section(root, 'Cluster ' + cl.id, [kv([['Kind', cl.kind + (cl.start ? ' · Start cluster' : '') + (cl.boss ? ' · Boss cluster' : '') + (cl.town ? ' · holds a town gate' : '')], ['Biome', cl.biomeId], ['Stage', 'procedural terrace strip (12 u deep)']])]);
    var edges = w.edges.filter(function (e) { return e.from === z.id || e.to === z.id; });
    var list = el('div', 'wp-list');
    edges.forEach(function (e) {
      var other = e.from === z.id ? e.to : e.from;
      var row = btn('', 'wp-row', function () { select({ kind: 'edge', id: e.id }); });
      row.appendChild(el('b', null, (e.type === 'passage' ? (e.direction === 'south' ? '↓ ' : '↑ ') : '↔ ') + other));
      row.appendChild(el('span', 'muted', e.type + (e.portal ? ' · portal' : '') + (e.obstacle ? ' · locked: ' + e.obstacle.keyTag : '')));
      list.appendChild(row);
    });
    section(root, 'Connections', [list]);
  }

  function renderAuthored(root, cl) {
    var a = cl.authored;
    var box = section(root, (a.isMonument ? '★ Monument' : '▣ Area stage') + ' on ' + cl.id, [kv([
      ['Stage', a.name + ' (' + a.stageId + ')'],
      ['Why here', a.why],
      ['Seed', a.seed],
      ['Mirror', a.mirror ? 'E ↔ W (roll ' + a.mirrorRoll + ')' : a.canMirror ? 'no (roll ' + a.mirrorRoll + ')' : 'cannot be mirrored'],
      ['Island', a.bounds.width + ' × ' + a.bounds.depth + ' u (' + a.size.width + ' × ' + a.size.depth + ' bricks)'],
      ['Entry', a.entry ? a.entry.id + ' (' + a.entry.side + ') — ' + a.entry.why : 'none'],
      ['Safety', a.safe ? a.safeWhy : 'enemies allowed'],
      ['Variation', a.resolution ? a.resolution.variation.changes + ' change(s)' + (a.resolution.variation.kinds.length ? ' (' + a.resolution.variation.kinds.join(', ') + ')' : '') : ''],
      ['NPCs', a.resolution ? (a.resolution.npcs.length ? a.resolution.npcs.map(function (n) { return (n.npcId || 'any NPC') + ' @ ' + n.placeId; }).join(', ') : 'none') : ''],
      ['Foliage', a.resolution ? a.resolution.foliage.count + ' random item(s)' : ''],
    ])]);
    if (a.scenario) {
      var sc = el('div', 'scenario');
      sc.appendChild(el('b', null, 'Scenario: ' + a.scenario.title + ' (' + a.scenario.kind + ', ' + a.scenario.share + '% by weight, roll ' + a.scenario.roll + ')'));
      sc.appendChild(el('div', 'muted', a.scenario.description));
      if (a.scenario.setsFlags.length) sc.appendChild(el('div', 'muted', 'Sets flags: ' + a.scenario.setsFlags.join(', ')));
      if (a.scenario.requiredKeyTag) sc.appendChild(el('div', 'muted', 'Needs key tag: ' + a.scenario.requiredKeyTag));
      box.appendChild(sc);
    }
    var cv = el('canvas', 'stage-thumb');
    cv.width = 440; cv.height = 280;
    box.appendChild(cv);
    var open = el('a', 'linkish', 'Open in the Stage Creator ↗');
    open.href = 'http://127.0.0.1:4105/#' + encodeURIComponent(a.stageId);
    open.target = '_blank';
    box.appendChild(open);
    drawStageThumb(cv, a);
  }

  async function drawStageThumb(cv, a) {
    var key = a.stageId + '|' + a.seed + '|' + a.mirror;
    var data = W.stageThumbs[key];
    if (!data) {
      try { data = W.stageThumbs[key] = await api('GET', '/api/world/stage/' + encodeURIComponent(a.stageId) + '?seed=' + encodeURIComponent(a.seed) + (a.mirror ? '&mirror=1' : '')); } catch (err) { return; }
    }
    var st = data.stage;
    var g = cv.getContext('2d');
    var cw = cv.width, ch = cv.height;
    var cell = Math.min(cw / st.size.width, ch / st.size.depth);
    var ox = (cw - cell * st.size.width) / 2, oy = (ch - cell * st.size.depth) / 2;
    var terr = {};
    (data.terrain || []).forEach(function (t) { terr[t.id] = t; });
    var ov = {};
    (data.overlay || []).forEach(function (t) { ov[t.id] = t; });
    g.fillStyle = '#0c1017'; g.fillRect(0, 0, cw, ch);
    for (var y = 0; y < st.size.depth; y++) {
      for (var x = 0; x < st.size.width; x++) {
        var id = st.legend.base[st.layers.base[y][x]];
        if (!id) continue;
        var h = st.layers.height[y][x] || 0;
        var col = terr[id] ? terr[id].color : '#888888';
        g.fillStyle = E.mixColor(col, h > 0 ? '#ffffff' : '#000000', Math.min(0.5, h * 0.04 + (h > 0 ? 0 : 0.05)));
        g.fillRect(ox + x * cell, oy + y * cell, Math.ceil(cell), Math.ceil(cell));
        var o = st.legend.overlay[st.layers.overlay[y][x]];
        if (o && ov[o]) { g.fillStyle = ov[o].color; g.beginPath(); g.arc(ox + (x + 0.5) * cell, oy + (y + 0.5) * cell, cell * 0.3, 0, Math.PI * 2); g.fill(); }
      }
    }
    (st.objects || []).forEach(function (o) {
      g.strokeStyle = o.type === 'special' ? '#c084fc' : 'rgba(255,255,255,0.7)';
      g.lineWidth = 1.5;
      g.strokeRect(ox + o.x * cell, oy + o.y * cell, o.w * cell, o.d * cell);
    });
    g.fillStyle = '#fbbf24';
    g.font = 'bold 11px ui-sans-serif, system-ui, sans-serif';
    (st.entrances || []).forEach(function (e) {
      var px, py;
      if (e.side === 'north') { px = e.start + e.width / 2; py = 0; }
      else if (e.side === 'south') { px = e.start + e.width / 2; py = st.size.depth; }
      else if (e.side === 'west') { px = 0; py = e.start + e.width / 2; }
      else if (e.side === 'east') { px = st.size.width; py = e.start + e.width / 2; }
      else if (e.at) { px = e.at.x + 0.5; py = e.at.y + 0.5; }
      if (px === undefined) return;
      g.beginPath(); g.arc(ox + px * cell, oy + py * cell, 4, 0, Math.PI * 2); g.fill();
      if (a.entry && a.entry.id === e.id) { g.strokeStyle = '#fbbf24'; g.lineWidth = 2; g.beginPath(); g.arc(ox + px * cell, oy + py * cell, 8, 0, Math.PI * 2); g.stroke(); }
    });
    g.fillStyle = 'rgba(226,232,240,0.8)';
    g.fillText('N ↑' + (a.mirror ? ' · mirrored' : ''), 6, 14);
  }

  function renderEdgePanel(root, e) {
    if (!e) { renderSummary(root); return; }
    var w = W.world;
    var head = el('div', 'wp-head');
    head.appendChild(el('h2', null, (e.type === 'passage' ? 'Passage ' : 'Boundary ') + e.id));
    head.appendChild(link('← world summary', function () { select(null); }));
    root.appendChild(head);
    var portal = w.portals.find(function (p) { return p.edgeId === e.id; });
    section(root, 'Connection', [kv([
      ['From', e.from], ['To', e.to],
      ['Type', e.type + (e.direction ? ' (' + e.direction + ')' : '') + (e.branch ? ' · branch entrance' : '')],
      ['x', e.x !== undefined ? e.x.toFixed(1) + ' u' : ''],
      ['Portal', portal ? portal.direction + ' portal ' + portal.fromCluster + ' → ' + portal.toCluster : 'no (same cluster)'],
    ])]);
    if (e.obstacle) {
      var it = w.items.find(function (i) { return i.keyTag === e.obstacle.keyTag; });
      section(root, '🔒 Key-gated obstacle', [kv([
        ['Needs', e.obstacle.keyTag + (it ? ' — ' + it.name : '')],
        ['Key is in', it ? it.zoneId : '?'],
        ['Looks like', e.obstacle.placeableId ? 'placeable ' + e.obstacle.placeableId : 'no obstacle placeable for this key tag yet (Items → New → Obstacle pile)'],
      ])]);
    }
  }

  // ---- town assembly

  var townLayouts = {};
  async function originalLayout(id) {
    if (!townLayouts[id]) townLayouts[id] = api('GET', '/api/town-layouts/' + encodeURIComponent(id)).then(function (d) { return d.town; });
    return townLayouts[id];
  }

  function currentTown() {
    if (!W.world) return null;
    var s = W.sel;
    if (s && s.kind === 'town') return W.world.towns.find(function (t) { return t.id === s.id; }) || null;
    if (s && s.kind === 'zone') return W.world.towns.find(function (t) { return t.zoneId === s.id; }) || null;
    if (s && s.townGate) return W.world.towns.find(function (t) { return t.id === s.townGate; }) || null;
    return null;
  }

  // ---- the 2D town view

  var townOptions = {};
  var townRedrawPending = false;
  function scheduleTownRedraw() {
    if (townRedrawPending) return;
    townRedrawPending = true;
    requestAnimationFrame(function () { townRedrawPending = false; drawTown(); });
  }

  /** The art state of a placed item: its own `state`, else the interaction's initial state. */
  function defaultPropState(p, item) {
    if (p.state) return p.state;
    var inter = item && item.interaction;
    var kind = inter && W.ctx && W.ctx.interactionKinds ? W.ctx.interactionKinds[inter.kind] : null;
    var states = kind && kind.states ? kind.states : [];
    if (inter && inter.initialState && states.indexOf(inter.initialState) >= 0) return inter.initialState;
    return states[0] || '';
  }

  function townTitle(t, epoch) {
    var rec = W.ctx && W.ctx.townRecords ? W.ctx.townRecords[t.townId] : null;
    var v = rec && rec.epochVariants ? rec.epochVariants[epoch] : null;
    var ep = W.ctx ? W.ctx.epochs.find(function (e) { return e.id === epoch; }) : null;
    return (t.townName || t.layoutId) + (v && v.name && v.name !== t.townName ? ' — ' + v.name : '') + ' · ' + (ep ? ep.name : epoch) + (t.state === 'ruined' ? ' · ruined' : '');
  }

  function townNpcs(t) {
    return (W.world.npcs || []).filter(function (n) { return n.place && n.place.townGateId === t.id; }).map(function (n) {
      return { id: n.id, name: n.name, spotId: n.place.spotId, npcId: n.npcId, wanderer: !!n.wanderer };
    });
  }

  function selectedThing() {
    var s = W.sel;
    if (!s) return null;
    if (playOn()) return window.WGPlay.selectedThing();
    if (s.townGate && s.kind !== 'town') return { kind: s.kind, id: s.id };
    return null;
  }

  function drawTown() {
    var c = $('townCanvas');
    if (!c || !W.world || W.prefs.view !== 'town') return;
    var t = viewTown();
    if (!t || !t.resolved) {
      var g0 = c.getContext('2d');
      c.width = 600; c.height = 200;
      g0.fillStyle = '#0f1722'; g0.fillRect(0, 0, 600, 200);
      g0.fillStyle = '#e2e8f0'; g0.font = '14px ui-sans-serif, system-ui, sans-serif';
      g0.fillText(t ? 'No 2D layout matched this town — it cannot be built.' : 'No towns in this world.', 20, 40);
      W.townBoxes = [];
      return;
    }
    var options = !playOn() && W.prefs.townView === 'options';
    var lay = t.resolved;
    if (options) {
      if (townOptions[t.id]) lay = townOptions[t.id];
      else {
        originalLayout(t.layoutId).then(function (l) { townOptions[t.id] = t.mirrored ? E.mirrorTown(l, W.defs) : l; drawTown(); });
      }
    }
    var epoch = playOn() ? window.WGPlay.epoch() : W.prefs.epoch;
    var wrap = $('townWrap');
    var fit = ((wrap ? wrap.clientHeight : 520) - 16 - 40) / (lay.size.height + 1.5);
    var cell = Math.max(8, fit * (Number(W.prefs.townScale) || 100) / 100);
    var res = window.WGTown.draw(c, {
      layout: lay, defs: W.defs, epoch: epoch, cell: cell, labels: W.prefs.townLabels !== false,
      roll: options ? t : null, npcs: townNpcs(t), placeables: W.ctx ? W.ctx.placeables : {}, brickUnits: 1.2,
      statusOf: playOn() ? window.WGPlay.townStatusOf(t) : null, selected: selectedThing() || {},
      propState: function (p, item) { return playOn() ? window.WGPlay.propState(t, p, item, defaultPropState(p, item)) : defaultPropState(p, item); },
      onArt: scheduleTownRedraw, title: townTitle(t, epoch), mirrored: t.mirrored, ruined: t.state === 'ruined', focus: playOn(), oneAway: playOn() && !!window.WGPlay.prefs.oneAway,
      subtitle: options ? 'all options (absent parts dashed)' : t.role + ' town' + (t.mirrored ? ', mirrored' : ''),
    });
    W.townBoxes = res.boxes;
    W.townDpr = res.dpr;
    var tt = $('townTitle');
    if (tt) tt.textContent = townTitle(t, epoch) + ' · ' + lay.size.width + ' × ' + lay.size.height + ' bricks · ' + (options ? 'all options (absent parts dashed)' : t.role + ' town' + (t.mirrored ? ', mirrored' : ''));
  }

  function hitTown(ev) {
    var c = $('townCanvas');
    var r = c.getBoundingClientRect();
    var d = W.townDpr || 1;
    var x = (ev.clientX - r.left) * d, y = (ev.clientY - r.top) * d;
    var order = ['npc', 'perch', 'prop', 'exit', 'landmark', 'spot', 'building'];
    for (var k = 0; k < order.length; k++) {
      for (var i = W.townBoxes.length - 1; i >= 0; i--) {
        var b = W.townBoxes[i];
        if (b.kind === order[k] && x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) return { box: b, x: ev.clientX - r.left, y: ev.clientY - r.top };
      }
    }
    return null;
  }

  function bindTown(c) {
    c.addEventListener('mousemove', function (ev) {
      var h = hitTown(ev);
      var tip = $('townTip');
      c.style.cursor = h ? 'pointer' : 'default';
      if (!h) { tip.hidden = true; return; }
      var t = viewTown();
      tip.hidden = false;
      tip.textContent = h.box.label + (playOn() ? window.WGPlay.thingTip(t, h.box) : '');
      var wrap = $('townWrap');
      tip.style.left = Math.min(h.x + 14 - 0, wrap.scrollLeft + wrap.clientWidth - 260) + 'px';
      tip.style.top = (h.y + 14) + 'px';
    });
    c.addEventListener('mouseleave', function () { $('townTip').hidden = true; });
    c.addEventListener('click', function (ev) {
      var h = hitTown(ev);
      var t = viewTown();
      if (!h) { select({ kind: 'town', id: t.id }); return; }
      if (playOn()) window.WGPlay.selectThing(t, h.box);
      else select({ kind: h.box.kind, id: h.box.id, townGate: t.id });
    });
  }

  function renderTownPanel(root, t) {
    if (!t) { renderSummary(root); return; }
    var w = W.world;
    var rec = null;
    var head = el('div', 'wp-head');
    head.appendChild(el('h2', null, '🏘 ' + (t.townName || 'Town') + (t.state === 'ruined' ? ' (ruined)' : '')));
    head.appendChild(link('← world summary', function () { select(null); }));
    root.appendChild(head);
    void rec;
    var bar = el('div', 'field-row');
    var show = btn('🏘 Show the town (2D)', '', function () { W.prefs.townGate = t.id; setView('town'); }, 'Draw this town flat, as the player sees it');
    show.id = 'townShowBtn';
    bar.appendChild(show);
    var sc = el('a', 'linkish', 'Stage Creator ↗');
    sc.href = 'http://127.0.0.1:4105/towns#' + encodeURIComponent(t.layoutId || '');
    sc.target = '_blank';
    bar.appendChild(sc);
    root.appendChild(bar);
    if (playOn()) window.WGPlay.placeActions(root, { townGateId: t.id });
    // the assembly steps
    var steps = el('ol', 'assembly');
    function step(title, body) {
      var li = el('li');
      li.appendChild(el('b', null, title));
      if (body) li.appendChild(typeof body === 'string' ? el('div', 'muted', body) : body);
      steps.appendChild(li);
    }
    var zone = zoneById(t.zoneId);
    step('Gate on the map', 'The ' + t.role + ' town gate stands on the back wall of ' + t.zoneId + ' (spine ' + (zone.spineIndex + 1) + ' of ' + w.spine.length + ', ' + zone.biomeId + ') at x ' + t.gateX.toFixed(1) + ' u — ' + (t.state === 'ruined' ? 'a late-world ruined / inactive town' : 'an active town') + '.');
    step('Town', (t.townName || '—') + ' (' + (t.townId || 'none') + ') — ' + t.recordWhy + '.');
    step('2D layout', t.layoutId ? t.layoutId + ', matched by ' + t.matchedBy + ' (rules: ' + (W.rules.towns && W.rules.towns.match ? W.rules.towns.match.join(' → ') : 'townId → layoutId → biomeId') + ').' : 'No layout matched — this town cannot be built.');
    if (t.roll) {
      step('Seed', '"' + t.seed + '" — every roll below comes from it (TownRules.RollTown).');
      var bt = el('table', 'roll-table');
      bt.appendChild(row(['Building', 'Rule', 'Roll', 'Result'], true));
      t.roll.buildings.forEach(function (b) { bt.appendChild(row([b.label, b.required ? 'required' : b.chance + '%', b.required ? '—' : String(b.roll), b.present ? '✓ built' : '✗ left out'], false, b.present ? '' : 'out')); });
      step('Optional buildings', bt);
      var nt = el('table', 'roll-table');
      nt.appendChild(row(['NPC slot', 'Rule', 'Roll', 'Where'], true));
      t.roll.npcs.forEach(function (n) {
        var where = !n.present ? '✗ absent' : (n.places.find(function (p) { return p.id === n.spotId; }) || { label: n.spotId }).label + (n.places.length > 1 ? ' (' + n.places.map(function (p) { return p.share + '%'; }).join(' / ') + ', roll ' + n.placeRoll + ')' : '');
        nt.appendChild(row([n.npcId || n.group || n.slot, n.required ? 'required' : n.chance + '%', n.required ? '—' : String(n.presenceRoll), where], false, n.present ? '' : 'out'));
      });
      step('NPC places', t.roll.npcs.length ? nt : 'No NPC places in this layout.');
      if (t.props) {
        var pt = el('table', 'roll-table');
        pt.appendChild(row(['Placed item', 'Rule', 'Result'], true));
        t.props.forEach(function (p) { pt.appendChild(row([p.placeableId, p.required ? 'always' : (p.chance === undefined ? 100 : p.chance) + '%', p.present ? '✓' : '✗'], false, p.present ? '' : 'out')); });
        step('Placed items (props)', pt);
      } else step('Placed items (props)', 'None placed in this layout yet (Items → Town scene → Place).');
      step('Mirror', t.mirrored ? 'Mirrored left ↔ right (roll ' + t.mirrorRoll + ' < ' + (W.rules.towns ? W.rules.towns.mirrorChance : 0.5) + ').' : t.canMirror ? 'Not mirrored (roll ' + t.mirrorRoll + ').' : 'The layout cannot be mirrored.');
      var b = t.resolved.buildings.length, sp = t.resolved.spots.filter(function (x) { return x.kind === 'npc'; }).length;
      step('Result', b + ' building(s), ' + sp + ' NPC place(s), ' + (t.resolved.props ? t.resolved.props.length : 0) + ' placed item(s), ' + t.resolved.exits.length + ' exit(s) — this resolved layout is in the world JSON (towns[].resolved).');
    }
    root.appendChild(steps);
  }

  function row(cells, head, cls) {
    var tr = el('tr', cls || '');
    cells.forEach(function (c) { tr.appendChild(el(head ? 'th' : 'td', null, c)); });
    return tr;
  }

  /** A thing in the 2D town (building, placed item, NPC, perch, landmark, exit) — Generate mode. */
  function renderThingPanel(root, sel) {
    var t = W.world.towns.find(function (x) { return x.id === sel.townGate; });
    if (!t || !t.resolved) { renderSummary(root); return; }
    var lay = t.resolved;
    var head = el('div', 'wp-head');
    var rows = [];
    var title = sel.id;
    if (sel.kind === 'building') {
      var b = (lay.buildings || []).find(function (x) { return x.id === sel.id; }) || (townOptions[t.id] && townOptions[t.id].buildings.find(function (x) { return x.id === sel.id; }));
      if (b) {
        var box = E.buildingBox(W.defs, b);
        var r = t.roll ? t.roll.buildings.find(function (x) { return x.id === b.id; }) : null;
        title = '🏠 ' + (b.label || (box.def && box.def.label) || b.type);
        rows = [['Type', (box.def && box.def.label) || b.type], ['Size', box.w + ' × ' + box.h + ' bricks, door at column ' + box.door], ['Interior', b.interiorStageId || 'none (facade only)'],
          ['Rule', b.required ? 'always built' : (b.chance === undefined ? 100 : b.chance) + '% chance'], ['This world', r ? (r.present ? 'built' + (r.required ? '' : ' (roll ' + r.roll + ')') : 'left out (roll ' + r.roll + ')') : 'built']];
      }
    } else if (sel.kind === 'prop') {
      var p = (lay.props || []).find(function (x) { return x.id === sel.id; }) || (townOptions[t.id] && (townOptions[t.id].props || []).find(function (x) { return x.id === sel.id; }));
      var item = p && W.ctx ? W.ctx.placeables[p.placeableId] : null;
      title = '📦 ' + (item ? item.name : sel.id);
      if (p) rows = [['Placeable', p.placeableId + (item ? ' (' + item.status + ')' : ' — missing')], ['Interaction', item && item.interaction ? item.interaction.kind : 'none (scenery)'],
        ['Where', 'x ' + p.x + ', standing height ' + p.y + (p.lift ? ', lifted ' + p.lift : '') + ' · ' + (p.depth || 'street') + ' lane'],
        ['Shows while', item && item.placement && item.placement.when ? JSON.stringify(item.placement.when) : 'always'], ['Description', item ? item.description : '']];
    } else if (sel.kind === 'npc') {
      var n = (W.world.npcs || []).find(function (x) { return x.id === sel.id; });
      var def = n && n.npcId && W.ctx ? W.ctx.npcs[n.npcId] : null;
      title = '🧍 ' + (n ? n.name : sel.id);
      if (n) rows = [['NPC', n.npcId ? n.npcId + (def ? ' — ' + def.role : '') : 'any NPC the game picks'], ['Place', n.place.label], ['Rule', n.rule + (n.group ? ' · group ' + n.group : '')],
        ['Wanderer', n.wanderer ? 'yes — a resident of a town that is not in this world' : ''], ['Home', def ? def.homeTownId : '']];
    } else if (sel.kind === 'perch' || sel.kind === 'spot') {
      var sp = (lay.spots || []).find(function (x) { return x.id === sel.id; });
      title = (sel.kind === 'perch' ? '👂 ' : '◌ ') + (sp ? sp.label || sp.id : sel.id);
      if (sp) rows = [['Kind', sp.kind === 'perch' ? 'eavesdrop perch' : 'NPC place (empty in this world)'], ['Where', 'column ' + sp.x + ', height ' + sp.y]];
    } else if (sel.kind === 'landmark') {
      var l = (lay.landmarks || []).find(function (x) { return x.id === sel.id; });
      var lb = l ? E.landmarkBox(W.defs, l) : null;
      title = '★ ' + (lb && lb.def ? lb.def.label : sel.id);
      if (l) rows = [['Special object', l.key], ['Size', lb.w + ' × ' + lb.h + ' bricks']];
    } else if (sel.kind === 'exit') {
      var e = (lay.exits || []).find(function (x) { return x.id === sel.id; });
      title = '➜ Exit ' + sel.id;
      if (e) rows = [['Side', e.side], ['Height', e.y], ['Required', e.required ? 'yes' : 'no']];
    }
    head.appendChild(el('h2', null, title));
    head.appendChild(link('← ' + (t.townName || 'town'), function () { select({ kind: 'town', id: t.id }); }));
    root.appendChild(head);
    section(root, 'In ' + (t.townName || t.layoutId), [kv(rows)]);
  }

  var WG = {
    state: W,
    $: $, el: el, btn: btn, api: api, toast: toast, status: status, clone: clone, titleCase: titleCase,
    section: section, kv: kv, link: link,
    generate: generate, select: select, runAudit: runAudit, setMode: setMode, setView: setView, redraw: redraw,
    renderAll: renderAll, renderLeft: renderLeft, renderPanel: renderPanel, renderBottom: renderBottom, renderCenter: renderCenter,
    zoneById: zoneById, clusterById: clusterById, currentTown: currentTown, viewTown: viewTown, drawMap: drawMap, drawTown: drawTown,
    playOn: playOn, savePrefs: savePrefs, keyColor: keyColor,
    mapBoxes: function () { return M.boxes; }, mapDpr: function () { return M.dpr; },
  };
  window.WG = WG;
  boot();
})();
