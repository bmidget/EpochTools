// Height & lineup section: the puppet's standing height in feet & inches (docs/puppets/format.md#height),
// the "top of the head" line it is measured to, and a lineup next to other puppets and the props at
// true relative size (1 world unit = 1 m). Heights drive size.height — what the game places puppets with.
import { renderPuppetFrame, preloadPuppet, preloadExtras, whenLoaded } from '../renderer.js';
import { restFrameFor } from '../playback.js';
import { drawProp, preloadProp } from '../props.js';
import { UNITS_PER_FOOT, applyStature, crownOf, formatStature, parseStature, statureFromInches, statureInches, statureOf } from '../../src/engine/stature.ts';
import { sectionCanvas } from './index.js';
import { studio, garmentsFor } from '../app.js';

const Z = {
  host: null,
  canvas: null,
  others: null, // all puppets (merged scope)
  lineup: null, // ids shown next to this one
  props: new Set(['door']),
  draft: null, // { height, crown } while editing
  drag: null,
  crownY: null, // canvas y of the crown line
  layout: null,
};
window.__size = Z; // automation / debugging handle

const PRESETS = ['4\'0"', '4\'8"', '5\'0"', '5\'4"', '5\'8"', '6\'0"', '6\'4"', '7\'0"'];

export async function enter(host) {
  Z.draft = null;
  if (!Z.others) {
    try {
      const data = await (await fetch('/api/puppets?scope=merged')).json();
      Z.others = (data.puppets || []).map((p) => ({ ...p, rig: p.rig || p.rigSpec }));
    } catch {
      Z.others = [];
    }
  }
  const p = host.puppet;
  if (!Z.lineup) {
    // a playground puppet with a height first (true scale), then a master for reference
    const cands = Z.others.filter((o) => o.id !== p?.id && o.rig?.views);
    const pick = [...cands.filter((o) => o.height), ...cands.filter((o) => !o.height)].slice(0, 1);
    Z.lineup = new Set(pick.map((o) => o.id));
  }
  const list = [p, ...Z.others.filter((o) => Z.lineup.has(o.id))].filter(Boolean);
  const imgs = [];
  for (const q of list) imgs.push(...preloadPuppet(q, ''), ...preloadExtras(garmentsFor(q, q === p ? host.garments : []), q.features, studio.assets.faceSets));
  for (const pr of studio.assets.props) imgs.push(...preloadProp(pr));
  await whenLoaded(imgs);
}

export function leave() {
  if (Z.canvas) Z.canvas.hidden = true;
}

/** The puppet as currently edited (draft height / crown applied). */
function current() {
  const p = Z.host?.puppet;
  if (!p) return null;
  if (!Z.draft) return p;
  const rig = { ...p.rig };
  if (Z.draft.crown !== undefined) {
    if (Z.draft.crown) rig.crown = Z.draft.crown;
    else delete rig.crown;
  }
  return applyStature({ ...p, rig, height: Z.draft.height ?? p.height });
}

async function commit(patch) {
  Z.draft = { ...(Z.draft || {}), ...patch };
  draw();
  const ok = await Z.host.patchMeta(patch);
  if (ok) Z.draft = null;
  Z.host.rerender();
}

export function render(host) {
  Z.host = host;
  const { el, card, kv, notesList } = host.ui;
  const addC = (...n) => host.dom.controls.append(...n.filter(Boolean));
  const addI = (...n) => host.dom.inspector.append(...n.filter(Boolean));
  const p = current();
  if (!p?.rig) {
    addC(el('p', { class: 'small muted', text: 'The height is set on the built puppet — finish the cut first.' }));
    return;
  }
  const st = statureOf(p);
  const h = st.height;
  const editable = host.editable;

  const feet = el('select');
  for (let f = 1; f <= 11; f++) feet.add(new Option(f + ' ft', String(f)));
  feet.value = String(h.feet);
  const inches = el('select');
  for (let i = 0; i < 12; i += 0.5) inches.add(new Option(i + ' in', String(i)));
  inches.value = String(h.inches);
  const setHeight = (hh) => commit({ height: hh });
  feet.onchange = () => setHeight({ feet: Number(feet.value), inches: Number(inches.value) });
  inches.onchange = () => setHeight({ feet: Number(feet.value), inches: Number(inches.value) });
  const text = el('input', { placeholder: `e.g. 5'4", 64in, 1.63m`, value: '' });
  text.onchange = () => {
    const parsed = parseStature(text.value);
    if (!parsed) return host.toast(`"${text.value}" is not a height (try 5'4").`, 'bad');
    setHeight(parsed);
  };
  feet.disabled = inches.disabled = text.disabled = !editable;
  addC(card('Height', [
    el('div', { class: 'big-height', html: `<b>${formatStature(h)}</b> <span class="muted small">${st.derived ? '(from the old world size — not set yet)' : `(${Math.round(statureInches(h) * 2.54)} cm)`}</span>` }),
    el('div', { class: 'btnrow' }, [feet, inches]),
    el('label', { class: 'field' }, ['Or type it', text]),
    el('div', { class: 'btnrow wrap' }, PRESETS.map((t) => el('button', { class: 'ghost small', text: t.replace("'", '′ ').replace('"', '″'), disabled: !editable, onclick: () => setHeight(parseStature(t)) }))),
    el('span', { class: 'small muted', text: 'Soles to the top of the head — not hair or a hat. Drag the orange line on the canvas to where the head really ends.' }),
    !editable ? notesList([{ kind: 'info', text: 'Master puppets are read-only: this is their current size. A replacement puppet can set a height.' }]) : null,
  ]));
  const rigH = p.rig.height || 550;
  const crown = crownOf(p.rig);
  addC(card('Top of the head', [
    kv([
      ['Measured to', `${Math.round(crown)} px of ${Math.round(rigH)} px (${Math.round((crown / rigH) * 100)} %)`],
      ['Above it', crown < rigH ? 'hair / hat / ears' : '—'],
    ]),
    el('div', { class: 'btnrow' }, [
      el('button', { class: 'ghost small', text: 'Reset to the top of the sprite', disabled: !editable || !p.rig.crown, onclick: () => commit({ crown: null }) }),
    ]),
  ]));

  // lineup choices
  const boxes = el('div', { class: 'lineup-list' });
  for (const o of Z.others || []) {
    if (o.id === p.id || !o.rig?.views) continue;
    const cb = el('input', { type: 'checkbox', checked: Z.lineup.has(o.id) });
    cb.onchange = async () => {
      if (cb.checked) Z.lineup.add(o.id);
      else Z.lineup.delete(o.id);
      await enter(host);
      draw();
    };
    boxes.append(el('label', { class: 'check' }, [cb, `${o.name || o.id} · ${formatStature(statureOf(o).height)}`]));
  }
  const propBoxes = studio.assets.props.map((pr) => {
    const cb = el('input', { type: 'checkbox', checked: Z.props.has(pr.kind) });
    cb.onchange = () => {
      if (cb.checked) Z.props.add(pr.kind);
      else Z.props.delete(pr.kind);
      draw();
    };
    return el('label', { class: 'check' }, [cb, `${pr.name} (${pr.size[0]} m wide)`]);
  });
  addC(card('Lineup', [el('span', { class: 'small muted', text: 'Stand next to:' }), boxes, ...propBoxes]));

  addI(card('World size', [
    kv([
      ['Height', formatStature(h) + (st.derived ? ' (derived)' : '')],
      ['World height', `${p.size?.height ?? '—'} units (m), whole sprite`],
      ['Pixels per unit', String(p.rig.pixelsPerUnit ?? Math.round((rigH / (p.size?.height || 2.2)) * 10) / 10)],
      ['Footprint', `${p.size?.footprint ?? '—'} units`],
    ]),
  ]));
  addI(card('Why feet & inches', [notesList([
    { kind: 'info', text: '1 world unit = 1 metre (0.3048 units per foot). The height sets size.height, so every puppet stands at its true size next to the others, whatever resolution its art was cut at.' },
    { kind: 'info', text: 'Props are sized in metres too (the door panel is 6′ 10″), so a 5′ 4″ character reaches up for the same handle a 6′ 4″ one reaches down to — reach targets in clips adapt the arms.' },
    { kind: 'info', text: 'Puppets without a height keep their old world size (shown as “derived”).' },
  ])]));

  Z.canvas = sectionCanvas(host, 'sizeCanvas');
  bindCanvas(Z.canvas);
  draw();
}

function draw() {
  const c = Z.canvas;
  const host = Z.host;
  if (!c || c.hidden || !host) return;
  const p = current();
  const ctx = c.getContext('2d');
  const W = c.width;
  const H = c.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0d1420';
  ctx.fillRect(0, 0, W, H);
  if (!p?.rig) return;
  const others = (Z.others || []).filter((o) => Z.lineup?.has(o.id) && o.id !== p.id && o.rig?.views);
  const everyone = [p, ...others];
  const tallest = Math.max(2.2, ...everyone.map((q) => q.size?.height || 2.2), ...(Z.props.has('door') ? [2.45] : []));
  const groundY = H * 0.9;
  const left = 70;
  // canvas px per world unit (metre): fit the tallest vertically and everyone horizontally
  const shown = studio.assets.props.filter((pr) => Z.props.has(pr.kind));
  const widthUnits = everyone.reduce((a, q) => a + Math.max(0.5, q.size?.footprint || 1), 0) + shown.reduce((a, pr) => a + pr.size[0], 0);
  const gaps = 40 + (everyone.length + shown.length) * 28 + 90;
  const ppu = Math.min((groundY - H * 0.06) / (tallest * 1.08), (W - left - gaps) / Math.max(0.5, widthUnits));
  // ruler: a tick every 6″, a label every foot
  ctx.strokeStyle = '#334155';
  ctx.fillStyle = '#94a3b8';
  ctx.font = `${Math.max(11, Math.round(H / 60))}px sans-serif`;
  const maxFt = Math.ceil((tallest * 1.08) / UNITS_PER_FOOT);
  for (let half = 0; half <= maxFt * 2; half++) {
    const y = groundY - half * 0.5 * UNITS_PER_FOOT * ppu;
    const major = half % 2 === 0;
    ctx.beginPath();
    ctx.moveTo(left - (major ? 18 : 9), y);
    ctx.lineTo(major ? W - 10 : left, y);
    ctx.globalAlpha = major ? 0.35 : 1;
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (major) ctx.fillText(`${half / 2}′`, 8, y + 4);
  }
  ctx.strokeStyle = '#64748b';
  ctx.beginPath();
  ctx.moveTo(left, groundY);
  ctx.lineTo(W - 10, groundY);
  ctx.stroke();
  // figures left → right
  let x = left + 40;
  Z.layout = null;
  const drawOne = (q, mine) => {
    const rigH = q.rig.height || 550;
    const units = q.size?.height || 2.2;
    const sf = (units * ppu) / rigH;
    const halfW = Math.max(40, Math.max(0.25, (q.size?.footprint || 1) / 2) * ppu);
    const cx = x + halfW;
    renderPuppetFrame(ctx, restFrameFor(q), { puppet: q, clear: false, cx, groundY, scaleFactor: sf, garments: garmentsFor(q, mine ? host.garments : []), faceSets: studio.assets.faceSets, hiddenLayers: mine ? studio.hiddenLayers : null });
    const st = statureOf(q);
    const crownY = groundY - crownOf(q.rig) * sf;
    ctx.fillStyle = mine ? '#e2e8f0' : '#94a3b8';
    ctx.textAlign = 'center';
    ctx.fillText(q.name || q.id, cx, groundY + 18);
    ctx.fillText(formatStature(st.height) + (st.derived ? '*' : ''), cx, groundY + 34);
    ctx.textAlign = 'left';
    // height marker at the crown
    ctx.strokeStyle = mine ? '#f97316' : 'rgba(148,163,184,0.6)';
    ctx.setLineDash(mine ? [8, 5] : [3, 4]);
    ctx.lineWidth = mine ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(cx - halfW - 10, crownY);
    ctx.lineTo(cx + halfW + 10, crownY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    if (mine) {
      Z.crownY = crownY;
      Z.layout = { cx, halfW, sf, groundY };
      ctx.fillStyle = '#f97316';
      ctx.fillText('top of head', cx + halfW + 14, crownY - 6);
    }
    x = cx + halfW + 28;
  };
  drawOne(p, true);
  for (const o of others) drawOne(o, false);
  for (const pr of studio.assets.props) {
    if (!Z.props.has(pr.kind)) continue;
    const w = pr.size[0] * ppu;
    drawProp(ctx, pr, 0, { x: x + w / 2, groundY, pxPerUnit: ppu });
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'center';
    ctx.fillText(pr.name, x + w / 2, groundY + 18);
    ctx.textAlign = 'left';
    x += w + 28;
  }
}

function bindCanvas(c) {
  if (c.__sizeBound) return;
  c.__sizeBound = true;
  const pos = (e) => {
    const b = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    return { x: (e.clientX - b.left) * dpr, y: (e.clientY - b.top) * dpr };
  };
  c.addEventListener('pointerdown', (e) => {
    if (!Z.host?.editable || Z.crownY == null || !Z.layout) return;
    const p = pos(e);
    if (Math.abs(p.y - Z.crownY) > 10 * (window.devicePixelRatio || 1) || Math.abs(p.x - Z.layout.cx) > Z.layout.halfW + 40) return;
    Z.drag = { start: p.y };
    c.setPointerCapture(e.pointerId);
  });
  c.addEventListener('pointermove', (e) => {
    const p = pos(e);
    if (!Z.drag) {
      c.style.cursor = Z.crownY != null && Math.abs(p.y - Z.crownY) < 10 ? 'ns-resize' : 'default';
      return;
    }
    const L = Z.layout;
    const pup = Z.host.puppet;
    const crown = Math.max(20, Math.min((pup.rig.height || 550) * 1.2, (L.groundY - p.y) / L.sf));
    // keep the height: only where it is measured to changes
    Z.draft = { ...(Z.draft || {}), crown: Math.round(crown), height: statureOf(current()).height };
    draw();
  });
  const end = () => {
    if (!Z.drag) return;
    Z.drag = null;
    if (Z.draft?.crown) commit({ crown: Z.draft.crown, height: Z.draft.height });
  };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
  new ResizeObserver(() => {
    if (!c.hidden && Z.host) {
      sectionCanvas(Z.host, 'sizeCanvas');
      draw();
    }
  }).observe(Z.host.dom.viewport);
}

export const _test = { current, statureFromInches };
