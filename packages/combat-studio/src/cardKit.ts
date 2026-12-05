/**
 * Shared card renderer for the Combat Studio (Interactive Battle + Balancer & Forge).
 *
 * Cards look the same everywhere: a coloured frame (left hand red, right hand
 * green, one-off yellow, utility orange) with a title banner, sequence bands
 * on the left/right (Phosphor icons) and a dark face with role, effects, tags
 * and cooldown. Cards need a `grammar` (CombatEngine.describeSequenceGrammar).
 *
 * Exposes `window.CardKit`. Written without template-literal syntax so it can
 * be embedded via String.raw; requires `window.PHOSPHOR_ICONS` (optional).
 */

export const CARD_KIT_CSS = String.raw`
  /* Card palette: left hand = red, right hand = green, one-off = yellow, utility = orange. */
  .ar-red    { --c: #dc2626; --c-dark: #7f1d1d; --ink: #fff7f7; }
  .ar-green  { --c: #16a34a; --c-dark: #14532d; --ink: #f0fdf4; }
  .ar-yellow { --c: #eab308; --c-dark: #713f12; --ink: #1c1917; }
  .ar-orange { --c: #f97316; --c-dark: #7c2d12; --ink: #1c1917; }
  .ar-slate  { --c: #475569; --c-dark: #1e293b; --ink: #f1f5f9; } /* not in the current loadout (Forge) */
  .ar-crimson { --c: #9f1239; --c-dark: #4c0519; --ink: #ffe4e6; } /* enemy cards */
  .ar-curse  { --c: #6b21a8; --c-dark: #2e1065; --ink: #f5d0fe; } /* curses */
  .ar-card.ar-curse { box-shadow: 0 0 0 1px #c084fc, 0 0 14px rgba(168, 85, 247, .55), 0 3px 8px rgba(0,0,0,.45); }
  .ar-card.ar-micro { zoom: .42; }
  .ar-card.ar-micro:hover { transform: none; }
  .ar-facedown { box-sizing: border-box; border-radius: 10px; border: 3px solid #9f1239; background: repeating-linear-gradient(45deg, #2a0a14 0 8px, #3b0d1c 8px 16px); display: grid; place-items: center; color: #fda4af; font-weight: 900; }
  .ar-icon { display: inline-flex; width: 1em; height: 1em; line-height: 1; align-items: center; justify-content: center; }
  .ar-icon svg { width: 100%; height: 100%; display: block; }
  /* Card: coloured frame = title banner on top + icon bands on the left/right around a dark face. */
  .ar-card { position: relative; display: flex; flex-direction: column; width: 136px; height: 192px; box-sizing: border-box; border-radius: 10px; background: var(--c); padding: 0 0 5px; cursor: pointer; user-select: none; box-shadow: 0 3px 8px rgba(0,0,0,.45), inset 0 0 0 1px rgba(255,255,255,.12); transition: transform .12s ease, box-shadow .12s ease; }
  .ar-card:hover { transform: translateY(-3px); box-shadow: 0 8px 16px rgba(0,0,0,.55), 0 0 0 2px var(--c), inset 0 0 0 1px rgba(255,255,255,.25); }
  .ar-card.ar-cooling { filter: saturate(.35) brightness(.75); }
  .ar-card.ar-locked { cursor: not-allowed; }
  .ar-card.ar-locked:hover { transform: none; box-shadow: 0 3px 8px rgba(0,0,0,.45); }
  .ar-lock-label { position: absolute; left: 50%; top: 54%; z-index: 3; transform: translate(-50%, -50%) rotate(-8deg); padding: 3px 9px; border-radius: 4px; background: rgba(12, 74, 110, .95); color: #e0f2fe; border: 1px solid #7dd3fc; font-size: 11px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; white-space: nowrap; box-shadow: 0 2px 8px rgba(0,0,0,.6); pointer-events: none; }
  .ar-lock-label.used { background: rgba(39, 39, 42, .95); color: #e4e4e7; border-color: #a1a1aa; }
  .ar-card.ar-cd-broken { box-shadow: 0 0 0 2px #67e8f9, 0 0 16px rgba(103, 232, 249, .6); }
  .ar-card.ar-nope { animation: ar-nope .3s linear; }
  @keyframes ar-nope { 0%,100% { translate: 0; } 25% { translate: -5px; } 75% { translate: 5px; } }
  .ar-card.ar-cracking { animation: ar-crack .16s linear; }
  @keyframes ar-crack { 0% { filter: brightness(1); translate: 0; } 50% { filter: brightness(2.2); translate: -2px 1px; } 100% { filter: brightness(1.4); translate: 2px -1px; } }
  .ar-card.ar-landed { animation: ar-landed .45s ease-out; }
  @keyframes ar-landed { 0% { box-shadow: 0 0 0 4px #fde047, 0 0 22px #fde047; } 100% { box-shadow: 0 3px 8px rgba(0,0,0,.45); } }
  .ar-banner { position: relative; margin: 5px 5px 4px; padding: 5px 6px; border-radius: 6px 6px 3px 3px; background: var(--c-dark); color: #fff; text-align: center; font-weight: 800; font-size: 12px; line-height: 1.15; letter-spacing: .02em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; box-shadow: inset 0 -2px 0 rgba(0,0,0,.25); }
  .ar-card-body { flex: 1; min-height: 0; display: grid; grid-template-columns: 21px 1fr 21px; }
  .ar-band { display: grid; grid-template-rows: 1fr auto 1fr; justify-items: center; color: var(--ink); font-size: 17px; }
  .ar-band > .ar-band-main { grid-row: 2; }
  .ar-band > .ar-band-sub { grid-row: 3; align-self: start; margin-top: 6px; font-size: 14px; }
  .ar-face { min-width: 0; min-height: 0; overflow: hidden; background: linear-gradient(180deg, #111827, #0b1220); border-radius: 5px; padding: 6px 7px; display: flex; flex-direction: column; gap: 5px; box-shadow: inset 0 1px 3px rgba(0,0,0,.6); }
  .ar-role { align-self: center; font-size: 9px; font-weight: 700; padding: 1px 6px; border-radius: 999px; background: #1f2937; color: #cbd5e1; text-transform: uppercase; letter-spacing: .08em; }
  .ar-card-fx { color: #e5e7eb; font-size: 11.5px; line-height: 1.3; text-align: center; flex: 1; min-height: 0; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 5; -webkit-box-orient: vertical; }
  .ar-card-tags { color: #64748b; font-size: 10px; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ar-card-foot { display: flex; justify-content: space-between; align-items: center; font-size: 11px; min-height: 14px; }
  .ar-cd { display: inline-flex; align-items: center; gap: 3px; color: #7dd3fc; font-weight: 700; }
  .ar-cd .ar-icon { font-size: 13px; }
  .ar-cd-state { color: #fbbf24; font-size: 10px; font-weight: 700; }
  .ar-lock-label small { display: block; font-size: 9px; font-weight: 700; letter-spacing: .04em; opacity: .85; text-transform: none; }
  .ar-lock-label.queued { background: rgba(113, 63, 18, .95); color: #fef3c7; border-color: #fbbf24; }
  /* Compact card for lists/timelines (same design, scaled down). */
  .ar-card.ar-mini { zoom: .62; }
  .ar-card.ar-mini:hover { transform: none; }
  .ar-pg-tag { position: absolute; top: -6px; left: 50%; transform: translateX(-50%); z-index: 2; padding: 0 6px; border-radius: 999px; background: #a855f7; color: #fff; font-size: 9px; font-weight: 800; letter-spacing: .06em; box-shadow: 0 0 0 2px #0c1017; }
`;

export const CARD_KIT_SCRIPT = String.raw`
(function () {
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }

  // ---------- icons (Phosphor, inlined by the server) ----------
  var ICONS = window.PHOSPHOR_ICONS || {};
  var ICON_FALLBACK = { 'prohibit': '⊘', 'caret-left': '‹', 'caret-right': '›', 'caret-double-left': '«', 'lightning': 'ϟ', 'thermometer-cold': '❄', 'crosshair': '◎', 'dice-five': '⚄', 'skull': '☠', 'lock': '🔒', 'arrow-fat-right': '➜', 'hourglass': '⧗' };
  function icon(name, cls) {
    var span = el('span', 'ar-icon ph-' + name + (cls ? ' ' + cls : ''));
    if (ICONS[name]) span.innerHTML = ICONS[name];
    else span.textContent = ICON_FALLBACK[name] || '•';
    return span;
  }

  /**
   * Left hand = red, right hand = green; otherwise yellow for one-offs, orange for other utility cards.
   * side 'none' = not in the current loadout (neutral slate).
   */
  function colorClass(card, side) {
    if (side === 'left') return 'ar-red';
    if (side === 'right') return 'ar-green';
    if (side === 'none') return 'ar-slate';
    if (side === 'enemy') return 'ar-crimson';
    if (side === 'curse') return 'ar-curse';
    var g = card && card.grammar;
    return g && g.oneOff ? 'ar-yellow' : 'ar-orange';
  }

  function describeNextCard(card) {
    var nc = card.sequence && card.sequence.nextCard;
    if (!nc) return '';
    var n = [];
    if (nc.damageAdd) n.push('+' + nc.damageAdd + ' dmg');
    if (nc.damageMult) n.push('x' + nc.damageMult + ' dmg');
    if (nc.blockAdd) n.push('+' + nc.blockAdd + ' block');
    if (nc.repeatCount) n.push('plays ' + nc.repeatCount + 'x');
    if (nc.makesNextCardNonBreaking) n.push('ignores chain rules');
    if (nc.label) n.push(nc.label);
    var known = ['damageAdd', 'damageMult', 'blockAdd', 'repeatCount', 'makesNextCardNonBreaking', 'label'];
    Object.keys(nc).forEach(function (k) {
      if (known.indexOf(k) < 0 && n.length === 0) n.push(k.replace(/([A-Z])/g, ' $1').toLowerCase());
    });
    return n.join(', ');
  }
  /** Effects used in sequence play: sequence.effects when the card defines them, else effects. */
  function playEffects(card) {
    var se = card.sequence && card.sequence.effects;
    return Array.isArray(se) ? se : (card.effects || []);
  }
  function describeEffects(card) {
    var parts = [];
    playEffects(card).forEach(function (e) {
      var v = e.value, rep = e.repeat && e.repeat > 1 ? ' x' + e.repeat : '';
      var all = e.target === 'AllEnemies' ? ' (all)' : e.target === 'RandomEnemy' ? ' (random)' : '';
      var self = e.target === 'Self';
      if (e.type === 'Damage') parts.push((e.valueSource === 'currentBlock' ? 'Dmg = block' + (v ? ' +' + v : '') : v + ' dmg') + rep + all + (self ? ' to you' : ''));
      else if (e.type === 'Block') parts.push(v + ' block');
      else if (e.type === 'Heal') parts.push('Heal ' + v);
      else if (e.type === 'ApplyStatus') parts.push((e.statusId || 'status') + ' ' + v);
      else if (e.type === 'StaggerDamage') parts.push('Stagger ' + v + all);
      else if (e.type === 'Cleanse') parts.push('Cleanse');
      else if (e.type === 'AddCard') parts.push((e.to === 'self' ? 'Gain ' : 'Curse: ') + (e.cardId || 'card'));
      else parts.push(e.type + (v ? ' ' + v : ''));
    });
    var next = describeNextCard(card);
    if (next) parts.push('Next: ' + next);
    return parts.length ? parts.join(' · ') : (card.description || 'No direct effect');
  }

  /** Short, card-sized wording for engine rejection reasons (full text stays in tooltips). */
  function shortReason(r) {
    if (!r) return 'Not allowed';
    if (/cannot start a sequence/.test(r)) return "Can't start a chain";
    if (/Finisher already ended/.test(r)) return 'After a Finisher';
    var ended = r.match(/^(.*) ended this sequence$/);
    if (ended) return 'After ' + ended[1];
    if (/^No free slot/.test(r)) return 'No free slot';
    if (/^Sealed: (\w+)/.test(r)) return 'Sealed: ' + r.match(/^Sealed: (\w+)/)[1];
    if (/^No repeats/.test(r)) return 'No repeats';
    if (/closed the sequence chain/.test(r)) return 'Chain already closed';
    var m = r.match(/one of tags: (.*)$/);
    if (m) return 'Needs ' + m[1] + ' before';
    if (/cooldown/i.test(r)) return 'Cooling down';
    if (/consumed/i.test(r)) return 'Used up';
    if (/not in loadout/i.test(r)) return 'Not equipped';
    if (/Max plays/i.test(r)) return 'Max plays reached';
    if (/Battle already over/.test(r)) return 'Battle over';
    return r;
  }

  function leftBand(card) {
    var g = card.grammar, band = el('div', 'ar-band ar-band-l'), name, tip;
    if (g.before === 'prohibit') { name = 'prohibit'; tip = g.role + ': starts a sequence, nothing can come before it'; }
    else if (g.before === 'double') { name = 'caret-double-left'; tip = 'Breaks sequence: can be played after any card, even a Finisher'; }
    else {
      name = 'caret-left';
      tip = 'Can follow a previous card' + (g.followTags && g.followTags.length ? ' (needs one of: ' + g.followTags.join(', ') + ')' : '') +
        (g.canStartChain ? '' : '. Cannot start a sequence');
    }
    band.title = tip;
    band.appendChild(icon(name, 'ar-band-main'));
    return band;
  }
  function rightBand(card) {
    var g = card.grammar, band = el('div', 'ar-band ar-band-r');
    var tips = [];
    if (g.after === 'prohibit') { band.appendChild(icon('prohibit', 'ar-band-main')); tips.push(g.role + ': ends the sequence, nothing can follow it (except « cards)'); }
    else { band.appendChild(icon('caret-right', 'ar-band-main')); tips.push('A card can follow this one'); }
    if (g.modifiesNext) {
      band.appendChild(icon('lightning', 'ar-band-sub'));
      tips.push('Modifies the next card: ' + (describeNextCard(card) || 'yes'));
    }
    band.title = tips.join('\n');
    return band;
  }

  /**
   * Builds a card element.
   * opts: {
   *   draggable, active, mini, cdBroken,
   *   lock: { label, sub, kind: 'cooling'|'used'|'queued', title } | null,
   *   beforeFx: [nodes] (after the role chip), afterFx: [nodes] (replaces the tags line when given)
   * }
   */
  function buildCard(card, side, opts) {
    opts = opts || {};
    var g = card.grammar || { role: (card.sequence && card.sequence.link) || 'Linker', before: 'caret', after: 'caret', cooldown: 0, followTags: [] };
    var lock = opts.lock;
    var div = el('div', 'ar-card ' + colorClass(card, side) + (lock ? ' ar-cooling ar-locked' : '') +
      (opts.cdBroken ? ' ar-cd-broken' : '') + (opts.active ? ' ar-active' : '') + (opts.mini ? ' ar-mini' : '') + (opts.micro ? ' ar-micro' : ''));
    div.draggable = !!opts.draggable && !lock;
    div.dataset.cardId = card.id;
    div.dataset.side = side;
    div.title = card.name + (card.description ? '\n' + card.description : '');
    var c = Object.assign({}, card, { grammar: g });
    div.appendChild(el('div', 'ar-banner', card.name));
    var body = el('div', 'ar-card-body');
    body.appendChild(leftBand(c));
    var face = el('div', 'ar-face');
    face.appendChild(el('span', 'ar-role', g.role));
    (opts.beforeFx || []).forEach(function (n) { face.appendChild(n); });
    face.appendChild(el('div', 'ar-card-fx', describeEffects(card)));
    if (opts.afterFx) opts.afterFx.forEach(function (n) { face.appendChild(n); });
    else face.appendChild(el('div', 'ar-card-tags', (card.tags || []).join(' · ')));
    var foot = el('div', 'ar-card-foot');
    if (g.cooldown > 0 && card.category !== 'CurseCard') {
      var cdEl = el('span', 'ar-cd');
      cdEl.title = 'Cooldown: sits out the next ' + g.cooldown + ' turn' + (g.cooldown === 1 ? '' : 's') + ' after playing';
      cdEl.appendChild(icon('thermometer-cold'));
      cdEl.appendChild(el('span', '', String(g.cooldown)));
      foot.appendChild(cdEl);
    } else {
      foot.appendChild(el('span', ''));
    }
    face.appendChild(foot);
    body.appendChild(face);
    body.appendChild(rightBand(c));
    div.appendChild(body);
    if (card.origin === 'playground') {
      var pg = el('span', 'ar-pg-tag', 'PG');
      pg.title = 'Playground card (sandbox only, never exported)';
      div.appendChild(pg);
    }
    if (lock) {
      var label = el('span', 'ar-lock-label' + (lock.kind && lock.kind !== 'cooling' ? ' ' + lock.kind : ''), lock.label);
      if (lock.sub) label.appendChild(el('small', '', lock.sub));
      div.appendChild(label);
      if (lock.title) div.title = card.name + ' — ' + lock.title;
    } else if (opts.cdBroken) {
      div.title = card.name + ' — cooldown broken by the previous card: can be played again';
    }
    return div;
  }

  /** FLIP helper: call before a re-render, then call the returned function after it. */
  function flip(selector, keyOf, duration) {
    var before = {};
    var nodes = document.querySelectorAll(selector);
    for (var i = 0; i < nodes.length; i++) before[keyOf(nodes[i])] = nodes[i].getBoundingClientRect();
    return function () {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      var after = document.querySelectorAll(selector);
      for (var j = 0; j < after.length; j++) {
        var n = after[j], b = before[keyOf(n)];
        if (!b) continue;
        var a = n.getBoundingClientRect();
        var dx = b.left - a.left, dy = b.top - a.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
        n.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'translate(0,0)' }],
          { duration: duration || 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    };
  }

  window.CardKit = {
    el: el, icon: icon, colorClass: colorClass, describeEffects: describeEffects, describeNextCard: describeNextCard,
    shortReason: shortReason, buildCard: buildCard, flip: flip, playEffects: playEffects,
  };
})();
`;
