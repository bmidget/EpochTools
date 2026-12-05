import { HOT_RELOAD_CLIENT_SCRIPT } from '../../../shared/src/hotReload.ts';
import { clientLogicSource } from './clientLogic.ts';

/**
 * Narrative Sim browser UI.
 *
 * Every API result can be viewed two ways:
 *  - Visual: board / cause & effect / history / quests / interaction-map views.
 *  - JSON:   the exact, unmodified API response (with copy-to-clipboard).
 *
 * Visual language (kept deliberately small so chains of cause and effect are scannable):
 *   people  (blue)   NPCs and what they say
 *   item    (amber)  key items / key tags the player carries
 *   place   (teal)   monuments, scenarios, landmark shifts, perches: things you act on
 *   memory  (violet) chronicle flags: what the world remembers across epochs
 *   goal    (pink)   quest steps
 * Green / red are status only (done / blocked). Everything else is neutral grey + an icon.
 *
 * NOTE: STYLES and CLIENT_SCRIPT are String.raw templates that are shipped verbatim to the
 * browser, so they must not contain backticks or dollar-brace sequences.
 */

const STYLES = String.raw`
  :root {
    color-scheme: dark;
    --bg: #0b0f15; --panel: #121821; --card: #161d28; --card2: #1a2230; --line: #232d3b; --line2: #2f3a4b;
    --text: #e6e9ef; --muted: #98a2b3; --faint: #667085;
    --people: #60a5fa; --item: #fbbf24; --place: #2dd4bf; --memory: #a78bfa; --goal: #f472b6;
    --ok: #4ade80; --bad: #f87171;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--text); font-size: 13px; }
  header { padding: 10px 20px; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; align-items: center; }
  h1 { margin: 0; font-size: 16px; font-weight: 700; display: flex; gap: 8px; align-items: center; }
  h3 { margin: 0; font-size: 15px; }
  h4 { margin: 4px 0 0; font-size: 13px; }
  main { padding: 14px; max-width: 1680px; margin: 0 auto; }
  .panel { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  .controls { position: sticky; top: 14px; }
  .controls label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
  input, select, button { background: var(--bg); color: var(--text); border: 1px solid var(--line2); border-radius: 6px; padding: 7px; font-size: 13px; font-family: inherit; }
  button { cursor: pointer; background: #e6e9ef; color: #0b0f15; font-weight: 700; border: none; display: inline-flex; gap: 6px; align-items: center; justify-content: center; }
  button:hover:not(:disabled) { background: #fff; }
  button.ghost { background: transparent; color: var(--text); font-weight: 600; border: 1px solid var(--line2); }
  button.ghost:hover:not(:disabled) { background: var(--card2); }
  button.small { padding: 3px 9px; font-size: 12px; }
  button:disabled { opacity: .45; cursor: default; }
  pre { background: #080b10; padding: 12px; border-radius: 6px; overflow: auto; font-size: 12px; margin: 0; }
  hr { border: none; border-top: 1px solid var(--line); width: 100%; margin: 2px 0; }
  .muted { color: var(--muted); } .faint { color: var(--faint); } .small { font-size: 11px; }
  .row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .stack { display: flex; flex-direction: column; gap: 6px; }
  .sub { font-size: 10px; text-transform: uppercase; letter-spacing: .07em; color: var(--faint); font-weight: 700; }

  /* Icons (Phosphor, inlined SVG that inherits currentColor) */
  .ic { display: inline-flex; width: 1.1em; height: 1.1em; flex: none; vertical-align: -0.15em; }
  .ic svg { width: 100%; height: 100%; }
  .ic.lg { width: 1.35em; height: 1.35em; }

  /* Category tokens: the only coloured things on the page */
  .tok { display: inline-flex; align-items: center; gap: 4px; border-radius: 6px; padding: 2px 7px; font-size: 12px; line-height: 1.35;
         border: 1px solid var(--line2); background: #0f141c; color: var(--text); white-space: nowrap; max-width: 100%; }
  .tok > .lbl { overflow: hidden; text-overflow: ellipsis; }
  .tok > .ic { color: var(--c, var(--muted)); }
  .tok.people { --c: var(--people); } .tok.item { --c: var(--item); } .tok.place { --c: var(--place); }
  .tok.memory { --c: var(--memory); } .tok.goal { --c: var(--goal); }
  .tok.people, .tok.item, .tok.place, .tok.memory, .tok.goal {
    border-color: color-mix(in srgb, var(--c) 38%, transparent); background: color-mix(in srgb, var(--c) 10%, #0f141c); }
  .tok.off { background: transparent; border-style: dashed; color: var(--muted); }
  .tok.off > .ic { opacity: .7; }
  .tok .ep { font-size: 10px; font-weight: 700; color: var(--muted); }
  .tok .st-ok { color: var(--ok); } .tok .st-bad { color: var(--bad); }
  .tok.wrap { white-space: normal; }
  .tok.pin { cursor: pointer; }
  .tok.pin:hover { box-shadow: 0 0 0 1px rgba(230,233,239,.55); }
  .tok.pinned { box-shadow: 0 0 0 2px #e6e9ef; }
  .tok.dimmed { opacity: .4; }
  .pin-chip { display: inline-flex; align-items: center; }
  .pin-chip > .tok { border-top-right-radius: 0; border-bottom-right-radius: 0; }
  .pin-x { background: #0f141c; color: var(--muted); border: 1px solid var(--line2); border-left: none; border-radius: 0 6px 6px 0; padding: 2px 5px; height: 100%; align-self: stretch; }
  .pin-x:hover:not(:disabled) { background: var(--card2); color: var(--text); }

  /* Views: tabs, home, setup bars, situation */
  .tabs { display: flex; gap: 2px; flex-wrap: wrap; }
  .tabs .tab { background: transparent; color: var(--muted); font-weight: 600; padding: 6px 12px; border-radius: 8px; font-size: 13px; }
  .tabs .tab:hover { color: var(--text); background: var(--card2); }
  .tabs .tab.on { color: var(--text); background: var(--card2); box-shadow: inset 0 -2px 0 #e6e9ef; }
  .home { max-width: 1100px; margin: 28px auto; display: flex; flex-direction: column; gap: 14px; }
  .home h2 { margin: 0; font-size: 22px; }
  .home p { margin: 0; }
  .home-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; margin-top: 8px; }
  .home-card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 18px; display: flex; flex-direction: column; gap: 10px; }
  .home-card h3 { font-size: 16px; }
  .home-card .home-ic { width: 36px; height: 36px; border-radius: 10px; background: var(--card2); display: grid; place-items: center; color: var(--text); }
  .home-card .home-ic .ic { width: 20px; height: 20px; }
  .home-card p { font-size: 13px; line-height: 1.45; flex: 1; }
  .home-card .stack > button { align-self: flex-start; }
  .home-more { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 6px; }
  .card.setup { margin-bottom: 12px; }
  label.inline { display: inline-flex; gap: 6px; align-items: center; }
  details.legacy > summary { cursor: pointer; }
  details.legacy[open] { display: flex; flex-direction: column; gap: 6px; }
  .trait-toggle { background: transparent; color: var(--muted); border: 1px dashed var(--line2); font-weight: 600; padding: 2px 8px; font-size: 12px; }
  .trait-toggle.on { color: var(--text); border-style: solid; background: #0f141c; }
  .sit-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; align-items: start; margin-top: 10px; }
  .sit-cols h4 { margin: 0; display: flex; gap: 6px; align-items: center; }
  .sit-card { gap: 6px; }
  .away { border-left: 2px solid var(--line2); padding-left: 8px; display: flex; flex-direction: column; gap: 3px; }

  /* Inspector (slide-in panel) */
  main { transition: margin-right .26s cubic-bezier(.2,.8,.3,1); }
  body.insp-open main { margin-right: 484px; }
  .inspector { position: fixed; top: 10px; right: 10px; bottom: 10px; width: 470px; max-width: calc(100vw - 20px); z-index: 30;
               background: var(--panel); border: 1px solid var(--line2); border-radius: 12px; box-shadow: -14px 0 40px rgba(0,0,0,.5);
               display: flex; flex-direction: column; transform: translateX(calc(100% + 24px)); transition: transform .26s cubic-bezier(.2,.8,.3,1); }
  .inspector.open { transform: none; }
  .insp-head { padding: 8px 10px; border-bottom: 1px solid var(--line); display: flex; gap: 6px; align-items: center; }
  .insp-crumbs { display: flex; gap: 2px; align-items: center; flex: 1; min-width: 0; overflow: hidden; }
  .crumb { background: transparent; color: var(--faint); font-weight: 600; padding: 3px 6px; font-size: 12px; white-space: nowrap; }
  .crumb.now { color: var(--text); }
  .crumb:not(.now)::after { content: '›'; margin-left: 6px; color: var(--faint); }
  .insp-body { padding: 12px; overflow: auto; display: flex; flex-direction: column; gap: 14px; flex: 1; }
  .insp-body > * { flex-shrink: 0; }
  .insp-title { font-size: 15px; font-weight: 800; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .insp-title .tok { font-size: 14px; padding: 4px 10px; }
  .insp-sec { display: flex; flex-direction: column; gap: 6px; }
  .entry { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; background: #121923; }
  .entry.used { border-color: rgba(230,233,239,.45); }
  .note { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; font-size: 12px; color: var(--muted); border: 1px solid var(--line2); border-radius: 8px; padding: 6px 9px; }
  .note.bad { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 40%, transparent); }
  .ok-note { margin: 8px 10px 0; color: var(--text); }
  .tok.strike > .lbl { text-decoration: line-through; }
  button.icon-only { padding: 3px 5px; }
  button.danger { color: var(--bad); }
  details.why-d > summary { cursor: pointer; }
  .field { display: flex; flex-direction: column; gap: 4px; }
  .field > label { font-size: 11px; color: var(--muted); font-weight: 600; }
  .chips { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; }
  textarea { width: 100%; background: var(--bg); color: var(--text); border: 1px solid var(--line2); border-radius: 6px; padding: 7px; font: inherit; font-size: 13px; resize: vertical; }
  textarea.mono { font-family: ui-monospace, monospace; font-size: 12px; }
  .impact .stale-note { display: none; }
  .impact.stale { opacity: .5; }
  .impact.stale .stale-note { display: block; opacity: 1; }
  .impact { border: 1px solid var(--line2); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; background: #0f141c; }
  .edit-actions { position: sticky; bottom: -12px; background: var(--panel); padding: 8px 0; border-top: 1px solid var(--line); }
  @media (prefers-reduced-motion: reduce) { .inspector, main { transition: none !important; } }

  /* Sequencer (full-screen hyper-focus) */
  .inspector { z-index: 50; }
  .seq-overlay { position: fixed; inset: 0; z-index: 40; background: rgba(5,7,11,.74); display: none; }
  .seq-overlay.open { display: flex; animation: seq-in .2s ease-out; }
  @keyframes seq-in { from { opacity: 0; } to { opacity: 1; } }
  .seq-panel { margin: 16px; flex: 1; min-width: 0; background: var(--panel); border: 1px solid var(--line2); border-radius: 14px; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 20px 60px rgba(0,0,0,.6); transition: margin-right .26s cubic-bezier(.2,.8,.3,1); }
  body.insp-open .seq-panel { margin-right: 494px; }
  .seq-head { padding: 10px 14px; border-bottom: 1px solid var(--line); display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .seq-scroll { flex: 1; overflow: auto; padding: 24px 52px 28px 56px; }
  .seq-canvas { position: relative; flex: none; }
  .seq-canvas.back { margin-left: auto; }
  .seq-canvas svg.seq-lines { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
  .seq-canvas svg.seq-lines path { fill: none; stroke: #475467; stroke-width: 1.6; transition: d .32s cubic-bezier(.2,.8,.3,1), opacity .25s, stroke .2s; }
  .seq-canvas svg.seq-lines path.neg { stroke-dasharray: 5 4; stroke: #7f3b3b; }
  .seq-canvas svg.seq-lines path.on { stroke: #e6e9ef; stroke-width: 2.4; }
  .seq-canvas svg.seq-lines path.dim { opacity: .15; }
  .seq-box { position: absolute; left: 0; top: 0; width: 244px; height: 88px; background: var(--card); border: 1px solid var(--line2); border-left: 4px solid var(--c, var(--line2));
             border-radius: 10px; padding: 6px 10px; display: flex; flex-direction: column; gap: 3px; cursor: pointer;
             transition: transform .32s cubic-bezier(.2,.8,.3,1), opacity .28s, box-shadow .2s; }
  .seq-box:hover { border-color: #98a2b3; border-left-color: var(--c, #98a2b3); }
  .seq-box.people { --c: var(--people); } .seq-box.item { --c: var(--item); } .seq-box.place { --c: var(--place); }
  .seq-box.memory { --c: var(--memory); } .seq-box.goal { --c: var(--goal); }
  .seq-box.root { box-shadow: 0 0 0 1px rgba(230,233,239,.35); }
  .seq-box.sel { box-shadow: 0 0 0 2px #e6e9ef; }
  .seq-box.dim { opacity: .32; }
  .seq-box.absent { border-style: dashed; border-left-style: solid; }
  .seq-box.absent .ttl, .seq-box.absent .sb { opacity: .6; }
  .seq-box .via { font-size: 10px; line-height: 1.5; padding-bottom: 1px; color: var(--faint); display: flex; gap: 4px; align-items: center; white-space: nowrap; overflow: hidden; text-transform: uppercase; letter-spacing: .04em; font-weight: 700; }
  .seq-box .via.neg { color: var(--bad); }
  .seq-box .via-flag { display: inline-flex; gap: 2px; align-items: center; color: var(--memory); text-transform: none; letter-spacing: 0; font-weight: 600; }
  .seq-box .ttl { font-weight: 700; font-size: 12.5px; display: flex; gap: 6px; align-items: center; min-width: 0; }
  .seq-box .ttl .lbl { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .seq-box .ttl > .ic:first-child { color: var(--c, var(--muted)); }
  .seq-box .sb { font-size: 11px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .seq-box .nd { display: flex; gap: 3px; align-items: center; overflow: hidden; flex-wrap: nowrap; }
  .seq-box .nd .tok { font-size: 10.5px; padding: 0 5px; }
  .seq-box .nd > .small { white-space: nowrap; flex: none; }
  .seq-toggle { position: absolute; right: -14px; top: 50%; transform: translateY(-50%); min-width: 28px; height: 22px; border-radius: 11px; font-size: 11px; padding: 0 6px;
                background: var(--panel); color: var(--text); border: 1px solid var(--line2); font-weight: 700; }
  .seq-toggle:hover:not(:disabled) { background: var(--card2); }
  .seq-toggle.left { right: auto; left: -14px; }
  .seq-cap { position: absolute; right: -38px; top: 50%; transform: translateY(-50%); font-size: 9.5px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em;
             color: var(--faint); border: 1px solid var(--line2); border-left: 3px solid var(--faint); border-radius: 4px; padding: 1px 5px; background: var(--panel); }
  .seq-cap.left { right: auto; left: -42px; border-left: 1px solid var(--line2); border-right: 3px solid var(--faint); }
  .seq-cap.bad { color: var(--bad); border-color: var(--bad); }
  .seq-endbanner { display: none; align-items: center; gap: 8px; font-size: 12px; color: var(--text); border: 1px solid var(--line2); border-radius: 8px; padding: 6px 10px; margin-bottom: 18px; width: fit-content; background: var(--card); }
  .seq-endbanner.show { display: inline-flex; }
  .seq-endbanner.back { margin-left: auto; }
  .seq-endbanner .ic { color: var(--ok); }
  .seq-endbanner.pulse { animation: changed-flash 1.4s ease-out; }
  .seq-scroll { display: flex; flex-direction: column; }
  .seq-head button.ended { opacity: .7; }
  .seq-more { position: absolute; left: 0; top: 0; transition: transform .32s cubic-bezier(.2,.8,.3,1); }
  .seq-foot { border-top: 1px solid var(--line); padding: 10px 14px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; min-height: 52px; }
  @media (prefers-reduced-motion: reduce) { .seq-box, .seq-more, .seq-canvas svg.seq-lines path, .seq-panel { transition: none !important; } .seq-overlay.open { animation: none; } }

  /* Focus lens */
  .focus-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; width: 100%; padding-top: 6px; border-top: 1px solid var(--line); }
  .focus-row .lbl-f { font-size: 10px; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; color: var(--text); display: inline-flex; gap: 5px; align-items: center; }
  .hidden-note { font-size: 11px; color: var(--faint); display: inline-flex; gap: 4px; align-items: center; }
  .picker { position: absolute; right: 0; top: calc(100% + 4px); width: 440px; max-height: 460px; overflow: auto; z-index: 20;
            background: var(--panel); border: 1px solid var(--line2); border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 8px;
            box-shadow: 0 12px 32px rgba(0,0,0,.5); }
  .picker input { width: 100%; }
  .picker .grp { display: flex; flex-wrap: wrap; gap: 4px; }
  .ep-tag { display: inline-flex; align-items: center; gap: 3px; font-size: 10px; font-weight: 800; color: var(--muted); border: 1px solid var(--line2); border-radius: 4px; padding: 1px 5px; white-space: nowrap; }
  .ok { color: var(--ok); } .bad { color: var(--bad); }
  .badge { display: inline-flex; align-items: center; gap: 3px; border-radius: 4px; padding: 1px 6px; font-size: 10px; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; border: 1px solid var(--line2); color: var(--muted); }

  /* Cause -> effect chains */
  .chain { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .chain > .arr { color: var(--faint); }
  .chain .because { color: var(--faint); font-size: 11px; font-style: italic; }
  .plus { color: var(--faint); font-weight: 700; }

  /* Output header + Visual/JSON toggle */
  .out-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .seg { display: inline-flex; border: 1px solid var(--line2); border-radius: 7px; overflow: hidden; }
  .seg button { background: transparent; color: var(--muted); border-radius: 0; padding: 5px 12px; font-weight: 600; }
  .seg button.on { background: #e6e9ef; color: #0b0f15; }
  #status { font-size: 12px; color: var(--muted); }

  /* Layout */
  .visual { display: flex; flex-direction: column; gap: 18px; }
  .bar { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; position: sticky; top: 0; z-index: 5; background: var(--panel); padding: 6px 0 8px; border-bottom: 1px solid var(--line); }
  .bar .nav button { background: transparent; color: var(--muted); font-weight: 600; padding: 4px 8px; font-size: 12px; }
  .bar .nav button:hover { color: var(--text); background: var(--card2); }
  .bar .play { margin-left: auto; display: flex; gap: 6px; align-items: center; position: relative; }
  details.section { scroll-margin-top: 92px; }
  details.section > summary { list-style: none; cursor: pointer; }
  details.section > summary::-webkit-details-marker { display: none; }
  details.section > summary .chev { margin-right: -2px; }
  .sec-body { display: flex; flex-direction: column; gap: 8px; padding: 8px 0 0; }
  .sec-head { display: flex; align-items: center; gap: 8px; padding-bottom: 2px; border-radius: 6px; }
  .sec-head:hover h3 { color: #fff; }
  .sec-head h3 { display: flex; gap: 7px; align-items: center; }
  .sec-head .hint { color: var(--faint); font-size: 12px; }
  .sec-tools { margin-left: auto; display: flex; gap: 4px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
  .cols2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 12px; align-items: start; }
  .banner { border-radius: 10px; padding: 12px 14px; display: flex; gap: 10px; align-items: center; font-size: 14px; font-weight: 700; background: var(--card); border: 1px solid var(--line); }
  .banner .ic { width: 22px; height: 22px; }
  .empty { color: var(--muted); padding: 4px 0; }

  /* Expandable cards */
  details.xcard { background: var(--card); border: 1px solid var(--line); border-radius: 10px; scroll-margin-top: 56px; }
  details.xcard > summary { list-style: none; cursor: pointer; padding: 9px 11px; display: flex; flex-direction: column; gap: 6px; border-radius: 10px; }
  details.xcard > summary::-webkit-details-marker { display: none; }
  details.xcard > summary:hover { background: var(--card2); }
  details.xcard > summary:focus-visible { outline: 2px solid #e6e9ef; outline-offset: 1px; }
  details.xcard[open] > summary { border-bottom: 1px solid var(--line); border-radius: 10px 10px 0 0; }
  details.xcard.fog { border-style: dashed; }
  details.xcard.inner { background: #121923; }
  .xbody { padding: 10px 11px; display: flex; flex-direction: column; gap: 8px; }
  .xhead { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .xhead > .row { flex-wrap: nowrap; min-width: 0; }
  .xtitle { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chev { color: var(--faint); display: inline-flex; transition: transform .22s cubic-bezier(.2,.8,.3,1); }
  details[open] > summary .chev { transform: rotate(90deg); }
  .kind-ic { color: var(--muted); display: inline-flex; }
  .card-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 10px; align-items: start; }
  .card-grid > details.xcard.wide[open] { grid-column: 1 / -1; }

  /* "What just changed": neutral flash, then a calm outline + note until the next action */
  @keyframes changed-flash {
    0%, 12% { box-shadow: 0 0 0 2px rgba(230,233,239,.9), 0 0 20px rgba(230,233,239,.25); }
    100% { box-shadow: 0 0 0 1px rgba(230,233,239,.45); }
  }
  details.xcard.changed, .card.changed { box-shadow: 0 0 0 1px rgba(230,233,239,.45); animation: changed-flash 2.2s ease-out; }
  .settled, .settled .flash { animation: none !important; }
  .delta { font-size: 11px; color: var(--text); display: flex; gap: 5px; align-items: center; }
  .delta .ic { color: var(--text); }
  .flash { animation: changed-flash 2.2s ease-out; }
  .progress { height: 5px; width: 64px; background: var(--line2); border-radius: 999px; overflow: hidden; }
  .progress > div { height: 100%; background: var(--goal); }
  @media (prefers-reduced-motion: reduce) {
    details.xcard.changed, .card.changed, .flash { animation: none !important; }
    .chev { transition: none !important; }
  }

  /* Overview */
  .facts { display: flex; gap: 14px; flex-wrap: wrap; color: var(--muted); font-size: 12px; }
  .facts span { display: inline-flex; gap: 5px; align-items: center; }
  .facts b { color: var(--text); font-weight: 600; }
  .stepper { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .step-ep { display: inline-flex; gap: 6px; align-items: center; border: 1px solid var(--line2); border-radius: 8px; padding: 5px 10px; color: var(--muted); }
  .step-ep.now { border-color: #e6e9ef; color: var(--text); font-weight: 700; }
  .step-ep.done { opacity: .75; }
  .items-row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }

  /* Cause & effect */
  .ce-col { display: flex; flex-direction: column; gap: 8px; }
  .ce-col > h4 { display: flex; gap: 6px; align-items: center; margin: 0; }
  .ce-row { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: #121923; }
  .ce-row .res { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .ce-row .why { padding-left: 14px; border-left: 2px solid var(--line2); margin-left: 4px; display: flex; flex-direction: column; gap: 4px; }
  .opt { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: start; }
  .when { font-size: 10px; font-weight: 800; color: var(--faint); text-transform: uppercase; letter-spacing: .05em; }

  /* World board */
  .roster { display: flex; gap: 12px; flex-wrap: wrap; color: var(--muted); font-size: 12px; }
  .roster span { display: inline-flex; gap: 5px; align-items: center; }
  .roster b { color: var(--text); }
  .board { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; align-items: start; }
  .biome { border: 1px solid var(--line); border-radius: 10px; background: var(--panel); display: flex; flex-direction: column; }
  .biome-head { padding: 8px 11px; display: flex; justify-content: space-between; align-items: center; gap: 8px; border-bottom: 1px solid var(--line); }
  .biome-head .name { font-weight: 800; display: inline-flex; gap: 7px; align-items: center; }
  .biome-body { padding: 8px; display: flex; flex-direction: column; gap: 6px; }
  .line-quote { font-size: 12px; color: #cfd6e2; font-style: italic; }
  .bubble { background: var(--card2); border-radius: 10px 10px 10px 2px; padding: 6px 10px; font-size: 13px; line-height: 1.35; }
  .crisis { font-size: 12px; color: var(--muted); display: flex; gap: 6px; align-items: flex-start; }
  .epoch-row { font-size: 12px; color: var(--muted); display: flex; gap: 6px; align-items: center; }
  .epoch-row.now { color: var(--text); font-weight: 600; }
  .odds { display: flex; height: 6px; border-radius: 999px; overflow: hidden; background: var(--line2); gap: 2px; }
  .odds > div { height: 100%; background: #475467; }
  .odds > div.rolled { background: var(--place); }
  .scn { display: grid; grid-template-columns: 38px 1fr; gap: 8px; font-size: 12px; padding: 5px 6px; border-radius: 6px; }
  .scn.rolled { background: color-mix(in srgb, var(--place) 8%, transparent); outline: 1px solid color-mix(in srgb, var(--place) 35%, transparent); }
  .scn.not { opacity: .55; }
  .states { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
  .xf { display: flex; gap: 6px; align-items: center; font-size: 11px; color: var(--muted); padding-left: 10px; }
  .result-line { font-size: 12px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }

  /* Dialogue trace */
  .trace { display: flex; flex-direction: column; gap: 4px; }
  .trace-row { display: grid; grid-template-columns: 74px 1fr; gap: 8px; align-items: start; font-size: 12px; padding: 4px 6px; border-radius: 6px; }
  .trace-row.used { background: var(--card2); }
  .trace-row > div, .ce-row .res, .chain { min-width: 0; }
  .trace-row .row { min-width: 0; }
  .trace-row .status { font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: .04em; color: var(--faint); }
  .trace-row .status.used { color: var(--ok); } .trace-row .status.blocked { color: var(--bad); }

  /* Quests */
  .qchain { display: flex; align-items: stretch; gap: 8px; overflow-x: auto; padding-bottom: 4px; }
  .qstep { flex: 1 1 230px; min-width: 210px; max-width: 340px; border: 1px solid var(--line2); border-radius: 8px; padding: 8px; display: flex; flex-direction: column; gap: 6px; background: #121923; }
  .qstep.done { border-color: color-mix(in srgb, var(--goal) 45%, transparent); }

  /* Interaction map */
  .map-wrap { display: flex; flex-direction: column; gap: 8px; }
  .map-scroll { overflow: auto; border: 1px solid var(--line); border-radius: 10px; background: #090c12; max-height: 720px; }
  .map-side { display: grid; grid-template-columns: minmax(220px, 1.1fr) minmax(0, 2fr); gap: 6px 18px; align-items: start; }
  .map-side .links { display: flex; flex-direction: column; gap: 6px; }
  .linkgroup { display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; }
  .linkgroup .sub { min-width: 70px; }
  .linklist { display: flex; flex-wrap: wrap; gap: 4px; }
  .linklist button { background: transparent; border: none; padding: 0; }
  .map-tools { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; font-size: 12px; color: var(--muted); }
  .map-tools label { display: inline-flex; gap: 5px; align-items: center; cursor: pointer; }
  .legend { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  svg.map text { font-family: ui-sans-serif, system-ui, sans-serif; pointer-events: none; }
  svg.map .node { cursor: pointer; }
  svg.map .node rect.body { fill: #121923; stroke: #2f3a4b; stroke-width: 1.2; }
  svg.map .node:hover rect.body { stroke: #e6e9ef; }
  svg.map .node.on rect.body { fill: #1b1530; stroke: #a78bfa; }
  svg.map .node.rolled rect.body, svg.map .node.spoken rect.body, svg.map .node.done rect.body { stroke: #98a2b3; stroke-width: 2; }
  svg.map .node.absent { opacity: .35; }
  svg.map .node.absent rect.body { stroke-dasharray: 4 3; }
  svg.map .node.notRolled { opacity: .55; }
  svg.map .node.warn rect.body { stroke-dasharray: 5 3; }
  svg.map .node.issue rect.body { stroke: #f87171; stroke-width: 2.2; }
  svg.map .node.focus rect.body { stroke: #fff; stroke-width: 2.4; }
  svg.map .node.dim { opacity: .12; }
  svg.map path.edge { fill: none; stroke: #475467; stroke-width: 1.3; opacity: .7; }
  svg.map path.edge.blocks { stroke-dasharray: 4 3; }
  svg.map path.edge.triggers, svg.map path.edge.state { stroke-dasharray: 6 4; }
  svg.map path.edge.dim { opacity: .05; }
  svg.map path.edge.up { stroke: #cbd5e1; stroke-width: 2; opacity: 1; stroke-dasharray: 5 4; }
  svg.map path.edge.down { stroke: #ffffff; stroke-width: 2.2; opacity: 1; stroke-dasharray: none; }
  svg.map .col-title { fill: #667085; font-size: 10px; font-weight: 700; letter-spacing: .07em; }
  .detail ul { margin: 4px 0 0; padding-left: 16px; font-size: 12px; }
  .warn-item { border-left: 2px solid var(--line2); padding: 3px 8px; font-size: 12px; color: var(--muted); }
  .warn-item.bad { border-left-color: var(--bad); color: var(--text); }
  .carry-item { flex-direction: row !important; align-items: center; gap: 6px !important; color: var(--text) !important; cursor: pointer; font-size: 12px !important; }
  .carry-item input { margin: 0; }
`;

const CLIENT_SCRIPT = String.raw`
'use strict';
const $ = (id) => document.getElementById(id);
const STORE_KEY = 'narrativeSim.last';
const FOCUS_KEY = 'narrativeSim.focus';
const OPEN_KEY = 'narrativeSim.open';
const MODE_KEY = 'narrativeSim.mode';
const ICONS = window.__NARRATIVE_ICONS__ || {};

/* ---------- visual language ---------- */
const CAT = {
  people: { icon: 'chat-circle-dots', label: 'People' },
  item:   { icon: 'key', label: 'Items' },
  place:  { icon: 'bank', label: 'Places' },
  memory: { icon: 'flag', label: 'Memory (flags)' },
  goal:   { icon: 'scroll', label: 'Goals (quests)' },
};
// Interaction-map node kinds -> category + icon
const KIND = {
  keyTag:    { cat: 'item',   icon: 'key',              label: 'Key item' },
  monument:  { cat: 'place',  icon: 'bank',             label: 'Monument' },
  scenario:  { cat: 'place',  icon: 'dice-five',        label: 'Scenario' },
  transform: { cat: 'place',  icon: 'arrows-clockwise', label: 'Landmark shift' },
  perch:     { cat: 'place',  icon: 'ear',              label: 'Eavesdrop' },
  dialogue:  { cat: 'people', icon: 'chat-circle-dots', label: 'Dialogue' },
  combat:    { cat: null,     icon: 'sword',            label: 'Combat' },
  questStep: { cat: 'goal',   icon: 'scroll',           label: 'Quest step' },
  flag:      { cat: 'memory', icon: 'flag',             label: 'Flag' },
};
const CAT_COLOR = { people: '#60a5fa', item: '#fbbf24', place: '#2dd4bf', memory: '#a78bfa', goal: '#f472b6' };
const TIER_NAMES = { 1: 'Personal history', 2: 'Trait / item', 3: 'Local crisis' };

const state = {
  mode: localStorage.getItem(MODE_KEY) === 'json' ? 'json' : 'visual',
  last: null,
  narrative: {},
  open: new Set(),
  closed: new Set(),
  carry: new Set(),
  prev: null,
  busy: false,
  pins: [],          // focus lens: entity keys like 'item:clear_sand', 'place:desert_boulder'
  pinMode: 'any',    // 'any' = involves any pin, 'all' = involves every pin
  renderedResp: null,
};
let FRESH = true;    // true only on the first render of a new response (flashes/animations)
let LENS = null;     // focus lens for the current render (see buildLens)
function saveUiState() {
  sessionStorage.setItem(FOCUS_KEY, JSON.stringify({ pins: state.pins, mode: state.pinMode }));
  sessionStorage.setItem(OPEN_KEY, JSON.stringify({ open: Array.from(state.open), closed: Array.from(state.closed) }));
}
function loadUiState() {
  try {
    const f = JSON.parse(sessionStorage.getItem(FOCUS_KEY) || 'null');
    if (f) { state.pins = f.pins || []; state.pinMode = f.mode === 'all' ? 'all' : 'any'; }
    const o = JSON.parse(sessionStorage.getItem(OPEN_KEY) || 'null');
    if (o) { state.open = new Set(o.open || []); state.closed = new Set(o.closed || []); }
  } catch { /* ignore */ }
}

/* ---------- tiny DOM helpers (textContent only, so data can never inject markup) ---------- */
function applyProps(node, props) {
  if (!props) return;
  for (const k of Object.keys(props)) {
    const v = props[k];
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.setAttribute('class', v);
    else if (k === 'text') node.textContent = String(v);
    else if (k === 'style' && typeof v === 'object') {
      for (const sk of Object.keys(v)) node.style.setProperty(sk, v[sk]);
    } else if (k.slice(0, 2) === 'on' && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
}
function appendKids(node, kids) {
  for (const c of kids.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
}
function fill(node, ...kids) { node.replaceChildren(); appendKids(node, kids); return node; }
function el(tag, props, ...kids) { const n = document.createElement(tag); applyProps(n, props); appendKids(n, kids); return n; }
const SVGNS = 'http://www.w3.org/2000/svg';
function sv(tag, props, ...kids) { const n = document.createElementNS(SVGNS, tag); applyProps(n, props); appendKids(n, kids); return n; }

/* ---------- icons ---------- */
const iconCache = new Map();
function iconSvg(name) {
  if (!ICONS[name]) return null;
  if (!iconCache.has(name)) iconCache.set(name, new DOMParser().parseFromString(ICONS[name], 'image/svg+xml').documentElement);
  return document.importNode(iconCache.get(name), true);
}
function ic(name, cls) {
  const svg = iconSvg(name);
  return el('span', { class: 'ic' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true' }, svg);
}
const BIOME_ICON_HINTS = [
  ['forest', 'tree-evergreen'], ['organic', 'tree-evergreen'], ['overgrowth', 'tree-evergreen'],
  ['desert', 'cactus'], ['arid', 'cactus'], ['dune', 'cactus'],
  ['fire', 'mountains'], ['volcan', 'mountains'], ['mountain', 'mountains'],
  ['tundra', 'snowflake'], ['frozen', 'snowflake'], ['ice', 'snowflake'], ['snow', 'snowflake'],
];
function biomeIcon(biome) {
  const hay = (biome.id + ' ' + (biome.tags || []).join(' ')).toLowerCase();
  const hit = BIOME_ICON_HINTS.find(([k]) => hay.includes(k));
  return hit ? hit[1] : 'globe-hemisphere-west';
}


/* ---------- tokens: coloured by category, everything else neutral ---------- */
function tok(cat, icon, label, opts) {
  opts = opts || {};
  const focus = opts.focus || null;
  const pinned = focus && state.pins.includes(focus);
  const t = el('span', { class: 'tok ' + (cat || '') + (opts.off ? ' off' : '') + (opts.wrap ? ' wrap' : '') + (opts.cls ? ' ' + opts.cls : '') + (focus ? ' pin' : '') + (pinned ? ' pinned' : ''),
    title: ((opts.title || label) + (!focus ? '' : opts.pinOnClick ? (pinned ? ' · click to unpin' : ' · click to focus on this') : opts.inspectOnly ? '' : ' · click to inspect · shift+click to focus')) },
    icon ? ic(icon) : null,
    el('span', { class: 'lbl', text: label }),
    opts.ep ? el('span', { class: 'ep', text: opts.ep }) : null,
    opts.status === 'ok' ? ic('check-circle', 'st-ok') : opts.status === 'bad' ? ic('x-circle', 'st-bad') : null);
  if (focus) t.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (opts.onPick) opts.onPick(focus); else if (opts.pinOnClick || (e.shiftKey && !opts.inspectOnly)) togglePin(focus); else inspect(focus); });
  return t;
}
function itemName(N, tag) { const names = N.itemsForTag(tag); return names.length ? names[0] : tag; }
function itemTok(N, tag, opts) {
  const names = N.itemsForTag(tag);
  return tok('item', 'key', itemName(N, tag), Object.assign({ focus: 'item:' + tag, title: itemName(N, tag) + ' (key tag ' + tag + (names.length ? '' : ', no item grants this') + ')' }, opts || {}));
}
function flagTok(flag, opts) { return tok('memory', 'flag', flag, Object.assign({ focus: 'flag:' + flag, title: 'Flag ' + flag }, opts || {})); }
function placeTok(name, opts) { return tok('place', (opts && opts.icon) || 'bank', name, opts); }
function personTok(name, opts) { return tok('people', (opts && opts.icon) || 'chat-circle-dots', name, opts); }
function goalTok(label, opts) { return tok('goal', 'scroll', label, opts); }
function neutralTok(icon, label, opts) { return tok(null, icon, label, opts); }
function epTag(n, title) { return el('span', { class: 'ep-tag', title: title || null }, ic('hourglass'), 'E' + n); }
function arrow() { return ic('arrow-right', 'arr'); }
/**
 * Cause -> effect row. Each argument is one step; an array is a group shown side by side
 * (e.g. [E1, Wind Bellows, +, Monolith]). Arrows go between steps, never around "because".
 */
function chainRow(...parts) {
  const out = el('div', { class: 'chain' });
  let first = true, prevBecause = false;
  for (const p of parts) {
    const group = (Array.isArray(p) ? p.flat(Infinity) : [p]).filter((x) => x !== null && x !== undefined && x !== false);
    if (!group.length) continue;
    const isBecause = group.length === 1 && group[0].classList && group[0].classList.contains('because');
    if (!first && !isBecause && !prevBecause) out.appendChild(arrow());
    group.forEach((g) => out.appendChild(typeof g === 'object' ? g : document.createTextNode(String(g))));
    first = false;
    prevBecause = isBecause;
  }
  return out;
}
function pgBadge(origin) { return origin === 'playground' ? el('span', { class: 'badge', title: 'Playground-only data (never exported)' }, ic('flask'), 'PG') : null; }
function stat(icon, text, title) { return el('span', { class: 'faint small', title: title || null, style: { display: 'inline-flex', gap: '4px', 'align-items': 'center' } }, icon ? ic(icon) : null, text); }

/* ---------- sections, expandable cards, animation ---------- */
function scrollToId(id) {
  const t = document.getElementById(id);
  if (!t) return;
  for (let p = t; p; p = p.parentElement) if (p.tagName === 'DETAILS') setOpen(p, true, true);
  t.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
const REDUCED_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Animated open/close for a details.xcard (height + fade), interruptible mid-flight. */
function setOpen(d, open, quiet) {
  const body = d.querySelector(':scope > .xbody');
  const key = d.dataset.key;
  if (key && !quiet) {
    if (open) { state.open.add(key); state.closed.delete(key); } else { state.open.delete(key); state.closed.add(key); }
  } else if (key && open) { state.open.add(key); state.closed.delete(key); }
  saveUiState();
  if (d._anim) { d._anim.cancel(); d._anim = null; body.style.overflow = ''; }
  if (d.open === open) return;
  if (REDUCED_MOTION || !body || !body.animate) { d.open = open; return; }
  body.style.overflow = 'hidden';
  const done = () => { body.style.overflow = ''; d._anim = null; };
  if (open) {
    d.open = true;
    const cs = getComputedStyle(body);
    const h = body.scrollHeight;
    d._anim = body.animate([
      { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 },
      { height: h + 'px', paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, opacity: 1 },
    ], { duration: h > 900 ? 320 : 260, easing: 'cubic-bezier(.2,.8,.3,1)' });
    d._anim.onfinish = done;
  } else {
    const cs = getComputedStyle(body);
    const h = body.offsetHeight;
    d._anim = body.animate([
      { height: h + 'px', paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, opacity: 1 },
      { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 },
    ], { duration: 200, easing: 'cubic-bezier(.4,0,.8,.4)' });
    d._anim.onfinish = () => { d.open = false; done(); };
  }
}
/**
 * Compact card that expands on click. Open/closed state is remembered by key for the
 * session, so re-rolling or stepping epochs keeps the cards you were inspecting open.
 */
function xcard(key, opts, summaryKids, bodyKids) {
  opts = opts || {};
  const changes = (opts.changes || []).filter(Boolean);
  const d = el('details', { class: 'xcard ' + (opts.cls || '') + (changes.length ? ' changed' + (FRESH ? '' : ' settled') : ''), id: opts.id || null });
  d.dataset.key = key;
  if (state.open.has(key) || (opts.defaultOpen && !state.closed.has(key))) d.open = true;
  const summary = el('summary', { title: 'Click to expand / collapse' }, summaryKids,
    changes.length ? el('div', { class: 'delta' }, ic('sparkle'), el('span', { text: changes.join(' · ') })) : null);
  summary.addEventListener('click', (e) => { e.preventDefault(); setOpen(d, !d.open); });
  d.appendChild(summary);
  d.appendChild(el('div', { class: 'xbody' }, bodyKids));
  return d;
}
function xhead(icon, title, left, right) {
  return el('div', { class: 'xhead' },
    el('span', { class: 'row', style: { gap: '6px' } }, el('span', { class: 'chev' }, ic('caret-right')),
      icon ? el('span', { class: 'kind-ic' }, ic(icon)) : null, el('span', { class: 'xtitle', text: title, title }), left),
    el('span', { class: 'row', style: { gap: '5px' } }, right));
}
/** Collapsible section. opts: { hidden: number of things hidden by the focus lens }. */
function section(id, icon, title, hint, ...body) {
  let opts = {};
  if (body.length && body[0] && body[0].__sectionOpts) opts = body.shift();
  const key = 'sec:' + id;
  const d = el('details', { class: 'section', id: 'sec-' + id });
  d.dataset.key = key;
  if (!state.closed.has(key)) d.open = true;
  const summary = el('summary', { class: 'sec-head', title: 'Click to show / hide this section' },
    el('span', { class: 'chev' }, ic('caret-right')), el('h3', null, ic(icon, 'lg'), title),
    hint ? el('span', { class: 'hint', text: hint }) : null,
    opts.hidden ? el('span', { class: 'hidden-note' }, ic('eye'), opts.hidden + ' hidden by focus') : null);
  summary.addEventListener('click', (e) => { e.preventDefault(); setOpen(d, !d.open); });
  d.appendChild(summary);
  d.appendChild(el('div', { class: 'xbody sec-body' }, body));
  return d;
}
function secOpts(hidden) { return { __sectionOpts: true, hidden }; }
function withExpandTools(sectionEl) {
  const set = (open) => sectionEl.querySelectorAll('details.xcard').forEach((d) => setOpen(d, open));
  const btn = (icon, title, open) => el('button', { class: 'ghost small', title, onclick: (e) => { e.preventDefault(); e.stopPropagation(); if (!sectionEl.open) setOpen(sectionEl, true); set(open); } }, ic(icon));
  sectionEl.querySelector('.sec-head').appendChild(el('span', { class: 'sec-tools' }, btn('arrows-out-simple', 'Expand all cards', true), btn('arrows-in-simple', 'Collapse all cards', false)));
  return sectionEl;
}
function navBar(items, play, N, ctx) {
  return el('div', { class: 'bar' },
    el('span', { class: 'nav row' }, items.map(([id, icon, label]) => el('button', { onclick: () => scrollToId('sec-' + id) }, ic(icon), label))),
    el('span', { class: 'play' }, N ? focusPicker(N, ctx) : null, play),
    N ? focusRow(N) : null);
}

/* ---------- campaign definitions ---------- */
async function getNarrative(scope) {
  if (!state.narrative[scope]) {
    const res = await fetch('/api/narrative?scope=' + encodeURIComponent(scope));
    if (!res.ok) throw new Error('Could not load campaign definitions (HTTP ' + res.status + ')');
    state.narrative[scope] = indexNarrative(await res.json());
  }
  return state.narrative[scope];
}
/** Every thing that can set a flag, grouped by owner, as category tokens. */
function setterToks(N, flag, overlay) {
  const groups = new Map();
  for (const id of N.setters.get('flag:' + flag) || []) {
    const n = N.nodeById.get(id);
    if (!n) continue;
    const key = n.kind === 'dialogue' ? 'npc:' + n.npcId : id;
    if (!groups.has(key)) groups.set(key, { n, ids: [] });
    groups.get(key).ids.push(id);
  }
  if (!groups.size) return el('span', { class: 'bad small', text: 'nothing sets this' });
  return Array.from(groups.values()).map(({ n, ids }) => {
    const absent = overlay && ids.every((id) => (overlay.cls.get(id) || []).includes('absent'));
    const opts = { off: absent, title: (absent ? 'Not in this seed. ' : '') + ids.map((id) => (N.nodeById.get(id) || {}).label).join(' · ') };
    if (n.kind === 'dialogue') return personTok('Talk to ' + firstName((N.npcById.get(n.npcId) || { npc: { name: n.npcId } }).npc.name) + (ids.length > 1 ? ' (' + ids.length + ' lines)' : ''), Object.assign({ focus: 'person:' + n.npcId }, opts));
    if (n.kind === 'combat') return neutralTok('sword', n.label, opts);
    return placeTok(n.kind === 'transform' ? 'Shift ' + n.label : n.label, Object.assign({ icon: KIND[n.kind].icon, focus: n.interactableId ? 'place:' + n.interactableId : n.townId ? 'town:' + n.townId : null }, opts));
  });
}

/* ---------- FOCUS LENS: show only what involves the pinned things ---------- */
function entityLabel(N, key) {
  const i = key.indexOf(':');
  const kind = key.slice(0, i), id = key.slice(i + 1);
  if (kind === 'item') return { cat: 'item', icon: 'key', label: itemName(N, id) };
  if (kind === 'flag') return { cat: 'memory', icon: 'flag', label: id };
  if (kind === 'place') return { cat: 'place', icon: 'bank', label: (N.interById.get(id) || { name: id }).name };
  if (kind === 'person') return { cat: 'people', icon: 'user', label: (N.npcById.get(id) || { npc: { name: id } }).npc.name };
  if (kind === 'town') return { cat: null, icon: 'house-line', label: (N.townById.get(id) || { name: id }).name };
  if (kind === 'goal') return { cat: 'goal', icon: 'scroll', label: (N.questById.get(id) || { title: id }).title };
  if (kind === 'node') {
    const n = N.nodeById.get(id);
    if (n) { const k = KIND[n.kind] || KIND.flag; return { cat: k.cat, icon: k.icon, label: n.kind === 'dialogue' ? firstName((N.npcById.get(n.npcId) || { npc: { name: n.npcId } }).npc.name) + ' · ' + n.entryId : n.label }; }
  }
  return { cat: null, icon: 'question', label: id };
}
function togglePin(key) {
  const i = state.pins.indexOf(key);
  if (i >= 0) state.pins.splice(i, 1); else state.pins.push(key);
  saveUiState();
  render();
}
function clearPins() { state.pins = []; saveUiState(); render(); }
function setPinMode(mode) { state.pinMode = mode; saveUiState(); render(); }

function focusRow(N) {
  if (!state.pins.length) return null;
  return el('div', { class: 'focus-row' },
    el('span', { class: 'lbl-f' }, ic('eye'), 'Focus'),
    state.pins.map((k) => {
      const e = entityLabel(N, k);
      return el('span', { class: 'pin-chip' }, tok(e.cat, e.icon, e.label, { focus: k, inspectOnly: true, title: e.label + ' · click to inspect' }),
        el('button', { class: 'pin-x', title: 'Remove ' + e.label + ' from focus', onclick: (ev) => { ev.stopPropagation(); togglePin(k); } }, ic('x')));
    }),
    state.pins.length > 1 ? el('span', { class: 'seg', title: 'Any: show what involves any pin. All: only what links every pin.' },
      el('button', { class: state.pinMode === 'any' ? 'on small' : 'small', onclick: () => setPinMode('any') }, 'any'),
      el('button', { class: state.pinMode === 'all' ? 'on small' : 'small', onclick: () => setPinMode('all') }, 'all')) : null,
    el('button', { class: 'ghost small', onclick: () => clearPins() }, 'Clear'),
    el('span', { class: 'hidden-note', text: 'Showing only what causes or is caused by ' + (state.pinMode === 'all' && state.pins.length > 1 ? 'all' : 'any') + ' of these.' }));
}
/** Searchable list of everything you can focus on. */
function focusPicker(N, ctx, opts) {
  opts = opts || {};
  const wrap = el('span', { style: { position: 'relative' } });
  const panel = el('div', { class: 'picker', style: Object.assign({ display: 'none' }, opts.left ? { left: '0', right: 'auto' } : {}) });
  const input = el('input', { placeholder: 'Search people, places, items, flags, quests…' });
  const list = el('div', { class: 'stack' });
  const present = ctx ? { place: ctx.presentMonuments, town: ctx.presentTowns } : null;
  const groups = [
    ['Items', Array.from(new Set(N.keyItems.map((i) => i.overworldKeyTag))).map((t) => 'item:' + t)],
    ['Places', N.interactables.map((i) => 'place:' + i.id)],
    ['People', Array.from(N.npcById.keys()).map((id) => 'person:' + id)],
    ['Towns', N.towns.map((t) => 'town:' + t.id)],
    ['Quests', N.quests.map((q) => 'goal:' + q.id)],
    ['Flags', N.graph.nodes.filter((n) => n.kind === 'flag').map((n) => 'flag:' + n.label).sort()],
  ];
  const inSeed = (k) => {
    if (!present) return true;
    if (k.indexOf('place:') === 0) return present.place.has(k.slice(6));
    if (k.indexOf('town:') === 0) return present.town.has(k.slice(5));
    if (k.indexOf('person:') === 0) { const inf = N.npcById.get(k.slice(7)); return !inf || present.town.has(inf.town.id); }
    return true;
  };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    fill(list, groups.map(([name, keys]) => {
      const hits = keys.filter((k) => !q || (entityLabel(N, k).label + ' ' + k).toLowerCase().includes(q))
        .sort((a, b) => Number(inSeed(b)) - Number(inSeed(a)));
      if (!hits.length) return null;
      return [el('div', { class: 'sub', text: name }), el('div', { class: 'grp' }, hits.map((k) => {
        const e = entityLabel(N, k);
        return tok(e.cat, e.icon, e.label, { focus: k, pinOnClick: !opts.onPick, onPick: opts.onPick ? (key) => { close(); opts.onPick(key); } : null, off: !inSeed(k), title: inSeed(k) ? e.label : e.label + ' (not in this seed)' });
      }))];
    }));
  };
  input.addEventListener('input', draw);
  const close = () => { panel.style.display = 'none'; document.removeEventListener('mousedown', outside); };
  const outside = (e) => { if (!wrap.contains(e.target)) close(); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const btn = el('button', { class: 'ghost small', title: opts.title || 'Pick things to focus on (or shift+click any coloured token)', onclick: () => {
    if (panel.style.display === 'none') { panel.style.display = 'flex'; draw(); input.focus(); document.addEventListener('mousedown', outside); } else close();
  } }, ic(opts.icon || 'eye'), opts.label || 'Focus…');
  panel.append(input, list);
  wrap.append(btn, panel);
  return wrap;
}

/* ---------- WORLD: context, history/provenance, diff ---------- */
/** "E1 · Kaelen" or "E1 · Wind Bellows + Monolith" -- the action that caused something. */
function causeToks(N, ctx, origin) {
  if (!origin) return [];
  const ep = epTag(origin.v.index + 1, N.epochName(origin.v.epochId));
  if (origin.d) return [ep, personTok(firstName(origin.d.npcName), { focus: 'person:' + origin.d.npcId, title: origin.d.npcName + ' said ' + origin.d.entryId + ' on arrival' })];
  const x = origin.x;
  return [ep, x.keyTag ? [itemTok(N, x.keyTag), el('span', { class: 'plus', text: '+' })] : null, placeTok(x.name, { focus: 'place:' + x.interactableId, title: 'Interacted with ' + x.name })];
}
function itemOriginToks(N, ctx, tag) {
  const o = ctx.itemOrigin.get(tag);
  if (!o) return [itemTok(N, tag, { off: true, title: 'Not carried' })];
  return [o.start ? el('span', { class: 'ep-tag', title: 'Starting item' }, 'start') : epTag(o.v.index + 1, 'Picked up in ' + N.epochName(o.v.epochId)), itemTok(N, tag)];
}
/** Chain explaining why a flag is set: cause -> flag. */
function flagWhy(N, ctx, flag) {
  const o = ctx.flagOrigin.get(flag);
  if (!o) return chainRow(flagTok(flag, { off: !ctx.flagOn(flag), title: ctx.flagOn(flag) ? 'Set outside this run' : 'Not set' }));
  return chainRow(causeToks(N, ctx, o), flagTok(flag));
}


/* ---------- WORLD view ---------- */
function renderWorld(resp, N, prev) {
  const ctx = worldContext(resp, N);
  ctx.resp = resp;
  state.ctx = ctx;
  ctx.diff = worldDiff(resp, prev, N);
  const overlay = worldOverlay(resp, N, ctx);
  const epName = N.epochName(ctx.W.chronicle.currentEpochId);
  const nextName = resp.forecast ? N.epochName(resp.forecast.nextEpochId) : 'the next epoch';
  LENS.take();
  const bOverview = overview(resp, N, ctx), hOverview = LENS.take();
  const bCause = causeAndEffect(resp, N, ctx), hCause = LENS.take();
  const bBoard = worldBoard(ctx.W, N, ctx), hBoard = LENS.take();
  const bHistory = history(resp, N, ctx), hHistory = LENS.take();
  const bQuests = questSection(resp.quests, N, ctx, overlay), hQuests = LENS.take();
  return el('div', { class: 'visual' },
    navBar([['summary', 'compass', 'Overview'], ['cause', 'path', 'Cause & effect'], ['board', 'map-trifold', 'World'],
      ['history', 'clock-counter-clockwise', 'History'], ['quests', 'scroll', 'Quests']],
      [el('span', { class: 'row small muted' }, epTag(ctx.eNow, epName), epName),
       el('button', { class: 'small', disabled: state.busy, onclick: () => advanceEpoch(), title: 'Advance to E' + (ctx.eNow + 1) + ' ' + nextName }, ic('fast-forward'), 'Advance to ' + nextName),
       el('button', { class: 'ghost small', disabled: state.busy || !currentActions().length, onclick: () => undoAction(), title: 'Undo last step' }, ic('arrow-counter-clockwise'))], N, ctx),
    section('summary', 'compass', 'Overview', null, secOpts(hOverview), bOverview),
    section('cause', 'path', 'Cause & Effect', 'Why things are open now, and what your next move would open.', secOpts(hCause), bCause),
    withExpandTools(section('board', 'map-trifold', 'World', 'What this seed rolled. Click a card for details.', secOpts(hBoard), bBoard)),
    withExpandTools(section('history', 'clock-counter-clockwise', 'History', 'What happened in each epoch of this run.', secOpts(hHistory), bHistory)),
    withExpandTools(section('quests', 'scroll', 'Quests', null, secOpts(hQuests), bQuests))
  );
}

function overview(resp, N, ctx) {
  const W = ctx.W, c = W.chronicle;
  const stepper = el('div', { class: 'stepper' });
  const cycle = W.epochCycle;
  const nowIdx = cycle.findIndex((e) => e.id === c.currentEpochId);
  cycle.forEach((ep, i) => {
    if (i) stepper.appendChild(arrow());
    const now = i === nowIdx;
    const visit = ctx.timeline.slice().reverse().find((v) => v.epochId === ep.id && v.loopCount === c.loopCount);
    stepper.appendChild(el('span', { class: 'step-ep' + (now ? ' now' : visit ? ' done' : '') + (now && ctx.diff.epochChanged && FRESH ? ' flash' : ''), title: ep.description },
      ic('hourglass'), visit ? 'E' + (visit.index + 1) + ' · ' : '', ep.name, visit && !now ? ic('check-circle', 'ok') : null));
  });
  stepper.appendChild(el('span', { class: 'faint small', style: { display: 'inline-flex', gap: '4px', 'align-items': 'center' } }, ic('infinity'), 'loop ' + c.loopCount));

  const allTags = Array.from(new Set(N.keyItems.map((i) => i.overworldKeyTag))).sort().filter((t) => LENS.keep(LENS.ent('item:' + t)));
  const items = el('div', { class: 'items-row' }, el('span', { class: 'sub' }, 'Items'),
    allTags.map((tag) => {
      if (c.ownedItemTags.includes(tag)) {
        const o = ctx.itemOrigin.get(tag);
        return itemTok(N, tag, { ep: o && o.v ? 'E' + (o.v.index + 1) : 'start', status: 'ok' });
      }
      return el('span', { class: 'row', style: { gap: '2px' } }, itemTok(N, tag, { off: true }),
        el('button', { class: 'ghost small', disabled: state.busy, title: 'Pick up ' + itemName(N, tag) + ' now, in E' + ctx.eNow + ' (counts from now on)', onclick: () => acquire(tag) }, '+ Get'));
    }));
  return el('div', { class: 'card' },
    el('div', { class: 'facts' },
      el('span', null, ic('hash'), el('b', { text: W.seed })),
      el('span', null, ic('user-circle'), 'Playing as ', el('b', { text: pretty(W.chosenCharacterId) })),
      el('span', null, ic('fingerprint'), c.playerTraits.join(', ') || 'no traits'),
      el('span', null, ic('skull'), 'Corruption ', el('b', { text: c.corruption + '/' + (N.maxCorruption || 100) })),
      el('span', null, ic('flask'), resp.scope === 'master' ? 'Master only' : 'Master + Playground')),
    stepper, items);
}

/* ----- Cause & effect: the "why is this open" / "what will this open" answers ----- */
function unlockTok(N, u) {
  if (u.kind === 'line') return personTok(firstName(u.npcName) + ': ' + TIER_NAMES[u.tier].toLowerCase() + ' line', { focus: 'person:' + u.npcId, title: '“' + (u.line || '') + '” (' + u.entryId + ')' });
  if (u.kind === 'quest') return goalTok(u.questTitle + ' · step ' + (u.stepIndex + 1), { focus: 'goal:' + u.questId });
  if (u.kind === 'shift') return placeTok(u.landmarkName + ' can become ' + u.toState, { icon: 'arrows-clockwise', focus: 'place:' + u.interactableId, title: 'Landmark shift possible in ' + N.epochName(u.epochId) + ' with ' + itemName(N, u.keyTag) });
  return placeTok(u.landmarkName + ' → ' + u.toState, { icon: 'arrows-clockwise', focus: 'place:' + u.interactableId });
}
/** Does this forecast unlock involve the focus? */
function unlockRel(u) {
  if (u.kind === 'line') return LENS.node('dlg:' + u.npcId + '/' + u.entryId) || LENS.ent('person:' + u.npcId);
  if (u.kind === 'quest') return LENS.node('quest:' + u.questId + '/' + u.stepIndex);
  return LENS.ent('place:' + u.interactableId);
}
function becauseToks(N, ctx, reasons) {
  return reasons.map((r) => r.kind === 'flag' ? flagTok(r.id, { off: !ctx.flagOn(r.id) })
    : r.kind === 'item' ? itemTok(N, r.id)
    : r.kind === 'trait' ? neutralTok('fingerprint', r.id, { title: 'Player trait' })
    : neutralTok('arrows-clockwise', r.id, { title: 'Landmark state' }));
}

/**
 * Everything open right now, grouped by the action that caused it:
 *   [E1 · Wind Bellows + Monolith] -> remembered [flags] -> opened [line, landmark, quest steps]
 */
function openNowGroups(resp, N, ctx) {
  const groups = new Map();
  const causeKey = (o) => o.d ? 'd:' + o.v.index + ':' + o.d.npcId : 'x:' + o.v.index + ':' + o.v.interactions.indexOf(o.x);
  const order = (o) => o.v.index * 1000 + (o.x ? 500 + o.v.interactions.indexOf(o.x) : 0);
  const group = (key, sort, head) => {
    if (!groups.has(key)) groups.set(key, { sort, head, flags: new Set(), opened: [], rel: [] });
    return groups.get(key);
  };
  const byFlags = (flags) => {
    // Credit the most recent cause: it is the one that completed the requirement.
    const origins = flags.map((f) => ctx.flagOrigin.get(f)).filter(Boolean);
    if (!origins.length) return group('other', 1e9, [neutralTok('question', 'set outside this run')]);
    const o = origins.sort((a, b2) => order(b2) - order(a))[0];
    const g = group(causeKey(o), order(o), causeToks(N, ctx, o));
    flags.filter((f) => ctx.flagOrigin.get(f) && causeKey(ctx.flagOrigin.get(f)) === causeKey(o)).forEach((f) => g.flags.add(f));
    return g;
  };

  for (const d of resp.dialogues) {
    if (d.tierUsed > 2) continue;
    const info = N.npcById.get(d.npcId);
    const t = personTok(firstName(d.npcName) + ': ' + TIER_NAMES[d.tierUsed].toLowerCase() + ' line', { focus: 'person:' + d.npcId, title: '“' + (d.lines[0] || '') + '” (' + d.entryId + ')' });
    const rel = LENS.node('dlg:' + d.npcId + '/' + d.entryId) || LENS.pins.has('person:' + d.npcId);
    let g;
    if (d.tierUsed === 1) {
      const e = info && info.npc.dialogue.tier1Personal.find((x) => x.id === d.entryId);
      g = byFlags(e ? e.requiredFlags : []);
    } else {
      const e = info && info.npc.dialogue.tier2Trait.find((x) => x.id === d.entryId);
      const tags = e ? e.requiredItemTags : [];
      if (!tags.length) g = group('traits', -1, [neutralTok('fingerprint', 'your traits')]);
      else {
        const o = ctx.itemOrigin.get(tags[tags.length - 1]);
        const head = itemOriginToks(N, ctx, tags[tags.length - 1]);
        g = o && o.v ? group('acq:' + o.v.index + ':' + tags[tags.length - 1], o.v.index * 1000 + 400, [el('span', { class: 'small muted', text: 'picked up' })].concat(head))
          : group('start:' + tags.join(','), -1, head);
      }
    }
    g.opened.push(t); g.rel.push(rel);
  }
  for (const m of ctx.W.monuments) {
    const def = N.interById.get(m.interactableId);
    const st = ctx.W.chronicle.landmarkStates[m.interactableId];
    if (!def || st === def.initialState) continue;
    const o = ctx.stateOrigin.get(m.interactableId + ':' + st);
    const t = placeTok(def.name + ' is ' + st, { icon: 'arrows-clockwise', focus: 'place:' + m.interactableId });
    const g = o ? group(causeKey(o), order(o), causeToks(N, ctx, o)) : group('other', 1e9, [neutralTok('question', 'set outside this run')]);
    g.opened.push(t); g.rel.push(LENS.ent('place:' + m.interactableId));
  }
  for (const q of resp.quests.quests) for (const st of q.steps) {
    if (!st.completed) continue;
    const g = byFlags([st.requiredFlag]);
    g.opened.push(goalTok(q.title + ' · step ' + (st.stepIndex + 1), { status: 'ok', focus: 'goal:' + q.questId }));
    g.rel.push(LENS.node('quest:' + q.questId + '/' + st.stepIndex));
  }
  const out = [];
  for (const g of Array.from(groups.values()).sort((a, b) => a.sort - b.sort)) {
    const opened = g.opened.filter((_, i) => LENS.keep(g.rel[i]));
    if (!opened.length) continue;
    const flags = Array.from(g.flags).filter((f) => LENS.node('flag:' + f));
    out.push(el('div', { class: 'ce-row' },
      el('div', { class: 'res' }, g.head),
      flags.length ? el('div', { class: 'res' }, el('span', { class: 'when', text: 'remembered' }), arrow(), flags.map((f) => flagTok(f))) : null,
      el('div', { class: 'res' }, el('span', { class: 'when', text: 'opened' }), arrow(), opened)));
  }
  return out;
}

function causeAndEffect(resp, N, ctx) {
  const f = resp.forecast;
  const eNow = ctx.eNow;
  const nowRows = openNowGroups(resp, N, ctx);
  const left = el('div', { class: 'ce-col' },
    el('h4', null, ic('lock-key-open'), 'Open now in E' + eNow + ', because of…'),
    nowRows.length ? nowRows : el('div', { class: 'empty', text: 'Nothing unlocked yet. Everyone is on their default line.' }));

  const right = el('div', { class: 'ce-col' });
  if (!f) {
    right.appendChild(el('div', { class: 'empty', text: 'No forecast in this response.' }));
  } else {
    const nextName = N.epochName(f.nextEpochId);
    right.appendChild(el('h4', null, ic('lightbulb'), 'Next: E' + (eNow + 1) + ' ' + nextName + ', if…'));
    const onAdvance = f.onAdvance.filter((u) => LENS.keep(unlockRel(u)));
    right.appendChild(el('div', { class: 'ce-row' },
      el('div', { class: 'res' }, el('b', { text: 'You advance now' }), arrow(),
        onAdvance.length ? onAdvance.map((u) => unlockTok(N, u)) : el('span', { class: 'muted', text: LENS.active && f.onAdvance.length ? 'nothing involving your focus' : 'nothing new opens' })),
      onAdvance.length ? el('div', { class: 'why' }, onAdvance.filter((u) => u.because.length).map((u) =>
        chainRow(becauseToks(N, ctx, u.because), el('span', { class: 'because', text: 'opens' }), unlockTok(N, u)))) : null));

    // Under a focus, an option only matters if something it opens involves the focus.
    const useful = f.options.filter((o) => o.success && o.unlocks.length)
      .map((o) => Object.assign({}, o, { unlocks: o.unlocks.filter(unlockRel) }))
      .filter((o) => LENS.keep(o.unlocks.length > 0))
      .sort((a, b) => b.unlocks.length - a.unlocks.length);
    const idle = LENS.active ? [] : f.options.filter((o) => o.success && !o.unlocks.length);
    const blocked = LENS.active ? [] : f.options.filter((o) => !o.success);
    if (useful.length) right.appendChild(el('div', { class: 'sub', text: 'Or first, in E' + eNow + ':' }));
    for (const o of useful) {
      const doParts = [o.acquire.map((t) => [itemTok(N, t, { title: 'Pick up ' + itemName(N, t) + ' now, in E' + eNow }), el('span', { class: 'plus', text: '+' })]),
        placeTok(o.name, { focus: 'place:' + o.interactableId, title: o.alreadyDoneThisEpoch ? 'Already done once this epoch' : 'Interact with ' + o.name })];
      const nowU = o.unlocks.filter((u) => u.when === 'now');
      const nextU = o.unlocks.filter((u) => u.when === 'next');
      right.appendChild(el('div', { class: 'ce-row' },
        el('div', { class: 'opt' },
          el('div', { class: 'stack', style: { gap: '5px' } },
            el('div', { class: 'res' }, o.acquire.length ? el('span', { class: 'small muted', text: 'Get' }) : null, doParts),
            nowU.length ? el('div', { class: 'res' }, el('span', { class: 'when', text: 'now' }), arrow(), nowU.map((u) => unlockTok(N, u))) : null,
            nextU.length ? el('div', { class: 'res' }, el('span', { class: 'when', text: 'in E' + (eNow + 1) }), arrow(), nextU.map((u) => unlockTok(N, u))) : null),
          el('button', { class: 'ghost small', disabled: state.busy, title: 'Do this now in E' + eNow,
            onclick: () => pushActions(o.acquire.map((t) => ({ type: 'acquire', itemTag: t })).concat([{ type: 'interact', interactableId: o.interactableId }])) }, ic('hand-tap'), 'Do it'))));
    }
    const usefulIds = new Set(useful.map((o) => o.interactableId));
    const idleNames = Array.from(new Set(idle.filter((o) => !usefulIds.has(o.interactableId)).map((o) => o.name)));
    if (idleNames.length || blocked.length) {
      right.appendChild(el('div', { class: 'faint small' },
        idleNames.length ? ['No new effects: ', idleNames.join(', '), '. '] : null,
        blocked.length ? ['Not possible: ', blocked.map((o) => o.name + (o.keyTag ? ' (needs ' + o.keyTag + ', no item grants it)' : '')).join(', '), '.'] : null));
    }
  }
  return el('div', { class: 'cols2' }, left, right);
}

/* ----- World board ----- */
function worldBoard(W, N, ctx) {
  const fogCount = W.towns.filter((t) => t.visibility === 'fog').length;
  const npcCount = W.towns.reduce((n, t) => n + ((N.townById.get(t.townId) || { npcs: [] }).npcs.length), 0);
  const roster = el('div', { class: 'roster' },
    el('span', null, ic('globe-hemisphere-west'), el('b', { text: W.activeBiomes.length }), 'biomes'),
    el('span', null, ic('house-line'), el('b', { text: W.towns.length }), 'towns (' + (W.towns.length - fogCount) + ' visible, ' + fogCount + ' fog)'),
    el('span', null, ic('bank'), el('b', { text: W.monuments.length }), 'monuments'),
    el('span', null, ic('user'), el('b', { text: npcCount }), 'people'));
  const board = el('div', { class: 'board' });
  for (const biome of W.activeBiomes) {
    const towns = W.towns.filter((t) => t.biomeId === biome.id && LENS.keep(LENS.ent('town:' + t.townId)));
    const monuments = W.monuments.filter((m) => m.biomeId === biome.id && LENS.keep(LENS.ent('place:' + m.interactableId)));
    if (LENS.active && !towns.length && !monuments.length) continue;
    board.appendChild(el('div', { class: 'biome' },
      el('div', { class: 'biome-head', title: biome.tags.join(' · ') },
        el('span', { class: 'name' }, ic(biomeIcon(biome), 'lg'), biome.name),
        el('span', { class: 'row faint small' }, ic('house-line'), towns.length, ic('bank'), monuments.length)),
      el('div', { class: 'biome-body' }, towns.map((t) => townCard(t, N, ctx)), monuments.map((m) => monumentCard(m, N, ctx)),
        towns.length + monuments.length === 0 ? el('div', { class: 'faint small', text: 'Nothing here this seed.' }) : null)));
  }
  const inactive = N.biomes.filter((b) => !W.activeBiomes.some((a) => a.id === b.id));
  const note = inactive.length ? el('div', { class: 'faint small row' }, 'Not rolled this seed:',
    inactive.map((b) => el('span', { class: 'row', style: { gap: '3px' } }, ic(biomeIcon(b)), b.name))) : null;
  if (LENS.active && !board.children.length) return [roster, el('div', { class: 'empty', text: 'Nothing in this seed involves your focus.' }), note];
  return [roster, board, note];
}

function infoBtn(key) {
  return el('button', { class: 'ghost small icon-only', title: 'Inspect', onclick: (e) => { e.preventDefault(); e.stopPropagation(); inspect(key); } }, ic('info'));
}
function personCard(npc, town, N, ctx, trace) {
  const d = ctx.dialogueByNpc.get(npc.id);
  if (!d) return null;
  const unlocked = d.tierUsed <= 2;
  const summary = [
    xhead('user', npc.name, null, [el('span', { class: 'badge', title: TIER_NAMES[d.tierUsed] }, unlocked ? ic('lock-key-open') : null, 'T' + d.tierUsed), infoBtn('person:' + npc.id)]),
    el('div', { class: 'line-quote', text: '“' + clip(d.lines[0] || '', 90) + '”' }),
  ];
  const body = [
    el('div', { class: 'faint small', text: npc.role + ' · ' + TIER_NAMES[d.tierUsed] + ' (' + d.entryId + ')' }),
    d.lines.map((l) => el('div', { class: 'bubble', text: l })),
    d.flagsSet.length ? el('div', { class: 'row' }, el('span', { class: 'faint small', text: 'sets' }), d.flagsSet.map((f) => flagTok(f, { cls: ctx.diff.newFlags.has(f) && FRESH ? 'flash' : '' }))) : null,
    trace ? traceView(N, trace) : null,
  ];
  return xcard('npc:' + npc.id, { id: 'npc-' + npc.id, cls: 'inner', changes: ctx.diff.notes.get('npc:' + npc.id) }, summary, body);
}

function townCard(node, N, ctx) {
  const def = N.townById.get(node.townId) || { name: node.townId, npcs: [], epochVariants: {} };
  const now = ctx.W.chronicle.currentEpochId;
  const variantNow = def.epochVariants[now];
  const fog = node.visibility === 'fog';
  const people = def.npcs.filter((npc) => !LENS.active || LENS.ent('person:' + npc.id));
  const perches = (def.eavesdropPerches || []).filter((p) => !LENS.active || LENS.node('perch:' + node.townId + '/' + p.id));
  const traces = ctx.resp.dialogueTraces || [];
  const summary = [
    xhead('house-line', def.name, pgBadge(def.origin), [el('span', { class: 'faint', title: fog ? 'Under fog until explored' : 'Visible from the start' }, ic(fog ? 'cloud-fog' : 'eye')), infoBtn('town:' + node.townId)]),
    variantNow && variantNow.name !== def.name ? el('div', { class: 'faint small', text: 'now ' + variantNow.name }) : null,
    el('div', { class: 'row' },
      people.map((npc) => { const d = ctx.dialogueByNpc.get(npc.id); return personTok(firstName(npc.name), { icon: 'user', focus: 'person:' + npc.id, title: npc.name + ' · ' + npc.role, ep: d ? 'T' + d.tierUsed : null }); }),
      node.cameoCharacterId && !LENS.active ? neutralTok('user-circle', pretty(node.cameoCharacterId), { title: 'Cameo character' }) : null,
      perches.map((p) => placeTok('perch', { icon: 'ear', focus: 'town:' + node.townId, title: p.overheardLine }))),
  ];
  const body = [
    variantNow ? el('div', { class: 'crisis', title: 'Crisis flag: ' + variantNow.crisisFlag }, ic('warning'), el('span', { text: variantNow.crisisSummary })) : null,
    people.map((npc) => personCard(npc, def, N, ctx, traces.find((t) => t.npcId === npc.id))),
    perches.map((p) => el('div', { class: 'stack', style: { gap: '3px' } },
      chainRow(p.requiredKeyTag ? itemTok(N, p.requiredKeyTag) : null, placeTok('Eavesdrop ' + p.id, { icon: 'ear' }), flagTok(p.setsFlag, { off: !ctx.flagOn(p.setsFlag) })),
      el('div', { class: 'faint small', text: '“' + p.overheardLine + '”' }))),
    el('div', { class: 'sub', text: 'Across the loop' }),
    N.epochOrder.map((ep) => { const v = def.epochVariants[ep.id]; return el('div', { class: 'epoch-row' + (ep.id === now ? ' now' : '') }, ic('hourglass'), (v ? v.name : '—') + ' · ' + ep.name); }),
  ];
  return xcard('town:' + node.townId, { cls: fog ? 'fog' : '', changes: ctx.diff.notes.get('town:' + node.townId) }, summary, body);
}

function stateChain(N, landmarkId, initialState, currentState) {
  const xfs = N.landmarkTransformations.filter((x) => x.landmarkId === landmarkId);
  const stateEl = (name) => neutralTok('arrows-clockwise', name + (name === currentState ? '  (now)' : ''), { off: name !== currentState });
  const wrap = el('div', { class: 'states' }, stateEl(initialState));
  let cur = initialState;
  const seen = new Set([cur]);
  for (;;) {
    const next = xfs.find((x) => x.fromState === cur);
    if (!next || seen.has(next.toState)) break;
    wrap.appendChild(el('div', { class: 'xf', title: next.description }, ic('arrow-right'), itemTok(N, next.requiredActionTag), 'in ' + N.epochName(next.triggerEpochId)));
    wrap.appendChild(stateEl(next.toState));
    seen.add(next.toState);
    cur = next.toState;
  }
  return wrap;
}

function monumentCard(node, N, ctx) {
  const def = N.interById.get(node.interactableId) || { name: node.physicalSetPiece, scenarios: [], setsFlags: [], requiredKeyTag: '' };
  const total = def.scenarios.reduce((s, x) => s + Math.max(0, x.weight), 0) || 1;
  const rolled = node.rolledScenario;
  const rolledId = rolled ? rolled.id : null;
  const currentState = ctx.W.chronicle.landmarkStates[node.interactableId] || node.currentState;
  // Runtime rule: the rolled scenario's key tag replaces the monument's own (empty string = no key).
  const gate = rolled ? rolled.requiredKeyTag : def.requiredKeyTag;
  const owned = ctx.W.chronicle.ownedItemTags.includes(gate);
  const flagsOnSuccess = Array.from(new Set(def.setsFlags.concat(rolled ? rolled.setsFlags : [])));
  const mine = ctx.visit.interactions.filter((x) => x.interactableId === node.interactableId);
  const lastTry = mine[mine.length - 1];
  const hasShifts = N.landmarkTransformations.some((x) => x.landmarkId === node.interactableId);

  let result = null;
  if (lastTry && lastTry.success) {
    result = el('div', { class: 'result-line' }, ic('check-circle', 'ok'),
      lastTry.newState && lastTry.newState !== lastTry.stateBefore ? neutralTok('arrows-clockwise', lastTry.stateBefore + ' → ' + lastTry.newState) : null,
      lastTry.flagsSet.map((f) => flagTok(f, { cls: ctx.diff.newFlags.has(f) && FRESH ? 'flash' : '' })),
      lastTry.rewardCardId ? neutralTok('cards', N.cardName(lastTry.rewardCardId), { title: 'Reward card' }) : null);
  } else if (lastTry) {
    const canGet = gate && N.itemsForTag(gate).length && !owned;
    result = el('div', { class: 'result-line' }, ic('x-circle', 'bad'), el('span', { class: 'muted', text: 'needs' }), itemTok(N, gate, { off: true }),
      canGet ? el('button', { class: 'ghost small', disabled: state.busy, title: 'Pick it up now, in E' + ctx.eNow,
        onclick: (e) => { e.preventDefault(); e.stopPropagation(); acquire(gate); } }, '+ Get ' + itemName(N, gate)) : null);
  }
  const summary = [
    xhead('bank', def.name, pgBadge(def.origin), [infoBtn('place:' + node.interactableId)]),
    el('div', { class: 'row' },
      rolled ? placeTok(rolled.title, { icon: 'dice-five', focus: 'place:' + node.interactableId, title: rolled.description + ' (' + pct(Math.max(0, rolled.weight) / total) + ' roll)' }) : null,
      gate ? itemTok(N, gate, { off: !owned, status: owned ? 'ok' : null }) : neutralTok('lock-key-open', 'no key'),
      hasShifts ? neutralTok('arrows-clockwise', currentState, { title: 'Landmark state' }) : null,
      el('button', { class: 'ghost small', style: { 'margin-left': 'auto' }, disabled: state.busy,
        title: 'Use your items here, in E' + ctx.eNow + ' ' + N.epochName(ctx.W.chronicle.currentEpochId),
        onclick: (e) => { e.preventDefault(); e.stopPropagation(); interact(node.interactableId); } }, ic('hand-tap'), lastTry && lastTry.success ? 'Again' : 'Interact')),
    result,
  ];
  const body = [
    rolled ? el('div', { class: 'muted', text: rolled.description }) : null,
    def.scenarios.length ? [el('div', { class: 'sub', text: 'Scenario roll' }),
      el('div', { class: 'odds' }, def.scenarios.map((s) => el('div', { class: s.id === rolledId ? 'rolled' : '', title: s.title + ' ' + pct(Math.max(0, s.weight) / total), style: { width: (100 * Math.max(0, s.weight)) / total + '%' } }))),
      def.scenarios.map((s) => el('div', { class: 'scn ' + (s.id === rolledId ? 'rolled' : 'not') },
        el('span', { class: 'muted', text: pct(Math.max(0, s.weight) / total) }),
        el('div', { class: 'row' }, el('b', { text: s.title }), pgBadge(s.origin), s.requiredKeyTag ? itemTok(N, s.requiredKeyTag) : null,
          s.rewardCardId ? neutralTok('cards', N.cardName(s.rewardCardId)) : null)))] : null,
    hasShifts ? [el('div', { class: 'sub', text: 'Landmark over time' }), stateChain(N, node.interactableId, def.initialState || node.currentState, currentState)] : null,
    el('div', { class: 'sub', text: 'On success sets' }),
    el('div', { class: 'row' }, flagsOnSuccess.length ? flagsOnSuccess.map((f) => flagTok(f, { off: !ctx.flagOn(f) })) : el('span', { class: 'faint', text: 'nothing' })),
  ];
  return xcard('mon:' + node.interactableId, { changes: ctx.diff.notes.get('mon:' + node.interactableId) }, summary, body);
}

function conditionTok(N, c) {
  const s = c.label;
  const status = c.ok ? 'ok' : 'bad';
  if (s.indexOf('NOT flag ') === 0) return flagTok('not ' + s.slice(9), { status });
  if (s.indexOf('flag ') === 0) return flagTok(s.slice(5), { status, off: !c.ok });
  if (s.indexOf('item tag ') === 0) return itemTok(N, s.slice(9), { status, off: !c.ok });
  return neutralTok(s.indexOf('epoch') === 0 ? 'hourglass' : s.indexOf('trait') >= 0 ? 'fingerprint' : 'infinity', s, { status });
}
function traceView(N, trace) {
  const body = el('div', { class: 'trace' }, el('div', { class: 'sub', text: 'Why this line' }));
  for (const tier of [1, 2, 3]) {
    for (const e of trace.entries.filter((x) => x.tier === tier)) {
      const status = e.selected ? 'used' : e.matched ? 'also fits' : tier === 3 ? 'not picked' : 'blocked';
      body.appendChild(el('div', { class: 'trace-row' + (e.selected ? ' used' : ''), title: e.matched && !e.selected ? 'Conditions pass, but a higher-priority line wins.' : (e.note || '') },
        el('span', { class: 'status ' + (e.selected ? 'used' : status === 'blocked' ? 'blocked' : '') }, 'T' + tier + ' ' + status),
        el('div', { class: 'stack', style: { gap: '3px' } }, el('span', { class: 'faint', text: e.entryId }),
          el('div', { class: 'row' }, e.conditions.length ? e.conditions.map((c) => conditionTok(N, c)) : el('span', { class: 'faint small', text: 'no conditions' })))));
    }
  }
  return body;
}

/* ----- History ----- */
function history(resp, N, ctx) {
  const lastIdx = ctx.timeline.length - 1;
  const questTitle = (id) => (N.questById.get(id) || { title: id }).title;
  const cards = ctx.timeline.map((v) => {
    const ok = v.interactions.filter((x) => x.success).length;
    const isNow = v.index === lastIdx;
    const summary = [
      xhead('hourglass', 'E' + (v.index + 1) + ' · ' + N.epochName(v.epochId), null,
        [v.loopCount > 1 ? el('span', { class: 'badge' }, ic('infinity'), 'loop ' + v.loopCount) : null, isNow ? el('span', { class: 'badge', style: { color: 'var(--text)', 'border-color': '#e6e9ef' } }, 'now') : null]),
      el('div', { class: 'row' },
        stat('user', v.dialogues.length + ' talked'),
        stat('hand-tap', v.interactions.length ? ok + '/' + v.interactions.length + ' actions' : 'no actions'),
        (v.acquired || []).length ? stat('key', v.acquired.length + ' picked up') : null,
        stat('flag', v.flagsSet.length + ' new flags'),
        v.questStepsCompleted.length ? stat('seal-check', v.questStepsCompleted.length + ' quest steps') : null),
    ];
    const events = [];
    for (const d of v.dialogues) {
      if (!d.flagsSet.length && d.tierUsed > 2) continue;
      const fresh = d.flagsSet.filter((f) => v.flagsSet.includes(f));
      if (!LENS.keep(LENS.ent('person:' + d.npcId) || fresh.some((f) => LENS.node('flag:' + f)))) continue;
      events.push(chainRow(personTok(firstName(d.npcName), { icon: 'user', focus: 'person:' + d.npcId, ep: 'T' + d.tierUsed, title: d.npcName + ': ' + d.entryId }),
        fresh.length ? fresh.map((f) => flagTok(f)) : el('span', { class: 'faint small', text: d.tierUsed <= 2 ? TIER_NAMES[d.tierUsed].toLowerCase() + ' line' : 'nothing new' })));
    }
    for (const t of v.acquired || []) if (LENS.keep(LENS.ent('item:' + t))) events.push(chainRow(el('span', { class: 'small muted', text: 'picked up' }), itemTok(N, t)));
    for (const x of v.interactions) {
      if (!LENS.keep(LENS.ent('place:' + x.interactableId) || (x.keyTag && LENS.ent('item:' + x.keyTag)))) continue;
      events.push(chainRow([x.keyTag ? [itemTok(N, x.keyTag, { off: !x.success }), el('span', { class: 'plus', text: '+' })] : null,
        placeTok(x.name, { focus: 'place:' + x.interactableId, status: x.success ? 'ok' : 'bad' })],
        x.success ? [x.newState && x.newState !== x.stateBefore ? neutralTok('arrows-clockwise', x.stateBefore + ' → ' + x.newState) : null,
          x.flagsSet.map((f) => flagTok(f)), x.rewardCardId ? neutralTok('cards', N.cardName(x.rewardCardId)) : null]
          : el('span', { class: 'muted small', text: x.reason || 'failed' })));
    }
    for (const q of v.questStepsCompleted) {
      if (!LENS.keep(LENS.node('quest:' + q.questId + '/' + q.stepIndex))) continue;
      events.push(chainRow(el('span', { class: 'small muted', text: 'completed' }), goalTok(questTitle(q.questId) + ' · step ' + (q.stepIndex + 1), { status: 'ok', focus: 'goal:' + q.questId })));
    }
    const body = events.length ? events : [el('div', { class: 'faint small', text: LENS.active ? 'Nothing here involves your focus.' : isNow ? 'Nothing done yet. Use Interact on a monument, or a "Do it" suggestion above.' : 'Nothing happened.' })];
    return xcard('visit:' + v.index, { defaultOpen: isNow, changes: ctx.diff.visitNotes.get(v.index) }, summary, body);
  });
  const flags = Object.keys(ctx.W.chronicle.globalFlags).filter((f) => ctx.W.chronicle.globalFlags[f] && LENS.keep(LENS.node('flag:' + f)));
  const memory = xcard('memory', null,
    [xhead('flag', 'Memory: ' + flags.length + ' flags set', null, null)],
    [el('div', { class: 'row' }, flags.map((f) => flagTok(f, { cls: ctx.diff.newFlags.has(f) && FRESH ? 'flash' : '' }))),
     el('div', { class: 'sub', text: 'Landmarks' }),
     el('div', { class: 'row' }, Object.keys(ctx.W.chronicle.landmarkStates).map((id) => neutralTok('arrows-clockwise', ((N.interById.get(id) || { name: id }).name) + ': ' + ctx.W.chronicle.landmarkStates[id])))]);
  return el('div', { class: 'stack' }, cards, memory);
}

/* ----- Quests ----- */
function progressBar(pctNow, prevQuest) {
  const fillEl = el('div', { style: { width: pctNow + '%' } });
  if (prevQuest && FRESH && !REDUCED_MOTION && fillEl.animate) {
    const pctPrev = prevQuest.totalSteps ? (100 * prevQuest.completedSteps) / prevQuest.totalSteps : 0;
    if (pctPrev !== pctNow) fillEl.animate([{ width: pctPrev + '%' }, { width: pctNow + '%' }], { duration: 800, delay: 150, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' });
  }
  return el('div', { class: 'progress' }, fillEl);
}
function questSection(summary, N, ctx, overlay) {
  if (!summary || !summary.quests.length) return el('div', { class: 'empty', text: 'No quests defined.' });
  const quests = summary.quests.filter((q) => LENS.keep(LENS.ent('goal:' + q.questId)));
  const newBtn = el('button', { class: 'ghost small', style: { 'align-self': 'flex-start' }, onclick: () => startQuestEdit(N, null) }, ic('plus'), 'New quest');
  if (!quests.length) return [el('div', { class: 'empty', text: 'No quest involves your focus.' }), newBtn];
  return [el('div', { class: 'card-grid' }, quests.map((q) => {
    const steps = el('div', { class: 'qchain' }, q.steps.map((s) => el('div', { class: 'qstep' + (s.completed ? ' done' : '') },
      el('div', { class: 'row', style: { 'justify-content': 'space-between' } },
        goalTok('Step ' + (s.stepIndex + 1), { status: s.completed ? 'ok' : null, off: !s.completed, cls: LENS.active && !LENS.node('quest:' + q.questId + '/' + s.stepIndex) ? 'dimmed' : '' }),
        el('span', { class: 'faint small', style: { display: 'inline-flex', gap: '4px', 'align-items': 'center' } }, ic('hourglass'), N.epochName(s.epochId))),
      el('div', { text: s.description }),
      s.completed && ctx ? flagWhy(N, ctx, s.requiredFlag) : el('div', { class: 'row' }, el('span', { class: 'faint small', text: 'needs' }), flagTok(s.requiredFlag, { off: true })),
      !s.completed ? el('div', { class: 'row' }, el('span', { class: 'faint small', text: 'set by' }), setterToks(N, s.requiredFlag, overlay)) : null,
      el('div', { class: 'faint small', text: 'Reward: ' + s.rewardType + ' · ' + s.rewardId }))));
    const next = q.nextStep;
    return xcard('quest:' + q.questId, { cls: 'wide', changes: ctx && ctx.diff.notes.get('quest:' + q.questId) }, [
      xhead('scroll', q.title, null, [el('span', { class: 'faint small', text: q.completedSteps + '/' + q.totalSteps }),
        progressBar(q.totalSteps ? (100 * q.completedSteps) / q.totalSteps : 0, ctx && ctx.diff.prevQuest.get(q.questId))]),
      next ? el('div', { class: 'row' }, el('span', { class: 'faint small', text: 'next' }), goalTok('Step ' + (next.stepIndex + 1) + ': ' + clip(next.description, 48), { off: true, focus: 'goal:' + q.questId, title: next.description }), flagTok(next.requiredFlag, { off: true }))
        : el('div', { class: 'row ok small' }, ic('seal-check'), 'complete'),
    ], [steps]);
  })), newBtn];
}

/* ---------- AUDIT ---------- */
function parseQuestIssue(s) {
  const m = /^(.*):step_(\d+)\((.*)\)$/.exec(s);
  return m ? { questId: m[1], stepIndex: Number(m[2]), flag: m[3] } : null;
}
function renderAudit(resp, N) {
  const issues = resp.softLocks.length + resp.unreachableQuests.length + resp.unreachableTier1Dialogues.length;
  const list = (icon, title, items, render, okText) => el('div', { class: 'card' },
    el('div', { class: 'row', style: { 'justify-content': 'space-between' } }, el('b', { class: 'row' }, ic(icon), title),
      items.length ? el('span', { class: 'bad small', text: items.length + ' found' }) : el('span', { class: 'ok small row' }, ic('check-circle'), 'none')),
    items.length ? el('div', { class: 'stack' }, items.map((x) => el('div', { class: 'warn-item bad row' }, render(x)))) : el('div', { class: 'faint small', text: okText }));
  return el('div', { class: 'visual' },
    navBar([['verdict', 'shield-check', 'Verdict'], ['map', 'graph', 'Map']], null, N, null),
    section('verdict', 'shield-check', 'Reachability Audit', null,
      el('div', { class: 'banner' }, ic(resp.allClear ? 'check-circle' : 'x-circle', resp.allClear ? 'ok' : 'bad'),
        el('span', { text: resp.allClear ? 'All clear across ' + resp.seedsTested + ' seeds. Every quest step and personal line can be reached.' : issues + ' issue(s) found across ' + resp.seedsTested + ' seeds.' })),
      el('div', { class: 'faint small', text: 'For each seed the player gets every trait and every item key tag, visits every epoch of the loop, talks to every NPC in the rolled towns, and interacts with every rolled monument. Quest steps count as reachable if any narrative data can set their flag.' }),
      list('cloud-fog', 'Soft-locks', resp.softLocks, (x) => x, 'Every seed had at least one visible town.'),
      list('scroll', 'Unreachable quest steps', resp.unreachableQuests, (x) => {
        const p = parseQuestIssue(x);
        const q = p && N.questById.get(p.questId);
        return p ? [goalTok((q ? q.title : p.questId) + ' · step ' + (p.stepIndex + 1), { status: 'bad', focus: 'goal:' + p.questId }), 'needs', flagTok(p.flag, { off: true }), 'but nothing sets it.'] : x;
      }, 'Every quest step flag is set by something.'),
      list('chat-circle-dots', 'Unreachable personal lines', resp.unreachableTier1Dialogues, (x) => {
        const i = x.indexOf(':');
        const info = N.npcById.get(x.slice(0, i));
        const entryId = x.slice(i + 1);
        const entry = info && info.npc.dialogue.tier1Personal.find((e) => e.id === entryId);
        return [personTok((info ? info.npc.name : x.slice(0, i)) + ' · ' + entryId, { status: 'bad', focus: 'person:' + x.slice(0, i) }), entry ? ['needs', entry.requiredFlags.map((f) => flagTok(f, { off: true }))] : ''];
      }, 'Every personal line can fire in some seed.')),
    section('map', 'graph', 'Interaction Map', 'Red outline = flagged by the audit. Click a node to trace it.', interactionMap(N, auditOverlay(resp))));
}

/* ---------- INTERACTION MAP ---------- */
function worldOverlay(resp, N, ctx) {
  const cls = new Map();
  const add = (id, c) => { cls.set(id, (cls.get(id) || []).concat(c)); };
  const spoken = new Set(resp.dialogues.map((d) => 'dlg:' + d.npcId + '/' + d.entryId));
  const doneSteps = new Set();
  for (const q of (resp.quests ? resp.quests.quests : [])) for (const s of q.steps) if (s.completed) doneSteps.add('quest:' + q.questId + '/' + s.stepIndex);
  for (const n of N.graph.nodes) {
    if (n.kind === 'flag') { if (ctx.flagOn(n.label)) add(n.id, 'on'); continue; }
    if (n.kind === 'questStep') { if (doneSteps.has(n.id)) add(n.id, 'done'); continue; }
    let present = true;
    if (n.townId) present = ctx.presentTowns.has(n.townId);
    else if (n.interactableId) present = ctx.presentMonuments.has(n.interactableId);
    if (!present) { add(n.id, 'absent'); continue; }
    if (n.kind === 'scenario') add(n.id, ctx.rolled.get(n.interactableId) === n.scenarioId ? 'rolled' : 'notRolled');
    if (n.kind === 'dialogue' && spoken.has(n.id)) add(n.id, 'spoken');
  }
  return { cls, badges: { rolled: 'eye', spoken: 'eye', done: 'check-circle', absent: 'cloud-fog' }, allowSeedFilter: true,
    status: (n) => {
      const c = cls.get(n.id) || [];
      if (c.includes('absent')) return 'Not in this seed (its biome was not rolled).';
      if (c.includes('rolled')) return 'Rolled on this seed.';
      if (c.includes('notRolled')) return 'Present, but a different scenario was rolled.';
      if (c.includes('spoken')) return 'Spoken on arrival this epoch.';
      if (c.includes('on')) return 'Set in the chronicle.';
      if (c.includes('done')) return 'Completed.';
      if (n.kind === 'flag') return 'Not set yet.';
      return null;
    } };
}
function auditOverlay(resp) {
  const cls = new Map();
  for (const s of resp.unreachableQuests) { const p = parseQuestIssue(s); if (p) cls.set('quest:' + p.questId + '/' + p.stepIndex, ['issue']); }
  for (const s of resp.unreachableTier1Dialogues) { const i = s.indexOf(':'); cls.set('dlg:' + s.slice(0, i) + '/' + s.slice(i + 1), ['issue']); }
  return { cls, badges: { issue: 'x-circle' }, allowSeedFilter: false, status: (n) => ((cls.get(n.id) || []).includes('issue') ? 'Flagged unreachable by the audit.' : null) };
}
function plainOverlay() { return { cls: new Map(), badges: {}, allowSeedFilter: false, status: () => null }; }

function layoutMap(nodes, edges) {
  const W = 204, GAPX = 58, GAPY = 10, PAD = 16, TOP = 30;
  const H = (n) => (n.kind === 'flag' ? 26 : 44);
  const rank = new Map(nodes.map((n) => [n.id, n.kind === 'keyTag' || n.kind === 'combat' ? 0 : 1]));
  for (let i = 0; i < nodes.length; i++) {
    let changed = false;
    for (const e of edges) {
      const r = rank.get(e.from) + 1;
      if (r > rank.get(e.to)) { rank.set(e.to, r); changed = true; }
    }
    if (!changed) break;
  }
  let maxRank = 0;
  for (const r of rank.values()) maxRank = Math.max(maxRank, r);
  for (const n of nodes) if (n.kind === 'questStep') rank.set(n.id, maxRank); // goals line up on the right
  const kindOrder = ['keyTag', 'combat', 'scenario', 'monument', 'transform', 'perch', 'dialogue', 'flag', 'questStep'];
  const cols = [];
  for (let r = 0; r <= maxRank; r++) cols.push([]);
  nodes.slice().sort((a, b) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) || a.id.localeCompare(b.id))
    .forEach((n) => cols[rank.get(n.id)].push(n));
  const preds = new Map(nodes.map((n) => [n.id, []]));
  const succs = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) { preds.get(e.to).push(e.from); succs.get(e.from).push(e.to); }
  const pos = new Map();
  const index = () => cols.forEach((col) => col.forEach((n, i) => pos.set(n.id, i - (col.length - 1) / 2)));
  index();
  const sweep = (col, nbrs) => {
    const key = new Map(col.map((n, i) => {
      const ns = nbrs.get(n.id).filter((x) => pos.has(x));
      return [n.id, ns.length ? ns.reduce((s, x) => s + pos.get(x), 0) / ns.length : i - (col.length - 1) / 2];
    }));
    col.sort((a, b) => key.get(a.id) - key.get(b.id));
  };
  for (let it = 0; it < 6; it++) {
    for (let r = 1; r <= maxRank; r++) { sweep(cols[r], preds); index(); }
    for (let r = maxRank - 1; r >= 0; r--) { sweep(cols[r], succs); index(); }
  }
  // Vertical placement: each node beside the average of its parents (roots: their children),
  // keeping column order and pushing overlaps down, for straighter edges.
  const cy = new Map();
  cols.forEach((col) => {
    let floor = TOP;
    for (const n of col) {
      const ns = preds.get(n.id).filter((x) => cy.has(x));
      const want = ns.length ? ns.reduce((s, x) => s + cy.get(x), 0) / ns.length - H(n) / 2 : floor;
      const y = Math.max(floor, want);
      cy.set(n.id, y + H(n) / 2);
      floor = y + H(n) + GAPY;
    }
  });
  for (let r = maxRank - 1; r >= 0; r--) {
    const col = cols[r];
    if (!col.some((n) => preds.get(n.id).length === 0)) continue;
    let floor = TOP;
    for (const n of col) {
      let y = cy.get(n.id) - H(n) / 2;
      if (preds.get(n.id).length === 0) {
        const ks = succs.get(n.id).filter((x) => cy.has(x));
        if (ks.length) y = ks.reduce((s, x) => s + cy.get(x), 0) / ks.length - H(n) / 2;
      }
      y = Math.max(floor, y);
      cy.set(n.id, y + H(n) / 2);
      floor = y + H(n) + GAPY;
    }
  }
  const xy = new Map();
  let bottom = TOP;
  cols.forEach((col, r) => {
    for (const n of col) {
      const y = cy.get(n.id) - H(n) / 2;
      xy.set(n.id, { x: PAD + r * (W + GAPX), y, w: W, h: H(n) });
      bottom = Math.max(bottom, y + H(n));
    }
  });
  return { xy, cols, width: PAD * 2 + cols.length * W + (cols.length - 1) * GAPX, height: bottom + PAD, W, GAPX, PAD };
}

function mapIcon(name, x, y, size, color) {
  const s = iconSvg(name);
  if (!s) return null;
  s.setAttribute('x', x); s.setAttribute('y', y); s.setAttribute('width', size); s.setAttribute('height', size);
  s.setAttribute('color', color);
  return s;
}
function nodeTok(N, n) {
  const k = KIND[n.kind] || KIND.flag;
  if (n.kind === 'dialogue') {
    const info = N.npcById.get(n.npcId);
    return personTok((info ? firstName(info.npc.name) : n.npcId) + ' · ' + n.entryId, { title: n.label });
  }
  return tok(k.cat, k.icon, n.label, { title: n.sublabel || n.label });
}

function interactionMap(N, overlay) {
  overlay = overlay || plainOverlay();
  const graph = N.graph;
  const warnByNode = new Map(graph.warnings.map((w) => [w.nodeId, w]));
  const ui = { focus: null, seedOnly: false, hideUnread: false, isolate: true, lens: true };
  const lens = LENS;
  const scroll = el('div', { class: 'map-scroll' });
  const side = el('div', { class: 'map-side card detail' });
  const legend = el('div', { class: 'legend' }, Object.keys(CAT).map((c) => tok(c, CAT[c].icon, CAT[c].label)));
  const tools = el('div', { class: 'map-tools' },
    lens.active ? el('label', { title: 'Only show what involves the things you focused on' }, el('input', { type: 'checkbox', checked: true, onchange: (e) => { ui.lens = e.target.checked; draw(); } }), 'Follow focus') : null,
    overlay.allowSeedFilter ? el('label', null, el('input', { type: 'checkbox', onchange: (e) => { ui.seedOnly = e.target.checked; draw(); } }), 'Only this seed') : null,
    el('label', { title: 'Hide flags that no dialogue line or quest step ever checks.' }, el('input', { type: 'checkbox', onchange: (e) => { ui.hideUnread = e.target.checked; draw(); } }), 'Hide unused flags'),
    el('label', { title: 'When a node is selected, lay out only the nodes connected to it.' }, el('input', { type: 'checkbox', checked: true, onchange: (e) => { ui.isolate = e.target.checked; draw(); } }), 'Selected chain only'),
    el('button', { class: 'ghost small', onclick: () => { ui.focus = null; draw(); } }, 'Show everything'),
    legend);

  let lastFocus = null;
  function visibleGraph() {
    let nodes = graph.nodes.filter((n) => !(ui.seedOnly && (overlay.cls.get(n.id) || []).includes('absent')) && (!ui.lens || lens.node(n.id)));
    if (ui.hideUnread) nodes = nodes.filter((n) => n.kind !== 'flag' || (N.readers.get(n.id) || []).length > 0);
    let ids = new Set(nodes.map((n) => n.id));
    let edges = graph.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
    const linked = new Set();
    for (const e of edges) { linked.add(e.from); linked.add(e.to); }
    nodes = nodes.filter((n) => linked.has(n.id) || (n.kind !== 'flag' && n.kind !== 'keyTag'));
    ids = new Set(nodes.map((n) => n.id));
    edges = edges.filter((e) => ids.has(e.from) && ids.has(e.to));
    return { nodes, edges };
  }
  function reach(start, edges, forward) {
    const out = new Set();
    const stack = [start];
    while (stack.length) {
      const cur = stack.pop();
      for (const e of edges) {
        const nxt = forward ? (e.from === cur ? e.to : null) : (e.to === cur ? e.from : null);
        if (nxt && !out.has(nxt) && nxt !== start) { out.add(nxt); stack.push(nxt); }
      }
    }
    return out;
  }

  function draw() {
    let { nodes, edges } = visibleGraph();
    if (ui.focus && !nodes.some((n) => n.id === ui.focus)) ui.focus = null;
    const up = ui.focus ? reach(ui.focus, edges, false) : null;
    const down = ui.focus ? reach(ui.focus, edges, true) : null;
    if (ui.focus && ui.isolate) {
      const keep = new Set([ui.focus].concat(Array.from(up), Array.from(down)));
      nodes = nodes.filter((n) => keep.has(n.id));
      edges = edges.filter((e) => (e.from === ui.focus || down.has(e.from)) && down.has(e.to) ||
        (e.to === ui.focus || up.has(e.to)) && up.has(e.from));
    }
    const L = layoutMap(nodes, edges);
    const inFocus = (id) => !ui.focus || id === ui.focus || up.has(id) || down.has(id);
    const defs = sv('defs', null, [['n', '#475467'], ['up', '#cbd5e1'], ['down', '#ffffff']].map(([k, color]) =>
      sv('marker', { id: 'arrow-' + k, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' },
        sv('path', { d: 'M0,0 L10,5 L0,10 z', fill: color }))));
    const svg = sv('svg', { class: 'map', width: L.width, height: L.height, viewBox: '0 0 ' + L.width + ' ' + L.height }, defs);
    svg.addEventListener('click', (ev) => { if (ev.target === svg) { ui.focus = null; draw(); } });
    svg.appendChild(sv('g', null, L.cols.map((col, r) => {
      const kinds = new Set(col.map((n) => n.kind));
      let t = '';
      if (r === 0) t = 'Inputs';
      else if (kinds.size === 1 && kinds.has('flag')) t = 'Memory';
      else if (kinds.size === 1 && kinds.has('questStep')) t = 'Goals';
      return sv('text', { class: 'col-title', x: L.PAD + r * (L.W + L.GAPX), y: 16 }, t.toUpperCase());
    })));

    const edgeLayer = sv('g');
    for (const e of edges) {
      const a = L.xy.get(e.from), b = L.xy.get(e.to);
      const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
      const dx = Math.max(40, Math.abs(x2 - x1) / 2);
      let hl = null;
      if (ui.focus) {
        if ((e.to === ui.focus || up.has(e.to)) && up.has(e.from)) hl = 'up';
        else if ((e.from === ui.focus || down.has(e.from)) && down.has(e.to)) hl = 'down';
      }
      edgeLayer.appendChild(sv('path', {
        class: 'edge ' + e.kind + (hl ? ' ' + hl : ui.focus ? ' dim' : ''),
        d: 'M' + x1 + ',' + y1 + ' C' + (x1 + dx) + ',' + y1 + ' ' + (x2 - dx) + ',' + y2 + ' ' + x2 + ',' + y2,
        'marker-end': 'url(#arrow-' + (hl || 'n') + ')',
      }, sv('title', null, (N.nodeById.get(e.from) || {}).label + ' → ' + (N.nodeById.get(e.to) || {}).label + ' (' + e.kind + ')')));
    }
    svg.appendChild(edgeLayer);

    const nodeLayer = sv('g');
    for (const n of nodes) {
      const p = L.xy.get(n.id);
      const k = KIND[n.kind] || KIND.flag;
      const color = k.cat ? CAT_COLOR[k.cat] : '#98a2b3';
      const extra = (overlay.cls.get(n.id) || []).slice();
      if (warnByNode.get(n.id)) extra.push('warn');
      const classes = ['node', n.kind].concat(extra);
      if (ui.focus === n.id) classes.push('focus');
      else if (!inFocus(n.id)) classes.push('dim');
      const g = sv('g', { class: classes.join(' '), transform: 'translate(' + p.x + ',' + p.y + ')' });
      g.addEventListener('click', (ev) => { ev.stopPropagation(); ui.focus = ui.focus === n.id ? null : n.id; draw(); });
      g.appendChild(sv('title', null, n.label + (n.sublabel ? ' — ' + n.sublabel : '')));
      if (n.kind === 'flag') {
        g.appendChild(sv('rect', { class: 'body', width: p.w, height: p.h, rx: 13 }));
        g.appendChild(mapIcon('flag', 8, 6, 14, extra.includes('on') ? color : '#667085'));
        g.appendChild(sv('text', { x: 27, y: p.h / 2 + 4, 'font-size': '11', fill: '#cfd6e2' }, clip(n.label, 29)));
      } else {
        g.appendChild(sv('rect', { class: 'body', width: p.w, height: p.h, rx: 7 }));
        g.appendChild(mapIcon(k.icon, 9, 13, 18, color));
        const npcInfo = n.kind === 'dialogue' ? N.npcById.get(n.npcId) : null;
        const line1 = npcInfo ? npcInfo.npc.name : n.label;
        const line2 = npcInfo ? 'T' + n.tier + ' · ' + n.entryId : n.sublabel;
        // Status as a small corner icon (in play / done / not in seed / unreachable / playground).
        const ob = extra.map((c) => overlay.badges[c]).filter(Boolean)[0] || (n.origin === 'playground' ? 'flask' : null);
        g.appendChild(sv('text', { x: 34, y: 19, 'font-size': '11.5', 'font-weight': '600', fill: '#e6e9ef' }, clip(line1, ob ? 21 : 27)));
        if (line2) g.appendChild(sv('text', { x: 34, y: 33, 'font-size': '9.5', fill: '#98a2b3' }, clip(line2, 31)));
        if (ob) g.appendChild(mapIcon(ob, p.w - 19, 5, 13, ob === 'x-circle' ? '#f87171' : ob === 'check-circle' ? '#4ade80' : '#98a2b3'));
      }
      nodeLayer.appendChild(g);
    }
    svg.appendChild(nodeLayer);
    scroll.replaceChildren(svg);
    if (ui.focus !== lastFocus) { scroll.scrollTop = 0; scroll.scrollLeft = 0; lastFocus = ui.focus; }
    drawSide();
  }

  function nodeButton(id) {
    const n = N.nodeById.get(id);
    return n ? el('button', { onclick: () => { ui.focus = id; draw(); } }, nodeTok(N, n)) : null;
  }
  function drawSide() {
    if (!ui.focus) {
      fill(side,
        el('div', { class: 'stack' }, el('h4', { text: 'How to read this' }),
          el('div', { class: 'small muted', text: 'Left to right is cause to effect: items feed places you act on, actions and conversations set memory flags, flags unlock lines and quest goals.' }),
          el('div', { class: 'small muted', text: 'Click a box to see what it needs (dashed) and what it leads to (solid). A flag with several sources needs only one of them.' })),
        el('div', { class: 'stack' }, graph.warnings.map((w) =>
          el('div', { class: 'warn-item' + (w.kind === 'flagNeverSet' || w.kind === 'keyTagUnavailable' ? ' bad' : ''), style: { cursor: 'pointer' }, title: 'Click to focus', onclick: () => { ui.focus = w.nodeId; draw(); } }, ic('warning'), ' ', w.message))));
      return;
    }
    const n = N.nodeById.get(ui.focus);
    const inc = graph.edges.filter((e) => e.to === n.id);
    const out = graph.edges.filter((e) => e.from === n.id);
    const status = overlay.status(n);
    const warn = warnByNode.get(n.id);
    const group = (title, list, pick) => list.length ? el('div', { class: 'linkgroup' }, el('span', { class: 'sub', text: title }), el('div', { class: 'linklist' }, list.map((e) => nodeButton(pick(e))))) : null;
    fill(side,
      el('div', { class: 'stack' },
        el('div', { class: 'row' }, nodeTok(N, n), pgBadge(n.origin),
          nodeFocusKey(n) ? el('button', { class: 'ghost small', onclick: () => inspect(nodeFocusKey(n)) }, ic('info'), 'Inspect') : null,
          el('button', { class: 'ghost small', onclick: () => openSequencer('node:' + n.id) }, ic('path'), 'Sequence'),
          nodeFocusKey(n) ? el('button', { class: 'ghost small', title: 'Show only what involves this, everywhere on the page', onclick: () => togglePin(nodeFocusKey(n)) }, ic('eye'), state.pins.includes(nodeFocusKey(n)) ? 'Unfocus' : 'Focus page on this') : null),
        n.sublabel ? el('div', { class: 'small muted', text: n.sublabel }) : null,
        status ? el('div', { class: 'small ' + ((overlay.cls.get(n.id) || []).includes('issue') ? 'bad' : 'muted'), text: status }) : null,
        warn ? el('div', { class: 'warn-item', text: warn.message }) : null,
        n.details && n.details.length ? el('ul', null, n.details.map((d) => el('li', { text: d }))) : null),
      el('div', { class: 'links' },
        group('Needs', inc.filter((e) => e.kind === 'requires'), (e) => e.from),
        group('Blocked by', inc.filter((e) => e.kind === 'blocks'), (e) => e.from),
        group(n.kind === 'flag' ? 'Set by (any)' : 'Fired by', inc.filter((e) => e.kind === 'sets' || e.kind === 'triggers' || e.kind === 'state'), (e) => e.from),
        group(n.kind === 'flag' ? 'Read by' : 'Leads to', out, (e) => e.to),
        n.kind === 'flag' && inc.length === 0 ? el('div', { class: 'warn-item bad', text: 'Nothing sets this flag.' }) : null,
        n.kind === 'flag' && out.length === 0 ? el('div', { class: 'faint small', text: 'Nothing reads this flag (cosmetic / future use).' }) : null));
  }
  draw();
  return el('div', { class: 'stack' }, tools, el('div', { class: 'map-wrap' }, side, scroll));
}

/* ---------- INSPECTOR: click any token to see what it is, follow links, edit ---------- */
const INSP_KEY = 'narrativeSim.inspector';
state.insp = { stack: [], idx: -1, open: false, edit: null, notice: null };
function saveInsp() {
  const i = state.insp;
  sessionStorage.setItem(INSP_KEY, JSON.stringify({ stack: i.stack, idx: i.idx, open: i.open, notice: i.notice }));
}
function loadInsp() {
  try {
    const s = JSON.parse(sessionStorage.getItem(INSP_KEY) || 'null');
    if (s) Object.assign(state.insp, { stack: s.stack || [], idx: s.idx == null ? -1 : s.idx, open: !!s.open, notice: s.notice || null });
  } catch { /* ignore */ }
}
function confirmDiscard() {
  return !state.insp.edit || !state.insp.edit.dirty || window.confirm('Discard your unsaved edit?');
}
function inspect(key) {
  if (!confirmDiscard()) return;
  const i = state.insp;
  if (i.stack[i.idx] !== key) { i.stack = i.stack.slice(0, i.idx + 1); i.stack.push(key); i.idx = i.stack.length - 1; }
  i.open = true; i.edit = null; i.notice = null;
  saveInsp(); drawInspector();
}
function inspGo(idx) { if (!confirmDiscard()) return; state.insp.idx = idx; state.insp.edit = null; state.insp.notice = null; saveInsp(); drawInspector(); }
function closeInspector() { if (!confirmDiscard()) return; state.insp.open = false; state.insp.edit = null; saveInsp(); drawInspector(); }
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || document.querySelector('.picker[style*="flex"]')) return;
  if (state.insp.open) closeInspector();
  else if (state.seq && state.seq.open) closeSequencer();
});

/** Token for a graph node that inspects the underlying entity when clicked. */
function linkTok(N, n) {
  const key = nodeFocusKey(n);
  const k = KIND[n.kind] || KIND.flag;
  if (n.kind === 'dialogue') {
    const info = N.npcById.get(n.npcId);
    return personTok((info ? firstName(info.npc.name) : n.npcId) + ' · ' + n.entryId, { focus: key, title: (info ? info.npc.name : '') + ' says ' + n.entryId });
  }
  if (n.kind === 'questStep') return goalTok(n.label, { focus: key });
  if (n.kind === 'transform') return placeTok('Shift ' + n.label, { icon: 'arrows-clockwise', focus: key, title: n.sublabel });
  if (n.kind === 'scenario') return placeTok(n.label, { icon: 'dice-five', focus: key, title: n.sublabel });
  return tok(k.cat, k.icon, n.label, { focus: key, title: n.sublabel || n.label });
}
function uniqueNodes(ids, N) { return Array.from(new Set(ids)).map((id) => N.nodeById.get(id)).filter(Boolean); }
function inspSection(title, ...kids) {
  const body = kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false);
  return body.length ? el('div', { class: 'insp-sec' }, el('div', { class: 'sub', text: title }), body) : null;
}
function linkRow(label, toks) { return toks.length ? el('div', { class: 'chain' }, el('span', { class: 'faint small', text: label }), toks) : null; }
function viewItem(N, ctx, tag) {
  const items = N.keyItems.filter((i) => i.overworldKeyTag === tag);
  graphAdjacency(N);
  const tagNode = N.nodeById.get('tag:' + tag);
  const needs = tagNode ? uniqueNodes(N.adjOut.get(tagNode.id) || [], N) : [];
  const owned = ctx && ctx.W.chronicle.ownedItemTags.includes(tag);
  const o = ctx && ctx.itemOrigin.get(tag);
  return [
    el('div', { class: 'insp-title' }, itemTok(N, tag, { focus: null })),
    items.map((it) => el('div', { class: 'stack', style: { gap: '2px' } }, el('b', { class: 'row' }, it.name, pgBadge(it.origin)), el('div', { class: 'muted', text: it.description || '' }))),
    el('div', { class: 'faint small', text: 'Key tag: ' + tag + (items.length > 1 ? ' (granted by ' + items.length + ' items)' : '') }),
    ctx ? inspSection('In this run', owned
      ? el('div', { class: 'row' }, ic('check-circle', 'ok'), o && o.v ? 'Picked up in E' + (o.v.index + 1) : 'Carried from the start')
      : el('div', { class: 'row' }, el('span', { class: 'muted', text: 'Not carried.' }), el('button', { class: 'ghost small', disabled: state.busy, onclick: () => acquire(tag) }, '+ Get now, in E' + ctx.eNow))) : null,
    inspSection('Needed by (' + needs.length + ')',
      ['scenario', 'monument', 'transform', 'perch', 'dialogue'].map((k) => {
        const xs = needs.filter((n) => n.kind === k);
        return xs.length ? linkRow(KIND[k].label + 's', xs.map((n) => linkTok(N, n))) : null;
      })),
  ];
}

function viewPlace(N, ctx, id) {
  const def = N.interById.get(id);
  if (!def) return [el('div', { class: 'empty', text: 'Unknown place ' + id }), null];
  const inSeed = ctx && ctx.presentMonuments.has(id);
  const mon = ctx && ctx.W.monuments.find((m) => m.interactableId === id);
  const total = def.scenarios.reduce((s, x) => s + Math.max(0, x.weight), 0) || 1;
  const biome = N.biomeById.get(def.biomeId);
  const flagSet = new Set(def.setsFlags.concat(...def.scenarios.map((s) => s.setsFlags)));
  const shifts = N.landmarkTransformations.filter((x) => x.landmarkId === id);
  const attempts = ctx ? ctx.timeline.flatMap((v) => v.interactions.filter((x) => x.interactableId === id).map((x) => ({ v, x }))) : [];
  return [
    el('div', { class: 'insp-title' }, placeTok(def.name, { focus: null }), pgBadge(def.origin),
      el('button', { class: 'ghost small', style: { 'margin-left': 'auto' }, onclick: () => startMonumentEdit(N, def) }, ic('pencil-simple'), 'Edit')),
    el('div', { class: 'row faint small' }, biome ? [ic(biomeIcon(biome)), biome.name, '·'] : null, def.kind,
      ctx ? (inSeed ? ' · in this seed' : ' · not in this seed') : null),
    overrideNote(N, 'interactable', def),
    mon ? inspSection('This seed',
      mon.rolledScenario ? el('div', { class: 'row' }, placeTok(mon.rolledScenario.title, { icon: 'dice-five' }), el('span', { class: 'muted small', text: mon.rolledScenario.description })) : null,
      shifts.length ? stateChain(N, id, def.initialState, ctx.W.chronicle.landmarkStates[id]) : null,
      attempts.map(({ v, x }) => chainRow([epTag(v.index + 1), x.keyTag ? itemTok(N, x.keyTag) : null, placeTok(x.name, { status: x.success ? 'ok' : 'bad' })],
        x.success ? x.flagsSet.map((f) => flagTok(f)) : el('span', { class: 'muted small', text: x.reason || 'failed' })))) : null,
    inspSection('Scenario roll table', def.scenarios.map((s) => el('div', { class: 'scn ' + (mon && mon.rolledScenario && mon.rolledScenario.id === s.id ? 'rolled' : '') },
      el('span', { class: 'muted', text: pct(Math.max(0, s.weight) / total) }),
      el('div', { class: 'stack', style: { gap: '3px' } }, el('div', { class: 'row' }, el('b', { text: s.title }), pgBadge(s.origin)),
        el('div', { class: 'row' }, s.requiredKeyTag ? itemTok(N, s.requiredKeyTag) : neutralTok('lock-key-open', 'no key'),
          s.rewardCardId ? neutralTok('cards', N.cardName(s.rewardCardId)) : null, s.setsFlags.map((f) => flagTok(f))))))),
    def.setsFlags.length ? inspSection('Any success also sets', el('div', { class: 'row' }, def.setsFlags.map((f) => flagTok(f)))) : null,
    inspSection('Landmark shifts', shifts.map((x) => el('div', { class: 'entry' },
        el('div', { class: 'row', style: { 'justify-content': 'space-between' } },
          el('span', { class: 'chain' }, neutralTok('arrows-clockwise', x.fromState), arrow(), neutralTok('arrows-clockwise', x.toState), pgBadge(x.origin)),
          el('button', { class: 'ghost small', onclick: () => startShiftEdit(N, id, x) }, ic('pencil-simple'), 'Edit')),
        el('div', { class: 'chain' }, el('span', { class: 'faint small', text: 'interact in' }), neutralTok('hourglass', N.epochName(x.triggerEpochId)),
          el('span', { class: 'faint small', text: 'with' }), itemTok(N, x.requiredActionTag)),
        x.description ? el('div', { class: 'faint small', text: x.description }) : null,
        overrideNote(N, 'transform', x))),
      el('button', { class: 'ghost small', style: { 'align-self': 'flex-start' }, onclick: () => startShiftEdit(N, id, null) }, ic('plus'), 'Add landmark shift')),
    inspSection('What that leads to', Array.from(flagSet).map((f) => {
      const readers = uniqueNodes(N.readers.get('flag:' + f) || [], N);
      return readers.length ? chainRow(flagTok(f), readers.map((n) => linkTok(N, n))) : null;
    })),
  ];
}

function entryCard(N, ctx, npc, town, tier, e) {
  const d = ctx && ctx.dialogueByNpc.get(npc.id);
  const used = d && d.entryId === e.id;
  const conds = [];
  if (tier === 1) {
    for (const f of e.requiredFlags) conds.push(flagTok(f, { status: ctx ? (ctx.flagOn(f) ? 'ok' : 'bad') : null }));
    for (const f of e.forbiddenFlags) conds.push(flagTok(f, { title: 'Blocked if ' + f + ' is set', cls: 'strike' }));
    if (e.minLoop > 1) conds.push(neutralTok('infinity', 'loop ≥ ' + e.minLoop));
  } else if (tier === 2) {
    if (e.requiredTraits.length) conds.push(neutralTok('fingerprint', (e.requiredTraits.length > 1 ? 'any of ' : '') + e.requiredTraits.join(' / ')));
    for (const t of e.requiredItemTags) conds.push(itemTok(N, t));
  } else {
    conds.push(neutralTok('hourglass', e.epochId ? N.epochName(e.epochId) : 'any epoch'));
  }
  return el('div', { class: 'entry' + (used ? ' used' : '') },
    el('div', { class: 'row', style: { 'justify-content': 'space-between' } },
      el('span', { class: 'row' }, el('b', { text: e.id }), used ? el('span', { class: 'badge' }, ic('chat-circle-dots'), 'says now') : null),
      el('span', { class: 'row' },
        N.nodeById.has('dlg:' + npc.id + '/' + e.id) ? el('button', { class: 'ghost small icon-only', title: 'Sequence from this line', onclick: () => openSequencer('node:dlg:' + npc.id + '/' + e.id) }, ic('path')) : null,
        el('button', { class: 'ghost small', onclick: () => startEdit(N, town, npc, tier, e) }, ic('pencil-simple'), 'Edit'))),
    el('div', { class: 'chain' }, el('span', { class: 'faint small', text: tier === 3 ? 'when' : 'needs' }), conds.length ? conds : el('span', { class: 'faint small', text: 'nothing' })),
    el('div', { class: 'line-quote', text: '“' + clip(e.lines[0] || '', 120) + '”' + (e.lines.length > 1 ? '  (+' + (e.lines.length - 1) + ')' : '') }),
    e.setsFlags.length ? el('div', { class: 'chain' }, el('span', { class: 'faint small', text: 'sets' }), e.setsFlags.map((f) => flagTok(f))) : null);
}

function viewPerson(N, ctx, npcId) {
  const info = N.npcById.get(npcId);
  if (!info) return [el('div', { class: 'empty', text: 'Unknown person ' + npcId })];
  const { npc, town } = info;
  const d = ctx && ctx.dialogueByNpc.get(npcId);
  const trace = ctx && (ctx.resp.dialogueTraces || []).find((t) => t.npcId === npcId);
  const tiers = [[1, 'tier1Personal'], [2, 'tier2Trait'], [3, 'tier3Crisis']];
  return [
    el('div', { class: 'insp-title' }, personTok(npc.name, { icon: 'user', focus: null })),
    el('div', { class: 'row' }, el('span', { class: 'muted', text: npc.role + ' in' }), neutralTok('house-line', town.name, { focus: 'town:' + town.id }),
      npc.traitTags.map((t) => neutralTok('fingerprint', t, { title: 'NPC trait' }))),
    townOverrideNote(N, town),
    d ? inspSection('Says now (E' + ctx.eNow + ')', d.lines.map((l) => el('div', { class: 'bubble', text: l })),
      d.flagsSet.length ? el('div', { class: 'chain' }, el('span', { class: 'faint small', text: 'sets' }), d.flagsSet.map((f) => flagTok(f))) : null,
      trace ? el('details', { class: 'why-d' }, el('summary', { class: 'faint small', text: 'Why this line' }), traceView(N, trace)) : null) : null,
    tiers.map(([tier, field]) => inspSection(TIER_NAMES[tier] + ' lines', npc.dialogue[field].map((e) => entryCard(N, ctx, npc, town, tier, e)),
      el('button', { class: 'ghost small', style: { 'align-self': 'flex-start' }, onclick: () => startEdit(N, town, npc, tier, null) }, ic('plus'), 'Add ' + TIER_NAMES[tier].toLowerCase() + ' line'))),
  ];
}

function viewFlag(N, ctx, flag) {
  const setters = uniqueNodes(N.setters.get('flag:' + flag) || [], N);
  const readers = uniqueNodes(N.readers.get('flag:' + flag) || [], N);
  const warn = N.graph.warnings.find((w) => w.nodeId === 'flag:' + flag);
  return [
    el('div', { class: 'insp-title' }, flagTok(flag, { focus: null })),
    ctx ? inspSection('In this run', ctx.flagOn(flag) ? flagWhy(N, ctx, flag) : el('div', { class: 'muted', text: 'Not set yet.' })) : null,
    warn ? el('div', { class: 'note' }, ic('warning'), warn.message) : null,
    inspSection('Set by (any one is enough)', setters.length ? el('div', { class: 'row' }, setters.map((n) => linkTok(N, n))) : el('div', { class: 'bad small', text: 'Nothing sets this flag.' })),
    inspSection('Read by', readers.length ? el('div', { class: 'row' }, readers.map((n) => linkTok(N, n))) : el('div', { class: 'faint small', text: 'Nothing reads this flag.' })),
  ];
}

function viewGoal(N, ctx, questId) {
  const q = N.questById.get(questId);
  if (!q) return [el('div', { class: 'empty', text: 'Unknown quest ' + questId })];
  const status = ctx && ctx.resp.quests.quests.find((x) => x.questId === questId);
  return [
    el('div', { class: 'insp-title' }, goalTok(q.title, { focus: null }), pgBadge(q.origin),
      el('button', { class: 'ghost small', style: { 'margin-left': 'auto' }, onclick: () => startQuestEdit(N, q) }, ic('pencil-simple'), 'Edit')),
    el('div', { class: 'faint small', text: q.questType + (q.isMultiEpoch ? ' · multi-epoch' : '') }),
    overrideNote(N, 'quest', q),
    q.steps.slice().sort((a, b) => a.stepIndex - b.stepIndex).map((s) => {
      const done = status && (status.steps.find((x) => x.stepIndex === s.stepIndex) || {}).completed;
      return el('div', { class: 'entry' + (done ? ' used' : '') },
        el('div', { class: 'row' }, goalTok('Step ' + (s.stepIndex + 1), { status: done ? 'ok' : null, off: !done }), neutralTok('hourglass', N.epochName(s.epochId))),
        el('div', { text: s.description }),
        el('div', { class: 'chain' }, el('span', { class: 'faint small', text: 'needs' }), flagTok(s.requiredFlag)),
        el('div', { class: 'chain' }, el('span', { class: 'faint small', text: 'set by' }), setterToks(N, s.requiredFlag, null)),
        el('div', { class: 'faint small', text: 'Reward: ' + s.rewardType + ' · ' + s.rewardId }));
    }),
  ];
}

function viewTown(N, ctx, townId) {
  const t = N.townById.get(townId);
  if (!t) return [el('div', { class: 'empty', text: 'Unknown town ' + townId })];
  const node = ctx && ctx.W.towns.find((x) => x.townId === townId);
  const biome = N.biomeById.get(t.biomeId);
  return [
    el('div', { class: 'insp-title' }, neutralTok('house-line', t.name), pgBadge(t.origin)),
    el('div', { class: 'row faint small' }, biome ? [ic(biomeIcon(biome)), biome.name] : null,
      ctx ? (node ? ' · in this seed (' + node.visibility + ')' : ' · not in this seed') : null),
    townOverrideNote(N, t),
    inspSection('People', el('div', { class: 'row' }, t.npcs.map((n) => personTok(n.name, { icon: 'user', focus: 'person:' + n.id })))),
    (t.eavesdropPerches || []).length ? inspSection('Eavesdrop perches', t.eavesdropPerches.map((p) => el('div', { class: 'stack', style: { gap: '3px' } },
      chainRow(p.requiredKeyTag ? itemTok(N, p.requiredKeyTag) : neutralTok('lock-key-open', 'no key'), placeTok(p.id, { icon: 'ear' }), flagTok(p.setsFlag)),
      el('div', { class: 'faint small', text: '“' + p.overheardLine + '”' })))) : null,
    inspSection('Across the loop', N.epochOrder.map((ep) => {
      const v = t.epochVariants[ep.id];
      return v ? el('div', { class: 'entry' }, el('div', { class: 'row' }, neutralTok('hourglass', ep.name), el('b', { text: v.name })),
        el('div', { class: 'muted small', text: v.description }), el('div', { class: 'crisis' }, ic('warning'), el('span', { text: v.crisisSummary }))) : null;
    })),
    node && node.cameoCharacterId ? inspSection('Cameo this seed', neutralTok('user-circle', pretty(node.cameoCharacterId))) : null,
  ];
}

/* ----- editors: one shared frame (form / JSON / preview / save / revert) + one form per record type ----- */
const EMPTY_ENTRY = {
  1: () => ({ id: '', requiredFlags: [], forbiddenFlags: [], minLoop: 1, lines: [''], setsFlags: [] }),
  2: () => ({ id: '', requiredTraits: [], requiredItemTags: [], lines: [''], setsFlags: [] }),
  3: () => ({ id: '', lines: [''], setsFlags: [] }),
};
const TIER_FIELD = { 1: 'tier1Personal', 2: 'tier2Trait', 3: 'tier3Crisis' };
const KIND_NOUN = { town: 'town', interactable: 'monument', quest: 'quest', transform: 'landmark shift' };
function beginEdit(ed) {
  if (!confirmDiscard()) return;
  state.insp.edit = Object.assign({ tab: 'form', preview: null, error: null, dirty: false, busy: false }, ed);
  state.insp.notice = null;
  drawInspector();
}
function startEdit(N, town, npc, tier, entry) {
  const draft = entry ? clone(entry) : EMPTY_ENTRY[tier]();
  if (!entry) {
    const taken = new Set(['tier1Personal', 'tier2Trait', 'tier3Crisis'].flatMap((f) => npc.dialogue[f].map((x) => x.id)));
    draft.id = uniqueId(npc.id.replace(/^npc_/, '') + '_t' + tier, taken);
  }
  beginEdit({ type: 'line', kind: 'town', townId: town.id, npcId: npc.id, tier, originalId: entry ? entry.id : null, draft });
}
function startMonumentEdit(N, def) {
  const draft = clone(def);
  delete draft.origin;
  beginEdit({ type: 'monument', kind: 'interactable', originalId: def.id, draft });
}
function startQuestEdit(N, quest) {
  let draft;
  if (quest) { draft = clone(quest); delete draft.origin; }
  else {
    draft = { id: uniqueId('pg_quest', new Set(N.quests.map((q) => q.id))), title: 'New quest', questType: 'TownMiniQuest', isMultiEpoch: false,
      steps: [{ stepIndex: 0, epochId: N.epochOrder[0].id, description: '', requiredFlag: '', rewardType: 'UtilityCard', rewardId: (N.cards[0] || {}).id || '' }] };
    const i = state.insp;
    i.stack = i.stack.slice(0, i.idx + 1).concat(['goal:' + draft.id]); i.idx = i.stack.length - 1; i.open = true;
  }
  beginEdit({ type: 'quest', kind: 'quest', originalId: quest ? quest.id : null, isNew: !quest, draft });
}
function startShiftEdit(N, landmarkId, shift) {
  let draft;
  if (shift) { draft = clone(shift); delete draft.origin; }
  else {
    const def = N.interById.get(landmarkId);
    const chain = N.landmarkTransformations.filter((x) => x.landmarkId === landmarkId);
    const from = chain.length ? chain[chain.length - 1].toState : def.initialState;
    draft = { id: uniqueId(landmarkId + '_shift', new Set(N.landmarkTransformations.map((x) => x.id))), landmarkId, fromState: from, toState: '',
      triggerEpochId: N.epochOrder[0].id, targetEpochId: (N.epochOrder[1] || N.epochOrder[0]).id, requiredActionTag: (N.keyItems[0] || {}).overworldKeyTag || '', description: '' };
  }
  beginEdit({ type: 'shift', kind: 'transform', originalId: shift ? shift.id : null, draft });
}

async function previewEdit(N, remove) {
  const ed = state.insp.edit;
  ed.busy = true; ed.error = null; drawInspector();
  try {
    const world = playAction() && playAction().response ? playAction().request : null;
    ed.preview = await postJson('/api/edits/preview', { kind: ed.kind, record: editRecord(N, ed, remove), world });
  } catch (err) { ed.error = String(err && err.message || err); ed.preview = null; }
  ed.busy = false; drawInspector();
}
async function saveEdit(N, remove) {
  const ed = state.insp.edit;
  if (remove && !window.confirm('Delete line ' + ed.originalId + '? (Saved to the Playground; Master is unchanged.)')) return;
  ed.busy = true; ed.error = null; drawInspector();
  try {
    const res = await postJson('/api/edits/save', { kind: ed.kind, record: editRecord(N, ed, remove) });
    state.insp.edit = null;
    state.insp.notice = (remove ? 'Deleted ' : 'Saved ') + (ed.type === 'line' ? (ed.originalId || ed.draft.id) : res.id) +
      ' to the Playground (' + res.savedPath.split('/').slice(-2).join('/') + '). Master is unchanged.';
    saveInsp();
    await afterDataChange();
  } catch (err) { ed.busy = false; ed.error = String(err && err.message || err); drawInspector(); }
}
async function revertRecord(kind, id, inMaster) {
  const q = inMaster ? 'Delete the Playground edits for this ' + KIND_NOUN[kind] + ' and go back to the Master version?'
    : 'Delete this Playground-only ' + KIND_NOUN[kind] + '?';
  if (!window.confirm(q)) return;
  try {
    await postJson('/api/edits/revert', { kind, id });
    state.insp.notice = inMaster ? 'Reverted to the Master version.' : 'Deleted from the Playground.';
    if (!inMaster && kind === 'quest') { const i = state.insp; i.stack.splice(i.idx, 1); i.idx = Math.max(0, i.idx - 1); if (!i.stack.length) i.open = false; }
    saveInsp();
    await afterDataChange();
  } catch (err) { state.insp.notice = 'Failed: ' + (err && err.message || err); drawInspector(); }
}
function revertTown(townId) { return revertRecord('town', townId, true); }
/** "Playground edits · Revert" / "Playground-only · Delete" note for any editable record. */
function overrideNote(N, kind, rec) {
  if (!rec || rec.origin !== 'playground') return null;
  const inMaster = ((N.masterIds || {})[kind] || []).includes(rec.id);
  return el('div', { class: 'note' }, ic('flask'),
    el('span', { text: inMaster ? 'Has Playground edits (Master is unchanged).' : 'Playground-only ' + KIND_NOUN[kind] + '.' }),
    el('button', { class: 'ghost small', onclick: () => revertRecord(kind, rec.id, inMaster) }, ic(inMaster ? 'arrow-u-up-left' : 'trash'), inMaster ? 'Revert to Master' : 'Delete'));
}
function townOverrideNote(N, town) { return overrideNote(N, 'town', town); }
/** Data changed on disk: drop caches and re-run (hot reload may also reload the page). */
async function afterDataChange() {
  state.narrative = {};
  for (const a of Object.values(state.byView)) if (a) a.scope = 'merged';
  $('scopeSelect').value = 'merged';
  persist();
  drawInspector();
  // The data watcher normally reloads the page (restoring the views and this inspector).
  // If it does not (e.g. file watching unsupported), refresh in place.
  setTimeout(() => {
    const a = state.last;
    if (a && a.request) run(Object.assign({}, a, { scope: 'merged' }));
    else render();
  }, 900);
}

/** Chip list editor. kind: 'flag' | 'item' | 'trait'. */
function chipEditor(N, values, kind, onChange) {
  const known = kind === 'flag' ? N.graph.nodes.filter((n) => n.kind === 'flag').map((n) => n.label)
    : kind === 'item' ? Array.from(new Set(N.keyItems.map((i) => i.overworldKeyTag))) : (N.knownTraits || []);
  const listId = 'dl-' + kind;
  const input = el('input', { list: listId, placeholder: kind === 'item' ? 'add item key…' : 'add ' + kind + '…', style: { flex: '1', 'min-width': '120px' } });
  const add = () => {
    const v = input.value.trim();
    if (!v) return;
    if (kind === 'item' && !known.includes(v)) { input.setCustomValidity('Pick an existing key tag'); input.reportValidity(); return; }
    if (!values.includes(v)) onChange(values.concat([v]));
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  input.addEventListener('input', () => input.setCustomValidity(''));
  const chip = (v) => {
    const t = kind === 'flag' ? flagTok(v, { focus: null }) : kind === 'item' ? itemTok(N, v, { focus: null }) : neutralTok('fingerprint', v);
    const isNew = kind !== 'item' && !known.includes(v);
    return el('span', { class: 'row', style: { gap: '2px' } }, t, isNew ? el('span', { class: 'badge', title: kind === 'flag' ? 'No existing data sets or reads this flag yet' : 'New trait' }, 'new') : null,
      el('button', { class: 'ghost small icon-only', title: 'Remove', onclick: () => onChange(values.filter((x) => x !== v)) }, ic('x')));
  };
  return el('div', { class: 'chips' }, values.map(chip), input,
    el('datalist', { id: listId }, known.sort().map((k) => el('option', { value: k }))),
    el('button', { class: 'ghost small icon-only', title: 'Add', onclick: add }, ic('plus')));
}
function impactView(N, imp) {
  if (!imp) return null;
  const list = (icon, title, items, cls) => items.length ? el('div', { class: 'stack', style: { gap: '3px' } }, el('div', { class: 'row small ' + (cls || '') }, ic(icon), el('b', { text: title })), items.map((x) => el('div', { class: 'small', style: { 'padding-left': '18px' }, text: x }))) : null;
  const r = imp.run;
  const name = (id) => (N.interById.get(id) || { name: id }).name;
  return el('div', { class: 'impact' },
    el('div', { class: 'sub', text: 'Impact preview' }), el('div', { class: 'stale-note faint small', text: 'Outdated: you changed something since. Preview again.' }),
    imp.noEffect ? el('div', { class: 'row muted' }, ic('check-circle', 'ok'), 'No effect on this run, the 100-seed audit, or data checks.') : null,
    r ? list('clock-counter-clockwise', 'This run', r.lines.map((x) => 'E' + (x.visit + 1) + ' ' + x.npcName + ': ' + x.before + ' → ' + x.after)
      .concat(r.quests.map((x) => x.title + ' step ' + (x.stepIndex + 1) + (x.after ? ' becomes done' : ' no longer done')))
      .concat(r.landmarks.map((x) => name(x.interactableId) + ': ' + x.before + ' → ' + x.after))
      .concat((r.rolls || []).map((x) => name(x.interactableId) + ' now rolls ' + x.after + ' (was ' + x.before + ')'))) : el('div', { class: 'faint small', text: 'Generate a world to also preview the effect on a playthrough.' }),
    list('x-circle', 'New audit problems (100 seeds)', imp.audit.added, 'bad'),
    list('check-circle', 'Audit problems fixed', imp.audit.resolved, 'ok'),
    list('warning', 'New graph warnings', imp.graphWarnings.added, 'bad'),
    list('check-circle', 'Graph warnings resolved', imp.graphWarnings.resolved, 'ok'),
    list('x-circle', 'New data-check issues', imp.validation.added, 'bad'),
    list('check-circle', 'Data-check issues resolved', imp.validation.resolved, 'ok'));
}

/* Small form controls. "quiet" controls never redraw while typing (redrawing would steal focus). */
function fieldRow(label, control, hint, hintCls) {
  return el('div', { class: 'field' }, el('label', null, label), control, hint ? el('div', { class: 'small ' + (hintCls || 'faint'), text: hint }) : null);
}
function textIn(value, onQuiet, attrs) {
  const i = el('input', Object.assign({ value: value == null ? '' : value }, attrs || {}));
  i.addEventListener('input', () => onQuiet(i.value));
  return i;
}
function textArea(value, onQuiet, rows) {
  const t = el('textarea', { rows: rows || 2 }, value || '');
  t.addEventListener('input', () => onQuiet(t.value));
  return t;
}
function selectIn(options, value, onChange) {
  const s = el('select', null, options.map(([v, label]) => el('option', { value: v, selected: v === (value || '') }, label)));
  s.addEventListener('change', () => onChange(s.value));
  return s;
}
function datalistIn(id, values) { return el('datalist', { id }, values.map((v) => el('option', { value: v }))); }
function itemOptions(N, noneLabel) {
  return [['', noneLabel]].concat(Array.from(new Set(N.keyItems.map((i) => i.overworldKeyTag))).sort().map((t) => [t, itemName(N, t) + ' (' + t + ')']));
}
function epochOptions(N) { return N.epochOrder.map((e) => [e.id, e.name]); }
function flagSetterHint(N, flag) {
  return flag && !(N.setters.get('flag:' + flag) || []).length ? 'Nothing sets ' + flag + ' yet, so this can never happen.' : null;
}

const EDITORS = {
  line: {
    title: (N, ed) => [ed.originalId ? 'Edit line' : 'New line', personTok((N.npcById.get(ed.npcId) || { npc: { name: ed.npcId } }).npc.name, { icon: 'user', focus: null })],
    subtitle: (N, ed) => TIER_NAMES[ed.tier] + ' line. Saved as a Playground override of ' + (N.townById.get(ed.townId) || {}).name + '; Master is never changed.',
    jsonTarget: (ed) => ed.draft,
    applyJson: (ed, parsed) => { ed.draft = Object.assign(EMPTY_ENTRY[ed.tier](), parsed); if (ed.originalId) ed.draft.id = ed.originalId; },
    canDelete: (N, ed) => !!ed.originalId,
    form: (N, ed, set, quiet) => {
      const d = ed.draft;
      const unset = ed.tier === 1 ? d.requiredFlags.filter((f) => flagSetterHint(N, f)) : [];
      return [
        fieldRow('Line id', ed.originalId ? el('div', { class: 'row' }, el('b', { text: d.id }), el('span', { class: 'faint small', text: '(fixed)' })) : textIn(d.id, (v) => quiet(() => { d.id = v.trim(); }))),
        ed.tier === 1 ? [
          fieldRow('Plays only if these flags are set', chipEditor(N, d.requiredFlags, 'flag', (v) => set(() => { d.requiredFlags = v; })),
            unset.length ? 'Warning: nothing sets ' + unset.join(', ') + ', so this line can never play.' : null, 'bad'),
          fieldRow('…and none of these are set', chipEditor(N, d.forbiddenFlags, 'flag', (v) => set(() => { d.forbiddenFlags = v; })), 'Useful to stop a line repeating once something newer has happened.'),
          fieldRow('From loop', textIn(d.minLoop, (v) => quiet(() => { d.minLoop = Math.max(1, Number(v) || 1); }), { type: 'number', min: 1, style: { width: '80px' } })),
        ] : null,
        ed.tier === 2 ? [
          fieldRow('Player has any of these traits', chipEditor(N, d.requiredTraits, 'trait', (v) => set(() => { d.requiredTraits = v; })), 'Empty = any player.'),
          fieldRow('…and carries all of these items', chipEditor(N, d.requiredItemTags, 'item', (v) => set(() => { d.requiredItemTags = v; }))),
        ] : null,
        ed.tier === 3 ? fieldRow('Epoch', selectIn([['', 'Any epoch (generic)']].concat(epochOptions(N)), d.epochId, (v) => set(() => { d.epochId = v || undefined; }))) : null,
        fieldRow('Lines (one per row)', textArea(d.lines.join('\n'), (v) => quiet(() => { d.lines = v.split('\n'); }), Math.max(4, d.lines.reduce((n, l) => n + 1 + Math.floor(l.length / 48), 0) + 1))),
        fieldRow('Saying it sets these flags', chipEditor(N, d.setsFlags, 'flag', (v) => set(() => { d.setsFlags = v; }))),
      ];
    },
  },

  monument: {
    title: (N, ed) => ['Edit monument', placeTok(ed.draft.name || ed.draft.id, { focus: null })],
    subtitle: (N, ed) => 'Saved as a Playground override of ' + ed.draft.id + '; Master is never changed.',
    jsonTarget: (ed) => ed.draft,
    applyJson: (ed, parsed) => { ed.draft = Object.assign(clone(ed.draft), parsed, { id: ed.originalId }); },
    canDelete: () => false,
    form: (N, ed, set, quiet) => {
      const d = ed.draft;
      const fromFile = new Set(N.playgroundScenarioIds || []);
      const total = () => d.scenarios.reduce((s, x) => s + Math.max(0, Number(x.weight) || 0), 0);
      const oddsText = (s) => total() > 0 ? pct(Math.max(0, Number(s.weight) || 0) / total()) : '—';
      const refreshOdds = () => document.querySelectorAll('#inspector [data-odds]').forEach((n) => { n.textContent = oddsText(d.scenarios[Number(n.dataset.odds)]); });
      const states = Array.from(new Set([d.initialState].concat(N.landmarkTransformations.filter((x) => x.landmarkId === d.id).flatMap((x) => [x.fromState, x.toState]))));
      const cards = [['', 'No reward card']].concat(N.cards.map((c) => [c.id, c.name]));
      const used = new Set(d.scenarios.map((s) => s.id));
      return [
        fieldRow('Name', textIn(d.name, (v) => quiet(() => { d.name = v; }))),
        el('div', { class: 'row faint small' }, 'id ' + d.id + ' · ' + d.kind + ' · ' + ((N.biomeById.get(d.biomeId) || {}).name || d.biomeId)),
        fieldRow('Starting landmark state', [textIn(d.initialState, (v) => quiet(() => { d.initialState = v.trim(); }), { list: 'dl-states' }), datalistIn('dl-states', states)],
          'Landmark shifts start from this state.'),
        fieldRow('Any successful interaction sets', chipEditor(N, d.setsFlags, 'flag', (v) => set(() => { d.setsFlags = v; }))),
        fieldRow('Key needed when no scenario is rolled', selectIn(itemOptions(N, 'No key'), d.requiredKeyTag, (v) => set(() => { d.requiredKeyTag = v; })),
          d.scenarios.length ? 'Only used if the scenario table is empty: a rolled scenario\u2019s key always replaces it.' : null),
        el('div', { class: 'sub', text: 'Scenario roll table' }),
        total() <= 0 && d.scenarios.length ? el('div', { class: 'note bad' }, ic('warning'), 'All weights are 0: every seed falls back to the first scenario.') : null,
        d.scenarios.map((s, i) => fromFile.has(s.id)
          ? el('div', { class: 'entry', style: { opacity: '.7' } }, el('div', { class: 'row' }, el('b', { text: s.title }), pgBadge('playground'), el('span', { class: 'faint small', 'data-odds': i, text: oddsText(s) })),
              el('div', { class: 'faint small', text: 'Added by the Scenario Builder file (playground/scenarios/scenarios.json). It still takes part in the roll; edit it there.' }))
          : el('div', { class: 'entry' },
            el('div', { class: 'row', style: { 'flex-wrap': 'nowrap' } }, textIn(s.title, (v) => quiet(() => { s.title = v; }), { style: { flex: '1' } }),
              el('span', { class: 'muted small', 'data-odds': i, title: 'Chance to roll', text: oddsText(s) }),
              el('button', { class: 'ghost small icon-only danger', title: 'Remove scenario', onclick: () => set(() => { d.scenarios.splice(i, 1); }) }, ic('trash'))),
            el('div', { class: 'faint small', text: 'id ' + s.id }),
            fieldRow('Weight', textIn(s.weight, (v) => { quiet(() => { s.weight = Math.max(0, Number(v) || 0); }); refreshOdds(); }, { type: 'number', min: 0, style: { width: '90px' } })),
            fieldRow('Description', textArea(s.description, (v) => quiet(() => { s.description = v; }))),
            fieldRow('Key needed', selectIn(itemOptions(N, 'No key needed'), s.requiredKeyTag, (v) => set(() => { s.requiredKeyTag = v; }))),
            fieldRow('Reward card', selectIn(cards, s.rewardCardId, (v) => set(() => { s.rewardCardId = v || undefined; }))),
            fieldRow('Sets flags', chipEditor(N, s.setsFlags, 'flag', (v) => set(() => { s.setsFlags = v; }))))),
        el('button', { class: 'ghost small', style: { 'align-self': 'flex-start' }, onclick: () => set(() => {
          d.scenarios.push({ id: uniqueId(d.id + '_scenario', used), title: 'New scenario', weight: 10, description: '', requiredKeyTag: '', setsFlags: [] });
        }) }, ic('plus'), 'Add scenario'),
      ];
    },
  },

  quest: {
    title: (N, ed) => [ed.isNew ? 'New quest' : 'Edit quest', goalTok(ed.draft.title || ed.draft.id, { focus: null })],
    subtitle: (N, ed) => (ed.isNew ? 'Saved as a Playground-only quest' : 'Saved as a Playground override of ' + ed.draft.id) + '; Master is never changed.',
    jsonTarget: (ed) => ed.draft,
    applyJson: (ed, parsed) => { ed.draft = Object.assign(clone(ed.draft), parsed); if (ed.originalId) ed.draft.id = ed.originalId; },
    canDelete: () => false,
    form: (N, ed, set, quiet) => {
      const d = ed.draft;
      const types = Array.from(new Set(N.quests.map((q) => q.questType).concat(['TownMiniQuest', 'StoryQuest'])));
      const rewardTypes = Array.from(new Set(['UtilityCard', 'ItemUnlock', 'ItemDurability', 'CorruptionReduction', 'BossDebuff'].concat(N.quests.flatMap((q) => q.steps.map((s) => s.rewardType)))));
      const move = (i, by) => set(() => { const [x] = d.steps.splice(i, 1); d.steps.splice(i + by, 0, x); });
      return [
        ed.isNew ? fieldRow('Quest id', textIn(d.id, (v) => quiet(() => { d.id = v.trim(); }))) : el('div', { class: 'faint small', text: 'id ' + d.id }),
        fieldRow('Title', textIn(d.title, (v) => quiet(() => { d.title = v; }))),
        el('div', { class: 'row' },
          fieldRow('Type', [textIn(d.questType, (v) => quiet(() => { d.questType = v; }), { list: 'dl-qtypes' }), datalistIn('dl-qtypes', types)]),
          el('label', { class: 'carry-item', style: { 'margin-top': '16px' } }, (() => { const c = el('input', { type: 'checkbox', checked: d.isMultiEpoch }); c.addEventListener('change', () => set(() => { d.isMultiEpoch = c.checked; })); return c; })(), 'spans several epochs')),
        el('div', { class: 'sub', text: 'Steps (done in order)' }),
        d.steps.map((s, i) => el('div', { class: 'entry' },
          el('div', { class: 'row', style: { 'justify-content': 'space-between' } }, goalTok('Step ' + (i + 1), { focus: null }),
            el('span', { class: 'row' },
              el('button', { class: 'ghost small icon-only', title: 'Move up', disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
              el('button', { class: 'ghost small icon-only', title: 'Move down', disabled: i === d.steps.length - 1, onclick: () => move(i, 1) }, '↓'),
              el('button', { class: 'ghost small icon-only danger', title: 'Remove step', disabled: d.steps.length === 1, onclick: () => set(() => { d.steps.splice(i, 1); }) }, ic('trash')))),
          fieldRow('Epoch', selectIn(epochOptions(N), s.epochId, (v) => set(() => { s.epochId = v; }))),
          fieldRow('What the player does', textArea(s.description, (v) => quiet(() => { s.description = v; }))),
          fieldRow('Done when this flag is set', textIn(s.requiredFlag, (v) => quiet(() => { s.requiredFlag = v.trim(); }), { list: 'dl-flag' }), flagSetterHint(N, s.requiredFlag), 'bad'),
          el('div', { class: 'row' },
            fieldRow('Reward type', selectIn(rewardTypes.map((t) => [t, t]), s.rewardType, (v) => set(() => {
              s.rewardType = v;
              s.rewardId = v === 'UtilityCard' ? ((N.cards[0] || {}).id || '') : v === 'ItemUnlock' || v === 'ItemDurability' ? ((N.items || [])[0] || {}).id || '' : '';
            }))),
            s.rewardType === 'UtilityCard' ? fieldRow('Card', selectIn(N.cards.map((c) => [c.id, c.name]), s.rewardId, (v) => set(() => { s.rewardId = v; })))
              : s.rewardType === 'ItemUnlock' || s.rewardType === 'ItemDurability' ? fieldRow('Item', selectIn((N.items || []).map((i) => [i.id, i.name]), s.rewardId, (v) => set(() => { s.rewardId = v; })))
              : fieldRow('Reward value', textIn(s.rewardId, (v) => quiet(() => { s.rewardId = v; })))))),
        datalistIn('dl-flag', N.graph.nodes.filter((n) => n.kind === 'flag').map((n) => n.label).sort()),
        el('button', { class: 'ghost small', style: { 'align-self': 'flex-start' }, onclick: () => set(() => {
          const last = d.steps[d.steps.length - 1];
          d.steps.push({ stepIndex: d.steps.length, epochId: last ? last.epochId : N.epochOrder[0].id, description: '', requiredFlag: '', rewardType: last ? last.rewardType : 'UtilityCard', rewardId: '' });
        }) }, ic('plus'), 'Add step'),
      ];
    },
  },

  shift: {
    title: (N, ed) => [ed.originalId ? 'Edit landmark shift' : 'New landmark shift', placeTok((N.interById.get(ed.draft.landmarkId) || { name: ed.draft.landmarkId }).name, { focus: null })],
    subtitle: (N, ed) => (ed.originalId ? 'Saved as a Playground override of ' + ed.draft.id : 'Saved as a Playground-only shift') + '; Master is never changed.',
    jsonTarget: (ed) => ed.draft,
    applyJson: (ed, parsed) => { ed.draft = Object.assign(clone(ed.draft), parsed, { landmarkId: ed.draft.landmarkId }); if (ed.originalId) ed.draft.id = ed.originalId; },
    canDelete: () => false,
    form: (N, ed, set, quiet) => {
      const d = ed.draft;
      const def = N.interById.get(d.landmarkId);
      const states = Array.from(new Set([def ? def.initialState : ''].concat(N.landmarkTransformations.filter((x) => x.landmarkId === d.landmarkId).flatMap((x) => [x.fromState, x.toState])))).filter(Boolean);
      return [
        ed.originalId ? el('div', { class: 'faint small', text: 'id ' + d.id }) : fieldRow('Shift id', textIn(d.id, (v) => quiet(() => { d.id = v.trim(); }))),
        datalistIn('dl-states', states),
        el('div', { class: 'row', style: { 'flex-wrap': 'nowrap', 'align-items': 'flex-end' } },
          fieldRow('From state', textIn(d.fromState, (v) => quiet(() => { d.fromState = v.trim(); }), { list: 'dl-states' })),
          el('span', { style: { 'padding-bottom': '9px' } }, arrow()),
          fieldRow('To state', textIn(d.toState, (v) => quiet(() => { d.toState = v.trim(); }), { list: 'dl-states' }))),
        fieldRow('Happens when the player interacts in', selectIn(epochOptions(N), d.triggerEpochId, (v) => set(() => { d.triggerEpochId = v; }))),
        fieldRow('…using this item', selectIn(itemOptions(N, 'Pick an item').slice(1), d.requiredActionTag, (v) => set(() => { d.requiredActionTag = v; })),
          'The monument\u2019s own key is still needed to interact at all.'),
        fieldRow('Shows up from epoch', selectIn(epochOptions(N), d.targetEpochId, (v) => set(() => { d.targetEpochId = v; }))),
        fieldRow('Description', textArea(d.description, (v) => quiet(() => { d.description = v; }), 3)),
        el('div', { class: 'faint small', text: 'Firing it sets the flag ' + d.landmarkId + ':' + (d.toState || '…') + ', which quests and dialogue can require.' }),
      ];
    },
  },
};

function viewEditor(N, ctx) {
  const ed = state.insp.edit;
  const E = EDITORS[ed.type];
  // set(): structural change -> redraw. quiet(): typing -> update in place, mark preview outdated.
  const set = (fn) => { fn(); ed.dirty = true; ed.preview = null; drawInspector(); };
  const quiet = (fn) => {
    fn(); ed.dirty = true;
    const panel = $('inspector');
    const imp = panel.querySelector('.impact');
    if (imp) imp.classList.add('stale');
    const problem = editProblem(N, ed);
    panel.querySelectorAll('[data-save], [data-preview]').forEach((btn) => { btn.disabled = ed.busy || !!problem; btn.title = problem || ''; });
  };
  let body;
  if (ed.tab === 'json') {
    const ta = el('textarea', { class: 'mono', rows: 18 }, JSON.stringify(E.jsonTarget(ed), null, 2));
    ta.addEventListener('input', () => { ed.dirty = true; });
    body = [ta, el('div', { class: 'row' }, el('button', { class: 'ghost small', onclick: () => {
      try { E.applyJson(ed, JSON.parse(ta.value)); ed.dirty = true; ed.preview = null; ed.error = null; ed.tab = 'form'; }
      catch (err) { ed.error = 'JSON error: ' + err.message; }
      drawInspector();
    } }, ic('check-circle'), 'Apply JSON'), el('span', { class: 'faint small', text: 'The id cannot change here.' }))];
  } else {
    body = E.form(N, ed, set, quiet);
  }
  const problem = editProblem(N, ed);
  return [
    el('div', { class: 'insp-title' }, ic('pencil-simple'), E.title(N, ed)),
    el('div', { class: 'faint small', text: E.subtitle(N, ed) }),
    currentScope() !== 'merged' ? el('div', { class: 'note' }, ic('warning'), 'You are viewing Master only. Playground edits show in “Master + Playground” (saving switches to it).') : null,
    el('div', { class: 'seg' },
      el('button', { class: ed.tab === 'form' ? 'on small' : 'small', onclick: () => { ed.tab = 'form'; drawInspector(); } }, 'Form'),
      el('button', { class: ed.tab === 'json' ? 'on small' : 'small', onclick: () => { ed.tab = 'json'; drawInspector(); } }, ic('brackets-curly'), 'JSON')),
    body,
    ed.error ? el('div', { class: 'note bad' }, ic('x-circle'), ed.error) : null,
    impactView(N, ed.preview),
    el('div', { class: 'row edit-actions' },
      el('button', { disabled: ed.busy || !!problem, class: 'ghost', title: problem || '', 'data-preview': true, onclick: () => previewEdit(N, false) }, ic('lightbulb'), ed.busy ? 'Working…' : 'Preview impact'),
      el('button', { disabled: ed.busy || !!problem, title: problem || '', 'data-save': true, onclick: () => saveEdit(N, false) }, ic('floppy-disk'), 'Save to Playground'),
      el('button', { class: 'ghost', disabled: ed.busy, onclick: () => cancelEdit() }, 'Cancel'),
      E.canDelete(N, ed) ? el('button', { class: 'ghost danger', disabled: ed.busy, style: { 'margin-left': 'auto' }, title: 'Delete this line (Playground only)', onclick: () => saveEdit(N, true) }, ic('trash')) : null),
  ];
}
function cancelEdit() {
  if (!confirmDiscard()) return;
  const ed = state.insp.edit;
  state.insp.edit = null;
  if (ed && ed.isNew && ed.type === 'quest') { const i = state.insp; i.stack.splice(i.idx, 1); i.idx = i.stack.length - 1; if (i.idx < 0) i.open = false; saveInsp(); }
  drawInspector();
}

let inspDrawing = false;
function drawInspector() {
  if (inspDrawing) { setTimeout(drawInspector, 0); return; }
  inspDrawing = true;
  try { drawInspectorNow(); } finally { inspDrawing = false; }
}
function drawInspectorNow() {
  const panel = $('inspector');
  const i = state.insp;
  document.body.classList.toggle('insp-open', i.open);
  panel.classList.toggle('open', i.open);
  panel.setAttribute('aria-hidden', i.open ? 'false' : 'true');
  const N = state.N;
  if (!i.open || !N || i.idx < 0) { fill(panel); return; }
  const key = i.stack[i.idx];
  const ctx = state.ctx;
  const colon = key.indexOf(':');
  const kind = key.slice(0, colon), id = key.slice(colon + 1);
  let content;
  try {
    content = i.edit ? viewEditor(N, ctx)
      : kind === 'item' ? viewItem(N, ctx, id) : kind === 'place' ? viewPlace(N, ctx, id) : kind === 'person' ? viewPerson(N, ctx, id)
      : kind === 'flag' ? viewFlag(N, ctx, id) : kind === 'goal' ? viewGoal(N, ctx, id) : kind === 'town' ? viewTown(N, ctx, id)
      : [el('div', { class: 'empty', text: 'Nothing to show for ' + key })];
  } catch (err) {
    console.error(err);
    content = [el('div', { class: 'note bad' }, ic('warning'), 'Could not show ' + key + ': ' + (err && err.message || err))];
  }
  const crumbs = i.stack.slice(Math.max(0, i.idx - 2), i.idx + 1).map((k, j, arr) => {
    const at = i.idx - (arr.length - 1) + j;
    const e = entityLabel(N, k);
    return el('button', { class: 'crumb' + (at === i.idx ? ' now' : ''), title: e.label, onclick: () => inspGo(at) }, ic(e.icon), clip(e.label, 18));
  });
  const pinned = state.pins.includes(key);
  fill(panel,
    el('div', { class: 'insp-head' },
      el('button', { class: 'ghost small icon-only', title: 'Back', disabled: i.idx <= 0, onclick: () => inspGo(i.idx - 1) }, ic('arrow-left')),
      el('div', { class: 'insp-crumbs' }, crumbs),
      el('button', { class: 'ghost small', title: 'See what can happen next from here, as a branching sequence', onclick: () => openSequencer(key) }, ic('path'), 'Sequence'),
      el('button', { class: 'ghost small', title: pinned ? 'Stop focusing the page on this' : 'Show only what involves this, everywhere on the page', onclick: () => togglePin(key) }, ic(pinned ? 'x' : 'eye'), pinned ? 'Unfocus' : 'Focus'),
      el('button', { class: 'ghost small icon-only', title: 'Close (Esc)', onclick: () => closeInspector() }, ic('x'))),
    i.notice ? el('div', { class: 'note ok-note' }, ic('check-circle', 'ok'), el('span', { text: i.notice })) : null,
    el('div', { class: 'insp-body' }, content));
}

/* ---------- SEQUENCER: pick a starting point, see what can happen next as a simple branching tree ---------- */
const SEQ_KEY = 'narrativeSim.sequencer';
const SEQ = { W: 244, H: 88, COL: 64, GAP: 14, LIMIT: 8 };
state.seq = { open: false, roots: [], idx: -1, dir: 'next', expanded: new Set(), more: new Set(), selected: null };
const seqEls = { boxes: new Map(), paths: new Map() };
function seqTreeOpts() { const q = state.seq; return { dir: q.dir, expanded: q.expanded, more: q.more, limit: SEQ.LIMIT }; }
function saveSeq() {
  const q = state.seq;
  sessionStorage.setItem(SEQ_KEY, JSON.stringify({ open: q.open, roots: q.roots, idx: q.idx, dir: q.dir, expanded: Array.from(q.expanded), more: Array.from(q.more), selected: q.selected }));
}
function loadSeq() {
  try {
    const s = JSON.parse(sessionStorage.getItem(SEQ_KEY) || 'null');
    if (s) Object.assign(state.seq, { open: !!s.open, roots: s.roots || [], idx: s.idx == null ? -1 : s.idx, dir: s.dir === 'back' ? 'back' : 'next',
      expanded: new Set(s.expanded || []), more: new Set(s.more || []), selected: s.selected || null });
  } catch { /* ignore */ }
}


/** Box text, category, extra requirements and run status for a tree reference. */
function seqBox(N, ctx, ref, via, dir) {
  const needs = [];
  let cat = null, icon = 'question', title = ref.id, sub = '', status = null, inspectKey = null, rootKey = null;
  const everSpoke = (npcId, entryId) => ctx && ctx.timeline.some((v) => v.dialogues.some((d) => d.npcId === npcId && d.entryId === entryId));
  const everDid = (monId) => ctx && ctx.timeline.some((v) => v.interactions.some((x) => x.interactableId === monId && x.success));
  if (ref.t === 'flag') {
    cat = 'memory'; icon = 'flag'; title = ref.id; inspectKey = rootKey = 'flag:' + ref.id;
    sub = ref.missing ? 'nothing sets this flag' : ref.neg ? 'this line is blocked once it is set' : 'remembered, nothing reads it yet';
    if (ctx && ctx.flagOn(ref.id)) status = 'done';
  } else if (ref.t === 'person') {
    const info = N.npcById.get(ref.id);
    cat = 'people'; icon = 'user'; title = info ? info.npc.name : ref.id; sub = info ? info.npc.role + ' · ' + info.town.name : '';
    inspectKey = rootKey = 'person:' + ref.id;
    if (ctx && info && !ctx.presentTowns.has(info.town.id)) status = 'absent';
  } else if (ref.t === 'talk') {
    const info = N.npcById.get(ref.id);
    cat = 'people'; icon = 'chat-circle-dots'; title = 'Talk to ' + (info ? firstName(info.npc.name) : ref.id) + ' (any line)';
    sub = 'every line sets ' + ref.flags.join(', ');
    inspectKey = rootKey = 'person:' + ref.id;
    if (ctx && info) status = ctx.timeline.some((v) => v.dialogues.some((d) => d.npcId === ref.id)) ? 'done' : (!ctx.presentTowns.has(info.town.id) ? 'absent' : null);
  } else if (ref.t === 'town') {
    const t = N.townById.get(ref.id);
    icon = 'house-line'; title = t ? t.name : ref.id; sub = 'town'; inspectKey = rootKey = 'town:' + ref.id;
    if (ctx && !ctx.presentTowns.has(ref.id)) status = 'absent';
  } else if (ref.t === 'quest') {
    const q = N.questById.get(ref.id);
    cat = 'goal'; icon = 'scroll'; title = q ? q.title : ref.id; sub = q ? q.questType + ' · ' + q.steps.length + ' steps' : '';
    inspectKey = rootKey = 'goal:' + ref.id;
  } else {
    const n = N.nodeById.get(ref.id);
    if (n) {
      const k = KIND[n.kind] || KIND.flag;
      cat = k.cat; icon = k.icon; rootKey = 'node:' + n.id; inspectKey = nodeFocusKey(n);
      if (n.kind === 'keyTag') { title = 'Get ' + itemName(N, n.label); sub = 'key ' + n.label; if (ctx && ctx.W.chronicle.ownedItemTags.includes(n.label)) status = 'done'; }
      else if (n.kind === 'dialogue') {
        const info = N.npcById.get(n.npcId);
        const tierField = { 1: 'tier1Personal', 2: 'tier2Trait', 3: 'tier3Crisis' }[n.tier];
        const e = info ? info.npc.dialogue[tierField].find((x) => x.id === n.entryId) : null;
        title = (info ? firstName(info.npc.name) : n.npcId) + ': “' + (e ? e.lines[0] : n.entryId) + '”';
        sub = TIER_NAMES[n.tier] + ' line · ' + n.entryId + (n.tier === 3 && n.epochId ? ' · ' + N.epochName(n.epochId) : '');
        if (e && dir === 'next') {
          if (n.tier === 1) {
            for (const f of e.requiredFlags) if (!via.includes(f)) needs.push(flagTok(f, { focus: null, status: ctx ? (ctx.flagOn(f) ? 'ok' : null) : null }));
            for (const f of e.forbiddenFlags) needs.push(flagTok(f, { focus: null, cls: 'strike', title: 'Blocked if ' + f + ' is set' }));
            if (e.minLoop > 1) needs.push(neutralTok('infinity', 'loop ' + e.minLoop + '+'));
          } else if (n.tier === 2) {
            for (const t of e.requiredItemTags) needs.push(itemTok(N, t, { focus: null }));
            if (e.requiredTraits.length) needs.push(neutralTok('fingerprint', e.requiredTraits.join('/')));
          }
        }
        if (ctx) status = everSpoke(n.npcId, n.entryId) ? 'done' : (info && !ctx.presentTowns.has(info.town.id) ? 'absent' : null);
      } else if (n.kind === 'scenario') {
        const def = N.interById.get(n.interactableId);
        const s = def && def.scenarios.find((x) => x.id === n.scenarioId);
        title = n.label; sub = (def ? def.name : '') + ' · ' + Math.round((n.rollChance || 0) * 100) + '% roll';
        if (s && s.requiredKeyTag && dir === 'next') needs.push(itemTok(N, s.requiredKeyTag, { focus: null }));
        if (ctx) {
          const rolled = ctx.rolled.get(n.interactableId) === n.scenarioId;
          status = !ctx.presentMonuments.has(n.interactableId) || !rolled ? 'absent' : everDid(n.interactableId) ? 'done' : null;
        }
      } else if (n.kind === 'monument') {
        const def = N.interById.get(n.interactableId);
        title = 'Any success at ' + n.label; sub = def ? ((N.biomeById.get(def.biomeId) || {}).name || '') + ' · ' + def.kind : '';
        if (def && !def.scenarios.length && def.requiredKeyTag && dir === 'next') needs.push(itemTok(N, def.requiredKeyTag, { focus: null }));
        if (ctx) status = !ctx.presentMonuments.has(n.interactableId) ? 'absent' : everDid(n.interactableId) ? 'done' : null;
      } else if (n.kind === 'transform') {
        const x = N.landmarkTransformations.find((t) => 'xf:' + t.id === n.id);
        title = (N.interById.get(n.interactableId) || { name: '' }).name + ' becomes ' + (x ? x.toState : '');
        sub = x ? 'from ' + x.fromState + ' · in ' + N.epochName(x.triggerEpochId) : n.sublabel;
        if (x && dir === 'next') needs.push(itemTok(N, x.requiredActionTag, { focus: null }));
        if (ctx && x) status = !ctx.presentMonuments.has(x.landmarkId) ? 'absent' : ctx.stateOrigin.has(x.landmarkId + ':' + x.toState) ? 'done' : null;
      } else if (n.kind === 'questStep') {
        const q = N.questById.get(n.questId);
        const st = q && q.steps.find((x) => x.stepIndex === n.stepIndex);
        title = 'Step ' + (n.stepIndex + 1) + ' done · ' + (q ? q.title : n.questId);
        sub = st ? N.epochName(st.epochId) + ' · ' + st.description : '';
        if (ctx) { const qs = ctx.resp.quests.quests.find((x) => x.questId === n.questId); if (qs && (qs.steps.find((x) => x.stepIndex === n.stepIndex) || {}).completed) status = 'done'; }
      } else if (n.kind === 'perch') {
        title = n.label; sub = n.sublabel || '';
        const t = N.townById.get(n.townId);
        const p = t && (t.eavesdropPerches || []).find((x) => 'perch:' + t.id + '/' + x.id === n.id);
        if (p && p.requiredKeyTag && dir === 'next') needs.push(itemTok(N, p.requiredKeyTag, { focus: null }));
        if (ctx && !ctx.presentTowns.has(n.townId)) status = 'absent';
      } else if (n.kind === 'flag') {
        title = n.label; if (ctx && ctx.flagOn(n.label)) status = 'done';
      } else { title = n.label; sub = n.sublabel || ''; }
    }
  }
  return { cat, icon, title, sub, needs, status, inspectKey, rootKey };
}

const REL_TEXT = { opens: 'opens', unlocks: 'unlocks', then: 'then', 'also fires': 'also fires', blocks: 'blocks', remembers: 'remembers',
  'if rolled': 'if rolled', line: 'can say', 'any line': 'talking to them', step: 'step', person: 'lives here', also: 'perch' };
// "What leads here" reads left to right towards the start, so each cause says what it contributes.
const REL_TEXT_BACK = { sets: 'sets', 'any of · sets': 'one way · sets', needs: 'gives the key', 'if rolled': 'if rolled', after: 'after this shift',
  'blocked if set': 'must NOT be set', 'on interaction': 'interact here', line: 'one of their lines', step: 'step', person: 'lives here', also: 'perch' };
function relPhrase(n) {
  if (!n.rel) return null;
  const words = (state.seq.dir === 'back' ? REL_TEXT_BACK[n.rel] : REL_TEXT[n.rel]) || n.rel;
  return el('div', { class: 'via' + (n.rel === 'blocks' || n.rel === 'blocked if set' ? ' neg' : ''), title: words + (n.via.length ? ' via ' + n.via.join(', ') : '') }, el('span', { text: words }),
    n.via.length ? [state.seq.dir === 'back' ? null : el('span', { class: 'faint', text: 'via' }), n.via.map((f) => el('span', { class: 'via-flag' }, ic('flag'), f))] : null);
}

function openSequencer(key) {
  const q = state.seq;
  if (key) {
    if (q.roots[q.idx] !== key) { q.roots = q.roots.slice(0, q.idx + 1).concat([key]); q.idx = q.roots.length - 1; }
    q.selected = null;
    q.dir = key.indexOf('goal:') === 0 ? 'back' : q.dir;
    q.expanded.clear(); q.more.clear();
    seqAutoExpand(key);
  }
  q.open = true;
  saveSeq();
  drawSequencer(true);
}
function closeSequencer() { state.seq.open = false; saveSeq(); drawSequencer(true); }
function seqGo(idx) { state.seq.idx = idx; state.seq.selected = null; saveSeq(); drawSequencer(true); }
function setSeqDir(dir) {
  const q = state.seq;
  q.dir = dir; q.selected = null; q.expanded.clear(); q.more.clear(); // tree positions differ per direction
  seqAutoExpand(q.roots[q.idx]); saveSeq(); drawSequencer(true);
}
function seqEndFlash() {
  const b = document.querySelector('#sequencer .seq-endbanner');
  if (!b) return;
  b.classList.remove('pulse'); void b.offsetWidth; b.classList.add('pulse');
}
/** Start with the root's branches open, plus one more level when that stays small. */
function seqAutoExpand(key) {
  if (!key || !state.N) return;
  const q = state.seq;
  const tree = seqBuildTree(state.N, key, seqTreeOpts());
  const second = tree.children.reduce((n, c) => n + Math.min(c.kidCount, SEQ.LIMIT), 0);
  if (tree.children.length + second <= 14) tree.children.forEach((c) => { if (c.kidCount) q.expanded.add(c.pathKey); });
}
function seqExpandLevel(open) {
  const q = state.seq;
  const tree = seqBuildTree(state.N, q.roots[q.idx], seqTreeOpts());
  const L = seqLayout(tree, q.dir === 'back', SEQ);
  if (open) { const xs = seqOpenable(L); if (!xs.length) { seqEndFlash(); return; } for (const n of xs) q.expanded.add(n.pathKey); }
  else q.expanded.clear(); // the starting box always shows its direct branches
  saveSeq(); drawSequencer();
}
function seqToggle(pathKey) {
  const q = state.seq;
  if (q.expanded.has(pathKey)) { for (const k of Array.from(q.expanded)) if (k === pathKey || k.indexOf(pathKey + '>') === 0) q.expanded.delete(k); }
  else q.expanded.add(pathKey);
  saveSeq(); drawSequencer();
}
function seqSelect(pathKey) { state.seq.selected = state.seq.selected === pathKey ? null : pathKey; saveSeq(); drawSequencer(); }

function drawSequencer(rebuildChrome) {
  const host = $('sequencer');
  const q = state.seq;
  document.body.classList.toggle('seq-open', q.open);
  host.classList.toggle('open', q.open);
  if (!q.open || !state.N) { if (!q.open) { fill(host); seqEls.boxes.clear(); seqEls.paths.clear(); } return; }
  const N = state.N, ctx = state.ctx;
  const key = q.roots[q.idx];
  let panel = host.querySelector('.seq-panel');
  if (rebuildChrome || !panel) {
    seqEls.boxes.clear(); seqEls.paths.clear();
    const crumbs = q.roots.slice(Math.max(0, q.idx - 3), q.idx + 1).map((k, j, arr) => {
      const at = q.idx - (arr.length - 1) + j;
      const e = entityLabel(N, k);
      return el('button', { class: 'crumb' + (at === q.idx ? ' now' : ''), title: e.label, onclick: () => seqGo(at) }, ic(e.icon), clip(e.label, 22));
    });
    panel = el('div', { class: 'seq-panel' },
      el('div', { class: 'seq-head' },
        el('b', { class: 'row' }, ic('path', 'lg'), 'Sequencer'),
        el('div', { class: 'insp-crumbs', style: { flex: '0 1 auto' } }, crumbs),
        focusPicker(N, ctx, { label: 'Start from…', icon: 'magnifying-glass', title: 'Pick a starting point', left: true, onPick: (k) => openSequencer(k) }),
        el('span', { class: 'seg', style: { 'margin-left': 'auto' } },
          el('button', { class: q.dir === 'next' ? 'on small' : 'small', onclick: () => setSeqDir('next') }, 'What can happen next', ic('arrow-right')),
          el('button', { class: q.dir === 'back' ? 'on small' : 'small', onclick: () => setSeqDir('back') }, ic('arrow-left'), 'What leads here')),
        el('span', { class: 'row', style: { 'flex-wrap': 'nowrap' } },
          q.dir === 'next'
            ? [el('button', { class: 'ghost small', 'data-more': true, title: 'Show one more step everywhere', onclick: () => seqExpandLevel(true) }, 'More', ic('arrow-right')),
               el('button', { class: 'ghost small', title: 'Back to the first step', onclick: () => seqExpandLevel(false) }, ic('arrow-left'), 'Less')]
            : [el('button', { class: 'ghost small', 'data-more': true, title: 'Show one more cause everywhere', onclick: () => seqExpandLevel(true) }, ic('arrow-left'), 'More'),
               el('button', { class: 'ghost small', title: 'Back to the first step', onclick: () => seqExpandLevel(false) }, 'Less', ic('arrow-right'))],
          el('button', { class: 'ghost small icon-only', title: 'Close (Esc)', onclick: () => closeSequencer() }, ic('x')))),
      el('div', { class: 'seq-scroll' }, el('div', { class: 'seq-endbanner' }), el('div', { class: 'seq-canvas' }, sv('svg', { class: 'seq-lines' }))),
      el('div', { class: 'seq-foot' }));
    fill(host, panel);
  }
  if (!key) {
    fill(panel.querySelector('.seq-canvas'), el('div', { class: 'empty', text: 'Pick a starting point with “Start from…”, or use “Sequence” in the inspector.' }));
    fill(panel.querySelector('.seq-foot'));
    return;
  }
  const back = q.dir === 'back';
  const tree = seqBuildTree(N, key, seqTreeOpts());
  const L = seqLayout(tree, back, SEQ);
  const openable = seqOpenable(L);
  const moreBtn = panel.querySelector('[data-more]');
  if (moreBtn) {
    moreBtn.disabled = !openable.length;
    moreBtn.classList.toggle('ended', !openable.length);
    fill(moreBtn, openable.length ? (back ? [ic('arrow-left'), 'More'] : ['More', ic('arrow-right')]) : (back ? ['Start reached'] : ['End of sequence']));
  }
  const banner = panel.querySelector('.seq-endbanner');
  fill(banner, !openable.length ? [ic('check-circle'), el('span', { text: back
    ? 'Start reached: every branch goes back as far as it can (marked “start”).'
    : 'End of sequence: every branch has played out (marked “end”).' })] : null);
  banner.classList.toggle('show', !openable.length);
  banner.classList.toggle('back', back);
  const canvas = panel.querySelector('.seq-canvas');
  canvas.classList.toggle('back', back); // backwards: anchored to the right, causes grow leftwards
  const svg = canvas.querySelector('svg.seq-lines') || canvas.appendChild(sv('svg', { class: 'seq-lines' }));
  canvas.style.width = L.width + 'px';
  canvas.style.height = L.height + 'px';
  svg.setAttribute('width', L.width); svg.setAttribute('height', L.height);
  const onPath = new Set();
  if (q.selected) { const parts = q.selected.split('>'); for (let i = 1; i <= parts.length; i++) onPath.add(parts.slice(0, i).join('>')); }
  const byKey = new Map(L.all.map((n) => [n.pathKey, n]));
  const seen = new Set();
  const animate = !REDUCED_MOTION;

  for (const n of L.all) {
    seen.add(n.pathKey);
    const info = seqBox(N, ctx, n.ref, n.via, q.dir);
    let box = seqEls.boxes.get(n.pathKey);
    const isNew = !box;
    if (isNew) {
      box = el('div', { class: 'seq-box' });
      box.addEventListener('click', () => seqSelect(box.dataset.path));
      canvas.appendChild(box);
      seqEls.boxes.set(n.pathKey, box);
      const parent = byKey.get(n.pathKey.slice(0, n.pathKey.lastIndexOf('>')));
      if (parent && animate) { box.style.transform = 'translate(' + parent.x + 'px,' + parent.y + 'px)'; box.style.opacity = '0'; }
    }
    box.dataset.path = n.pathKey;
    box.className = 'seq-box ' + (info.cat || '') + (info.status ? ' ' + info.status : '') + (n.depth === 0 ? ' root' : '') +
      (q.selected === n.pathKey ? ' sel' : '') + (q.selected && !onPath.has(n.pathKey) ? ' dim' : '');
    fill(box,
      n.depth === 0 ? el('div', { class: 'via' }, el('span', { text: q.dir === 'next' ? 'starting point' : 'where we want to get' })) : relPhrase(n),
      el('div', { class: 'ttl', title: info.title }, ic(info.icon), el('span', { class: 'lbl', text: info.title }),
        info.status === 'done' ? ic('check-circle', 'ok') : null),
      info.sub ? el('div', { class: 'sb', title: info.sub, text: info.sub }) : null,
      info.needs.length ? el('div', { class: 'nd' }, el('span', { class: 'faint small', text: 'also needs' }), info.needs) : null,
      n.cycle ? el('div', { class: 'sb', text: '↻ already earlier in this chain' }) : null,
      n.kidCount && !n.cycle && n.depth > 0 ? el('button', { class: 'seq-toggle' + (back ? ' left' : ''), title: n.children.length ? (back ? 'Hide what leads here' : 'Hide what follows') : (back ? 'Show what leads here' : 'Show what follows'), onclick: (e) => { e.stopPropagation(); seqToggle(n.pathKey); } },
        n.children.length ? '−' : (back ? '+' + n.kidCount : '+' + n.kidCount)) : null,
      // End caps: nothing follows (forward) / nothing leads here, it is where things begin (backward).
      !n.kidCount && !n.cycle ? el('span', { class: 'seq-cap' + (back ? ' left' : '') + (n.ref.missing ? ' bad' : ''),
        title: n.ref.missing ? 'Nothing can make this true: this branch can never happen.' : back ? 'Nothing leads here: this is where it begins.' : 'Nothing follows from this.' },
        n.ref.missing ? 'never' : back ? 'start' : 'end') : null);
    const target = 'translate(' + n.x + 'px,' + n.y + 'px)';
    if (isNew && animate) { void box.offsetWidth; }
    box.style.transform = target;
    box.style.opacity = '';

    if (n.more) {
      const mk = n.pathKey + '#more';
      seen.add(mk);
      let mb = seqEls.boxes.get(mk);
      if (!mb) { mb = el('button', { class: 'ghost small seq-more' }); canvas.appendChild(mb); seqEls.boxes.set(mk, mb); }
      mb.textContent = '+' + n.more + ' more';
      mb.onclick = (e) => { e.stopPropagation(); state.seq.more.add(n.pathKey); saveSeq(); drawSequencer(); };
      mb.style.transform = 'translate(' + (back ? n.x - SEQ.W - SEQ.COL : n.x + SEQ.W + SEQ.COL) + 'px,' + n.moreY + 'px)';
    }
  }
  for (const [k, elx] of Array.from(seqEls.boxes)) {
    if (seen.has(k)) continue;
    seqEls.boxes.delete(k);
    if (animate && !k.endsWith('#more')) {
      const parent = byKey.get(k.slice(0, k.lastIndexOf('>')));
      elx.style.opacity = '0';
      if (parent) elx.style.transform = 'translate(' + parent.x + 'px,' + parent.y + 'px)';
      setTimeout(() => elx.remove(), 320);
    } else elx.remove();
  }
  // Connectors (keyed, so they glide along with the boxes)
  const seenP = new Set();
  for (const n of L.all) {
    if (!n.depth) continue;
    const parent = byKey.get(n.pathKey.slice(0, n.pathKey.lastIndexOf('>')));
    if (!parent) continue;
    // Lines always run left to right in time: forward parent -> child, backward cause (child) -> parent.
    const x1 = back ? n.x + SEQ.W : parent.x + SEQ.W, y1 = back ? n.y + SEQ.H / 2 : parent.y + SEQ.H / 2;
    const x2 = back ? parent.x : n.x, y2 = back ? parent.y + SEQ.H / 2 : n.y + SEQ.H / 2, mx = (x1 + x2) / 2;
    const d = 'M' + x1 + ',' + y1 + ' C' + mx + ',' + y1 + ' ' + mx + ',' + y2 + ' ' + x2 + ',' + y2;
    let p = seqEls.paths.get(n.pathKey);
    if (!p) {
      p = sv('path'); svg.appendChild(p); seqEls.paths.set(n.pathKey, p);
      if (animate) { const d0 = 'M' + x1 + ',' + y1 + ' C' + x1 + ',' + y1 + ' ' + x1 + ',' + y1 + ' ' + x1 + ',' + y1; p.style.d = 'path("' + d0 + '")'; void p.getBoundingClientRect(); }
    }
    p.style.d = 'path("' + d + '")';
    p.setAttribute('d', d);
    p.setAttribute('class', (n.rel === 'blocks' || n.rel === 'blocked if set' ? 'neg ' : '') + (q.selected ? (onPath.has(n.pathKey) ? 'on' : 'dim') : ''));
    seenP.add(n.pathKey);
  }
  for (const [k, p] of Array.from(seqEls.paths)) if (!seenP.has(k)) { seqEls.paths.delete(k); p.remove(); }
  // Backwards the starting point sits on the right: keep it in view when the tree is (re)opened.
  const scroller = panel.querySelector('.seq-scroll');
  if (rebuildChrome) scroller.scrollLeft = back ? scroller.scrollWidth : 0;
  else if (back && seqEls.width != null) scroller.scrollLeft += L.width - seqEls.width; // new columns appear on the left
  seqEls.width = L.width;

  // Footer: the selected box (or the root) with its actions
  const sel = q.selected && byKey.get(q.selected) ? byKey.get(q.selected) : tree;
  const info = seqBox(N, ctx, sel.ref, sel.via, q.dir);
  const steps = q.selected ? q.selected.split('>').length - 1 : 0;
  fill(panel.querySelector('.seq-foot'),
    el('span', { class: 'row', style: { 'min-width': '0', flex: '1' } },
      tok(info.cat, info.icon, info.title, { title: info.title, cls: 'wrap' }),
      steps ? el('span', { class: 'faint small', text: steps + ' step' + (steps > 1 ? 's' : '') + (q.dir === 'next' ? ' after the start' : ' before the start') }) : el('span', { class: 'faint small', text: 'Click a box to follow its path.' })),
    info.inspectKey ? el('button', { class: 'ghost small', onclick: () => inspect(info.inspectKey) }, ic('info'), 'Inspect') : null,
    info.rootKey && sel !== tree ? el('button', { class: 'ghost small', onclick: () => openSequencer(info.rootKey) }, ic('path'), 'Sequence from here') : null,
    info.inspectKey ? el('button', { class: 'ghost small', onclick: () => togglePin(info.inspectKey) }, ic('eye'), state.pins.includes(info.inspectKey) ? 'Unfocus page' : 'Focus page on this') : null);
}

/* ---------- VIEWS: Home · Situation · Play a seed · Audit · Map ---------- */
const VIEWS = [
  ['home', 'compass', 'Start'],
  ['situation', 'flag', 'Situation'],
  ['play', 'globe-hemisphere-west', 'Play a seed'],
  ['audit', 'shield-check', 'Audit'],
  ['map', 'graph', 'Map'],
];
function homeCard(icon, title, text, body) {
  return el('div', { class: 'home-card' }, el('div', { class: 'home-ic' }, ic(icon)), el('h3', { text: title }), el('p', { class: 'muted', text: text }), el('div', { class: 'stack' }, body));
}
function renderHome(N) {
  const quick = N.towns.flatMap((t) => t.npcs).slice(0, 3).map((n) => 'person:' + n.id)
    .concat(Array.from(new Set(N.keyItems.map((i) => i.overworldKeyTag))).slice(0, 2).map((t) => 'item:' + t));
  const seed = el('input', { id: 'seed', value: state.setup.seed, title: 'World seed' });
  seed.addEventListener('input', () => { state.setup.seed = seed.value; persist(); });
  return el('div', { class: 'home' },
    el('h2', { text: 'Where do you want to start?' }),
    el('p', { class: 'muted', text: 'Three ways in. The tabs above switch between them at any time.' }),
    el('div', { class: 'home-cards' },
      homeCard('path', 'Follow one thing', 'Pick a person, place, item, flag or quest and see what it can lead to, or what leads to it, one step at a time.', [
        focusPicker(N, null, { label: 'Choose a starting point…', icon: 'magnifying-glass', left: true, title: 'Search everything', onPick: (k) => openSequencer(k) }),
        el('div', { class: 'row' }, el('span', { class: 'faint small', text: 'or try' }), quick.map((k) => { const e = entityLabel(N, k); return tok(e.cat, e.icon, e.label, { focus: k, onPick: (key) => openSequencer(key) }); })),
      ]),
      homeCard('flag', 'Set up a situation', 'Say what is true: flags, items carried, the epoch. See everything that is open right now, and what is one step away.', [
        el('button', { onclick: () => { setView('situation'); if (!state.byView.situation) runSituation(defaultSituation(N)); } }, ic('flag'), 'Start with nothing true'),
        state.byView.play && state.byView.play.response ? el('button', { class: 'ghost', onclick: () => { setView('situation'); runSituation(situationFromPlay(N, state.byView.play && state.byView.play.response)); } }, 'Start from my playthrough') : null,
      ]),
      homeCard('globe-hemisphere-west', 'Play a seed', 'Roll a world and play it epoch by epoch: interact with monuments, advance, and watch what changes.', [
        el('div', { class: 'row', style: { 'flex-wrap': 'nowrap' } }, seed, el('button', { onclick: () => { setView('play'); rollWorld(); } }, ic('globe-hemisphere-west'), 'Roll a world')),
      ])),
    el('div', { class: 'home-more' }, el('span', { class: 'faint', text: 'Also:' }),
      el('button', { class: 'ghost small', onclick: () => { setView('audit'); runAudit(); } }, ic('shield-check'), 'Check 100 seeds for dead ends'),
      el('button', { class: 'ghost small', onclick: () => setView('map') }, ic('graph'), 'See every connection at once')));
}

/* ----- Play a seed: setup lives in the view, not a side panel ----- */
function playSetup(N) {
  const seed = el('input', { id: 'seed', value: state.setup.seed, style: { width: '160px' } });
  seed.addEventListener('input', () => { state.setup.seed = seed.value; persist(); });
  const chr = el('input', { id: 'charId', value: state.setup.charId, style: { width: '200px' } });
  chr.addEventListener('input', () => { state.setup.charId = chr.value; persist(); });
  const tags = Array.from(new Set(N.keyItems.map((i) => i.overworldKeyTag))).sort();
  const scId = el('input', { id: 'scId', value: 'pg_scenario_custom' });
  const scTitle = el('input', { id: 'scTitle', value: 'Custom Sandbox Rift' });
  return el('div', { class: 'card setup' },
    el('div', { class: 'row' },
      el('label', { class: 'inline' }, el('span', { class: 'sub', text: 'Seed' }), seed),
      el('label', { class: 'inline' }, el('span', { class: 'sub', text: 'Playing as' }), chr),
      el('span', { class: 'row' }, el('span', { class: 'sub', text: 'Starts with' }),
        tags.map((t) => itemTok(N, t, { off: !state.carry.has(t), status: state.carry.has(t) ? 'ok' : null, onPick: () => setCarry(t, !state.carry.has(t)), title: 'Click to ' + (state.carry.has(t) ? 'remove' : 'add') + ' as a starting item (replays from Epoch 1)' }))),
      el('button', { style: { 'margin-left': 'auto' }, onclick: () => rollWorld() }, ic('globe-hemisphere-west'), state.byView.play ? 'Roll again' : 'Roll a world')),
    el('details', { class: 'legacy' }, el('summary', { class: 'faint small', text: 'Quick playground scenario (legacy builder)' }),
      el('div', { class: 'row' }, el('label', { class: 'inline' }, el('span', { class: 'sub', text: 'Id' }), scId),
        el('label', { class: 'inline' }, el('span', { class: 'sub', text: 'Title' }), scTitle),
        el('button', { class: 'ghost small', onclick: () => saveScenario(scId.value, scTitle.value) }, ic('flask'), 'Save to Playground Scenarios')),
      el('div', { class: 'faint small', text: 'Adds a scenario (weight 30, key clear_sand) to the first monument. For full control use Edit in a monument\u2019s inspector.' })));
}

/* ----- Situation: say what is true, see what is open now and one step away ----- */
function sitRequest(N) { return clone((state.byView.situation && state.byView.situation.request) || defaultSituation(N)); }
function runSituation(req) { return run({ kind: 'situation', scope: currentScope(), request: req }); }
function updateSit(N, fn) { const req = sitRequest(N); fn(req); return runSituation(req); }
function missingAction(N, m) {
  const label = m.kind === 'flag' ? 'make true' : m.kind === 'notFlag' ? 'make false' : m.kind === 'item' ? 'carry it' : m.kind === 'trait' ? 'add trait' : 'set loop';
  return el('button', { class: 'ghost small', disabled: state.busy, title: 'Change the situation so this is satisfied', onclick: () => updateSit(N, (r) => {
    if (m.kind === 'flag') r.flags.push(m.id);
    else if (m.kind === 'notFlag') r.flags = r.flags.filter((f) => f !== m.id);
    else if (m.kind === 'item') r.itemTags.push(m.id);
    else if (m.kind === 'trait') r.traits.push(m.id);
    else r.loopCount = Number(m.id);
  }) }, m.kind === 'notFlag' ? '−' : '+', label);
}
function missingTok(N, m) {
  if (m.kind === 'flag') return flagTok(m.id, { off: true, title: 'Needs flag ' + m.id });
  if (m.kind === 'notFlag') return flagTok(m.id, { cls: 'strike', title: 'Blocked because ' + m.id + ' is set' });
  if (m.kind === 'item') return itemTok(N, m.id, { off: true });
  if (m.kind === 'trait') return neutralTok('fingerprint', (m.anyOf.length > 1 ? 'any of ' : '') + m.anyOf.join(' / '));
  return neutralTok('infinity', 'loop ' + m.id + '+');
}
function renderSituation(N, resp, prev) {
  const req = resp ? resp.situation : defaultSituation(N);
  const tags = Array.from(new Set(N.keyItems.map((i) => i.overworldKeyTag))).sort();
  const shifting = N.interactables.filter((i) => N.landmarkTransformations.some((x) => x.landmarkId === i.id));
  const loop = el('input', { type: 'number', min: 1, value: req.loopCount, style: { width: '70px' } });
  loop.addEventListener('change', () => updateSit(N, (r) => { r.loopCount = Math.max(1, Number(loop.value) || 1); }));
  const setup = el('div', { class: 'card setup' },
    el('div', { class: 'row' },
      el('label', { class: 'inline' }, el('span', { class: 'sub', text: 'Epoch' }),
        selectIn(epochOptions(N), req.epochId, (v) => updateSit(N, (r) => { r.epochId = v; }))),
      el('label', { class: 'inline' }, el('span', { class: 'sub', text: 'Loop' }), loop),
      el('span', { class: 'row', style: { 'margin-left': 'auto' } },
        state.byView.play && state.byView.play.response ? el('button', { class: 'ghost small', onclick: () => runSituation(situationFromPlay(N, state.byView.play && state.byView.play.response)) }, ic('copy'), 'Copy from my playthrough') : null,
        el('button', { class: 'ghost small', onclick: () => runSituation(defaultSituation(N)) }, ic('arrow-counter-clockwise'), 'Reset'))),
    el('div', { class: 'row' }, el('span', { class: 'sub', text: 'Carrying' }),
      tags.map((t) => itemTok(N, t, { off: !req.itemTags.includes(t), status: req.itemTags.includes(t) ? 'ok' : null,
        onPick: () => updateSit(N, (r) => { r.itemTags = r.itemTags.includes(t) ? r.itemTags.filter((x) => x !== t) : r.itemTags.concat([t]); }) }))),
    el('div', { class: 'row' }, el('span', { class: 'sub', text: 'Traits' }),
      (N.knownTraits || []).map((t) => el('button', { class: 'trait-toggle' + (req.traits.includes(t) ? ' on' : ''),
        onclick: () => updateSit(N, (r) => { r.traits = r.traits.includes(t) ? r.traits.filter((x) => x !== t) : r.traits.concat([t]); }) }, ic('fingerprint'), t))),
    el('div', { class: 'field' }, el('label', null, 'True flags'), chipEditor(N, req.flags, 'flag', (v) => updateSit(N, (r) => { r.flags = v; }))),
    shifting.length ? el('div', { class: 'row' }, el('span', { class: 'sub', text: 'Landmarks' }), shifting.map((i) => {
      const states = Array.from(new Set([i.initialState].concat(N.landmarkTransformations.filter((x) => x.landmarkId === i.id).flatMap((x) => [x.fromState, x.toState]))));
      return el('label', { class: 'inline' }, placeTok(i.name, { focus: 'place:' + i.id }),
        selectIn(states.map((st) => [st, st]), req.landmarkStates[i.id] || i.initialState, (v) => updateSit(N, (r) => { r.landmarkStates[i.id] = v; })));
    })) : null);
  if (!resp) return [setup, el('div', { class: 'empty', text: 'Working out what is available…' })];

  const prevSays = new Map(prev ? prev.people.map((p) => [p.npcId, p.says && p.says.entryId]) : []);
  const prevCan = new Map(prev ? prev.places.map((p) => [p.interactableId, p.options.filter((o) => o.canDo).length + ':' + p.shiftsNow.filter((x) => x.canDo).length]) : []);
  const prevDone = new Map(prev ? prev.quests.map((q) => [q.questId, q.steps.filter((s) => s.done).length]) : []);
  const changedCls = (yes) => (yes ? ' changed' + (FRESH ? '' : ' settled') : '');

  const people = resp.people.filter((p) => LENS.keep(LENS.ent('person:' + p.npcId)))
    .sort((a, b) => ((a.says && a.says.tier) || 3) - ((b.says && b.says.tier) || 3) || b.oneAway.length - a.oneAway.length);
  const peopleCards = people.map((p) => el('div', { class: 'card sit-card' + changedCls(prev && prevSays.get(p.npcId) !== (p.says && p.says.entryId)) },
    el('div', { class: 'row', style: { 'justify-content': 'space-between' } },
      personTok(p.npcName, { icon: 'user', focus: 'person:' + p.npcId }),
      el('span', { class: 'row' }, el('span', { class: 'faint small', text: p.townName }),
        el('button', { class: 'ghost small icon-only', title: 'Sequence from this person', onclick: () => openSequencer('person:' + p.npcId) }, ic('path')))),
    p.says ? el('div', { class: 'stack', style: { gap: '3px' } },
      el('div', { class: 'row' }, el('span', { class: 'badge', title: TIER_NAMES[p.says.tier] }, p.says.tier < 3 ? ic('lock-key-open') : null, 'T' + p.says.tier),
        el('span', { class: 'line-quote', text: '“' + clip(p.says.line, 90) + '”' })),
      p.says.setsFlags.length ? el('div', { class: 'chain' }, el('span', { class: 'faint small', text: 'sets' }), p.says.setsFlags.map((f) => flagTok(f, { status: req.flags.includes(f) ? 'ok' : null }))) : null) : null,
    p.oneAway.length ? el('div', { class: 'stack', style: { gap: '4px' } }, el('div', { class: 'sub', text: 'One step away' }),
      p.oneAway.map((o) => el('div', { class: 'away' },
        el('div', { class: 'row' }, el('span', { class: 'badge' }, 'T' + o.tier), el('span', { class: 'line-quote', text: '“' + clip(o.line, 64) + '”' }),
          o.wouldPlay ? null : el('span', { class: 'faint small', title: 'Even with this, a higher-priority line still wins', text: '(outranked)' })),
        el('div', { class: 'chain' }, el('span', { class: 'faint small', text: o.missing.kind === 'notFlag' ? 'blocked by' : 'needs' }), missingTok(N, o.missing), missingAction(N, o.missing))))) : null));

  const biomeName = (id) => (N.biomeById.get(id) || { name: id }).name;
  const places = resp.places.filter((p) => LENS.keep(LENS.ent('place:' + p.interactableId)))
    .sort((a, b) => b.options.filter((o) => o.canDo).length - a.options.filter((o) => o.canDo).length);
  const placeCards = places.map((p) => el('div', { class: 'card sit-card' + changedCls(prev && prevCan.get(p.interactableId) !== p.options.filter((o) => o.canDo).length + ':' + p.shiftsNow.filter((x) => x.canDo).length) },
    el('div', { class: 'row', style: { 'justify-content': 'space-between' } }, placeTok(p.name, { focus: 'place:' + p.interactableId }),
      el('span', { class: 'row' }, neutralTok('arrows-clockwise', p.state, { title: 'Landmark state' }), el('span', { class: 'faint small', text: biomeName(p.biomeId) }))),
    p.options.map((o) => el('div', { class: 'row small' }, o.canDo ? ic('check-circle', 'ok') : ic('x-circle', 'bad'),
      el('span', { class: o.canDo ? '' : 'muted', text: o.title }), el('span', { class: 'faint', text: Math.round(o.chance * 100) + '%' }),
      o.keyTag ? itemTok(N, o.keyTag, { off: !o.canDo }) : null,
      !o.canDo && o.keyTag && N.itemsForTag(o.keyTag).length ? missingAction(N, { kind: 'item', id: o.keyTag }) : null)),
    p.shiftsNow.map((x) => el('div', { class: 'row small' }, x.canDo ? ic('check-circle', 'ok') : ic('x-circle', 'bad'),
      'can become', neutralTok('arrows-clockwise', x.toState), 'now with', itemTok(N, x.actionTag, { off: !x.canDo }),
      x.canDo ? null : missingAction(N, { kind: 'item', id: x.actionTag }))),
    p.shiftsLater.map((x) => el('div', { class: 'row small faint' }, ic('hourglass'), 'becomes ' + x.toState + ' in ' + N.epochName(x.epochId) + ' (with ' + itemName(N, x.actionTag) + ')'))));
  for (const pr of resp.perches.filter((x) => LENS.keep(LENS.ent('town:' + x.townId)))) {
    placeCards.push(el('div', { class: 'card sit-card' },
      el('div', { class: 'row' }, placeTok('Eavesdrop: ' + pr.perchId, { icon: 'ear', focus: 'town:' + pr.townId }), el('span', { class: 'faint small', text: pr.townName })),
      el('div', { class: 'row small' }, pr.canDo ? ic('check-circle', 'ok') : ic('x-circle', 'bad'), pr.keyTag ? itemTok(N, pr.keyTag, { off: !pr.canDo }) : 'no key', '→', flagTok(pr.setsFlag),
        !pr.canDo && pr.keyTag ? missingAction(N, { kind: 'item', id: pr.keyTag }) : null)));
  }

  const quests = resp.quests.filter((q) => LENS.keep(LENS.ent('goal:' + q.questId)));
  const questCards = quests.map((q) => el('div', { class: 'card sit-card' + changedCls(prev && prevDone.get(q.questId) !== q.steps.filter((s) => s.done).length) },
    el('div', { class: 'row', style: { 'justify-content': 'space-between' } }, goalTok(q.title, { focus: 'goal:' + q.questId }),
      el('span', { class: 'faint small', text: q.steps.filter((s) => s.done).length + '/' + q.steps.length })),
    q.steps.map((s) => el('div', { class: 'row small' }, s.done ? ic('check-circle', 'ok') : ic('x-circle', 'faint'),
      el('span', { class: s.done ? '' : 'muted', text: 'Step ' + (s.stepIndex + 1) + ': ' + clip(s.description, 52), title: s.description }),
      flagTok(s.requiredFlag, { off: !s.done }), s.done ? null : missingAction(N, { kind: 'flag', id: s.requiredFlag })))));

  const unlocked = people.filter((p) => p.says && p.says.tier < 3).length;
  const away = people.reduce((n, p) => n + p.oneAway.length, 0);
  const canAct = places.filter((p) => p.options.some((o) => o.canDo)).length;
  return [setup,
    el('div', { class: 'roster' },
      el('span', null, ic('lock-key-open'), el('b', { text: unlocked }), 'people on an unlocked line'),
      el('span', null, ic('lightbulb'), el('b', { text: away }), 'lines one step away'),
      el('span', null, ic('bank'), el('b', { text: canAct }), 'places you can act on'),
      el('span', null, ic('seal-check'), el('b', { text: resp.quests.reduce((n, q) => n + q.steps.filter((s) => s.done).length, 0) }), 'quest steps done')),
    el('div', { class: 'sit-cols' },
      el('div', { class: 'stack' }, el('h4', { class: 'row' }, ic('user'), 'People'), peopleCards.length ? peopleCards : el('div', { class: 'empty', text: 'Nobody involves your focus.' })),
      el('div', { class: 'stack' }, el('h4', { class: 'row' }, ic('bank'), 'Places'), placeCards.length ? placeCards : el('div', { class: 'empty', text: 'No place involves your focus.' })),
      el('div', { class: 'stack' }, el('h4', { class: 'row' }, ic('scroll'), 'Goals'), questCards.length ? questCards : el('div', { class: 'empty', text: 'No quest involves your focus.' })))];
}

function renderMapView(N) {
  const play = state.byView.play && state.byView.play.response;
  const overlay = play && state.ctx ? worldOverlay(play, N, state.ctx) : plainOverlay();
  return el('div', { class: 'visual' },
    navBar([['map', 'graph', 'Map']], null, N, state.ctx),
    section('map', 'graph', 'Interaction Map', play ? 'Every possible cause → effect, shaded by your current playthrough. Click a node to trace it.' : 'Every possible cause → effect in the campaign. Click a node to trace it.', interactionMap(N, overlay)));
}

/* ---------- shell: views, actions, persistence, Visual/JSON toggle ---------- */
// Each view keeps its own last request/result; state.last is always the current view's.
state.view = 'home';
state.byView = {};
state.setup = { seed: 'LOOP_ALPHA_42', charId: 'character_chronomancer' };
state.renderedFor = {};
Object.defineProperty(state, 'last', { get() { return state.byView[state.view] || null; } });
const KIND_VIEW = { world: 'play', audit: 'audit', situation: 'situation' };
const TOAST_KEY = 'narrativeSim.toast';

function currentScope() { return $('scopeSelect').value; }
function setStatus(text) { $('status').textContent = text || ''; }
function setBusy(busy, label) {
  state.busy = busy;
  document.querySelectorAll('#out button, #out input, #out select').forEach((b) => { b.disabled = busy; });
  setStatus(busy ? label : '');
}
function persist() {
  const byView = {};
  for (const [v, a] of Object.entries(state.byView)) if (a) byView[v] = { kind: a.kind, scope: a.scope, request: a.request };
  sessionStorage.setItem(STORE_KEY, JSON.stringify({ view: state.view, setup: state.setup, carry: Array.from(state.carry), byView }));
}
async function postJson(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({ error: 'Invalid JSON response' }));
  if (!res.ok) throw new Error(data.issues && data.issues.length ? 'Not saved. ' + data.issues.join(' ') : (data.error || 'HTTP ' + res.status));
  return data;
}
async function run(action) {
  const labels = { world: 'Simulating…', audit: 'Auditing 100 seeds…', situation: 'Working it out…' };
  const view = KIND_VIEW[action.kind];
  setBusy(true, labels[action.kind]);
  try {
    const url = { world: '/api/world', audit: '/api/audit', situation: '/api/situation' }[action.kind];
    const response = await postJson(url + '?scope=' + action.scope, action.request);
    const prevAction = state.byView[view];
    if (action.kind === 'world') {
      // Remember the previous result of the same run so the view can highlight what changed.
      const sameRun = prevAction && prevAction.response && prevAction.scope === action.scope &&
        prevAction.request.seed === action.request.seed && prevAction.request.chosenCharacterId === action.request.chosenCharacterId;
      state.prev = sameRun ? prevAction.response : null;
    }
    if (action.kind === 'situation') state.prevSit = prevAction && prevAction.response ? prevAction.response : null;
    state.byView[view] = Object.assign({}, action, { response });
  } catch (err) {
    state.byView[view] = Object.assign({}, action, { response: null, error: String(err && err.message || err) });
  } finally {
    setBusy(false);
  }
  persist();
  await render();
}
function setView(view) {
  if (!VIEWS.some(([v]) => v === view)) view = 'home';
  state.view = view;
  persist();
  const a = state.byView[view];
  // Results are not kept across reloads, and a scope change makes them stale: re-run when needed.
  if (a && a.request && (!a.response || a.scope !== currentScope())) return run(Object.assign({}, a, { scope: currentScope() }));
  return render();
}
function toast(text) { sessionStorage.setItem(TOAST_KEY, text); }

/* ----- playthrough: seed + starting items + an action log, replayed by the server ----- */
function playAction() { return state.byView.play || null; }
function currentActions() { const a = playAction(); return a && a.request && a.request.actions ? a.request.actions : []; }
function rollWorld() {
  state.view = 'play';
  return run({ kind: 'world', scope: currentScope(), request: { seed: state.setup.seed, chosenCharacterId: state.setup.charId, ownedItemTags: Array.from(state.carry).sort(), actions: [] } });
}
function pushActions(acts) {
  const a = playAction();
  if (!a || state.busy) return;
  return run({ kind: 'world', scope: a.scope, request: Object.assign({}, a.request, { actions: currentActions().concat(acts) }) });
}
function advanceEpoch() { return pushActions([{ type: 'advance' }]); }
function interact(interactableId) { return pushActions([{ type: 'interact', interactableId }]); }
function acquire(itemTag) { return pushActions([{ type: 'acquire', itemTag }]); }
function undoAction() {
  const a = playAction(), acts = currentActions();
  if (!a || !acts.length || state.busy) return;
  return run({ kind: 'world', scope: a.scope, request: Object.assign({}, a.request, { actions: acts.slice(0, -1) }) });
}
function restartRun() {
  const a = playAction();
  if (!a || !currentActions().length || state.busy) return;
  return run({ kind: 'world', scope: a.scope, request: Object.assign({}, a.request, { actions: [] }) });
}
function setCarry(tag, on) {
  if (on) state.carry.add(tag); else state.carry.delete(tag);
  persist();
  const a = playAction();
  // Starting items change the whole run, so replay the current playthrough with the new kit.
  if (a && a.request) return run({ kind: 'world', scope: a.scope, request: Object.assign({}, a.request, { ownedItemTags: Array.from(state.carry).sort() }) });
  return render();
}
function runAudit() { state.view = 'audit'; return run({ kind: 'audit', scope: currentScope(), request: {} }); }
async function saveScenario(id, title) {
  try {
    const res = await postJson('/api/scenarios', { id, title, weight: 30, description: 'Authored in Playground Narrative Sim.', requiredKeyTag: 'clear_sand', setsFlags: ['pg_custom_flag'] });
    toast('Saved scenario “' + res.id + '” to the Playground (' + String(res.savedPath).split('/').slice(-2).join('/') + '). It joins the first monument\u2019s roll table.');
    await afterDataChange();
  } catch (err) { toast('Save failed: ' + (err && err.message || err)); render(); }
}
function onScopeChange() {
  const a = state.last;
  if (a && a.request) run(Object.assign({}, a, { scope: currentScope() }));
  else render();
}
function setMode(mode) {
  state.mode = mode;
  localStorage.setItem(MODE_KEY, mode);
  render();
}
function jsonView(payload) {
  const text = JSON.stringify(payload, null, 2);
  const copyBtn = el('button', { class: 'ghost small', onclick: async () => {
    try { await navigator.clipboard.writeText(text); copyBtn.lastChild.textContent = 'Copied'; } catch { copyBtn.lastChild.textContent = 'Copy failed'; }
    setTimeout(() => { copyBtn.lastChild.textContent = 'Copy JSON'; }, 1500);
  } }, ic('copy'), el('span', { text: 'Copy JSON' }));
  return el('div', { class: 'stack' }, el('div', { class: 'row', style: { 'justify-content': 'flex-end' } }, copyBtn), el('pre', { id: 'jsonOut', text }));
}
function drawTabs() {
  fill($('viewTabs'), VIEWS.map(([v, icon, label]) => el('button', { class: 'tab' + (state.view === v ? ' on' : ''), onclick: () => setView(v) }, ic(icon), label)));
}

let renderSeq = 0;
async function render() {
  const out = $('out');
  // Capture the view once: the await below can be overtaken by a tab switch or another render,
  // and a view must never be drawn with a different view's result.
  const seq = ++renderSeq;
  const view = state.view;
  drawTabs();
  document.querySelectorAll('#modeToggle button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
  const last = state.byView[view] || null;
  let N = null;
  try {
    N = await getNarrative(currentScope());
    if (seq !== renderSeq) return; // a newer render is in charge
    FRESH = !!(last && last.response && last.response !== state.renderedFor[view]);
    if (last && last.response) state.renderedFor[view] = last.response;
    state.N = N;
    LENS = buildLens(N, state.pins, state.pinMode);
    // The playthrough's context powers ✓ marks in the sequencer, inspector and map, from any view.
    const play = state.byView.play && state.byView.play.response;
    state.ctx = null;
    if (play) { state.ctx = worldContext(play, N); state.ctx.resp = play; state.ctx.diff = worldDiff(play, null, N); }
    const note = sessionStorage.getItem(TOAST_KEY);
    const toastEl = note ? el('div', { class: 'note ok-note', style: { margin: '0 0 10px' } }, ic('check-circle', 'ok'), el('span', { text: note })) : null;
    if (note) sessionStorage.removeItem(TOAST_KEY);
    if (state.mode === 'json') {
      out.replaceChildren(last && last.response ? jsonView(last.response) : el('pre', { text: view === 'home' || view === 'map' ? 'This view has no API response. Try Situation, Play a seed or Audit.' : 'Nothing yet in this view.' }));
    } else if (last && last.error) {
      fill(out, view === 'play' ? playSetup(N) : null, el('div', { class: 'banner' }, ic('x-circle', 'bad'), el('span', { text: 'Request failed: ' + last.error })));
    } else if (view === 'home') {
      fill(out, toastEl, renderHome(N));
    } else if (view === 'play') {
      fill(out, toastEl, playSetup(N), last && last.response ? renderWorld(last.response, N, state.prev) : el('div', { class: 'empty', text: 'Roll a world to start playing. Pick starting items first if you like; you can also pick items up later.' }));
    } else if (view === 'situation') {
      if (!last) { runSituation(defaultSituation(N)); return; }
      fill(out, toastEl, el('div', { class: 'visual' }, navBar([], null, N, state.ctx), renderSituation(N, last.response, state.prevSit)));
    } else if (view === 'audit') {
      fill(out, toastEl, el('div', { class: 'card setup' }, el('div', { class: 'row' },
          el('span', { class: 'muted', text: 'Plays 100 seeds with every item and trait and reports quest steps, personal lines or towns that can never be reached.' }),
          el('button', { style: { 'margin-left': 'auto' }, onclick: () => runAudit() }, ic('shield-check'), last ? 'Run again' : 'Run the 100-seed audit'))),
        last && last.response ? renderAudit(last.response, N) : null);
    } else if (view === 'map') {
      fill(out, toastEl, renderMapView(N));
    }
  } catch (err) {
    console.error(err);
    out.replaceChildren(el('div', { class: 'banner' }, ic('warning'), el('span', { text: 'Could not draw the visual view: ' + (err && err.message || err) + '. The JSON tab still shows the raw response.' })));
  }
  drawInspector();
  drawSequencer(true);
}

async function init() {
  try { await initInner(); } finally { window.__narrativeReady = true; } // signal for UI tests / tooling
}
async function initInner() {
  document.querySelectorAll('[data-icon]').forEach((n) => n.prepend(ic(n.dataset.icon)));
  loadUiState();
  loadInsp();
  loadSeq();
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null'); } catch { saved = null; }
  if (saved && saved.byView) {
    state.view = saved.view || 'home';
    if (saved.setup) state.setup = Object.assign(state.setup, saved.setup);
    state.carry = new Set(saved.carry || []);
    for (const [v, a] of Object.entries(saved.byView)) state.byView[v] = a;
    const scope = (state.byView[state.view] || {}).scope;
    if (scope) $('scopeSelect').value = scope;
    // Re-run the current view (data may have hot-reloaded); others re-run when opened.
    const a = state.byView[state.view];
    if (a && a.request) { await run(a); return; }
  }
  await render();
}
init();
`;

/** JSON for an inline <script>: escape `<` so SVG markup can never close the script tag. */
function inlineJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export function renderNarrativeSimHtml(icons: Record<string, string> = {}): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>EpochDeckbuilder — Scenario &amp; Complexity Generator</title>
<style>${STYLES}</style>
</head>
<body>
<header>
  <h1 data-icon="infinity">Narrative Sim — Ouroboros Timeline &amp; Scenario Complexity Generator</h1>
  <label style="font-size:12px;color:#98a2b3;">Scope:
    <select id="scopeSelect" onchange="onScopeChange()">
      <option value="merged">Master + Playground Scenarios</option>
      <option value="master">Master Scenarios Only</option>
    </select>
  </label>
</header>
<main>
  <section class="panel">
    <div class="out-head">
      <nav class="tabs" id="viewTabs" aria-label="Views"></nav>
      <div class="row">
        <span id="status"></span>
        <button class="ghost small" data-icon="path" title="Follow one thing step by step" onclick="openSequencer(state.seq.roots[state.seq.idx] || null)">Sequencer</button>
        <div class="seg" id="modeToggle" role="tablist" aria-label="Output view">
          <button data-mode="visual" onclick="setMode('visual')">Visual</button>
          <button data-mode="json" onclick="setMode('json')">JSON</button>
        </div>
      </div>
    </div>
    <div id="out"></div>
  </section>
</main>
<div id="sequencer" class="seq-overlay" aria-label="Sequencer"></div>
<aside id="inspector" class="inspector" aria-hidden="true" aria-label="Inspector"></aside>
<script>window.__NARRATIVE_ICONS__ = ${inlineJson(icons)};</script>
<script>'use strict';
${clientLogicSource()}
${CLIENT_SCRIPT}</script>
${HOT_RELOAD_CLIENT_SCRIPT}
</body>
</html>`;
}
