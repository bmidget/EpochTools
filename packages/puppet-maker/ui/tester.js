// Rig Tester: plays choreography presets on master / playground puppets.
import { preloadPuppet, renderPuppetFrame } from './renderer.js';

let scope = 'merged';
let puppets = [];
let presets = [];
let itemsList = [];
let frames = [];
let idx = 0;
let timer = null;
let wantedPuppet = null;
let physics = {};
let hooks = {};

const $ = (id) => document.getElementById(id);

export function setTesterScope(next) {
  scope = next;
  $('tabMerged').classList.toggle('active', next === 'merged');
  $('tabMaster').classList.toggle('active', next === 'master');
  load();
}

/** Selects a puppet once the list is (re)loaded — used after saving an import. */
export function selectTesterPuppet(id) {
  wantedPuppet = id;
  if (puppets.some((p) => p.id === id)) {
    $('puppetId').value = id;
    onPuppetChange();
    wantedPuppet = null;
  } else {
    load();
  }
}

async function load() {
  const res = await fetch('/api/puppets?scope=' + scope);
  const data = await res.json();
  puppets = data.puppets;
  presets = data.presets;
  itemsList = data.items;

  const pSel = $('puppetId');
  const previous = wantedPuppet || pSel.value;
  pSel.innerHTML = '';
  for (const p of puppets) {
    const tag = p.origin === 'playground' ? ' [PG]' : '';
    pSel.add(new Option(p.id + tag, p.id));
  }
  if (previous && puppets.some((p) => p.id === previous)) pSel.value = previous;
  wantedPuppet = null;

  const sSel = $('presetId');
  const prevPreset = sSel.value;
  sSel.innerHTML = '';
  for (const s of presets) sSel.add(new Option(s.name, s.id));
  if (prevPreset) sSel.value = prevPreset;

  const iSel = $('heldItemId');
  const prevItem = iSel.value;
  iSel.innerHTML = '';
  iSel.add(new Option('(None)', ''));
  for (const item of data.items) iSel.add(new Option(item.name, item.id));
  if (prevItem !== '' && data.items.some((i) => i.id === prevItem)) iSel.value = prevItem;
  else if (data.items.length > 0) iSel.selectedIndex = 1;

  await onPuppetChange();
}

function currentPuppet() {
  return puppets.find((p) => p.id === $('puppetId').value);
}

async function onPuppetChange() {
  loadSpriteSet();
  await playPreset();
}

function loadSpriteSet() {
  preloadPuppet(currentPuppet(), $('heldItemId').value);
}

async function playPreset() {
  const res = await fetch('/api/sample?scope=' + scope, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      puppetId: $('puppetId').value,
      presetId: $('presetId').value,
      weaponHand: $('weaponHand').value,
      faceState: $('faceState').value || undefined,
      fps: 30,
    }),
  });
  frames = await res.json();
  if (!Array.isArray(frames)) frames = [];
  idx = 0;
  physics = {};
  if (timer) clearInterval(timer);
  timer = setInterval(drawFrame, 33);
}

function drawFrame() {
  if ($('tester').hidden || !frames.length) return;
  const frame = frames[idx % frames.length];
  idx++;
  const puppet = currentPuppet();
  const itemId = $('heldItemId').value;
  const ctx = $('stage').getContext('2d');
  const { root } = renderPuppetFrame(ctx, frame, {
    puppet,
    itemDef: itemsList.find((i) => i.id === itemId) || null,
    weaponHand: $('weaponHand').value,
    useEmptyFace: $('useEmptyFace').checked,
    showGuides: $('showGuides').checked,
    physics,
  });
  $('frameInfo').textContent =
    'puppet=' + (puppet?.id ?? '') + ' | root=' + root + ' | t=' + frame.t.toFixed(2) + 's | state=' + frame.pose.state + ' | face=' + frame.pose.face.stateName;
}

async function savePlaygroundPuppet() {
  const id = $('puppetId').value;
  const res = await fetch('/api/export?scope=playground', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ puppetId: id }),
  });
  const data = await res.json();
  $('info').textContent = 'Saved ' + id + ' to Playground (' + data.exportedCount + ' presets).';
}

export function initTester(h = {}) {
  hooks = h;
  $('puppetId').addEventListener('change', onPuppetChange);
  $('presetId').addEventListener('change', playPreset);
  $('faceState').addEventListener('change', playPreset);
  $('heldItemId').addEventListener('change', loadSpriteSet);
  $('playBtn').addEventListener('click', playPreset);
  $('saveBtn').addEventListener('click', savePlaygroundPuppet);

  const dz = $('dropzone');
  dz.addEventListener('dragover', (e) => {
    e.preventDefault();
    dz.classList.add('hot');
  });
  dz.addEventListener('dragleave', () => dz.classList.remove('hot'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('hot');
    const file = e.dataTransfer?.files?.[0];
    if (file && hooks.onImportFile) hooks.onImportFile(file);
  });
  dz.addEventListener('click', () => {
    const input = $('fileInput');
    input.onchange = () => {
      const file = input.files?.[0];
      input.value = '';
      if (file && hooks.onImportFile) hooks.onImportFile(file);
    };
    input.click();
  });
  load();
}
