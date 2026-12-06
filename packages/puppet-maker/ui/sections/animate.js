// Animations section: play every animation on the current puppet and edit clips pose-to-pose
// with stops & holds (docs/puppets/animation-clips.md, docs/puppets/animation-set.md).
//  left    — the ideal animation set (what this puppet plays per slot) + custom clips
//  centre  — live preview (prop, held item, onion skin); drag handles to pose the selected stop
//  bottom  — timeline: move (hatched) + hold (solid) per stop, markers, playhead
//  right   — clip settings, the selected stop's channels, markers, save
import { renderPuppetFrame, preloadPuppet, preloadExtras, whenLoaded, loadImg } from '../renderer.js';
import { Player, clipFrameAt, artFacing } from '../playback.js';
import { drawProp, preloadProp, propPlacement } from '../props.js';
import { clipTiming, resolveStops, validateClip, EASES, LIMBS, ARMS, DEPTHS, markerTime } from '../../src/engine/clips.ts';
import { resolveSlot } from '../../src/engine/animationSet.ts';
import { FACE_EXPRESSIONS } from '../../src/engine/face.ts';
import { sectionCanvas } from './index.js';
import { studio, garmentsFor, loadAssets } from '../app.js';

const MARKER_TYPES = ['contact', 'sfx', 'vfx', 'grab', 'release', 'prop', 'event'];
const MARKER_COLOR = { contact: '#f87171', sfx: '#38bdf8', vfx: '#facc15', grab: '#34d399', release: '#fb923c', prop: '#a78bfa', event: '#e5e7eb' };
const CATEGORY_ORDER = ['core', 'emote', 'interact', 'item', 'combat'];

const A = {
  host: null,
  canvas: null,
  sel: null, // { kind: 'clip' | 'preset', id, slot? }
  draft: null, // editable copy of the selected clip
  dirty: false,
  isNew: false,
  stop: 0,
  marker: null,
  playing: true,
  t: 0,
  speed: 1,
  view: 'auto',
  item: 'auto',
  onion: true,
  handles: true,
  player: null,
  playerKey: '',
  last: 0,
  raf: 0,
  physics: {},
  info: null,
  drag: null,
  errors: [],
};

// ---------------------------------------------------------------------------
// data helpers
// ---------------------------------------------------------------------------

function clipById(id) {
  return studio.assets.clips.find((c) => c.id === id) || null;
}

function currentClip() {
  if (A.sel?.kind !== 'clip') return null;
  return A.draft || clipById(A.sel.id);
}

function currentPreset() {
  return A.sel?.kind === 'preset' ? studio.assets.presets.find((p) => p.id === A.sel.id) : null;
}

function heldItemFor(clip) {
  if (A.item === 'none') return null;
  const items = studio.assets.heldItems || [];
  if (A.item !== 'auto') return items.find((i) => i.id === A.item) || studio.assets.items.find((i) => i.id === A.item) || null;
  if (clip?.requires?.item) return items.find((i) => i.grip === clip.requires.item) || items[0] || null;
  return null;
}

function propFor(clip) {
  const kind = clip?.requires?.prop;
  return kind ? studio.assets.props.find((p) => p.kind === kind) || null : null;
}

function ensureDraft() {
  if (A.draft) return A.draft;
  const c = clipById(A.sel.id);
  A.draft = JSON.parse(JSON.stringify(c));
  delete A.draft.origin;
  return A.draft;
}

function markDirty() {
  A.dirty = true;
  A.errors = validateClip(A.draft);
  A.playerKey = '';
}

function select(sel) {
  if (A.dirty && !confirm('Discard the unsaved changes to this clip?')) return;
  A.sel = sel;
  A.draft = null;
  A.dirty = false;
  A.isNew = false;
  A.stop = 0;
  A.marker = null;
  A.t = 0;
  A.playing = true;
  A.playerKey = '';
  sessionStorage.setItem('puppetMaker.animSel', JSON.stringify(sel));
  A.host.rerender();
}

// ---------------------------------------------------------------------------
// section lifecycle
// ---------------------------------------------------------------------------

export async function enter(host) {
  A.host = host;
  const p = host.puppet;
  if (!A.sel) {
    try {
      A.sel = JSON.parse(sessionStorage.getItem('puppetMaker.animSel') || 'null');
    } catch {
      A.sel = null;
    }
    if (!A.sel || (A.sel.kind === 'clip' && !clipById(A.sel.id))) A.sel = { kind: 'clip', id: 'idle', slot: 'idle' };
  }
  if (!p) return;
  const imgs = [...preloadPuppet(p, ''), ...preloadExtras(garmentsFor(p, host.garments), p.features, studio.assets.faceSets)];
  for (const prop of studio.assets.props) imgs.push(...preloadProp(prop));
  for (const it of studio.assets.heldItems || []) for (const v of Object.values(it.held?.views || {})) imgs.push(loadImg(v.sprite + '.png'));
  await whenLoaded(imgs);
}

export function leave() {
  if (A.canvas) A.canvas.hidden = true;
  cancelAnimationFrame(A.raf);
  A.raf = 0;
}

export function render(host) {
  A.host = host;
  const p = host.puppet;
  if (!p?.rig) {
    host.dom.controls.append(host.ui.el('p', { class: 'small muted', text: 'Animations play on the built puppet — finish the cut first.' }));
    return;
  }
  renderList(host);
  renderToolbar(host);
  renderTimeline(host);
  renderInspector(host);
  A.canvas = sectionCanvas(host, 'animCanvas');
  bindCanvas(A.canvas);
  if (!A.raf) {
    A.last = 0;
    A.raf = requestAnimationFrame(tick);
  }
}

// ---------------------------------------------------------------------------
// left: animation set + clips
// ---------------------------------------------------------------------------

function renderList(host) {
  const { el, card } = host.ui;
  const p = host.puppet;
  const set = studio.assets.animationSet;
  const clips = studio.assets.clips;
  const list = el('div', { class: 'clip-list' });
  const groups = {};
  for (const s of set.slots) (groups[s.category] ||= []).push(s);
  for (const cat of [...CATEGORY_ORDER, ...Object.keys(groups).filter((c) => !CATEGORY_ORDER.includes(c))]) {
    if (!groups[cat]) continue;
    list.append(el('div', { class: 'clip-group', text: cat }));
    for (const s of groups[cat]) {
      const r = resolveSlot(p, set, clips, s.id);
      const st = !r.plays ? 'missing' : r.via === 'fallback' ? 'fallback' : r.via === 'puppet' ? 'own' : 'default';
      const color = { missing: '#f87171', fallback: '#fbbf24', own: '#a855f7', default: '#34d399' }[st];
      const on = A.sel?.slot === s.id;
      const row = el('div', { class: 'clip-row' + (on ? ' sel' : ''), title: `${s.description}\n\nWhy: ${s.why}` }, [
        el('span', { html: `<span class="status-dot" style="background:${color}"></span>${s.name}${s.required ? '' : ' <span class="muted">·</span>'}` }),
        el('span', { class: 'st muted', text: r.plays ? (r.source === 'procedural' ? 'procedural' : r.plays) : 'missing' }),
      ]);
      row.addEventListener('click', () => select(r.plays ? { kind: r.source === 'procedural' ? 'preset' : 'clip', id: r.plays, slot: s.id } : { kind: 'clip', id: s.default, slot: s.id }));
      list.append(row);
    }
  }
  const inSet = new Set(set.slots.map((s) => s.default));
  const extra = clips.filter((c) => !inSet.has(c.id));
  if (extra.length) {
    list.append(el('div', { class: 'clip-group', text: 'other clips' }));
    for (const c of extra) {
      const row = el('div', { class: 'clip-row' + (A.sel?.kind === 'clip' && A.sel.id === c.id && !A.sel.slot ? ' sel' : '') }, [
        el('span', { text: c.name }),
        el('span', { class: 'st muted', text: c.origin === 'playground' ? 'playground' : 'master' }),
      ]);
      row.addEventListener('click', () => select({ kind: 'clip', id: c.id }));
      list.append(row);
    }
  }
  host.dom.controls.append(
    el('div', { class: 'small muted', html: '<span class="status-dot" style="background:#34d399"></span>library default <span class="status-dot" style="background:#a855f7"></span>this puppet’s pick <span class="status-dot" style="background:#fbbf24"></span>fallback <span class="status-dot" style="background:#f87171"></span>missing' }),
    list,
    el('div', { class: 'btnrow' }, [
      el('button', { class: 'ghost small', text: '+ New clip', onclick: () => newClip(false) }),
      currentClip() ? el('button', { class: 'ghost small', text: '⧉ Duplicate', onclick: () => newClip(true) }) : null,
    ])
  );
}

function newClip(duplicate) {
  const base = duplicate ? currentClip() : null;
  const suggested = base ? `${base.id}_copy` : 'my_clip';
  const id = prompt('Id of the new clip (lowercase letters, digits and _):', suggested);
  if (!id) return;
  if (!/^[a-z][a-z0-9_]*$/.test(id)) return A.host.toast('Use lowercase letters, digits and _ (starting with a letter).', 'bad');
  if (clipById(id)) return A.host.toast(`A clip "${id}" already exists.`, 'bad');
  const clip = base
    ? { ...JSON.parse(JSON.stringify(base)), id, name: base.name + ' (copy)' }
    : { id, name: id.replace(/_/g, ' '), category: 'emote', loop: false, view: 'front', idle: 1, grounded: true, stops: [{ move: 0, hold: 0.3, ease: 'easeInOut', pose: {} }, { move: 0.4, hold: 0.3, ease: 'easeInOut', pose: { arm_r: [60, 30, 0] } }], markers: [] };
  delete clip.origin;
  A.sel = { kind: 'clip', id };
  A.draft = clip;
  A.isNew = true;
  A.stop = 0;
  markDirty();
  A.host.rerender();
}

// ---------------------------------------------------------------------------
// toolbar
// ---------------------------------------------------------------------------

function renderToolbar(host) {
  const { el, seg } = host.ui;
  const clip = currentClip();
  const items = studio.assets.heldItems || [];
  const itemSel = el('select', { title: 'Held item in the preview' });
  itemSel.add(new Option('Item: auto', 'auto'));
  itemSel.add(new Option('No item', 'none'));
  for (const it of items) itemSel.add(new Option(it.name, it.id));
  for (const it of studio.assets.items) if (it.held) itemSel.add(new Option(it.name, it.id));
  itemSel.value = A.item;
  itemSel.onchange = () => {
    A.item = itemSel.value;
    A.playerKey = '';
  };
  host.dom.toolbar.append(
    el('button', { class: 'ghost small', text: A.playing ? '⏸ Pause' : '▶ Play', onclick: () => { A.playing = !A.playing; A.host.rerender(); } }),
    el('button', { class: 'ghost small', text: '⏮', title: 'Back to the start', onclick: () => { A.t = 0; A.playerKey = ''; } }),
    seg(null, [[0.25, '¼×'], [0.5, '½×'], [1, '1×']], A.speed, (v) => { A.speed = v; A.host.rerender(); }),
    seg(null, [['auto', 'Auto'], ['front', 'Front'], ['back', 'Back']], A.view, (v) => { A.view = v; A.playerKey = ''; A.host.rerender(); }),
    itemSel,
    clip ? el('button', { class: 'ghost small' + (A.onion ? ' on' : ''), text: 'Onion skin', title: 'Ghost the previous and next stops', onclick: () => { A.onion = !A.onion; A.host.rerender(); } }) : null,
    clip ? el('button', { class: 'ghost small' + (A.handles ? ' on' : ''), text: 'Pose handles', title: 'Drag joints to pose the selected stop (pauses playback)', onclick: () => { A.handles = !A.handles; A.host.rerender(); } }) : null,
    el('span', { class: 'grow' }),
    el('span', { class: 'small muted', id: 'animTime' })
  );
}

// ---------------------------------------------------------------------------
// timeline (strip)
// ---------------------------------------------------------------------------

function renderTimeline(host) {
  const { el } = host.ui;
  const clip = currentClip();
  const strip = host.dom.strip;
  if (!clip) {
    const pr = currentPreset();
    strip.append(el('div', { class: 'small muted', style: 'padding:8px', text: pr ? `${pr.name} is procedural (generated by the gait / state machine) — it has no stops to edit. Its timing adapts to each body.` : '' }));
    return;
  }
  const timing = clipTiming(clip);
  const wrap = el('div', { class: 'timeline' });
  const sel = clip.stops[A.stop];
  const easeSel = el('select', { title: 'Easing of the move into this stop' });
  for (const e of EASES) easeSel.add(new Option(e, e));
  easeSel.value = sel?.ease || 'easeInOut';
  easeSel.onchange = () => {
    ensureDraft().stops[A.stop].ease = easeSel.value;
    markDirty();
    A.host.rerender();
  };
  wrap.append(el('div', { class: 'tl-head' }, [
    el('b', { text: `${clip.stops.length} stops · ${timing.duration.toFixed(2)} s${clip.loop ? ' · loops' : ''}` }),
    el('span', { class: 'muted', text: 'hatched = move (eased) · solid = hold · drag a block’s right edge to retime · click a stop to pose it' }),
    el('span', { class: 'grow' }),
    el('button', { class: 'ghost small', text: '+ Stop', title: 'Add a stop after the selected one (copies its pose)', onclick: () => addStop() }),
    el('button', { class: 'ghost small', text: '🗑 Stop', disabled: clip.stops.length <= 1, onclick: () => deleteStop() }),
    el('span', { class: 'small muted', text: 'ease' }),
    easeSel,
    el('button', { class: 'ghost small', text: '+ Marker', onclick: () => addMarker() }),
  ]));
  const track = el('div', { class: 'tl-track' });
  wrap.append(track);
  strip.append(wrap);
  requestAnimationFrame(() => layoutTrack(track, clip));
}

function layoutTrack(track, clip) {
  const W = track.clientWidth || 800;
  const timing = clipTiming(clip);
  const pxs = (W - 20) / Math.max(0.5, timing.duration);
  track.innerHTML = '';
  track.__pxs = pxs;
  clip.stops.forEach((s, i) => {
    const moveStart = clip.loop && i === 0 ? 0 : timing.arrive[i] - (s.move || 0);
    const moveW = clip.loop && i === 0 ? 0 : (s.move || 0) * pxs;
    const holdW = Math.max(6, (s.hold || 0) * pxs);
    const box = document.createElement('div');
    box.className = 'tl-stop' + (i === A.stop ? ' sel' : '');
    box.style.left = 10 + moveStart * pxs + 'px';
    const mv = document.createElement('div');
    mv.className = 'tl-move';
    mv.style.width = moveW + 'px';
    const hd = document.createElement('div');
    hd.className = 'tl-hold';
    hd.style.width = holdW + 'px';
    hd.textContent = s.label || `#${i + 1}`;
    const key = document.createElement('div');
    key.className = 'tl-key';
    hd.append(key);
    const moveHandle = document.createElement('div');
    moveHandle.className = 'tl-handle';
    moveHandle.title = 'Drag: move time (how long it takes to reach this pose)';
    mv.style.position = 'relative';
    mv.append(moveHandle);
    const holdHandle = document.createElement('div');
    holdHandle.className = 'tl-handle';
    holdHandle.title = 'Drag: hold time';
    hd.append(holdHandle);
    box.append(mv, hd);
    box.addEventListener('click', (e) => {
      if (e.target.classList.contains('tl-handle')) return;
      A.stop = i;
      A.marker = null;
      A.playing = false;
      A.t = clipTiming(currentClip()).arrive[i];
      A.host.rerender();
    });
    const dragEdge = (field, handle) => {
      handle.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        handle.setPointerCapture(e.pointerId);
        const startX = e.clientX;
        const start = (currentClip().stops[i][field] || 0);
        const move = (ev) => {
          const d = ensureDraft();
          d.stops[i][field] = Math.max(0, Math.round((start + (ev.clientX - startX) / pxs) * 100) / 100);
          markDirty();
          layoutTrack(track, d);
        };
        const up = () => {
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
          A.host.rerender();
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
      });
    };
    if (moveW > 0) dragEdge('move', moveHandle);
    dragEdge('hold', holdHandle);
    track.append(box);
  });
  (clip.markers || []).forEach((m, k) => {
    const t = markerTime(clip, m, timing);
    const d = document.createElement('div');
    d.className = 'tl-marker';
    d.style.left = 10 + t * pxs + 'px';
    d.style.background = MARKER_COLOR[m.type] || '#fff';
    d.title = `${m.type}${m.value ? ': ' + m.value : ''} (stop ${m.stop + 1} + ${(m.offset || 0).toFixed(2)} s)`;
    d.textContent = m.type[0].toUpperCase();
    d.style.cursor = 'pointer';
    d.onclick = () => {
      A.marker = k;
      A.host.rerender();
    };
    track.append(d);
  });
  const ruler = document.createElement('div');
  ruler.className = 'tl-ruler';
  for (let s = 0; s <= timing.duration + 1e-6; s += timing.duration > 4 ? 1 : 0.25) {
    const tick = document.createElement('span');
    tick.style.cssText = `position:absolute;left:${10 + s * pxs}px`;
    tick.textContent = s.toFixed(2);
    ruler.append(tick);
  }
  track.append(ruler);
  const ph = document.createElement('div');
  ph.className = 'tl-playhead';
  ph.id = 'tlPlayhead';
  track.append(ph);
  track.onpointerdown = (e) => {
    if (e.target !== track && e.target !== ruler) return;
    const r = track.getBoundingClientRect();
    A.t = Math.max(0, (e.clientX - r.left - 10) / pxs);
    A.playing = false;
    A.playerKey = '';
  };
}

function addStop() {
  const d = ensureDraft();
  const i = Math.min(A.stop, d.stops.length - 1);
  const full = resolveStops(d)[i];
  const pose = { ...JSON.parse(JSON.stringify(d.stops[i].pose || {})) };
  // copy the full resolved pose so the new stop starts exactly where the old one is
  Object.assign(pose, { body: { ...full.body }, torso: full.torso, head: full.head, arm_l: full.arm_l, arm_r: full.arm_r, leg_l: full.leg_l, leg_r: full.leg_r, item: full.item, prop: full.prop });
  d.stops.splice(i + 1, 0, { move: 0.3, hold: 0.2, ease: 'easeInOut', pose });
  for (const m of d.markers || []) if (m.stop > i) m.stop++;
  A.stop = i + 1;
  markDirty();
  A.playing = false;
  A.t = clipTiming(d).arrive[A.stop];
  A.host.rerender();
}

function deleteStop() {
  const d = ensureDraft();
  if (d.stops.length <= 1) return;
  d.stops.splice(A.stop, 1);
  d.markers = (d.markers || []).filter((m) => m.stop !== A.stop).map((m) => (m.stop > A.stop ? { ...m, stop: m.stop - 1 } : m));
  A.stop = Math.max(0, A.stop - 1);
  markDirty();
  A.host.rerender();
}

function addMarker() {
  const d = ensureDraft();
  (d.markers ||= []).push({ stop: A.stop, type: 'contact' });
  A.marker = d.markers.length - 1;
  markDirty();
  A.host.rerender();
}

// ---------------------------------------------------------------------------
// inspector
// ---------------------------------------------------------------------------

function numInput(value, placeholder, onChange, step = 1) {
  const i = document.createElement('input');
  i.type = 'number';
  i.step = String(step);
  if (value !== undefined && value !== null) i.value = String(Math.round(value * 100) / 100);
  else if (placeholder !== undefined) i.placeholder = String(Math.round(placeholder * 100) / 100);
  i.addEventListener('change', () => onChange(i.value === '' ? undefined : Number(i.value)));
  return i;
}

const DEPTH_LABEL = { auto: 'auto', rig: 'as rigged', front: 'in front', face: 'over face', back: 'behind' };
const LIMB_LABEL = { arm_l: 'Arm L', arm_r: 'Arm R', leg_l: 'Leg L', leg_r: 'Leg R' };

/** Four depth selects (arms, legs). `carried` = the resolved value shown when a stop leaves it empty. */
function depthGrid(el, explicit, carried, onPick) {
  const grid = el('div', { class: 'chan-grid', style: 'grid-template-columns:70px 1fr 70px 1fr' });
  for (const l of LIMBS) {
    const sel = el('select');
    sel.add(new Option(carried ? `(${DEPTH_LABEL[carried[l]] || carried[l]})` : '(auto)', ''));
    for (const d of DEPTHS) sel.add(new Option(DEPTH_LABEL[d], d));
    sel.value = explicit[l] || '';
    sel.onchange = () => onPick(l, sel.value || null);
    grid.append(el('span', { class: 'lbl', text: LIMB_LABEL[l] }), sel);
  }
  return grid;
}

/** Reach targets of the selected stop: weight + [forward, up] world units from the anchor. */
function reachGrid(el, s, full, setPose) {
  const grid = el('div', { class: 'chan-grid', style: 'grid-template-columns:70px 1fr 1fr 1fr' }, [el('span'), el('span', { class: 'hdr', text: 'weight' }), el('span', { class: 'hdr', text: 'fwd (u)' }), el('span', { class: 'hdr', text: 'up (u)' })]);
  for (const a of ARMS) {
    const ex = s.pose?.reach?.[a];
    const cur = full.reach[a];
    grid.append(el('span', { class: 'lbl', text: 'Reach ' + LIMB_LABEL[a].slice(4), title: 'Hand target: the arm bends (IK) so the hand lands there' }));
    [2, 0, 1].forEach((k) => {
      grid.append(numInput(ex ? ex[k] : undefined, cur[k], (v) => setPose((po) => {
        po.reach = { ...(po.reach || {}) };
        const arr = po.reach[a] ? [...po.reach[a]] : [...cur];
        arr[k] = k === 2 ? Math.max(0, Math.min(1, v ?? 0)) : v ?? 0;
        po.reach[a] = arr;
      }), k === 2 ? 0.1 : 0.02));
    });
  }
  return el('div', {}, [
    el('div', { class: 'small muted', text: 'Hand targets (world units from the prop handle / the ground). Weight 1 = the hand lands exactly there on every puppet, whatever its size; drag the red target on the canvas.' }),
    grid,
  ]);
}

function renderInspector(host) {
  const { el, card, kv, notesList, seg, slider } = host.ui;
  const add = (...n) => host.dom.inspector.append(...n.filter(Boolean));
  const p = host.puppet;
  const clip = currentClip();
  const slot = A.sel?.slot ? studio.assets.animationSet.slots.find((s) => s.id === A.sel.slot) : null;

  if (slot) {
    const choose = el('select');
    choose.add(new Option(`library default (${slot.default})`, ''));
    for (const c of studio.assets.clips) choose.add(new Option(`${c.name} (${c.id})`, c.id));
    choose.value = p.animations?.[slot.id] || '';
    choose.disabled = !host.editable;
    choose.onchange = () => {
      const next = { ...(p.animations || {}) };
      if (choose.value) next[slot.id] = choose.value;
      else delete next[slot.id];
      host.patchMeta({ animations: Object.keys(next).length ? next : null });
    };
    add(card(`Slot: ${slot.name}`, [
      el('div', { class: 'small', text: slot.description }),
      el('div', { class: 'small muted', html: `<b>Why:</b> ${slot.why}` }),
      kv([
        ['Source', slot.source],
        ['Loops', slot.loop ? 'yes' : 'no'],
        ['View', slot.view || 'front'],
        ['Needs', [slot.requires?.item && `item: ${slot.requires.item}`, slot.requires?.prop && `prop: ${slot.requires.prop}`].filter(Boolean).join(', ') || '—'],
        ['Markers', (slot.markers || []).join(', ') || '—'],
        ['Fallback', slot.fallback || '—'],
      ]),
      slot.source === 'clip' ? el('label', { class: 'field' }, ['This puppet plays', choose]) : null,
    ]));
  }
  if (!clip) return;

  const d = clip;
  const editable = true;
  // clip settings
  const name = el('input', { value: d.name });
  name.onchange = () => { ensureDraft().name = name.value; markDirty(); host.rerender(); };
  const cat = el('select');
  for (const c of CATEGORY_ORDER) cat.add(new Option(c, c));
  cat.value = d.category;
  cat.onchange = () => { ensureDraft().category = cat.value; markDirty(); };
  const itemReq = el('select');
  for (const [v, t] of [['', 'no item'], ['any', 'any item'], ['one_hand_blade', 'one-hand blade']]) itemReq.add(new Option(t, v));
  itemReq.value = d.requires?.item || '';
  itemReq.onchange = () => { const x = ensureDraft(); x.requires = { ...(x.requires || {}) }; if (itemReq.value) x.requires.item = itemReq.value; else delete x.requires.item; markDirty(); host.rerender(); };
  const propReq = el('select');
  for (const [v, t] of [['', 'no prop'], ...studio.assets.props.map((pp) => [pp.kind, pp.name])]) propReq.add(new Option(t, v));
  propReq.value = d.requires?.prop || '';
  propReq.onchange = () => { const x = ensureDraft(); x.requires = { ...(x.requires || {}) }; if (propReq.value) x.requires.prop = propReq.value; else delete x.requires.prop; markDirty(); host.rerender(); };
  add(card(`Clip: ${d.name}${A.dirty ? ' •' : ''}`, [
    el('label', { class: 'field' }, ['Name', name]),
    kv([['Id', d.id], ['Origin', A.isNew ? 'new (unsaved)' : (clipById(d.id)?.origin || 'master')]]),
    el('label', { class: 'field' }, ['Category', cat]),
    seg('Plays', [['loop', 'Loops'], ['once', 'Once']], d.loop ? 'loop' : 'once', (v) => { ensureDraft().loop = v === 'loop'; markDirty(); host.rerender(); }),
    seg('Authored for', [['front', 'Front'], ['back', 'Back'], ['any', 'Any']], d.view || 'front', (v) => { ensureDraft().view = v; markDirty(); host.rerender(); }),
    slider('Idle breathing under it', { min: 0, max: 1, step: 0.05, value: d.idle ?? 1, fmt: (v) => Math.round(v * 100) + '%', onChange: (v) => { ensureDraft().idle = v; markDirty(); } }),
    el('label', { class: 'check' }, [el('input', { type: 'checkbox', checked: d.grounded !== false, onchange: (e) => { ensureDraft().grounded = e.target.checked; markDirty(); } }), 'Keep feet on the ground (body.y lifts it)']),
    el('label', { class: 'field' }, ['Needs item', itemReq]),
    d.requires?.item ? seg('Item at start', [['held', 'In hand'], ['hidden', 'Hidden']], d.itemStart || 'held', (v) => { ensureDraft().itemStart = v; markDirty(); }) : null,
    el('label', { class: 'field' }, ['Needs prop', propReq]),
    slider('Overlap (hand trails shoulder)', { min: 0, max: 0.5, step: 0.01, value: d.overlap ?? 0, fmt: (v) => Math.round(v * 100) + '%', hint: 'Joints further down a limb start later and catch up — the hand-animated "successive breaking of joints". Every joint still arrives on the stop.', onChange: (v) => { const x = ensureDraft(); if (v) x.overlap = v; else delete x.overlap; markDirty(); } }),
    el('div', { class: 'small muted', text: 'Limb depth for the whole clip (stops can change it): auto = from the pose (an arm raised or bent forward comes in front of the chest).' }),
    depthGrid(el, d.depth || {}, null, (l, v) => { const x = ensureDraft(); x.depth = { ...(x.depth || {}) }; if (v) x.depth[l] = v; else delete x.depth[l]; if (!Object.keys(x.depth).length) delete x.depth; markDirty(); host.rerender(); }),
    seg('Reach targets from', [['', 'Auto'], ['handle', 'Prop handle'], ['prop', 'Prop'], ['ground', 'Ground'], ['head', 'Head']], d.reachAnchor || '', (v) => { const x = ensureDraft(); if (v) x.reachAnchor = v; else delete x.reachAnchor; markDirty(); host.rerender(); }, 'Where hand targets are measured from (auto: the prop handle when the clip has a prop, else the ground under the character).'),
  ]));

  // selected stop
  const s = d.stops[A.stop];
  if (s) {
    const full = resolveStops(d)[A.stop];
    const setPose = (fn) => { const x = ensureDraft(); x.stops[A.stop].pose = x.stops[A.stop].pose || {}; fn(x.stops[A.stop].pose); markDirty(); host.rerender(); };
    const face = el('select');
    face.add(new Option('(unchanged)', ''));
    for (const e of [...FACE_EXPRESSIONS, 'menace', 'worried', 'hurt_big', 'ko']) face.add(new Option(e, e));
    face.value = s.pose?.face || '';
    face.onchange = () => setPose((po) => { if (face.value) po.face = face.value; else delete po.face; });
    const label = el('input', { value: s.label || '', placeholder: `stop ${A.stop + 1}` });
    label.onchange = () => { const x = ensureDraft(); if (label.value) x.stops[A.stop].label = label.value; else delete x.stops[A.stop].label; markDirty(); host.rerender(); };
    const grid = el('div', { class: 'chan-grid' }, [el('span'), el('span', { class: 'hdr', text: '1' }), el('span', { class: 'hdr', text: '2' }), el('span', { class: 'hdr', text: '3' })]);
    const limbNames = { arm_l: ['Arm L', 'shoulder', 'elbow', 'wrist'], arm_r: ['Arm R', 'shoulder', 'elbow', 'wrist'], leg_l: ['Leg L', 'hip', 'knee', 'ankle'], leg_r: ['Leg R', 'hip', 'knee', 'ankle'] };
    for (const l of LIMBS) {
      const explicit = s.pose?.[l];
      grid.append(el('span', { class: 'lbl', text: limbNames[l][0], title: limbNames[l].slice(1).join(' · ') }));
      for (let k = 0; k < 3; k++) {
        grid.append(numInput(explicit ? explicit[k] : undefined, full[l][k], (v) => setPose((po) => {
          const arr = po[l] ? [...po[l]] : [...full[l]];
          arr[k] = v ?? 0;
          po[l] = arr;
        })));
      }
    }
    const single = (labelText, key, sub, step = 1) => {
      const cur = sub ? s.pose?.body?.[sub] : s.pose?.[key];
      const ph = sub ? full.body[sub] : full[key];
      return [el('span', { class: 'lbl', text: labelText }), numInput(cur, ph, (v) => setPose((po) => {
        if (sub) {
          po.body = { ...(po.body || {}) };
          if (v === undefined) delete po.body[sub];
          else po.body[sub] = v;
        } else if (v === undefined) delete po[key];
        else po[key] = v;
      }), step)];
    };
    const singles = el('div', { class: 'chan-grid', style: 'grid-template-columns:70px 1fr 70px 1fr' }, [
      ...single('Torso', 'torso'), ...single('Head', 'head'),
      ...single('Body x', null, 'x'), ...single('Body y', null, 'y'),
      ...single('Body rot', null, 'rot'), ...single('Item', 'item'),
      ...single('Prop 0–1', 'prop', null, 0.05),
    ]);
    add(card(`Stop ${A.stop + 1}${s.label ? ' — ' + s.label : ''}`, [
      el('label', { class: 'field' }, ['Label', label]),
      el('div', { class: 'chan-grid', style: 'grid-template-columns:70px 1fr 70px 1fr' }, [
        el('span', { class: 'lbl', text: 'Move (s)' }), numInput(s.move, 0, (v) => { ensureDraft().stops[A.stop].move = Math.max(0, v ?? 0); markDirty(); host.rerender(); }, 0.05),
        el('span', { class: 'lbl', text: 'Hold (s)' }), numInput(s.hold, 0, (v) => { ensureDraft().stops[A.stop].hold = Math.max(0, v ?? 0); markDirty(); host.rerender(); }, 0.05),
        el('span', { class: 'lbl', text: 'Drift' }), numInput(s.drift, 0, (v) => { const x = ensureDraft(); if (v) x.stops[A.stop].drift = Math.min(0.5, Math.max(0, v)); else delete x.stops[A.stop].drift; markDirty(); }, 0.05),
      ]),
      el('label', { class: 'field' }, ['Expression from here', face]),
      el('span', { class: 'small muted', text: 'Angles in degrees: + raises a limb forward / bends a joint / leans and nods forward. Empty = carried over from the previous stop (shown greyed).' }),
      grid,
      singles,
      el('div', { class: 'small muted', text: 'Limb depth from this stop on (empty = carried over). In front = in front of the chest, over face = in front of the face too, behind = behind the back; the back view flips them.' }),
      depthGrid(el, s.pose?.depth || {}, full.depth, (l, v) => setPose((po) => { po.depth = { ...(po.depth || {}) }; if (v) po.depth[l] = v; else delete po.depth[l]; if (!Object.keys(po.depth).length) delete po.depth; })),
      reachGrid(el, s, full, setPose),
    ]));
  }

  // markers
  const ms = d.markers || [];
  if (ms.length) {
    const rows = ms.map((m, k) => {
      const type = el('select');
      for (const t of MARKER_TYPES) type.add(new Option(t, t));
      type.value = m.type;
      type.onchange = () => { ensureDraft().markers[k].type = type.value; markDirty(); host.rerender(); };
      const value = el('input', { value: m.value || '', placeholder: 'value (sfx id, event …)' });
      value.onchange = () => { const x = ensureDraft().markers[k]; if (value.value) x.value = value.value; else delete x.value; markDirty(); };
      const stopSel = el('select');
      d.stops.forEach((st, i) => stopSel.add(new Option(`stop ${i + 1}${st.label ? ' ' + st.label : ''}`, String(i))));
      stopSel.value = String(m.stop);
      stopSel.onchange = () => { ensureDraft().markers[k].stop = Number(stopSel.value); markDirty(); host.rerender(); };
      return el('div', { class: 'card', style: A.marker === k ? 'outline:1px solid var(--pg)' : '' }, [
        el('div', { class: 'btnrow' }, [type, stopSel, numInput(m.offset, 0, (v) => { const x = ensureDraft().markers[k]; if (v) x.offset = v; else delete x.offset; markDirty(); host.rerender(); }, 0.05),
          el('button', { class: 'ghost small danger', text: '✕', onclick: () => { ensureDraft().markers.splice(k, 1); markDirty(); host.rerender(); } })]),
        value,
      ]);
    });
    add(card('Markers (game sync points)', rows));
  }

  // save
  const master = clipById(d.id)?.origin === 'master';
  add(card('Save', [
    A.errors.length ? el('div', {}, A.errors.map((e) => el('div', { class: 'err', text: e }))) : null,
    el('div', { class: 'btnrow' }, [
      el('button', { class: 'pg', disabled: !A.dirty || A.errors.length > 0, text: master ? '💾 Save (playground override)' : '💾 Save clip', onclick: saveClip }),
      A.dirty ? el('button', { class: 'ghost', text: 'Revert', onclick: () => { A.draft = null; A.dirty = false; A.isNew = false; if (!clipById(A.sel.id)) A.sel = { kind: 'clip', id: 'idle', slot: 'idle' }; A.errors = []; A.playerKey = ''; host.rerender(); } }) : null,
      !A.dirty && clipById(d.id)?.origin === 'playground' ? el('button', { class: 'ghost danger', text: 'Delete', onclick: deleteClip }) : null,
    ]),
    el('span', { class: 'small muted', text: master ? 'Master clips are never edited: saving writes a playground copy with the same id, which the merged data uses instead.' : 'Clips are saved to data/playground/sprites/Animations/clips.json.' }),
  ]));
}

async function saveClip() {
  const d = A.draft;
  if (!d) return;
  const ok = await A.host.busy(async () => {
    const res = await fetch(`/api/clips/${d.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return true;
  });
  if (!ok) return;
  await loadAssets(true);
  A.draft = null;
  A.dirty = false;
  A.isNew = false;
  A.playerKey = '';
  A.host.toast(`Saved clip "${d.id}".`, 'ok');
  A.host.rerender();
}

async function deleteClip() {
  const id = A.sel?.id;
  if (!id || !confirm(`Delete the playground clip "${id}"?`)) return;
  const res = await fetch(`/api/clips/${id}`, { method: 'DELETE' });
  if (!res.ok) return A.host.toast((await res.json()).error, 'bad');
  await loadAssets(true);
  A.sel = { kind: 'clip', id: clipById(id) ? id : 'idle', slot: A.sel.slot };
  A.playerKey = '';
  A.host.rerender();
}

// ---------------------------------------------------------------------------
// canvas: playback, onion skin, pose handles
// ---------------------------------------------------------------------------

function tick(now) {
  A.raf = requestAnimationFrame(tick);
  const host = A.host;
  const c = A.canvas;
  if (!host || !c || c.hidden || !host.puppet?.rig) return;
  const dt = A.last ? Math.min(0.1, (now - A.last) / 1000) : 0;
  A.last = now;
  const clip = currentClip();
  const preset = currentPreset();
  const puppet = host.puppet;
  const key = `${clip ? JSON.stringify(clip) : preset?.id}|${A.view}|${puppet.rig.spriteRoot}`;
  if (key !== A.playerKey) {
    A.playerKey = key;
    A.player = clip ? new Player(puppet, { kind: 'clip', clip }, { view: A.view, prop: propFor(clip) }) : preset ? new Player(puppet, { kind: 'preset', preset }, { view: A.view }) : null;
    A.physics = {};
    if (A.player && A.t > 0) A.player.seek(A.t);
  }
  if (!A.player) return;
  let out;
  if (A.playing) {
    out = A.player.step(dt * A.speed);
    A.t = A.player.t;
  } else if (clip) {
    out = clipFrameAt(puppet, clip, A.t, { view: A.view, prop: propFor(clip) });
    out.sample = out.sample;
  } else {
    out = A.player.step(0);
  }
  drawScene(c, out, clip);
  const lbl = document.getElementById('animTime');
  if (lbl) lbl.textContent = `t = ${A.t.toFixed(2)} s${out.sample ? ` · stop ${out.sample.stop + 1} ${out.sample.phase}` : ''}`;
  const ph = document.getElementById('tlPlayhead');
  const track = ph?.parentElement;
  if (ph && clip && track?.__pxs) {
    const dur = clipTiming(clip).duration;
    const lt = clip.loop ? A.t % dur : Math.min(A.t, dur);
    ph.style.left = 10 + lt * track.__pxs + 'px';
  }
}

function drawScene(c, out, clip) {
  const host = A.host;
  const puppet = host.puppet;
  const ctx = c.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#090d14';
  ctx.fillRect(0, 0, c.width, c.height);
  const rigH = puppet.rig.height || 550;
  const sf = (c.height * 0.7) / rigH;
  const cx = c.width * (clip?.requires?.prop ? 0.42 : 0.5);
  const groundY = c.height * 0.9;
  ctx.strokeStyle = '#1e293b';
  ctx.beginPath();
  ctx.moveTo(0, groundY);
  ctx.lineTo(c.width, groundY);
  ctx.stroke();
  const garments = garmentsFor(puppet, host.garments);
  const prop = propFor(clip);
  const place = prop ? propPlacement(clip, puppet, cx, groundY, sf, artFacing(puppet)) : null;
  const propOpen = out.frame.pose.clip?.prop ?? 0;
  if (prop && prop.layer === 'behind') drawProp(ctx, prop, propOpen, place);
  const item = heldItemFor(clip);
  const showItem = item && (!clip || A.player?.itemShown !== false || !A.playing);
  const base = { puppet, clear: false, cx, groundY, scaleFactor: sf, garments, hiddenLayers: studio.hiddenLayers, faceSets: studio.assets.faceSets, forceSide: A.view === 'auto' ? null : A.view };
  // onion skin: previous / next stop
  if (clip && A.onion && !A.playing) {
    const timing = clipTiming(clip);
    for (const k of [A.stop - 1, A.stop + 1]) {
      if (k < 0 || k >= clip.stops.length) continue;
      const f = clipFrameAt(puppet, clip, timing.arrive[k], { view: A.view, prop: propFor(clip) });
      ctx.save();
      ctx.globalAlpha = 0.22;
      renderPuppetFrame(ctx, f.frame, { ...base, itemDef: null });
      ctx.restore();
    }
  }
  const itemVisible = clip ? (!A.playing ? itemVisibleAt(clip, A.t) : A.player.itemShown) : true;
  A.reachNow = out.frame.pose.clip?.reach || null;
  A.info = null;
  renderPuppetFrame(ctx, out.frame, {
    ...base,
    physics: A.playing ? A.physics : null,
    itemDef: showItem && itemVisible ? { id: item.id, held: item.held } : null,
    weaponHand: clip?.hand === 'l' ? 'left_hand' : 'right_hand',
    overlay: clip && A.handles && !A.playing ? captureHandles : null,
    between: prop && prop.layer === 'between' ? (c2) => drawProp(c2, prop, propOpen, place) : null,
  });
  if (prop && prop.layer === 'front') drawProp(ctx, prop, propOpen, place);
  if (A.info) drawHandles(ctx);
}

function itemVisibleAt(clip, t) {
  let shown = clip.itemStart !== 'hidden';
  const timing = clipTiming(clip);
  const events = (clip.markers || []).filter((m) => m.type === 'grab' || m.type === 'release').map((m) => ({ m, at: markerTime(clip, m, timing) })).sort((a, b) => a.at - b.at);
  for (const e of events) if (e.at <= t + 1e-6) shown = e.m.type === 'grab';
  return shown;
}

// ----- pose handles -----

const HANDLES = [
  // [id, channel, pivot node, handle node, sign] — dragging the handle around the pivot turns the channel
  ['elbow_l', ['arm_l', 0], 'arm_l', 'forearm_l', -1],
  ['wrist_l', ['arm_l', 1], 'forearm_l', 'hand_l', -1],
  ['elbow_r', ['arm_r', 0], 'arm_r', 'forearm_r', -1],
  ['wrist_r', ['arm_r', 1], 'forearm_r', 'hand_r', -1],
  ['knee_l', ['leg_l', 0], 'leg_l', 'shin_l', -1],
  ['ankle_l', ['leg_l', 1], 'shin_l', 'foot_l', 1],
  ['knee_r', ['leg_r', 0], 'leg_r', 'shin_r', -1],
  ['ankle_r', ['leg_r', 1], 'shin_r', 'foot_r', 1],
  ['neck', ['torso'], 'torso', 'head', 1],
];

function captureHandles(ctx, info) {
  const m = ctx.getTransform();
  const pt = (w) => {
    const x = info.cx + w.x * info.scaleFactor;
    const y = info.groundY - w.y * info.scaleFactor;
    return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
  };
  const byId = new Map(info.nodes.map((n) => [n.id, n]));
  const handles = [];
  for (const [id, channel, pivotId, handleId, sign] of HANDLES) {
    const pw = info.worldMap.get(pivotId);
    const hw = info.worldMap.get(handleId);
    if (!pw || !hw || !byId.has(pivotId)) continue;
    handles.push({ id, channel, sign, pivot: pt(pw), at: pt(hw) });
  }
  // head tilt: a handle above the head
  const head = info.worldMap.get('head');
  const headNode = byId.get('head');
  if (head && headNode) {
    const len = (headNode.length || 120) * 0.9;
    const r = (head.rotDeg * Math.PI) / 180;
    const top = { x: head.x + Math.sin(r) * len, y: head.y + Math.cos(r) * len };
    handles.push({ id: 'head', channel: ['head'], sign: 1, pivot: pt(head), at: pt(top) });
  }
  const body = info.worldMap.get('body');
  if (body) handles.push({ id: 'body', channel: ['body'], sign: 1, pivot: pt(body), at: pt(body), move: true });
  // reach targets of the selected stop (drag = move the target)
  for (const [arm, t] of Object.entries(A.reachNow || {})) {
    if (!t || !(t.w > 0)) continue;
    const head = t.rel === 'head' ? info.worldMap.get('head') : null;
    const w = head ? { x: head.x + t.x, y: head.y + t.y } : t;
    handles.push({ id: 'reach_' + arm, channel: ['reach', arm], sign: 1, pivot: pt(w), at: pt(w), reach: arm });
  }
  A.info = { handles, flip: Math.sign(m.a) || 1, sf: info.scaleFactor * Math.abs(m.a) };
}

function drawHandles(ctx) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const h of A.info.handles) {
    const hot = A.drag?.h.id === h.id;
    ctx.fillStyle = h.move ? '#facc15' : h.id.startsWith('neck') || h.id === 'head' ? '#a855f7' : '#38bdf8';
    ctx.strokeStyle = '#0b1120';
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (h.reach) {
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 3;
      ctx.moveTo(h.at.x - 10, h.at.y);
      ctx.lineTo(h.at.x + 10, h.at.y);
      ctx.moveTo(h.at.x, h.at.y - 10);
      ctx.lineTo(h.at.x, h.at.y + 10);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(h.at.x, h.at.y, hot ? 8 : 6, 0, Math.PI * 2);
      ctx.stroke();
      continue;
    }
    if (h.move) ctx.rect(h.at.x - 7, h.at.y - 7, 14, 14);
    else ctx.arc(h.at.x, h.at.y, hot ? 9 : 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function bindCanvas(c) {
  if (c.__animBound) return;
  c.__animBound = true;
  const pos = (e) => {
    const b = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    return { x: (e.clientX - b.left) * dpr, y: (e.clientY - b.top) * dpr };
  };
  c.addEventListener('pointerdown', (e) => {
    if (!A.info || A.playing) return;
    const p = pos(e);
    let best = null;
    let bd = 16 * (window.devicePixelRatio || 1);
    for (const h of A.info.handles) {
      const d = Math.hypot(p.x - h.at.x, p.y - h.at.y);
      if (d < bd) {
        bd = d;
        best = h;
      }
    }
    if (!best) return;
    const clip = currentClip();
    const full = resolveStops(clip)[A.stop];
    A.drag = { h: best, start: p, full: JSON.parse(JSON.stringify(full)) };
    c.setPointerCapture(e.pointerId);
  });
  c.addEventListener('pointermove', (e) => {
    const d = A.drag;
    if (!d) return;
    const p = pos(e);
    const f = artFacing(A.host.puppet) * A.info.flip;
    const draft = ensureDraft();
    const pose = (draft.stops[A.stop].pose ||= {});
    const [ch, k] = d.h.channel;
    if (d.h.reach) {
      // canvas px → world units (x forward)
      const pup = A.host.puppet;
      const ppu = (pup.rig.height || 550) / (pup.size?.height || 2.2);
      const dx = ((p.x - d.start.x) / A.info.sf / ppu) * f;
      const dy = -(p.y - d.start.y) / A.info.sf / ppu;
      const cur = d.full.reach[d.h.reach];
      pose.reach = { ...(pose.reach || {}), [d.h.reach]: [Math.round((cur[0] + dx) * 100) / 100, Math.round((cur[1] + dy) * 100) / 100, cur[2] || 1] };
    } else if (d.h.move) {
      const dx = (p.x - d.start.x) / A.info.sf;
      const dy = -(p.y - d.start.y) / A.info.sf;
      const scale = 550 / (A.host.puppet.rig.height || 550);
      pose.body = { ...(pose.body || {}), x: Math.round((d.full.body.x + dx * f * scale) * 10) / 10, y: Math.round(Math.max(0, d.full.body.y + dy * scale) * 10) / 10 };
    } else {
      const a0 = Math.atan2(d.start.y - d.h.pivot.y, d.start.x - d.h.pivot.x);
      const a1 = Math.atan2(p.y - d.h.pivot.y, p.x - d.h.pivot.x);
      let delta = ((a1 - a0) * 180) / Math.PI;
      while (delta > 180) delta -= 360;
      while (delta < -180) delta += 360;
      const v = delta * d.h.sign * f;
      if (k === undefined) pose[ch] = Math.round((d.full[ch] + v) * 10) / 10;
      else {
        const arr = [...(pose[ch] || d.full[ch])];
        arr[k] = Math.round((d.full[ch][k] + v) * 10) / 10;
        pose[ch] = arr;
      }
    }
    markDirty();
  });
  const end = () => {
    if (!A.drag) return;
    A.drag = null;
    A.host.rerender();
  };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
  new ResizeObserver(() => {
    if (!c.hidden && A.host) sectionCanvas(A.host, 'animCanvas');
  }).observe(A.host.dom.viewport);
}
