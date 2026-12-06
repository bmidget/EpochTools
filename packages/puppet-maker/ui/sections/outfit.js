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
  zoom: 1,
  panX: 0,
  panY: 0,
  spaceDown: false,
  draftFit: {},
  draftHead: {},
  draftLine: null,
  refImg: null, // { url, name, img }
  showRef: false,
  refLibrary: null,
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
  O.draftHead = {};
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
    const ids = [
      ...(host.layers.tags || []).filter((t) => t.view !== 'ignore').map((t) => t.islandId),
      ...(O.layout.assignments || []).filter((a) => a.role === 'head' && a.view !== 'ignore').map((a) => a.islandId),
    ];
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
    const headAsgs = detachedHeadAssignments();
    if (headAsgs.length) {
      const views = headAsgs.map((a) => a.view).join(' · ');
      const row = el('div', { class: 'garment-row' + (O.selected === '__head__' ? ' sel' : '') }, [
        el('b', { text: 'Detached head' }), el('span', { class: 'small muted grow', text: `Base · ${views}` }),
      ]);
      row.addEventListener('click', () => { O.selected = O.selected === '__head__' ? null : '__head__'; O.mode = 'fit'; host.rerender(); });
      list.append(row);
    }
    for (const g of garmentList(host)) {
      const views = Object.keys(g.views).map((v) => (g.views[v].mirroredFrom ? `${v} (mirrored)` : v)).join(' · ');
      const row = el('div', { class: 'garment-row' + (O.selected === g.key ? ' sel' : '') }, [
        el('b', { text: g.name }), el('span', { class: 'small muted grow', text: `${SLOT_LABEL[g.slot]} · ${views}` }),
      ]);
      row.addEventListener('click', () => { O.selected = O.selected === g.key ? null : g.key; O.mode = 'fit'; host.rerender(); });
      list.append(row);
    }
    addC(card('Parts & garments on this sheet', [list, el('span', { class: 'small muted', text: 'Select one on the left to move / scale it on the body. Tag islands in Views & layers.' })]));
    if (O.selected === '__head__' && headAsgs.length) {
      addC(headFitCard(host, headAsgs));
    } else {
      const sel = garmentList(host).find((g) => g.key === O.selected);
      if (sel) addC(fitCard(host, sel), zonesCard(host, sel));
    }
  }

  // toolbar
  host.dom.toolbar.append(...[
    sessionLayered ? seg(null, [['fit', 'Fit on sheet'], ['preview', 'Dressed preview']], O.mode, (v) => { O.mode = v; O.zoom = 1; O.panX = 0; O.panY = 0; host.rerender(); }) : el('b', { class: 'small', text: 'Dressed preview' }),
    O.mode === 'preview' ? seg(null, [['front', 'Front'], ['back', 'Back']], O.view, (v) => { O.view = v; draw(); host.rerender(); }) : null,
    el('button', { class: 'ghost small', text: '−', title: 'Zoom out', onclick: () => zoomBy(1 / 1.25) }),
    el('button', { class: 'ghost small', text: `${Math.round(O.zoom * 100)}%`, title: 'Reset pan & zoom', onclick: () => { O.zoom = 1; O.panX = 0; O.panY = 0; draw(); host.rerender(); } }),
    el('button', { class: 'ghost small', text: '+', title: 'Zoom in', onclick: () => zoomBy(1.25) }),
    el('button', { class: (O.showRef ? '' : 'ghost ') + 'small', text: O.showRef ? '🖼 Example: ON' : '🖼 Example image', title: 'Show a reference / example character image alongside the placement canvas', onclick: async () => {
      O.showRef = !O.showRef;
      if (O.showRef && !O.refLibrary) {
        try {
          const lib = await host.api('/api/import/library');
          O.refLibrary = lib.items || [];
        } catch {
          O.refLibrary = [];
        }
      }
      if (O.showRef && !O.refImg && host.session) {
        await setRefImage(host.sess('/source.png'), host.session.sourceName || 'Current sheet');
      }
      host.rerender();
    } }),
    el('span', { class: 'grow' }),
    O.mode === 'fit' ? el('span', { class: 'small muted', text: O.paint.tool !== 'off' ? 'Painting zones — drag over garment · wheel to zoom · drag empty space or middle-drag to pan' : 'Select a garment on the left · drag to move · wheel to zoom · drag empty space or middle-drag to pan' }) : el('span', { class: 'small muted', text: 'Wheel to zoom · drag to pan' }),
  ].filter(Boolean));

  // inspector
  if (O.showRef) addI(referenceCard(host));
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

async function setRefImage(url, name) {
  const img = await loadImage(url);
  O.refImg = img ? { url, name, img } : null;
}

function referenceCard(host) {
  const { el, card } = host.ui;
  const sel = el('select');
  if (host.session) sel.add(new Option(`Current sheet (${host.session.sourceName || 'source'})`, '__source__'));
  for (const item of O.refLibrary || []) {
    sel.add(new Option(item.path, item.path));
  }
  if (O.refImg?.custom) sel.add(new Option(`Uploaded: ${O.refImg.name}`, '__custom__'));
  sel.value = O.refImg?.key || '__source__';
  sel.onchange = async () => {
    const v = sel.value;
    if (v === '__source__' && host.session) {
      await setRefImage(host.sess('/source.png'), host.session.sourceName || 'Current sheet');
      if (O.refImg) O.refImg.key = '__source__';
    } else if (v && v !== '__custom__') {
      await setRefImage(`/api/sprite?path=${encodeURIComponent(v)}`, v);
      if (O.refImg) O.refImg.key = v;
    }
    host.rerender();
  };
  const uploadBtn = el('button', { class: 'ghost small', text: 'Upload…', title: 'Pick a local reference image (e.g. the original finished character)', onclick: () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      const url = URL.createObjectURL(f);
      await setRefImage(url, f.name);
      if (O.refImg) {
        O.refImg.custom = true;
        O.refImg.key = '__custom__';
      }
      host.rerender();
    };
    inp.click();
  } });
  const imgEl = O.refImg
    ? el('img', { src: O.refImg.url, alt: O.refImg.name, style: 'width:100%;max-height:260px;object-fit:contain;background:#0b1120;border-radius:6px;border:1px solid #1e293b;' })
    : el('span', { class: 'small muted', text: 'Pick an example sheet or upload your original character image.' });
  return card('Example / reference image', [
    el('div', { class: 'btnrow' }, [sel, uploadBtn]),
    imgEl,
  ]);
}

function detachedHeadAssignments() {
  return (O.layout?.assignments || []).filter((a) => a.role === 'head' && a.view !== 'ignore');
}

function headPlacement(host, view) {
  const a = detachedHeadAssignments().find((x) => x.view === view);
  if (!a) return null;
  const isl = O.layout?.islands.find((i) => i.id === a.islandId);
  const img = O.imgs['isl' + a.islandId];
  const bv = host.build?.views?.find((v) => v.view === view);
  const part = bv?.parts?.find((p) => p.role === 'head');
  if (!isl || !part) return null;
  const baseOff = part.offset || { x: 0, y: 0 };
  const off = O.draftHead[view] || baseOff;
  const dx = off.x - baseOff.x;
  const dy = off.y - baseOff.y;
  const ox = part.origin.x + dx;
  const oy = part.origin.y + dy;
  return { view, islandId: a.islandId, img, x: ox, y: oy, w: part.width, h: part.height, offset: off };
}

function headFitCard(host, asgs) {
  const { el, card, seg } = host.ui;
  const v = asgs.some((a) => a.view === O.view) ? O.view : asgs[0].view;
  const hp = headPlacement(host, v);
  const userOff = host.settings?.rig?.[v]?.offsets?.head;
  const saveHeadOff = (off) => {
    O.draftHead = {};
    return host.patchSettings({ rig: { [v]: { offsets: { head: off } } } });
  };
  return card(`Fit: Detached head (${v})`, [
    asgs.length > 1 ? seg(null, [['front', 'Front'], ['back', 'Back']], v, (x) => { O.view = x; host.rerender(); }) : null,
    hp ? el('div', { class: 'btnrow' }, [
      ...[['←', -2, 0], ['→', 2, 0], ['↑', 0, -2], ['↓', 0, 2]].map(([t, dx, dy]) =>
        el('button', { class: 'ghost small', text: t, title: 'Nudge 2 px', onclick: () => saveHeadOff({ x: Math.round(hp.offset.x + dx), y: Math.round(hp.offset.y + dy) }) })
      ),
      userOff ? el('button', { class: 'ghost small', text: 'Auto-place', title: 'Reset head to automatic neck placement', onclick: () => saveHeadOff(null) }) : null,
    ]) : null,
    el('span', { class: 'small muted', text: 'Drag the cyan head box on the canvas to position the detached head over the neck.' }),
  ]);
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
  const baseK = Math.min(c.width / (x1 - x0 + 2 * m), c.height / (y1 - y0 + 2 * m));
  const k = baseK * O.zoom;
  const ox = (c.width - (x1 - x0) * k) / 2 - x0 * k + O.panX;
  const oy = (c.height - (y1 - y0) * k) / 2 - y0 * k + O.panY;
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
  // detached head box when selected
  if (O.selected === '__head__') {
    for (const a of detachedHeadAssignments()) {
      const hp = headPlacement(host, a.view);
      if (!hp) continue;
      if (hp.img && O.drag?.kind === 'head') {
        ctx.globalAlpha = 0.85;
        ctx.drawImage(hp.img, hp.x, hp.y, hp.w, hp.h);
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2 / k;
      ctx.setLineDash([6 / k, 4 / k]);
      ctx.strokeRect(hp.x, hp.y, hp.w, hp.h);
      ctx.setLineDash([]);
    }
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
    cx: c.width / 2 + O.panX,
    groundY: c.height * 0.93 + O.panY,
    scaleFactor: ((c.height * 0.85) / rigH) * O.zoom,
    garments,
    hiddenLayers: studio.hiddenLayers,
    faceSets: studio.assets.faceSets,
    forceSide: O.view,
  });
}

function zoomBy(factor, pivotClientX, pivotClientY) {
  const c = O.canvas;
  const prevZoom = O.zoom;
  const nextZoom = Math.max(0.4, Math.min(8, prevZoom * factor));
  if (Math.abs(nextZoom - prevZoom) < 1e-4) return;
  if (c && pivotClientX != null && pivotClientY != null) {
    const b = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const sx = (pivotClientX - b.left) * dpr;
    const sy = (pivotClientY - b.top) * dpr;
    const ratio = nextZoom / prevZoom;
    O.panX = sx - c.width / 2 - (sx - c.width / 2 - O.panX) * ratio;
    O.panY = sy - c.height / 2 - (sy - c.height / 2 - O.panY) * ratio;
  } else {
    const ratio = nextZoom / prevZoom;
    O.panX *= ratio;
    O.panY *= ratio;
  }
  O.zoom = nextZoom;
  draw();
  if (O.host) {
    const btn = [...O.host.dom.toolbar.querySelectorAll('button')].find((el) => el.title === 'Reset pan & zoom');
    if (btn) btn.textContent = `${Math.round(O.zoom * 100)}%`;
  }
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
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) O.spaceDown = true;
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') O.spaceDown = false;
  });
  c.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      zoomBy(factor, e.clientX, e.clientY);
    },
    { passive: false }
  );
  c.addEventListener('pointerdown', (e) => {
    const host = O.host;
    if (!host) return;
    // Middle-click, Space+drag, Alt+drag, or preview mode: pan the viewport
    if (e.button === 1 || O.spaceDown || e.altKey || O.mode !== 'fit' || !host.layers?.layered) {
      O.drag = { kind: 'pan', startX: e.clientX, startY: e.clientY, panX: O.panX, panY: O.panY };
      c.setPointerCapture(e.pointerId);
      return;
    }
    const p = toSheet(c, e);
    const k = O.cam?.k || 1;
    // zone painting (only affects currently selected garment)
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
    // Move ONLY the currently selected item (detached head or garment — never switch selection in the mover)
    if (O.selected === '__head__') {
      for (const a of detachedHeadAssignments()) {
        const hp = headPlacement(host, a.view);
        if (!hp) continue;
        if (p.x >= hp.x && p.x <= hp.x + hp.w && p.y >= hp.y && p.y <= hp.y + hp.h) {
          O.drag = { kind: 'head', view: a.view, start: p, offset: { ...hp.offset } };
          c.setPointerCapture(e.pointerId);
          return;
        }
      }
    } else if (O.selected) {
      const tags = (host.layers.tags || []).filter((t) => t.view !== 'ignore' && garmentKey(t) === O.selected);
      for (const t of tags.slice().reverse()) {
        const pl = placed(host, t);
        if (!pl) continue;
        const q = toLocal(pl, p);
        if (Math.abs(q.x) > pl.w / 2 || Math.abs(q.y) > pl.h / 2) continue;
        O.drag = { kind: 'garment', islands: tags.filter((x) => x.view === t.view).map((x) => x.islandId), start: p, fits: {} };
        for (const id of O.drag.islands) O.drag.fits[id] = { sx: 1, sy: 1, rot: 0, ...(host.layers.fits?.[id] || { dx: 0, dy: 0, scale: 1 }) };
        c.setPointerCapture(e.pointerId);
        return;
      }
    }
    // Dragging anywhere else pans the canvas without changing selection
    O.drag = { kind: 'pan', startX: e.clientX, startY: e.clientY, panX: O.panX, panY: O.panY };
    c.setPointerCapture(e.pointerId);
  });
  c.addEventListener('pointermove', (e) => {
    const d = O.drag;
    if (d?.kind === 'pan') {
      const dpr = window.devicePixelRatio || 1;
      O.panX = d.panX + (e.clientX - d.startX) * dpr;
      O.panY = d.panY + (e.clientY - d.startY) * dpr;
      draw();
      return;
    }
    const p = toSheet(c, e);
    if (O.stroke) {
      const last = O.stroke.points[O.stroke.points.length - 1];
      if (Math.hypot(last.x - p.x, last.y - p.y) >= 2) O.stroke.points.push({ x: Math.round(p.x), y: Math.round(p.y) });
      draw();
      return;
    }
    if (!d) return;
    if (d.kind === 'line') {
      O.draftLine = { key: d.key, y: Math.round(p.y) };
    } else if (d.kind === 'head') {
      const dx = Math.round(p.x - d.start.x);
      const dy = Math.round(p.y - d.start.y);
      O.draftHead[d.view] = { x: d.offset.x + dx, y: d.offset.y + dy };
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
    if (!d || d.kind === 'pan') return;
    if (d.kind === 'line' && O.draftLine) {
      const y = O.draftLine.y;
      O.draftLine = null;
      if (y !== d.band.line) await host.patchLayers({ bands: { [d.key]: { ...d.band, line: y } } });
      return;
    }
    if (d.kind === 'head') {
      const off = O.draftHead[d.view];
      O.draftHead = {};
      if (off && (off.x !== d.offset.x || off.y !== d.offset.y)) {
        await host.patchSettings({ rig: { [d.view]: { offsets: { head: off } } } });
      }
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
