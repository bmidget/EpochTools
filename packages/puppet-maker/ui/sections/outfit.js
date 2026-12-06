// Outfit & layers section (docs/puppets/layers-and-outfits.md):
//  - layer stack: base, pants, shoes, shirt, jacket/cloak, gloves, hair, hat — show/hide each,
//    pick the garment worn in each slot (from this sheet or the shared wardrobe)
//  - body type (slim / curvy / stout / custom) used to choose garment variants
//  - Fit on sheet (layered import sessions): drag each garment drawing onto the base body,
//    scale it, move the band line (hairline / cloak collar); the server re-cuts it per bone
//  - Dressed preview: the puppet wearing the outfit, front and back
import { renderPuppetFrame, preloadPuppet, preloadExtras, whenLoaded } from '../renderer.js';
import { restFrameFor } from '../playback.js';
import { LAYER_SLOTS, GARMENT_SLOTS, BODY_TYPES, compositionOf } from '../../src/engine/layers.ts';
import { sectionCanvas } from './index.js';
import { studio, garmentsFor } from '../app.js';

const O = {
  mode: 'fit',
  selected: null, // garment key
  host: null,
  canvas: null,
  imgs: {},
  baseCanvas: null,
  baseKey: '',
  layout: null,
  drag: null,
  cam: null,
  draftFit: {},
  draftLine: null,
  view: 'front',
  showZones: false,
  zones: null,
  paint: { tool: 'off', band: 'under', bone: null, radius: 10 },
  stroke: null,
};

const SLOT_LABEL = Object.fromEntries(LAYER_SLOTS.map((s) => [s.id, s.label]));
window.__outfit = O; // automation / debugging handle

function loadImage(src) {
  return new Promise((resolve) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => resolve(null);
    i.src = src;
  });
}

export async function enter(host) {
  O.host = host;
  O.draftFit = {};
  O.draftLine = null;
  const p = host.puppet;
  if (p) await whenLoaded([...preloadPuppet(p, ''), ...preloadExtras(garmentsFor(p, host.garments), p.features, studio.assets.faceSets)]);
  if (host.kind === 'session' && host.layers?.layered) {
    // images only change with the background recipe: reuse them across fit / band / outfit edits
    const imgKey = host.session.id + JSON.stringify(host.settings?.background || {});
    if (O.imgKey !== imgKey) {
      O.imgKey = imgKey;
      O.imgs = {};
      const v = Date.now();
      const [cutout, map] = await Promise.all([loadImage(host.sess('/cutout.png') + '?v=' + v), loadImage(host.sess('/layout-map.png') + '?v=' + v)]);
      O.imgs.cutout = cutout;
      O.imgs.map = map;
    }
    O.layout = await host.api(host.sess('/layout'));
    O.baseKey = '';
    const ids = (host.layers.tags || []).filter((t) => t.view !== 'ignore').map((t) => t.islandId);
    await Promise.all(ids.filter((id) => !O.imgs['isl' + id]).map(async (id) => (O.imgs['isl' + id] = await loadImage(host.sess(`/island/${id}.png`)))));
  } else {
    O.mode = 'preview';
  }
}

export function leave() {
  if (O.canvas) O.canvas.hidden = true;
}

function garmentList(host) {
  return host.layers?.garments || [];
}

function currentOutfit(host) {
  return { ...(host.puppet?.outfit || {}) };
}

export function render(host) {
  O.host = host;
  const { el, card, seg, notesList, kv } = host.ui;
  const p = host.puppet;
  const addC = (...n) => host.dom.controls.append(...n.filter(Boolean));
  const addI = (...n) => host.dom.inspector.append(...n.filter(Boolean));
  if (!p) {
    addC(el('p', { class: 'small muted', text: 'Finish the cut first — outfits ride the bones of the body.' }));
    return;
  }
  const layered = compositionOf(p) === 'layered';
  const sessionLayered = host.kind === 'session' && host.layers?.layered;
  if (!sessionLayered) O.mode = 'preview';

  addC(card('Composition', [
    el('div', { html: layered
      ? '<span class="tag layered">layered</span> Base body + wardrobe garments. Outfits can be swapped and resized to the body.'
      : '<span class="tag single">single_image</span> Clothes are baked into the body art. The game will never draw outfits on this puppet.' , class: 'small' }),
    host.kind === 'session' && !layered
      ? el('span', { class: 'small muted', html: 'Importing a <b>layered sheet</b> (bare body + separate garments) makes a puppet that can wear outfits — set it in <b>Views & layers</b>.' })
      : null,
  ]));

  if (layered) {
    // body type
    const bt = p.bodyType || '';
    const custom = el('input', { value: BODY_TYPES.includes(bt) ? '' : bt, placeholder: 'custom tag', style: 'width:100px' });
    custom.addEventListener('change', () => host.patchMeta({ bodyType: custom.value.trim() || null }));
    addC(card('Body type', [
      seg(null, [...BODY_TYPES.map((b) => [b, b]), ['', 'none']], BODY_TYPES.includes(bt) ? bt : bt ? 'custom' : '', (v) => host.patchMeta({ bodyType: v || null })),
      el('div', { class: 'btnrow' }, [custom]),
      el('span', { class: 'small muted', text: 'Garments drawn for this body type are preferred; others are resized per bone on the fly.' }),
    ]));

    // layer stack
    const outfit = currentOutfit(host);
    const drafts = host.garments || [];
    const all = [...drafts, ...studio.assets.wardrobe.filter((w) => !drafts.some((d) => d.id === w.id))];
    const rows = LAYER_SLOTS.slice().reverse().map((slot) => {
      const hidden = studio.hiddenLayers.has(slot.id);
      const eye = el('button', { class: 'eye' + (hidden ? ' off' : ''), text: hidden ? '◌' : '👁', title: hidden ? 'Show this layer in previews' : 'Hide this layer in previews', onclick: () => {
        if (hidden) studio.hiddenLayers.delete(slot.id);
        else studio.hiddenLayers.add(slot.id);
        host.rerender();
      } });
      if (slot.id === 'base') return el('div', { class: 'slot-row' }, [eye, el('b', { text: slot.label }), el('span', { class: 'small muted', text: 'the body itself' })]);
      const sel = el('select');
      sel.add(new Option('— none', ''));
      for (const g of all.filter((x) => x.slot === slot.id)) {
        const mine = drafts.some((d) => d.id === g.id);
        sel.add(new Option(`${g.name}${mine ? ' (this sheet)' : ''}${g.bodyType ? ' · ' + g.bodyType : ''} — ${g.id}`, g.family || g.id));
      }
      const val = outfit[slot.id] || '';
      if (val && ![...sel.options].some((o) => o.value === val)) sel.add(new Option(val + ' (missing)', val));
      sel.value = val;
      sel.disabled = !host.editable;
      sel.addEventListener('change', () => host.patchMeta({ outfit: { [slot.id]: sel.value || null } }));
      return el('div', { class: 'slot-row' }, [eye, el('span', { text: slot.label }), sel]);
    });
    addC(card('Layers (top to bottom)', [...rows, el('span', { class: 'small muted', text: 'Drawn bottom-up on each bone; a cloak’s cape and long hair hang behind the body.' })]));
  }

  if (sessionLayered) {
    const list = el('div', { class: 'island-list' });
    for (const g of garmentList(host)) {
      const views = Object.keys(g.views).map((v) => (g.views[v].mirroredFrom ? `${v} (mirrored)` : v)).join(' · ');
      const row = el('div', { class: 'garment-row' + (O.selected === g.key ? ' sel' : '') }, [
        el('b', { text: g.name }), el('span', { class: 'small muted grow', text: `${SLOT_LABEL[g.slot]} · ${views}` }),
      ]);
      row.addEventListener('click', () => { O.selected = O.selected === g.key ? null : g.key; O.mode = 'fit'; host.rerender(); });
      list.append(row);
    }
    addC(card('Garments on this sheet', [list, el('span', { class: 'small muted', text: 'Select one to move / scale it on the body. Tag islands in Views & layers.' })]));
    const sel = garmentList(host).find((g) => g.key === O.selected);
    if (sel) addC(fitCard(host, sel), zonesCard(host, sel));
  }

  // toolbar
  host.dom.toolbar.append(...[
    sessionLayered ? seg(null, [['fit', 'Fit on sheet'], ['preview', 'Dressed preview']], O.mode, (v) => { O.mode = v; host.rerender(); }) : el('b', { class: 'small', text: 'Dressed preview' }),
    O.mode === 'preview' ? seg(null, [['front', 'Front'], ['back', 'Back']], O.view, (v) => { O.view = v; draw(); host.rerender(); }) : null,
    el('span', { class: 'grow' }),
    O.mode === 'fit' ? el('span', { class: 'small muted', text: O.paint.tool !== 'off' ? 'Painting zones — drag over the garment' : 'Shows the dressed result · select a garment: drag to move, handles to size / rotate' }) : null,
  ].filter(Boolean));

  // inspector
  const gs = garmentsFor(p, host.garments);
  addI(card('Worn now', [gs.length ? kv(gs.map((g) => [SLOT_LABEL[g.slot], g.name])) : el('span', { class: 'small muted', text: layered ? 'Nothing — pick garments in the layer list.' : 'single_image puppets wear their baked-in clothes.' })]));
  const selG = garmentList(host).find((g) => g.key === O.selected);
  if (selG) {
    const rows = [];
    for (const [v, gv] of Object.entries(selG.views)) {
      for (const pc of gv.pieces) rows.push([`${v} · ${pc.bone}`, `${pc.band} · ${pc.width}×${pc.height}`]);
    }
    addI(card(`${selG.name} — pieces`, [kv(rows), el('span', { class: 'small muted', text: 'Each piece rides one bone (cut along the body’s own seams) and overlaps its parent a little at the joint.' })]));
  }
  if (host.layers?.notes?.length) addI(card('Notes', [notesList(host.layers.notes.map((t) => ({ kind: 'info', text: t })))]));
  addI(card('Layer rules', [notesList([
    { kind: 'info', text: 'Slots stack bottom-up on every limb: base, pants, shoes, shirt, jacket/cloak, gloves, hair, hat.' },
    { kind: 'info', text: 'Zones: behind the whole body (cape, long hair), under its part (the inside of hair, a cuff opening), over its part (default), or in front of everything.' },
    { kind: 'info', text: 'Soft joints bend cloth with the body; stiff garments (boots, bracers) hinge instead.' },
    { kind: 'info', text: 'Pieces are resized per bone (length along it, width across it) when worn by a different body.' },
  ])]));

  O.canvas = sectionCanvas(host, 'outfitCanvas');
  bindCanvas(O.canvas);
  draw();
  if (O.showZones) loadZones(host).then(draw);
}

function fitCard(host, g) {
  const { el, card, seg, slider } = host.ui;
  const gv = g.views[O.view] || g.views.front || g.views.back;
  const v = g.views[O.view] ? O.view : gv === g.views.front ? 'front' : 'back';
  const islands = gv?.islands || [];
  const fits = host.layers.fits || {};
  const first = islands[0];
  const f = first != null ? { sx: 1, sy: 1, rot: 0, ...(O.draftFit[first] || fits[first] || { dx: 0, dy: 0, scale: 1 }) } : null;
  const userFit = islands.some((id) => host.settings?.layers?.fit?.[id]);
  const live = (patch) => {
    for (const id of islands) O.draftFit[id] = { sx: 1, sy: 1, rot: 0, ...(fits[id] || f), ...O.draftFit[id], ...patch };
    draw();
  };
  const commitFit = (patch) => saveFits(host, islands, (id) => ({ sx: 1, sy: 1, rot: 0, ...(fits[id] || f), ...patch }));
  const stiff = !!g.stiff;
  return card(`Fit: ${g.name}`, [
    seg(null, [['front', 'Front'], ['back', 'Back']], O.view, (x) => { O.view = x; O.zones = null; host.rerender(); }),
    gv?.mirroredFrom ? el('span', { class: 'small muted', text: `No ${v} drawing — mirrored from ${gv.mirroredFrom}.` }) : null,
    f ? slider('Size', { min: 0.6, max: 1.6, step: 0.01, value: f.scale, fmt: (x) => x.toFixed(2) + '×', onInput: (x) => live({ scale: x }), onChange: (x) => commitFit({ scale: x }) }) : null,
    f ? slider('Width', { min: 0.6, max: 1.6, step: 0.01, value: f.sx, fmt: (x) => x.toFixed(2) + '×', hint: 'Stretch horizontally only', onInput: (x) => live({ sx: x }), onChange: (x) => commitFit({ sx: x }) }) : null,
    f ? slider('Height', { min: 0.6, max: 1.6, step: 0.01, value: f.sy, fmt: (x) => x.toFixed(2) + '×', hint: 'Stretch vertically only', onInput: (x) => live({ sy: x }), onChange: (x) => commitFit({ sy: x }) }) : null,
    f ? slider('Rotation', { min: -45, max: 45, step: 0.5, value: f.rot, fmt: (x) => x + '°', onInput: (x) => live({ rot: x }), onChange: (x) => commitFit({ rot: x }) }) : null,
    f ? el('div', { class: 'btnrow' }, [
      ...[['←', -2, 0], ['→', 2, 0], ['↑', 0, -2], ['↓', 0, 2]].map(([t, dx, dy]) => el('button', { class: 'ghost small', text: t, title: 'Nudge 2 px', onclick: () => saveFits(host, islands, (id) => { const c = { sx: 1, sy: 1, rot: 0, ...(fits[id] || f) }; return { ...c, dx: c.dx + dx, dy: c.dy + dy }; }) })),
      userFit ? el('button', { class: 'ghost small', text: 'Auto-fit', title: 'Back to the automatic placement', onclick: () => host.patchLayers({ fit: Object.fromEntries(islands.map((id) => [id, null])) }) }) : null,
    ]) : null,
    el('span', { class: 'small muted', text: 'On the canvas: drag to move · corners resize · edges stretch width / height · the knob rotates.' }),
    el('label', { class: 'check' }, [
      el('input', { type: 'checkbox', checked: stiff, onchange: (e) => host.patchLayers({ stiff: { [g.key]: e.target.checked } }) }),
      'Stiff material (boots, bracers, armour): hinges at joints instead of bending',
    ]),
  ]);
}

const ZONE_CHOICES = [
  ['behind', 'Behind body', 'Drawn behind the whole body (a cape, long hair down the back)'],
  ['under', 'Under its part', 'Beneath the body part it rides (the inside of hair behind the face, a cuff opening behind the hand)'],
  ['body', 'Over its part', 'Over the body part it rides (the default)'],
  ['front', 'In front of all', 'Over the whole body'],
];

function zonesCard(host, g) {
  const { el, card, seg, slider } = host.ui;
  const gv = g.views[O.view] || g.views.front || g.views.back;
  const v = g.views[O.view] ? O.view : gv === g.views.front ? 'front' : 'back';
  const bandKey = `${g.key}:${v}`;
  const band = host.layers.bands?.[bandKey] || { mode: 'body' };
  const strokes = band.strokes || [];
  const boneSel = el('select');
  boneSel.add(new Option('(part: automatic)', ''));
  for (const b of O.zones?.bones || []) boneSel.add(new Option('Part: ' + b.replace('_l', ' L').replace('_r', ' R'), b));
  for (const b of ['palm_l', 'palm_r', 'forearm_l', 'forearm_r', 'foot_l', 'foot_r', 'shin_l', 'shin_r', 'head', 'torso']) if (![...boneSel.options].some((o) => o.value === b)) boneSel.add(new Option('Part: ' + b.replace('_l', ' L').replace('_r', ' R'), b));
  boneSel.value = O.paint.bone || '';
  boneSel.onchange = () => { O.paint.bone = boneSel.value || null; };
  return card(`Zones: ${g.name} (${v})`, [
    el('div', { class: 'small muted', text: 'Each pixel of the garment rides one body part and sits in one zone. Paint to fix what the automatic split got wrong.' }),
    el('div', { class: 'zone-legend' }, ZONE_CHOICES.map(([k, t]) => el('span', { html: `<i style="background:${zoneCss(k)}"></i>${t}` }))),
    el('label', { class: 'check' }, [el('input', { type: 'checkbox', checked: O.showZones, onchange: (e) => { O.showZones = e.target.checked; O.zones = null; loadZones(host).then(draw); } }), 'Show zones on the canvas (dark lines = where the body part changes)']),
    seg('Automatic split', [['body', 'None'], ['behind', 'All behind'], ['under', 'All under'], ['front', 'All in front'], ['split', 'Split line'], ...(g.slot === 'hair' ? [['face', 'Hairline']] : [])], band.mode,
      (m) => host.patchLayers({ bands: { [bandKey]: { ...band, mode: m, ...(m === 'split' ? { above: band.above || 'body', below: band.below || 'behind' } : {}) } } }),
      'Split line / Hairline: drag the dashed line on the canvas.'),
    band.mode === 'face' ? slider('Behind the neck', { min: 0, max: 1.5, step: 0.05, value: band.neck ?? 0.55, fmt: (x) => Math.round(x * 100) + '%', hint: 'Width of the strip of hair below the chin that hangs behind the neck (rest drapes over the shoulders)', onChange: (x) => host.patchLayers({ bands: { [bandKey]: { ...band, neck: x } } }) }) : null,
    seg('Paint', [['off', 'Move & size'], ['brush', '🖌 Brush'], ['lasso', '⬚ Lasso']], O.paint.tool, (t) => { O.paint.tool = t; if (t !== 'off') O.showZones = true; loadZones(host).then(draw); host.rerender(); }),
    O.paint.tool !== 'off' ? seg('Paint zone', [['', 'keep'], ...ZONE_CHOICES.map(([k, t, tip]) => [k, t, tip])], O.paint.band ?? '', (b) => { O.paint.band = b || null; host.rerender(); }) : null,
    O.paint.tool !== 'off' ? boneSel : null,
    O.paint.tool === 'brush' ? slider('Brush', { min: 2, max: 40, value: O.paint.radius, fmt: (x) => x + 'px', onInput: (x) => (O.paint.radius = x), onChange: (x) => (O.paint.radius = x) }) : null,
    el('div', { class: 'btnrow' }, [
      el('span', { class: 'small muted', text: `${strokes.length} painted stroke(s)` }),
      strokes.length ? el('button', { class: 'ghost small', text: 'Undo stroke', onclick: () => host.patchLayers({ bands: { [bandKey]: { ...band, strokes: strokes.slice(0, -1) } } }) }) : null,
      strokes.length ? el('button', { class: 'ghost small', text: 'Clear', onclick: () => host.patchLayers({ bands: { [bandKey]: { ...band, strokes: [] } } }) }) : null,
      host.settings?.layers?.bands?.[bandKey] ? el('button', { class: 'ghost small', text: 'Defaults', title: 'Back to the automatic zones for this garment', onclick: () => host.patchLayers({ bands: { [bandKey]: null } }) }) : null,
    ]),
  ]);
}

function zoneCss(k) {
  return { behind: '#3b82f6', under: '#f97316', body: '#22c55e', front: '#d946ef' }[k];
}

async function loadZones(host) {
  const g = (host.layers?.garments || []).find((x) => x.key === O.selected);
  if (!g || !O.showZones) {
    O.zones = null;
    return;
  }
  const v = g.views[O.view] && !g.views[O.view].mirroredFrom ? O.view : null;
  if (!v) {
    O.zones = null;
    return;
  }
  const key = `${host.session.id}|${g.key}|${v}|${JSON.stringify(host.settings?.layers || {})}`;
  if (O.zones?.key === key) return;
  try {
    const z = await host.api(host.sess(`/zones/${g.key}/${v}`));
    const img = await loadImage(z.png);
    O.zones = { ...z, key, img };
  } catch {
    O.zones = null;
  }
}

async function saveFits(host, islands, make) {
  const patch = {};
  for (const id of islands) patch[id] = make(id);
  O.draftFit = {};
  await host.patchLayers({ fit: patch });
}

// ---------------------------------------------------------------------------
// Canvas: fit on sheet / dressed preview
// ---------------------------------------------------------------------------

function baseLayer(host) {
  // the base figure(s) only: cutout pixels whose island is part of the body
  const key = host.settings ? JSON.stringify(host.settings.assignments) + JSON.stringify(host.layers?.tags) : '';
  if (O.baseCanvas && O.baseKey === key) return O.baseCanvas;
  const { cutout, map } = O.imgs;
  if (!cutout || !map || !O.layout) return null;
  const garmentIds = new Set((host.layers.tags || []).filter((t) => t.view !== 'ignore').map((t) => t.islandId));
  const bodyIds = new Set(O.layout.assignments.filter((a) => a.view !== 'ignore' && !garmentIds.has(a.islandId)).map((a) => a.islandId));
  const w = cutout.naturalWidth;
  const h = cutout.naturalHeight;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.drawImage(cutout, 0, 0);
  const mc = document.createElement('canvas');
  mc.width = w;
  mc.height = h;
  const mg = mc.getContext('2d');
  mg.drawImage(map, 0, 0);
  const md = mg.getImageData(0, 0, w, h).data;
  const cd = g.getImageData(0, 0, w, h);
  for (let i = 0; i < w * h; i++) {
    const id = md[i * 4] + md[i * 4 + 1] * 256;
    if (!md[i * 4 + 3] || !bodyIds.has(id)) cd.data[i * 4 + 3] = 0;
  }
  g.putImageData(cd, 0, 0);
  O.baseCanvas = c;
  O.baseKey = key;
  return c;
}

/** Where a garment drawing sits on the body: centre, size and rotation (sheet px). */
function placed(host, tag) {
  const isl = O.layout?.islands.find((i) => i.id === tag.islandId);
  const img = O.imgs['isl' + tag.islandId];
  if (!isl || !img) return null;
  const f = { sx: 1, sy: 1, rot: 0, ...(host.layers.fits?.[tag.islandId] || { dx: 0, dy: 0, scale: 1 }), ...(O.draftFit[tag.islandId] || {}) };
  const b = isl.bounds;
  const w = b.width * f.scale * f.sx;
  const h = b.height * f.scale * f.sy;
  return { img, cx: b.x + b.width / 2 + f.dx, cy: b.y + b.height / 2 + f.dy, w, h, rot: f.rot, fit: f, tag, bounds: b };
}

/** A point in a placed drawing's own frame (centre origin, unrotated). */
function toLocal(pl, p) {
  const r = (-pl.rot * Math.PI) / 180;
  const dx = p.x - pl.cx;
  const dy = p.y - pl.cy;
  return { x: dx * Math.cos(r) - dy * Math.sin(r), y: dx * Math.sin(r) + dy * Math.cos(r) };
}

function fromLocal(pl, q) {
  const r = (pl.rot * Math.PI) / 180;
  return { x: pl.cx + q.x * Math.cos(r) - q.y * Math.sin(r), y: pl.cy + q.x * Math.sin(r) + q.y * Math.cos(r) };
}

/** Size / rotation handles of a placed drawing (local coordinates). */
function handlesOf(pl) {
  const w2 = pl.w / 2;
  const h2 = pl.h / 2;
  const knob = 18 / (O.cam?.k || 1);
  return [
    { id: 'nw', x: -w2, y: -h2, kind: 'corner' }, { id: 'ne', x: w2, y: -h2, kind: 'corner' },
    { id: 'sw', x: -w2, y: h2, kind: 'corner' }, { id: 'se', x: w2, y: h2, kind: 'corner' },
    { id: 'w', x: -w2, y: 0, kind: 'sx' }, { id: 'e', x: w2, y: 0, kind: 'sx' },
    { id: 'n', x: 0, y: -h2, kind: 'sy' }, { id: 's', x: 0, y: h2, kind: 'sy' },
    { id: 'rot', x: 0, y: -h2 - knob * 1.6, kind: 'rot' },
  ];
}

function draw() {
  const host = O.host;
  const c = O.canvas;
  if (!host || !c || c.hidden) return;
  const ctx = c.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#090d14';
  ctx.fillRect(0, 0, c.width, c.height);
  if (O.mode === 'preview' || !host.layers?.layered) return drawPreview(ctx, c);
  const base = baseLayer(host);
  if (!base) return;
  // camera: fit the body figures
  const figs = O.layout.assignments.filter((a) => a.view !== 'ignore').map((a) => O.layout.islands.find((i) => i.id === a.islandId)?.bounds).filter(Boolean);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of figs) {
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
  }
  const m = 60;
  const k = Math.min(c.width / (x1 - x0 + 2 * m), c.height / (y1 - y0 + 2 * m));
  const ox = (c.width - (x1 - x0) * k) / 2 - x0 * k;
  const oy = (c.height - (y1 - y0) * k) / 2 - y0 * k;
  O.cam = { k, ox, oy };
  ctx.setTransform(k, 0, 0, k, ox, oy);
  // the dressed result at rest, drawn in sheet coordinates (what the cut actually produced)
  const build = host.build;
  if (build?.views?.length) {
    const puppet = host.puppet;
    const garments = garmentsFor(puppet, host.garments);
    for (const v of build.views) {
      if (v.mirroredFrom) continue;
      const frame = restFrameFor(puppet, { back: v.view === 'back' });
      renderPuppetFrame(ctx, frame, {
        puppet, clear: false, cx: v.originX, groundY: v.groundY, scaleFactor: 1 / (build.scale || 1),
        garments, hiddenLayers: studio.hiddenLayers, faceSets: studio.assets.faceSets, forceSide: v.view,
      });
    }
  } else {
    ctx.drawImage(base, 0, 0);
  }
  // zone map of the selected garment
  if (O.showZones && O.zones?.img) {
    ctx.globalAlpha = 0.9;
    ctx.drawImage(O.zones.img, O.zones.origin.x, O.zones.origin.y);
    ctx.globalAlpha = 1;
  }
  // the selected garment's drawing(s) with their size / rotation handles
  const tags = (host.layers.tags || []).filter((t) => t.view !== 'ignore');
  for (const t of tags) {
    if (garmentKey(t) !== O.selected) continue;
    const pl = placed(host, t);
    if (!pl) continue;
    ctx.save();
    ctx.translate(pl.cx, pl.cy);
    ctx.rotate((pl.rot * Math.PI) / 180);
    ctx.globalAlpha = O.drag?.kind === 'garment' || O.drag?.kind === 'handle' ? 0.85 : O.showZones ? 0.12 : 0.35;
    ctx.drawImage(pl.img, -pl.w / 2, -pl.h / 2, pl.w, pl.h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#a855f7';
    ctx.lineWidth = 2 / k;
    ctx.setLineDash([6 / k, 4 / k]);
    ctx.strokeRect(-pl.w / 2, -pl.h / 2, pl.w, pl.h);
    ctx.setLineDash([]);
    if (O.paint.tool === 'off') {
      for (const hd of handlesOf(pl)) {
        ctx.fillStyle = hd.kind === 'rot' ? '#facc15' : '#a855f7';
        ctx.strokeStyle = '#0b1120';
        ctx.lineWidth = 1.5 / k;
        ctx.beginPath();
        if (hd.kind === 'rot') ctx.arc(hd.x, hd.y, 6 / k, 0, Math.PI * 2);
        else ctx.rect(hd.x - 5 / k, hd.y - 5 / k, 10 / k, 10 / k);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  // stroke being painted
  if (O.stroke) {
    ctx.strokeStyle = O.paint.band ? zoneCss(O.paint.band) : '#e5e7eb';
    ctx.fillStyle = ctx.strokeStyle;
    ctx.globalAlpha = 0.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    O.stroke.points.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
    if (O.paint.tool === 'lasso') {
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.lineWidth = O.paint.radius * 2;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  // band line of the selected garment
  const g = (host.layers.garments || []).find((x) => x.key === O.selected);
  if (g) {
    for (const v of Object.keys(g.views)) {
      const band = host.layers.bands?.[`${g.key}:${v}`];
      if (!band || (band.mode !== 'split' && band.mode !== 'face')) continue;
      const fig = figureOf(v);
      if (!fig) continue;
      const y = O.draftLine?.key === `${g.key}:${v}` ? O.draftLine.y : band.line;
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2 / k;
      ctx.setLineDash([8 / k, 5 / k]);
      ctx.beginPath();
      ctx.moveTo(fig.x - 20, y);
      ctx.lineTo(fig.x + fig.width + 20, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#facc15';
      ctx.font = `${12 / k}px ui-sans-serif`;
      ctx.fillText(band.mode === 'face' ? 'hairline (drag)' : `${band.above || 'body'} ↑ / ↓ ${band.below || 'behind'} (drag)`, fig.x + fig.width + 24, y + 4 / k);
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function figureOf(view) {
  const a = O.layout?.assignments.find((x) => x.view === view && x.role === 'figure');
  return a ? O.layout.islands.find((i) => i.id === a.islandId)?.bounds : null;
}

function garmentKey(t) {
  return t.garment || (t.style ? `${t.slot}_${t.style}` : t.slot);
}

function drawPreview(ctx, c) {
  const host = O.host;
  const p = host.puppet;
  if (!p?.rig) return;
  const frame = restFrameFor(p, { back: O.view === 'back' });
  const rigH = p.rig.height || 550;
  const garments = garmentsFor(p, host.garments);
  renderPuppetFrame(ctx, frame, {
    puppet: p,
    clear: false,
    cx: c.width / 2,
    groundY: c.height * 0.93,
    scaleFactor: (c.height * 0.85) / rigH,
    garments,
    hiddenLayers: studio.hiddenLayers,
    faceSets: studio.assets.faceSets,
    forceSide: O.view,
  });
}

function toSheet(c, e) {
  const b = c.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const x = (e.clientX - b.left) * dpr;
  const y = (e.clientY - b.top) * dpr;
  if (!O.cam) return { x, y };
  return { x: (x - O.cam.ox) / O.cam.k, y: (y - O.cam.oy) / O.cam.k };
}

function selectedPlacements(host) {
  return (host.layers.tags || []).filter((t) => t.view !== 'ignore' && garmentKey(t) === O.selected).map((t) => placed(host, t)).filter(Boolean);
}

function bindCanvas(c) {
  if (c.__outfitBound) return;
  c.__outfitBound = true;
  c.addEventListener('pointerdown', (e) => {
    const host = O.host;
    if (O.mode !== 'fit' || !host?.layers?.layered) return;
    const p = toSheet(c, e);
    const k = O.cam?.k || 1;
    // zone painting
    if (O.paint.tool !== 'off' && O.selected) {
      O.stroke = { points: [{ x: Math.round(p.x), y: Math.round(p.y) }] };
      c.setPointerCapture(e.pointerId);
      draw();
      return;
    }
    // size / rotation handles of the selected garment
    for (const pl of selectedPlacements(host)) {
      const q = toLocal(pl, p);
      for (const hd of handlesOf(pl)) {
        if (Math.hypot(q.x - hd.x, q.y - hd.y) <= 9 / k) {
          const ids = (host.layers.tags || []).filter((t) => t.view === pl.tag.view && garmentKey(t) === O.selected).map((t) => t.islandId);
          O.drag = { kind: 'handle', handle: hd, pl, ids, start: p, fits: Object.fromEntries(ids.map((id) => [id, { sx: 1, sy: 1, rot: 0, ...(host.layers.fits?.[id] || { dx: 0, dy: 0, scale: 1 }) }])) };
          c.setPointerCapture(e.pointerId);
          return;
        }
      }
    }
    // band line of the selected garment
    const g = (host.layers.garments || []).find((x) => x.key === O.selected);
    if (g) {
      for (const v of Object.keys(g.views)) {
        const band = host.layers.bands?.[`${g.key}:${v}`];
        const fig = figureOf(v);
        if (!band || !fig || (band.mode !== 'split' && band.mode !== 'face')) continue;
        if (p.x > fig.x - 30 && p.x < fig.x + fig.width + 30 && Math.abs(p.y - band.line) < 8 / k) {
          O.drag = { kind: 'line', key: `${g.key}:${v}`, band };
          O.draftLine = { key: O.drag.key, y: band.line };
          c.setPointerCapture(e.pointerId);
          return;
        }
      }
    }
    // pick / move a garment drawing
    const tags = (host.layers.tags || []).filter((t) => t.view !== 'ignore');
    for (const t of tags.slice().reverse()) {
      const pl = placed(host, t);
      if (!pl) continue;
      const q = toLocal(pl, p);
      if (Math.abs(q.x) > pl.w / 2 || Math.abs(q.y) > pl.h / 2) continue;
      const key = garmentKey(t);
      if (O.selected !== key) {
        O.selected = key;
        O.view = t.view;
        O.zones = null;
        host.rerender();
      }
      O.drag = { kind: 'garment', islands: tags.filter((x) => garmentKey(x) === key && x.view === t.view).map((x) => x.islandId), start: p, fits: {} };
      for (const id of O.drag.islands) O.drag.fits[id] = { sx: 1, sy: 1, rot: 0, ...(host.layers.fits?.[id] || { dx: 0, dy: 0, scale: 1 }) };
      c.setPointerCapture(e.pointerId);
      return;
    }
  });
  c.addEventListener('pointermove', (e) => {
    const p = toSheet(c, e);
    if (O.stroke) {
      const last = O.stroke.points[O.stroke.points.length - 1];
      if (Math.hypot(last.x - p.x, last.y - p.y) >= 2) O.stroke.points.push({ x: Math.round(p.x), y: Math.round(p.y) });
      draw();
      return;
    }
    const d = O.drag;
    if (!d) return;
    if (d.kind === 'line') {
      O.draftLine = { key: d.key, y: Math.round(p.y) };
    } else if (d.kind === 'garment') {
      const dx = Math.round(p.x - d.start.x);
      const dy = Math.round(p.y - d.start.y);
      for (const id of d.islands) O.draftFit[id] = { ...d.fits[id], dx: d.fits[id].dx + dx, dy: d.fits[id].dy + dy };
    } else if (d.kind === 'handle') {
      const q0 = toLocal(d.pl, d.start);
      const q = toLocal(d.pl, p);
      for (const id of d.ids) {
        const f0 = d.fits[id];
        const nf = { ...f0 };
        if (d.handle.kind === 'rot') {
          const a0 = Math.atan2(q0.y, q0.x);
          const a1 = Math.atan2(q.y, q.x);
          nf.rot = Math.round((f0.rot + ((a1 - a0) * 180) / Math.PI) * 2) / 2;
        } else if (d.handle.kind === 'corner') {
          const r = Math.hypot(q.x, q.y) / Math.max(1, Math.hypot(q0.x, q0.y));
          nf.scale = Math.max(0.3, Math.min(3, Math.round(f0.scale * r * 100) / 100));
        } else if (d.handle.kind === 'sx') {
          nf.sx = Math.max(0.3, Math.min(3, Math.round(f0.sx * (Math.abs(q.x) / Math.max(1, Math.abs(q0.x))) * 100) / 100));
        } else {
          nf.sy = Math.max(0.3, Math.min(3, Math.round(f0.sy * (Math.abs(q.y) / Math.max(1, Math.abs(q0.y))) * 100) / 100));
        }
        O.draftFit[id] = nf;
      }
    }
    draw();
  });
  const end = async () => {
    const host = O.host;
    if (O.stroke) {
      const st = O.stroke;
      O.stroke = null;
      const g = (host.layers.garments || []).find((x) => x.key === O.selected);
      if (!g || (!O.paint.band && !O.paint.bone)) {
        draw();
        if (g) host.toast('Pick a zone and/or a body part to paint.', 'bad');
        return;
      }
      const v = g.views[O.view] ? O.view : Object.keys(g.views)[0];
      const bandKey = `${g.key}:${v}`;
      const band = host.layers.bands?.[bandKey] || { mode: 'body' };
      const stroke = {
        ...(O.paint.band ? { band: O.paint.band } : {}),
        ...(O.paint.bone ? { bone: O.paint.bone } : {}),
        ...(O.paint.tool === 'lasso' ? { polygon: st.points } : { points: st.points, radius: O.paint.radius }),
      };
      if (O.paint.tool === 'lasso' && st.points.length < 3) return draw();
      O.zones = null;
      await host.patchLayers({ bands: { [bandKey]: { ...band, strokes: [...(band.strokes || []), stroke] } } });
      return;
    }
    const d = O.drag;
    O.drag = null;
    if (!d) return;
    if (d.kind === 'line' && O.draftLine) {
      const y = O.draftLine.y;
      O.draftLine = null;
      if (y !== d.band.line) await host.patchLayers({ bands: { [d.key]: { ...d.band, line: y } } });
      return;
    }
    const ids = d.kind === 'handle' ? d.ids : d.islands;
    const patch = {};
    for (const id of ids) if (O.draftFit[id]) patch[id] = O.draftFit[id];
    if (Object.keys(patch).length) await host.patchLayers({ fit: patch });
    O.draftFit = {};
  };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
  new ResizeObserver(() => {
    if (!c.hidden && O.host) {
      sectionCanvas(O.host, 'outfitCanvas');
      draw();
    }
  }).observe(O.host.dom.viewport);
}
