// Puppet Maker studio shell: one Create / Edit workspace (docs/puppets/README.md).
//  - header: current document, Library, New from image, AI status
//  - the workspace itself is importer.js (build steps) + sections/*.js (outfit, face, animate)
//  - a live preview dock (right column) plays the current draft in every step
import { initImporter, showImporter, openPuppetDoc, openSessionById, newFromImage, getHost, ensureDraft } from './importer.js';
import { sections } from './sections/index.js';
import { renderPuppetFrame, preloadPuppet, preloadExtras, whenLoaded, loadImg } from './renderer.js';
import { Player, restFrameFor } from './playback.js';
import { drawClipScene } from './scene.js';
import { STRESS_CLIPS } from './stress.js';
import { resolveOutfit } from '../src/engine/layers.ts';
import { aiStatus, openAiPanel, openPromptStudio, onAiChange } from './ai.js';

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Shared assets (wardrobe, clips, animation set, face sets, props, items)
// ---------------------------------------------------------------------------

export const studio = {
  assets: null,
  library: null,
  /** Layer slots hidden in previews (outfit section toggles). */
  hiddenLayers: new Set(),
};
window.__studio = studio;

export async function loadAssets(force = false) {
  if (studio.assets && !force) return studio.assets;
  const res = await fetch('/api/assets?scope=merged');
  studio.assets = await res.json();
  return studio.assets;
}

async function loadLibrary() {
  const res = await fetch('/api/library?scope=merged');
  studio.library = await res.json();
  return studio.library;
}

/** Garments a puppet wears in previews: its outfit resolved against drafts + the wardrobe. */
export function garmentsFor(puppet, drafts = [], override = null) {
  if (!puppet || !studio.assets) return [];
  return resolveOutfit(puppet, [...drafts, ...studio.assets.wardrobe], override).garments;
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

function renderHeader(host) {
  const chip = $('docChip');
  if (!chip) return;
  const p = host?.puppet;
  if (host?.kind === 'session') {
    const name = host.settings?.output?.name || host.session?.sourceName || 'New puppet';
    chip.innerHTML = `<span class="tag draft">draft</span> <b>${escapeHtml(name)}</b> <span class="muted small">${escapeHtml(host.settings?.output?.id || '')}</span>`;
  } else if (host?.kind === 'puppet' && p) {
    const tag = p.origin === 'playground' ? '<span class="tag pg">playground</span>' : '<span class="tag master">master · read-only</span>';
    chip.innerHTML = `${tag} <b>${escapeHtml(p.name || p.id)}</b> <span class="muted small">${escapeHtml(p.id)}</span>`;
  } else {
    chip.innerHTML = '<span class="muted">No puppet open — pick one from the Library or start from an image</span>';
  }
}

function renderAiBadge() {
  const b = $('aiBtn');
  const st = aiStatus();
  b.textContent = st.hasKey ? (st.verified ? '✨ AI: Gemini ✓' : '✨ AI: key set') : '✨ AI: no key';
  b.className = 'ai-badge ' + (st.hasKey ? (st.verified ? 'ok' : 'set') : 'none');
  b.title = st.hasKey ? 'Gemini key stored in this browser only — click for AI tools' : 'Add your own Gemini API key to use the AI tools (your credits, stored in this browser only)';
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// ---------------------------------------------------------------------------
// Library overlay
// ---------------------------------------------------------------------------

let libFilter = 'all';

export async function openLibrary(filter = libFilter) {
  libFilter = filter;
  const ov = $('overlay');
  ov.hidden = false;
  ov.innerHTML = '<div class="ov-modal"><div class="ov-head"><b>Library</b><span class="muted small">Loading…</span></div></div>';
  const lib = await loadLibrary();
  const modal = document.createElement('div');
  modal.className = 'ov-modal';
  const head = document.createElement('div');
  head.className = 'ov-head';
  head.innerHTML = '<b>Library</b><span class="muted small">Open a puppet to edit or preview it · master puppets are read-only</span>';
  const close = document.createElement('button');
  close.className = 'ghost small';
  close.textContent = '✕ Close';
  close.onclick = () => (ov.hidden = true);
  head.append(close);
  modal.append(head);

  const filterBar = document.createElement('div');
  filterBar.className = 'lib-filter';
  const segWrap = document.createElement('div');
  segWrap.className = 'seg';
  for (const [k, label] of [['all', 'All'], ['hero', 'Heroes'], ['npc', 'NPCs'], ['monster', 'Monsters']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (libFilter === k) b.classList.add('on');
    b.onclick = () => openLibrary(k);
    segWrap.append(b);
  }
  filterBar.append(segWrap);
  modal.append(filterBar);

  const section = (title, items) => {
    const wrap = document.createElement('div');
    wrap.className = 'ov-section';
    wrap.innerHTML = `<h4>${title}</h4>`;
    const grid = document.createElement('div');
    grid.className = 'lib-grid';
    for (const it of items) grid.append(it);
    if (!items.length) grid.innerHTML = '<span class="muted small">Nothing here yet.</span>';
    wrap.append(grid);
    modal.append(wrap);
  };
  const tile = (title, sub, tags, onOpen, thumb) => {
    const d = document.createElement('div');
    d.className = 'lib-tile';
    d.innerHTML = `<div class="thumb"${thumb ? ` style="background-image:url('${thumb}')"` : ''}></div><b>${escapeHtml(title)}</b><span class="small muted">${escapeHtml(sub)}</span><div class="tags">${tags.join(' ')}</div>`;
    d.onclick = async () => {
      ov.hidden = true;
      await onOpen();
    };
    return d;
  };
  const puppetTile = (p) => {
    const cat = p.category || (p.composition === 'layered' ? 'hero' : 'npc');
    const t = tile(
      p.name,
      p.id,
      [
        `<span class="tag ${cat}">${cat}</span>`,
        p.origin === 'master' ? '<span class="tag master">master</span>' : '<span class="tag pg">playground</span>',
        p.composition === 'layered' ? '<span class="tag layered">layered</span>' : '<span class="tag single">single_image</span>',
        p.replaces ? `<span class="tag">replaces ${escapeHtml(p.replaces)}</span>` : '',
        p.replacedBy ? `<span class="tag warn">replaced by ${escapeHtml(p.replacedBy)}</span>` : '',
        !p.hasRig ? '<span class="tag warn">no rig</span>' : '',
      ].filter(Boolean),
      () => openPuppet(p),
      ''
    );
    if (p.hasRig) renderThumb(p.id, t.querySelector('.thumb'));
    return t;
  };
  const matchesCat = (p) => libFilter === 'all' || (p.category || (p.composition === 'layered' ? 'hero' : 'npc')) === libFilter;
  section('Playground puppets', lib.puppets.filter((p) => p.origin === 'playground' && matchesCat(p)).map(puppetTile));
  section('Master puppets (read-only)', lib.puppets.filter((p) => p.origin !== 'playground' && matchesCat(p)).map(puppetTile));
  section(
    'Drafts (import sessions)',
    lib.sessions.map((s) =>
      tile(s.name || s.sourceName, s.savedAs ? `saved as ${s.savedAs}` : `${s.width}×${s.height} · not saved yet`, ['<span class="tag draft">draft</span>'], () => openSessionById(s.id, 'layout'), `/api/import/sessions/${s.id}/source.png`)
    )
  );
  ov.innerHTML = '';
  ov.append(modal);
}

/** Draws a puppet (dressed, at rest, feature face) into a library tile. */
async function renderThumb(id, box) {
  try {
    const res = await fetch(`/api/puppets/${id}?scope=merged`);
    if (!res.ok) return;
    const { puppet } = await res.json();
    if (!puppet?.rig) return;
    const garments = garmentsFor(puppet);
    await whenLoaded([...preloadPuppet(puppet, ''), ...preloadExtras(garments, puppet.features, studio.assets.faceSets)]);
    const c = document.createElement('canvas');
    c.width = 220;
    c.height = 150;
    c.style.cssText = 'width:100%;height:100%;display:block';
    const rigH = puppet.rig.height || 550;
    renderPuppetFrame(c.getContext('2d'), restFrameFor(puppet), {
      puppet, clear: true, cx: c.width / 2, groundY: c.height - 6, scaleFactor: (c.height * 0.92) / rigH,
      garments, faceSets: studio.assets.faceSets,
    });
    box.append(c);
  } catch {
    /* a thumbnail is never worth an error */
  }
}

/** Opens a library puppet: imported ones reopen their import session, others open as a document. */
export async function openPuppet(entry, step = null) {
  try {
    if (entry.editable === 'session') {
      const res = await fetch(`/api/puppets/${entry.id}/edit`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      await openSessionById(data.id, step || 'outfit');
      return;
    }
    const res = await fetch(`/api/puppets/${entry.id}?scope=merged`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    if (!data.puppet.rig) throw new Error(`${entry.id} has no rig to preview.`);
    await openPuppetDoc(data.puppet, { editable: entry.origin === 'playground', step: step || 'animate' });
  } catch (err) {
    getHost().toast(err.message || String(err), 'bad');
  }
}

// ---------------------------------------------------------------------------
// Live preview dock
// ---------------------------------------------------------------------------

const dock = { canvas: null, player: null, key: '', anim: 'idle', view: 'auto', item: '', last: 0, physics: {}, pending: false, cycleT: 0, cycleIdx: 0 };

function setupDock() {
  const box = $('liveDock');
  box.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'dock-head';
  const sel = document.createElement('select');
  sel.id = 'dockAnim';
  sel.title = 'Animation played in the live preview';
  sel.onchange = () => {
    dock.anim = sel.value;
    dock.key = '';
  };
  const side = document.createElement('select');
  for (const [v, t] of [['auto', 'Auto'], ['front', 'Front'], ['back', 'Back']]) side.add(new Option(t, v));
  side.onchange = () => {
    dock.view = side.value;
    dock.key = '';
  };
  const item = document.createElement('select');
  item.id = 'dockItem';
  item.title = 'Held item in the live preview (checks the grip while you fit gloves and joints)';
  item.onchange = () => {
    dock.item = item.value;
    dock.key = '';
  };
  head.append(Object.assign(document.createElement('b'), { textContent: 'Live preview' }), sel, side, item);
  dock.canvas = document.createElement('canvas');
  dock.canvas.width = 300;
  dock.canvas.height = 250;
  dock.msg = document.createElement('div');
  dock.msg.className = 'small muted dock-msg';
  box.append(head, dock.canvas, dock.msg);
  requestAnimationFrame(dockTick);
}

function fillDockSelect() {
  const sel = $('dockAnim');
  if (!sel || !studio.assets || sel.options.length) return;
  const og1 = document.createElement('optgroup');
  og1.label = 'Clips';
  for (const c of studio.assets.clips) og1.append(new Option(c.name, 'clip:' + c.id));
  const og2 = document.createElement('optgroup');
  og2.label = 'Procedural';
  for (const p of studio.assets.presets) og2.append(new Option(p.name, 'preset:' + p.id));
  const og3 = document.createElement('optgroup');
  og3.label = 'Pose checks';
  og3.append(new Option('Cycle through all pose checks', 'stress:cycle'));
  for (const c of STRESS_CLIPS) og3.append(new Option(c.name, 'stress:' + c.id));
  sel.append(og1, og2, og3);
  sel.value = 'clip:idle';
  dock.anim = 'clip:idle';
  const item = $('dockItem');
  if (item && !item.options.length) {
    item.add(new Option('No item', ''));
    for (const it of studio.assets.heldItems || []) item.add(new Option(it.name, it.id));
  }
}

function dockSource() {
  const [kind, id] = dock.anim.split(':');
  if (kind === 'stress') {
    const clip = id === 'cycle' ? STRESS_CLIPS[dock.cycleIdx % STRESS_CLIPS.length] : STRESS_CLIPS.find((c) => c.id === id);
    return clip ? { kind: 'clip', clip } : null;
  }
  if (kind === 'preset') {
    const preset = studio.assets.presets.find((p) => p.id === id);
    return preset ? { kind: 'preset', preset } : null;
  }
  const clip = studio.assets.clips.find((c) => c.id === (id || 'idle'));
  return clip ? { kind: 'clip', clip } : null;
}

function dockTick(now) {
  requestAnimationFrame(dockTick);
  const host = getHost();
  const box = $('liveDock');
  if (!box || !dock.canvas) return;
  const wantDock = host.kind !== 'none' && !['animate', 'preview', 'source'].includes(host.step);
  box.hidden = !wantDock;
  if (!wantDock || !studio.assets) return;
  fillDockSelect();
  const puppet = host.build?.puppet;
  if (!puppet) {
    dock.msg.textContent = ['cut', 'rig', 'outfit', 'face'].includes(host.step) ? 'Building the draft…' : 'The preview appears once the body is cut (step 4).';
    const ctx = dock.canvas.getContext('2d');
    ctx.fillStyle = '#090d14';
    ctx.fillRect(0, 0, dock.canvas.width, dock.canvas.height);
    if (['cut', 'rig'].includes(host.step) && !dock.pending) {
      dock.pending = true;
      ensureDraft().finally(() => (dock.pending = false));
    }
    return;
  }
  const garments = garmentsFor(puppet, host.garments);
  if (dock.anim === 'stress:cycle' && now - dock.cycleT > 1600) {
    dock.cycleT = now;
    dock.cycleIdx++;
    dock.key = '';
  }
  const key = `${dock.anim}|${dock.view}|${dock.item}|${dock.cycleIdx}|${puppet.rig?.spriteRoot}|${JSON.stringify(puppet.features || null)}|${garments.map((g) => g.spriteRoot).join(',')}`;
  if (key !== dock.key) {
    dock.key = key;
    const src = dockSource();
    const propKind = src?.kind === 'clip' ? src.clip.requires?.prop : null;
    const prop = propKind ? studio.assets.props.find((pp) => pp.kind === propKind) || null : null;
    dock.player = src ? new Player(puppet, src, { view: dock.view, prop }) : null;
    dock.physics = {};
    const itemDef = (studio.assets.heldItems || []).find((i) => i.id === dock.item);
    whenLoaded([...preloadPuppet(puppet, ''), ...preloadExtras(garments, puppet.features, studio.assets.faceSets), ...Object.values(itemDef?.held?.views || {}).map((v) => loadImg(v.sprite + '.png'))]);
  }
  if (!dock.player) return;
  const dt = dock.last ? Math.min(0.1, (now - dock.last) / 1000) : 0;
  dock.last = now;
  const out = dock.player.step(dt);
  const c = dock.canvas;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#090d14';
  ctx.fillRect(0, 0, c.width, c.height);
  const rigH = puppet.rig?.height || 550;
  const src = dock.player.source;
  const clip = src.kind === 'clip' ? src.clip : null;
  const item = (studio.assets.heldItems || []).find((i) => i.id === dock.item) || null;
  drawClipScene(ctx, {
    puppet,
    clip,
    t: dock.player.t,
    frame: out.frame,
    width: c.width,
    height: c.height,
    cx: c.width / 2,
    groundY: c.height - 14,
    scaleFactor: (c.height * 0.8) / rigH,
    garments,
    hiddenLayers: studio.hiddenLayers,
    faceSets: studio.assets.faceSets,
    props: studio.assets.props,
    physics: dock.physics,
    item,
    itemVisible: item ? dock.player.itemShown !== false || !clip?.requires?.item : false,
  });
  dock.msg.textContent = puppet.composition === 'layered' ? `layered · ${garments.length} garment(s)` : 'single_image';
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

async function boot() {
  await loadAssets();
  setupDock();
  renderAiBadge();
  onAiChange(renderAiBadge);
  $('aiBtn').onclick = () => openAiPanel();
  $('promptGenBtn').onclick = () => openPromptStudio();
  $('libraryBtn').onclick = () => openLibrary();
  $('newBtn').onclick = () => newFromImage();
  $('overlay').addEventListener('click', (e) => {
    if (e.target === $('overlay')) $('overlay').hidden = true;
  });
  initImporter({
    sections,
    onRender: renderHeader,
    onNew: () => newFromImage(),
    masterPuppets: () => (studio.library?.puppets || []).filter((p) => p.origin !== 'playground'),
    faceSets: () => studio.assets?.faceSets || [],
    garmentsFor: (puppet, drafts) => garmentsFor(puppet, drafts),
    restorePuppet: async (id, step) => {
      const lib = studio.library || (await loadLibrary());
      const entry = lib.puppets.find((p) => p.id === id);
      if (entry) await openPuppet(entry, step);
      return !!entry;
    },
  });
  loadLibrary();
  await showImporter();
}

boot();
