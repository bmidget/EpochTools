import {
  GEAR_SLOT_LABELS,
  HERO_SLOT_LABELS,
  puppet2GearPrompt,
  puppet2HeroPrompt,
} from '/src/model.ts';
import {
  DEFAULT_IMAGE_MODELS,
  buildImageRequest,
  parseImageResponse,
} from '/pm-engine/gemini.ts';
import { resolveOutfit } from '/src/engine/layers.ts';
import {
  FACE_EXPRESSIONS,
  FACE_FEATURES,
  PAIRED_FEATURES,
  DEFAULT_PLACEMENT,
  PLACEMENT_LIMITS,
  withDefaults,
} from '/src/engine/face.ts';
import { renderPuppetFrame, preloadPuppet, preloadExtras, whenLoaded } from '/pm-ui/renderer.js';
import { Player, restFrameFor } from '/pm-ui/playback.js';

const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'text') n.textContent = v;
    else if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n[k] = v;
    else if (k === 'disabled' || k === 'checked' || k === 'hidden') n[k] = !!v;
    else n.setAttribute(k, String(v));
  }
  for (const c of children) if (c != null) n.append(c);
  return n;
}

function toast(msg, kind = 'ok') {
  const t = $('toast');
  t.textContent = msg;
  t.className = `toast ${kind}`;
  t.hidden = false;
  clearTimeout(toast._tm);
  toast._tm = setTimeout(() => (t.hidden = true), 3500);
}

const KEY_STORAGE = 'puppetMaker.gemini.key';
function getKey() {
  return localStorage.getItem(KEY_STORAGE) || '';
}
async function probeHubKey() {
  if (getKey()) return;
  try {
    const res = await fetch('/api/hub-gemini-key');
    const data = await res.json();
    if (data.available && data.key) localStorage.setItem(KEY_STORAGE, String(data.key).trim());
  } catch { /* standalone */ }
}

const S = {
  step: 'characters',
  character: null, // active character project
  characters: [], // list from /api/characters
  mode: 'hero', // 'hero' | 'gear'
  gearSlot: 'cloak',
  desc: '',
  heightFeet: 5,
  heightInches: 8,
  bodyType: 'standard',
  notes: '',
  styleRef: null, // { mimeType, data, name }
  genBusy: false,
  genResult: null,
  imageModel: DEFAULT_IMAGE_MODELS[0], // { mimeType, data }

  session: null, // { id, width, height, islands, project }
  sourceImg: null,
  cutoutImg: null,
  bgBackdrop: 'checker', // 'checker' | 'dark' | 'magenta' | 'original'
  bgTool: 'brush', // 'off' | 'brush' | 'lasso'
  bgOp: 'clear', // 'clear' | 'restore'
  bgRadius: 16,
  bgStroke: null, // active stroke being drawn
  bgHover: null, // { x, y } in sheet coords for brush cursor preview
  islandImgs: {}, // islandId -> HTMLImageElement
  selIsland: null,

  view: 'front', // 'front' | 'back'
  rigSub: 'cuts', // 'cuts' | 'position'
  activePart: 'head', // 'neck' | 'head' | 'hair' | gearId
  hairTool: 'off', // 'off' | 'brush' | 'lasso'
  hairBand: 'behind', // 'behind' | 'body'
  hairRadius: 18,
  hairStroke: null,
  drag: null,

  assets: { wardrobe: [], faceSets: [], clips: [], heroes: [] },
  animClip: 'walk',
  animEmotion: 'idle',
  animPlaying: true,
  faceFeature: 'eyes',
  linkBrows: true,
  animT: 0,
  previewRig: null, // { puppet, hairGarment, player, physics, garments, key }
  cam: { k: 1, ox: 0, oy: 0 },
};

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function blobToBase64(blob) {
  return new Promise((r) => {
    const fr = new FileReader();
    fr.onload = () => r(String(fr.result).replace(/^data:[^,]*,/, ''));
    fr.readAsDataURL(blob);
  });
}

async function api(url, opts) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function currentPrompt() {
  if (S.mode === 'hero') {
    return puppet2HeroPrompt({
      description: S.desc,
      heightFeet: S.heightFeet,
      heightInches: S.heightInches,
      bodyType: S.bodyType,
      notes: S.notes,
    });
  }
  return puppet2GearPrompt({
    description: S.desc,
    slot: S.gearSlot,
    bodyType: S.bodyType,
    notes: S.notes,
  });
}

async function loadCharacters() {
  try {
    const data = await api('/api/characters');
    S.characters = data.characters || [];
  } catch { /* ignore */ }
}

async function openCharacter(id) {
  const data = await api(`/api/characters/${id}`);
  S.character = data.character;
  S.mode = data.character.mode || 'hero';
  S.gearSlot = data.character.gearSlot || 'cloak';
  S.heightFeet = data.character.height?.feet ?? 5;
  S.heightInches = data.character.height?.inches ?? 8;
  S.bodyType = data.character.bodyType || 'standard';
  S.previewRig = null;
  if (data.session) {
    S.session = data.session;
    S.islandImgs = {};
    await reloadSessionImages();
    S.step = 'background';
  } else {
    S.session = null;
    S.cutoutImg = null;
    S.sourceImg = null;
    S.islandImgs = {};
    S.step = 'prompt';
  }
  render();
  toast(`Opened character "${S.character.name}"`, 'ok');
}

async function createSessionFromBase64(dataBase64, name) {
  if (S.character) {
    const res = await api(`/api/characters/${S.character.id}/source`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataBase64, name }),
    });
    S.character = res.character;
    S.session = res.session;
    S.islandImgs = {};
    await reloadSessionImages();
    S.step = 'background';
    render();
    toast(`Attached sheet to "${S.character.name}" (${res.session.islands.length} islands)`, 'ok');
    return;
  }
  const data = await api('/api/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      dataBase64,
      mode: S.mode,
      gearSlot: S.mode === 'gear' ? S.gearSlot : undefined,
      whiteFringe: 2,
    }),
  });
  S.session = data;
  S.islandImgs = {};
  await reloadSessionImages();
  S.step = 'background';
  render();
  toast(`Loaded sheet (${data.islands.length} islands detected)`, 'ok');
}

async function reloadSessionImages() {
  if (!S.session) return;
  const bust = `?v=${Date.now()}`;
  S.sourceImg = await loadImage(`/api/sessions/${S.session.id}/source.png${bust}`);
  S.cutoutImg = await loadImage(`/api/sessions/${S.session.id}/cutout.png${bust}`);
  await Promise.all(
    S.session.islands.map(async (isl) => {
      S.islandImgs[isl.id] = await loadImage(`/api/sessions/${S.session.id}/island/${isl.id}.png${bust}`);
    })
  );
}

async function patchProject(patch) {
  if (!S.session) return;
  try {
    const prevBg = JSON.stringify(S.session.project.bg);
    const prevFringe = S.session.project.whiteFringe;
    const data = await api(`/api/sessions/${S.session.id}/project`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    S.session = { ...S.session, ...data };
    if (JSON.stringify(S.session.project.bg) !== prevBg || S.session.project.whiteFringe !== prevFringe) {
      await reloadSessionImages();
    }
    render();
  } catch (e) {
    toast(e.message || String(e), 'bad');
  }
}

function islandIdFor(slot) {
  if (!S.session) return null;
  for (const [k, v] of Object.entries(S.session.project.assignments || {})) {
    if (v === slot) return Number(k);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Rendering panels
// ---------------------------------------------------------------------------

function render() {
  // Top nav
  for (const b of document.querySelectorAll('#stepNav button')) {
    b.classList.toggle('on', b.dataset.step === S.step);
  }
  const chip = $('charChip');
  const stBtn = $('statusBtn');
  if (S.character) {
    chip.textContent = `· ${S.character.name} (${S.character.id})`;
    stBtn.hidden = false;
    const isProd = S.character.status === 'production';
    stBtn.textContent = isProd ? '✅ In Production' : '📝 Draft';
    stBtn.onclick = async () => {
      const nextStatus = isProd ? 'draft' : 'production';
      const res = await api(`/api/characters/${S.character.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      S.character = res.character;
      if (S.session) S.session.project.status = nextStatus;
      await loadCharacters();
      render();
      toast(`Marked "${S.character.name}" as ${nextStatus}`, 'ok');
    };
  } else {
    chip.textContent = '· No character selected';
    stBtn.hidden = true;
  }
  const dl = $('downloadSrcBtn');
  if (S.session) {
    dl.hidden = false;
    dl.href = `/api/sessions/${S.session.id}/source.png`;
    dl.download = (S.session.sourceName || 'source').replace(/\.[^.]+$/, '') + '.png';
  } else {
    dl.hidden = true;
  }
  $('keyBtn').textContent = getKey() ? '🔑 Gemini: Ready' : '🔑 Set Gemini Key';

  const left = $('leftCol');
  const right = $('rightCol');
  const tb = $('toolbar');
  left.innerHTML = '';
  right.innerHTML = '';
  tb.innerHTML = '';

  $('stageEmpty').hidden = !!(S.session || (S.step === 'prompt' && S.genResult) || S.step === 'characters');

  if (S.step === 'characters') renderCharactersStep(left, right, tb);
  else if (S.step === 'prompt') renderPromptStep(left, right, tb);
  else if (S.step === 'background') renderBackgroundStep(left, right, tb);
  else if (S.step === 'islands') renderIslandsStep(left, right, tb);
  else if (S.step === 'rig') renderRigStep(left, right, tb);
  else if (S.step === 'animate') renderAnimateStep(left, right, tb);

  drawCanvas();
}

function renderCharactersStep(left, right, tb) {
  tb.append(el('span', { class: 'small muted', text: 'Start by creating or picking a Character — all edits stay inside that character.' }));

  const nameIn = el('input', { type: 'text', placeholder: 'Character name (e.g. Lyra the Ranger)' });
  let newMode = 'hero';
  let newStatus = 'draft';
  const modeSeg = el('div', { class: 'seg' }, [
    ['hero', '🧍 Hero'],
    ['gear', '🧥 Gear'],
  ].map(([k, l]) => el('button', {
    type: 'button',
    class: newMode === k ? 'on' : '',
    text: l,
    onclick: (e) => {
      newMode = k;
      for (const b of e.target.parentElement.children) b.classList.toggle('on', b === e.target);
    },
  })));
  const statusSeg = el('div', { class: 'seg' }, [
    ['draft', '📝 Draft'],
    ['production', '✅ In Production'],
  ].map(([k, l]) => el('button', {
    type: 'button',
    class: newStatus === k ? 'on' : '',
    text: l,
    onclick: (e) => {
      newStatus = k;
      for (const b of e.target.parentElement.children) b.classList.toggle('on', b === e.target);
    },
  })));

  const createBtn = el('button', {
    class: 'primary',
    text: '+ Create & Open Character',
    onclick: async () => {
      const name = nameIn.value.trim();
      if (!name) return toast('Enter a character name first.', 'bad');
      const res = await api('/api/characters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mode: newMode, status: newStatus }),
      });
      await loadCharacters();
      await openCharacter(res.character.id);
    },
  });

  left.append(el('div', { class: 'card' }, [
    el('h3', { text: 'New Character' }),
    el('label', { text: 'Name' }),
    nameIn,
    el('label', { text: 'Type' }),
    modeSeg,
    el('label', { text: 'Status' }),
    statusSeg,
    createBtn,
  ]));

  const rows = S.characters.length
    ? S.characters.map((ch) =>
        el('div', {
          class: 'island-row' + (S.character?.id === ch.id ? ' sel' : ''),
          onclick: () => openCharacter(ch.id),
        }, [
          el('div', { style: 'flex:1;' }, [
            el('div', { text: ch.name, style: 'font-weight:700;' }),
            el('div', { class: 'small muted', text: `${ch.id} · ${ch.mode} · ${ch.hasSource ? 'has sheet' : 'no sheet yet'}` }),
          ]),
          el('span', { class: 'small ' + (ch.status === 'production' ? 'ok' : 'muted'), text: ch.status === 'production' ? '✅ Prod' : '📝 Draft' }),
        ])
      )
    : [el('span', { class: 'small muted', text: 'No characters yet — create one on the left.' })];

  right.append(el('div', { class: 'card' }, [el('h3', { text: `Characters (${S.characters.length})` }), ...rows]));
}

function renderPromptStep(left, right, tb) {
  tb.append(el('span', { class: 'small muted', text: 'Step 1 — Generate a standardized Hero or Gear sheet, or upload one.' }));

  const modeSeg = el('div', { class: 'seg' }, [
    ['hero', '🧍 Hero Character'],
    ['gear', '🧥 Clothing / Gear'],
  ].map(([k, l]) => el('button', { type: 'button', class: S.mode === k ? 'on' : '', text: l, onclick: () => { S.mode = k; render(); } })));

  const descIn = el('textarea', { rows: '3', placeholder: S.mode === 'hero' ? 'e.g. An elven archer with warm skin and long blonde hair' : 'e.g. A forest-green hooded travel cloak with brass clasp' });
  descIn.value = S.desc;
  const promptOut = el('textarea', { class: 'mono', id: 'p2PromptOut' });
  promptOut.value = currentPrompt();
  descIn.oninput = () => { S.desc = descIn.value; promptOut.value = currentPrompt(); };

  const controls = [modeSeg, el('label', { text: 'Description' }), descIn];
  if (S.mode === 'hero') {
    const ft = el('input', { type: 'number', min: '1', max: '12', value: S.heightFeet });
    const inc = el('input', { type: 'number', min: '0', max: '11', step: '0.5', value: S.heightInches });
    ft.oninput = () => { S.heightFeet = Number(ft.value) || 5; promptOut.value = currentPrompt(); };
    inc.oninput = () => { S.heightInches = Number(inc.value) || 0; promptOut.value = currentPrompt(); };
    controls.push(el('div', { class: 'row' }, [
      el('div', {}, [el('label', { text: 'Height (ft)' }), ft]),
      el('div', {}, [el('label', { text: 'Inches' }), inc]),
    ]));
  } else {
    const slotSel = el('select', {});
    for (const [k, l] of [
      ['cloak', 'Cloak (sleeveless)'], ['jacket', 'Jacket (sleeved)'], ['shirt', 'Shirt'],
      ['pants', 'Pants'], ['boots', 'Boots (4-piece 2×2)'], ['gloves', 'Gloves (4-piece 2×2)'], ['hat', 'Hat'],
    ]) slotSel.append(el('option', { value: k, text: l }));
    slotSel.value = S.gearSlot;
    slotSel.onchange = () => { S.gearSlot = slotSel.value; promptOut.value = currentPrompt(); };
    controls.push(el('label', { text: 'Gear slot' }), slotSel);
  }

  const btSel = el('select', {});
  for (const [k, l] of [['standard', 'Standard'], ['slim', 'Slim'], ['curvy', 'Curvy'], ['stout', 'Stout']]) {
    btSel.append(el('option', { value: k, text: l }));
  }
  btSel.value = S.bodyType;
  btSel.onchange = () => { S.bodyType = btSel.value; promptOut.value = currentPrompt(); };
  controls.push(el('label', { text: 'Body type' }), btSel);

  const refIn = el('input', { type: 'file', accept: 'image/*' });
  refIn.onchange = async () => {
    const f = refIn.files?.[0];
    if (!f) return;
    S.styleRef = { mimeType: f.type || 'image/png', data: await blobToBase64(f), name: f.name };
    render();
  };
  controls.push(
    el('label', { text: 'Style reference image (attached to Gemini)' }),
    refIn,
    S.styleRef ? el('div', { class: 'row' }, [
      el('span', { class: 'small ok', text: `Attached: ${S.styleRef.name}` }),
      el('button', { class: 'ghost small fit', text: '✕ Clear', onclick: () => { S.styleRef = null; render(); } }),
    ]) : null
  );

  left.append(el('div', { class: 'card' }, [el('h3', { text: 'Prompt Settings' }), ...controls]));

  const uploadIn = el('input', { type: 'file', accept: 'image/*' });
  uploadIn.onchange = async () => {
    const f = uploadIn.files?.[0];
    if (!f) return;
    await createSessionFromBase64(await blobToBase64(f), f.name);
  };
  left.append(el('div', { class: 'card' }, [
    el('h3', { text: 'Or Upload Existing Sheet' }),
    uploadIn,
  ]));

  const copyBtn = el('button', {
    class: 'primary',
    text: '📋 Copy Prompt',
    onclick: async () => {
      await navigator.clipboard.writeText(promptOut.value);
      toast('Prompt copied to clipboard!', 'ok');
    },
  });
  const modelSel = el('select', { style: 'width:auto;' });
  for (const m of DEFAULT_IMAGE_MODELS) {
    const label = m === 'gemini-nano-banana-3'
      ? 'Nano Banana 3 (Latest)'
      : m === 'gemini-nano-banana-2.1'
        ? 'Nano Banana 2.1'
        : m === 'gemini-3-pro-image'
          ? 'Nano Banana Pro (Gemini 3 Pro Image)'
          : m === 'gemini-3.1-flash-image'
            ? 'Nano Banana 2 (3.1 Flash Image)'
            : m;
    modelSel.append(el('option', { value: m, text: label }));
  }
  modelSel.value = S.imageModel || DEFAULT_IMAGE_MODELS[0];
  modelSel.onchange = () => { S.imageModel = modelSel.value; };

  const runBtn = el('button', {
    class: 'ghost',
    text: S.genBusy ? 'Generating…' : '✨ Run with Gemini',
    disabled: !getKey() || S.genBusy,
    onclick: async () => {
      const model = S.imageModel || DEFAULT_IMAGE_MODELS[0];
      if (!confirm(`Send prompt to Gemini (${model})?`)) return;
      S.genBusy = true;
      render();
      try {
        const imgs = S.styleRef ? [{ mimeType: S.styleRef.mimeType, data: S.styleRef.data }] : [];
        const req = buildImageRequest(getKey(), model, promptOut.value, imgs, 'low');
        const res = await fetch(req.url, req.init);
        const parsed = parseImageResponse(await res.json());
        if (parsed.images.length) {
          S.genResult = parsed.images[0];
          toast('Image generated! Use it or download PNG.', 'ok');
        } else {
          toast(parsed.blocked || 'No image returned.', 'bad');
        }
      } catch (e) {
        toast(e.message || String(e), 'bad');
      } finally {
        S.genBusy = false;
        render();
      }
    },
  });

  const rightBtns = [copyBtn, modelSel, runBtn];
  if (S.genResult) {
    rightBtns.push(
      el('button', {
        class: 'primary',
        text: '→ Use Generated Sheet',
        onclick: () => createSessionFromBase64(S.genResult.data, `p2-${S.mode}.png`),
      }),
      el('a', {
        class: 'btn ghost small',
        href: `data:${S.genResult.mimeType};base64,${S.genResult.data}`,
        download: `p2-${S.mode}.png`,
        text: '⬇ Download PNG',
      })
    );
  }

  right.append(el('div', { class: 'card' }, [
    el('h3', { text: 'Generated Prompt' }),
    promptOut,
    el('div', { class: 'row' }, rightBtns),
  ]));
}

function renderBackgroundStep(left, right, tb) {
  if (!S.session) {
    left.append(el('div', { class: 'card' }, [el('span', { class: 'muted', text: 'Upload or generate a sheet in Step 1 first.' })]));
    return;
  }
  const bg = S.session.project.bg || { mode: 'auto', tolerance: 28, whiteFringe: S.session.project.whiteFringe ?? 2 };
  tb.append(
    el('span', { class: 'small muted', text: 'Backdrop:' }),
    el('div', { class: 'seg' }, [
      ['checker', 'Checker'],
      ['dark', 'Dark'],
      ['magenta', 'Magenta (halos)'],
      ['original', 'Original'],
    ].map(([k, l]) => el('button', { type: 'button', class: S.bgBackdrop === k ? 'on' : '', text: l, onclick: () => { S.bgBackdrop = k; render(); } }))),
    el('button', { class: 'primary small', text: 'Next: Assign Islands →', onclick: () => { S.step = 'islands'; render(); } })
  );

  const modeSeg = el('div', { class: 'seg' }, [
    ['auto', 'Auto'],
    ['solid', 'Solid / White'],
    ['checker', 'Checkerboard'],
    ['alpha', 'Keep Alpha'],
  ].map(([k, l]) => el('button', {
    type: 'button',
    class: bg.mode === k ? 'on' : '',
    text: l,
    onclick: () => patchProject({ bg: { ...bg, mode: k } }),
  })));

  const tolIn = el('input', { type: 'range', min: '5', max: '80', step: '1', value: bg.tolerance });
  const tolVal = el('span', { class: 'small muted', text: `${bg.tolerance}` });
  tolIn.oninput = () => (tolVal.textContent = tolIn.value);
  tolIn.onchange = () => patchProject({ bg: { ...bg, tolerance: Number(tolIn.value) || 28 } });

  const fringeIn = el('input', { type: 'range', min: '0', max: '5', step: '1', value: bg.whiteFringe });
  const fringeVal = el('span', { class: 'small muted', text: `${bg.whiteFringe} px` });
  fringeIn.oninput = () => (fringeVal.textContent = `${fringeIn.value} px`);
  fringeIn.onchange = () => patchProject({ whiteFringe: Number(fringeIn.value) || 0, bg: { ...bg, whiteFringe: Number(fringeIn.value) || 0 } });

  left.append(el('div', { class: 'card' }, [
    el('h3', { text: 'Clear Background' }),
    el('label', { text: 'Removal mode' }),
    modeSeg,
    el('div', { class: 'row' }, [el('label', { text: 'Color tolerance' }), tolVal]),
    tolIn,
    el('div', { class: 'row' }, [el('label', { text: 'White-fringe peel' }), fringeVal]),
    fringeIn,
  ]));

  const strokes = bg.strokes || [];
  const toolSeg = el('div', { class: 'seg' }, [
    ['brush', '🖌 Paint'],
    ['lasso', '⬚ Lasso'],
    ['off', 'Off'],
  ].map(([k, l]) => el('button', { type: 'button', class: S.bgTool === k ? 'on' : '', text: l, onclick: () => { S.bgTool = k; render(); } })));

  const opSeg = el('div', { class: 'seg' }, [
    ['clear', 'Clear (Erase)'],
    ['restore', 'Unclear (Restore)'],
  ].map(([k, l]) => el('button', { type: 'button', class: S.bgOp === k ? 'on' : '', text: l, onclick: () => { S.bgOp = k; render(); } })));

  const radIn = el('input', { type: 'range', min: '4', max: '60', step: '2', value: S.bgRadius });
  const radVal = el('span', { class: 'small muted', text: `${S.bgRadius} px` });
  radIn.oninput = () => { S.bgRadius = Number(radIn.value) || 16; radVal.textContent = `${S.bgRadius} px`; };

  left.append(el('div', { class: 'card' }, [
    el('h3', { text: 'Manual Paint & Lasso' }),
    el('label', { text: 'Tool' }),
    toolSeg,
    el('label', { text: 'Action' }),
    opSeg,
    S.bgTool === 'brush' ? el('div', { class: 'row' }, [el('label', { text: 'Brush size' }), radVal]) : null,
    S.bgTool === 'brush' ? radIn : null,
    el('div', { class: 'row' }, [
      el('button', {
        class: 'ghost small',
        text: `↩ Undo (${strokes.length})`,
        disabled: !strokes.length,
        onclick: () => patchProject({ bg: { ...bg, strokes: strokes.slice(0, -1) } }),
      }),
      el('button', {
        class: 'ghost small',
        text: 'Clear strokes',
        disabled: !strokes.length,
        onclick: () => patchProject({ bg: { ...bg, strokes: [] } }),
      }),
    ]),
  ]));

  right.append(el('div', { class: 'card' }, [
    el('h3', { text: 'Status' }),
    el('span', { class: 'small ok', text: `${S.session.islands.length} islands detected` }),
    el('span', { class: 'small muted', text: 'Switch Backdrop to Magenta to spot any leftover white halos, then adjust White-fringe peel or Tolerance.' }),
  ]));
}

function renderIslandsStep(left, right, tb) {
  if (!S.session) {
    left.append(el('div', { class: 'card' }, [el('span', { class: 'muted', text: 'Upload or generate a sheet in Step 1 first.' })]));
    return;
  }
  const proj = S.session.project;
  tb.append(
    el('span', { class: 'small muted', text: `Sheet: ${S.session.width}×${S.session.height} · ${S.session.islands.length} islands` }),
    proj.mode === 'gear' && (proj.gearSlot === 'boots' || proj.gearSlot === 'gloves')
      ? el('button', {
          class: 'primary small',
          text: `⚡ Auto-Assign 2×2 (LF/RF/LB/RB)`,
          onclick: async () => {
            const res = await api(`/api/sessions/${S.session.id}/auto-2x2`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ kind: proj.gearSlot }),
            });
            S.session.project = res.project;
            render();
            toast(`Assigned 2×2 ${proj.gearSlot} grid!`, 'ok');
          },
        })
      : null,
    el('button', { class: 'primary small', text: 'Next: Cut & Position →', onclick: () => { S.step = 'rig'; render(); } })
  );

  const fringeIn = el('input', { type: 'number', min: '0', max: '5', value: proj.whiteFringe });
  fringeIn.onchange = () => patchProject({ whiteFringe: Number(fringeIn.value) || 0 });
  left.append(el('div', { class: 'card' }, [
    el('h3', { text: 'Background Cleanup' }),
    el('label', { text: 'White-fringe peel (px)' }),
    fringeIn,
    el('span', { class: 'small muted', text: 'Click any island on the sheet or in the list on the right to assign its exact slot.' }),
  ]));

  const slotMap = proj.mode === 'hero' ? HERO_SLOT_LABELS : GEAR_SLOT_LABELS;
  const rows = S.session.islands.map((isl) => {
    const sel = el('select', {});
    for (const [k, l] of Object.entries(slotMap)) sel.append(el('option', { value: k, text: l }));
    sel.value = proj.assignments[String(isl.id)] || 'ignore';
    sel.onchange = () => {
      const next = { ...proj.assignments, [String(isl.id)]: sel.value };
      patchProject({ assignments: next });
    };
    const img = el('img', { src: `/api/sessions/${S.session.id}/island/${isl.id}.png` });
    const row = el('div', { class: 'island-row' + (S.selIsland === isl.id ? ' sel' : '') }, [
      img,
      el('span', { class: 'small muted', text: `#${isl.id}` }),
      sel,
    ]);
    row.onclick = (e) => {
      if (e.target.tagName !== 'SELECT') { S.selIsland = isl.id; render(); }
    };
    return row;
  });
  right.append(el('div', { class: 'card' }, [el('h3', { text: 'Islands' }), ...rows]));
}

function renderRigStep(left, right, tb) {
  if (!S.session) {
    left.append(el('div', { class: 'card' }, [el('span', { class: 'muted', text: 'Load a sheet first.' })]));
    return;
  }
  const proj = S.session.project;
  const vs = proj.views[S.view];

  tb.append(
    el('div', { class: 'seg' }, [
      ['front', 'Front View'],
      ['back', 'Back View'],
    ].map(([k, l]) => el('button', { type: 'button', class: S.view === k ? 'on' : '', text: l, onclick: () => { S.view = k; render(); } }))),
    el('div', { class: 'seg' }, [
      ['cuts', 'A. Body Cuts & Bend Dots'],
      ['position', 'B. Position Neck / Head / Hair & Pivots'],
    ].map(([k, l]) => el('button', { type: 'button', class: S.rigSub === k ? 'on' : '', text: l, onclick: () => { S.rigSub = k; render(); } }))),
    el('button', { class: 'primary small', text: 'Next: Animate & Save →', onclick: () => { S.step = 'animate'; render(); } })
  );

  if (S.rigSub === 'cuts') {
    left.append(el('div', { class: 'card' }, [
      el('h3', { text: `Socket Cuts (${S.view})` }),
      el('span', { class: 'small muted', text: 'Drag cyan socket endpoints (Shoulder L/R, Hip L/R, Crotch). Arms and legs remain UN-CUT.' }),
      el('span', { class: 'small muted', text: 'Drag emerald bend dots (Elbow, Wrist, Knee, Ankle) for smooth soft-joint bending.' }),
    ]));
  } else {
    const partChoices = [['neck', 'Neck'], ['head', 'Head'], ['hair', 'Hair']];
    for (const gId of Object.values(proj.outfit || {})) {
      if (gId && !partChoices.some(([k]) => k === gId)) partChoices.push([gId, `Gear: ${gId}`]);
    }
    const partSeg = el('div', { class: 'seg' }, partChoices.map(([k, l]) =>
      el('button', { type: 'button', class: S.activePart === k ? 'on' : '', text: l, onclick: () => { S.activePart = k; render(); } })
    ));

    const curT =
      S.activePart === 'neck' || S.activePart === 'head' || S.activePart === 'hair'
        ? vs.parts[S.activePart]
        : (vs.gearOffsets[S.activePart] ||= { x: 150, y: 150, scale: 1, rot: 0, pivotX: 0.5, pivotY: 0.5 });

    const updateT = (patch) => {
      const nextViews = structuredClone(proj.views);
      if (S.activePart === 'neck' || S.activePart === 'head' || S.activePart === 'hair') {
        nextViews[S.view].parts[S.activePart] = { ...curT, ...patch };
      } else {
        nextViews[S.view].gearOffsets[S.activePart] = { ...curT, ...patch };
      }
      patchProject({ views: nextViews });
    };

    const scaleIn = el('input', { type: 'number', step: '0.05', min: '0.2', max: '3', value: curT.scale });
    scaleIn.onchange = () => updateT({ scale: Number(scaleIn.value) || 1 });
    const rotIn = el('input', { type: 'number', step: '1', min: '-180', max: '180', value: curT.rot });
    rotIn.onchange = () => updateT({ rot: Number(rotIn.value) || 0 });

    const nudgeRow = el('div', { class: 'row' }, [
      ['←', -2, 0], ['→', 2, 0], ['↑', 0, -2], ['↓', 0, 2],
    ].map(([t, dx, dy]) => el('button', { class: 'ghost small', text: t, onclick: () => updateT({ x: curT.x + dx, y: curT.y + dy }) })));

    const items = [
      el('h3', { text: `Position (${S.view})` }),
      partSeg,
      nudgeRow,
      el('div', { class: 'row' }, [
        el('div', {}, [el('label', { text: 'Scale' }), scaleIn]),
        el('div', {}, [el('label', { text: 'Rotate (deg)' }), rotIn]),
      ]),
      el('span', { class: 'small muted', text: `Pivot: (${curT.pivotX.toFixed(2)}, ${curT.pivotY.toFixed(2)}) — drag the yellow ● dot on the canvas to adjust.` }),
    ];

    if (S.activePart === 'hair') {
      const hStrokes = vs.hairStrokes || [];
      const bandSeg = el('div', { class: 'seg' }, [
        ['face', 'Over head (face)'],
        ['behind', 'Behind body'],
      ].map(([b, l]) => el('button', { type: 'button', class: (curT.band || 'face') === b ? 'on' : '', text: l, onclick: () => updateT({ band: b }) })));
      const hToolSeg = el('div', { class: 'seg' }, [
        ['off', 'Move Hair'],
        ['brush', '🖌 Paint Behind'],
        ['lasso', '⬚ Lasso Behind'],
      ].map(([k, l]) => el('button', { type: 'button', class: S.hairTool === k ? 'on' : '', text: l, onclick: () => { S.hairTool = k; render(); } })));
      const hBandSeg = el('div', { class: 'seg' }, [
        ['behind', 'Behind body'],
        ['body', 'Over head'],
      ].map(([k, l]) => el('button', { type: 'button', class: S.hairBand === k ? 'on' : '', text: l, onclick: () => { S.hairBand = k; render(); } })));
      items.push(
        el('label', { text: 'Default hair layer' }),
        bandSeg,
        el('label', { text: 'Paint hair behind body' }),
        hToolSeg,
        S.hairTool !== 'off' ? hBandSeg : null,
        el('div', { class: 'row' }, [
          el('button', {
            class: 'ghost small',
            text: `↩ Undo mask (${hStrokes.length})`,
            disabled: !hStrokes.length,
            onclick: () => {
              const nextViews = structuredClone(proj.views);
              nextViews[S.view].hairStrokes = hStrokes.slice(0, -1);
              patchProject({ views: nextViews });
            },
          }),
          el('button', {
            class: 'ghost small',
            text: 'Clear mask',
            disabled: !hStrokes.length,
            onclick: () => {
              const nextViews = structuredClone(proj.views);
              nextViews[S.view].hairStrokes = [];
              patchProject({ views: nextViews });
            },
          }),
        ])
      );
    }

    left.append(el('div', { class: 'card' }, items));
  }

  right.append(el('div', { class: 'card' }, [
    el('h3', { text: 'Tips' }),
    el('span', { class: 'small muted', text: 'Front and Back views are edited completely separately so parts never collide or stretch.' }),
  ]));
}

const PROCEDURAL_PRESETS = {
  idle: { duration: 4, events: [{ t: 0, type: 'setState', state: 'Idle' }] },
  walk: { gait: 'natural', duration: 4, events: [{ t: 0, type: 'setState', state: 'Walk' }] },
  run: { gait: 'run', duration: 4, events: [{ t: 0, type: 'setState', state: 'Walk' }] },
  jump: { duration: 2.2, events: [{ t: 0, type: 'setState', state: 'Jump' }, { t: 1.2, type: 'setState', state: 'Idle' }] },
};

async function ensurePreviewRig(force = false) {
  if (!S.session || S.session.project.mode !== 'hero') return;
  const vs = S.session.project.views[S.view];
  const key = `${S.session.id}:${S.view}:${S.animClip}:${JSON.stringify(vs?.limbLayer || {})}:${JSON.stringify(S.session.project.features || {})}:${JSON.stringify(S.session.project.outfit || {})}`;
  if (!force && S.previewRig?.key === key) return;
  try {
    const data = await api(`/api/sessions/${S.session.id}/preview-rig`);
    const puppet = data.puppet;
    const wardrobe = [...S.assets.wardrobe, ...(data.hairGarment ? [data.hairGarment] : [])];
    const garments = resolveOutfit(puppet, wardrobe).garments;
    const clipObj = (S.assets.clips || []).find((c) => c.id === S.animClip);
    const source = clipObj
      ? { kind: 'clip', clip: clipObj }
      : { kind: 'preset', preset: PROCEDURAL_PRESETS[S.animClip] || PROCEDURAL_PRESETS.walk };
    const player = new Player(puppet, source, { view: S.view });
    S.previewRig = { puppet, hairGarment: data.hairGarment, garments, player, physics: {}, key };
    await whenLoaded([...preloadPuppet(puppet, ''), ...preloadExtras(garments, puppet.features, S.assets.faceSets)]);
    drawCanvas();
  } catch (e) {
    toast(`Preview rig: ${e.message || String(e)}`, 'bad');
  }
}

function renderAnimateStep(left, right, tb) {
  if (!S.session) {
    left.append(el('div', { class: 'card' }, [el('span', { class: 'muted', text: 'Load a sheet first.' })]));
    return;
  }
  const proj = S.session.project;
  void ensurePreviewRig(false);

  const clipSel = el('select', { style: 'width:auto;' });
  for (const [k, l] of [['idle', 'Idle (procedural)'], ['walk', 'Walk (procedural)'], ['run', 'Run (procedural)'], ['jump', 'Jump (procedural)']]) {
    clipSel.append(el('option', { value: k, text: l }));
  }
  for (const c of S.assets.clips || []) {
    clipSel.append(el('option', { value: c.id, text: `Clip: ${c.name || c.id}` }));
  }
  clipSel.value = S.animClip;
  clipSel.onchange = () => { S.animClip = clipSel.value; S.previewRig = null; render(); };

  const emoSel = el('select', { style: 'width:auto;' });
  for (const em of FACE_EXPRESSIONS) {
    emoSel.append(el('option', { value: em, text: `Mood: ${em}` }));
  }
  emoSel.value = S.animEmotion;
  emoSel.onchange = () => { S.animEmotion = emoSel.value; drawCanvas(); };

  tb.append(
    el('div', { class: 'seg' }, [['front', 'Front'], ['back', 'Back']].map(([k, l]) =>
      el('button', { type: 'button', class: S.view === k ? 'on' : '', text: l, onclick: () => { S.view = k; S.previewRig = null; render(); } })
    )),
    clipSel,
    emoSel,
    el('button', { class: 'ghost small', text: S.animPlaying ? '⏸ Pause' : '▶ Play', onclick: () => { S.animPlaying = !S.animPlaying; render(); } }),
    el('button', { class: 'ghost small', text: '↻ Rebuild Preview', onclick: () => ensurePreviewRig(true) })
  );

  const idIn = el('input', { type: 'text', value: proj.id });
  idIn.onchange = () => patchProject({ id: idIn.value });
  const nameIn = el('input', { type: 'text', value: proj.name });
  nameIn.onchange = () => patchProject({ name: nameIn.value });
  const ftIn = el('input', { type: 'number', min: '1', max: '12', value: proj.height.feet });
  const inIn = el('input', { type: 'number', min: '0', max: '11', step: '0.5', value: proj.height.inches });
  ftIn.onchange = () => patchProject({ height: { feet: Number(ftIn.value) || 5, inches: proj.height.inches } });
  inIn.onchange = () => patchProject({ height: { feet: proj.height.feet, inches: Number(inIn.value) || 0 } });

  const saveBtn = el('button', {
    class: 'primary',
    text: proj.mode === 'hero' ? '💾 Save Hero to Playground' : '💾 Save Gear to Wardrobe',
    onclick: async () => {
      try {
        const res = await api(`/api/sessions/${S.session.id}/save`, { method: 'POST' });
        toast(
          res.mode === 'hero'
            ? `Saved Hero "${res.puppetId}" (${res.sprites.length} sprites) to playground!`
            : `Saved Gear "${res.garmentId}" to wardrobe!`,
          'ok'
        );
      } catch (e) {
        toast(e.message || String(e), 'bad');
      }
    },
  });

  left.append(el('div', { class: 'card' }, [
    el('h3', { text: 'Export Settings (Playground)' }),
    el('label', { text: 'ID (lowercase + underscores)' }), idIn,
    el('label', { text: 'Display Name' }), nameIn,
    el('div', { class: 'row' }, [
      el('div', {}, [el('label', { text: 'Height (ft)' }), ftIn]),
      el('div', {}, [el('label', { text: 'Inches' }), inIn]),
    ]),
    saveBtn,
  ]));

  // Editable Limb Layering (Front of Torso vs Behind Torso)
  const vsAnim = proj.views[S.view];
  const defLayer = S.view === 'back'
    ? { arm_l: 'behind', arm_r: 'front', leg_l: 'behind', leg_r: 'front' }
    : { arm_l: 'front', arm_r: 'behind', leg_l: 'front', leg_r: 'behind' };
  const curLayer = { ...defLayer, ...(vsAnim.limbLayer || {}) };
  const limbRows = [
    ['arm_l', 'Char Right Arm (viewer left)'],
    ['leg_l', 'Char Right Leg (viewer left)'],
    ['arm_r', 'Char Left Arm (viewer right)'],
    ['leg_r', 'Char Left Leg (viewer right)'],
  ].map(([k, lbl]) => {
    const val = curLayer[k];
    return el('div', { class: 'row', style: 'justify-content:space-between;align-items:center;margin-top:4px;' }, [
      el('span', { class: 'small', text: lbl }),
      el('div', { class: 'seg' }, [
        el('button', {
          type: 'button',
          class: val === 'front' ? 'on' : '',
          text: 'Front',
          onclick: async () => {
            vsAnim.limbLayer = { ...curLayer, [k]: 'front' };
            await patchProject({ views: proj.views });
            S.previewRig = null;
            render();
          },
        }),
        el('button', {
          type: 'button',
          class: val === 'behind' ? 'on' : '',
          text: 'Behind',
          onclick: async () => {
            vsAnim.limbLayer = { ...curLayer, [k]: 'behind' };
            await patchProject({ views: proj.views });
            S.previewRig = null;
            render();
          },
        }),
      ]),
    ]);
  });
  left.append(el('div', { class: 'card' }, [
    el('h3', { text: `Limb Layering (${S.view})` }),
    el('span', { class: 'small muted', text: 'Set each limb in front of or behind the torso.' }),
    ...limbRows,
  ]));

  // Full Puppet 1 Expression & Face Engine (Feature tabs, set pickers, placement sliders, link brows, expression preview)
  const activeFeat = S.faceFeature || 'eyes';
  const featTabs = el('div', { class: 'seg', style: 'margin-bottom:6px;' }, FACE_FEATURES.map((f) =>
    el('button', {
      type: 'button',
      class: activeFeat === f ? 'on' : '',
      text: f[0].toUpperCase() + f.slice(1),
      onclick: () => { S.faceFeature = f; render(); },
    })
  ));

  const setSel = el('select', {});
  setSel.append(el('option', { value: '', text: `— None (${activeFeat}) —` }));
  for (const fs of (S.assets.faceSets || []).filter((x) => x.feature === activeFeat)) {
    setSel.append(el('option', { value: fs.id, text: fs.name || fs.id }));
  }
  const curFeat = proj.features?.[activeFeat] || null;
  setSel.value = curFeat?.set || '';
  setSel.onchange = () => {
    const next = { ...(proj.features || {}) };
    if (setSel.value) next[activeFeat] = { ...DEFAULT_PLACEMENT[activeFeat], ...(next[activeFeat] || {}), set: setSel.value };
    else delete next[activeFeat];
    S.previewRig = null;
    patchProject({ features: next });
  };

  const applyPlacement = (patch, persist) => {
    const next = { ...(proj.features || {}) };
    const prev = withDefaults(activeFeat, next[activeFeat] || {});
    const updated = { ...prev, ...patch, set: next[activeFeat]?.set };
    next[activeFeat] = updated;
    if (activeFeat === 'eyes' && S.linkBrows && next.brows?.set) {
      const dx = (updated.x ?? prev.x) - (prev.x ?? 0);
      const dy = (updated.y ?? prev.y) - (prev.y ?? 0);
      if (dx || dy) {
        const bp = withDefaults('brows', next.brows);
        next.brows = { ...bp, x: +(bp.x + dx).toFixed(4), y: +(bp.y + dy).toFixed(4), set: next.brows.set };
      }
    }
    proj.features = next;
    if (S.previewRig?.puppet) S.previewRig.puppet.features = next;
    drawCanvas();
    if (persist) patchProject({ features: next });
  };

  const faceChildren = [
    el('h3', { text: 'Expression & Face Engine' }),
    featTabs,
    el('label', { text: `${activeFeat} set` }),
    setSel,
  ];

  if (curFeat?.set) {
    const pl = withDefaults(activeFeat, curFeat);
    const L = PLACEMENT_LIMITS;
    const mkSlider = (label, key, min, max, step, fmt) => {
      const valSpan = el('span', { class: 'small muted', text: fmt(pl[key] ?? 0) });
      const inp = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(pl[key] ?? 0) });
      inp.oninput = () => {
        const v = Number(inp.value);
        valSpan.textContent = fmt(v);
        applyPlacement({ [key]: v }, false);
      };
      inp.onchange = () => applyPlacement({ [key]: Number(inp.value) }, true);
      return el('div', { style: 'margin-top:4px;' }, [
        el('div', { class: 'row', style: 'justify-content:space-between;' }, [el('label', { text: label }), valSpan]),
        inp,
      ]);
    };

    faceChildren.push(
      mkSlider('Left ↔ Right', 'x', L.x[0], L.x[1], 0.005, (v) => Math.round(v * 100) + '%'),
      mkSlider('Up ↕ Down', 'y', L.y[0], L.y[1], 0.005, (v) => Math.round(v * 100) + '%'),
      mkSlider('Size', 'size', L.size[0], L.size[1], 0.01, (v) => v.toFixed(2) + '×'),
      mkSlider(activeFeat === 'eyes' ? 'Width (each eye)' : 'Width', 'width', L.width[0], L.width[1], 0.01, (v) => v.toFixed(2) + '×'),
      ...(PAIRED_FEATURES.includes(activeFeat)
        ? [mkSlider(activeFeat === 'eyes' ? 'Eye spacing' : 'Brow spacing', 'spacing', L.spacing[0], L.spacing[1], 0.005, (v) => Math.round(v * 100) + '%')]
        : []),
      mkSlider('Tilt', 'rotation', L.rotation[0], L.rotation[1], 1, (v) => v + '°'),
      ...(activeFeat === 'eyes' && proj.features?.brows?.set
        ? [el('label', { class: 'row', style: 'gap:6px;margin-top:6px;align-items:center;' }, [
            el('input', { type: 'checkbox', checked: S.linkBrows, onchange: (e) => { S.linkBrows = e.target.checked; } }),
            el('span', { class: 'small', text: 'Brows follow the eyes' }),
          ])]
        : []),
      el('div', { class: 'row', style: 'margin-top:6px;' }, [
        el('button', {
          type: 'button',
          class: 'ghost small',
          text: '↺ Reset placement',
          onclick: () => { applyPlacement({ ...DEFAULT_PLACEMENT[activeFeat] }, true); render(); },
        }),
      ])
    );
  }

  // Quick expression buttons
  faceChildren.push(
    el('label', { text: 'Test Expression', style: 'margin-top:8px;' }),
    el('div', { style: 'display:flex;flex-wrap:wrap;gap:4px;' }, FACE_EXPRESSIONS.map((em) =>
      el('button', {
        type: 'button',
        class: S.animEmotion === em ? 'primary small' : 'ghost small',
        text: em,
        onclick: () => { S.animEmotion = em; render(); drawCanvas(); },
      })
    ))
  );

  right.append(el('div', { class: 'card' }, faceChildren));

  // Equip wardrobe gear preview
  const slots = ['pants', 'shoes', 'shirt', 'jacket', 'gloves', 'hat'];
  const gearRows = slots.map((slot) => {
    const sel = el('select', {});
    sel.append(el('option', { value: '', text: `— None (${slot}) —` }));
    for (const g of S.assets.wardrobe.filter((x) => x.slot === slot)) {
      sel.append(el('option', { value: g.id, text: g.name }));
    }
    sel.value = proj.outfit?.[slot] || '';
    sel.onchange = () => { S.previewRig = null; patchProject({ outfit: { ...proj.outfit, [slot]: sel.value || null } }); };
    return el('div', {}, [el('label', { text: slot }), sel]);
  });
  right.append(el('div', { class: 'card' }, [el('h3', { text: 'Test Wardrobe Gear' }), ...gearRows]));
}

// ---------------------------------------------------------------------------
// Canvas drawing & pointer interaction
// ---------------------------------------------------------------------------

function resizeCanvas() {
  const c = $('canvas');
  const r = c.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) {
    c.width = Math.max(1, Math.round(r.width * dpr));
    c.height = Math.max(1, Math.round(r.height * dpr));
  }
  return c;
}

function drawCanvas() {
  const c = resizeCanvas();
  const ctx = c.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#070b12';
  ctx.fillRect(0, 0, c.width, c.height);

  if (S.step === 'prompt') {
    if (S.genResult) {
      if (!drawCanvas._genImg || drawCanvas._genImg.src !== `data:${S.genResult.mimeType};base64,${S.genResult.data}`) {
        drawCanvas._genImg = new Image();
        drawCanvas._genImg.onload = () => drawCanvas();
        drawCanvas._genImg.src = `data:${S.genResult.mimeType};base64,${S.genResult.data}`;
      }
      const img = drawCanvas._genImg;
      if (img.complete && img.naturalWidth) {
        const k = Math.min((c.width - 40) / img.naturalWidth, (c.height - 40) / img.naturalHeight);
        ctx.drawImage(img, (c.width - img.naturalWidth * k) / 2, (c.height - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k);
      }
    }
    return;
  }

  if (!S.session || !S.cutoutImg) return;

  if (S.step === 'background') {
    const img = S.bgBackdrop === 'original' && S.sourceImg ? S.sourceImg : S.cutoutImg;
    const k = Math.min((c.width - 40) / S.session.width, (c.height - 40) / S.session.height);
    const ox = (c.width - S.session.width * k) / 2;
    const oy = (c.height - S.session.height * k) / 2;
    S.cam = { k, ox, oy };
    ctx.setTransform(k, 0, 0, k, ox, oy);
    if (S.bgBackdrop === 'magenta') {
      ctx.fillStyle = '#d946ef';
      ctx.fillRect(0, 0, S.session.width, S.session.height);
    } else if (S.bgBackdrop === 'checker') {
      const sz = Math.max(8, Math.round(14 / k));
      for (let y = 0; y < S.session.height; y += sz) {
        for (let x = 0; x < S.session.width; x += sz) {
          ctx.fillStyle = ((x / sz + y / sz) & 1) ? '#1e293b' : '#334155';
          ctx.fillRect(x, y, Math.min(sz, S.session.width - x), Math.min(sz, S.session.height - y));
        }
      }
    }
    ctx.drawImage(img, 0, 0);
    if (S.bgStroke && S.bgStroke.points.length) {
      const pts = S.bgStroke.points;
      const isClear = S.bgStroke.op === 'clear';
      ctx.save();
      ctx.strokeStyle = isClear ? '#f87171' : '#34d399';
      ctx.fillStyle = isClear ? 'rgba(248, 113, 113, 0.25)' : 'rgba(52, 211, 153, 0.25)';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = S.bgStroke.kind === 'brush' ? (S.bgStroke.radius * 2) : (2 / k);
      ctx.beginPath();
      if (S.bgStroke.kind === 'brush' && pts.length === 1) {
        ctx.arc(pts[0].x, pts[0].y, S.bgStroke.radius, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        if (S.bgStroke.kind === 'lasso') {
          ctx.closePath();
          ctx.fill();
        }
        ctx.stroke();
      }
      ctx.restore();
    }
    if (S.bgTool === 'brush' && S.bgHover) {
      ctx.save();
      ctx.strokeStyle = S.bgOp === 'clear' ? '#f87171' : '#34d399';
      ctx.lineWidth = 1.5 / k;
      ctx.beginPath();
      ctx.arc(S.bgHover.x, S.bgHover.y, S.bgRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    return;
  }

  if (S.step === 'islands') {
    const k = Math.min((c.width - 40) / S.session.width, (c.height - 40) / S.session.height);
    const ox = (c.width - S.session.width * k) / 2;
    const oy = (c.height - S.session.height * k) / 2;
    S.cam = { k, ox, oy };
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.drawImage(S.cutoutImg, 0, 0);
    for (const isl of S.session.islands) {
      const slot = S.session.project.assignments[String(isl.id)] || 'ignore';
      const b = isl.bounds;
      ctx.strokeStyle = S.selIsland === isl.id ? '#38bdf8' : slot !== 'ignore' ? '#34d399' : '#64748b';
      ctx.lineWidth = (S.selIsland === isl.id ? 3 : 1.5) / k;
      ctx.strokeRect(b.x, b.y, b.width, b.height);
      ctx.fillStyle = slot !== 'ignore' ? '#34d399' : '#94a3b8';
      ctx.font = `bold ${Math.max(12, 13 / k)}px sans-serif`;
      ctx.fillText(`#${isl.id} ${slot === 'ignore' ? '' : slot}`, b.x + 2, b.y - 4 / k);
    }
    return;
  }

  // Step 5 (Animate): real Puppet Maker renderer + Player + soft joints + emotion face engine
  if (S.step === 'animate' && S.previewRig?.puppet && S.previewRig?.player) {
    const { puppet, garments, player, physics } = S.previewRig;
    const dt = S._lastDt || 0;
    S._lastDt = 0;
    const out = S.animPlaying ? player.step(dt) : { frame: restFrameFor(puppet, { back: S.view === 'back' }) };
    if (out.frame) out.frame.expression = S.animEmotion || 'idle';
    const rigH = puppet.rig?.height || 550;
    renderPuppetFrame(ctx, out.frame, {
      puppet,
      clear: false,
      cx: c.width / 2,
      groundY: c.height - 32,
      scaleFactor: (c.height * 0.78) / rigH,
      garments,
      faceSets: S.assets.faceSets,
      physics,
      forceSide: S.view,
    });
    return;
  }

  // Step 4 (Rig): strictly one view at a time (body-local coordinates)
  const bodyId = islandIdFor(`body_${S.view}`);
  const bodyImg = bodyId != null ? S.islandImgs[bodyId] : null;
  if (!bodyImg) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '14px sans-serif';
    ctx.fillText(`Assign "${S.view === 'front' ? 'Front Body' : 'Back Body'}" in Step 2 first.`, 24, 40);
    return;
  }

  const bw = bodyImg.naturalWidth;
  const bh = bodyImg.naturalHeight;
  const pad = Math.max(bw, bh) * 0.45;
  const k = Math.min((c.width - 40) / (bw + pad * 2), (c.height - 40) / (bh + pad * 2));
  const ox = (c.width - bw * k) / 2;
  const oy = (c.height - bh * k) / 2 + pad * 0.25 * k;
  S.cam = { k, ox, oy };
  ctx.setTransform(k, 0, 0, k, ox, oy);

  const vs = S.session.project.views[S.view];
  const bob = S.step === 'animate' ? Math.sin(S.animT * (S.animClip === 'run' ? 10 : S.animClip === 'walk' ? 6 : 2.5)) * (S.animClip === 'idle' ? 3 : 8) : 0;
  const headTilt = S.step === 'animate' ? Math.sin(S.animT * 2.5) * 0.05 : 0;

  // Helper to draw a positioned part using its pivotX / pivotY
  const drawPart = (role, extraBob = 0, extraRot = 0) => {
    const id = islandIdFor(`${role}_${S.view}`);
    const img = id != null ? S.islandImgs[id] : null;
    if (!img) return null;
    const t = vs.parts[role];
    const pw = img.naturalWidth * t.scale;
    const ph = img.naturalHeight * t.scale;
    const px = t.pivotX * pw;
    const py = (1 - t.pivotY) * ph;
    ctx.save();
    ctx.translate(t.x, t.y + extraBob);
    ctx.rotate((t.rot * Math.PI) / 180 + extraRot);
    ctx.drawImage(img, -px, -py, pw, ph);
    ctx.restore();
    return { t, pw, ph, px, py };
  };

  if (S.step === 'rig' && S.rigSub === 'cuts') {
    ctx.drawImage(bodyImg, 0, 0);
    // Draw 5 socket cut lines
    for (const [name, line] of Object.entries(vs.cuts)) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2 / k;
      ctx.beginPath();
      ctx.moveTo(line.a.x, line.a.y);
      ctx.lineTo(line.b.x, line.b.y);
      ctx.stroke();
      for (const pt of [line.a, line.b]) {
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 5 / k, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#38bdf8';
      ctx.font = `${11 / k}px sans-serif`;
      ctx.fillText(name, (line.a.x + line.b.x) / 2 + 4 / k, (line.a.y + line.b.y) / 2);
    }
    // Draw 8 internal bend dots
    for (const [name, pt] of Object.entries(vs.bends)) {
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 5 / k, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#a7f3d0';
      ctx.font = `${10 / k}px sans-serif`;
      ctx.fillText(name, pt.x + 6 / k, pt.y + 3 / k);
    }
    return;
  }

  // Step 4 Sub-mode B: assembled view with live hair behind-body split preview
  const hairId = islandIdFor(`hair_${S.view}`);
  const hairImg = hairId != null ? S.islandImgs[hairId] : null;
  const hairStrokes = vs.hairStrokes || [];
  let splitHair = null;
  if (hairImg && hairStrokes.length) {
    const cacheKey = `${hairId}:${S.view}:${JSON.stringify(vs.parts.hair)}:${JSON.stringify(hairStrokes)}`;
    if (drawCanvas._hairCache?.key !== cacheKey) {
      const t = vs.parts.hair;
      const w = hairImg.naturalWidth;
      const h = hairImg.naturalHeight;
      const pw = w * t.scale;
      const ph = h * t.scale;
      const px = t.pivotX * pw;
      const py = (1 - t.pivotY) * ph;
      const srcC = document.createElement('canvas');
      srcC.width = w; srcC.height = h;
      srcC.getContext('2d').drawImage(hairImg, 0, 0);
      const srcData = srcC.getContext('2d').getImageData(0, 0, w, h);
      const frontC = document.createElement('canvas');
      frontC.width = w; frontC.height = h;
      const behindC = document.createElement('canvas');
      behindC.width = w; behindC.height = h;
      const fImg = frontC.getContext('2d').createImageData(w, h);
      const bImg = behindC.getContext('2d').createImageData(w, h);
      const inPoly = (pt, poly) => {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
          if (((yi > pt.y) !== (yj > pt.y)) && (pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi || 1e-9) + xi)) inside = !inside;
        }
        return inside;
      };
      const hitBrush = (st, bx, by) => {
        const r2 = Math.pow(st.radius || 18, 2);
        const pts = st.points;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[i + 1] || a;
          const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
          const u = l2 > 0 ? Math.max(0, Math.min(1, ((bx - a.x) * dx + (by - a.y) * dy) / l2)) : 0;
          const qx = a.x + dx * u - bx, qy = a.y + dy * u - by;
          if (qx * qx + qy * qy <= r2) return true;
        }
        return false;
      };
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = (y * w + x) * 4;
          if (srcData.data[idx + 3] < 16) continue;
          const bx = t.x - px + x * t.scale;
          const by = t.y - py + y * t.scale;
          let band = t.band === 'behind' ? 'behind' : 'body';
          for (const st of hairStrokes) {
            const hit = st.kind === 'lasso' ? st.points.length >= 3 && inPoly({ x: bx, y: by }, st.points) : hitBrush(st, bx, by);
            if (hit) band = st.band;
          }
          const dst = band === 'behind' ? bImg.data : fImg.data;
          dst[idx] = srcData.data[idx];
          dst[idx + 1] = srcData.data[idx + 1];
          dst[idx + 2] = srcData.data[idx + 2];
          dst[idx + 3] = srcData.data[idx + 3];
        }
      }
      frontC.getContext('2d').putImageData(fImg, 0, 0);
      behindC.getContext('2d').putImageData(bImg, 0, 0);
      drawCanvas._hairCache = { key: cacheKey, frontC, behindC };
    }
    splitHair = drawCanvas._hairCache;
  }

  const drawSplitHair = (canvasEl) => {
    const t = vs.parts.hair;
    const pw = canvasEl.width * t.scale;
    const ph = canvasEl.height * t.scale;
    const px = t.pivotX * pw;
    const py = (1 - t.pivotY) * ph;
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.rotate((t.rot * Math.PI) / 180);
    ctx.drawImage(canvasEl, -px, -py, pw, ph);
    ctx.restore();
  };

  const hairBehindAll = S.view === 'front' && vs.parts.hair.band === 'behind';
  if (splitHair) drawSplitHair(splitHair.behindC);
  else if (hairBehindAll) drawPart('hair', 0, 0);

  ctx.drawImage(bodyImg, 0, 0);
  drawPart('neck', 0, 0);
  drawPart('head', 0, 0);

  if (splitHair) drawSplitHair(splitHair.frontC);
  else if (!hairBehindAll) drawPart('hair', 0, 0);

  // Active part bounding box + draggable yellow Pivot dot in Sub-mode B
  if (S.step === 'rig' && S.rigSub === 'position' && (S.activePart === 'neck' || S.activePart === 'head' || S.activePart === 'hair')) {
    const id = islandIdFor(`${S.activePart}_${S.view}`);
    const img = id != null ? S.islandImgs[id] : null;
    if (img) {
      const t = vs.parts[S.activePart];
      const pw = img.naturalWidth * t.scale;
      const ph = img.naturalHeight * t.scale;
      const px = t.pivotX * pw;
      const py = (1 - t.pivotY) * ph;
      ctx.save();
      ctx.translate(t.x, t.y);
      ctx.rotate((t.rot * Math.PI) / 180);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2 / k;
      ctx.setLineDash([5 / k, 4 / k]);
      ctx.strokeRect(-px, -py, pw, ph);
      ctx.setLineDash([]);
      ctx.restore();
      // Draggable yellow pivot handle
      ctx.fillStyle = '#fbbf24';
      ctx.strokeStyle = '#090d16';
      ctx.lineWidth = 2 / k;
      ctx.beginPath();
      ctx.arc(t.x, t.y, 6 / k, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // Hair behind-body painted strokes overlay
    if (S.activePart === 'hair') {
      const drawStroke = (st) => {
        if (!st.points?.length) return;
        ctx.save();
        ctx.strokeStyle = st.band === 'behind' ? 'rgba(168, 85, 247, 0.7)' : 'rgba(56, 189, 248, 0.7)';
        ctx.fillStyle = st.band === 'behind' ? 'rgba(168, 85, 247, 0.25)' : 'rgba(56, 189, 248, 0.25)';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = st.kind === 'brush' ? (st.radius || 18) * 2 : 2 / k;
        ctx.beginPath();
        ctx.moveTo(st.points[0].x, st.points[0].y);
        for (let i = 1; i < st.points.length; i++) ctx.lineTo(st.points[i].x, st.points[i].y);
        if (st.kind === 'lasso') { ctx.closePath(); ctx.fill(); }
        ctx.stroke();
        ctx.restore();
      };
      for (const st of vs.hairStrokes || []) drawStroke(st);
      if (S.hairStroke) drawStroke(S.hairStroke);
    }
  }
}

function toWorld(c, e) {
  const r = c.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const cx = (e.clientX - r.left) * dpr;
  const cy = (e.clientY - r.top) * dpr;
  return { x: (cx - S.cam.ox) / S.cam.k, y: (cy - S.cam.oy) / S.cam.k };
}

function wireCanvas() {
  const c = $('canvas');
  c.addEventListener('pointerdown', (e) => {
    if (!S.session) return;
    const p = toWorld(c, e);
    const k = S.cam.k || 1;

    if (S.step === 'background' && S.bgTool !== 'off') {
      S.bgStroke = {
        op: S.bgOp,
        kind: S.bgTool,
        points: [{ x: Math.round(p.x), y: Math.round(p.y) }],
        ...(S.bgTool === 'brush' ? { radius: S.bgRadius } : {}),
      };
      c.setPointerCapture(e.pointerId);
      drawCanvas();
      return;
    }

    if (S.step === 'islands') {
      const hit = S.session.islands.find((i) => p.x >= i.bounds.x && p.x <= i.bounds.x + i.bounds.width && p.y >= i.bounds.y && p.y <= i.bounds.y + i.bounds.height);
      if (hit) { S.selIsland = hit.id; render(); }
      return;
    }

    if (S.step === 'rig' && S.rigSub === 'cuts') {
      const vs = S.session.project.views[S.view];
      for (const [name, line] of Object.entries(vs.cuts)) {
        for (const end of ['a', 'b']) {
          if (Math.hypot(p.x - line[end].x, p.y - line[end].y) <= 10 / k) {
            S.drag = { kind: 'cut', name, end };
            c.setPointerCapture(e.pointerId);
            return;
          }
        }
      }
      for (const [name, pt] of Object.entries(vs.bends)) {
        if (Math.hypot(p.x - pt.x, p.y - pt.y) <= 10 / k) {
          S.drag = { kind: 'bend', name };
          c.setPointerCapture(e.pointerId);
          return;
        }
      }
      return;
    }

    if (S.step === 'rig' && S.rigSub === 'position') {
      const vs = S.session.project.views[S.view];
      if (S.activePart === 'hair' && S.hairTool !== 'off') {
        S.hairStroke = {
          band: S.hairBand,
          kind: S.hairTool,
          points: [{ x: Math.round(p.x), y: Math.round(p.y) }],
          ...(S.hairTool === 'brush' ? { radius: S.hairRadius } : {}),
        };
        c.setPointerCapture(e.pointerId);
        drawCanvas();
        return;
      }
      if (S.activePart === 'neck' || S.activePart === 'head' || S.activePart === 'hair') {
        const t = vs.parts[S.activePart];
        if (Math.hypot(p.x - t.x, p.y - t.y) <= 10 / k) {
          S.drag = { kind: 'pivot', start: p, orig: { ...t } };
          c.setPointerCapture(e.pointerId);
          return;
        }
        S.drag = { kind: 'part', start: p, orig: { ...t } };
        c.setPointerCapture(e.pointerId);
      }
    }
  });

  c.addEventListener('pointermove', (e) => {
    if (S.hairStroke && S.session) {
      const p = toWorld(c, e);
      const last = S.hairStroke.points[S.hairStroke.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) >= 2) {
        S.hairStroke.points.push({ x: Math.round(p.x), y: Math.round(p.y) });
        drawCanvas();
      }
      return;
    }
    if (S.step === 'background' && S.session) {
      const p = toWorld(c, e);
      S.bgHover = p;
      if (S.bgStroke) {
        const last = S.bgStroke.points[S.bgStroke.points.length - 1];
        if (Math.hypot(p.x - last.x, p.y - last.y) >= 2) {
          S.bgStroke.points.push({ x: Math.round(p.x), y: Math.round(p.y) });
        }
      }
      drawCanvas();
      if (S.bgStroke) return;
    }
    if (!S.drag || !S.session) return;
    const p = toWorld(c, e);
    const vs = S.session.project.views[S.view];
    if (S.drag.kind === 'cut') {
      vs.cuts[S.drag.name][S.drag.end] = { x: Math.round(p.x), y: Math.round(p.y) };
    } else if (S.drag.kind === 'bend') {
      vs.bends[S.drag.name] = { x: Math.round(p.x), y: Math.round(p.y) };
    } else if (S.drag.kind === 'part') {
      const t = vs.parts[S.activePart];
      t.x = Math.round(S.drag.orig.x + (p.x - S.drag.start.x));
      t.y = Math.round(S.drag.orig.y + (p.y - S.drag.start.y));
    } else if (S.drag.kind === 'pivot') {
      const id = islandIdFor(`${S.activePart}_${S.view}`);
      const img = id != null ? S.islandImgs[id] : null;
      if (img) {
        const t = vs.parts[S.activePart];
        const dx = p.x - S.drag.start.x;
        const dy = p.y - S.drag.start.y;
        const pw = img.naturalWidth * t.scale;
        const ph = img.naturalHeight * t.scale;
        t.pivotX = Math.max(0, Math.min(1, Math.round((S.drag.orig.pivotX + dx / Math.max(1, pw)) * 100) / 100));
        t.pivotY = Math.max(0, Math.min(1, Math.round((S.drag.orig.pivotY - dy / Math.max(1, ph)) * 100) / 100));
        t.x = Math.round(S.drag.orig.x + dx);
        t.y = Math.round(S.drag.orig.y + dy);
      }
    }
    drawCanvas();
  });

  const endDrag = () => {
    if (S.hairStroke && S.session) {
      const st = S.hairStroke;
      S.hairStroke = null;
      if (st.kind === 'lasso' && st.points.length < 3) { drawCanvas(); return; }
      const nextViews = structuredClone(S.session.project.views);
      nextViews[S.view].hairStrokes = [...(nextViews[S.view].hairStrokes || []), st];
      S.previewRig = null;
      patchProject({ views: nextViews });
      return;
    }
    if (S.bgStroke && S.session) {
      const st = S.bgStroke;
      S.bgStroke = null;
      if (st.kind === 'lasso' && st.points.length < 3) { drawCanvas(); return; }
      const bg = S.session.project.bg || { mode: 'auto', tolerance: 28, whiteFringe: 2 };
      patchProject({ bg: { ...bg, strokes: [...(bg.strokes || []), st] } });
      return;
    }
    if (!S.drag || !S.session) return;
    S.drag = null;
    patchProject({ views: S.session.project.views });
  };
  c.addEventListener('pointerup', endDrag);
  c.addEventListener('pointercancel', endDrag);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

async function boot() {
  await probeHubKey();
  await loadCharacters();
  try {
    S.assets = await api('/api/assets');
  } catch { /* ignore */ }

  for (const b of document.querySelectorAll('#stepNav button')) {
    b.onclick = () => { S.step = b.dataset.step; render(); };
  }
  $('newCharBtn').onclick = () => {
    S.step = 'characters';
    render();
    setTimeout(() => {
      const inp = $('leftCol').querySelector('input[type="text"]');
      inp?.focus();
      inp?.select();
    }, 0);
    toast('Enter a name on the left and click "+ Create & Open Character"', 'ok');
  };
  $('keyBtn').onclick = () => {
    const k = prompt('Paste your Google Gemini API key (stored only in your browser):', getKey());
    if (k !== null) {
      if (k.trim()) localStorage.setItem(KEY_STORAGE, k.trim());
      else localStorage.removeItem(KEY_STORAGE);
      render();
    }
  };
  wireCanvas();
  render();

  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    S._lastDt = dt;
    if (S.step === 'animate' && S.animPlaying && S.session) {
      S.animT += dt;
      drawCanvas();
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

boot();
