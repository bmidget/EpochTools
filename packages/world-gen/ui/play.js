/*
 * World Generator — ▶ What can I do now.
 *
 * A play state { epoch, loop, flags, key tags, traits, landmark states } is evaluated against every rule in the
 * generated world (worldPlay.ts, shipped in /ui/engine.js): stage hot spots / objects / entrances (Stage Creator),
 * towns (buildings, perches, placed items), monuments and their scenarios, NPC dialogue (the narrative sim's 3 tiers),
 * landmark transformations, key items and key-gated obstacles. Every action gets a status — can do now · one step
 * away · blocked · done · hidden now — and the map, the 2D town and the list below the view all show it.
 *
 * Do an action (or set a flag / give a key tag / switch epoch by hand) and everything re-evaluates at once; what the
 * change opened up or closed is highlighted. The state is kept per world seed in localStorage (survives hot reload).
 *
 * Focus: the page turns grey and quiet — only the things you can do now glow on the map (and in the 2D town). Click
 * one and the Sequencer opens in a popup over the map (sequencer.js: the Narrative Sim's sequencer on this world's
 * cause → effect graph) — what it leads to, what it needs, ▶ Do it. The play state and the full list are drawers.
 *
 * window.WGPlay — hooks called by world.js (window.WG).
 */
(function () {
  'use strict';
  var E = window.StageEngine;
  var WG = null;
  var W = null;

  var ORDER = ['available', 'one_away', 'blocked', 'done', 'hidden'];
  var LABEL = { available: 'Can do now', one_away: 'One step away', blocked: 'Blocked', done: 'Done', hidden: 'Hidden now' };
  var FILTERS = [['now', 'Now & next'], ['available', 'Can do now'], ['one_away', 'One step away'], ['blocked', 'Blocked'], ['done', 'Done'], ['hidden', 'Hidden now'], ['all', 'All']];
  var PREFS_KEY = 'worldGen.playPrefs';

  var P = {
    state: null, ev: null, byId: {}, things: {}, changes: [], lastLabel: '', undo: [], seed: null,
    prefs: { filter: 'now', search: '', group: true, gainOnly: false, flagSearch: '', flagsOpen: false, historyOpen: true, oneAway: false, stateOpen: false, listOpen: false },
  };
  try { Object.assign(P.prefs, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')); } catch (e) { /* ignore */ }
  function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(P.prefs)); } catch (e) { /* ignore */ } }

  function el() { return WG.el.apply(null, arguments); }
  function btn() { return WG.btn.apply(null, arguments); }
  function stateKey() { return 'worldGen.play.' + (W.world ? W.world.seed : ''); }
  function persist() {
    try { localStorage.setItem(stateKey(), JSON.stringify({ state: P.state, undo: P.undo.slice(-40) })); } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------------ state

  function init(wg) {
    WG = wg;
    W = wg.state;
  }

  /** A (re)generated world: keep the play state of the same seed (rules may have changed), else load / start fresh. */
  function onWorld(world) {
    if (!W.ctx) return;
    if (P.seed !== world.seed || !P.state) {
      P.seed = world.seed;
      P.undo = [];
      P.state = null;
      try {
        var saved = JSON.parse(localStorage.getItem(stateKey()) || 'null');
        if (saved && saved.state && saved.state.flags) { P.state = saved.state; P.undo = saved.undo || []; }
      } catch (e) { /* ignore */ }
      if (!P.state) P.state = E.initialPlayState(world, W.ctx);
      P.changes = [];
      P.lastLabel = '';
    }
    if (window.WGSeq) window.WGSeq.reset();
    evaluate(null);
    applyLayout();
  }

  /** Body classes for the focus layout: the play-state and list drawers are closed unless asked for. */
  function applyLayout() {
    var on = WG && WG.playOn();
    document.body.classList.toggle('play-state-open', !!(on && P.prefs.stateOpen));
    document.body.classList.toggle('play-list-open', !!(on && P.prefs.listOpen));
  }

  function openSequencer(rootKey, dir) { if (window.WGSeq) window.WGSeq.open(rootKey, dir); }

  /** The focus toolbar: drawers, one step away, undo / reset and a one-line summary of the state. */
  function renderToolbar(bar) {
    var ev = P.ev;
    if (!ev) return;
    var st = el('button', 'ghost small' + (P.prefs.stateOpen ? ' on' : ''), '☰ Play state');
    st.type = 'button';
    st.id = 'playStateBtn';
    st.title = 'Epoch, loop, traits, key tags, flags, quests, history';
    st.addEventListener('click', function () { P.prefs.stateOpen = !P.prefs.stateOpen; savePrefs(); applyLayout(); WG.renderCenter(); WG.renderLeft(); });
    bar.appendChild(st);
    var li = el('button', 'ghost small' + (P.prefs.listOpen ? ' on' : ''), '☰ List (' + ev.counts.available + ')');
    li.type = 'button';
    li.id = 'playListBtn';
    li.title = 'Every action, filterable: can do now, one step away, blocked, done, hidden';
    li.addEventListener('click', function () { P.prefs.listOpen = !P.prefs.listOpen; savePrefs(); applyLayout(); WG.renderCenter(); });
    bar.appendChild(li);
    var oa = el('label', 'tb-check');
    var oc = el('input');
    oc.type = 'checkbox';
    oc.checked = !!P.prefs.oneAway;
    oc.id = 'playOneAway';
    oc.addEventListener('change', function () { P.prefs.oneAway = oc.checked; savePrefs(); WG.redraw(); });
    oa.appendChild(oc);
    oa.appendChild(document.createTextNode(' Also one step away'));
    bar.appendChild(oa);
    bar.appendChild(el('span', 'tb-sep'));
    var u = btn('↶ Undo', 'ghost small', undo, 'Undo the last action / change');
    u.id = 'playUndoTop';
    u.disabled = !P.undo.length;
    bar.appendChild(u);
    bar.appendChild(btn('Reset', 'ghost small danger', function () { if (confirm('Reset the play state for this world?')) reset(); }, 'First epoch, loop 1, no flags, no key tags'));
    var hud = el('span', 'play-hud');
    hud.id = 'playHud';
    bar.appendChild(hud);
    hudText(hud);
  }

  function hudText(el0) {
    var h = el0 || document.getElementById('playHud');
    if (!h || !P.ev) return;
    var s = P.state;
    var ep = (W.ctx.epochs.find(function (e) { return e.id === s.epochId; }) || { name: s.epochId }).name;
    var flags = Object.keys(s.flags).filter(function (f) { return s.flags[f]; }).length;
    h.textContent = ep + ' · loop ' + s.loop + ' · 🔑 ' + s.keyTags.length + ' · ⚑ ' + flags + ' · ' + P.ev.counts.available + ' to do now · ' + P.ev.reachedRooms + '/' + P.ev.rooms + ' rooms';
    var u = document.getElementById('playUndoTop');
    if (u) u.disabled = !P.undo.length;
    var li = document.getElementById('playListBtn');
    if (li) li.textContent = '☰ List (' + P.ev.counts.available + ')';
  }

  function evaluate(prev) {
    P.ev = E.evaluatePlay(W.world, W.ctx, P.state);
    P.byId = {};
    P.things = {};
    P.ev.actions.forEach(function (a) {
      P.byId[a.id] = a;
      var k = thingKeyOf(a);
      if (k) (P.things[k] = P.things[k] || []).push(a);
    });
    P.changes = prev ? E.playChanges(prev, P.ev) : [];
  }

  /** "town|kind|id" of the 2D-town thing an action belongs to. */
  function thingKeyOf(a) {
    var p = a.place || {};
    if (!p.townGateId) return null;
    if (a.kind === 'talk') return p.townGateId + '|npc|' + a.id.slice(5);
    if (p.propId) return p.townGateId + '|prop|' + p.propId;
    if (p.buildingId) return p.townGateId + '|building|' + p.buildingId;
    if (p.spotId && a.kind === 'eavesdrop') return p.townGateId + '|perch|' + p.spotId;
    return null;
  }

  function commit(next, label) {
    var prev = P.ev;
    P.undo.push(P.state);
    if (P.undo.length > 60) P.undo.shift();
    P.state = next;
    evaluate(prev);
    P.lastLabel = label;
    persist();
    announce(label);
    refresh();
  }

  function refresh() {
    WG.renderLeft();
    WG.renderBottom();
    WG.renderPanel();
    WG.redraw();
    hudText();
    if (window.WGSeq) window.WGSeq.refresh();
  }

  function announce(label) {
    var opened = P.changes.filter(function (c) { return c.to === 'available'; }).length;
    var closer = P.changes.filter(function (c) { return c.to === 'one_away'; }).length;
    var closed = P.changes.filter(function (c) { return c.from === 'available' && c.to !== 'done'; }).length;
    var parts = [];
    if (opened) parts.push(opened + ' now possible');
    if (closer) parts.push(closer + ' one step away');
    if (closed) parts.push(closed + ' no longer possible');
    WG.toast(label + (parts.length ? ' — ' + parts.join(' · ') : ' — nothing else changed'), 'ok');
  }

  function doAction(id, force) {
    var a = P.byId[id];
    try {
      commit(E.applyPlayAction(W.world, W.ctx, P.state, id, !!force), (force && a && a.status !== 'available' ? 'Forced: ' : '') + (a ? a.label : id));
    } catch (err) {
      WG.toast(err.message, 'error');
    }
  }

  function setFlag(flag, value) { commit(E.setPlayFlag(P.state, flag, value), (value ? 'Set ' : 'Cleared ') + flag); }
  function fix(req) { commit(E.satisfyPlayRequirement(W.world, P.state, req), fixLabel(req)); }

  function fixLabel(req) {
    if (req.kind === 'flag') return 'Set flag ' + req.id + ' true';
    if (req.kind === 'notFlag') return 'Clear flag ' + req.id;
    if (req.kind === 'keyTag') return 'Give key tag ' + req.id;
    if (req.kind === 'epoch') return 'Go to epoch ' + req.id;
    if (req.kind === 'loop') return 'Loop ' + req.min;
    if (req.kind === 'landmark') return 'Set ' + req.id + ' to ' + req.state;
    if (req.kind === 'trait') return 'Add trait ' + (req.anyOf || [])[0];
    if (req.kind === 'reach') return 'Open the way to ' + req.zoneId;
    return 'Fix';
  }

  function manual(mutate, label) {
    var next = JSON.parse(JSON.stringify(P.state));
    mutate(next);
    next.history.push({ manual: true, label: label, setsFlags: [], cleared: [] });
    commit(next, label);
  }

  function undo() {
    if (!P.undo.length) return;
    var prev = P.ev;
    P.state = P.undo.pop();
    evaluate(prev);
    P.lastLabel = 'Undo';
    persist();
    announce('Undo');
    refresh();
  }

  function reset() {
    var prev = P.ev;
    P.undo.push(P.state);
    P.state = E.initialPlayState(W.world, W.ctx);
    evaluate(prev);
    P.lastLabel = 'Reset';
    persist();
    WG.toast('Play state reset: first epoch, loop 1, no flags, no key tags', 'ok');
    refresh();
  }

  // ------------------------------------------------------------------ helpers

  function statusChip(st) {
    var c = el('span', 'st st-' + st, LABEL[st] || st);
    return c;
  }
  function reqText(r) { return E.playRequirementText(r); }
  function placeText(a) {
    var p = a.place || {};
    return p.label || p.zoneId || '';
  }
  function gives(a) {
    var g = a.gives || { flags: [], keyTags: [] };
    return (g.flags || []).length + (g.keyTags || []).length + (g.landmark ? 1 : 0);
  }
  /** Worth doing: it changes something, or it is a conversation / a way into somewhere. */
  function meaningful(a) { return gives(a) > 0 || !a.info || a.kind === 'talk' || a.kind === 'enter' || a.kind === 'travel'; }
  function flagReaders(flag) {
    var f = P.ev.flags.find(function (x) { return x.id === flag; });
    return f ? f.readers : [];
  }
  function selectAction(id) {
    var a = P.byId[id];
    if (!a) return;
    WG.select({ kind: 'action', id: id, townGate: a.place && a.place.townGateId ? a.place.townGateId : undefined });
  }
  function selectFlag(id) { WG.select({ kind: 'flag', id: id }); }

  /** Shows where an action happens (closing the sequencer): its town in the 2D view, or its room on the map. */
  function showWhere(a) {
    var p = a.place || {};
    if (window.WGSeq && window.WGSeq.isOpen()) window.WGSeq.close();
    if (p.townGateId) {
      W.prefs.townGate = p.townGateId;
      if (W.prefs.view !== 'town') WG.setView('town');
    } else if (W.prefs.view !== 'map') WG.setView('map');
    selectAction(a.id);
  }

  function showPlace(node) {
    if (window.WGSeq && window.WGSeq.isOpen()) window.WGSeq.close();
    if (node.townGateId) {
      W.prefs.townGate = node.townGateId;
      WG.select({ kind: 'town', id: node.townGateId });
      if (W.prefs.view !== 'town') WG.setView('town');
    } else {
      if (W.prefs.view !== 'map') WG.setView('map');
      WG.select({ kind: 'zone', id: node.zoneId });
    }
  }

  function toggleKeyTag(t) {
    var on = P.state.keyTags.indexOf(t) >= 0;
    manual(function (n) { var i = n.keyTags.indexOf(t); if (i >= 0) n.keyTags.splice(i, 1); else n.keyTags.push(t); }, (on ? 'Took key tag ' : 'Gave key tag ') + t);
  }

  function fixButton(req, small) {
    var b = btn(fixLabel(req), 'fix' + (small ? ' small' : ''), function (ev) { if (ev) ev.stopPropagation(); fix(req); }, 'Make this true by hand and re-evaluate');
    return b;
  }

  function filterMatch(a) {
    var f = P.prefs.filter;
    if (f === 'now' && a.status !== 'available' && a.status !== 'one_away') return false;
    if (f !== 'now' && f !== 'all' && a.status !== f) return false;
    if (P.prefs.gainOnly && !gives(a) && a.status !== 'done') return false;
    var q = (P.prefs.search || '').toLowerCase();
    if (q && (a.label + ' ' + placeText(a) + ' ' + (a.detail || '') + ' ' + (a.effects.setsFlags || []).join(' ')).toLowerCase().indexOf(q) < 0) return false;
    return true;
  }

  function sortActions(list) {
    return list.slice().sort(function (x, y) {
      var s = ORDER.indexOf(x.status) - ORDER.indexOf(y.status);
      if (s) return s;
      var g = (gives(y) ? 1 : 0) - (gives(x) ? 1 : 0);
      if (g) return g;
      return 0;
    });
  }

  // ------------------------------------------------------------------ left: the play state

  function renderLeft(root) {
    var s = P.state;
    var ev = P.ev;
    if (!s || !ev) { root.appendChild(el('div', 'muted', 'Generate a world first.')); return; }
    var head = el('div', 'wl-head');
    head.appendChild(el('h2', null, '▶ Play state'));
    head.appendChild(el('div', 'muted', 'World “' + W.world.seed + '” · ' + ev.reachedRooms + ' / ' + ev.rooms + ' rooms reachable · ' + ev.counts.available + ' things to do now'));
    var bar = el('div', 'field-row');
    var u = btn('↶ Undo', 'ghost small', undo, 'Undo the last action / change');
    u.id = 'playUndo';
    u.disabled = !P.undo.length;
    bar.appendChild(u);
    var r = btn('Reset', 'ghost small danger', function () { if (confirm('Reset the play state for this world?')) reset(); }, 'Back to the first epoch, loop 1, no flags, no key tags');
    r.id = 'playReset';
    bar.appendChild(r);
    head.appendChild(bar);
    root.appendChild(head);

    // time
    var time = sectionBox(root, 'Time');
    var row = el('div', 'field-row');
    var es = el('select');
    es.id = 'playEpoch';
    W.ctx.epochs.slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); }).forEach(function (e) { es.appendChild(new Option(e.name + ' (' + e.id + ')', e.id)); });
    es.value = s.epochId;
    es.addEventListener('change', function () { var v = es.value; manual(function (n) { n.epochId = v; }, 'Epoch → ' + v); });
    row.appendChild(es);
    var lp = el('label', 'tb-label', 'Loop ');
    var ln = el('input', 'num');
    ln.type = 'number'; ln.min = 1; ln.max = 99; ln.value = s.loop;
    ln.id = 'playLoop';
    ln.addEventListener('change', function () { var v = Math.max(1, Math.round(Number(ln.value) || 1)); manual(function (n) { n.loop = v; }, 'Loop → ' + v); });
    lp.appendChild(ln);
    row.appendChild(lp);
    time.appendChild(row);

    // traits
    var tr = sectionBox(root, 'Player traits (dialogue tier 2)');
    var tw = el('div', 'chips');
    (W.ctx.traits || []).forEach(function (t) {
      var on = s.traits.indexOf(t) >= 0;
      var c = btn(t, 'chip-btn' + (on ? ' on' : ''), function () {
        manual(function (n) { var i = n.traits.indexOf(t); if (i >= 0) n.traits.splice(i, 1); else n.traits.push(t); }, (on ? 'Trait − ' : 'Trait + ') + t);
      });
      tw.appendChild(c);
    });
    tr.appendChild(tw);

    // key tags
    var kt = sectionBox(root, 'Key tags carried');
    var tags = [];
    (W.world.items || []).forEach(function (i) { if (tags.indexOf(i.keyTag) < 0) tags.push(i.keyTag); });
    ev.actions.forEach(function (a) { a.requires.forEach(function (q) { if (q.kind === 'keyTag' && tags.indexOf(q.id) < 0) tags.push(q.id); }); });
    s.keyTags.forEach(function (t) { if (tags.indexOf(t) < 0) tags.push(t); });
    var kw = el('div', 'chips');
    kw.id = 'playKeyTags';
    tags.forEach(function (t) {
      var on = s.keyTags.indexOf(t) >= 0;
      var item = (W.world.items || []).find(function (i) { return i.keyTag === t; });
      var c = btn((on ? '🔑 ' : '') + t, 'chip-btn' + (on ? ' on' : ''), function () {
        manual(function (n) { var i = n.keyTags.indexOf(t); if (i >= 0) n.keyTags.splice(i, 1); else n.keyTags.push(t); }, (on ? 'Took key tag ' : 'Gave key tag ') + t);
      }, item ? item.name + ' (in ' + item.zoneId + ')' : 'Not from a key item in this world');
      c.dataset.tag = t;
      kw.appendChild(c);
    });
    kt.appendChild(kw);

    // landmarks
    var lms = E.playLandmarks(W.world, W.ctx);
    if (lms.length) {
      var lb = sectionBox(root, 'Landmarks (epoch transformations)');
      lms.forEach(function (l) {
        var r2 = el('div', 'field-row');
        r2.appendChild(el('span', 'lm-name', WG.titleCase(l.id)));
        var sel = el('select');
        var states = [l.initial];
        l.transformations.forEach(function (t) { if (states.indexOf(t.toState) < 0) states.push(t.toState); });
        states.forEach(function (st) { sel.appendChild(new Option(WG.titleCase(st), st)); });
        sel.value = s.landmarks[l.id] || l.initial;
        sel.addEventListener('change', function () { var v = sel.value; manual(function (n) { n.landmarks[l.id] = v; }, WG.titleCase(l.id) + ' → ' + v); });
        r2.appendChild(sel);
        r2.appendChild(el('span', 'muted', 'in ' + l.zoneId));
        lb.appendChild(r2);
      });
    }

    // true flags
    var trueFlags = ev.flags.filter(function (f) { return f.value; });
    Object.keys(s.flags).forEach(function (f) { if (s.flags[f] && !trueFlags.some(function (x) { return x.id === f; })) trueFlags.push({ id: f, value: true, setters: [], readers: [], setBy: null }); });
    var tf = sectionBox(root, 'True flags (' + trueFlags.length + ')');
    tf.id = 'playTrueFlags';
    if (!trueFlags.length) tf.appendChild(el('div', 'muted', 'None yet — do something, or set a flag below.'));
    trueFlags.forEach(function (f) {
      var r3 = el('div', 'flag-row on');
      var name = btn(f.id, 'linkish flag-name', function () { selectFlag(f.id); });
      r3.appendChild(name);
      r3.appendChild(el('span', 'muted flag-src', setByText(f.id)));
      r3.appendChild(btn('✕', 'ct-remove', function () { setFlag(f.id, false); }, 'Clear this flag'));
      tf.appendChild(r3);
    });

    // all flags
    var af = el('details', 'rule-group');
    af.open = !!P.prefs.flagsOpen;
    af.addEventListener('toggle', function () { P.prefs.flagsOpen = af.open; savePrefs(); });
    af.appendChild(el('summary', null, 'All flags in this world (' + ev.flags.length + ')'));
    var fs = el('input', 'text');
    fs.placeholder = 'Filter flags…';
    fs.value = P.prefs.flagSearch;
    fs.id = 'playFlagSearch';
    var flist = el('div', 'flag-list');
    function drawFlags() {
      flist.innerHTML = '';
      var q = fs.value.toLowerCase();
      ev.flags.filter(function (f) { return !q || f.id.toLowerCase().indexOf(q) >= 0; }).forEach(function (f) {
        var r4 = el('label', 'flag-row' + (f.value ? ' on' : ''));
        var cb = el('input');
        cb.type = 'checkbox';
        cb.checked = !!f.value;
        cb.dataset.flag = f.id;
        cb.addEventListener('change', function () { setFlag(f.id, cb.checked); });
        r4.appendChild(cb);
        var nm = el('span', 'flag-name', f.id);
        nm.addEventListener('click', function (e) { e.preventDefault(); selectFlag(f.id); });
        r4.appendChild(nm);
        var meta = el('span', 'muted flag-src', (f.setters.length ? f.setters.length + ' set' : 'nothing sets it') + ' · ' + f.readers.length + ' read');
        if (!f.setters.length) meta.classList.add('warn');
        r4.appendChild(meta);
        flist.appendChild(r4);
      });
    }
    fs.addEventListener('input', function () { P.prefs.flagSearch = fs.value; savePrefs(); drawFlags(); });
    af.appendChild(fs);
    af.appendChild(flist);
    drawFlags();
    root.appendChild(af);

    // quests
    if (ev.quests.length) {
      var qb = sectionBox(root, 'Quests');
      ev.quests.forEach(function (q) {
        var box = el('div', 'quest' + (q.done ? ' done' : ''));
        box.appendChild(el('b', null, (q.done ? '✓ ' : '') + q.title));
        q.steps.forEach(function (st) {
          var li = el('div', 'quest-step' + (st.done ? ' done' : '') + (q.next === st ? ' next' : ''));
          li.appendChild(el('span', null, (st.done ? '✓ ' : q.next === st ? '▸ ' : '· ') + st.description));
          var fl = btn(st.flag, 'linkish small', function () { selectFlag(st.flag); });
          li.appendChild(fl);
          if (q.next === st) {
            var how = st.setters && st.setters.length ? st.setters.map(function (id) { return P.byId[id] ? P.byId[id].label + ' (' + LABEL[P.byId[id].status] + ')' : id; }).join(' · ') : 'nothing in this world sets it';
            li.appendChild(el('div', 'muted', 'How: ' + how));
          }
          box.appendChild(li);
        });
        qb.appendChild(box);
      });
    }

    // history
    var hb = el('details', 'rule-group');
    hb.open = P.prefs.historyOpen !== false;
    hb.addEventListener('toggle', function () { P.prefs.historyOpen = hb.open; savePrefs(); });
    hb.appendChild(el('summary', null, 'History (' + s.history.length + ')'));
    var ol = el('ol', 'play-history');
    s.history.slice().reverse().forEach(function (h) {
      var li = el('li', h.manual ? 'manual' : h.forced ? 'forced' : '');
      li.appendChild(el('span', null, (h.manual ? '✎ ' : h.forced ? '⚠ ' : '▶ ') + h.label));
      var fx = (h.setsFlags || []).map(function (f) { return '+' + f; }).concat((h.cleared || []).map(function (f) { return '−' + f; }), (h.keyTags || []).map(function (t) { return '🔑' + t; }));
      if (fx.length) li.appendChild(el('div', 'muted', fx.join('  ')));
      if (h.line) li.appendChild(el('div', 'said', '“' + h.line + '”'));
      ol.appendChild(li);
    });
    hb.appendChild(ol);
    root.appendChild(hb);
  }

  function sectionBox(root, title) {
    var d = el('div', 'wl-section');
    d.appendChild(el('div', 'group-title', title));
    root.appendChild(d);
    return d;
  }

  function setByText(flag) {
    var hist = P.state.history;
    for (var i = hist.length - 1; i >= 0; i--) {
      var h = hist[i];
      if ((h.setsFlags || []).indexOf(flag) >= 0) return h.manual ? 'set by hand' : 'by ' + h.label;
    }
    return 'set';
  }

  // ------------------------------------------------------------------ bottom: the list

  function renderBottom(root) {
    var ev = P.ev;
    if (!ev) return;
    var head = el('div', 'wcidn-head');
    head.appendChild(el('b', null, '▶ What can I do now?'));
    var seg = el('span', 'seg');
    seg.id = 'playFilter';
    FILTERS.forEach(function (f) {
      var n = f[0] === 'now' ? ev.counts.available + ev.counts.one_away : f[0] === 'all' ? ev.actions.length : ev.counts[f[0]];
      var b = btn(f[1] + ' ' + n, 'seg-btn' + (P.prefs.filter === f[0] ? ' on' : '') + ' f-' + f[0], function () { P.prefs.filter = f[0]; savePrefs(); WG.renderBottom(); });
      b.dataset.filter = f[0];
      seg.appendChild(b);
    });
    head.appendChild(seg);
    var q = el('input', 'text');
    q.placeholder = 'Search actions, places, flags…';
    q.value = P.prefs.search;
    q.id = 'playSearch';
    q.addEventListener('input', function () { P.prefs.search = q.value; savePrefs(); drawList(); });
    head.appendChild(q);
    var g = el('label', 'tb-check');
    var gc = el('input'); gc.type = 'checkbox'; gc.checked = !!P.prefs.group;
    gc.addEventListener('change', function () { P.prefs.group = gc.checked; savePrefs(); drawList(); });
    g.appendChild(gc); g.appendChild(document.createTextNode(' Group by place'));
    head.appendChild(g);
    var gg = el('label', 'tb-check');
    var ggc = el('input'); ggc.type = 'checkbox'; ggc.checked = !!P.prefs.gainOnly;
    ggc.addEventListener('change', function () { P.prefs.gainOnly = ggc.checked; savePrefs(); drawList(); });
    gg.appendChild(ggc); gg.appendChild(document.createTextNode(' Only things that change something'));
    head.appendChild(gg);
    root.appendChild(head);
    if (P.changes.length) {
      var ch = el('div', 'changes');
      ch.id = 'playChanges';
      ch.appendChild(el('b', null, 'After “' + P.lastLabel + '”: '));
      P.changes.slice(0, 8).forEach(function (c) {
        var chip = btn(c.label + ': ' + LABEL[c.from] + ' → ' + LABEL[c.to], 'chip-btn ch-' + c.to, function () { selectAction(c.id); });
        ch.appendChild(chip);
      });
      if (P.changes.length > 8) ch.appendChild(el('span', 'muted', '+' + (P.changes.length - 8) + ' more (highlighted below)'));
      ch.appendChild(btn('✕', 'ct-remove', function () { P.changes = []; WG.renderBottom(); }, 'Dismiss'));
      root.appendChild(ch);
    }
    var list = el('div', 'wcidn-list');
    list.id = 'playList';
    root.appendChild(list);
    function drawList() {
      list.innerHTML = '';
      var changed = {};
      P.changes.forEach(function (c) { changed[c.id] = c; });
      var shown = sortActions(ev.actions.filter(filterMatch));
      if (!shown.length) { list.appendChild(el('div', 'muted pad', 'Nothing here with this filter.')); return; }
      if (P.prefs.group) {
        var groups = {};
        var order = [];
        shown.forEach(function (a) {
          var k = groupKey(a);
          if (!groups[k.key]) { groups[k.key] = { label: k.label, items: [], a: a }; order.push(k.key); }
          groups[k.key].items.push(a);
        });
        order.sort(function (x, y) { return ORDER.indexOf(groups[x].items[0].status) - ORDER.indexOf(groups[y].items[0].status); });
        order.forEach(function (k) {
          var gr = groups[k];
          var gh = el('div', 'wcidn-group');
          gh.appendChild(el('span', null, gr.label));
          gh.appendChild(btn('📍 show', 'linkish small', function () { showWhere(gr.a); }));
          list.appendChild(gh);
          gr.items.forEach(function (a) { list.appendChild(actionRow(a, changed[a.id], false)); });
        });
      } else shown.forEach(function (a) { list.appendChild(actionRow(a, changed[a.id], true)); });
    }
    drawList();
  }

  function groupKey(a) {
    var p = a.place || {};
    var town = p.townGateId ? W.world.towns.find(function (t) { return t.id === p.townGateId; }) : null;
    if (town) return { key: 'town:' + town.id, label: '🏘 ' + (town.townName || town.layoutId) + ' (' + town.zoneId + ')' };
    if (p.clusterId) {
      var cl = WG.clusterById(p.clusterId);
      return { key: 'cl:' + p.clusterId, label: (cl && cl.authored && cl.authored.isMonument ? '★ ' : '▣ ') + (cl && cl.authored ? cl.authored.name : p.clusterId) + ' (' + p.zoneId + ')' };
    }
    return { key: 'zone:' + p.zoneId, label: '▭ Room ' + p.zoneId };
  }

  function actionRow(a, change, withPlace) {
    var sel = W.sel && W.sel.kind === 'action' && W.sel.id === a.id;
    var r = el('div', 'arow st-row-' + a.status + (sel ? ' sel' : '') + (change ? ' changed' : '') + (!meaningful(a) ? ' info' : ''));
    r.dataset.action = a.id;
    r.appendChild(el('span', 'dot dot-' + a.status));
    r.appendChild(el('span', 'aicon', a.icon || '•'));
    var main = el('div', 'amain');
    var t = el('div', 'atitle', a.label);
    main.appendChild(t);
    var meta = el('div', 'ameta');
    if (withPlace) meta.appendChild(el('span', 'muted', placeText(a)));
    var g = a.gives || { flags: [], keyTags: [] };
    (g.keyTags || []).forEach(function (k) { meta.appendChild(el('span', 'gchip key', '🔑 ' + k)); });
    (g.flags || []).forEach(function (f) { meta.appendChild(el('span', 'gchip', '+ ' + f)); });
    if (g.landmark) meta.appendChild(el('span', 'gchip', '⏳ ' + g.landmark.state));
    if (a.status === 'one_away' || a.status === 'blocked') a.missing.forEach(function (m) { meta.appendChild(missChip(m)); });
    if (a.status === 'hidden') (a.hiddenBy || []).forEach(function (h) { meta.appendChild(el('span', 'mchip hid', 'needs ' + h)); });
    if (change) meta.appendChild(el('span', 'newchip', change.from === 'hidden' ? 'appeared' : 'was ' + LABEL[change.from].toLowerCase()));
    main.appendChild(meta);
    r.appendChild(main);
    var acts = el('div', 'aacts');
    if (a.status === 'available') {
      var d = btn('Do it', 'do', function (ev) { ev.stopPropagation(); doAction(a.id); }, 'Do this and re-evaluate everything');
      d.dataset.do = a.id;
      acts.appendChild(d);
    } else if (a.status !== 'done') {
      var f = btn('Force', 'ghost small', function (ev) { ev.stopPropagation(); doAction(a.id, true); }, 'Do it anyway (ignores what is missing) — to see what it would open');
      f.dataset.force = a.id;
      acts.appendChild(f);
    } else acts.appendChild(el('span', 'muted', '✓'));
    r.appendChild(acts);
    r.addEventListener('click', function () { selectAction(a.id); openSequencer('node:a:' + a.id); });
    return r;
  }

  function missChip(m) {
    var c = btn('✗ ' + reqText(m), 'mchip', function (ev) { ev.stopPropagation(); fix(m); }, 'Click: ' + fixLabel(m));
    return c;
  }

  // ------------------------------------------------------------------ right panel

  function renderPanel(root) {
    var s = W.sel;
    if (!P.ev) return false;
    if (!s) { renderSummary(root); return true; }
    if (s.kind === 'action') { renderAction(root, P.byId[s.id]); return true; }
    if (s.kind === 'flag') { renderFlag(root, s.id); return true; }
    if (s.townGate && s.kind !== 'town') { renderThing(root, s); return true; }
    return false;
  }

  function renderSummary(root) {
    var ev = P.ev;
    var head = el('div', 'wp-head');
    head.appendChild(el('h2', null, '▶ What can I do now?'));
    head.appendChild(el('div', 'muted', 'Epoch ' + P.state.epochId + ' · loop ' + P.state.loop + ' · ' + Object.keys(P.state.flags).filter(function (f) { return P.state.flags[f]; }).length + ' flags true · ' + P.state.keyTags.length + ' key tags'));
    root.appendChild(head);
    WG.section(root, 'At a glance', [WG.kv([
      ['Can do now', String(ev.counts.available)], ['One step away', String(ev.counts.one_away)], ['Blocked', String(ev.counts.blocked)],
      ['Done', String(ev.counts.done)], ['Hidden now', String(ev.counts.hidden)], ['Rooms reachable', ev.reachedRooms + ' of ' + ev.rooms],
    ])]);
    var next = ev.actions.filter(function (a) { return a.status === 'available' && gives(a); }).map(function (a) {
      var impact = 0;
      (a.gives.flags || []).forEach(function (f) { impact += flagReaders(f).length; });
      (a.gives.keyTags || []).forEach(function (t) { impact += ev.actions.filter(function (x) { return x.requires.some(function (q) { return q.kind === 'keyTag' && q.id === t; }); }).length; });
      return { a: a, impact: impact };
    }).sort(function (x, y) { return y.impact - x.impact; }).slice(0, 10);
    var box = el('div', 'wp-list');
    next.forEach(function (n) {
      var row = btn('', 'wp-row', function () { selectAction(n.a.id); });
      row.appendChild(el('b', null, n.a.icon + ' ' + n.a.label));
      row.appendChild(el('span', 'muted', placeText(n.a) + (n.impact ? ' · unlocks / changes ' + n.impact + ' thing(s)' : '')));
      box.appendChild(row);
    });
    if (!next.length) box.appendChild(el('div', 'muted', 'Nothing available changes anything — look at “One step away”.'));
    WG.section(root, 'Try next (most impact first)', [box]);
    var q = el('div', 'wp-list');
    ev.quests.forEach(function (qq) {
      q.appendChild(el('div', null, (qq.done ? '✓ ' : '▸ ') + qq.title + (qq.next ? ' — next: ' + qq.next.description + ' (' + qq.next.flag + ')' : '')));
    });
    if (ev.quests.length) WG.section(root, 'Quests', [q]);
    root.appendChild(el('p', 'muted', 'Click a row below (or a glowing thing on the map / in a town) to see what it needs and what it does. Missing pieces are buttons: click one to make it true by hand.'));
  }

  function renderAction(root, a) {
    if (!a) { renderSummary(root); return; }
    var head = el('div', 'wp-head');
    head.appendChild(el('h2', null, (a.icon || '•') + ' ' + a.label));
    var sub = el('div', 'field-row');
    sub.appendChild(statusChip(a.status));
    sub.appendChild(el('span', 'muted', a.source + ' · ' + a.kind));
    head.appendChild(sub);
    var nav = el('div', 'field-row');
    nav.appendChild(btn('📍 ' + placeText(a), 'linkish', function () { showWhere(a); }, 'Show where this is'));
    nav.appendChild(WG.link('← overview', function () { WG.select(null); }));
    head.appendChild(nav);
    root.appendChild(head);
    var acts = el('div', 'field-row');
    if (a.status === 'available' || a.status === 'done') {
      var d = btn(a.status === 'done' ? 'Do it again' : '▶ Do it', 'do big', function () { doAction(a.id); });
      d.id = 'actionDo';
      acts.appendChild(d);
    } else {
      var f = btn('Do it anyway (force)', 'ghost', function () { doAction(a.id, true); }, 'Ignore what is missing and apply the effects — to see what it would open');
      f.id = 'actionForce';
      acts.appendChild(f);
    }
    root.appendChild(acts);
    var detail = a.line ? a.baseDetail : a.detail;
    if (detail) root.appendChild(el('p', 'adetail', detail));
    if (a.line) renderDialogue(root, a);
    // presence
    if (a.presence && ((a.presence.flags || []).length || (a.presence.notFlags || []).length)) {
      var pr = el('div', 'reqs');
      (a.presence.flags || []).forEach(function (f) { pr.appendChild(reqRow({ kind: 'flag', id: f })); });
      (a.presence.notFlags || []).forEach(function (f) { pr.appendChild(reqRow({ kind: 'notFlag', id: f })); });
      WG.section(root, 'Is it there? (present while)', [pr]);
    }
    var rq = el('div', 'reqs');
    rq.id = 'actionReqs';
    a.requires.forEach(function (r) { rq.appendChild(reqRow(r)); });
    if (!a.requires.length) rq.appendChild(el('div', 'muted', 'Nothing.'));
    WG.section(root, 'Needs', [rq]);
    // effects
    var ef = el('div', 'effects');
    var fx = a.effects || {};
    (fx.grantsKeyTags || []).forEach(function (t) { ef.appendChild(effRow('🔑 key tag ' + t, P.state.keyTags.indexOf(t) >= 0, null)); });
    (fx.setsFlags || []).forEach(function (f) { ef.appendChild(effRow('⚑ ' + f, !!P.state.flags[f], f)); });
    if (a.oneShot && a.doneFlag && (fx.setsFlags || []).indexOf(a.doneFlag) < 0) ef.appendChild(effRow('⚑ ' + a.doneFlag + ' (marks it done)', !!P.state.flags[a.doneFlag], a.doneFlag));
    if (fx.landmark) ef.appendChild(effRow('⏳ ' + fx.landmark.id + ' becomes ' + fx.landmark.state, P.state.landmarks[fx.landmark.id] === fx.landmark.state, null));
    if (fx.eventId) ef.appendChild(el('div', 'eff', '⚡ fires event ' + fx.eventId));
    if (fx.note) ef.appendChild(el('div', 'eff muted', fx.note));
    if (!ef.children.length) ef.appendChild(el('div', 'muted', a.info ? 'Nothing changes — it is there to see / use (the game decides the rest).' : 'Nothing.'));
    WG.section(root, 'Does', [ef]);
  }

  function effRow(text, already, flag) {
    var r = el('div', 'eff' + (already ? ' already' : ''));
    r.appendChild(el('span', null, (already ? '✓ ' : '＋ ') + text + (already ? ' (already)' : '')));
    if (flag) {
      var readers = flagReaders(flag).filter(function (id) { return id.indexOf('quest:') !== 0; });
      if (readers.length) r.appendChild(btn('affects ' + readers.length, 'linkish small', function () { selectFlag(flag); }, readers.map(function (id) { return P.byId[id] ? P.byId[id].label : id; }).join('\n')));
    }
    return r;
  }

  function reqRow(r) {
    var ok = E.playRequirementOk(r, P.state, P.ev.reach);
    var row = el('div', 'req ' + (ok ? 'ok' : 'bad'));
    row.appendChild(el('span', 'ck', ok ? '✓' : '✗'));
    row.appendChild(el('span', 'rtext', reqText(r)));
    if (!ok) {
      row.appendChild(fixButton(r, true));
      var how = howTo(r);
      if (how) row.appendChild(how);
    }
    return row;
  }

  /** For a missing requirement: the actions that would provide it. */
  function howTo(r) {
    var ids = [];
    if (r.kind === 'flag') { var f = P.ev.flags.find(function (x) { return x.id === r.id; }); ids = f ? f.setters.slice() : []; }
    else if (r.kind === 'keyTag') ids = P.ev.actions.filter(function (a) { return (a.effects.grantsKeyTags || []).indexOf(r.id) >= 0; }).map(function (a) { return a.id; });
    else if (r.kind === 'reach') ids = P.ev.actions.filter(function (a) { return a.kind === 'clear_obstacle' && a.status !== 'done'; }).map(function (a) { return a.id; });
    else if (r.kind === 'landmark') ids = P.ev.actions.filter(function (a) { return a.effects.landmark && a.effects.landmark.id === r.id && a.effects.landmark.state === r.state; }).map(function (a) { return a.id; });
    if (!ids.length) return r.kind === 'flag' ? el('div', 'muted how', 'Nothing in this world sets it — set it by hand, or it comes from outside (combat, events, other stages).') : null;
    var box = el('div', 'how');
    box.appendChild(el('span', 'muted', 'from: '));
    ids.slice(0, 6).forEach(function (id) {
      var a = P.byId[id];
      if (!a) return;
      var b = btn(a.label, 'linkish small st-txt-' + a.status, function () { selectAction(id); }, LABEL[a.status]);
      box.appendChild(b);
    });
    return box;
  }

  function renderDialogue(root, a) {
    var d = a.line;
    var box = el('div', 'dialogue');
    box.id = 'actionDialogue';
    box.appendChild(el('div', 'said big', '“' + d.lines.join(' ') + '”'));
    box.appendChild(el('div', 'muted', 'Tier ' + d.tier + ' · ' + d.entryId + (d.setsFlags.length ? ' · sets ' + d.setsFlags.join(', ') : '')));
    if (d.oneAway.length) {
      var oa = el('div', 'one-away');
      oa.appendChild(el('div', 'group-title', 'One thing away from another line'));
      d.oneAway.forEach(function (o) {
        var r = el('div', 'oa');
        r.appendChild(el('div', 'said', '“' + o.lines.join(' ') + '”'));
        var m = el('div', 'field-row');
        m.appendChild(el('span', 'muted', 'Tier ' + o.tier + ' · needs ' + condText(o.missing) + (o.wouldPlay ? ' · would be said instead' : ' · a higher line still wins') + (o.setsFlags.length ? ' · sets ' + o.setsFlags.join(', ') : '')));
        m.appendChild(fixButton(condReq(o.missing), true));
        r.appendChild(m);
        oa.appendChild(r);
      });
      box.appendChild(oa);
    }
    var all = el('details', 'all-lines');
    all.appendChild(el('summary', null, 'Every line and its conditions (' + d.entries.length + ')'));
    d.entries.forEach(function (e) {
      var r = el('div', 'line-entry' + (e.selected ? ' selected' : '') + (e.matched ? ' matched' : ''));
      r.appendChild(el('div', null, (e.selected ? '▶ ' : e.matched ? '✓ ' : '· ') + 'T' + e.tier + ' ' + e.entryId + ': “' + e.lines.join(' ') + '”'));
      var cs = el('div', 'muted');
      cs.textContent = e.cond.map(function (c) { return (c.ok ? '✓ ' : '✗ ') + condText(c); }).join(' · ') || 'no conditions';
      r.appendChild(cs);
      all.appendChild(r);
    });
    box.appendChild(all);
    WG.section(root, '💬 Says now', [box]);
  }

  function condReq(c) {
    if (c.kind === 'loop') return { kind: 'loop', min: c.min };
    if (c.kind === 'trait') return { kind: 'trait', anyOf: c.anyOf };
    if (c.kind === 'epoch') return { kind: 'epoch', id: c.id };
    return { kind: c.kind, id: c.id };
  }
  function condText(c) { return reqText(condReq(c)); }

  function renderFlag(root, id) {
    var f = P.ev.flags.find(function (x) { return x.id === id; }) || { id: id, value: !!P.state.flags[id], setters: [], readers: [] };
    var head = el('div', 'wp-head');
    head.appendChild(el('h2', null, '⚑ ' + id));
    var row = el('div', 'field-row');
    row.appendChild(el('span', 'st ' + (f.value ? 'st-available' : 'st-blocked'), f.value ? 'TRUE' : 'false'));
    if (f.value) row.appendChild(el('span', 'muted', setByText(id)));
    var t = btn(f.value ? 'Clear flag' : 'Set flag true', f.value ? 'ghost' : 'do', function () { setFlag(id, !f.value); });
    t.id = 'flagToggle';
    row.appendChild(t);
    head.appendChild(row);
    head.appendChild(WG.link('← overview', function () { WG.select(null); }));
    root.appendChild(head);
    var s = el('div', 'wp-list');
    f.setters.forEach(function (aid) { s.appendChild(actionLink(aid)); });
    if (!f.setters.length) s.appendChild(el('div', 'muted', 'Nothing in this world sets it. It may come from outside these rules (combat, events, a stage that is not in this world) — or it is a gap in the data.'));
    WG.section(root, 'Set by', [s]);
    var r = el('div', 'wp-list');
    f.readers.forEach(function (aid) {
      if (aid.indexOf('quest:') === 0) {
        var q = P.ev.quests.find(function (x) { return 'quest:' + x.id === aid; });
        r.appendChild(el('div', 'wp-item', '📜 quest ' + (q ? q.title : aid)));
      } else r.appendChild(actionLink(aid));
    });
    if (!f.readers.length) r.appendChild(el('div', 'muted', 'Nothing in this world reads it.'));
    WG.section(root, 'Read by (what it changes)', [r]);
  }

  function actionLink(aid) {
    var a = P.byId[aid];
    var row = btn('', 'wp-row', function () { selectAction(aid); });
    if (!a) { row.textContent = aid; return row; }
    row.appendChild(el('span', 'dot dot-' + a.status));
    row.appendChild(el('b', null, ' ' + a.icon + ' ' + a.label));
    row.appendChild(el('span', 'muted', LABEL[a.status] + ' · ' + placeText(a)));
    return row;
  }

  /** A thing clicked in the 2D town: its actions (one → straight to its detail). */
  function renderThing(root, s) {
    var list = P.things[s.townGate + '|' + s.kind + '|' + s.id] || [];
    if (list.length === 1) { renderAction(root, list[0]); return; }
    var t = W.world.towns.find(function (x) { return x.id === s.townGate; });
    var head = el('div', 'wp-head');
    head.appendChild(el('h2', null, s.id));
    head.appendChild(WG.link('← ' + (t ? t.townName : 'town'), function () { WG.select({ kind: 'town', id: s.townGate }); }));
    root.appendChild(head);
    var box = el('div', 'wp-list');
    sortActions(list).forEach(function (a) { box.appendChild(actionLink(a.id)); });
    if (!list.length) box.appendChild(el('div', 'muted', 'Nothing to do with this — scenery.'));
    WG.section(root, 'What you can do with it', [box]);
  }

  /** "Things to do here" for a zone or a town (shown on top of the zone / town panels). */
  function placeActions(root, where) {
    if (!P.ev) return;
    var list = P.ev.actions.filter(function (a) {
      var p = a.place || {};
      if (where.townGateId) return p.townGateId === where.townGateId;
      return p.zoneId === where.zoneId && (!p.townGateId || a.kind === 'visit_town');
    });
    var box = el('div', 'wp-list');
    box.id = 'placeActions';
    sortActions(list).forEach(function (a) { box.appendChild(actionLink(a.id)); });
    if (!list.length) box.appendChild(el('div', 'muted', 'Nothing to do here.'));
    var n = list.filter(function (a) { return a.status === 'available'; }).length;
    WG.section(root, '▶ Things to do here (' + n + ' now, ' + list.length + ' in all)', [box]);
  }

  // ------------------------------------------------------------------ map + town hooks

  function reach() { return P.ev ? P.ev.reach : {}; }
  function epoch() { return P.state ? P.state.epochId : 'fantasy'; }

  /**
   * Focus markers on the (grey) map: one glowing marker per thing you can do now — at its room, or one per town at
   * its gate (with how many things there) — and, with "Also one step away", amber ones. Each is a hit box that opens
   * the sequencer.
   */
  function drawMapOverlay(g, h) {
    var ev = P.ev;
    if (!ev) return;
    var d = h.d;
    var showOne = !!P.prefs.oneAway;
    var want = function (a) { return (a.status === 'available' && meaningful(a)) || (showOne && a.status === 'one_away'); };
    var perZone = {};
    var perTown = {};
    ev.actions.forEach(function (a) {
      if (!want(a)) return;
      var p = a.place || {};
      if (p.townGateId) (perTown[p.townGateId] = perTown[p.townGateId] || []).push(a);
      else if (p.zoneId) (perZone[p.zoneId] = perZone[p.zoneId] || []).push(a);
    });
    var seqRoot = window.WGSeq && window.WGSeq.isOpen() ? window.WGSeq.state.roots[window.WGSeq.state.idx] : null;
    var selA = W.sel && W.sel.kind === 'action' ? W.sel.id : null;
    // where the sequencer's starting point is (its town / stage marker lights up too)
    var rootA = seqRoot && seqRoot.indexOf('node:a:') === 0 ? P.byId[seqRoot.slice(7)] : null;
    var rootTown = rootA && rootA.place.townGateId ? rootA.place.townGateId : seqRoot && seqRoot.indexOf('node:place:town:') === 0 ? seqRoot.slice(16) : null;
    var rootCluster = rootA && !rootA.place.townGateId ? rootA.place.clusterId : null;
    function marker(x, y, icon, status, selected, r) {
      var col = status === 'available' ? '#34d399' : '#fbbf24';
      g.save();
      g.shadowColor = col;
      g.shadowBlur = (status === 'available' ? 18 : 8) * d;
      g.fillStyle = status === 'available' ? '#0b2a20' : '#2a1d08';
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      g.shadowBlur = 0;
      g.lineWidth = (selected ? 3.2 : 2.2) * d;
      g.strokeStyle = selected ? '#ffffff' : col;
      g.setLineDash(status === 'available' ? [] : [3 * d, 2.5 * d]);
      g.stroke();
      g.setLineDash([]);
      g.font = Math.round(r * 1.05) + 'px ui-sans-serif, system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#ffffff';
      g.fillText(icon, x, y + 0.5 * d);
      g.restore();
    }
    function caption(x, y, text, maxW, status) {
      g.save();
      g.font = '600 ' + Math.round(9.5 * d) + 'px ui-sans-serif, system-ui, sans-serif';
      var t = text;
      while (t.length > 4 && g.measureText(t).width > maxW) t = t.slice(0, -2);
      if (t !== text) t = t.slice(0, -1) + '…';
      var w = g.measureText(t).width + 8 * d;
      g.fillStyle = 'rgba(8,12,18,0.82)';
      h.roundRect(g, x - w / 2, y, w, 13 * d, 4 * d);
      g.fill();
      g.fillStyle = status === 'available' ? '#a7f3d0' : '#fde68a';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(t, x, y + 7 * d);
      g.restore();
    }
    W.world.zones.forEach(function (z) {
      var list = sortActions(perZone[z.id] || []);
      if (!list.length) return;
      // one marker per authored stage (all its things), one per other thing
      var marks = [];
      var byCluster = {};
      list.forEach(function (a) {
        var cl = a.place.clusterId ? WG.clusterById(a.place.clusterId) : null;
        if (cl && cl.authored) {
          if (!byCluster[cl.id]) { byCluster[cl.id] = { cluster: cl, actions: [] }; marks.push(byCluster[cl.id]); }
          byCluster[cl.id].actions.push(a);
        } else marks.push({ action: a });
      });
      var x0 = h.mx(z.x0), x1 = h.mx(z.x1), cy = (h.my(z.z0) + h.my(z.z1)) / 2 - 6 * d;
      var r = 12 * d;
      var room = x1 - x0 - 8 * d;
      var fit = Math.max(1, Math.floor(room / (r * 2 + 8 * d)));
      var shown = marks.length > fit ? marks.slice(0, fit - 1) : marks;
      var extra = marks.length - shown.length;
      var n = shown.length + (extra ? 1 : 0);
      var step = Math.min(120 * d, room / n);
      shown.forEach(function (m, i) {
        var x = x0 + 4 * d + step * (i + 0.5);
        if (m.cluster) {
          var au = m.cluster.authored;
          var now = m.actions.filter(function (a) { return a.status === 'available'; }).length;
          var root = m.actions.length === 1 ? 'node:a:' + m.actions[0].id : 'node:place:zone:' + z.id;
          marker(x, cy, au.isMonument ? '★' : '▣', now ? 'available' : 'one_away', seqRoot === root || rootCluster === m.cluster.id || m.actions.some(function (a) { return a.id === selA; }), r);
          if (m.actions.length > 1) {
            g.save();
            g.fillStyle = now ? '#34d399' : '#fbbf24';
            g.beginPath(); g.arc(x + r * 0.85, cy - r * 0.8, 7 * d, 0, Math.PI * 2); g.fill();
            g.fillStyle = '#0b1220';
            g.font = 'bold ' + Math.round(9 * d) + 'px ui-sans-serif, system-ui, sans-serif';
            g.textAlign = 'center'; g.textBaseline = 'middle';
            g.fillText(String(now || m.actions.length), x + r * 0.85, cy - r * 0.8 + 0.5 * d);
            g.restore();
          }
          caption(x, cy + r + 3 * d, au.name, Math.max(step - 6 * d, 90 * d), now ? 'available' : 'one_away');
          h.addBox({ kind: 'marker', id: 'cluster:' + m.cluster.id, root: root, label: (au.isMonument ? '★ ' : '▣ ') + au.name + ': ' + m.actions.map(function (a) { return a.label; }).join(' · '), x0: x - r - 2 * d, x1: x + r + 9 * d, y0: cy - r - 8 * d, y1: cy + r + 16 * d });
          return;
        }
        var a = m.action;
        var sel = selA === a.id || seqRoot === 'node:a:' + a.id;
        marker(x, cy, a.icon || '•', a.status, sel, a.status === 'available' ? r : r * 0.8);
        if (step >= 58 * d) caption(x, cy + r + 3 * d, a.label, step - 6 * d, a.status);
        h.addBox({ kind: 'marker', id: a.id, root: 'node:a:' + a.id, label: (a.status === 'available' ? '▶ ' : '… ') + a.label + ' — ' + LABEL[a.status] + (a.status === 'one_away' ? ' (needs ' + a.missing.map(reqText).join(', ') + ')' : ''), x0: x - r - 2 * d, x1: x + r + 2 * d, y0: cy - r - 2 * d, y1: cy + r + 16 * d });
      });
      if (extra) {
        var xe = x0 + 4 * d + step * (n - 0.5);
        var rest = marks.slice(shown.length);
        var restNow = rest.some(function (m) { return m.cluster ? m.actions.some(function (a) { return a.status === 'available'; }) : m.action.status === 'available'; });
        marker(xe, cy, '+' + extra, restNow ? 'available' : 'one_away', seqRoot === 'node:place:zone:' + z.id, r);
        h.addBox({ kind: 'marker', id: 'place:zone:' + z.id, root: 'node:place:zone:' + z.id, label: extra + ' more things to do in ' + z.id, x0: xe - r, x1: xe + r, y0: cy - r, y1: cy + r });
      }
    });
    (W.world.towns || []).forEach(function (t) {
      var list = perTown[t.id] || [];
      var visit = ev.actions.find(function (a) { return a.id === 'town:' + t.id; });
      if (visit && want(visit)) list = [visit].concat(list.filter(function (a) { return a !== visit; }));
      if (!list.length) return;
      var z = WG.zoneById(t.zoneId);
      if (!z) return;
      var now = list.filter(function (a) { return a.status === 'available'; }).length;
      var x = h.mx(t.gateX), y = h.my(z.z1) + 4 * d;
      var r = 13 * d;
      var root = visit && visit.status === 'available' && list.length === 1 ? 'node:a:' + visit.id : 'node:place:town:' + t.id;
      marker(x, y, '🏘', now ? 'available' : 'one_away', seqRoot === root || rootTown === t.id, r);
      g.save();
      g.fillStyle = now ? '#34d399' : '#fbbf24';
      g.beginPath(); g.arc(x + r * 0.85, y - r * 0.8, 7 * d, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#0b1220';
      g.font = 'bold ' + Math.round(9 * d) + 'px ui-sans-serif, system-ui, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(now || list.length), x + r * 0.85, y - r * 0.8 + 0.5 * d);
      g.restore();
      caption(x, y + r + 3 * d, (t.townName || t.layoutId) + (visit && visit.status === 'available' ? ' — visit' : ''), 150 * d, now ? 'available' : 'one_away');
      h.addBox({ kind: 'marker', id: 'town:' + t.id, root: root, label: '🏘 ' + (t.townName || t.layoutId) + ': ' + now + ' thing(s) to do now' + (visit && visit.status === 'available' ? ' — visit the town first' : ''), x0: x - r - 2 * d, x1: x + r + 9 * d, y0: y - r - 8 * d, y1: y + r + 16 * d });
    });
  }

  /** A click on the focus map: a marker opens the sequencer; a room or town opens "what can I do here". */
  function mapClick(box) {
    if (box.kind === 'marker') { openSequencer(box.root); WG.redraw(); return; }
    var key = box.kind === 'town' ? 'place:town:' + box.id : box.kind === 'zone' ? 'place:zone:' + box.id : null;
    if (key && window.WGSeq) openSequencer('node:' + key);
  }

  function mapTip(box) {
    if (box.kind === 'zone') {
      var list = P.ev.actions.filter(function (a) { return a.place && a.place.zoneId === box.id && !a.place.townGateId; });
      var now = list.filter(function (a) { return a.status === 'available' && meaningful(a); }).length;
      return box.id + (P.ev.reach[box.id] ? '' : ' — out of reach') + ' · ' + now + ' to do now · click: what can I do here';
    }
    return null;
  }

  /** The ring a 2D-town thing gets: the best status among its actions (scenery you can only look at gets none). */
  function bestStatus(list) {
    if (!list || !list.length) return null;
    function has(st, pred) { return list.some(function (a) { return a.status === st && (!pred || pred(a)); }); }
    if (has('available', meaningful)) return 'available';
    if (has('one_away')) return 'one_away';
    if (has('available')) return null;
    if (has('done')) return 'done';
    if (has('blocked')) return 'blocked';
    if (has('hidden')) return 'hidden';
    return null;
  }

  function townStatusOf(t) {
    return function (kind, id) { return bestStatus(P.things[t.id + '|' + kind + '|' + id]); };
  }

  function propState(t, p, item, def) {
    var list = P.things[t.id + '|prop|' + p.id] || [];
    var a = list[0];
    var inter = item && item.interaction;
    var kind = inter && W.ctx.interactionKinds ? W.ctx.interactionKinds[inter.kind] : null;
    var states = kind && kind.states ? kind.states : [];
    if (a && a.oneShot && a.doneFlag && P.state.flags[a.doneFlag] && states.length > 1) return states[states.indexOf(def) === 0 ? 1 : 0];
    if (inter && inter.kind === 'light' && a && P.state.flags['lit:' + a.id.slice(5)]) return 'lit';
    return def;
  }

  function selectedThing() {
    var s = W.sel;
    if (!s) return null;
    if (s.kind === 'action') {
      var a = P.byId[s.id];
      var k = a ? thingKeyOf(a) : null;
      if (!k) return null;
      var parts = k.split('|');
      return { kind: parts[1], id: parts.slice(2).join('|') };
    }
    if (s.townGate && s.kind !== 'town') return { kind: s.kind, id: s.id };
    return null;
  }

  function thingTip(t, box) {
    var list = P.things[t.id + '|' + box.kind + '|' + box.id] || [];
    if (!list.length) return '';
    var a = sortActions(list)[0];
    return ' — ' + LABEL[a.status] + ': ' + a.label + (a.status === 'one_away' || a.status === 'blocked' ? ' (needs ' + a.missing.map(reqText).join(', ') + ')' : '');
  }

  function selectThing(t, box) {
    var list = sortActions(P.things[t.id + '|' + box.kind + '|' + box.id] || []);
    if (list.length) {
      selectAction(list[0].id);
      openSequencer('node:a:' + list[0].id);
    } else WG.select({ kind: box.kind, id: box.id, townGate: t.id });
  }

  function selectionRefs() {
    var s = W.sel;
    if (!s) return null;
    if (s.kind === 'action') {
      var a = P.byId[s.id];
      if (!a) return [];
      return [a.place.zoneId, a.place.clusterId, a.place.townGateId, a.place.edgeId].filter(Boolean);
    }
    if (s.kind === 'flag') {
      var f = P.ev.flags.find(function (x) { return x.id === s.id; });
      var out = [];
      (f ? f.setters.concat(f.readers) : []).forEach(function (id) { var x = P.byId[id]; if (x && x.place.zoneId && out.indexOf(x.place.zoneId) < 0) out.push(x.place.zoneId); });
      return out;
    }
    return null;
  }

  function onSelect() { WG.renderBottom(); }

  window.WGPlay = {
    init: init, onWorld: onWorld, renderLeft: renderLeft, renderBottom: renderBottom, renderPanel: renderPanel, placeActions: placeActions,
    reach: reach, epoch: epoch, drawMapOverlay: drawMapOverlay, townStatusOf: townStatusOf, propState: propState, selectedThing: selectedThing,
    thingTip: thingTip, selectThing: selectThing, selectionRefs: selectionRefs, onSelect: onSelect,
    doAction: doAction, setFlag: setFlag, fix: fix, undo: undo, reset: reset, toggleKeyTag: toggleKeyTag,
    renderToolbar: renderToolbar, applyLayout: applyLayout, mapClick: mapClick, mapTip: mapTip, showWhere: showWhere, showPlace: showPlace,
    openSequencer: openSequencer, meaningful: function (a) { return meaningful(a); }, get prefs() { return P.prefs; },
    get state() { return P.state; }, get evaluation() { return P.ev; }, get changes() { return P.changes; },
  };
})();
