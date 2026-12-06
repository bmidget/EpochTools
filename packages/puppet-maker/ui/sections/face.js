// Face section: pick eye / nose / mouth sets and place them on the faceless head
// (docs/puppets/face.md). Drag a feature on the big head to move it, scroll over it to resize,
// sliders for precise values. Expressions come from each set (idle, blink, happy …).
import { renderPuppetFrame, loadImg, preloadPuppet, preloadExtras, whenLoaded } from '../renderer.js';
import { FACE_FEATURES, FACE_EXPRESSIONS, DEFAULT_PLACEMENT, PLACEMENT_LIMITS, layoutFeatureFace, withDefaults } from '../../src/engine/face.ts';
import { sectionCanvas } from './index.js';
import { restFrameFor } from '../playback.js';
import { studio, garmentsFor } from '../app.js';

const F = {
  feature: 'eyes',
  expression: 'idle',
  boxes: true,
  draft: null, // features being edited (saved on release)
  headRect: null,
  drag: null,
  canvas: null,
  host: null,
  saveTimer: null,
};

const LABEL = { eyes: 'Eyes', nose: 'Nose', mouth: 'Mouth' };
window.__face = F; // automation / debugging handle

export async function enter(host) {
  F.draft = null;
  const p = host.puppet;
  if (p) await whenLoaded([...preloadPuppet(p, ''), ...preloadExtras(garmentsFor(p, host.garments), p.features, studio.assets.faceSets)]);
}

export function leave() {
  if (F.canvas) F.canvas.hidden = true;
}

function features() {
  return F.draft || F.host?.puppet?.features || null;
}

function setsFor(feature) {
  return studio.assets.faceSets.filter((s) => s.feature === feature);
}

function headNode(puppet) {
  const nodes = puppet?.rig?.views?.front?.nodes || [];
  return nodes.find((n) => n.id === 'head') || null;
}

async function commit(next) {
  F.draft = next;
  draw();
  clearTimeout(F.saveTimer);
  F.saveTimer = setTimeout(async () => {
    const ok = await F.host.patchMeta({ features: next });
    if (ok) F.draft = null;
  }, 350);
}

function setPlacement(feature, patch) {
  const cur = { ...(features() || {}) };
  const base = withDefaults(feature, cur[feature]);
  cur[feature] = { ...base, ...patch };
  return cur;
}

export function render(host) {
  F.host = host;
  const { el, card, slider, seg, notesList, kv } = host.ui;
  const p = host.puppet;
  const addC = (...n) => host.dom.controls.append(...n.filter(Boolean));
  const addI = (...n) => host.dom.inspector.append(...n.filter(Boolean));
  if (!p) {
    addC(el('p', { class: 'small muted', text: 'The face is placed on the built puppet — finish the cut first.' }));
    return;
  }
  const head = headNode(p);
  const feats = features();
  const legacy = p.face && !p.features;

  if (legacy && !F.draft) {
    addC(card('Legacy face', [
      notesList([{ kind: 'info', text: 'This puppet uses the older slot-based face (one sprite per eye / brow / mouth state, placed by hand in JSON). It keeps working in the game.' }]),
      host.editable
        ? el('button', { class: 'pg', text: 'Switch to a feature face', onclick: () => commit({ eyes: { set: 'eyes_round', ...DEFAULT_PLACEMENT.eyes }, nose: { set: 'nose_button', ...DEFAULT_PLACEMENT.nose }, mouth: { set: 'mouth_cartoon', ...DEFAULT_PLACEMENT.mouth } }) })
        : el('span', { class: 'small muted', text: 'Master puppets are read-only.' }),
    ]));
  }
  if (!head) addC(notesList([{ kind: 'warn', text: 'This rig has no front head — there is nowhere to put a face.' }]));

  // feature tabs
  addC(el('div', { class: 'feature-tabs seg' }, FACE_FEATURES.map((f) =>
    el('button', { class: F.feature === f ? 'on' : '', text: LABEL[f] + (feats?.[f]?.set ? '' : ' ·'), onclick: () => { F.feature = f; host.rerender(); } })
  )));

  // set picker
  const cur = feats?.[F.feature];
  const grid = el('div', { class: 'set-grid' });
  grid.append(el('div', { class: 'set-tile none' + (!cur?.set ? ' on' : ''), title: 'No ' + LABEL[F.feature].toLowerCase(), onclick: () => {
    const next = { ...(feats || {}) };
    delete next[F.feature];
    commit(next);
    host.rerender();
  } }, [el('span', { text: 'None' })]));
  for (const set of setsFor(F.feature)) {
    grid.append(el('div', { class: 'set-tile' + (cur?.set === set.id ? ' on' : ''), title: `${set.name} (${Object.keys(set.variants).length} expressions)`, onclick: () => {
      commit(setPlacement(F.feature, { set: set.id }));
      host.rerender();
    } }, [el('img', { src: `/api/sprite?path=${encodeURIComponent(set.spriteRoot + '/' + (set.variants.idle || Object.values(set.variants)[0]) + '.png')}` }), el('span', { text: set.name })]));
  }
  addC(card(`${LABEL[F.feature]} set`, [grid]));

  if (cur?.set) {
    const pl = withDefaults(F.feature, cur);
    const L = PLACEMENT_LIMITS;
    const s = (label, key, min, max, step, fmt, hint) =>
      slider(label, {
        min, max, step, value: pl[key] ?? 0, fmt, hint,
        onInput: (v) => { F.draft = setPlacement(F.feature, { [key]: v }); draw(); },
        onChange: (v) => commit(setPlacement(F.feature, { [key]: v })),
      });
    addC(card('Placement', [
      s('Left ↔ Right', 'x', L.x[0], L.x[1], 0.005, (v) => Math.round(v * 100) + '%'),
      s('Up ↕ Down', 'y', L.y[0], L.y[1], 0.005, (v) => Math.round(v * 100) + '%'),
      s('Size', 'size', L.size[0], L.size[1], 0.01, (v) => v.toFixed(2) + '×'),
      s(F.feature === 'eyes' ? 'Wider ↔ narrower (each eye)' : 'Wider ↔ narrower', 'width', L.width[0], L.width[1], 0.01, (v) => v.toFixed(2) + '×'),
      F.feature === 'eyes' ? s('Eye spacing', 'spacing', L.spacing[0], L.spacing[1], 0.005, (v) => Math.round(v * 100) + '%', 'Distance between the eye centres, as a share of the head width.') : null,
      s('Tilt', 'rotation', L.rotation[0], L.rotation[1], 1, (v) => v + '°'),
      el('div', { class: 'btnrow' }, [
        el('button', { class: 'ghost small', text: 'Reset placement', onclick: () => { commit(setPlacement(F.feature, { ...DEFAULT_PLACEMENT[F.feature] })); host.rerender(); } }),
      ]),
      el('span', { class: 'small muted', text: 'Tip: drag a feature on the head to move it; scroll over it to resize.' }),
    ]));
  }
  if (!host.editable) addC(notesList([{ kind: 'info', text: 'Read-only (master puppet): changes are not saved.' }]));

  // toolbar: expression preview
  host.dom.toolbar.append(
    el('span', { class: 'small muted', text: 'Expression' }),
    el('div', { class: 'expr-bar seg' }, FACE_EXPRESSIONS.map((e) =>
      el('button', { class: F.expression === e ? 'on' : '', text: e, onclick: () => { F.expression = e; host.rerender(); } })
    )),
    el('span', { class: 'grow' }),
    el('button', { class: 'ghost small' + (F.boxes ? ' on' : ''), text: 'Boxes', title: 'Outline the selected feature', onclick: () => { F.boxes = !F.boxes; host.rerender(); } })
  );

  // strip: every expression at a glance
  const gal = el('div', { class: 'gallery' });
  F.gallery = [];
  for (const e of FACE_EXPRESSIONS) {
    const c = el('canvas', { width: 150, height: 130 });
    const fig = el('figure', { class: e === F.expression ? 'on' : '' }, [c, el('figcaption', { text: e })]);
    fig.addEventListener('click', () => { F.expression = e; host.rerender(); });
    gal.append(fig);
    F.gallery.push({ e, c });
  }
  host.dom.strip.append(gal);

  // inspector
  const set = (f) => studio.assets.faceSets.find((x) => x.id === feats?.[f]?.set);
  addI(card('Face', [kv(FACE_FEATURES.map((f) => [LABEL[f], set(f) ? set(f).name : '—']))]));
  addI(card('How expressions work', [notesList([
    { kind: 'info', text: 'The expression engine picks a state (idle, happy, hurt …) from moods, reactions to game events, animation clips and blinking.' },
    { kind: 'info', text: 'Each feature shows its set’s sprite for that state; missing ones fall back (worried → sad → idle). Blinking only closes the eyes.' },
    { kind: 'info', text: 'Position, size and width are stored per puppet, so any set fits any head.' },
  ])]));
  const moods = p.moods || [];
  const reactions = p.reactions || [];
  if (moods.length || reactions.length) {
    addI(card('Expression rules', [kv([
      ...moods.map((m) => [`mood → ${m.state}`, JSON.stringify(m.when || {})]),
      ...reactions.map((r) => [`${r.event}${r.role ? ' (' + r.role + ')' : ''}`, r.state]),
    ])]));
  }

  // canvas
  F.canvas = sectionCanvas(host, 'faceCanvas');
  bindCanvas(F.canvas);
  draw();
}

function restFrame(expression, puppet) {
  return restFrameFor(features() && puppet ? { ...puppet, features: features() } : puppet, { expression });
}

/** Renders the puppet zoomed on its head; remembers the head rectangle for dragging. */
function drawHead(ctx, W, H, puppet, expression, guides) {
  const head = headNode(puppet);
  const garments = garmentsFor(puppet, F.host.garments);
  const feats = features();
  const p2 = feats === puppet.features ? puppet : { ...puppet, features: feats };
  const rigH = puppet.rig?.height || 550;
  ctx.fillStyle = '#1b2433';
  ctx.fillRect(0, 0, W, H);
  if (!head) {
    renderPuppetFrame(ctx, restFrame(expression, puppet), { puppet: p2, clear: false, cx: W / 2, groundY: H - 10, scaleFactor: (H * 0.85) / rigH, garments, faceSets: studio.assets.faceSets });
    return null;
  }
  const root = puppet.rig.spriteRoot;
  const img = loadImg(root + '/' + (head.facelessSprite || head.sprite) + '.png');
  if (!img || !img.naturalWidth) return null;
  const sf = (H * 0.62) / img.naturalHeight;
  // head centre in rig units (rest pose: the node sits at its rest position)
  const hcx = head.x + (0.5 - (head.pivotX ?? 0.5)) * img.naturalWidth;
  // pivotY is measured up from the sprite's bottom: the centre is (0.5 - pivotY) heights above the pivot
  const hcy = head.y + (0.5 - (head.pivotY ?? 0.5)) * img.naturalHeight;
  const cx = W / 2 - hcx * sf;
  const groundY = H / 2 + hcy * sf;
  const out = renderPuppetFrame(ctx, restFrame(expression, puppet), {
    puppet: p2,
    clear: false,
    cx,
    groundY,
    scaleFactor: sf,
    garments,
    hiddenLayers: studio.hiddenLayers,
    faceSets: studio.assets.faceSets,
    forceExpression: expression,
    faceGuides: guides ? new Set([F.feature]) : null,
  });
  const wtf = out?.worldMap?.get('head') || { x: head.x, y: head.y };
  const x0 = cx + wtf.x * sf - (head.pivotX ?? 0.5) * img.naturalWidth * sf;
  const y0 = groundY - wtf.y * sf - (1 - (head.pivotY ?? 0.5)) * img.naturalHeight * sf;
  return { x0, y0, w: img.naturalWidth * sf, h: img.naturalHeight * sf, imgW: img.naturalWidth, imgH: img.naturalHeight };
}

function draw() {
  const host = F.host;
  const c = F.canvas;
  if (!host || !c || c.hidden) return;
  const puppet = host.puppet;
  if (!puppet?.rig) return;
  const ctx = c.getContext('2d');
  F.headRect = drawHead(ctx, c.width, c.height, puppet, F.expression, F.boxes);
  for (const g of F.gallery || []) drawHead(g.c.getContext('2d'), g.c.width, g.c.height, puppet, g.e, false);
}

function quadsAt(expression) {
  const r = F.headRect;
  if (!r) return [];
  return layoutFeatureFace(features(), studio.assets.faceSets, { w: r.imgW, h: r.imgH }, expression);
}

function hitFeature(mx, my) {
  const r = F.headRect;
  if (!r) return null;
  const k = r.w / r.imgW;
  for (const q of quadsAt(F.expression).reverse()) {
    const x = r.x0 + q.cx * k;
    const y = r.y0 + q.cy * k;
    if (Math.abs(mx - x) <= (q.w * k) / 2 + 6 && Math.abs(my - y) <= (q.h * k) / 2 + 6) return q.feature;
  }
  return null;
}

function bindCanvas(c) {
  if (c.__faceBound) return;
  c.__faceBound = true;
  const pos = (e) => {
    const b = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    return { x: (e.clientX - b.left) * dpr, y: (e.clientY - b.top) * dpr };
  };
  c.addEventListener('pointerdown', (e) => {
    if (!F.host?.puppet) return;
    const p = pos(e);
    const hit = hitFeature(p.x, p.y);
    if (!hit) return;
    if (hit !== F.feature) {
      F.feature = hit;
      F.host.rerender();
    }
    const pl = withDefaults(hit, features()?.[hit]);
    F.drag = { feature: hit, start: p, x: pl.x, y: pl.y };
    c.setPointerCapture(e.pointerId);
  });
  c.addEventListener('pointermove', (e) => {
    const p = pos(e);
    if (!F.drag) {
      c.style.cursor = hitFeature(p.x, p.y) ? 'grab' : 'default';
      return;
    }
    const r = F.headRect;
    const nx = Math.max(0, Math.min(1, F.drag.x + (p.x - F.drag.start.x) / r.w));
    const ny = Math.max(0, Math.min(1, F.drag.y + (p.y - F.drag.start.y) / r.h));
    F.draft = setPlacement(F.drag.feature, { x: Math.round(nx * 1000) / 1000, y: Math.round(ny * 1000) / 1000 });
    draw();
  });
  const end = () => {
    if (!F.drag) return;
    F.drag = null;
    if (F.draft) commit(F.draft).then?.(() => F.host.rerender());
    setTimeout(() => F.host.rerender(), 400);
  };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
  c.addEventListener('wheel', (e) => {
    const p = pos(e);
    const hit = hitFeature(p.x, p.y);
    if (!hit) return;
    e.preventDefault();
    const pl = withDefaults(hit, features()?.[hit]);
    const size = Math.max(PLACEMENT_LIMITS.size[0], Math.min(PLACEMENT_LIMITS.size[1], pl.size * (e.deltaY < 0 ? 1.05 : 1 / 1.05)));
    commit(setPlacement(hit, { size: Math.round(size * 100) / 100 }));
  }, { passive: false });
  new ResizeObserver(() => {
    if (!c.hidden && F.host) {
      sectionCanvas(F.host, 'faceCanvas');
      draw();
    }
  }).observe(F.host.dom.viewport);
}
