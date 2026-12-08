/*
 * World Generator — the Sequencer, in a sheet that slides up under the map (the map shrinks and stays in view).
 *
 * The Narrative Sim's sequencer (packages/narrative-sim/src/clientLogic.ts: seqBuildTree, seqChildren, seqLayout …,
 * shipped unchanged in /ui/engine.js) walks this world's cause → effect graph (worldPlay.ts → worldSequenceGraph):
 * "What can happen next" from a thing, or "What leads here". Each box carries its live status from ▶ What can I do now
 * (can do now · one step away · blocked · done · hidden now); the footer shows the selected box with what it needs
 * (every missing piece is a button) and ▶ Do it — the map behind re-evaluates at once and the popup stays open.
 *
 * window.WGSeq = { open(rootKey), close(), refresh(), isOpen() }
 */
(function () {
  'use strict';
  var E = window.StageEngine;
  var SEQ = { W: 250, H: 92, COL: 58, GAP: 12, LIMIT: 8 };
  var REL = { opens: 'opens', unlocks: 'unlocks', then: 'then', 'also fires': 'also fires', blocks: 'blocks', remembers: 'remembers', here: 'can do here', 'can say': 'can say' };
  var REL_BACK = { sets: 'sets', 'any of · sets': 'one way · sets', needs: 'needs — nothing sets it', 'blocked if set': 'must NOT be set', here: 'is at', 'can say': 'when you talk to', after: 'after', 'on interaction': 'interact here' };
  var STATUS = { available: 'Can do now', one_away: 'One step away', blocked: 'Blocked', done: 'Done', hidden: 'Hidden now', now: 'Says this now' };
  var KEY = 'worldGen.sequencer';

  var Q = { open: false, roots: [], idx: -1, dir: 'next', expanded: new Set(), more: new Set(), selected: null };
  var N = null;
  var nKey = '';
  try {
    var saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (saved) Object.assign(Q, { roots: saved.roots || [], idx: saved.idx == null ? -1 : saved.idx, dir: saved.dir === 'back' ? 'back' : 'next', expanded: new Set(saved.expanded || []), more: new Set(saved.more || []) });
  } catch (e) { /* ignore */ }
  function save() {
    try { sessionStorage.setItem(KEY, JSON.stringify({ roots: Q.roots, idx: Q.idx, dir: Q.dir, expanded: Array.from(Q.expanded), more: Array.from(Q.more) })); } catch (e) { /* ignore */ }
  }

  function WG() { return window.WG; }
  function P() { return window.WGPlay; }
  function el(tag, cls, text) { return WG().el(tag, cls, text); }
  function btn(text, cls, fn, title) { return WG().btn(text, cls, fn, title); }

  /** The world's sequence graph, indexed the way the narrative sequencer expects ({ graph, nodeById }). */
  function graph() {
    var W = WG().state;
    var k = W.world ? W.world.seed + '|' + W.world.rulesHash + '|' + (W.world.contentHash || '') : '';
    if (!N || nKey !== k) {
      var g = E.worldSequenceGraph(W.world, W.ctx);
      N = { graph: g, nodeById: new Map(g.nodes.map(function (n) { return [n.id, n]; })) };
      nKey = k;
    }
    return N;
  }
  function opts() { return { dir: Q.dir, expanded: Q.expanded, more: Q.more, limit: SEQ.LIMIT }; }

  function autoExpand(key) {
    var tree = E.seqBuildTree(graph(), key, opts());
    var second = tree.children.reduce(function (n, c) { return n + Math.min(c.kidCount, SEQ.LIMIT); }, 0);
    if (tree.children.length + second <= 14) tree.children.forEach(function (c) { if (c.kidCount) Q.expanded.add(c.pathKey); });
  }

  function open(key, dir) {
    if (!WG().state.world) return;
    if (key) {
      if (Q.roots[Q.idx] !== key) { Q.roots = Q.roots.slice(0, Q.idx + 1).concat([key]).slice(-20); Q.idx = Q.roots.length - 1; }
      Q.selected = null;
      if (dir) Q.dir = dir;
      Q.expanded = new Set();
      Q.more = new Set();
      autoExpand(key);
    }
    Q.open = true;
    save();
    draw(true);
  }
  function close() { Q.open = false; save(); draw(true); }
  function go(i) { Q.idx = i; Q.selected = null; Q.expanded = new Set(); Q.more = new Set(); autoExpand(Q.roots[i]); save(); draw(true); }
  function setDir(d) { Q.dir = d; Q.selected = null; Q.expanded = new Set(); Q.more = new Set(); autoExpand(Q.roots[Q.idx]); save(); draw(true); }
  function toggle(pathKey) {
    if (Q.expanded.has(pathKey)) Array.from(Q.expanded).forEach(function (k) { if (k === pathKey || k.indexOf(pathKey + '>') === 0) Q.expanded.delete(k); });
    else Q.expanded.add(pathKey);
    save();
    draw();
  }
  function level(more) {
    var tree = E.seqBuildTree(graph(), Q.roots[Q.idx], opts());
    var L = E.seqLayout(tree, Q.dir === 'back', SEQ);
    if (more) { var xs = E.seqOpenable(L); if (!xs.length) return; xs.forEach(function (n) { Q.expanded.add(n.pathKey); }); }
    else Q.expanded = new Set();
    save();
    draw();
  }

  // ------------------------------------------------------------------ what a box says

  function actionOf(ref) {
    if (ref.t !== 'g') return null;
    var n = graph().nodeById.get(ref.id);
    if (!n) return null;
    var id = n.kind === 'action' ? n.actionId : n.kind === 'line' ? n.actionId : null;
    return id ? P().evaluation.actions.find(function (a) { return a.id === id; }) || null : null;
  }

  /** { cat, icon, title, sub, status, needs: [req], node, action, line } for a tree reference. */
  function info(ref) {
    var ev = P().evaluation;
    var st = P().state;
    var out = { cat: 'memory', icon: '⚑', title: ref.id, sub: '', status: null, needs: [], node: null, action: null, line: null };
    if (ref.t === 'flag') {
      out.title = ref.id.indexOf('key:') === 0 ? 'Key tag ' + ref.id.slice(4) : ref.id;
      out.icon = ref.id.indexOf('key:') === 0 ? '🔑' : '⚑';
      out.sub = ref.missing ? 'nothing in this world sets it' : ref.neg ? 'blocks this once set' : 'remembered — nothing here reads it yet';
      out.status = flagOn(ref.id) ? 'done' : null;
      return out;
    }
    var n = graph().nodeById.get(ref.id);
    out.node = n;
    if (!n) return out;
    if (n.kind === 'action') {
      var a = ev.actions.find(function (x) { return x.id === n.actionId; });
      out.action = a;
      out.icon = a ? a.icon : n.icon;
      out.title = a ? a.label : n.label;
      out.sub = a ? ((a.place && a.place.label) || '') : '';
      out.cat = !a ? 'memory' : a.kind === 'talk' ? 'people' : a.kind === 'pickup_key' || a.kind === 'clear_obstacle' ? 'item' : a.source === 'quest' ? 'goal' : 'place';
      out.status = a ? a.status : null;
      if (a && (a.status === 'one_away' || a.status === 'blocked')) out.needs = a.missing.slice();
      if (a && a.status === 'hidden') out.needs = (a.presence.flags || []).filter(function (f) { return !st.flags[f]; }).map(function (f) { return { kind: 'flag', id: f }; }).concat((a.presence.notFlags || []).filter(function (f) { return st.flags[f]; }).map(function (f) { return { kind: 'notFlag', id: f }; }));
      return out;
    }
    if (n.kind === 'line') {
      var ta = ev.actions.find(function (x) { return x.id === n.actionId; });
      out.action = ta;
      out.cat = 'people';
      out.icon = '💬';
      var who = ta ? ta.label.replace(/^Talk to /, '') : n.npcId;
      out.title = '“' + n.label + '”';
      out.sub = who.split(/[ ,]/)[0] + ' · ' + ['', 'personal history', 'trait / item', 'local crisis'][n.tier] + ' · ' + n.entryId + (n.epochId ? ' · ' + n.epochId : '');
      var entry = ta && ta.line ? ta.line.entries.find(function (e) { return e.entryId === n.entryId && e.tier === n.tier; }) : null;
      out.line = entry;
      if (entry) {
        var missing = entry.cond.filter(function (c) { return !c.ok; });
        out.needs = missing.map(condReq);
        out.status = entry.selected ? (ta.status === 'available' || ta.status === 'done' ? 'now' : ta.status) : entry.matched ? 'done' : missing.length === 1 ? 'one_away' : 'blocked';
      }
      return out;
    }
    if (n.kind === 'flag') {
      out.title = n.keyTag ? 'Key tag ' + n.keyTag : n.label;
      out.icon = n.keyTag ? '🔑' : '⚑';
      out.cat = n.keyTag ? 'item' : 'memory';
      out.status = flagOn(n.label) ? 'done' : null;
      out.sub = n.keyTag ? (st.keyTags.indexOf(n.keyTag) >= 0 ? 'carried' : 'not carried') : flagOn(n.label) ? 'true' : 'not set';
      return out;
    }
    if (n.kind === 'questStep') {
      out.cat = 'goal';
      out.icon = '📜';
      out.title = n.label;
      out.sub = n.description || '';
      var q = ev.quests.find(function (x) { return x.id === n.questId; });
      var step = q ? q.steps.find(function (x) { return x.index === n.stepIndex; }) : null;
      out.status = step && step.done ? 'done' : null;
      return out;
    }
    if (n.kind === 'place') {
      out.cat = 'place';
      out.icon = n.townGateId ? '🏘' : '▭';
      out.title = n.townGateId ? n.label : 'Room ' + n.zoneId;
      out.sub = n.townGateId ? 'town · gate in ' + n.zoneId : 'room';
      out.status = ev.reach[n.zoneId] ? null : 'blocked';
      return out;
    }
    out.title = n.label || n.id;
    return out;
  }

  function flagOn(id) {
    var st = P().state;
    if (id.indexOf('key:') === 0) return st.keyTags.indexOf(id.slice(4)) >= 0;
    return !!st.flags[id];
  }
  function condReq(c) {
    if (c.kind === 'loop') return { kind: 'loop', min: c.min };
    if (c.kind === 'trait') return { kind: 'trait', anyOf: c.anyOf };
    if (c.kind === 'epoch') return { kind: 'epoch', id: c.id };
    return { kind: c.kind, id: c.id };
  }
  function reqChip(r, small) {
    var b = btn('✗ ' + E.playRequirementText(r), 'mchip' + (small ? ' sm' : ''), function (ev) { ev.stopPropagation(); P().fix(r); }, 'Click: make it true by hand and re-evaluate');
    return b;
  }

  // ------------------------------------------------------------------ drawing

  var els = { boxes: new Map(), paths: new Map() };

  function draw(rebuild) {
    var host = document.getElementById('sequencer');
    if (!host) return;
    var was = document.body.classList.contains('seq-open');
    document.body.classList.toggle('seq-open', Q.open);
    host.classList.toggle('open', Q.open);
    if (was !== Q.open) requestAnimationFrame(function () { WG().redraw(); });
    if (!Q.open) { host.innerHTML = ''; els.boxes.clear(); els.paths.clear(); return; }
    place(host);
    if (!P() || !P().evaluation) return;
    var key = Q.roots[Q.idx];
    var panel = host.querySelector('.seq-panel');
    if (rebuild || !panel) {
      host.innerHTML = '';
      els.boxes.clear();
      els.paths.clear();
      panel = el('div', 'seq-panel');
      var head = el('div', 'seq-head');
      head.appendChild(el('b', 'seq-title', '⤳ Sequencer'));
      var crumbs = el('div', 'seq-crumbs');
      Q.roots.slice(Math.max(0, Q.idx - 3), Q.idx + 1).forEach(function (k, j, arr) {
        var at = Q.idx - (arr.length - 1) + j;
        var inf = info(E.seqRootRef(k));
        crumbs.appendChild(btn(inf.icon + ' ' + clip(inf.title, 26), 'crumb' + (at === Q.idx ? ' now' : ''), function () { go(at); }, inf.title));
      });
      head.appendChild(crumbs);
      var seg = el('span', 'seg seq-dir');
      var nb = btn('What can happen next →', 'seg-btn' + (Q.dir === 'next' ? ' on' : ''), function () { setDir('next'); });
      nb.dataset.dir = 'next';
      var bb = btn('← What leads here', 'seg-btn' + (Q.dir === 'back' ? ' on' : ''), function () { setDir('back'); });
      bb.dataset.dir = 'back';
      seg.appendChild(nb);
      seg.appendChild(bb);
      head.appendChild(seg);
      var more = btn('More', 'ghost small', function () { level(true); }, 'One more step everywhere');
      more.dataset.more = '1';
      head.appendChild(more);
      head.appendChild(btn('Less', 'ghost small', function () { level(false); }, 'Back to the first step'));
      var x = btn('✕', 'ghost small', close, 'Close (Esc) — back to the map');
      x.id = 'seqClose';
      head.appendChild(x);
      panel.appendChild(head);
      var scroll = el('div', 'seq-scroll');
      scroll.appendChild(el('div', 'seq-endbanner'));
      var canvas = el('div', 'seq-canvas');
      canvas.appendChild(svgEl('svg', { class: 'seq-lines' }));
      scroll.appendChild(canvas);
      panel.appendChild(scroll);
      var foot = el('div', 'seq-foot');
      foot.id = 'seqFoot';
      panel.appendChild(foot);
      host.appendChild(panel);
    }
    if (!key) return;
    var back = Q.dir === 'back';
    var tree = E.seqBuildTree(graph(), key, opts());
    var L = E.seqLayout(tree, back, SEQ);
    var openable = E.seqOpenable(L);
    var mb = panel.querySelector('[data-more]');
    if (mb) { mb.disabled = !openable.length; mb.textContent = openable.length ? 'More' : back ? 'Start reached' : 'End of sequence'; }
    var banner = panel.querySelector('.seq-endbanner');
    banner.textContent = !openable.length ? (back ? '✓ Start reached: every branch goes back as far as it can (marked “start”).' : '✓ End of sequence: every branch has played out (marked “end”).') : '';
    banner.classList.toggle('show', !openable.length);
    var canvas2 = panel.querySelector('.seq-canvas');
    canvas2.classList.toggle('back', back);
    var svg = canvas2.querySelector('svg.seq-lines');
    canvas2.style.width = L.width + 'px';
    canvas2.style.height = L.height + 'px';
    svg.setAttribute('width', L.width);
    svg.setAttribute('height', L.height);
    var onPath = new Set();
    if (Q.selected) { var parts = Q.selected.split('>'); for (var i = 1; i <= parts.length; i++) onPath.add(parts.slice(0, i).join('>')); }
    var byKey = new Map(L.all.map(function (n) { return [n.pathKey, n]; }));
    var seen = new Set();
    L.all.forEach(function (n) {
      seen.add(n.pathKey);
      var inf = info(n.ref);
      var box = els.boxes.get(n.pathKey);
      if (!box) { box = el('div'); canvas2.appendChild(box); els.boxes.set(n.pathKey, box); }
      box.className = 'seq-box ' + (inf.cat || '') + (inf.status ? ' s-' + inf.status : '') + (n.depth === 0 ? ' root' : '') + (Q.selected === n.pathKey ? ' sel' : '') + (Q.selected && !onPath.has(n.pathKey) ? ' dim' : '');
      box.dataset.key = n.pathKey;
      box.dataset.ref = n.ref.t === 'g' ? n.ref.id : n.ref.t + ':' + n.ref.id;
      box.innerHTML = '';
      box.onclick = function () { Q.selected = Q.selected === n.pathKey ? null : n.pathKey; save(); draw(); };
      var rel = n.depth === 0 ? el('div', 'via', 'starting point') : relPhrase(n, back);
      if (rel) box.appendChild(rel);
      var ttl = el('div', 'ttl');
      ttl.appendChild(el('span', 'ic', inf.icon));
      var lbl = el('span', 'lbl', inf.title);
      lbl.title = inf.title;
      ttl.appendChild(lbl);
      box.appendChild(ttl);
      if (inf.status) box.appendChild(el('span', 'st seq-st st-' + (inf.status === 'now' ? 'available' : inf.status), inf.status === 'done' ? '✓ done' : STATUS[inf.status] || inf.status));
      if (inf.sub) { var sb = el('div', 'sb', inf.sub); sb.title = inf.sub; box.appendChild(sb); }
      // what it still needs, beyond the link that brought us here
      var viaClear = n.via.some(function (f) { return f.indexOf('world:cleared:') === 0; });
      var needs = inf.needs.filter(function (r) { return !((r.kind === 'flag' && n.via.indexOf(r.id) >= 0) || (r.kind === 'keyTag' && n.via.indexOf('key:' + r.id) >= 0) || (r.kind === 'reach' && viaClear)); });
      if (needs.length && !back) {
        var nd = el('div', 'nd');
        nd.appendChild(el('span', 'faint', n.depth ? 'also needs' : 'needs'));
        needs.slice(0, 3).forEach(function (r) { nd.appendChild(reqChip(r, true)); });
        box.appendChild(nd);
      }
      if (n.cycle) box.appendChild(el('div', 'sb', '↻ already earlier in this chain'));
      if (n.kidCount && !n.cycle && n.depth > 0) {
        var tg = btn(n.children.length ? '−' : '+' + n.kidCount, 'seq-toggle' + (back ? ' left' : ''), function (ev) { ev.stopPropagation(); toggle(n.pathKey); }, n.children.length ? 'Hide' : back ? 'Show what leads here' : 'Show what follows');
        box.appendChild(tg);
      }
      if (!n.kidCount && !n.cycle) box.appendChild(el('span', 'seq-cap' + (back ? ' left' : '') + (n.ref.missing ? ' bad' : ''), n.ref.missing ? 'never' : back ? 'start' : 'end'));
      box.style.transform = 'translate(' + n.x + 'px,' + n.y + 'px)';
      if (n.more) {
        var mk = n.pathKey + '#more';
        seen.add(mk);
        var mbtn = els.boxes.get(mk);
        if (!mbtn) { mbtn = el('button', 'ghost small seq-more'); mbtn.type = 'button'; canvas2.appendChild(mbtn); els.boxes.set(mk, mbtn); }
        mbtn.textContent = '+' + n.more + ' more';
        mbtn.onclick = function (ev) { ev.stopPropagation(); Q.more.add(n.pathKey); save(); draw(); };
        mbtn.style.transform = 'translate(' + (back ? n.x - SEQ.W - SEQ.COL : n.x + SEQ.W + SEQ.COL) + 'px,' + n.moreY + 'px)';
      }
    });
    Array.from(els.boxes.keys()).forEach(function (k) { if (!seen.has(k)) { els.boxes.get(k).remove(); els.boxes.delete(k); } });
    var seenP = new Set();
    L.all.forEach(function (n) {
      if (!n.depth) return;
      var parent = byKey.get(n.pathKey.slice(0, n.pathKey.lastIndexOf('>')));
      if (!parent) return;
      var x1 = back ? n.x + SEQ.W : parent.x + SEQ.W, y1 = back ? n.y + SEQ.H / 2 : parent.y + SEQ.H / 2;
      var x2 = back ? parent.x : n.x, y2 = back ? parent.y + SEQ.H / 2 : n.y + SEQ.H / 2, mx = (x1 + x2) / 2;
      var d = 'M' + x1 + ',' + y1 + ' C' + mx + ',' + y1 + ' ' + mx + ',' + y2 + ' ' + x2 + ',' + y2;
      var p = els.paths.get(n.pathKey);
      if (!p) { p = svgEl('path', {}); svg.appendChild(p); els.paths.set(n.pathKey, p); }
      p.setAttribute('d', d);
      p.setAttribute('class', (n.rel === 'blocks' || n.rel === 'blocked if set' ? 'neg ' : '') + (Q.selected ? (onPath.has(n.pathKey) ? 'on' : 'dim') : ''));
      seenP.add(n.pathKey);
    });
    Array.from(els.paths.keys()).forEach(function (k) { if (!seenP.has(k)) { els.paths.get(k).remove(); els.paths.delete(k); } });
    var scroller = panel.querySelector('.seq-scroll');
    if (rebuild) {
      scroller.scrollLeft = back ? scroller.scrollWidth : 0;
      scroller.scrollTop = Math.max(0, tree.y + SEQ.H / 2 - scroller.clientHeight / 2);
    }
    footer(panel.querySelector('.seq-foot'), Q.selected && byKey.get(Q.selected) ? byKey.get(Q.selected) : tree, tree);
  }

  /** The sheet covers the centre column under the (shrunken) map. */
  function place(host) {
    var center = document.getElementById('worldCenter');
    var view = center ? center.querySelector('.wg-view') : null;
    if (!center || !view) return;
    var rc = center.getBoundingClientRect();
    var rv = view.getBoundingClientRect();
    host.style.left = rc.left + 'px';
    host.style.width = rc.width + 'px';
    host.style.top = Math.round(rv.bottom + 6) + 'px';
    host.style.bottom = '10px';
  }
  window.addEventListener('resize', function () { var h = document.getElementById('sequencer'); if (Q.open && h) place(h); });

  function relPhrase(n, back) {
    if (!n.rel) return null;
    var words = (back ? REL_BACK[n.rel] : REL[n.rel]) || n.rel;
    var d = el('div', 'via' + (n.rel === 'blocks' || n.rel === 'blocked if set' ? ' neg' : ''));
    d.appendChild(el('span', null, words));
    if (n.via.length) {
      if (!back) d.appendChild(el('span', 'faint', 'via'));
      n.via.forEach(function (f) { d.appendChild(el('span', 'via-flag', (f.indexOf('key:') === 0 ? '🔑 ' + f.slice(4) : '⚑ ' + f))); });
    }
    d.title = words + (n.via.length ? ' via ' + n.via.join(', ') : '');
    return d;
  }

  /** The selected box (or the root): what it is, what it needs (buttons), and what you can do with it. */
  function footer(foot, n, tree) {
    foot.innerHTML = '';
    var inf = info(n.ref);
    var left = el('div', 'seq-foot-main');
    var head = el('div', 'seq-foot-title');
    head.appendChild(el('span', 'ic', inf.icon));
    head.appendChild(el('b', null, inf.title));
    if (inf.status) head.appendChild(el('span', 'st st-' + (inf.status === 'now' ? 'available' : inf.status), STATUS[inf.status] || inf.status));
    if (n !== tree) head.appendChild(el('span', 'faint', (n.pathKey.split('>').length - 1) + ' step(s) ' + (Q.dir === 'next' ? 'after' : 'before') + ' the start'));
    left.appendChild(head);
    var a = inf.action;
    if (inf.line) left.appendChild(el('div', 'said', '“' + inf.line.lines.join(' ') + '”'));
    else if (a && a.detail && !a.line) left.appendChild(el('div', 'muted seq-detail', a.detail));
    else if (a && a.line) left.appendChild(el('div', 'said', 'Says now: “' + a.line.lines.join(' ') + '”'));
    var reqs = el('div', 'seq-reqs');
    var shown = inf.line ? inf.needs : a ? (a.status === 'hidden' ? inf.needs : a.missing) : [];
    shown.forEach(function (r) { reqs.appendChild(reqChip(r)); });
    if (a && a.gives) {
      (a.gives.keyTags || []).forEach(function (k) { reqs.appendChild(el('span', 'gchip key', '🔑 ' + k)); });
      (a.gives.flags || []).forEach(function (f) { reqs.appendChild(el('span', 'gchip', '+ ' + f)); });
    }
    if (reqs.children.length) left.appendChild(reqs);
    foot.appendChild(left);
    var acts = el('div', 'seq-foot-acts');
    if (a) {
      if (a.status === 'available' || (a.status === 'done' && !a.oneShot)) {
        var d = btn('▶ Do it', 'do big', function () { P().doAction(a.id); }, 'Do it — everything re-evaluates');
        d.id = 'seqDo';
        acts.appendChild(d);
      } else if (a.status !== 'done') {
        var f = btn('Do it anyway', 'ghost', function () { P().doAction(a.id, true); }, 'Force it: ignore what is missing, to see what it would open');
        f.id = 'seqForce';
        acts.appendChild(f);
      }
      acts.appendChild(btn('📍 Show', 'ghost small', function () { P().showWhere(a); }, 'Close and show where it is (map or town)'));
    }
    if (!a && n.ref.t === 'flag' || (inf.node && inf.node.kind === 'flag')) {
      var fid = n.ref.t === 'flag' ? n.ref.id : inf.node.label;
      var on = flagOn(fid);
      var tb = btn(on ? 'Clear it' : fid.indexOf('key:') === 0 ? 'Give the key tag' : 'Set it true', on ? 'ghost small' : 'do', function () {
        if (fid.indexOf('key:') === 0) P().toggleKeyTag(fid.slice(4));
        else P().setFlag(fid, !on);
      });
      tb.id = 'seqFlag';
      acts.appendChild(tb);
    }
    if (inf.node && inf.node.kind === 'place') acts.appendChild(btn('📍 Show', 'ghost small', function () { P().showPlace(inf.node); }));
    if (n !== tree) {
      var rk = n.ref.t === 'g' ? 'node:' + n.ref.id : null;
      if (rk) acts.appendChild(btn('⤳ Sequence from here', 'ghost small', function () { open(rk); }));
    }
    foot.appendChild(acts);
  }

  function svgEl(tag, attrs) {
    var e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }
  function clip(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && Q.open) close(); });

  window.WGSeq = {
    open: open, close: close, refresh: function () { if (Q.open) draw(); }, isOpen: function () { return Q.open; },
    reset: function () { N = null; }, state: Q, info: info,
  };
})();
