// Face section: pick eye / brow / nose / mouth sets and place them on the faceless head
// (docs/puppets/face.md). Drag a feature on the big head to move it, scroll over it to resize,
// sliders for precise values. Expressions come from each set (idle, blink, happy …).
// "Cut from the picture" takes a feature straight from the example image (box or lasso) and
// turns it into a face set with derived expressions (src/faceExtract.ts).
import { renderPuppetFrame, loadImg, preloadPuppet, preloadExtras, whenLoaded, clearSpriteCache } from '../renderer.js';
import { FACE_FEATURES, FACE_EXPRESSIONS, DEFAULT_PLACEMENT, PLACEMENT_LIMITS, PAIRED_FEATURES, layoutFeatureFace, withDefaults } from '../../src/engine/face.ts';
import { sectionCanvas } from './index.js';
import { restFrameFor } from '../playback.js';
import { studio, garmentsFor, loadAssets } from '../app.js';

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
  /** Eyes drag / slide the brows along. */
  linkBrows: true,
  /** Cutting a feature from a picture (null = normal face editing). */
  pick: null,
};

const LABEL = { eyes: 'Eyes', brows: 'Brows', nose: 'Nose', mouth: 'Mouth' };
window.__face = F; // automation / debugging handle

export async function enter(host) {
  F.draft = null;
  const p = host.puppet;
  if (p) await whenLoaded([...preloadPuppet(p, ''), ...preloadExtras(garmentsFor(p, host.garments), p.features, studio.assets.faceSets)]);
}

export function leave() {
  if (F.canvas) F.canvas.hidden = true;
  F.pick = null;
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
  // the brows follow the eyes (position and spacing) unless unlinked
  if (feature === 'eyes' && F.linkBrows && cur.brows?.set && base.set) {
    const b = withDefaults('brows', cur.brows);
    const moved = { ...b };
    for (const k of ['x', 'y', 'spacing']) {
      if (patch[k] === undefined || base[k] === undefined) continue;
      const lim = PLACEMENT_LIMITS[k];
      moved[k] = Math.round(Math.max(lim[0], Math.min(lim[1], (b[k] ?? 0) + patch[k] - base[k])) * 1000) / 1000;
    }
    cur.brows = moved;
  }
  return cur;
}

/** First placement of a feature: brows sit above the eyes, everything else at the default. */
function firstPlacement(feature, setId) {
  const feats = features() || {};
  if (feature === 'brows' && feats.eyes?.set) {
    const e = withDefaults('eyes', feats.eyes);
    return { ...DEFAULT_PLACEMENT.brows, set: setId, x: e.x, y: Math.max(0, Math.round((e.y - 0.11) * 1000) / 1000), spacing: e.spacing };
  }
  return { ...DEFAULT_PLACEMENT[feature], set: setId };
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
  if (F.pick) {
    F.canvas = sectionCanvas(host, 'faceCanvas');
    bindCanvas(F.canvas);
    renderPick(host);
    draw();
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
    const n = Object.keys(set.variants).length;
    const tip = `${set.name} — ${n} expression${n === 1 ? '' : 's'}${set.feature === 'brows' && set.motion !== false ? ' (moves with the mood)' : ''}${set.right ? ' · left & right drawn separately' : ''}${set.source ? ' · from ' + set.source : ''}`;
    grid.append(el('div', { class: 'set-tile' + (cur?.set === set.id ? ' on' : ''), title: tip, onclick: () => {
      commit(cur?.set ? setPlacement(F.feature, { set: set.id }) : { ...(feats || {}), [F.feature]: firstPlacement(F.feature, set.id) });
      host.rerender();
    } }, [el('img', { src: `/api/sprite?path=${encodeURIComponent(set.spriteRoot + '/' + (set.variants.idle || Object.values(set.variants)[0]) + '.png')}` }), el('span', { text: set.name })]));
  }
  addC(card(`${LABEL[F.feature]} set`, [grid]));
  const pic = pictureRef(host);
  if (host.editable) {
    addC(card('From the picture', [
      el('p', { class: 'small muted', text: pic
        ? `Cut ${F.feature === 'eyes' ? 'the eyes' : F.feature === 'brows' ? 'a brow' : 'the ' + F.feature} out of ${pic.name}: box it (or lasso it), preview every expression, save it as a set.`
        : 'Attach an example image (Source step) to cut features out of a finished drawing of the character.' }),
      pic ? el('button', { class: 'pg', text: `✂ Cut ${LABEL[F.feature].toLowerCase()} from the picture…`, onclick: () => startPick(host, pic) }) : null,
    ]));
  }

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
      PAIRED_FEATURES.includes(F.feature) ? s(F.feature === 'eyes' ? 'Eye spacing' : 'Brow spacing', 'spacing', L.spacing[0], L.spacing[1], 0.005, (v) => Math.round(v * 100) + '%', 'Distance between the two centres, as a share of the head width.') : null,
      s('Tilt', 'rotation', L.rotation[0], L.rotation[1], 1, (v) => v + '°'),
      el('div', { class: 'btnrow' }, [
        el('button', { class: 'ghost small', text: 'Reset placement', onclick: () => { commit(setPlacement(F.feature, { ...DEFAULT_PLACEMENT[F.feature] })); host.rerender(); } }),
      ]),
      F.feature === 'eyes' && feats?.brows?.set
        ? el('label', { class: 'check small', title: 'Moving the eyes (drag, sliders) moves the brows the same way' }, [
            el('input', { type: 'checkbox', checked: F.linkBrows, onchange: (e) => { F.linkBrows = e.target.checked; } }),
            ' Brows follow the eyes',
          ])
        : null,
      F.feature === 'brows' ? el('span', { class: 'small muted', text: 'Brows without their own sprite for an expression move instead: raised when surprised, inner ends down when angry, up when sad.' }) : null,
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
  if (F.pick) return drawPick(c);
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
  c.addEventListener('contextmenu', (e) => { if (F.pick) e.preventDefault(); });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && F.pick && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) {
      F.spaceDown = true;
      e.preventDefault();
    }
    if (e.key === 'Escape' && F.pick?.drag) {
      F.pick.drag = null;
      draw();
    }
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') F.spaceDown = false; });
  c.addEventListener('pointerdown', (e) => {
    if (F.pick) return pickDown(e, pos(e));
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
    if (F.pick) return pickMove(e, p);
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
  const end = (e) => {
    if (F.pick) return pickUp(e);
    if (!F.drag) return;
    F.drag = null;
    if (F.draft) commit(F.draft).then?.(() => F.host.rerender());
    setTimeout(() => F.host.rerender(), 400);
  };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
  c.addEventListener('wheel', (e) => {
    const p = pos(e);
    if (F.pick) {
      e.preventDefault();
      return pickWheel(e, p);
    }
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


// ---------------------------------------------------------------------------
// Cut a feature from the picture (example image) — src/faceExtract.ts does the work
// ---------------------------------------------------------------------------

/** The picture features can be cut from: the example image (import session or saved puppet). */
function pictureRef(host) {
  if (host.session) {
    return {
      src: { session: host.session.id },
      url: host.sess(host.session.hasExample ? '/example.png' : '/source.png') + '?v=' + (host.session.updatedAt || 0),
      name: host.session.hasExample ? 'the example image' : 'the sheet',
      file: host.session.hasExample ? host.session.exampleName || '' : host.session.sourceName || '',
    };
  }
  const root = host.puppet?.spriteRoot;
  if (root && root.startsWith('Imported/')) return { src: { sprite: root + '/example.png' }, url: `/api/sprite?path=${encodeURIComponent(root + '/example.png')}`, name: 'the example image' };
  return null;
}

const slug = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1').slice(0, 36) || 'face';

async function startPick(host, pic) {
  const img = new Image();
  img.src = pic.url;
  await img.decode().catch(() => null);
  if (!img.naturalWidth) {
    host.toast('Could not load the picture.', 'err');
    return;
  }
  const base = slug(host.puppet?.name || host.puppet?.id || 'face');
  const prev = F.pickMemory?.[pic.url];
  F.pick = {
    feature: F.feature,
    pic,
    img,
    zoom: prev?.zoom ?? 1,
    panX: prev?.panX ?? 0,
    panY: prev?.panY ?? 0,
    tool: 'box',
    side: 'left',
    left: null,
    right: null,
    head: prev?.head ?? null,
    mirror: false,
    drag: null,
    preview: null,
    busy: false,
    id: `${base}_${F.feature}`,
    name: `${host.puppet?.name || 'Picture'} ${LABEL[F.feature].toLowerCase()}`,
  };
  host.rerender();
}

function endPick() {
  const k = F.pick;
  if (k) {
    F.pickMemory = F.pickMemory || {};
    F.pickMemory[k.pic.url] = { zoom: k.zoom, panX: k.panX, panY: k.panY, head: k.head };
  }
  F.pick = null;
  F.host?.rerender();
}

/** Picture → canvas transform. */
function pickXform(c) {
  const k = F.pick;
  const fit = Math.min(c.width / k.img.naturalWidth, c.height / k.img.naturalHeight) * 0.95;
  const s = fit * k.zoom;
  return { s, ox: c.width / 2 - (k.img.naturalWidth * s) / 2 + k.panX, oy: c.height / 2 - (k.img.naturalHeight * s) / 2 + k.panY };
}

/** Automation: picture pixel → client (CSS) coordinates on the face canvas. */
F.picToClient = (x, y) => {
  const c = F.canvas;
  const t = pickXform(c);
  const b = c.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  return { x: b.left + (t.ox + x * t.s) / dpr, y: b.top + (t.oy + y * t.s) / dpr };
};

const toPic = (c, p) => {
  const t = pickXform(c);
  return { x: (p.x - t.ox) / t.s, y: (p.y - t.oy) / t.s };
};

const SIDE_COLOR = { left: '#38bdf8', right: '#fb923c', head: '#e2e8f0' };

function drawPick(c) {
  const k = F.pick;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0b1120';
  ctx.fillRect(0, 0, c.width, c.height);
  const t = pickXform(c);
  ctx.save();
  ctx.imageSmoothingEnabled = k.zoom < 3;
  ctx.drawImage(k.img, t.ox, t.oy, k.img.naturalWidth * t.s, k.img.naturalHeight * t.s);
  ctx.restore();
  const shape = (b, color, label) => {
    if (!b) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash(label === 'head' ? [8, 5] : []);
    if (b.lasso) {
      ctx.beginPath();
      b.lasso.forEach(([x, y], i) => (i ? ctx.lineTo(t.ox + x * t.s, t.oy + y * t.s) : ctx.moveTo(t.ox + x * t.s, t.oy + y * t.s)));
      ctx.closePath();
      ctx.stroke();
    } else ctx.strokeRect(t.ox + b.x * t.s, t.oy + b.y * t.s, b.width * t.s, b.height * t.s);
    ctx.fillStyle = color;
    ctx.font = `${Math.round(12 * (window.devicePixelRatio || 1))}px sans-serif`;
    ctx.fillText(label, t.ox + b.x * t.s, t.oy + b.y * t.s - 4);
    ctx.restore();
  };
  shape(k.head, SIDE_COLOR.head, 'head');
  const paired = PAIRED_FEATURES.includes(k.feature);
  shape(k.left, SIDE_COLOR.left, paired ? 'screen-left' : k.feature);
  shape(k.right, SIDE_COLOR.right, 'screen-right');
  const d = k.drag;
  if (d?.mode === 'box') {
    const b = boxOf(d.a, d.b);
    ctx.strokeStyle = SIDE_COLOR[k.side];
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(t.ox + b.x * t.s, t.oy + b.y * t.s, b.width * t.s, b.height * t.s);
    ctx.setLineDash([]);
  } else if (d?.mode === 'lasso' && d.pts.length > 1) {
    ctx.strokeStyle = SIDE_COLOR[k.side];
    ctx.beginPath();
    d.pts.forEach(([x, y], i) => (i ? ctx.lineTo(t.ox + x * t.s, t.oy + y * t.s) : ctx.moveTo(t.ox + x * t.s, t.oy + y * t.s)));
    ctx.stroke();
  }
}

function boxOf(a, b) {
  const x = Math.round(Math.min(a.x, b.x));
  const y = Math.round(Math.min(a.y, b.y));
  return { x, y, width: Math.round(Math.max(a.x, b.x)) - x, height: Math.round(Math.max(a.y, b.y)) - y };
}

function pickDown(e, p) {
  const k = F.pick;
  const c = F.canvas;
  c.setPointerCapture(e.pointerId);
  if (e.button === 1 || e.button === 2 || F.spaceDown) {
    k.drag = { mode: 'pan', start: p, panX: k.panX, panY: k.panY };
    return;
  }
  const q = toPic(c, p);
  k.drag = k.tool === 'lasso' && k.side !== 'head' ? { mode: 'lasso', pts: [[Math.round(q.x), Math.round(q.y)]] } : { mode: 'box', a: q, b: q };
}

function pickMove(e, p) {
  const k = F.pick;
  const d = k?.drag;
  if (!d) return;
  if (d.mode === 'pan') {
    k.panX = d.panX + (p.x - d.start.x);
    k.panY = d.panY + (p.y - d.start.y);
  } else if (d.mode === 'box') d.b = toPic(F.canvas, p);
  else {
    const q = toPic(F.canvas, p);
    const last = d.pts[d.pts.length - 1];
    if (Math.hypot(q.x - last[0], q.y - last[1]) >= 1.5) d.pts.push([Math.round(q.x), Math.round(q.y)]);
  }
  drawPick(F.canvas);
}

function pickUp() {
  const k = F.pick;
  const d = k?.drag;
  if (!d) return;
  k.drag = null;
  if (d.mode === 'pan') return;
  let shape = null;
  if (d.mode === 'box') {
    const b = boxOf(d.a, d.b);
    if (b.width >= 4 && b.height >= 4) shape = b;
  } else if (d.pts.length >= 3) {
    const xs = d.pts.map((q) => q[0]);
    const ys = d.pts.map((q) => q[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    const b = { x, y, width: Math.max(...xs) - x + 1, height: Math.max(...ys) - y + 1, lasso: d.pts };
    if (b.width >= 4 && b.height >= 4) shape = b;
  }
  if (!shape) return drawPick(F.canvas);
  k[k.side] = shape;
  // after the first eye / brow, offer the other side; after the head, go back to the feature
  if (k.side === 'head') k.side = k.left ? (PAIRED_FEATURES.includes(k.feature) && !k.right ? 'right' : 'left') : 'left';
  F.host.rerender();
  void pickPreview(false);
}

function pickWheel(e, p) {
  const k = F.pick;
  if (e.shiftKey && !e.ctrlKey) {
    k.panX -= e.deltaY;
    k.panY -= e.deltaX;
  } else {
    const before = toPic(F.canvas, p);
    k.zoom = Math.max(0.5, Math.min(40, k.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))));
    const t = pickXform(F.canvas);
    // keep the picture point under the cursor
    k.panX += p.x - (t.ox + before.x * t.s);
    k.panY += p.y - (t.oy + before.y * t.s);
  }
  drawPick(F.canvas);
}

/** What gets sent: the screen-left art (or the right one mirrored), and the right one for a pair. */
function pickRequest(save) {
  const k = F.pick;
  const paired = PAIRED_FEATURES.includes(k.feature);
  let box = k.left;
  let right = null;
  if (paired) {
    if (!k.left && k.right) box = { ...k.right, flip: true };
    else if (k.left && k.right && !k.mirror) right = k.right;
  }
  return { picture: k.pic.src, feature: k.feature, id: k.id, name: k.name, box, right, faceWidth: k.head?.width || undefined, save };
}

async function pickPreview(save) {
  const k = F.pick;
  const body = pickRequest(save);
  if (!body.box) return null;
  k.busy = true;
  F.host.rerender();
  let out = null;
  try {
    out = await F.host.api('/api/face-sets/from-picture', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (err) {
    F.host.toast(String(err.message || err), 'err');
  }
  if (F.pick !== k) return out;
  k.busy = false;
  if (out) k.preview = out;
  F.host.rerender();
  return out;
}

/** Placement on the head from the picture: the head box maps onto the head sprite. */
function placementFromPicture(k, res, existing) {
  const pl = { ...existing, set: k.id };
  const hb = k.head;
  if (!hb || !res.anchors) return pl;
  const fx = (x) => Math.round(Math.max(0, Math.min(1, (x - hb.x) / hb.width)) * 1000) / 1000;
  const fy = (y) => Math.round(Math.max(0, Math.min(1, (y - hb.y) / hb.height)) * 1000) / 1000;
  const L = res.anchors.left;
  const R = res.anchors.right;
  pl.size = 1;
  if (PAIRED_FEATURES.includes(k.feature)) {
    if (L && R) {
      pl.x = fx((L.x + R.x) / 2);
      pl.y = fy((L.y + R.y) / 2);
      pl.spacing = Math.round(Math.max(PLACEMENT_LIMITS.spacing[0], Math.min(PLACEMENT_LIMITS.spacing[1], (R.x - L.x) / hb.width)) * 1000) / 1000;
    } else pl.y = fy(L.y);
  } else {
    pl.x = fx(L.x);
    pl.y = fy(L.y);
  }
  return pl;
}

async function pickSave() {
  const k = F.pick;
  if (!/^[a-z][a-z0-9_]{1,47}$/.test(k.id)) {
    F.host.toast('Set id: lowercase letters, digits and _ (2–48 chars).', 'err');
    return;
  }
  const res = await pickPreview(true);
  if (!res?.saved) return;
  clearSpriteCache(`FaceParts/${k.id}/`);
  await loadAssets(true);
  const feats = features() || {};
  const existing = feats[k.feature]?.set ? withDefaults(k.feature, feats[k.feature]) : firstPlacement(k.feature, k.id);
  const pl = placementFromPicture(k, res, existing);
  // with a right-hand sprite the pair must also be re-spaced when there is no head box
  const next = { ...feats, [k.feature]: pl };
  await whenLoaded(preloadExtras([], next, studio.assets.faceSets));
  F.feature = k.feature;
  endPick();
  commit(next);
  F.host.toast(`Saved face set "${k.name}" and put it on the head.`, 'ok');
}

function renderPick(host) {
  const { el, card, seg, notesList } = host.ui;
  const k = F.pick;
  const addC = (...n) => host.dom.controls.append(...n.filter(Boolean));
  const paired = PAIRED_FEATURES.includes(k.feature);
  const sides = paired
    ? [['left', 'Screen-left', 'The one on the left of the picture'], ['right', 'Screen-right', 'Optional: the other one as drawn (a ¾ face has a narrower far eye). Alone, it is mirrored.'], ['head', 'Head', 'Optional: box the head (ear to ear, crown to chin) so the set gets the right size and place']]
    : [['left', LABEL[k.feature], 'Box the feature'], ['head', 'Head', 'Optional: box the head (ear to ear, crown to chin) so the set gets the right size and place']];
  addC(card(`Cut ${LABEL[k.feature].toLowerCase()} from ${k.pic.name}`, [
    k.pic.file ? el('div', { class: 'small muted', style: 'overflow-wrap:anywhere', text: k.pic.file }) : null,
    notesList([
      { kind: 'info', text: 'Wheel to zoom in on the face · right-drag (or Space-drag) to pan · drag to box a feature.' },
      { kind: 'info', text: 'Leave a little skin around it. Hair or face outline touching the box is dropped; if the feature touches them, use the lasso and draw around it.' },
    ]),
    seg('Drawing', sides, k.side, (v) => { k.side = v; host.rerender(); }),
    seg('Tool', [['box', '▭ Box'], ['lasso', '✏ Lasso']], k.tool, (v) => { k.tool = v; host.rerender(); }),
    paired && k.left && k.right
      ? el('label', { class: 'check small', title: 'Ignore the screen-right drawing and mirror the left one' }, [
          el('input', { type: 'checkbox', checked: k.mirror, onchange: (e) => { k.mirror = e.target.checked; void pickPreview(false); } }),
          ' Mirror the left one (symmetric face)',
        ])
      : null,
    el('div', { class: 'btnrow' }, [
      k.left || k.right ? el('button', { class: 'ghost small', text: 'Clear', onclick: () => { k.left = k.right = null; k.preview = null; k.side = 'left'; host.rerender(); draw(); } }) : null,
      el('button', { class: 'ghost small', text: 'Zoom to fit', onclick: () => { k.zoom = 1; k.panX = k.panY = 0; draw(); } }),
    ]),
  ]));
  const pv = k.preview;
  if (pv) {
    const grid = el('div', { class: 'set-grid' });
    for (const c of pv.cells.filter((x) => !x.name.endsWith('_r'))) grid.append(el('div', { class: 'set-tile', title: c.name }, [el('img', { src: c.png }), el('span', { text: c.name })]));
    const rights = pv.cells.filter((x) => x.name.endsWith('_r'));
    const gridR = rights.length ? el('div', { class: 'set-grid' }) : null;
    for (const c of rights) gridR.append(el('div', { class: 'set-tile', title: c.name }, [el('img', { src: c.png }), el('span', { text: c.name.replace(/_r$/, '') })]));
    addC(card('Preview', [
      grid,
      gridR ? el('span', { class: 'small muted', text: 'Screen-right' }) : null,
      gridR,
      pv.notes?.length ? notesList(pv.notes.map((t) => ({ kind: 'info', text: t }))) : null,
      el('span', { class: 'small muted', text: k.feature === 'eyes' || k.feature === 'mouth' ? 'idle is the picture; the other expressions are derived from it.' : k.feature === 'brows' ? 'Brows move with the expression (raise, frown) — one drawing is enough.' : 'Noses keep one drawing for every expression.' }),
    ]));
  }
  const idIn = el('input', { type: 'text', value: k.id, style: 'width:100%' });
  idIn.addEventListener('change', () => { k.id = slug(idIn.value); idIn.value = k.id; host.rerender(); });
  const nameIn = el('input', { type: 'text', value: k.name, style: 'width:100%' });
  nameIn.addEventListener('change', () => { k.name = nameIn.value.trim() || k.id; });
  const clash = studio.assets.faceSets.find((x) => x.id === k.id);
  addC(card('Save as a face set', [
    el('div', { class: 'field' }, [el('span', { text: 'Id' }), idIn]),
    clash ? el('span', { class: 'small ' + (clash.origin === 'master' ? 'err' : 'muted'), text: clash.origin === 'master' ? `“${k.id}” is a built-in set — pick another id.` : `Replaces the existing set “${clash.name}”.` }) : null,
    el('div', { class: 'field' }, [el('span', { text: 'Name' }), nameIn]),
    el('div', { class: 'btnrow' }, [
      el('button', { class: 'pg', text: k.busy ? 'Working…' : 'Save & put on the head', disabled: !k.preview || k.busy, onclick: () => void pickSave() }),
      el('button', { class: 'ghost', text: 'Cancel', onclick: () => endPick() }),
    ]),
    el('span', { class: 'small muted', text: 'Saved to the playground face library — every puppet can use it.' }),
  ]));
  host.dom.toolbar.append(
    el('b', { class: 'small', text: `✂ ${LABEL[k.feature]} from the picture` }),
    el('span', { class: 'grow' }),
    el('span', { class: 'small muted', text: k.busy ? 'Cutting…' : k.preview ? `${Object.keys(k.preview.set.variants).length} expressions` : 'Box the feature' })
  );
  if (pv) {
    const gal = el('div', { class: 'gallery' });
    for (const c of pv.cells) gal.append(el('figure', {}, [el('img', { src: c.png, style: 'width:100%;height:90px;object-fit:contain;background:#f1c9a5;border-radius:4px' }), el('figcaption', { text: c.name })]));
    host.dom.strip.append(gal);
  }
}
