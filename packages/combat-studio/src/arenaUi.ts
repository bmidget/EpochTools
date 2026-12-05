/**
 * Interactive Arena UI (Combat Studio "Interactive Battle" tab).
 *
 * Layout, top to bottom:
 *   1. Sequence track  (full-height cards, horizontal scroll, + Clear / GO)
 *   2. Stage           (static Mortimer on the left, 1-3 enemies on the right)
 *   3. Card columns    (left-hand item | one-offs | right-hand item), each scrollable
 *
 * Drag & drop (one document-level dispatcher):
 *   - hand card -> track          : insert at the drop position
 *   - hand card -> stage          : single-target attacks must be dropped on an enemy
 *                                   (that enemy becomes the target); anything else is
 *                                   added straight to the end of the track
 *   - track card -> track         : reorder (cards slide into place)
 *   - track card -> enemy         : re-target (single-target attacks only)
 *   - track card -> anywhere else : removed, and flies back to its card in the hand
 *
 * The client script is written without template-literal syntax so it can be
 * embedded safely via String.raw. All classes are prefixed `ar-` to avoid
 * clashing with the Balancer view's styles.
 */

export const ARENA_CSS = String.raw`

  /* Definite height so the stage log and card columns scroll internally; the floor keeps rows from overlapping on short screens. */
  .ar-view { display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(250px, 1fr) clamp(210px, 30vh, 420px); gap: 12px; padding: 12px 14px; height: max(calc(100vh - 58px), 790px); box-sizing: border-box; }
  .ar-view > .ar-seq { min-height: auto; } /* the track row never shrinks below its cards */
  .ar-panel { background: var(--panel); border: 1px solid #263142; border-radius: 8px; padding: 10px 12px; min-height: 0; }
  .ar-row-head { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
  .ar-row-head h3 { margin: 0; font-size: 14px; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
  .ar-hint { font-size: 12px; color: #64748b; flex: 1; }
  .ar-actions { display: flex; gap: 8px; }
  .ar-actions button { min-width: 84px; white-space: nowrap; }
  button.ar-go { background: #22c55e; color: #05210f; font-size: 14px; }
  button:disabled { opacity: .45; cursor: not-allowed; }

  /* Sequence track: cards fill its height; scrolls left/right when full. */
  .ar-track { position: relative; display: flex; gap: 10px; align-items: stretch; height: 186px; box-sizing: border-box; padding: 8px 10px 6px; overflow-x: scroll; overflow-y: hidden; background: #090d13; border: 2px dashed #334155; border-radius: 8px; scrollbar-width: thin; scrollbar-color: #334155 transparent; }
  .ar-track::-webkit-scrollbar { height: 8px; }
  .ar-track::-webkit-scrollbar-thumb { background: #334155; border-radius: 4px; }
  .ar-track.ar-drag-over { border-color: #22c55e; background: #0a1510; }
  .ar-track-empty { color: #475569; font-size: 13px; align-self: center; padding-left: 6px; white-space: nowrap; }
  .ar-track .ar-card { height: 100%; width: auto; aspect-ratio: 136 / 192; flex: 0 0 auto; cursor: grab; }
  .ar-track .ar-card:hover { transform: none; }
  .ar-track .ar-card.ar-active { box-shadow: 0 0 0 3px #fde047, 0 0 18px rgba(253, 224, 71, .55); }
  .ar-track .ar-card.ar-dragging { opacity: .35; }
  .ar-track .ar-card.ar-breaks { box-shadow: 0 0 0 3px #ef4444, 0 0 16px rgba(239, 68, 68, .55); }
  .ar-track .ar-card.ar-ghosted { opacity: .3; filter: grayscale(1) brightness(.8); }
  .ar-track .ar-card.ar-breaks > *:not(.ar-break-mark):not(.ar-remove):not(.ar-step-num) { opacity: .55; }
  .ar-break-mark { position: absolute; left: -10px; top: -6px; bottom: -6px; width: 9px; z-index: 3; background: #ef4444; clip-path: polygon(50% 0, 100% 12%, 10% 26%, 100% 40%, 10% 54%, 100% 68%, 10% 82%, 100% 94%, 50% 100%, 0 88%, 80% 74%, 0 60%, 80% 46%, 0 32%, 80% 18%, 0 6%); filter: drop-shadow(0 0 4px #ef4444); pointer-events: none; }
  .ar-track .ar-card.ar-insert-before::before, .ar-track-end.ar-insert-before::before { content: ''; position: absolute; left: -7px; top: 2px; bottom: 2px; width: 4px; border-radius: 2px; background: #22c55e; box-shadow: 0 0 8px #22c55e; }
  .ar-track-end { flex: 0 0 30px; position: relative; }
  /* Explicit slots */
  .ar-slots { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); white-space: nowrap; }
  .ar-slots button { padding: 2px 10px; font-size: 15px; line-height: 1.2; background: #263143; color: var(--text); min-width: 0; }
  .ar-slots b { color: var(--text); min-width: 14px; text-align: center; font-size: 16px; }
  .ar-slots .ar-slots-used { color: #64748b; }
  .ar-slot-empty, .ar-slot-locked { position: relative; flex: 0 0 auto; height: 100%; aspect-ratio: 136 / 192; box-sizing: border-box; border-radius: 10px; display: grid; place-items: center; }
  .ar-slot-empty { border: 2px dashed #334155; color: #334155; font-size: 30px; font-weight: 900; }
  .ar-slot-locked { border: 2px solid #334155; color: #64748b; font-size: 28px; background: repeating-linear-gradient(45deg, #0f1521 0 10px, #141c2a 10px 20px); }
  .ar-slot-locked small { position: absolute; bottom: 8px; left: 6px; right: 6px; text-align: center; font-size: 10px; line-height: 1.2; }
  .ar-track.ar-drag-over .ar-slot-empty { border-color: #22c55e; color: #22c55e; }
  .ar-track .ar-card.ar-curse-slot { cursor: not-allowed; }
  .ar-curse-badge { position: absolute; bottom: -7px; left: 50%; transform: translateX(-50%); z-index: 2; display: inline-flex; align-items: center; gap: 3px; padding: 1px 7px; border-radius: 999px; background: #3b0764; color: #f5d0fe; font-size: 10px; font-weight: 800; white-space: nowrap; box-shadow: 0 0 0 2px #a855f7; }
  .ar-track .ar-card.ar-curse-slot.ar-active { box-shadow: 0 0 0 3px #e879f9, 0 0 22px rgba(217, 70, 239, .7); }
  .ar-step-num { position: absolute; top: -1px; left: -1px; z-index: 2; min-width: 18px; height: 18px; padding: 0 3px; box-sizing: border-box; border-radius: 9px 4px 9px 4px; background: #0b1220; color: #fde68a; font-size: 11px; font-weight: 800; line-height: 18px; text-align: center; box-shadow: 0 0 0 2px var(--c); }
  .ar-remove { position: absolute; top: -6px; right: -6px; z-index: 2; width: 18px; height: 18px; border-radius: 50%; border: none; padding: 0; background: #0b1220; color: #94a3b8; font-size: 13px; line-height: 18px; cursor: pointer; box-shadow: 0 0 0 2px var(--c); }
  .ar-remove:hover { color: #f87171; }
  .ar-target { align-self: center; display: inline-flex; gap: 3px; align-items: center; font-size: 10px; font-weight: 700; padding: 1px 7px; border-radius: 999px; background: #450a0a; color: #fecaca; border: 1px solid #b91c1c; cursor: pointer; white-space: nowrap; }
  .ar-target:hover { background: #7f1d1d; }
  .ar-results { display: flex; flex-direction: column; gap: 2px; }
  .ar-badge { font-size: 10px; padding: 1px 5px; border-radius: 4px; align-self: center; text-align: center; }
  .ar-badge.ok { background: #14532d; color: #bbf7d0; }
  .ar-badge.fail { background: #450a0a; color: #fecaca; white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .ar-badge.flow { background: #1e3a8a; color: #bfdbfe; }
  .ar-badge.ghost { background: #1f2937; color: #9ca3af; }
  .ar-track .ar-badge.fail { -webkit-line-clamp: 3; }

  /* Slay-the-Spire style targeting arrow */
  .ar-arrow-layer { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; z-index: 1001; pointer-events: none; overflow: visible; display: none; }
  .ar-arrow-layer.show { display: block; }
  .ar-arrow-layer .bead, .ar-arrow-layer .head { fill: #e5e7eb; stroke: #0b1220; stroke-width: 2; }
  .ar-arrow-layer.locked .bead, .ar-arrow-layer.locked .head { fill: #f87171; filter: drop-shadow(0 0 5px #ef4444); }
  .ar-arrow-layer.track .bead, .ar-arrow-layer.track .head { fill: #4ade80; filter: drop-shadow(0 0 4px #22c55e); }
  .ar-ghost { box-shadow: 0 12px 28px rgba(0,0,0,.6); }

  /* Stage */
  .ar-stage { position: relative; display: grid; grid-template-columns: minmax(170px, .8fr) minmax(230px, 260px) minmax(280px, 1.8fr); gap: 10px; background: radial-gradient(ellipse at 50% 110%, #1c2636 0%, #0b0f16 70%); transition: box-shadow .15s; }
  /* Drag preview on the battle area: who the card will affect. */
  .ar-stage .ar-fighter.ar-hit { box-shadow: inset 0 0 0 3px #ef4444, 0 0 18px rgba(239, 68, 68, .45); background: rgba(127, 29, 29, .2); }
  .ar-stage .ar-fighter.ar-buff { box-shadow: inset 0 0 0 3px #22c55e, 0 0 18px rgba(34, 197, 94, .4); background: rgba(20, 83, 45, .22); }
  .ar-stage .ar-fighter[data-hl]::after { content: attr(data-hl); position: absolute; left: 50%; bottom: 8px; transform: translateX(-50%); z-index: 4; padding: 2px 8px; border-radius: 999px; font-size: 10px; font-weight: 900; letter-spacing: .08em; color: #fff; pointer-events: none; }
  .ar-stage .ar-fighter.ar-hit[data-hl]::after { background: #b91c1c; }
  .ar-stage .ar-fighter.ar-buff[data-hl]::after { background: #15803d; }
  .ar-stage-hint { position: absolute; left: 50%; bottom: 10px; transform: translateX(-50%); z-index: 5; padding: 6px 12px; border-radius: 6px; background: #111827; border: 1px solid #334155; font-size: 12px; color: #fde68a; opacity: 0; pointer-events: none; transition: opacity .2s; }
  .ar-stage-hint.show { opacity: 1; }
  .ar-fighter { position: relative; display: flex; flex-direction: column; min-height: 0; min-width: 0; border-radius: 8px; }
  .ar-fighter canvas { flex: 1; width: 100%; min-height: 0; display: block; }
  .ar-fighter.ar-shake canvas { animation: ar-shake .32s linear; }
  .ar-fighter.ar-flash canvas { animation: ar-flash .3s ease-out; }
  .ar-fighter.ar-dead canvas { opacity: .3; filter: grayscale(1); }
  @keyframes ar-shake { 0%,100% { transform: translateX(0); } 20% { transform: translateX(-8px); } 40% { transform: translateX(7px); } 60% { transform: translateX(-5px); } 80% { transform: translateX(3px); } }
  @keyframes ar-flash { 0% { filter: brightness(1.9); } 100% { filter: brightness(1); } }
  .ar-enemies { display: flex; gap: 8px; min-width: 0; min-height: 0; }
  /* Enemy telegraph: its planned sequence as small cards (face-down when hidden). */
  .ar-telegraph { display: flex; gap: 4px; align-items: flex-start; min-height: 0; flex-wrap: nowrap; overflow: hidden; }
  .ar-telegraph:empty { display: none; }
  .ar-tele { position: relative; flex: none; border-radius: 6px; }
  .ar-tele .ar-facedown { width: 57px; height: 81px; font-size: 22px; }
  .ar-tele.broken > * { opacity: .3; filter: grayscale(1); }
  .ar-tele.broken::after { content: '✕'; position: absolute; inset: 0; display: grid; place-items: center; color: #ef4444; font-size: 34px; font-weight: 900; text-shadow: 0 0 6px #000; pointer-events: none; }
  .ar-tele.played > * { opacity: .4; }
  .ar-tele.now { box-shadow: 0 0 0 3px #fde047, 0 0 14px rgba(253, 224, 71, .6); }
  .ar-level { padding: 1px 3px; font-size: 11px; border-radius: 4px; }
  .ar-enemies .ar-fighter { flex: 1 1 0; padding: 4px; }
  .ar-stage > .ar-player { padding: 4px; }
  .ar-stage.ar-targeting .ar-enemy:not(.ar-dead) { box-shadow: inset 0 0 0 2px rgba(248, 113, 113, .45); }
  .ar-stage .ar-enemy.ar-drop-target { box-shadow: inset 0 0 0 3px #f87171, 0 0 18px rgba(248, 113, 113, .45) !important; background: rgba(127, 29, 29, .18); }
  .ar-hud { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
  .ar-hud-name { font-weight: 700; font-size: 14px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 2px 8px; }
  .ar-hud-name .ar-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 1; }
  .ar-hud-sub { color: var(--muted); font-size: 11px; }
  .ar-player .ar-name { flex: none; }
  .ar-pos { display: inline-block; min-width: 16px; height: 16px; margin-right: 5px; border-radius: 50%; background: #7f1d1d; color: #fee2e2; font-size: 10px; line-height: 16px; text-align: center; vertical-align: 1px; }
  .ar-enemy-x { border: none; background: transparent; color: #64748b; font-size: 15px; line-height: 1; padding: 0 2px; cursor: pointer; }
  .ar-enemy-x:hover:not(:disabled) { color: #f87171; }
  .ar-bar { position: relative; height: 14px; background: #1e293b; border-radius: 999px; overflow: hidden; }
  .ar-bar-fill { position: absolute; inset: 0 auto 0 0; background: linear-gradient(90deg, #16a34a, #4ade80); transition: width .35s ease; }
  .ar-fighter.ar-enemy .ar-bar-fill { background: linear-gradient(90deg, #b91c1c, #f87171); }
  .ar-bar-text { position: absolute; inset: 0; text-align: center; font-size: 10px; line-height: 14px; font-weight: 700; color: #fff; text-shadow: 0 1px 2px #000; }
  .ar-chips { display: flex; flex-wrap: wrap; gap: 4px; min-height: 18px; }
  .ar-chip { font-size: 11px; padding: 1px 6px; border-radius: 999px; background: #1e293b; border: 1px solid #334155; white-space: nowrap; }
  .ar-chip.block { border-color: #38bdf8; color: #bae6fd; }
  .ar-chip.intent { border-color: #f59e0b; color: #fde68a; }
  .ar-chip.stagger { border-color: #a78bfa; color: #ddd6fe; }
  .ar-chip.staggered { background: #4c1d95; border-color: #a78bfa; }
  .ar-floaters { position: absolute; left: 0; right: 0; top: 38%; height: 0; pointer-events: none; text-align: center; }
  .ar-float { position: absolute; left: 50%; transform: translateX(-50%); font-weight: 900; font-size: 22px; text-shadow: 0 2px 4px #000; white-space: nowrap; animation: ar-rise 1.1s ease-out forwards; }
  .ar-float.dmg { color: #f87171; }
  .ar-float.blk { color: #7dd3fc; }
  .ar-float.heal { color: #86efac; }
  .ar-float.flow { color: #a5b4fc; font-size: 16px; }
  .ar-float.combo { color: #fde047; font-size: 16px; }
  .ar-float.miss { color: #94a3b8; font-size: 14px; }
  @keyframes ar-rise { 0% { opacity: 0; margin-top: 10px; } 15% { opacity: 1; } 100% { opacity: 0; margin-top: -60px; } }
  .ar-center { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
  .ar-turn { text-align: center; font-size: 13px; color: var(--muted); }
  .ar-turn b { color: var(--text); font-size: 18px; }
  .ar-result { text-align: center; font-size: 22px; font-weight: 900; letter-spacing: .06em; }
  .ar-result:empty { display: none; }
  .ar-result.win { color: #4ade80; }
  .ar-result.lose { color: #f87171; }
  .ar-controls { display: grid; grid-template-columns: 1fr auto; gap: 6px; align-items: end; }
  .ar-controls label { font-size: 11px; }
  .ar-controls select, .ar-controls input { width: 100%; box-sizing: border-box; }
  .ar-log { flex: 1; min-height: 50px; overflow-y: auto; font-family: ui-monospace, monospace; font-size: 11px; background: #090c11; border: 1px solid #1e293b; border-radius: 6px; padding: 6px 8px; }
  .ar-log div { padding: 1px 0; }
  .ar-log .t { color: #fbbf24; margin-top: 4px; }
  .ar-log .fail { color: #fca5a5; }
  .ar-log .enemy { color: #fdba74; }
  .ar-log .good { color: #86efac; }
  .ar-error { color: #fca5a5; font-size: 12px; }
  .ar-error:empty { display: none; }

  /* Hand columns */
  .ar-hands { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; padding: 0; background: transparent; border: none; }
  .ar-col { display: flex; flex-direction: column; min-height: 0; background: var(--panel); border: 1px solid #263142; border-top: 3px solid var(--c); border-radius: 8px; }
  .ar-col-head { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-bottom: 1px solid #263142; }
  .ar-col-head span { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; white-space: nowrap; color: var(--c); }
  .ar-col-head select { flex: 1; min-width: 0; }
  .ar-col-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 10px; display: grid; grid-template-columns: repeat(auto-fill, 136px); grid-auto-rows: 192px; gap: 8px; justify-content: center; align-content: start; }
  .ar-empty-col { color: #475569; font-size: 12px; padding: 6px; }

  .ar-col-scroll .ar-card.ar-active { transform: translateY(-6px); box-shadow: 0 0 0 3px #fde047, 0 10px 22px rgba(0,0,0,.6); }
  .ar-track .ar-banner, .ar-from-track .ar-banner { padding-left: 14px; font-size: 11px; }
  .ar-track .ar-face, .ar-from-track .ar-face { padding: 5px 5px; gap: 4px; }
  .ar-track .ar-card-fx, .ar-from-track .ar-card-fx { font-size: 10.5px; -webkit-line-clamp: 3; }
`;

export const ARENA_HTML = String.raw`
<section id="viewArena" class="ar-view">
  <div class="ar-panel ar-seq">
    <div class="ar-row-head">
      <h3>Sequence Track</h3>
      <span class="ar-slots" title="Sequence slots the player has (simulation variable). Changing it starts a new battle.">Slots
        <button id="arSlotsMinus" title="One slot fewer">&minus;</button><b id="arSlotsVal">1</b><button id="arSlotsPlus" title="One slot more">+</button>
        <span class="ar-slots-used" id="arSlotsUsed"></span>
      </span>
      <span class="ar-hint">Click a card, drag it here, or drop it on the battle above (single-target attacks: drop on an enemy) &middot; drag to reorder &middot; drag off to remove</span>
      <div class="ar-actions">
        <button id="arClear" class="secondary" title="Empty the sequence track">Clear</button>
        <button id="arGo" class="ar-go" title="Play the track as this turn, then the enemies act (Ctrl+Enter)">GO &#9654;</button>
      </div>
    </div>
    <div id="arTrack" class="ar-track"></div>
  </div>

  <div class="ar-panel ar-stage" id="arStage">
    <div class="ar-fighter ar-player" id="arPlayer">
      <div class="ar-hud">
        <div class="ar-hud-name"><span class="ar-name" id="arPlayerName">Mortimer</span><span class="ar-hud-sub" id="arPlayerHands"></span></div>
        <div class="ar-bar"><div class="ar-bar-fill" id="arPlayerHp"></div><div class="ar-bar-text" id="arPlayerHpText"></div></div>
        <div class="ar-chips" id="arPlayerChips"></div>
      </div>
      <canvas id="arPlayerCanvas"></canvas>
      <div class="ar-floaters" id="arPlayerFloat"></div>
    </div>

    <div class="ar-center">
      <div class="ar-turn" id="arTurn"></div>
      <div class="ar-result" id="arResult"></div>
      <div class="ar-controls">
        <label>Add enemy <span id="arEnemyCount"></span><select id="arAddEnemy"></select></label>
        <button id="arAddEnemyBtn" class="secondary" title="Add this enemy to the fight (max 3)">+ Add</button>
        <label>Seed <input id="arSeed" /></label>
        <button id="arNewBattle" class="secondary" title="Reset HP, cooldowns and turn counter">&#8635; New</button>
        <label style="grid-column:1/-1">Start cursed (simulation) <select id="arStartCurse"></select></label>
      </div>
      <div class="ar-error" id="arError"></div>
      <div class="ar-log" id="arLog"></div>
    </div>

    <div class="ar-enemies" id="arEnemies"></div>
    <div class="ar-stage-hint" id="arStageHint"></div>
  </div>

  <div class="ar-panel ar-hands" id="arHands">
    <div class="ar-col ar-red">
      <div class="ar-col-head"><span>Left Hand</span><select id="arLeftItem" title="Item equipped in the left hand"></select></div>
      <div class="ar-col-scroll" id="arColLeft"></div>
    </div>
    <div class="ar-col ar-yellow">
      <div class="ar-col-head"><span>One-offs</span></div>
      <div class="ar-col-scroll" id="arColUtility"></div>
    </div>
    <div class="ar-col ar-green">
      <div class="ar-col-head"><span>Right Hand</span><select id="arRightItem" title="Item equipped in the right hand"></select></div>
      <div class="ar-col-scroll" id="arColRight"></div>
    </div>
  </div>
</section>
`;

export const ARENA_SCRIPT = String.raw`
(function () {
  var STORE_KEY = 'combatStudio.arena.v1';
  var STEP_DELAY = 650;
  var MAX_TRACK = 40;
  var FLY_MS = 340;
  var SLIDE_MS = 260;
  var DND_TYPE = 'application/x-arena';

  var A = {
    setup: null,          // GET /api/arena payload
    battle: null,         // last POST /api/arena/turn payload
    lineup: [],           // opponent ids, left-to-right (1..maxEnemies, repeats allowed)
    history: [],          // turns already played (array of step arrays)
    track: [],            // current turn: [{ uid, cardId, side, targetIndex? }]
    results: null,        // { uid: step result } while a GO plays back
    snapshot: null,       // snapshot currently shown on the HUD
    enemyEls: [],         // per-enemy DOM refs
    busy: false,
    drag: null,           // { from: 'hand'|'track', cardId, side, uid, needsTarget }
    preview: null,        // POST /api/arena/preview result for the current track
    previewKey: '',       // track the preview was computed for
    previewSeq: 0,
    arrow: null,          // { x, y } start of the targeting arrow while dragging an attack
    usedUp: {},           // side:cardId of one-offs actually used up in this battle
    slots: 1,             // player sequence slots (simulation variable)
    levels: [],           // level per enemy in the lineup
    startCurse: '',       // curse the player starts with (simulation option)
    playLayout: null,     // slot layout frozen while a turn plays back
    slotOf: {},           // uid -> slot index while a turn plays back
  };
  var imgCache = {};
  var uidSeq = 1;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function scope() { var s = $('scopeSelect'); return s ? s.value : 'merged'; }
  function sideLabel(side) { return side === 'left' ? 'L' : side === 'right' ? 'R' : '1x'; }
  function cooldownKey(side, cardId) { return side + ':' + cardId; }
  function newUid() { return 's' + (uidSeq++); }
  function maxEnemies() { return (A.setup && A.setup.maxEnemies) || 3; }
  function reducedMotion() { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }

  // ---------- persistence (survives hot reloads) ----------
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        left: $('arLeftItem').value, right: $('arRightItem').value,
        opponents: A.lineup, seed: $('arSeed').value, slots: A.slots, levels: A.levels, startCurse: A.startCurse,
        history: A.history,
        track: A.track.map(stepPayload),
      }));
    } catch (e) { /* storage may be unavailable */ }
  }
  function load() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { return null; }
  }
  function stepPayload(s) {
    var out = { cardId: s.cardId, side: s.side };
    if (typeof s.targetIndex === 'number') out.targetIndex = s.targetIndex;
    return out;
  }

  // ---------- card helpers ----------
  function columnFor(side) {
    var lo = A.battle && A.battle.loadout;
    if (!lo) return null;
    return side === 'left' ? lo.left : side === 'right' ? lo.right : lo.oneOff;
  }
  function cardFor(side, id) {
    var col = columnFor(side);
    if (!col) return null;
    for (var i = 0; i < col.cards.length; i++) if (col.cards[i].id === id) return col.cards[i];
    return null;
  }
  // ---------- shared card kit (cardKit.ts) ----------
  var Kit = window.CardKit;
  var icon = Kit.icon, colorClass = Kit.colorClass, shortReason = Kit.shortReason;

  /** Used-up one-offs (actually spent in this battle), keyed side:cardId. */
  function isUsedUp(side, cardId) { return !!A.usedUp[cooldownKey(side, cardId)]; }

  /** Lock label for a hand card: cooling (with turns left), one-off queued in the track, or used up. */
  function lockFor(side, card, avail) {
    if (isUsedUp(side, card.id)) return { kind: 'used', label: 'Used up', title: 'already used this battle' };
    if (!avail || avail.status === 'ready') return null;
    if (avail.status === 'cooling') {
      var n = avail.cooldown;
      return { kind: 'cooling', label: 'Cooling down', sub: n + ' turn' + (n === 1 ? '' : 's') + ' left',
        title: 'cooling down: sits out ' + n + ' more turn' + (n === 1 ? '' : 's') };
    }
    return { kind: 'queued', label: 'In sequence', title: "one-off already in this turn's sequence" };
  }

  /**
   * Arena wrapper around CardKit.buildCard.
   * opts: { avail, step: { uid, targetIndex }, result, verdict, active }
   */
  function buildCard(card, side, opts) {
    opts = opts || {};
    var avail = opts.avail;
    var lock = opts.step ? null : lockFor(side, card, avail);
    var after = null;
    if (opts.step) {
      after = [];
      if (opts.result) after.push(resultBadges(opts.result));
      else if (opts.verdict && (opts.verdict.broken || opts.verdict.afterBreak)) after.push(resultBadges(opts.verdict));
    }
    return Kit.buildCard(card, side, {
      lock: lock,
      cdBroken: !!(avail && avail.status === 'ready' && avail.cooldownBroken),
      active: opts.active,
      draggable: !A.busy && !lock,
      beforeFx: opts.step && card.needsTarget ? [targetChip(opts.step)] : null,
      afterFx: after,
    });
  }

  function enemyShortName(i) {
    var info = A.battle && A.battle.enemies && A.battle.enemies[i];
    var label = info ? info.label : (A.lineup[i] || 'Enemy');
    var words = label.split(' ');
    return words[words.length - 1] + ' ' + (i + 1);
  }
  function targetChip(step) {
    var t = typeof step.targetIndex === 'number' ? step.targetIndex : 0;
    var chip = el('span', 'ar-target');
    chip.appendChild(icon('crosshair'));
    chip.appendChild(el('span', '', enemyShortName(t)));
    chip.title = A.lineup.length > 1 ? 'Target — click to cycle, or drag this card onto an enemy' : 'Target';
    chip.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (A.busy || A.lineup.length < 2) return;
      setTarget(step.uid, (t + 1) % A.lineup.length);
    });
    return chip;
  }
  function resultBadges(r) {
    var box = el('div', 'ar-results');
    if (r.played) {
      var bits = [];
      if (r.damage) bits.push(r.damage + ' dmg');
      if (r.block) bits.push(r.block + ' blk');
      box.appendChild(el('span', 'ar-badge ok', '✓ ' + (bits.join(', ') || 'played')));
      if (r.flowBonus) box.appendChild(el('span', 'ar-badge flow', 'Flow x' + r.flowStreak));
    } else if (r.afterBreak) {
      box.appendChild(el('span', 'ar-badge ghost', "won't play"));
    } else {
      var fail = el('span', 'ar-badge fail', '✗ ' + shortReason(r.reason));
      fail.title = r.reason || 'Not allowed';
      box.appendChild(fail);
    }
    return box;
  }

  // ---------- animation helpers ----------
  function trackCardEl(uid) { return document.querySelector('#arTrack .ar-card[data-uid="' + uid + '"]'); }
  function handCardEl(side, cardId) {
    var colId = side === 'left' ? 'arColLeft' : side === 'right' ? 'arColRight' : 'arColUtility';
    return document.querySelector('#' + colId + ' .ar-card[data-card-id="' + cardId + '"]');
  }
  function captureTrackRects() {
    var rects = {};
    var cards = document.querySelectorAll('#arTrack .ar-card[data-uid]');
    for (var i = 0; i < cards.length; i++) rects[cards[i].dataset.uid] = cards[i].getBoundingClientRect();
    return rects;
  }
  /** FLIP: cards that changed position slide from their old spot to the new one. */
  function slideFrom(prevRects) {
    if (reducedMotion()) return;
    var cards = document.querySelectorAll('#arTrack .ar-card[data-uid]');
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i], before = prevRects[c.dataset.uid];
      if (!before) continue;
      var now = c.getBoundingClientRect();
      var dx = before.left - now.left, dy = before.top - now.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      c.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'translate(0,0)' }],
        { duration: SLIDE_MS, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }
  /** Flies a copy of sourceEl from fromRect to toRect, scaling to fit. Resolves when landed. */
  function fly(sourceEl, fromRect, toRect) {
    if (!sourceEl || !fromRect || !toRect || reducedMotion()) return Promise.resolve();
    if (!fromRect.width || !fromRect.height || !toRect.width || !toRect.height) return Promise.resolve();
    var ghost = sourceEl.cloneNode(true);
    ghost.classList.add('ar-ghost');
    if (sourceEl.closest && sourceEl.closest('#arTrack') || sourceEl.dataset.uid) ghost.classList.add('ar-from-track');
    ghost.classList.remove('ar-dragging', 'ar-active', 'ar-insert-before', 'ar-landed');
    // Inline so card rules (position: relative, hover transforms) can never override it.
    ghost.style.position = 'fixed';
    ghost.style.zIndex = '1000';
    ghost.style.margin = '0';
    ghost.style.pointerEvents = 'none';
    ghost.style.transformOrigin = '0 0';
    ghost.style.transition = 'none';
    ghost.style.left = fromRect.left + 'px';
    ghost.style.top = fromRect.top + 'px';
    ghost.style.width = fromRect.width + 'px';
    ghost.style.height = fromRect.height + 'px';
    document.body.appendChild(ghost);
    var dx = toRect.left - fromRect.left, dy = toRect.top - fromRect.top;
    var sx = toRect.width / fromRect.width, sy = toRect.height / fromRect.height;
    var anim = ghost.animate([
      { transform: 'translate(0,0) scale(1,1)', opacity: 1 },
      { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + sx + ',' + sy + ')', opacity: 0.9 },
    ], { duration: FLY_MS, easing: 'cubic-bezier(.3,.7,.2,1)' });
    return anim.finished.catch(function () {}).then(function () { ghost.remove(); });
  }
  function rectAt(x, y, w, h) { return { left: x - w / 2, top: y - h / 2, width: w, height: h }; }

  /** One-off used: the track card cracks, then breaks apart into falling shards. Resolves once the shards spawn. */
  function shatter(cardEl) {
    if (!cardEl) return Promise.resolve();
    if (reducedMotion()) { cardEl.style.visibility = 'hidden'; return Promise.resolve(); }
    cardEl.classList.add('ar-cracking');
    return sleep(170).then(function () {
      var rect = cardEl.getBoundingClientRect();
      var cols = 3, rows = 4, pts = [];
      for (var r = 0; r <= rows; r++) {
        pts.push([]);
        for (var c = 0; c <= cols; c++) {
          var interior = r > 0 && r < rows && c > 0 && c < cols;
          var edgeX = c === 0 || c === cols, edgeY = r === 0 || r === rows;
          var jx = edgeX ? 0 : (Math.random() - 0.5) * (interior ? 18 : 14);
          var jy = edgeY ? 0 : (Math.random() - 0.5) * (interior ? 14 : 10);
          pts[r].push([c / cols * 100 + jx, r / rows * 100 + jy]);
        }
      }
      for (var rr = 0; rr < rows; rr++) {
        for (var cc = 0; cc < cols; cc++) {
          var poly = [pts[rr][cc], pts[rr][cc + 1], pts[rr + 1][cc + 1], pts[rr + 1][cc]];
          var mx = (poly[0][0] + poly[1][0] + poly[2][0] + poly[3][0]) / 4;
          var my = (poly[0][1] + poly[1][1] + poly[2][1] + poly[3][1]) / 4;
          var shard = cardEl.cloneNode(true);
          shard.classList.remove('ar-cracking', 'ar-active', 'ar-breaks');
          shard.classList.add('ar-from-track');
          shard.style.cssText = 'position:fixed;margin:0;z-index:1000;pointer-events:none;transition:none;visibility:visible;' +
            'left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + rect.width + 'px;height:' + rect.height + 'px;' +
            'transform-origin:' + mx + '% ' + my + '%;clip-path:polygon(' +
            poly.map(function (pt) { return pt[0] + '% ' + pt[1] + '%'; }).join(',') + ');';
          document.body.appendChild(shard);
          var dx = (mx - 50) / 50 * (40 + Math.random() * 60);
          var dy = (my - 50) / 50 * (25 + Math.random() * 35) + 70 + Math.random() * 50;
          var rot = (Math.random() - 0.5) * 80;
          var anim = shard.animate([
            { transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
            { transform: 'translate(' + (dx * 0.35) + 'px,' + (dy * 0.15 - 10) + 'px) rotate(' + (rot * 0.3) + 'deg)', opacity: 1, offset: 0.3 },
            { transform: 'translate(' + dx + 'px,' + dy + 'px) rotate(' + rot + 'deg)', opacity: 0 },
          ], { duration: 700 + Math.random() * 250, easing: 'cubic-bezier(.3,.5,.6,1)' });
          anim.finished.catch(function () {}).then((function (sh) { return function () { sh.remove(); }; })(shard));
        }
      }
      cardEl.style.visibility = 'hidden';
      cardEl.classList.remove('ar-cracking');
    });
  }

  // ---------- Slay-the-Spire style targeting arrow ----------
  var BLANK_DRAG_IMG = new Image();
  BLANK_DRAG_IMG.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  var SVGNS = 'http://www.w3.org/2000/svg';
  var arrowLayer = null, arrowBeads = [], arrowHead = null;
  function ensureArrowLayer() {
    if (arrowLayer) return;
    arrowLayer = document.createElementNS(SVGNS, 'svg');
    arrowLayer.setAttribute('class', 'ar-arrow-layer');
    arrowLayer.id = 'arArrow';
    for (var i = 0; i < 22; i++) {
      var c = document.createElementNS(SVGNS, 'circle');
      c.setAttribute('class', 'bead');
      arrowLayer.appendChild(c);
      arrowBeads.push(c);
    }
    arrowHead = document.createElementNS(SVGNS, 'polygon');
    arrowHead.setAttribute('class', 'head');
    arrowLayer.appendChild(arrowHead);
    document.body.appendChild(arrowLayer);
  }
  /** Starts the arrow from the top-centre of the dragged card and hides the native drag image. */
  function startArrow(ev, cardEl) {
    ensureArrowLayer();
    try { ev.dataTransfer.setDragImage(BLANK_DRAG_IMG, 0, 0); } catch (e) { /* older browsers */ }
    var r = cardEl.getBoundingClientRect();
    A.arrow = { x: r.left + r.width / 2, y: r.top + 6 };
    cardEl.classList.add('ar-active');
    A.arrow.source = cardEl;
    $('arStage').classList.add('ar-targeting');
  }
  function drawArrow(x1, y1, mode) {
    if (!A.arrow || !arrowLayer) return;
    var x0 = A.arrow.x, y0 = A.arrow.y;
    var dist = Math.hypot(x1 - x0, y1 - y0);
    // Control point above the target so the arrow arcs up and comes down onto it.
    var cx = x0 + (x1 - x0) * 0.2;
    var cy = Math.min(y0, y1) - Math.max(24, dist * 0.1);
    function at(t) {
      var u = 1 - t;
      return [u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1];
    }
    var n = Math.max(4, Math.min(arrowBeads.length, Math.round(dist / 30)));
    for (var i = 0; i < arrowBeads.length; i++) {
      var b = arrowBeads[i];
      if (i >= n) { b.setAttribute('r', '0'); continue; }
      var t = (i / n) * 0.9;
      var p = at(t);
      b.setAttribute('cx', p[0].toFixed(1));
      b.setAttribute('cy', p[1].toFixed(1));
      b.setAttribute('r', (3.5 + 6 * t).toFixed(1));
    }
    // Arrow head along the curve's end tangent.
    var tx = 2 * (x1 - cx), ty = 2 * (y1 - cy);
    var len = Math.hypot(tx, ty) || 1;
    var ux = tx / len, uy = ty / len, size = 28;
    var pts = [
      [x1 + ux * 4, y1 + uy * 4],
      [x1 - ux * size - uy * size * 0.7, y1 - uy * size + ux * size * 0.7],
      [x1 - ux * size * 0.55, y1 - uy * size * 0.55],
      [x1 - ux * size + uy * size * 0.7, y1 - uy * size - ux * size * 0.7],
    ];
    arrowHead.setAttribute('points', pts.map(function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' '));
    arrowLayer.setAttribute('class', 'ar-arrow-layer show' + (mode ? ' ' + mode : ''));
  }
  function hideArrow() {
    if (A.arrow && A.arrow.source) A.arrow.source.classList.remove('ar-active');
    A.arrow = null;
    if (arrowLayer) arrowLayer.setAttribute('class', 'ar-arrow-layer');
  }
  function flash(elm) {
    if (!elm) return;
    elm.classList.remove('ar-landed'); void elm.offsetWidth; elm.classList.add('ar-landed');
    setTimeout(function () { elm.classList.remove('ar-landed'); }, 500);
  }
  /** Makes sure a hand card is visible inside its scrolling column (no page scroll). */
  function revealInColumn(card) {
    var col = card && card.parentElement;
    if (!col) return;
    var c = card.getBoundingClientRect(), r = col.getBoundingClientRect();
    if (c.top < r.top) col.scrollTop -= (r.top - c.top) + 8;
    else if (c.bottom > r.bottom) col.scrollTop += (c.bottom - r.bottom) + 8;
  }
  function revealInTrack(card) {
    var tr = $('arTrack');
    if (!card) return;
    var c = card.getBoundingClientRect(), r = tr.getBoundingClientRect();
    if (c.left < r.left) tr.scrollLeft -= (r.left - c.left) + 12;
    else if (c.right > r.right) tr.scrollLeft += (c.right - r.right) + 12;
  }

  // ---------- sprites (read in place from the puppet assets) ----------
  function loadImg(rel) {
    if (!imgCache[rel]) {
      imgCache[rel] = new Promise(function (resolve) {
        var img = new Image();
        img.onload = function () { resolve(img); };
        img.onerror = function () { resolve(null); };
        img.src = '/api/sprite?path=' + encodeURIComponent(rel);
      });
    }
    return imgCache[rel];
  }

  var STAGE_UNITS = 2.6; // world units that fit the stage height (keeps relative sizes)

  function drawFighter(canvas, fighter, flip) {
    if (!canvas || !fighter) return;
    var dpr = window.devicePixelRatio || 1;
    var w = Math.max(50, canvas.clientWidth), h = Math.max(50, canvas.clientHeight);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var groundY = h - 14, cx = w / 2;
    var ppu = (h - 24) / STAGE_UNITS;
    var targetPx = fighter.visual.heightUnits * ppu;

    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.ellipse(cx, groundY, Math.min(w * 0.45, targetPx * 0.28), 8, 0, 0, Math.PI * 2); ctx.fill();

    var token = {}; canvas._arToken = token;
    function fitScale(naturalW, naturalH) {
      // Fit height to world size, but never wider than the canvas (narrow enemy slots).
      return Math.min(targetPx / naturalH, (w * 0.96) / naturalW);
    }
    if (fighter.visual.kind === 'image') {
      loadImg(fighter.visual.sprite).then(function (img) {
        if (!img || canvas._arToken !== token) return;
        var s = fitScale(img.naturalWidth, img.naturalHeight);
        ctx.save(); ctx.translate(cx, groundY); if (flip) ctx.scale(-1, 1);
        ctx.drawImage(img, -img.naturalWidth * s / 2, -img.naturalHeight * s, img.naturalWidth * s, img.naturalHeight * s);
        ctx.restore();
      });
      return;
    }
    var rig = fighter.visual.rig;
    if (!rig || !rig.views || !rig.views.front) { ctx.fillStyle = '#475569'; ctx.fillText('No rig', cx - 18, h / 2); return; }
    var nodes = rig.views.front.nodes.filter(function (n) { return n.sprite; })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    Promise.all(nodes.map(function (n) { return loadImg(rig.spriteRoot + '/' + n.sprite + '.png'); })).then(function (imgs) {
      if (canvas._arToken !== token) return;
      // Rest pose: rig coords are y-up from the ground, pivots are normalised.
      var minX = Infinity, maxX = -Infinity;
      nodes.forEach(function (n, i) {
        var img = imgs[i]; if (!img) return;
        var ax = (n.pivotX == null ? 0.5 : n.pivotX) * img.naturalWidth;
        minX = Math.min(minX, n.x - ax); maxX = Math.max(maxX, n.x - ax + img.naturalWidth);
      });
      var rigW = isFinite(minX) ? Math.max(Math.abs(minX), Math.abs(maxX)) * 2 : 400;
      var s = fitScale(rigW, rig.height || 600);
      ctx.save(); ctx.translate(cx, groundY); if (flip) ctx.scale(-1, 1); ctx.scale(s, s);
      nodes.forEach(function (n, i) {
        var img = imgs[i]; if (!img) return;
        var ax = (n.pivotX == null ? 0.5 : n.pivotX) * img.naturalWidth;
        var ay = (1 - (n.pivotY == null ? 0.5 : n.pivotY)) * img.naturalHeight;
        ctx.drawImage(img, n.x - ax, -n.y - ay);
      });
      ctx.restore();
    });
  }

  function opponentDef(id) {
    if (!A.setup) return null;
    return A.setup.opponents.find(function (o) { return o.id === id; }) || null;
  }

  // ---------- enemies (1..3 on the right side of the stage) ----------
  function renderEnemies() {
    var box = $('arEnemies');
    box.innerHTML = '';
    A.enemyEls = [];
    A.lineup.forEach(function (oppId, i) {
      var opp = opponentDef(oppId);
      var root = el('div', 'ar-fighter ar-enemy');
      root.dataset.enemyIndex = String(i);
      var hud = el('div', 'ar-hud');
      var nameRow = el('div', 'ar-hud-name');
      var name = el('span', 'ar-name');
      var pos = el('span', 'ar-pos', String(i + 1));
      name.appendChild(pos);
      name.appendChild(document.createTextNode(opp ? opp.label : oppId));
      nameRow.appendChild(name);
      if (opp && opp.levels && opp.levels.length > 1) {
        var lv = el('select', 'ar-level');
        lv.title = 'Enemy level (sets its slots' + ' and HP). Changing it starts a new battle.';
        opp.levels.forEach(function (L) { lv.add(new Option('Lv ' + L.level + ' · ' + L.slots + ' slot' + (L.slots === 1 ? '' : 's'), String(L.level))); });
        lv.value = String(A.levels[i] || opp.levels[0].level);
        lv.disabled = A.busy;
        lv.addEventListener('change', function () {
          A.levels[i] = Number(lv.value);
          newBattle((opp ? opp.label : oppId) + ' #' + (i + 1) + ' is now level ' + lv.value + ' — battle reset.');
        });
        nameRow.appendChild(lv);
      }
      var x = el('button', 'ar-enemy-x', '×');
      x.title = A.lineup.length > 1 ? 'Remove this enemy (resets the battle)' : 'At least one enemy is required';
      x.disabled = A.lineup.length <= 1 || A.busy;
      x.addEventListener('click', function () { removeEnemy(i); });
      nameRow.appendChild(x);
      hud.appendChild(nameRow);
      var bar = el('div', 'ar-bar');
      var fill = el('div', 'ar-bar-fill'); var text = el('div', 'ar-bar-text');
      bar.appendChild(fill); bar.appendChild(text); hud.appendChild(bar);
      var chips = el('div', 'ar-chips'); hud.appendChild(chips);
      var tele = el('div', 'ar-telegraph'); hud.appendChild(tele);
      root.appendChild(hud);
      var canvas = el('canvas'); root.appendChild(canvas);
      var floaters = el('div', 'ar-floaters'); root.appendChild(floaters);
      box.appendChild(root);
      A.enemyEls.push({ root: root, fill: fill, text: text, chips: chips, tele: tele, floaters: floaters, canvas: canvas, opp: opp });
    });
    renderEnemyPicker();
    requestAnimationFrame(drawStage);
  }
  function renderEnemyPicker() {
    var full = A.lineup.length >= maxEnemies();
    $('arEnemyCount').textContent = '(' + A.lineup.length + '/' + maxEnemies() + ')';
    $('arAddEnemyBtn').disabled = full || A.busy || !$('arAddEnemy').value;
  }
  function addEnemy() {
    var id = $('arAddEnemy').value;
    if (!id || A.busy || A.lineup.length >= maxEnemies()) return;
    A.lineup.push(id);
    renderEnemies();
    newBattle('Added ' + (opponentDef(id) || { label: id }).label + ' — battle reset.');
  }
  function removeEnemy(i) {
    if (A.busy || A.lineup.length <= 1) return;
    var removed = A.lineup.splice(i, 1)[0];
    A.levels.splice(i, 1);
    // Keep targets pointing at the same enemies where possible.
    A.track.forEach(function (s) {
      if (typeof s.targetIndex !== 'number') return;
      if (s.targetIndex === i) s.targetIndex = 0;
      else if (s.targetIndex > i) s.targetIndex -= 1;
    });
    renderEnemies();
    newBattle('Removed ' + (opponentDef(removed) || { label: removed }).label + ' — battle reset.');
  }

  function drawStage() {
    if (!A.setup) return;
    drawFighter($('arPlayerCanvas'), A.setup.player, false);
    A.enemyEls.forEach(function (e) { if (e.opp) drawFighter(e.canvas, e.opp, false); });
  }

  // ---------- HUD ----------
  function setBar(fill, text, hp, max) {
    var pct = max > 0 ? Math.max(0, Math.min(100, (hp / max) * 100)) : 0;
    fill.style.width = pct + '%';
    text.textContent = hp + ' / ' + max;
  }
  function statusChips(box, statuses) {
    Object.keys(statuses || {}).forEach(function (k) {
      box.appendChild(el('span', 'ar-chip', k.charAt(0).toUpperCase() + k.slice(1) + ' ' + statuses[k]));
    });
  }
  function renderHud(snap) {
    if (!snap) return;
    A.snapshot = snap;
    var p = snap.player;
    setBar($('arPlayerHp'), $('arPlayerHpText'), p.hp, p.maxHp);
    var pc = $('arPlayerChips'); pc.innerHTML = '';
    if (p.block > 0) pc.appendChild(el('span', 'ar-chip block', 'Block ' + p.block));
    statusChips(pc, p.statuses);

    snap.enemies.forEach(function (e, i) {
      var ui = A.enemyEls[i];
      if (!ui) return;
      setBar(ui.fill, ui.text, e.hp, e.maxHp);
      ui.root.classList.toggle('ar-dead', e.hp <= 0);
      var ec = ui.chips; ec.innerHTML = '';
      if (e.hp <= 0) {
        ec.appendChild(el('span', 'ar-chip', 'Defeated'));
        ui.tele.innerHTML = '';
        return;
      }
      renderTelegraph(ui.tele, telegraphFor(i, snap));
      if (e.nextIntent && !snap.finished) {
        var it = e.nextIntent;
        var chip = el('span', 'ar-chip intent', 'Next: ' + it.type + (it.value ? ' ' + it.value : ''));
        chip.title = it.description || '';
        ec.appendChild(chip);
      }
      if (e.block > 0) ec.appendChild(el('span', 'ar-chip block', 'Block ' + e.block));
      // 'staggered' only matters while a turn is resolving; between turns show the meter.
      var staggeredNow = e.staggered && A.busy;
      if (e.staggerThreshold > 0) {
        ec.appendChild(el('span', 'ar-chip stagger' + (staggeredNow ? ' staggered' : ''),
          staggeredNow ? 'STAGGERED' : 'Stagger ' + e.stagger + '/' + e.staggerThreshold));
      }
      statusChips(ec, e.statuses);
    });
    // While a turn plays back, show that turn; between turns, show the upcoming one.
    var shownTurn = snap.finished || A.busy ? Math.max(1, snap.turn) : snap.turn + 1;
    $('arTurn').innerHTML = 'Turn <b>' + shownTurn + '</b>' + (A.history.length ? ' &middot; ' + A.history.length + ' played' : '');
    var res = $('arResult');
    res.className = 'ar-result' + (snap.finished ? (snap.victory ? ' win' : ' lose') : '');
    res.textContent = snap.finished ? (snap.victory ? 'VICTORY' : 'DEFEAT') : '';
    updateButtons();
  }
  /** The enemy's plan to show: live during playback, the preview (incl. your planned disruptions) otherwise. */
  function telegraphFor(i, snap) {
    if (A.busy) return snap.enemies[i] && snap.enemies[i].plan;
    var plans = A.preview && A.previewKey === stateKey() ? A.preview.enemyPlans : null;
    return plans ? plans[i] : null;
  }
  function renderTelegraph(box, plan, nowIndex) {
    box.innerHTML = '';
    if (!plan || !plan.length) return;
    plan.forEach(function (st, k) {
      var wrap = el('div', 'ar-tele' + (st.broken ? ' broken' : '') + (st.played ? ' played' : '') + (k === nowIndex ? ' now' : ''));
      // Hidden cards stay face-down until the enemy actually plays them.
      if (st.hidden && !st.played) {
        var back = el('div', 'ar-facedown', '?');
        wrap.appendChild(back);
        wrap.title = 'Hidden card' + (st.broken ? ' — broken (' + st.brokenBy + ')' : '');
      } else {
        var card = enemyCard(st.cardId) || { id: st.cardId, name: st.cardName, effects: [], tags: [] };
        wrap.appendChild(Kit.buildCard(card, 'enemy', { micro: true }));
        wrap.title = st.cardName + ' — ' + Kit.describeEffects(card) + (st.broken ? '\nBroken: ' + st.brokenBy : '');
      }
      box.appendChild(wrap);
    });
  }
  function handsLabel() {
    var lo = A.battle && A.battle.loadout;
    if (!lo) return '';
    return 'L: ' + (lo.left.item ? lo.left.item.name : 'Empty') + ' · R: ' + (lo.right.item ? lo.right.item.name : 'Empty');
  }
  function floatOn(box, text, cls) {
    if (!box) return;
    var f = el('div', 'ar-float ' + cls, text);
    f.style.top = (box.children.length % 3) * 24 + 'px';
    box.appendChild(f);
    setTimeout(function () { f.remove(); }, 1150);
  }
  function pulse(elm, cls) {
    if (!elm) return;
    elm.classList.remove(cls); void elm.offsetWidth; elm.classList.add(cls);
    setTimeout(function () { elm.classList.remove(cls); }, 400);
  }
  function log(text, cls) {
    var box = $('arLog');
    box.appendChild(el('div', cls || '', text));
    box.scrollTop = box.scrollHeight;
  }
  var hintTimer = null;
  function stageHint(text) {
    var h = $('arStageHint');
    h.textContent = text; h.classList.add('show');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(function () { h.classList.remove('show'); }, 2200);
  }

  // ---------- hand columns ----------
  function availabilityFor(side, cardId) {
    var av = A.preview && A.preview.availability;
    return (av && av[cooldownKey(side, cardId)]) || { status: 'ready', cooldown: 0 };
  }
  /** side:cardId keys of cards used up in this battle (snapshot marks them with cooldown -1). */
  function usedUpFrom(snap) {
    var out = {};
    Object.keys((snap && snap.cooldowns) || {}).forEach(function (k) { if (snap.cooldowns[k] < 0) out[k] = true; });
    return out;
  }
  function renderColumns() {
    // Used-up cards sink to the bottom of their deck; everything that moves slides to its new place.
    var settle = Kit.flip('.ar-col-scroll .ar-card[data-card-id]', function (n) { return n.dataset.side + ':' + n.dataset.cardId; }, 420);
    [['left', 'arColLeft'], ['utility', 'arColUtility'], ['right', 'arColRight']].forEach(function (def) {
      var side = def[0], box = $(def[1]), col = columnFor(side);
      var keepScroll = box.scrollTop;
      box.innerHTML = '';
      if (!col || col.cards.length === 0) { box.appendChild(el('div', 'ar-empty-col', 'No cards')); return; }
      var ordered = col.cards.map(function (c, k) { return { c: c, k: k }; }).sort(function (a, b) {
        return (isUsedUp(side, a.c.id) - isUsedUp(side, b.c.id)) || (a.k - b.k);
      }).map(function (x) { return x.c; });
      ordered.forEach(function (card) {
        var avail = availabilityFor(side, card.id);
        var div = buildCard(card, side, { avail: avail });
        div.addEventListener('click', function () {
          if (avail.status !== 'ready' || isUsedUp(side, card.id)) { pulse(div, 'ar-nope'); return; }
          addStep({ cardId: card.id, side: side }, null, { fromEl: div });
        });
        div.addEventListener('dragstart', function (ev) {
          if (avail.status !== 'ready' || isUsedUp(side, card.id)) { ev.preventDefault(); return; }
          A.drag = { from: 'hand', cardId: card.id, side: side, needsTarget: !!card.needsTarget, card: card };
          ev.dataTransfer.setData(DND_TYPE, card.id);
          ev.dataTransfer.effectAllowed = 'copyMove';
          if (card.needsTarget) startArrow(ev, div);
        });
        div.addEventListener('dragend', endDrag);
        box.appendChild(div);
      });
      box.scrollTop = keepScroll;
    });
    $('arPlayerHands').textContent = handsLabel();
    settle();
  }

  // ---------- sequence track ----------
  function firstAliveEnemy() {
    var s = A.snapshot;
    if (!s) return 0;
    for (var i = 0; i < s.enemies.length; i++) if (s.enemies[i].hp > 0) return i;
    return 0;
  }
  function aliveEnemyCount() {
    var s = A.snapshot;
    if (!s) return A.lineup.length;
    return s.enemies.filter(function (e) { return e.hp > 0; }).length;
  }

  /** Re-renders the track with a FLIP slide for cards that moved. */
  function commitTrack() {
    var before = captureTrackRects();
    A.results = null;
    renderTrack();
    slideFrom(before);
    save();
    requestPreview();
  }

  // ---------- live preview: where does the sequence break, what is still available ----------
  function trackKey() { return JSON.stringify(A.track.map(stepPayload)); }
  /** Identifies the battle state a preview belongs to: turns played + the planned track. */
  function stateKey() { return A.history.length + '|' + trackKey(); }
  var previewTimer = null;
  function requestPreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(fetchPreview, 60);
  }
  function fetchPreview() {
    if (!A.battle) return Promise.resolve();
    var seq = ++A.previewSeq;
    var key = stateKey();
    var body = requestBody(A.history);
    body.track = A.track.map(stepPayload);
    return fetch('/api/arena/preview?scope=' + scope(), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then(function (res) { return res.json(); }).then(function (data) {
      if (seq !== A.previewSeq || data.error) return;
      // The battle or track changed while this was in flight: ask again instead of showing stale state.
      if (key !== stateKey()) { requestPreview(); return; }
      A.preview = data;
      A.previewKey = key;
      // Never re-render mid-drag (it would remove the dragged element); endDrag catches up.
      if (A.busy) return;
      if (A.drag) { A.needsRender = true; return; }
      renderTrack(); renderColumns();
      if (A.snapshot) renderHud(A.snapshot);
    }).catch(function () { /* preview is best-effort */ });
  }
  /** Preview verdict for track step i, only if the preview matches the current track. */
  function verdictFor(i) {
    if (!A.preview || A.previewKey !== stateKey()) return null;
    return A.preview.steps[i] || null;
  }

  /**
   * Adds a card to the track. anim.fromEl (hand card) or anim.fromPoint ({x,y}) makes
   * a copy fly into its new slot.
   */
  function addStep(step, at, anim) {
    if (A.busy || A.track.length >= MAX_TRACK) return;
    var card = cardFor(step.side, step.cardId);
    if (!card) return;
    if (A.track.length >= freeSlotIndexes(currentLayout()).length) {
      if (anim && anim.fromEl) pulse(anim.fromEl, 'ar-nope');
      stageHint('All your free slots are full — raise Slots or remove a card.');
      return;
    }
    if (at === undefined || at === null || at > A.track.length) at = A.track.length;
    // Measure where the card flies from BEFORE anything re-renders (the hand card may be replaced).
    var sourceEl = anim && (anim.fromEl || handCardEl(step.side, step.cardId));
    var fromRect = !anim || !sourceEl ? null
      : anim.fromEl ? anim.fromEl.getBoundingClientRect()
      : anim.fromPoint ? rectAt(anim.fromPoint.x, anim.fromPoint.y, sourceEl.offsetWidth, sourceEl.offsetHeight) : null;
    var s = { uid: newUid(), cardId: step.cardId, side: step.side };
    if (card.needsTarget) s.targetIndex = typeof step.targetIndex === 'number' ? step.targetIndex : firstAliveEnemy();
    A.track.splice(at, 0, s);
    // Optimistically lock the hand card (one play per cooldown) until the preview answers;
    // the preview unlocks it again if the cooldown is 0 or was broken by the previous card.
    if (A.preview && A.preview.availability && (card.grammar.cooldown > 0 || card.grammar.oneOff)) {
      A.preview.availability[cooldownKey(step.side, step.cardId)] = card.grammar.oneOff
        ? { status: 'used', cooldown: 0 } : { status: 'cooling', cooldown: card.grammar.cooldown };
      renderColumns();
    }
    commitTrack();
    var target = trackCardEl(s.uid);
    revealInTrack(target);
    if (!target || !fromRect || !fromRect.width || !fromRect.height) return;
    target.style.visibility = 'hidden';
    fly(sourceEl, fromRect, target.getBoundingClientRect()).then(function () {
      var landed = trackCardEl(s.uid);
      if (landed) { landed.style.visibility = ''; flash(landed); }
    });
  }

  /** Removes a track card and flies it back to its card in the hand. fromPoint = drop position. */
  function removeStep(uid, fromPoint) {
    if (A.busy) return;
    var idx = A.track.findIndex(function (s) { return s.uid === uid; });
    if (idx < 0) return;
    var step = A.track[idx];
    var cardEl = trackCardEl(uid);
    var fromRect = null;
    if (cardEl) {
      var r = cardEl.getBoundingClientRect();
      fromRect = fromPoint ? rectAt(fromPoint.x, fromPoint.y, r.width, r.height) : r;
    }
    var ghostSource = cardEl ? cardEl.cloneNode(true) : null;
    A.track.splice(idx, 1);
    commitTrack();
    var home = handCardEl(step.side, step.cardId);
    if (!home || !ghostSource) return;
    revealInColumn(home);
    fly(ghostSource, fromRect, home.getBoundingClientRect()).then(function () { flash(handCardEl(step.side, step.cardId)); });
  }

  function moveStep(uid, to) {
    if (A.busy) return;
    var from = A.track.findIndex(function (s) { return s.uid === uid; });
    if (from < 0 || from === to || from + 1 === to) return;
    var s = A.track.splice(from, 1)[0];
    if (to > from) to -= 1;
    A.track.splice(to, 0, s);
    commitTrack();
  }

  function setTarget(uid, enemyIndex) {
    var s = A.track.find(function (x) { return x.uid === uid; });
    if (!s) return;
    s.targetIndex = enemyIndex;
    A.results = null;
    renderTrack();
    flash(trackCardEl(uid));
    save();
    requestPreview();
  }

  /**
   * activeUid: during playback, the card currently resolving (highlighted); pass null
   * while playing back with no card active so queued cards don't reveal their results.
   */
  // ---------- slots ----------
  function enemyCard(id) { return (A.setup && A.setup.enemyCards && A.setup.enemyCards[id]) || null; }
  /** Slot layout for the turn being planned (or frozen while a turn plays back). */
  function currentLayout() {
    if (A.busy && A.playLayout) return A.playLayout;
    var cur = A.battle && A.battle.current && A.battle.current.slotLayout;
    if (cur && cur.length) return cur;
    var out = [];
    for (var i = 0; i < A.slots; i++) out.push({ kind: 'free' });
    return out;
  }
  function freeSlotIndexes(layout) {
    var out = [];
    layout.forEach(function (l, i) { if (l.kind === 'free') out.push(i); });
    return out;
  }
  function curseSlotEl(entry, slot, active) {
    var card = enemyCard(entry.cardId) || { id: entry.cardId, name: entry.name, effects: [], tags: ['Curse'], grammar: null };
    var div = Kit.buildCard(card, 'curse', { active: active });
    div.classList.add('ar-curse-slot');
    div.dataset.slot = String(slot);
    div.dataset.curse = entry.cardId;
    div.draggable = false;
    div.appendChild(el('span', 'ar-step-num', String(slot + 1)));
    var badge = el('span', 'ar-curse-badge');
    if (entry.movement === 'advance') {
      badge.appendChild(icon('arrow-fat-right'));
      badge.appendChild(el('span', '', 'moving'));
    } else if (entry.turnsLeft != null) {
      badge.appendChild(icon('hourglass'));
      badge.appendChild(el('span', '', entry.turnsLeft + ' turn' + (entry.turnsLeft === 1 ? '' : 's')));
    } else {
      badge.appendChild(icon('skull'));
      badge.appendChild(el('span', '', 'until cleansed'));
    }
    div.appendChild(badge);
    div.title = 'Curse in slot ' + (slot + 1) + ': ' + card.name + (card.description ? '\n' + card.description : '') +
      '\nIt plays automatically when its slot comes up and follows its own chain rules.';
    return div;
  }
  function emptySlotEl(slot) {
    var d = el('div', 'ar-slot-empty', String(slot + 1));
    d.dataset.slot = String(slot);
    d.title = 'Empty slot ' + (slot + 1);
    return d;
  }
  function lockedSlotEl(entry, slot) {
    var d = el('div', 'ar-slot-locked');
    d.dataset.slot = String(slot);
    d.appendChild(icon('lock'));
    d.appendChild(el('small', '', entry.label || 'Locked'));
    d.title = 'Slot ' + (slot + 1) + ' is locked this turn: ' + (entry.label || '');
    return d;
  }
  function updateSlotCounter() {
    var layout = currentLayout();
    var free = freeSlotIndexes(layout).length;
    $('arSlotsVal').textContent = String(A.slots);
    $('arSlotsUsed').textContent = '· ' + Math.min(A.track.length, free) + '/' + free + ' free used';
  }

  /** activeUid: the card resolving during playback; activeCurseSlot: a curse resolving. */
  function renderTrack(activeUid, activeCurseSlot) {
    var tr = $('arTrack');
    var keepScroll = tr.scrollLeft;
    tr.innerHTML = '';
    var layout = currentLayout();
    var free = freeSlotIndexes(layout);
    // Which slot each track card sits in: frozen during playback, otherwise left-to-right in free slots.
    var slotOf = {};
    if (A.busy) slotOf = A.slotOf;
    else A.track.forEach(function (st, i) { if (free[i] !== undefined) slotOf[st.uid] = free[i]; });
    var bySlot = {};
    A.track.forEach(function (st, i) { if (slotOf[st.uid] !== undefined) bySlot[slotOf[st.uid]] = { step: st, index: i }; });

    layout.forEach(function (entry, slot) {
      if (entry.kind === 'curse') { tr.appendChild(curseSlotEl(entry, slot, activeCurseSlot === slot)); return; }
      if (entry.kind === 'locked') { tr.appendChild(lockedSlotEl(entry, slot)); return; }
      var hit = bySlot[slot];
      if (!hit) { tr.appendChild(emptySlotEl(slot)); return; }
      tr.appendChild(buildTrackCard(hit.step, hit.index, slot, activeUid));
    });
    var end = el('div', 'ar-track-end');
    end.dataset.index = String(A.track.length);
    tr.appendChild(end);
    tr.scrollLeft = keepScroll;
    updateSlotCounter();
    updateButtons();
  }

  function buildTrackCard(step, i, slot, activeUid) {
    var card = cardFor(step.side, step.cardId);
    if (!card) return el('span');
    var r = A.results && A.results[step.uid];
    var isActive = activeUid != null && step.uid === activeUid;
    // During playback a card shows its result while it resolves; break/ghost states show throughout.
    var showResult = r && (activeUid === undefined || isActive || r.broken || r.afterBreak);
    var verdict = A.results ? (showResult ? r : null) : verdictFor(i);
    var div = buildCard(card, step.side, { step: step, result: showResult ? r : null, verdict: verdict, active: isActive });
    if (verdict && verdict.broken) {
      div.classList.add('ar-breaks');
      var mark = el('span', 'ar-break-mark');
      mark.title = 'Sequence breaks here: ' + (verdict.reason || '');
      div.appendChild(mark);
    } else if (verdict && (verdict.afterBreak || (!verdict.played && verdict.reason === 'Battle already over'))) {
      div.classList.add('ar-ghosted');
    }
    div.dataset.uid = step.uid;
    div.dataset.index = String(i);
    div.dataset.slot = String(slot);
    div.title = 'Slot ' + (slot + 1) + ': ' + card.name + ' (' + sideLabel(step.side) + ')' + (card.description ? '\n' + card.description : '');
    div.appendChild(el('span', 'ar-step-num', String(slot + 1)));
    var x = el('button', 'ar-remove', '×');
    x.title = 'Remove from the sequence';
    x.addEventListener('click', function (ev) { ev.stopPropagation(); removeStep(step.uid); });
    div.appendChild(x);
    div.addEventListener('dragstart', function (ev) {
      A.drag = { from: 'track', uid: step.uid, cardId: step.cardId, side: step.side, needsTarget: !!card.needsTarget };
      ev.dataTransfer.setData(DND_TYPE, step.uid);
      ev.dataTransfer.effectAllowed = 'move';
      setTimeout(function () { div.classList.add('ar-dragging'); }, 0);
      if (card.needsTarget && A.lineup.length > 1) $('arStage').classList.add('ar-targeting');
    });
    div.addEventListener('dragend', endDrag);
    return div;
  }

  // ---------- drag & drop (single dispatcher) ----------
  function zoneAt(target) {
    if (!target || !target.closest) return { kind: 'other' };
    if (target.closest('#arTrack')) return { kind: 'track' };
    var enemy = target.closest('#arStage .ar-enemy');
    if (enemy) return { kind: 'enemy', index: Number(enemy.dataset.enemyIndex), el: enemy };
    if (target.closest('#arStage')) return { kind: 'stage' };
    return { kind: 'other' };
  }
  function clearDropMarks() {
    var marks = document.querySelectorAll('.ar-insert-before, .ar-drop-target, .ar-hit, .ar-buff');
    for (var i = 0; i < marks.length; i++) {
      marks[i].classList.remove('ar-insert-before', 'ar-drop-target', 'ar-hit', 'ar-buff');
      marks[i].removeAttribute('data-hl');
    }
    $('arTrack').classList.remove('ar-drag-over');
  }
  /** Who a card affects: all/random enemies (red boxes) and/or you (green box). */
  function cardReach(card) {
    var effs = card ? Kit.playEffects(card) : [];
    var all = effs.some(function (e) { return e.target === 'AllEnemies'; });
    var random = !all && effs.some(function (e) { return e.target === 'RandomEnemy'; });
    // Cards with no direct effect (e.g. one-offs that boost the next card) act on you.
    var self = effs.length === 0 || effs.some(function (e) { return e.target === 'Self'; });
    return { enemies: all ? 'ALL' : random ? 'RANDOM' : null, self: self };
  }
  function markFighter(elm, cls, label) {
    if (!elm) return;
    elm.classList.add(cls);
    if (label) elm.setAttribute('data-hl', label);
  }
  /** Highlights the fighters a hand card will affect while it is over the battle area. */
  function previewReach(card, targetIndex) {
    var reach = cardReach(card);
    if (reach.self) markFighter($('arPlayer'), 'ar-buff', 'YOU');
    if (reach.enemies) {
      A.enemyEls.forEach(function (ui, i) { if (enemyAlive(i)) markFighter(ui.root, 'ar-hit', reach.enemies); });
    }
    if (typeof targetIndex === 'number' && A.enemyEls[targetIndex]) A.enemyEls[targetIndex].root.classList.add('ar-drop-target');
  }
  function endDrag() {
    A.drag = null;
    hideArrow();
    if (A.needsRender) { A.needsRender = false; renderTrack(); renderColumns(); }
    clearDropMarks();
    $('arStage').classList.remove('ar-targeting');
    var dragging = document.querySelectorAll('.ar-dragging');
    for (var i = 0; i < dragging.length; i++) dragging[i].classList.remove('ar-dragging');
  }
  function insertIndexAt(clientX) {
    var cards = document.querySelectorAll('#arTrack .ar-card[data-uid]');
    for (var i = 0; i < cards.length; i++) {
      var r = cards[i].getBoundingClientRect();
      if (clientX < r.left + r.width / 2) return i;
    }
    return cards.length;
  }
  function enemyAlive(i) {
    var s = A.snapshot;
    return !s || !s.enemies[i] || s.enemies[i].hp > 0;
  }

  function onDragOver(ev) {
    var d = A.drag;
    if (!d || A.busy) return;
    var z = zoneAt(ev.target);
    clearDropMarks();
    if (A.arrow) {
      var mode = z.kind === 'enemy' && enemyAlive(z.index) ? 'locked' : z.kind === 'track' ? 'track' : '';
      drawArrow(ev.clientX, ev.clientY, mode);
    }
    if (z.kind === 'track') {
      ev.preventDefault();
      ev.dataTransfer.dropEffect = d.from === 'hand' ? 'copy' : 'move';
      $('arTrack').classList.add('ar-drag-over');
      var idx = insertIndexAt(ev.clientX);
      var mark = document.querySelector('#arTrack [data-index="' + idx + '"]');
      if (mark) mark.classList.add('ar-insert-before');
      return;
    }
    if (z.kind === 'enemy' && d.needsTarget && enemyAlive(z.index)) {
      ev.preventDefault();
      ev.dataTransfer.dropEffect = d.from === 'hand' ? 'copy' : 'move';
      if (d.from === 'hand') previewReach(d.card, z.index);
      else z.el.classList.add('ar-drop-target');
      return;
    }
    if ((z.kind === 'enemy' || z.kind === 'stage') && d.from === 'hand') {
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'copy';
      if (!d.needsTarget) previewReach(d.card);
      return;
    }
    if (d.from === 'track') {
      // Anywhere off the track removes the card.
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
    }
  }

  function onDrop(ev) {
    var d = A.drag;
    if (!d || A.busy) return;
    ev.preventDefault();
    var z = zoneAt(ev.target);
    var point = { x: ev.clientX, y: ev.clientY };
    clearDropMarks();

    if (z.kind === 'track') {
      var idx = insertIndexAt(ev.clientX);
      if (d.from === 'hand') addStep(d, idx, { fromPoint: point });
      else moveStep(d.uid, idx);
      return;
    }
    if (d.from === 'hand') {
      if (z.kind !== 'enemy' && z.kind !== 'stage') return;
      if (!d.needsTarget) { addStep(d, null, { fromPoint: point }); return; }
      if (z.kind === 'enemy' && enemyAlive(z.index)) { addStep({ cardId: d.cardId, side: d.side, targetIndex: z.index }, null, { fromPoint: point }); return; }
      if (aliveEnemyCount() === 1) { addStep({ cardId: d.cardId, side: d.side, targetIndex: firstAliveEnemy() }, null, { fromPoint: point }); return; }
      stageHint('Single-target attack — drop it on the enemy you want to hit.');
      var home = handCardEl(d.side, d.cardId);
      if (home) fly(home, rectAt(point.x, point.y, home.offsetWidth, home.offsetHeight), home.getBoundingClientRect());
      return;
    }
    // d.from === 'track'
    if (z.kind === 'enemy' && d.needsTarget && enemyAlive(z.index)) { setTarget(d.uid, z.index); return; }
    removeStep(d.uid, point);
  }

  function wireDnD() {
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('drop', onDrop);
    // Vertical mouse wheel scrolls the track sideways.
    $('arTrack').addEventListener('wheel', function (ev) {
      var tr = ev.currentTarget;
      if (tr.scrollWidth <= tr.clientWidth || Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
      tr.scrollLeft += ev.deltaY;
      ev.preventDefault();
    }, { passive: false });
  }

  function updateButtons() {
    var over = A.snapshot && A.snapshot.finished;
    // An empty track is allowed: it passes the turn (enemies act, cooldowns tick).
    $('arGo').disabled = A.busy || !A.battle || over;
    $('arGo').innerHTML = A.track.length ? 'GO &#9654;' : 'End turn &#9654;';
    $('arGo').title = A.track.length ? 'Play the track as this turn, then the enemies act (Ctrl+Enter)'
      : 'Pass this turn without playing cards: the enemies act and cooldowns tick down (Ctrl+Enter)';
    $('arClear').disabled = A.busy || A.track.length === 0;
    $('arNewBattle').disabled = A.busy;
    ['arLeftItem', 'arRightItem', 'arAddEnemy', 'arSeed', 'arStartCurse'].forEach(function (id) { $(id).disabled = A.busy; });
    var maxSlots = (A.setup && A.setup.maxSlots) || 8;
    $('arSlotsMinus').disabled = A.busy || A.slots <= 1;
    $('arSlotsPlus').disabled = A.busy || A.slots >= maxSlots;
    var lvs = document.querySelectorAll('.ar-level');
    for (var li = 0; li < lvs.length; li++) lvs[li].disabled = A.busy;
    var xs = document.querySelectorAll('.ar-enemy-x');
    for (var i = 0; i < xs.length; i++) xs[i].disabled = A.busy || A.lineup.length <= 1;
    if (A.setup) renderEnemyPicker();
  }

  // ---------- server calls ----------
  function requestBody(turns) {
    return {
      leftItemId: $('arLeftItem').value || null,
      rightItemId: $('arRightItem').value || null,
      opponentIds: A.lineup,
      seed: $('arSeed').value,
      playerSlots: A.slots,
      enemyLevels: A.lineup.map(function (_, i) { return A.levels[i] || 1; }),
      startingCurse: A.startCurse || null,
      turns: turns,
    };
  }
  function postTurns(turns) {
    return fetch('/api/arena/turn?scope=' + scope(), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody(turns)),
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        return data;
      });
    });
  }

  // Re-creates the battle from the stored history (used on load / loadout or lineup change).
  function syncBattle(reason) {
    $('arError').textContent = '';
    return postTurns(A.history).then(function (data) {
      A.battle = data;
      A.usedUp = usedUpFrom(data.current);
      // Drop track steps that no longer exist in the loadout; keep targets in range.
      var before = A.track.length;
      A.track = A.track.filter(function (s) { return !!cardFor(s.side, s.cardId); });
      A.track.forEach(function (s) {
        var card = cardFor(s.side, s.cardId);
        if (card.needsTarget) {
          if (typeof s.targetIndex !== 'number' || s.targetIndex >= A.lineup.length) s.targetIndex = 0;
        } else {
          delete s.targetIndex;
        }
      });
      if (A.track.length !== before) log('Removed ' + (before - A.track.length) + ' track card(s) no longer in the loadout.', 'fail');
      var freeCount = freeSlotIndexes(currentLayout()).length;
      if (A.track.length > freeCount) {
        log('Removed ' + (A.track.length - freeCount) + ' track card(s) that no longer fit in your free slots.', 'fail');
        A.track = A.track.slice(0, freeCount);
      }
      if (reason) log(reason, 't');
      renderColumns(); renderTrack(); renderHud(data.current); save();
      requestPreview();
    }).catch(function (err) {
      $('arError').textContent = err.message;
      A.battle = null; renderColumns(); renderTrack(); updateButtons();
    });
  }
  function newBattle(reason) {
    A.history = []; A.results = null;
    $('arLog').innerHTML = '';
    return syncBattle(reason || 'New battle.');
  }

  function go() {
    if (A.busy || !A.battle || (A.snapshot && A.snapshot.finished)) return;
    A.playLayout = currentLayout();
    var freeSlots = freeSlotIndexes(A.playLayout);
    A.slotOf = {};
    A.track.forEach(function (st, k) { if (freeSlots[k] !== undefined) A.slotOf[st.uid] = freeSlots[k]; });
    A.busy = true; A.results = null; updateButtons(); renderTrack();
    $('arError').textContent = '';
    var turns = A.history.concat([A.track.map(stepPayload)]);
    postTurns(turns).then(function (data) {
      var turn = data.history[data.history.length - 1];
      A.battle = data;
      A.history = turns;
      save();
      return turn ? playback(turn, data) : renderHud(data.current);
    }).catch(function (err) {
      $('arError').textContent = err.message;
    }).then(function () {
      A.busy = false;
      A.results = null;
      A.playLayout = null;
      A.slotOf = {};
      if (A.battle) A.usedUp = usedUpFrom(A.battle.current);
      A.drag = null;
      renderTrack();
      renderColumns();
      save();
      requestPreview();
      if (A.snapshot) renderHud(A.snapshot); else updateButtons();
    });
  }

  function playback(turn, data) {
    var plan = A.track.slice();           // the track as submitted; steps[i] belongs to plan[i]
    A.results = {};
    turn.steps.forEach(function (st, k) { if (plan[k]) A.results[plan[k].uid] = st; });
    // Slots are positions: freeze this turn's layout and where each card sits while it plays.
    A.playLayout = turn.turnStart.after.slotLayout || A.playLayout;
    turn.steps.forEach(function (st, k) { if (plan[k] && typeof st.slot === 'number') A.slotOf[plan[k].uid] = st.slot; });
    var curses = (turn.curses || []).slice();
    var skippedAfterBreak = 0;
    log('— Turn ' + turn.turn + ' —', 't');
    if (!turn.steps.length) log('No cards played — turn passed.', 'fail');
    var prev = A.snapshot;
    var i = 0;
    var player = $('arPlayer');

    /** A card leaves its slot (the slot stays, empty). */
    function dequeue(uid) {
      A.track = A.track.filter(function (st) { return st.uid !== uid; });
      renderTrack(null);
    }
    /** A resolved card flies back down to its card in the hand. */
    function sendHome(uid) {
      var st = plan.find(function (x) { return x.uid === uid; });
      var cardEl = trackCardEl(uid);
      var home = st && handCardEl(st.side, st.cardId);
      if (!cardEl || !home) return Promise.resolve();
      revealInColumn(home);
      var landed = fly(cardEl, cardEl.getBoundingClientRect(), home.getBoundingClientRect());
      landed.then(function () { flash(handCardEl(st.side, st.cardId)); });
      return landed;
    }
    /** Cards that never played (the break and everything after it) return to the hand together. */
    function sendRemainingHome() {
      var left = A.track.slice();
      if (left.length === 0) return Promise.resolve();
      return Promise.all(left.map(function (st, k) {
        return sleep(k * 70).then(function () { var p = sendHome(st.uid); dequeue(st.uid); return p; });
      })).then(function () { return sleep(120); });
    }
    /** After a card resolves: one-offs shatter, everything else flies home. */
    function resolveCard(uid, r) {
      if (r.consumed) {
        log('   ' + r.cardName + ' is used up and breaks apart.', 'enemy');
        return shatter(trackCardEl(uid)).then(function () {
          dequeue(uid);
          var st = plan.find(function (x) { return x.uid === uid; });
          if (st) { A.usedUp[cooldownKey(st.side, st.cardId)] = true; renderColumns(); }
        });
      }
      sendHome(uid);
      dequeue(uid);
      return Promise.resolve();
    }
    /** Floats per-enemy HP/block losses between two snapshots; returns a summary. */
    function showEnemyLosses(before, after) {
      var bits = [];
      after.enemies.forEach(function (e, k) {
        var b = before && before.enemies[k];
        if (!b) return;
        var loss = (b.hp - e.hp) + Math.max(0, b.block - e.block);
        if (loss > 0) {
          var ui = A.enemyEls[k];
          floatOn(ui && ui.floaters, '-' + loss, 'dmg');
          pulse(ui && ui.root, 'ar-shake');
          bits.push(e.name + ' #' + (k + 1) + ' -' + loss);
        }
      });
      return bits;
    }
    function turnStart() {
      var after = turn.turnStart.after;
      var bits = showEnemyLosses(prev, after);
      var pDelta = prev ? after.player.hp - prev.player.hp : 0;
      renderHud(after);
      renderTrack(null);
      if (pDelta !== 0) {
        floatOn($('arPlayerFloat'), (pDelta > 0 ? '+' : '') + pDelta + ' HP', pDelta > 0 ? 'heal' : 'dmg');
        bits.push(after.player.name + ' ' + (pDelta > 0 ? '+' : '') + pDelta + ' HP');
      }
      prev = after;
      if (bits.length === 0) return Promise.resolve();
      log('Turn-start effects (items/statuses): ' + bits.join(', '), 'enemy');
      return sleep(STEP_DELAY);
    }
    /** Curses resolve in their slots, before the player card that comes after them. */
    function playCursesBefore(stepIndex) {
      var due = [];
      while (curses.length && curses[0].beforeStep <= stepIndex) due.push(curses.shift());
      return due.reduce(function (chain, c) {
        return chain.then(function () {
          renderTrack(null, c.slot);
          var slotEl = document.querySelector('#arTrack [data-slot="' + c.slot + '"]');
          revealInTrack(slotEl);
          pulse(slotEl, 'ar-flash');
          if (c.damage > 0) { floatOn($('arPlayerFloat'), '-' + c.damage + ' ' + c.cardName, 'dmg'); pulse(player, 'ar-shake'); }
          if (c.nonBreaking) floatOn($('arPlayerFloat'), 'chain holds', 'flow');
          else if (!c.damage) floatOn($('arPlayerFloat'), c.cardName, 'miss');
          (c.messages || []).forEach(function (m) { log('☠ ' + m, 'fail'); });
          renderHud(c.after);
          prev = c.after;
          return sleep(STEP_DELAY);
        });
      }, Promise.resolve());
    }
    function nextStep() {
      if (i >= turn.steps.length) {
        return playCursesBefore(Number.POSITIVE_INFINITY).then(sendRemainingHome).then(enemyPhase);
      }
      var r = turn.steps[i];
      var st = plan[i];
      if (r.afterBreak || r.slot === undefined && !r.played) {
        // Nothing plays after the break (or without a slot); these go home at the end.
        if (r.afterBreak) skippedAfterBreak += 1;
        else log((i + 1) + '. ' + r.cardName + ' ✗ ' + shortReason(r.reason), 'fail');
        if (i === turn.steps.length - 1 && skippedAfterBreak) log('   ' + skippedAfterBreak + ' card(s) after the break did not play.', 'fail');
        i += 1;
        return nextStep();
      }
      return playCursesBefore(i).then(function () {
        renderTrack(st.uid);
        revealInTrack(trackCardEl(st.uid));
        if (r.played) {
          pulse(player, 'ar-flash');
          showEnemyLosses(prev, r.after);
          if (r.block > 0) floatOn($('arPlayerFloat'), '+' + r.block + ' block', 'blk');
          var healed = r.after.player.hp - (prev ? prev.player.hp : r.after.player.hp);
          if (healed > 0) floatOn($('arPlayerFloat'), '+' + healed + ' HP', 'heal');
          if (r.flowBonus) floatOn($('arPlayerFloat'), 'FLOW x' + r.flowStreak, 'flow');
          r.combos.forEach(function (c) { floatOn($('arPlayerFloat'), c.replace('Combo triggered: ', '') + '!', 'combo'); });
          var tgt = typeof st.targetIndex === 'number' ? ' → #' + (st.targetIndex + 1) : '';
          log('Slot ' + (r.slot + 1) + '. ' + r.cardName + ' (' + sideLabel(r.side) + ')' + tgt + ': ' + r.damage + ' dmg, ' + r.block + ' blk' +
            (r.flowBonus ? ', Flow x' + r.flowStreak : '') + (r.chainEnded ? ' [chain ends]' : ''), 'good');
          r.combos.forEach(function (c) { log('   ' + c, 'good'); });
          r.messages.filter(function (m) { return /loses .* from its sequence/.test(m); }).forEach(function (m) { log('   ' + m, 'good'); });
        } else {
          floatOn($('arPlayerFloat'), r.broken ? 'sequence broken!' : 'skipped', 'miss');
          log('Slot ' + (r.slot + 1) + '. ' + r.cardName + ' ✗ ' + (r.broken ? 'breaks the sequence: ' : '') + shortReason(r.reason), 'fail');
        }
        renderHud(r.after);
        prev = r.after;
        i += 1;
        // Hold the card so its result can be read, then it leaves its slot.
        return sleep(Math.round(STEP_DELAY * 0.55)).then(function () {
          return r.played ? resolveCard(st.uid, r) : null;
        }).then(function () {
          return sleep(Math.round(STEP_DELAY * 0.45));
        }).then(nextStep);
      });
    }
    /** A curse card flies from the enemy into the player's slot. */
    function flyCurse(enemyIndex, cardId, slot) {
      var ui = A.enemyEls[enemyIndex];
      var slotEl = document.querySelector('#arTrack [data-slot="' + slot + '"]');
      var card = enemyCard(cardId);
      if (!ui || !slotEl || !card) return Promise.resolve();
      revealInTrack(slotEl);
      var to = slotEl.getBoundingClientRect();
      var from = ui.canvas.getBoundingClientRect();
      var ghost = Kit.buildCard(card, 'curse', {});
      return fly(ghost, rectAt(from.left + from.width / 2, from.top + from.height / 2, to.width, to.height), to);
    }
    function enemyPhase() {
      renderTrack(null);
      var plays = turn.enemyPhase.plays || [];
      var shown = {};
      var countByEnemy = {};
      var k = 0;
      function nextPlay() {
        if (k >= plays.length) return finish();
        var p = plays[k++];
        var ui = A.enemyEls[p.enemyIndex];
        (p.messages || []).forEach(function (m) { shown[m] = true; });
        renderHud(p.after);
        var enemyPlan = p.after.enemies[p.enemyIndex] && p.after.enemies[p.enemyIndex].plan;
        var nth = countByEnemy[p.enemyIndex] = (countByEnemy[p.enemyIndex] || 0) + 1;
        if (ui && enemyPlan) renderTelegraph(ui.tele, enemyPlan, nth - 1);
        pulse(ui && ui.root, 'ar-flash');
        if (p.played) {
          var lost = prev ? prev.player.hp - p.after.player.hp : 0;
          if (lost > 0) { floatOn($('arPlayerFloat'), '-' + lost, 'dmg'); pulse(player, 'ar-shake'); }
          if (p.block > 0) floatOn(ui && ui.floaters, '+' + p.block + ' block', 'blk');
        } else {
          floatOn(ui && ui.floaters, 'Broken!', 'miss');
        }
        (p.messages || []).forEach(function (m) { log(m, p.played ? 'enemy' : 'good'); });
        prev = p.after;
        var afterCurse = Promise.resolve();
        if (p.curse && p.curse.placed) {
          afterCurse = flyCurse(p.enemyIndex, p.curse.cardId, p.curse.slot).then(function () {
            A.playLayout = p.after.slotLayout;
            renderTrack(null);
            flash(document.querySelector('#arTrack [data-slot="' + p.curse.slot + '"]'));
          });
        } else if (p.curse) {
          floatOn($('arPlayerFloat'), 'resisted', 'miss');
        }
        return afterCurse.then(function () { return sleep(STEP_DELAY); }).then(nextPlay);
      }
      function finish() {
        // Enemies without a deck (legacy intents) and end-of-turn effects.
        var after = turn.enemyPhase.after;
        var rest = turn.enemyPhase.messages.filter(function (m) { return !shown[m]; });
        var lost = prev ? prev.player.hp - after.player.hp : 0;
        if (rest.length) {
          A.enemyEls.forEach(function (ui, j) {
            var e = after.enemies[j];
            if (e && e.hp > 0 && !e.plan) pulse(ui.root, 'ar-flash');
          });
        }
        if (lost > 0) { floatOn($('arPlayerFloat'), '-' + lost, 'dmg'); pulse(player, 'ar-shake'); }
        rest.forEach(function (m) { log(m, 'enemy'); });
        renderHud(data.current);
      }
      if (!plays.length && !turn.enemyPhase.messages.length) { renderHud(data.current); return; }
      return sleep(200).then(nextPlay);
    }
    return turnStart().then(nextStep);
  }

  // ---------- setup ----------
  function fillItemSelect(sel, items, emptyCardName, value) {
    sel.innerHTML = '';
    sel.add(new Option('(Empty hand — ' + emptyCardName + ')', ''));
    items.forEach(function (it) { sel.add(new Option(it.name + (it.origin === 'playground' ? ' [PG]' : ''), it.id)); });
    var ok = Array.prototype.some.call(sel.options, function (o) { return o.value === value; });
    if (ok) sel.value = value;
  }

  function arenaInit() {
    $('arError').textContent = '';
    return fetch('/api/arena?scope=' + scope()).then(function (r) { return r.json(); }).then(function (setup) {
      A.setup = setup;
      var saved = load() || {};
      var items = setup.items;
      fillItemSelect($('arLeftItem'), items, 'Punch', saved.left !== undefined ? saved.left : (items[0] && items[0].id));
      fillItemSelect($('arRightItem'), items, 'Punch', saved.right !== undefined ? saved.right : (items[1] && items[1].id));

      var picker = $('arAddEnemy');
      picker.innerHTML = '';
      setup.opponents.forEach(function (o) {
        var label = o.label + (o.enemy ? ' (' + o.enemy.maxHp + ' HP)' : '') + (o.available ? '' : ' — not in this scope');
        var opt = new Option(label, o.id); opt.disabled = !o.available; picker.add(opt);
      });
      var available = setup.opponents.filter(function (o) { return o.available; }).map(function (o) { return o.id; });
      if (available.length) picker.value = available[0];
      var savedLineup = Array.isArray(saved.opponents) ? saved.opponents : (saved.opponent ? [saved.opponent] : []);
      A.lineup = savedLineup.filter(function (id) { return available.indexOf(id) >= 0; }).slice(0, setup.maxEnemies || 3);
      if (A.lineup.length === 0 && available.length) A.lineup = [available[0]];

      $('arSeed').value = saved.seed || setup.defaultSeed;
      A.slots = Math.max(1, Math.min(setup.maxSlots || 8, Number(saved.slots) || setup.defaultSlots || 1));
      A.levels = Array.isArray(saved.levels) ? saved.levels.slice(0, A.lineup.length) : [];
      var curseSel = $('arStartCurse');
      curseSel.innerHTML = '';
      curseSel.add(new Option('No starting curse', ''));
      (setup.curses || []).forEach(function (c) { var o = new Option(c.name, c.id); o.title = c.description; curseSel.add(o); });
      A.startCurse = (setup.curses || []).some(function (c) { return c.id === saved.startCurse; }) ? saved.startCurse : '';
      curseSel.value = A.startCurse;
      $('arPlayerName').textContent = setup.player.label;
      A.history = Array.isArray(saved.history) ? saved.history : [];
      A.track = (Array.isArray(saved.track) ? saved.track : []).map(function (s) {
        var out = { uid: newUid(), cardId: s.cardId, side: s.side };
        if (typeof s.targetIndex === 'number') out.targetIndex = s.targetIndex;
        return out;
      });
      renderEnemies();
      if (!available.length) {
        A.battle = null; renderColumns(); renderTrack();
        $('arError').textContent = 'Arena enemies live in playground data — switch Scope to "Master + Playground Merged".';
        return;
      }
      return syncBattle(A.history.length ? 'Restored battle (' + A.history.length + ' turn(s) replayed).' : 'Ready. Build a sequence and press GO.');
    }).catch(function (err) { $('arError').textContent = 'Arena setup failed: ' + err.message; });
  }

  function wire() {
    $('arGo').addEventListener('click', go);
    $('arClear').addEventListener('click', function () {
      if (A.busy || A.track.length === 0) return;
      A.track.slice().reverse().forEach(function (s) { removeStep(s.uid); });
    });
    $('arNewBattle').addEventListener('click', function () { newBattle(); });
    $('arAddEnemyBtn').addEventListener('click', addEnemy);
    function setSlots(n) {
      var maxSlots = (A.setup && A.setup.maxSlots) || 8;
      n = Math.max(1, Math.min(maxSlots, n));
      if (n === A.slots || A.busy) return;
      A.slots = n;
      newBattle('Slots: ' + n + ' — battle reset.');
    }
    $('arSlotsMinus').addEventListener('click', function () { setSlots(A.slots - 1); });
    $('arSlotsPlus').addEventListener('click', function () { setSlots(A.slots + 1); });
    $('arStartCurse').addEventListener('change', function () {
      A.startCurse = this.value;
      newBattle(A.startCurse ? 'Starting cursed with ' + this.selectedOptions[0].text + ' — battle reset.' : 'No starting curse — battle reset.');
    });
    $('arAddEnemy').addEventListener('change', renderEnemyPicker);
    $('arLeftItem').addEventListener('change', function () { newBattle('Left hand: ' + ($('arLeftItem').selectedOptions[0] || {}).text + ' — battle reset.'); });
    $('arRightItem').addEventListener('change', function () { newBattle('Right hand: ' + ($('arRightItem').selectedOptions[0] || {}).text + ' — battle reset.'); });
    $('arSeed').addEventListener('change', function () { newBattle('Seed changed — battle reset.'); });
    var scopeSel = $('scopeSelect');
    if (scopeSel) scopeSel.addEventListener('change', arenaInit);
    var resizeTimer = null;
    window.addEventListener('resize', function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(drawStage, 120); });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey) && document.getElementById('viewArena').style.display !== 'none') go();
    });
    wireDnD();
  }

  window.arenaRedraw = drawStage;
  wire();
  renderTrack();
  arenaInit();
})();
`;
