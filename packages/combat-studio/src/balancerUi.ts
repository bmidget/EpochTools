/**
 * Balancer & Forge UI (Combat Studio second tab), built on the shared card kit.
 *
 *   Loadout (left)   : hand pickers with their cards, enemy lineup (1-3), run settings
 *   Results (middle) : Battle replay (turn-by-turn timeline) and Monte Carlo (win-rate
 *                      gauge, stat tiles, warnings, per-card impact bars)
 *   Card Forge (right): searchable card grid, live card preview, form editor kept in
 *                      sync with the raw JSON, validation, save to Playground / Master
 *
 * The client script is written without template-literal syntax so it can be
 * embedded via String.raw. Classes are prefixed `bf-`.
 */

export const BALANCER_CSS = String.raw`
  .bf-view { display: grid; grid-template-columns: 330px minmax(0, 1fr) 440px; gap: 12px; padding: 12px 14px; height: max(calc(100vh - 58px), 760px); box-sizing: border-box; }
  .bf-panel { background: var(--panel); border: 1px solid #263142; border-radius: 8px; display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow: hidden; }
  .bf-head { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-bottom: 1px solid #263142; }
  .bf-head h3 { margin: 0; font-size: 14px; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); flex: 1; }
  .bf-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 10px 12px; display: flex; flex-direction: column; gap: 12px; }
  .bf-scroll[hidden] { display: none; }
  .bf-animate .bf-tile, .bf-animate .bf-turn, .bf-animate .bf-play, .bf-animate .bf-acts { animation: bf-in .35s ease-out both; }
  @keyframes bf-in { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
  .bf-runstamp { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 11px; color: var(--muted); }
  .bf-runstamp b { color: #c7d2fe; background: #1e1b4b; border: 1px solid #4338ca; border-radius: 999px; padding: 1px 8px; }
  .bf-same { color: #fde68a; }
  .bf-dice { padding: 6px 9px; font-size: 16px; line-height: 1; }
  @media (max-width: 1400px) {
    .bf-view { grid-template-columns: 290px minmax(0, 1fr) 400px; }
    .bf-impact-row { grid-template-columns: 150px 1fr 1fr 48px; }
    .bf-editor { grid-template-columns: 140px 1fr; }
  }
  .bf-sub { font-size: 11px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); display: flex; align-items: center; gap: 6px; }
  .bf-hint { font-size: 12px; color: #64748b; }
  .bf-view label { font-size: 11px; }
  .bf-view input[type=number] { width: 100%; box-sizing: border-box; }

  /* Loadout */
  .bf-hand { border-left: 3px solid var(--c); background: #0f1521; border-radius: 8px; padding: 8px; display: flex; flex-direction: column; gap: 8px; }
  .bf-hand-head { display: flex; align-items: center; gap: 8px; }
  .bf-hand-head span { font-size: 11px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--c); white-space: nowrap; }
  .bf-hand-head select { flex: 1; min-width: 0; }
  .bf-minis { display: flex; flex-wrap: wrap; gap: 6px; min-height: 20px; }
  .bf-minis .ar-card { cursor: default; }
  .bf-enemy-list { display: flex; flex-direction: column; gap: 6px; }
  .bf-enemy { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; background: #1a1016; border: 1px solid #4c1d24; }
  .bf-enemy .bf-pos { width: 18px; height: 18px; border-radius: 50%; background: #7f1d1d; color: #fee2e2; font-size: 11px; font-weight: 800; display: grid; place-items: center; flex: none; }
  .bf-enemy .bf-ename { flex: 1; min-width: 0; font-size: 13px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bf-enemy .bf-ehp { font-size: 11px; color: #fca5a5; white-space: nowrap; }
  .bf-boss { font-size: 9px; font-weight: 800; padding: 1px 5px; border-radius: 4px; background: #854d0e; color: #fef08a; letter-spacing: .06em; }
  .bf-x { background: transparent; border: none; color: #64748b; font-size: 16px; line-height: 1; padding: 0 2px; cursor: pointer; }
  .bf-x:hover:not(:disabled) { color: #f87171; }
  .bf-row { display: flex; gap: 6px; align-items: end; }
  .bf-row > * { flex: 1; min-width: 0; }
  .bf-row > button { flex: none; }
  .bf-seg { display: inline-flex; border: 1px solid #334155; border-radius: 8px; overflow: hidden; }
  .bf-seg button { background: transparent; color: var(--muted); border: none; border-radius: 0; padding: 6px 10px; font-weight: 700; font-size: 12px; }
  .bf-seg button + button { border-left: 1px solid #334155; }
  .bf-seg button.on { background: #1e3a8a; color: #dbeafe; }
  .bf-range { display: flex; align-items: center; gap: 8px; }
  .bf-range input { flex: 1; padding: 0; }
  .bf-range b { min-width: 30px; text-align: right; color: var(--text); }
  .bf-actions { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-top: 1px solid #263142; }
  .bf-actions button { padding: 10px; font-size: 14px; }
  button.bf-primary { background: #22c55e; color: #05210f; }
  button.bf-mc { background: #6366f1; color: #fff; }
  .bf-busy { opacity: .6; pointer-events: none; }

  /* Results */
  .bf-matchup { font-size: 12px; color: var(--muted); }
  .bf-matchup b { color: var(--text); }
  .bf-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(112px, 1fr)); gap: 8px; }
  .bf-tile { background: #0f1521; border: 1px solid #263142; border-radius: 8px; padding: 8px 10px; }
  .bf-tile .k { font-size: 10px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
  .bf-tile .v { font-size: 22px; font-weight: 900; margin-top: 2px; }
  .bf-tile .v small { font-size: 12px; color: var(--muted); font-weight: 700; }
  .bf-tile.win .v { color: #4ade80; }
  .bf-tile.lose .v { color: #f87171; }
  .bf-empty { display: grid; place-items: center; text-align: center; color: #475569; font-size: 13px; padding: 40px 10px; border: 2px dashed #263142; border-radius: 10px; }
  .bf-timeline { display: flex; flex-direction: column; gap: 8px; }
  .bf-turn { background: #0f1521; border: 1px solid #263142; border-radius: 10px; padding: 8px 10px; display: flex; flex-direction: column; gap: 8px; }
  .bf-turn-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .bf-turn-no { font-weight: 900; color: #fde68a; font-size: 13px; min-width: 28px; }
  .bf-bars { display: flex; gap: 10px; flex: 1; flex-wrap: wrap; }
  .bf-bar { display: flex; align-items: center; gap: 5px; font-size: 10px; color: var(--muted); min-width: 120px; flex: 1; max-width: 220px; }
  .bf-bar .track { flex: 1; height: 8px; border-radius: 999px; background: #1e293b; overflow: hidden; }
  .bf-bar .fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #16a34a, #4ade80); }
  .bf-bar.enemy .fill { background: linear-gradient(90deg, #b91c1c, #f87171); }
  .bf-bar b { color: var(--text); white-space: nowrap; }
  .bf-turn-body { display: flex; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
  .bf-plays { display: flex; gap: 6px; flex-wrap: wrap; align-items: flex-start; }
  .bf-play { display: flex; flex-direction: column; align-items: center; gap: 3px; }
  .bf-play .ar-card { cursor: default; }
  .bf-badges { display: flex; flex-wrap: wrap; gap: 2px; justify-content: center; max-width: 90px; }
  .bf-badge { font-size: 10px; padding: 1px 5px; border-radius: 4px; background: #14532d; color: #bbf7d0; white-space: nowrap; }
  .bf-badge.blk { background: #0c4a6e; color: #bae6fd; }
  .bf-badge.flow { background: #1e3a8a; color: #bfdbfe; }
  .bf-badge.combo { background: #713f12; color: #fde68a; }
  .bf-badge.used { background: #3f3f46; color: #e4e4e7; }
  .bf-arrow { align-self: center; color: #475569; font-size: 18px; }
  .bf-acts { display: flex; flex-direction: column; gap: 4px; align-self: center; }
  .bf-act { font-size: 11px; padding: 3px 8px; border-radius: 6px; background: #2a1215; border: 1px solid #7f1d1d; color: #fecaca; }
  .bf-act.skip { background: #1e1b4b; border-color: #4338ca; color: #c7d2fe; }
  .bf-badge.curse { background: #3b0764; color: #f5d0fe; }
  .bf-badge.hurt { background: #450a0a; color: #fecaca; }
  .bf-enemy-plays { display: flex; gap: 6px; flex-wrap: wrap; align-items: flex-start; }
  .bf-enemy-plays .bf-who { font-size: 10px; color: #fda4af; font-weight: 800; text-align: center; max-width: 90px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bf-play.broken .ar-card { opacity: .35; filter: grayscale(1); }
  .bf-stepper { display: inline-flex; align-items: center; gap: 6px; }
  .bf-stepper button { padding: 3px 10px; background: #263143; color: var(--text); font-size: 14px; }
  .bf-stepper b { min-width: 16px; text-align: center; font-size: 15px; }
  .bf-lv { padding: 1px 3px; font-size: 11px; }
  .bf-noplay { font-size: 12px; color: #64748b; align-self: center; }
  .bf-mc-top { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
  .bf-donut { position: relative; width: 132px; height: 132px; flex: none; }
  .bf-donut svg { width: 100%; height: 100%; transform: rotate(-90deg); }
  .bf-donut .ring-bg { stroke: #1e293b; }
  .bf-donut .ring { transition: stroke-dasharray .6s ease; }
  .bf-donut .center { position: absolute; inset: 0; display: grid; place-items: center; text-align: center; }
  .bf-donut .center b { display: block; font-size: 28px; font-weight: 900; }
  .bf-donut .center span { font-size: 10px; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; }
  .bf-mc-top .bf-tiles { flex: 1; min-width: 260px; }
  .bf-warns { display: flex; flex-wrap: wrap; gap: 6px; }
  .bf-warn { font-size: 11px; padding: 4px 8px; border-radius: 6px; background: #422006; border: 1px solid #b45309; color: #fde68a; }
  .bf-ok { font-size: 11px; padding: 4px 8px; border-radius: 6px; background: #052e16; border: 1px solid #166534; color: #bbf7d0; }
  .bf-impact { display: flex; flex-direction: column; gap: 6px; }
  .bf-impact-row { display: grid; grid-template-columns: 190px 1fr 1fr 58px; gap: 10px; align-items: center; padding: 6px 8px; border-radius: 8px; background: #0f1521; border: 1px solid #1e293b; }
  .bf-impact-head { font-size: 10px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); background: transparent; border: none; padding: 0 8px; }
  .bf-cardchip { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12px; font-weight: 700; }
  .bf-cardchip i { width: 10px; height: 14px; border-radius: 3px; background: var(--c); flex: none; }
  .bf-cardchip span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bf-meter { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--muted); }
  .bf-meter .track { flex: 1; height: 10px; border-radius: 999px; background: #1e293b; overflow: hidden; }
  .bf-meter .fill { height: 100%; border-radius: 999px; background: var(--c, #6366f1); transition: width .5s ease; }
  .bf-meter b { min-width: 34px; text-align: right; color: var(--text); }
  .bf-share { font-size: 12px; font-weight: 800; text-align: right; }
  .bf-never { flex: none; font-size: 9px; font-weight: 800; padding: 1px 5px; border-radius: 4px; background: #3f3f46; color: #e4e4e7; letter-spacing: .04em; text-transform: uppercase; }

  /* Forge */
  .bf-forge-top { display: flex; gap: 6px; padding: 8px 12px; border-bottom: 1px solid #1e293b; align-items: center; }
  .bf-forge-top input { flex: 1; min-width: 0; }
  .bf-grid { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 12px; max-height: 172px; overflow-y: auto; border-bottom: 1px solid #1e293b; align-content: flex-start; flex: none; }
  .bf-grid .ar-card.bf-selected { outline: 4px solid #fde047; outline-offset: 2px; }
  .bf-editor { display: grid; grid-template-columns: 150px 1fr; gap: 12px; align-items: start; }
  .bf-preview { display: flex; flex-direction: column; align-items: center; gap: 6px; position: sticky; top: 0; }
  .bf-preview .ar-card { cursor: default; }
  .bf-preview .bf-state { font-size: 10px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; padding: 2px 7px; border-radius: 999px; background: #1e293b; color: var(--muted); }
  .bf-preview .bf-state.dirty { background: #713f12; color: #fde68a; }
  .bf-preview .bf-state.new { background: #4c1d95; color: #ede9fe; }
  .bf-form { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .bf-form .bf-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .bf-form .bf-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; }
  .bf-form input, .bf-form select, .bf-form textarea { width: 100%; box-sizing: border-box; }
  .bf-check { flex-direction: row !important; align-items: center; gap: 6px !important; color: var(--text) !important; font-size: 12px !important; }
  .bf-check input { width: auto !important; }
  .bf-effects { display: flex; flex-direction: column; gap: 4px; }
  .bf-eff { display: grid; grid-template-columns: 1.3fr .7fr 1.3fr .6fr 22px; gap: 4px; align-items: center; }
  .bf-eff input, .bf-eff select { padding: 5px; font-size: 12px; }
  .bf-eff .bf-status { grid-column: 1 / -2; }
  .bf-eff .bf-status[hidden] { display: none; }
  .bf-addeff { align-self: flex-start; padding: 4px 10px; font-size: 12px; }
  .bf-json textarea { width: 100%; box-sizing: border-box; min-height: 180px; font-family: ui-monospace, monospace; font-size: 11.5px; line-height: 1.4; resize: vertical; }
  .bf-json summary { cursor: pointer; font-size: 11px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
  .bf-json .bf-jsonerr { color: #fca5a5; font-size: 11px; min-height: 14px; }
  .bf-issues { display: flex; flex-direction: column; gap: 4px; }
  .bf-issue { font-size: 11px; padding: 4px 8px; border-radius: 6px; background: #450a0a; border: 1px solid #991b1b; color: #fecaca; }
  .bf-save { display: flex; gap: 6px; padding: 10px 12px; border-top: 1px solid #263142; align-items: center; flex-wrap: wrap; }
  .bf-save button { flex: 1; }
  .bf-status { font-size: 12px; color: var(--muted); width: 100%; min-height: 16px; }
  .bf-status.ok { color: #86efac; }
  .bf-status.err { color: #fca5a5; }
`;

export const BALANCER_HTML = String.raw`
<main id="viewBalancer" class="bf-view">
  <section class="bf-panel" id="bfLoadoutPanel">
    <div class="bf-head"><h3>Loadout</h3></div>
    <div class="bf-scroll">
      <div class="bf-hand ar-red">
        <div class="bf-hand-head"><span>Left hand</span><select id="bfLeft"></select></div>
        <div class="bf-minis" id="bfLeftCards"></div>
      </div>
      <div class="bf-hand ar-green">
        <div class="bf-hand-head"><span>Right hand</span><select id="bfRight"></select></div>
        <div class="bf-minis" id="bfRightCards"></div>
      </div>
      <div class="bf-hand ar-yellow">
        <div class="bf-hand-head"><span>One-offs</span></div>
        <div class="bf-minis" id="bfUtilCards"></div>
      </div>
      <div>
        <div class="bf-sub">Enemies <span id="bfEnemyCount"></span></div>
        <div class="bf-enemy-list" id="bfEnemies"></div>
        <div class="bf-row" style="margin-top:6px">
          <select id="bfAddEnemy"></select>
          <button id="bfAddEnemyBtn" class="secondary">+ Add</button>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        <div class="bf-sub">Run settings</div>
        <div class="bf-seg" id="bfMode" title="Execution mode">
          <button data-mode="sequence">Sequence</button><button data-mode="energy">Energy</button><button data-mode="hybrid">Hybrid</button>
        </div>
        <label>Seed
          <div class="bf-row"><input id="bfSeed" /><button id="bfDice" class="secondary bf-dice" title="Pick a random seed"></button></div>
        </label>
        <label class="bf-check"><input type="checkbox" id="bfVary" /> New seed for every auto-play</label>
        <div class="bf-row" style="align-items:center">
          <span class="bf-sub" style="flex:none">Player slots</span>
          <span class="bf-stepper"><button id="bfSlotsMinus">&minus;</button><b id="bfSlotsVal">1</b><button id="bfSlotsPlus">+</button></span>
        </div>
        <label>Start cursed <select id="bfStartCurse"></select></label>
        <label>Monte Carlo battles
          <div class="bf-range"><input type="range" id="bfIters" min="10" max="200" step="10" /><b id="bfItersVal"></b></div>
        </label>
      </div>
    </div>
    <div class="bf-actions">
      <button id="bfAutoBtn" class="bf-primary" title="Auto-play one battle and replay it turn by turn">&#9654; Auto-play battle</button>
      <button id="bfMcBtn" class="bf-mc" title="Auto-play many seeded battles and aggregate the results">&#9860; Run Monte Carlo</button>
    </div>
  </section>

  <section class="bf-panel">
    <div class="bf-head">
      <h3>Results</h3>
      <div class="bf-seg" id="bfTabs"><button data-tab="replay">Battle replay</button><button data-tab="mc">Monte Carlo</button></div>
    </div>
    <div class="bf-scroll" id="bfReplay"></div>
    <div class="bf-scroll" id="bfMc" hidden></div>
  </section>

  <section class="bf-panel">
    <div class="bf-head">
      <h3>Card Forge</h3>
      <button id="bfNewCard" class="secondary" title="Start a new playground card">+ New card</button>
    </div>
    <div class="bf-forge-top">
      <input id="bfSearch" placeholder="Search name, id or tag…" />
      <div class="bf-seg" id="bfOrigin"><button data-origin="all">All</button><button data-origin="master">Master</button><button data-origin="playground">PG</button></div>
    </div>
    <div class="bf-grid" id="bfGrid"></div>
    <div class="bf-scroll" id="bfEditor"></div>
    <div class="bf-save">
      <button id="bfRevert" class="secondary" title="Discard unsaved changes">Revert</button>
      <button id="bfSavePg" class="pg" title="Sandbox only — never exported">Save to Playground</button>
      <button id="bfSaveMaster" title="Canonical data synced to Unity">Save to Master</button>
      <div class="bf-status" id="bfStatus"></div>
    </div>
  </section>
</main>
`;

export const BALANCER_SCRIPT = String.raw`
(function () {
  var Kit = window.CardKit, el = Kit.el;
  var STORE_KEY = 'combatStudio.balancer.v1';
  var MAX_ENEMIES = 3;
  var EFFECT_TYPES = ['Damage', 'Block', 'Heal', 'Push', 'Displace', 'StaggerDamage', 'ApplyStatus', 'Thorns', 'Draw', 'GainEnergy'];
  var TARGETS = ['SingleEnemy', 'AllEnemies', 'RandomEnemy', 'Self'];

  var B = {
    cat: null,            // GET /api/studio
    left: '', right: '', enemies: [], mode: 'sequence', seed: 'PLAYGROUND_01', iters: 50, tab: 'replay',
    replay: null, replayMeta: null, mc: null, mcMeta: null, runs: 0, vary: false,
    slots: null, levels: [], startCurse: '',
    selectedId: null, draft: null, original: null, isNew: false, preview: null,
    search: '', origin: 'all', busy: false,
  };

  function $(id) { return document.getElementById(id); }
  function scope() { var s = $('scopeSelect'); return s ? s.value : 'merged'; }
  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  function api(path, body) {
    var opts = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    return fetch(path + (path.indexOf('?') < 0 ? '?' : '&') + 'scope=' + scope(), opts).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        return data;
      });
    });
  }

  // ---------- persistence (saving a card hot-reloads the page) ----------
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        left: B.left, right: B.right, enemies: B.enemies, mode: B.mode, seed: B.seed, iters: B.iters, tab: B.tab, runs: B.runs, vary: B.vary,
        slots: B.slots, levels: B.levels, startCurse: B.startCurse,
        replay: B.replay, replayMeta: B.replayMeta, mc: B.mc, mcMeta: B.mcMeta,
        selectedId: B.selectedId, draft: B.draft, isNew: B.isNew, search: B.search, origin: B.origin,
      }));
    } catch (e) { /* quota / private mode */ }
  }
  function load() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null') || {}; } catch (e) { return {}; } }

  // ---------- catalog helpers ----------
  function card(id) { return (B.cat && B.cat.cards.find(function (c) { return c.id === id; })) || null; }
  function item(id) { return (B.cat && B.cat.items.find(function (i) { return i.id === id; })) || null; }
  function enemy(id) {
    if (!B.cat) return null;
    for (var i = 0; i < B.cat.factions.length; i++) {
      var e = B.cat.factions[i].enemies.find(function (x) { return x.id === id; });
      if (e) return e;
    }
    return null;
  }
  /** Which colour a card gets: its hand in the current loadout, one-off/utility, or neutral. */
  function sideFor(c, meta) {
    var l = item(meta ? meta.left : B.left), r = item(meta ? meta.right : B.right);
    if (l && l.cardPackIds.indexOf(c.id) >= 0) return 'left';
    if (r && r.cardPackIds.indexOf(c.id) >= 0) return 'right';
    if ((B.cat.utilityCardIds || []).indexOf(c.id) >= 0 || c.category === 'UtilityCard' || (c.grammar && c.grammar.oneOff)) return 'utility';
    return 'none';
  }
  function loadoutCards(meta) {
    var l = item(meta.left), r = item(meta.right), out = [];
    (l ? l.cardPackIds : []).forEach(function (id) { if (card(id)) out.push({ c: card(id), side: 'left' }); });
    (r ? r.cardPackIds : []).forEach(function (id) { if (card(id)) out.push({ c: card(id), side: 'right' }); });
    (B.cat.utilityCardIds || []).forEach(function (id) { if (card(id)) out.push({ c: card(id), side: 'utility' }); });
    return out;
  }
  function pct(x) { return Math.round(x * 100) + '%'; }
  function tile(k, v, cls) {
    var t = el('div', 'bf-tile' + (cls ? ' ' + cls : ''));
    t.appendChild(el('div', 'k', k));
    var vv = el('div', 'v'); vv.innerHTML = v; t.appendChild(vv);
    return t;
  }
  function segment(id, attr, value) {
    var btns = $(id).querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].dataset[attr] === value);
  }

  // ---------- loadout ----------
  function fillItems(sel, value) {
    sel.innerHTML = '';
    B.cat.items.forEach(function (it) { sel.add(new Option(it.name + (it.origin === 'playground' ? ' [PG]' : ''), it.id)); });
    if (B.cat.items.some(function (it) { return it.id === value; })) sel.value = value;
  }
  function miniRow(box, ids, side) {
    box.innerHTML = '';
    ids.forEach(function (id) {
      var c = card(id);
      if (c) box.appendChild(Kit.buildCard(c, side, { mini: true }));
    });
    if (!box.children.length) box.appendChild(el('span', 'bf-hint', 'No cards'));
  }
  function renderLoadout() {
    var l = item(B.left), r = item(B.right);
    miniRow($('bfLeftCards'), l ? l.cardPackIds : [], 'left');
    miniRow($('bfRightCards'), r ? r.cardPackIds : [], 'right');
    miniRow($('bfUtilCards'), B.cat.utilityCardIds || [], 'utility');
    var list = $('bfEnemies'); list.innerHTML = '';
    B.enemies.forEach(function (id, i) {
      var e = enemy(id);
      var row = el('div', 'bf-enemy');
      row.appendChild(el('span', 'bf-pos', String(i + 1)));
      row.appendChild(el('span', 'bf-ename', e ? e.name : id));
      if (e && e.boss) row.appendChild(el('span', 'bf-boss', 'BOSS'));
      if (e && e.levels && e.levels.length > 1) {
        var lv = el('select', 'bf-lv');
        e.levels.forEach(function (L) { lv.add(new Option('Lv ' + L.level + ' · ' + L.slots + ' slot' + (L.slots === 1 ? '' : 's'), String(L.level))); });
        lv.value = String(B.levels[i] || e.levels[0].level);
        lv.addEventListener('change', function () { B.levels[i] = Number(lv.value); renderLoadout(); save(); });
        row.appendChild(lv);
      }
      var lvCfg = e && e.levels && e.levels.find(function (L) { return L.level === (B.levels[i] || 1); });
      row.appendChild(el('span', 'bf-ehp', e ? ((lvCfg && lvCfg.maxHp) || e.maxHp) + ' HP' : ''));
      var x = el('button', 'bf-x', '×');
      x.title = B.enemies.length > 1 ? 'Remove' : 'At least one enemy is required';
      x.disabled = B.enemies.length <= 1;
      x.addEventListener('click', function () { B.enemies.splice(i, 1); B.levels.splice(i, 1); renderLoadout(); save(); });
      row.appendChild(x);
      list.appendChild(row);
    });
    $('bfEnemyCount').textContent = '(' + B.enemies.length + '/' + MAX_ENEMIES + ')';
    $('bfAddEnemyBtn').disabled = B.enemies.length >= MAX_ENEMIES;
    segment('bfMode', 'mode', B.mode);
    $('bfSlotsVal').textContent = String(B.slots);
    $('bfSlotsMinus').disabled = B.slots <= 1;
    $('bfSlotsPlus').disabled = B.slots >= 8;
    $('bfStartCurse').value = B.startCurse || '';
    $('bfSeed').value = B.seed;
    $('bfVary').checked = !!B.vary;
    $('bfIters').value = B.iters;
    $('bfItersVal').textContent = B.iters;
    renderGrid();
  }
  function fillEnemyPicker() {
    var sel = $('bfAddEnemy');
    sel.innerHTML = '';
    B.cat.factions.forEach(function (f) {
      var g = document.createElement('optgroup');
      g.label = f.name + (f.origin === 'playground' ? ' [PG]' : '');
      f.enemies.forEach(function (e) { g.appendChild(new Option((e.boss ? '★ ' : '') + e.name + ' (' + e.maxHp + ' HP)', e.id)); });
      sel.appendChild(g);
    });
  }

  // ---------- runs ----------
  function runBody() {
    return {
      leftItemId: B.left, rightItemId: B.right, enemyIds: B.enemies.slice(), executionMode: B.mode, seed: B.seed,
      playerSlots: B.slots, enemyLevels: B.enemies.map(function (_, i) { return B.levels[i] || 1; }), startingCurse: B.startCurse || null,
    };
  }
  function meta() {
    return { left: B.left, right: B.right, enemies: B.enemies.slice(), mode: B.mode, seed: B.seed, iters: B.iters,
      slots: B.slots, levels: B.enemies.map(function (_, i) { return B.levels[i] || 1; }), startCurse: B.startCurse };
  }
  function enemyCard(id) { return (B.cat && B.cat.enemyCards.find(function (c) { return c.id === id; })) || null; }
  function setBusy(on) {
    B.busy = on;
    $('bfLoadoutPanel').classList.toggle('bf-busy', on);
  }
  function randomSeed() { return 'SEED_' + Math.random().toString(36).slice(2, 8).toUpperCase(); }
  function autoPlay() {
    if (B.busy) return;
    if (B.vary) { B.seed = randomSeed(); $('bfSeed').value = B.seed; }
    setBusy(true);
    var m = meta();
    var prev = B.replayMeta;
    m.run = (B.runs = (B.runs || 0) + 1);
    // Same loadout + enemies + mode + seed as the previous run -> the battle is identical.
    m.sameAsLast = !!prev && JSON.stringify([prev.left, prev.right, prev.enemies, prev.mode, prev.seed, prev.slots, prev.levels, prev.startCurse]) ===
      JSON.stringify([m.left, m.right, m.enemies, m.mode, m.seed, m.slots, m.levels, m.startCurse]);
    api('/api/simulate', runBody()).then(function (data) {
      B.replay = data; B.replayMeta = m; B.tab = 'replay'; save();
      renderTabs(); renderReplay(true); renderMc();
      $('bfReplay').scrollTop = 0;
    }).catch(function (err) { showRunError('bfReplay', err); }).then(function () { setBusy(false); });
  }
  function monteCarlo() {
    if (B.busy) return;
    setBusy(true);
    B.tab = 'mc'; renderTabs();
    $('bfMc').innerHTML = ''; $('bfMc').appendChild(el('div', 'bf-empty', 'Running ' + B.iters + ' battles…'));
    var body = runBody(); body.iterations = B.iters;
    var m = meta();
    api('/api/balance', body).then(function (data) {
      B.mc = data; B.mcMeta = m; save(); renderResults();
    }).catch(function (err) { showRunError('bfMc', err); }).then(function () { setBusy(false); });
  }
  function showRunError(id, err) {
    var box = $(id); box.innerHTML = '';
    box.appendChild(el('div', 'bf-issue', 'Run failed: ' + err.message));
  }
  function matchup(m, extra) {
    var l = item(m.left), r = item(m.right);
    var d = el('div', 'bf-matchup');
    var curse = m.startCurse ? enemyCard(m.startCurse) : null;
    d.innerHTML = '<b>' + (l ? l.name : '—') + '</b> + <b>' + (r ? r.name : '—') + '</b> vs <b>' +
      m.enemies.map(function (id, i) {
        var e = enemy(id);
        return (e ? e.name : id) + (e && e.levels && e.levels.length > 1 ? ' Lv' + ((m.levels || [])[i] || 1) : '');
      }).join(', ') + '</b> · ' + (m.slots || '?') + ' slot' + (m.slots === 1 ? '' : 's') +
      (curse ? ' · starts cursed (' + curse.name + ')' : '') + ' · ' + m.mode + (extra ? ' · ' + extra : '');
    return d;
  }

  // ---------- results: battle replay ----------
  function bar(label, hp, max, isEnemy) {
    var b = el('div', 'bf-bar' + (isEnemy ? ' enemy' : ''));
    b.appendChild(el('span', '', label));
    var t = el('div', 'track'); var f = el('div', 'fill');
    f.style.width = (max > 0 ? Math.max(0, Math.min(100, hp / max * 100)) : 0) + '%';
    t.appendChild(f); b.appendChild(t);
    b.appendChild(el('b', '', hp + '/' + max));
    return b;
  }
  /** animate: reveal the battle turn by turn (every Auto-play press visibly replays). */
  function renderReplay(animate) {
    var box = $('bfReplay'); box.innerHTML = '';
    box.classList.toggle('bf-animate', !!animate);
    var d = B.replay;
    if (!d || !B.cat) { box.appendChild(el('div', 'bf-empty', 'Press ▶ Auto-play battle to watch the bot play this loadout, turn by turn.')); return; }
    box.appendChild(matchup(B.replayMeta));
    var stamp = el('div', 'bf-runstamp');
    var runNo = el('b', '', 'Run #' + (B.replayMeta.run || 1));
    stamp.appendChild(runNo);
    stamp.appendChild(el('span', '', 'seed ' + B.replayMeta.seed));
    if (B.replayMeta.sameAsLast) {
      stamp.appendChild(el('span', 'bf-same', 'Same seed and loadout as the last run, so it plays out identically. Change the seed (or tick “New seed for every auto-play”) for a different battle.'));
    }
    box.appendChild(stamp);
    var tl = d.timeline || [];
    var maxHp = tl.length ? tl[0].after.player.maxHp : 60;
    var tiles = el('div', 'bf-tiles');
    tiles.appendChild(tile('Result', d.victory ? 'Victory' : d.stalemate ? 'Stalemate' : 'Defeat', d.victory ? 'win' : 'lose'));
    tiles.appendChild(tile('Turns', String(d.turns)));
    tiles.appendChild(tile('HP left', d.playerHpRemaining + '<small>/' + maxHp + '</small>'));
    tiles.appendChild(tile('Damage', String(d.totalDamageDealt)));
    tiles.appendChild(tile('Block', String(d.totalBlockGained)));
    tiles.appendChild(tile('Cards / Combos', d.cardsPlayed + '<small> / ' + d.combosTriggered + '</small>'));
    box.appendChild(tiles);
    var list = el('div', 'bf-timeline');
    var delay = 0;
    // Keep the whole reveal to ~2.5s however long the battle was.
    var totalPlays = tl.reduce(function (n, t) { return n + t.plays.length; }, 0);
    var pace = Math.min(1, 2500 / Math.max(1, 240 + tl.length * 180 + totalPlays * 55));
    function stagger(node, step) { if (animate) { node.style.animationDelay = Math.round(delay) + 'ms'; delay += step * pace; } }
    Array.prototype.forEach.call(tiles.children, function (t) { stagger(t, 40); });
    tl.forEach(function (t) {
      var row = el('div', 'bf-turn');
      stagger(row, 90);
      var head = el('div', 'bf-turn-head');
      head.appendChild(el('span', 'bf-turn-no', 'T' + t.turn));
      var bars = el('div', 'bf-bars');
      bars.appendChild(bar('You', t.after.player.hp, t.after.player.maxHp, false));
      t.after.enemies.forEach(function (e, i) { bars.appendChild(bar('#' + (i + 1) + ' ' + e.name, e.hp, e.maxHp, true)); });
      head.appendChild(bars);
      row.appendChild(head);
      var body = el('div', 'bf-turn-body');
      var plays = el('div', 'bf-plays');
      var curses = (t.curses || []).slice();
      function curseBefore(k) {
        while (curses.length && curses[0].beforeStep <= k) {
          var c = curses.shift();
          var cc = enemyCard(c.cardId) || { id: c.cardId, name: c.cardName, effects: [], tags: ['Curse'] };
          var cw = el('div', 'bf-play');
          cw.appendChild(Kit.buildCard(cc, 'curse', { mini: true }));
          var cb = el('div', 'bf-badges');
          cb.appendChild(el('span', 'bf-badge curse', 'slot ' + (c.slot + 1)));
          if (c.damage) cb.appendChild(el('span', 'bf-badge hurt', '-' + c.damage + ' you'));
          if (c.nonBreaking) cb.appendChild(el('span', 'bf-badge flow', 'chain holds'));
          cw.appendChild(cb);
          stagger(cw, 55);
          plays.appendChild(cw);
        }
      }
      t.plays.forEach(function (p, k) {
        curseBefore(k);
        var c = card(p.cardId) || { id: p.cardId, name: p.cardName, effects: [], tags: [] };
        var wrap = el('div', 'bf-play');
        wrap.appendChild(Kit.buildCard(c, p.side, { mini: true }));
        var badges = el('div', 'bf-badges');
        if (p.damage) badges.appendChild(el('span', 'bf-badge', p.damage + ' dmg'));
        if (p.block) badges.appendChild(el('span', 'bf-badge blk', p.block + ' blk'));
        if (p.flowBonus) badges.appendChild(el('span', 'bf-badge flow', 'Flow x' + p.flowStreak));
        p.combos.forEach(function (cb) { badges.appendChild(el('span', 'bf-badge combo', cb.replace('Combo triggered: ', ''))); });
        if (p.consumed) badges.appendChild(el('span', 'bf-badge used', 'used up'));
        wrap.appendChild(badges);
        stagger(wrap, 55);
        plays.appendChild(wrap);
      });
      curseBefore(Number.POSITIVE_INFINITY);
      if (!t.plays.length) plays.appendChild(el('span', 'bf-noplay', 'Nothing playable this turn'));
      body.appendChild(plays);
      // Enemy card plays (enemies with a deck), then text for everything else (legacy intents, curses fading…).
      var covered = {};
      var eplays = el('div', 'bf-enemy-plays');
      (t.enemyPlays || []).forEach(function (ep) {
        (ep.messages || []).forEach(function (m) { covered[m] = true; });
        var ec = enemyCard(ep.cardId) || { id: ep.cardId, name: ep.cardName, effects: [], tags: [] };
        var w = el('div', 'bf-play' + (ep.played ? '' : ' broken'));
        w.appendChild(el('div', 'bf-who', '#' + (ep.enemyIndex + 1) + ' ' + ep.enemyName));
        w.appendChild(Kit.buildCard(ec, 'enemy', { mini: true }));
        var eb = el('div', 'bf-badges');
        if (!ep.played) eb.appendChild(el('span', 'bf-badge used', 'Broken: ' + ep.reason));
        if (ep.damage) eb.appendChild(el('span', 'bf-badge hurt', ep.damage + ' dmg to you'));
        if (ep.block) eb.appendChild(el('span', 'bf-badge blk', ep.block + ' blk'));
        if (ep.curse) eb.appendChild(el('span', 'bf-badge curse', ep.curse.placed ? (ep.curse.cardId.replace('curse_', '') + ' → your slot ' + (ep.curse.slot + 1)) : 'curse resisted'));
        w.appendChild(eb);
        stagger(w, 55);
        eplays.appendChild(w);
      });
      var restActs = t.enemyActions.filter(function (a) { return !covered[a]; });
      if (eplays.children.length || restActs.length) body.appendChild(el('span', 'bf-arrow', '⇢'));
      if (eplays.children.length) body.appendChild(eplays);
      if (restActs.length) {
        var acts = el('div', 'bf-acts');
        stagger(acts, 90);
        restActs.forEach(function (a) { acts.appendChild(el('span', 'bf-act' + (/Staggered|broken|Pushed|Displaced/.test(a) ? ' skip' : ''), a)); });
        body.appendChild(acts);
      }
      row.appendChild(body);
      list.appendChild(row);
    });
    box.appendChild(list);
  }

  // ---------- results: Monte Carlo ----------
  function donut(rate) {
    var wrap = el('div', 'bf-donut');
    var r = 42, c = 2 * Math.PI * r;
    var color = rate < 0.4 ? '#f87171' : rate < 0.7 ? '#fbbf24' : '#4ade80';
    wrap.innerHTML = '<svg viewBox="0 0 100 100"><circle class="ring-bg" cx="50" cy="50" r="' + r + '" fill="none" stroke-width="12"></circle>' +
      '<circle class="ring" cx="50" cy="50" r="' + r + '" fill="none" stroke-width="12" stroke-linecap="round" stroke="' + color +
      '" stroke-dasharray="' + (c * rate).toFixed(1) + ' ' + c.toFixed(1) + '"></circle></svg>';
    var center = el('div', 'center');
    center.innerHTML = '<div><b style="color:' + color + '">' + pct(rate) + '</b><span>win rate</span></div>';
    wrap.appendChild(center);
    return wrap;
  }
  function meter(value, max, label, colorVar) {
    var m = el('div', 'bf-meter');
    var t = el('div', 'track'); var f = el('div', 'fill');
    f.style.width = (max > 0 ? Math.min(100, value / max * 100) : 0) + '%';
    if (colorVar) f.style.background = colorVar;
    t.appendChild(f); m.appendChild(t);
    m.appendChild(el('b', '', label));
    return m;
  }
  function renderMc() {
    var box = $('bfMc'); box.innerHTML = '';
    var d = B.mc;
    if (!d || !B.cat) { box.appendChild(el('div', 'bf-empty', 'Press ⚄ Run Monte Carlo to auto-play many seeded battles and see how this loadout performs.')); return; }
    box.appendChild(matchup(B.mcMeta, d.iterations + ' battles'));
    var top = el('div', 'bf-mc-top');
    top.appendChild(donut(d.winRate));
    var tiles = el('div', 'bf-tiles');
    tiles.appendChild(tile('Avg turns', String(d.avgTurns)));
    tiles.appendChild(tile('Turns to kill', d.avgTurnsToKill ? String(d.avgTurnsToKill) : '—'));
    tiles.appendChild(tile('Avg HP left', String(d.avgPlayerHpRemaining)));
    tiles.appendChild(tile('Stalemates', pct(d.stalemateRate), d.stalemateRate > 0 ? 'lose' : ''));
    tiles.appendChild(tile('Combos / fight', String(d.avgCombosPerFight)));
    tiles.appendChild(tile('Loop-cap hits', String(d.infiniteLoopCount), d.infiniteLoopCount > 0 ? 'lose' : ''));
    top.appendChild(tiles);
    box.appendChild(top);
    var warns = el('div', 'bf-warns');
    (d.warnings || []).forEach(function (w) {
      var parts = w.split(': ');
      var chip = el('span', 'bf-warn', parts[0].replace(/_/g, ' ') + (parts[1] ? ' — ' + parts.slice(1).join(': ') : ''));
      warns.appendChild(chip);
    });
    if (!(d.warnings || []).length) warns.appendChild(el('span', 'bf-ok', 'No balance warnings'));
    box.appendChild(warns);

    // Card impact: every loadout card, including ones the bot never played.
    var metrics = {};
    (d.cardMetrics || []).forEach(function (m) { metrics[m.cardId] = m; });
    var rows = loadoutCards(B.mcMeta).map(function (x) {
      var m = metrics[x.c.id] || { totalPlays: 0, avgPlaysPerBattle: 0, totalDamage: 0, avgDamagePerPlay: 0 };
      return { c: x.c, side: x.side, m: m };
    });
    Object.keys(metrics).forEach(function (id) {
      if (!rows.some(function (r) { return r.c.id === id; }) && card(id)) rows.push({ c: card(id), side: sideFor(card(id), B.mcMeta), m: metrics[id] });
    });
    var totalDmg = rows.reduce(function (s, r) { return s + r.m.totalDamage; }, 0);
    var maxPlays = Math.max.apply(null, rows.map(function (r) { return r.m.avgPlaysPerBattle; }).concat([0.01]));
    var maxDpp = Math.max.apply(null, rows.map(function (r) { return r.m.avgDamagePerPlay; }).concat([0.01]));
    rows.sort(function (a, b) { return (b.m.totalDamage - a.m.totalDamage) || (b.m.avgPlaysPerBattle - a.m.avgPlaysPerBattle); });

    box.appendChild(el('div', 'bf-sub', 'Card impact'));
    var list = el('div', 'bf-impact');
    var head = el('div', 'bf-impact-row bf-impact-head');
    ['Card', 'Plays / battle', 'Damage / play', 'Dmg share'].forEach(function (h) { head.appendChild(el('span', '', h)); });
    list.appendChild(head);
    rows.forEach(function (r) {
      var row = el('div', 'bf-impact-row ' + Kit.colorClass(r.c, r.side));
      var chip = el('div', 'bf-cardchip');
      chip.appendChild(el('i'));
      chip.appendChild(el('span', '', r.c.name));
      if (!r.m.totalPlays) { var nv = el('span', 'bf-never', 'unused'); nv.title = 'The auto-play bot never played this card'; chip.appendChild(nv); }
      chip.title = r.c.name + ' — ' + Kit.describeEffects(r.c);
      row.appendChild(chip);
      row.appendChild(meter(r.m.avgPlaysPerBattle, maxPlays, String(r.m.avgPlaysPerBattle)));
      row.appendChild(meter(r.m.avgDamagePerPlay, maxDpp, String(r.m.avgDamagePerPlay)));
      row.appendChild(el('span', 'bf-share', totalDmg > 0 ? pct(r.m.totalDamage / totalDmg) : '—'));
      row.addEventListener('click', function () { selectCard(r.c.id); });
      row.style.cursor = 'pointer';
      list.appendChild(row);
    });
    box.appendChild(list);
  }
  function renderTabs() {
    segment('bfTabs', 'tab', B.tab);
    $('bfReplay').hidden = B.tab !== 'replay';
    $('bfMc').hidden = B.tab !== 'mc';
  }
  function renderResults() { renderTabs(); renderReplay(); renderMc(); }

  // ---------- forge: card grid ----------
  function renderGrid() {
    var grid = $('bfGrid'); grid.innerHTML = '';
    if (!B.cat) return;
    var q = B.search.trim().toLowerCase();
    B.cat.cards.filter(function (c) {
      if (B.origin !== 'all' && c.origin !== B.origin) return false;
      if (!q) return true;
      return (c.name + ' ' + c.id + ' ' + (c.tags || []).join(' ')).toLowerCase().indexOf(q) >= 0;
    }).forEach(function (c) {
      var div = Kit.buildCard(c, sideFor(c), { mini: true });
      if (c.id === B.selectedId && !B.isNew) div.classList.add('bf-selected');
      div.addEventListener('click', function () { selectCard(c.id); });
      grid.appendChild(div);
    });
    if (!grid.children.length) grid.appendChild(el('span', 'bf-hint', 'No cards match.'));
  }
  function stripMeta(c) {
    var d = clone(c);
    delete d.grammar; delete d.needsTarget;
    if (d.origin === 'master') delete d.origin;
    return d;
  }
  function selectCard(id) {
    if (isDirty() && !confirm('Discard unsaved changes to ' + (B.draft.name || B.draft.id) + '?')) return;
    var c = card(id);
    if (!c) return;
    B.selectedId = id; B.isNew = false;
    B.original = stripMeta(c); B.draft = clone(B.original);
    status('', '');
    renderGrid(); renderEditor(); schedulePreview(); save();
  }
  function newCard() {
    if (isDirty() && !confirm('Discard unsaved changes?')) return;
    var n = 1, id = 'pg_new_card';
    while (card(id)) { n += 1; id = 'pg_new_card_' + n; }
    B.isNew = true; B.selectedId = id; B.original = null;
    B.draft = {
      id: id, name: 'New Card', description: '', cost: 1, category: 'ItemCard', tags: ['Attack'],
      effects: [{ type: 'Damage', value: 5, target: 'SingleEnemy' }], xpToUpgrade: 3,
      sequence: { link: 'Linker', cooldown: 1 },
    };
    status('New playground card — give it an id and save.', '');
    renderGrid(); renderEditor(); schedulePreview(); save();
  }
  function isDirty() {
    if (!B.draft) return false;
    if (B.isNew) return true;
    return JSON.stringify(B.draft) !== JSON.stringify(B.original);
  }

  // ---------- forge: editor (form <-> JSON) ----------
  function seq() { if (!B.draft.sequence) B.draft.sequence = {}; return B.draft.sequence; }
  function nextCard() { var s = seq(); if (!s.nextCard) s.nextCard = {}; return s.nextCard; }
  function tidy() {
    var s = B.draft.sequence;
    if (s && s.nextCard && !Object.keys(s.nextCard).length) delete s.nextCard;
    if (s && !Object.keys(s).length) delete B.draft.sequence;
  }
  function changed(opts) {
    tidy();
    var ta = $('bfJson');
    if (ta && (!opts || !opts.fromJson)) ta.value = JSON.stringify(B.draft, null, 2);
    updateStateBadge();
    schedulePreview();
    save();
  }
  function field(labelText, input) {
    var l = el('label', '', labelText);
    l.appendChild(input);
    return l;
  }
  function textInput(value, onInput, attrs) {
    var i = el('input');
    i.value = value == null ? '' : value;
    Object.keys(attrs || {}).forEach(function (k) { i.setAttribute(k, attrs[k]); });
    i.addEventListener('input', function () { onInput(i.value); changed(); });
    return i;
  }
  function numInput(value, onInput, attrs) {
    var i = textInput(value, function (v) { onInput(v === '' ? undefined : Number(v)); }, Object.assign({ type: 'number' }, attrs || {}));
    return i;
  }
  function checkbox(labelText, checked, onChange) {
    var l = el('label', 'bf-check');
    var i = el('input'); i.type = 'checkbox'; i.checked = !!checked;
    i.addEventListener('change', function () { onChange(i.checked); changed(); });
    l.appendChild(i); l.appendChild(document.createTextNode(labelText));
    return l;
  }
  function select(options, value, onChange) {
    var s = el('select');
    options.forEach(function (o) { s.add(new Option(o[1], o[0])); });
    s.value = value;
    s.addEventListener('change', function () { onChange(s.value); changed(); });
    return s;
  }
  function setOrDelete(obj, key, v) { if (v === undefined || v === '' || (typeof v === 'number' && isNaN(v))) delete obj[key]; else obj[key] = v; }

  function renderEditor() {
    var box = $('bfEditor'); box.innerHTML = '';
    if (!B.draft) {
      box.appendChild(el('div', 'bf-empty', 'Pick a card above to edit it, or start a new one.'));
      updateSaveButtons();
      return;
    }
    var ed = el('div', 'bf-editor');
    var pv = el('div', 'bf-preview'); pv.id = 'bfPreview';
    ed.appendChild(pv);
    var form = el('div', 'bf-form'); form.id = 'bfForm';
    ed.appendChild(form);
    box.appendChild(ed);

    var issues = el('div', 'bf-issues'); issues.id = 'bfIssues';
    box.appendChild(issues);

    var det = el('details', 'bf-json');
    det.appendChild(el('summary', '', 'Raw JSON'));
    var ta = el('textarea'); ta.id = 'bfJson'; ta.spellcheck = false;
    ta.value = JSON.stringify(B.draft, null, 2);
    var jerr = el('div', 'bf-jsonerr');
    ta.addEventListener('input', function () {
      try {
        B.draft = JSON.parse(ta.value);
        jerr.textContent = '';
        changed({ fromJson: true });
        // Refresh the form fields (never the textarea being typed in).
        clearTimeout(ta._t);
        ta._t = setTimeout(renderForm, 350);
      } catch (err) { jerr.textContent = 'JSON error: ' + err.message; }
    });
    det.appendChild(ta); det.appendChild(jerr);
    box.appendChild(det);

    var dl = document.getElementById('bfEffectTypes');
    if (!dl) {
      dl = el('datalist'); dl.id = 'bfEffectTypes';
      EFFECT_TYPES.forEach(function (t) { dl.appendChild(new Option(t, t)); });
      document.body.appendChild(dl);
    }
    renderForm();
    renderPreview();
    updateSaveButtons();
  }

  /** (Re)builds the form fields from B.draft. */
  function renderForm() {
    var form = $('bfForm');
    if (!form || !B.draft) return;
    form.innerHTML = '';
    var d = B.draft, s = d.sequence || {}, nc = s.nextCard || {};
    if (!Array.isArray(d.effects)) d.effects = [];

    var idIn = textInput(d.id, function (v) { d.id = v.trim(); }, B.isNew ? {} : { readonly: 'readonly', title: 'Existing card ids cannot be changed' });
    form.appendChild(field('Id', idIn));
    form.appendChild(field('Name', textInput(d.name, function (v) { d.name = v; })));
    form.appendChild(field('Description', textInput(d.description, function (v) { setOrDelete(d, 'description', v); })));
    var row = el('div', 'bf-3');
    row.appendChild(field('Role', select([['Opener', 'Opener'], ['Linker', 'Linker'], ['Finisher', 'Finisher'], ['', '— (Linker)']], s.link || '',
      function (v) { setOrDelete(seq(), 'link', v || undefined); })));
    row.appendChild(field('Cooldown', numInput(s.cooldown, function (v) { setOrDelete(seq(), 'cooldown', v); }, { min: 0, step: 1 })));
    row.appendChild(field('Category', select([['ItemCard', 'Item'], ['UtilityCard', 'Utility'], ['BasicCard', 'Basic'], ['CurseCard', 'Curse']], d.category,
      function (v) { d.category = v; })));
    form.appendChild(row);
    form.appendChild(field('Tags (comma separated)', textInput((d.tags || []).join(', '), function (v) {
      d.tags = v.split(',').map(function (t) { return t.trim(); }).filter(Boolean);
    })));

    // Effects
    var effBox = el('div', 'bf-effects');
    effBox.appendChild(el('div', 'bf-sub', 'Effects'));
    (d.effects || []).forEach(function (e, i) {
      var r = el('div', 'bf-eff');
      var typeIn = textInput(e.type, function (v) { e.type = v; }, { list: 'bfEffectTypes', placeholder: 'type' });
      r.appendChild(typeIn);
      r.appendChild(numInput(e.value, function (v) { e.value = v === undefined ? 0 : v; }, { placeholder: 'value' }));
      r.appendChild(select(TARGETS.map(function (t) { return [t, t]; }), e.target || 'SingleEnemy', function (v) { e.target = v; }));
      r.appendChild(numInput(e.repeat, function (v) { setOrDelete(e, 'repeat', v); }, { min: 1, placeholder: 'x1', title: 'Repeat' }));
      var x = el('button', 'bf-x', '×'); x.title = 'Remove effect';
      x.addEventListener('click', function () { d.effects.splice(i, 1); changed(); renderForm(); });
      r.appendChild(x);
      // statusId only matters for ApplyStatus: toggle it in place (re-rendering would steal focus).
      var st = textInput(e.statusId, function (v) { setOrDelete(e, 'statusId', v); }, { placeholder: 'statusId (e.g. vulnerable)' });
      st.classList.add('bf-status');
      st.hidden = e.type !== 'ApplyStatus';
      r.appendChild(st);
      typeIn.addEventListener('input', (function (field) { return function () { field.hidden = typeIn.value !== 'ApplyStatus'; }; })(st));
      effBox.appendChild(r);
    });
    var add = el('button', 'secondary bf-addeff', '+ Effect');
    add.addEventListener('click', function () {
      d.effects = d.effects || [];
      d.effects.push({ type: 'Damage', value: 3, target: 'SingleEnemy' });
      changed(); renderForm();
    });
    effBox.appendChild(add);
    form.appendChild(effBox);

    // Next card modifiers + flags
    form.appendChild(el('div', 'bf-sub', 'Next card'));
    var nrow = el('div', 'bf-3');
    nrow.appendChild(field('+ damage', numInput(nc.damageAdd, function (v) { setOrDelete(nextCard(), 'damageAdd', v); })));
    nrow.appendChild(field('× damage', numInput(nc.damageMult, function (v) { setOrDelete(nextCard(), 'damageMult', v); }, { step: 0.25 })));
    nrow.appendChild(field('+ block', numInput(nc.blockAdd, function (v) { setOrDelete(nextCard(), 'blockAdd', v); })));
    form.appendChild(nrow);
    var noCd = nc.overrideCooldown === 0 || nc.setCooldown === 0;
    form.appendChild(checkbox('Next card has no cooldown', noCd, function (on) {
      var n = nextCard();
      delete n.setCooldown;
      setOrDelete(n, 'overrideCooldown', on ? 0 : undefined);
    }));
    form.appendChild(checkbox('Can follow a Finisher («)', s.canSpliceAfterAny || s.canFollowFinisher, function (on) {
      delete seq().canFollowFinisher;
      setOrDelete(seq(), 'canSpliceAfterAny', on ? true : undefined);
    }));
    form.appendChild(checkbox('Used up when played (one-off)', d.consumeOnPlay || s.kind === 'oneOff', function (on) {
      if (s.kind === 'oneOff' && !on) delete seq().kind;
      setOrDelete(d, 'consumeOnPlay', on ? true : undefined);
    }));
  }

  // ---------- forge: live preview ----------
  var previewTimer = null, previewSeq = 0;
  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(function () {
      if (!B.draft) return;
      var seqNo = ++previewSeq;
      api('/api/card-preview', B.draft).then(function (p) {
        if (seqNo !== previewSeq) return;
        B.preview = p;
        renderPreview();
        updateSaveButtons();
      }).catch(function () {});
    }, 120);
  }
  function updateStateBadge() {
    var b = document.querySelector('#bfPreview .bf-state');
    if (!b) return;
    var dirty = isDirty();
    b.className = 'bf-state' + (B.isNew ? ' new' : dirty ? ' dirty' : '');
    b.textContent = B.isNew ? 'New card' : dirty ? 'Unsaved changes' : (B.draft.origin === 'playground' ? 'Playground' : 'Master');
  }
  function renderPreview() {
    var pv = $('bfPreview');
    if (!pv || !B.draft) return;
    pv.innerHTML = '';
    var g = B.preview && B.preview.grammar;
    var c = Object.assign({}, B.draft, { grammar: g || undefined, effects: Array.isArray(B.draft.effects) ? B.draft.effects : [], tags: Array.isArray(B.draft.tags) ? B.draft.tags : [] });
    pv.appendChild(Kit.buildCard(c, sideFor(c)));
    pv.appendChild(el('span', 'bf-state'));
    updateStateBadge();
    var issues = $('bfIssues');
    if (issues) {
      issues.innerHTML = '';
      ((B.preview && B.preview.issues) || []).forEach(function (i) { issues.appendChild(el('div', 'bf-issue', i)); });
    }
  }
  function updateSaveButtons() {
    var has = !!B.draft;
    var bad = has && B.preview && B.preview.issues && B.preview.issues.length > 0;
    $('bfSavePg').disabled = !has || bad;
    $('bfSaveMaster').disabled = !has || bad || (B.draft && B.draft.origin === 'playground');
    $('bfSaveMaster').title = B.draft && B.draft.origin === 'playground' ? 'Playground cards cannot be saved to Master' : 'Canonical data synced to Unity';
    $('bfRevert').disabled = !has || !isDirty();
  }
  function status(text, kind) { var s = $('bfStatus'); s.textContent = text; s.className = 'bf-status' + (kind ? ' ' + kind : ''); }

  function saveCard(target) {
    if (!B.draft) return;
    if (target === 'master' && !confirm('Save "' + B.draft.name + '" to MASTER data? This is the canonical data synced to Unity.')) return;
    var body = clone(B.draft);
    if (target === 'master') delete body.origin;
    status('Saving…', '');
    fetch('/api/cards?target=' + target, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (res) { return res.json().then(function (data) { if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status)); return data; }); })
      .then(function () {
        // Saving writes a data file; the page may hot-reload — keep the selection, drop the draft.
        B.isNew = false; B.selectedId = body.id; B.draft = null; B.original = null;
        save();
        var msg = 'Saved ' + body.id + ' to ' + (target === 'master' ? 'Master' : 'Playground') + '.';
        status(msg, 'ok');
        try { localStorage.setItem(STORE_KEY + '.flash', JSON.stringify({ text: msg, at: Date.now() })); } catch (e) {}
        return init(true);
      })
      .catch(function (err) { status('Save failed: ' + err.message, 'err'); });
  }
  function revert() {
    if (B.isNew) { B.draft = null; B.isNew = false; B.selectedId = null; renderGrid(); renderEditor(); save(); return; }
    B.draft = clone(B.original);
    renderEditor(); schedulePreview(); save();
  }

  // ---------- setup ----------
  function init(keepStatus) {
    return api('/api/studio').then(function (cat) {
      B.cat = cat;
      var saved = load();
      var ids = cat.items.map(function (i) { return i.id; });
      B.left = ids.indexOf(saved.left) >= 0 ? saved.left : (B.left && ids.indexOf(B.left) >= 0 ? B.left : ids[0] || '');
      B.right = ids.indexOf(saved.right) >= 0 ? saved.right : (B.right && ids.indexOf(B.right) >= 0 ? B.right : ids[1] || ids[0] || '');
      ['mode', 'seed', 'iters', 'tab', 'replay', 'replayMeta', 'mc', 'mcMeta', 'search', 'origin', 'isNew', 'runs', 'vary', 'slots', 'levels', 'startCurse'].forEach(function (k) {
        if (saved[k] !== undefined && saved[k] !== null) B[k] = saved[k];
      });
      B.enemies = (Array.isArray(saved.enemies) ? saved.enemies : B.enemies).filter(function (id) { return !!enemy(id); }).slice(0, MAX_ENEMIES);
      if (!B.enemies.length && cat.factions.length) B.enemies = [cat.factions[0].enemies[0].id];
      if (!B.slots) B.slots = cat.defaultSlots || 1;
      B.slots = Math.max(1, Math.min(8, B.slots));
      var cs = $('bfStartCurse');
      cs.innerHTML = '';
      cs.add(new Option('No starting curse', ''));
      cat.enemyCards.filter(function (c) { return c.curse; }).forEach(function (c) { cs.add(new Option(c.name, c.id)); });
      if (!cat.enemyCards.some(function (c) { return c.id === B.startCurse; })) B.startCurse = '';
      fillItems($('bfLeft'), B.left); fillItems($('bfRight'), B.right);
      fillEnemyPicker();
      $('bfSearch').value = B.search;
      segment('bfOrigin', 'origin', B.origin);
      // Restore the card being edited (including an unsaved draft).
      var sel = saved.selectedId && (card(saved.selectedId) || saved.isNew) ? saved.selectedId : null;
      B.selectedId = sel;
      if (sel && card(sel) && !saved.isNew) { B.original = stripMeta(card(sel)); B.draft = saved.draft && saved.draft.id === sel ? saved.draft : clone(B.original); B.isNew = false; }
      else if (sel && saved.isNew && saved.draft) { B.draft = saved.draft; B.original = null; B.isNew = true; }
      else { B.draft = null; B.original = null; B.isNew = false; }
      if (!keepStatus) status('', '');
      try {
        var flash = JSON.parse(localStorage.getItem(STORE_KEY + '.flash') || 'null');
        // Kept until it expires: one save can trigger more than one hot reload.
        if (flash && Date.now() - flash.at < 8000) status(flash.text, 'ok');
        else localStorage.removeItem(STORE_KEY + '.flash');
      } catch (e) {}
      renderLoadout(); renderResults(); renderEditor();
      if (B.draft) schedulePreview();
    }).catch(function (err) { status('Could not load the studio catalog: ' + err.message, 'err'); });
  }

  function wire() {
    $('bfLeft').addEventListener('change', function () { B.left = this.value; renderLoadout(); save(); });
    $('bfRight').addEventListener('change', function () { B.right = this.value; renderLoadout(); save(); });
    $('bfAddEnemyBtn').addEventListener('click', function () {
      var id = $('bfAddEnemy').value;
      if (!id || B.enemies.length >= MAX_ENEMIES) return;
      B.enemies.push(id); renderLoadout(); save();
    });
    $('bfMode').addEventListener('click', function (ev) { var b = ev.target.closest('button'); if (!b) return; B.mode = b.dataset.mode; renderLoadout(); save(); });
    $('bfSeed').addEventListener('change', function () { B.seed = this.value || 'PLAYGROUND_01'; save(); });
    $('bfDice').appendChild(Kit.icon('dice-five'));
    $('bfDice').addEventListener('click', function () { B.seed = randomSeed(); $('bfSeed').value = B.seed; save(); });
    $('bfVary').addEventListener('change', function () { B.vary = this.checked; save(); });
    $('bfIters').addEventListener('input', function () { B.iters = Number(this.value); $('bfItersVal').textContent = B.iters; save(); });
    $('bfSlotsMinus').addEventListener('click', function () { B.slots = Math.max(1, B.slots - 1); renderLoadout(); save(); });
    $('bfSlotsPlus').addEventListener('click', function () { B.slots = Math.min(8, B.slots + 1); renderLoadout(); save(); });
    $('bfStartCurse').addEventListener('change', function () { B.startCurse = this.value; save(); });
    $('bfAutoBtn').addEventListener('click', autoPlay);
    $('bfMcBtn').addEventListener('click', monteCarlo);
    $('bfTabs').addEventListener('click', function (ev) { var b = ev.target.closest('button'); if (!b) return; B.tab = b.dataset.tab; renderTabs(); save(); });
    $('bfSearch').addEventListener('input', function () { B.search = this.value; renderGrid(); save(); });
    $('bfOrigin').addEventListener('click', function (ev) { var b = ev.target.closest('button'); if (!b) return; B.origin = b.dataset.origin; segment('bfOrigin', 'origin', B.origin); renderGrid(); save(); });
    $('bfNewCard').addEventListener('click', newCard);
    $('bfRevert').addEventListener('click', revert);
    $('bfSavePg').addEventListener('click', function () { saveCard('playground'); });
    $('bfSaveMaster').addEventListener('click', function () { saveCard('master'); });
    var scopeSel = $('scopeSelect');
    if (scopeSel) scopeSel.addEventListener('change', function () { init(); });
  }

  wire();
  init();
})();
`;
