import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HOT_RELOAD_CLIENT_SCRIPT, HotReloadHub } from '../../../shared/src/hotReload.ts';
import { DataRepository } from '../../../shared/src/repository.ts';
import type { DataScope, PuppetDefinition } from '../../../shared/src/schemas.ts';
import { ActionChoreographer } from './choreographer.ts';
import { PuppetImageSlicer } from './slicer.ts';

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

function loadRigJson(repo: DataRepository, puppetId: string): unknown | null {
  const candidates = [
    path.join(repo.masterSpritesDir, puppetId, 'rig.json'),
    path.join(repo.masterSpritesDir, 'Characters', puppetId, 'rig.json'),
    path.join(repo.masterSpritesDir, 'Enemies', puppetId, 'rig.json'),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) return null;
  return JSON.parse(fs.readFileSync(found, 'utf8'));
}

function renderHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>EpochDeckbuilder — Image-to-Puppet Studio</title>
<style>
  :root { color-scheme: dark; --bg: #0c1017; --panel: #151c28; --accent: #38bdf8; --pg: #a855f7; --text: #e5e7eb; --muted: #9ca3af; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--text); }
  header { padding: 12px 20px; border-bottom: 1px solid #263142; display: flex; justify-content: space-between; align-items: center; }
  h1 { margin: 0; font-size: 17px; color: var(--accent); }
  .tabs { display: flex; gap: 8px; }
  .tab { padding: 6px 12px; border-radius: 6px; background: #1e293b; cursor: pointer; font-size: 13px; border: 1px solid #334155; color: var(--text); }
  .tab.active { background: var(--accent); color: #0b1120; font-weight: 700; }
  main { display: grid; grid-template-columns: 320px 1fr; gap: 14px; padding: 14px; min-height: calc(100vh - 58px); }
  .panel { background: var(--panel); border: 1px solid #263142; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  select, input, button { background: #0c1017; color: var(--text); border: 1px solid #334155; border-radius: 6px; padding: 7px; font-size: 13px; }
  button { cursor: pointer; background: var(--accent); color: #0b1120; font-weight: 700; border: none; }
  button.pg { background: var(--pg); color: #fff; }
  .dropzone { border: 2px dashed #475569; border-radius: 8px; padding: 14px; text-align: center; font-size: 12px; color: var(--muted); }
  canvas { background: #090d14; border: 1px solid #334155; border-radius: 8px; width: 800px; height: 480px; max-width: 100%; aspect-ratio: 800 / 480; object-fit: contain; display: block; flex: 0 0 auto; }
</style>
</head>
<body>
<header>
  <h1>Puppet Maker — Image-to-Puppet Studio &amp; Rig Tester</h1>
  <div class="tabs">
    <button class="tab active" id="tabMerged" onclick="setScope('merged')">Playground + Master Sprites</button>
    <button class="tab" id="tabMaster" onclick="setScope('master')">Master Sprites Only</button>
  </div>
</header>
<main>
  <section class="panel">
    <h3>Rig &amp; Weapon Attachment</h3>
    <label>Puppet <select id="puppetId" onchange="onPuppetChange()"></select></label>
    <label>Action Preset <select id="presetId" onchange="playPreset()"></select></label>
    <label>Face Expression
      <select id="faceState" onchange="playPreset()">
        <option value="">(Action / Mood Default)</option>
        <option value="idle">idle</option>
        <option value="happy">happy</option>
        <option value="angry">angry</option>
        <option value="menace">menace</option>
        <option value="hurt">hurt</option>
        <option value="hurt_big">hurt_big</option>
        <option value="worried">worried</option>
        <option value="surprised">surprised</option>
        <option value="dizzy">dizzy</option>
      </select>
    </label>
    <label>Use Empty Face (front_head_faceless) <input type="checkbox" id="useEmptyFace" checked /></label>
    <label>Held Item <select id="heldItemId" onchange="loadSpriteSet()"></select></label>
    <label>Attach Weapon Hand
      <select id="weaponHand">
        <option value="right_hand">Right Hand</option>
        <option value="left_hand">Left Hand</option>
      </select>
    </label>
    <label>Upright Alignment Guide <input type="checkbox" id="showGuides" checked /></label>
    <button onclick="playPreset()">Play Action Timeline (30 FPS)</button>
    <div class="dropzone" id="dropzone" ondragover="event.preventDefault()" ondrop="handleDrop(event)">
      Drop Character Sprite Sheet Here to Auto-Slice Parts
    </div>
    <button class="pg" onclick="savePlaygroundPuppet()">Save Rig to Playground Sprites</button>
    <div id="info" style="font-size:12px;color:#9ca3af;"></div>
  </section>
  <section class="panel">
    <canvas id="stage" width="800" height="480"></canvas>
    <div id="frameInfo" style="font-family:ui-monospace,monospace;font-size:12px;"></div>
  </section>
</main>
<script>
let scope = 'merged';
let puppets = [];
let presets = [];
let frames = [];
let idx = 0;
let timer = null;
const spriteCache = new Map();

function loadImg(relPath) {
  if (!relPath) return null;
  if (spriteCache.has(relPath)) return spriteCache.get(relPath);
  const img = new Image();
  img.src = '/api/sprite?path=' + encodeURIComponent(relPath);
  spriteCache.set(relPath, img);
  return img;
}

function setScope(next) {
  scope = next;
  document.getElementById('tabMerged').classList.toggle('active', next === 'merged');
  document.getElementById('tabMaster').classList.toggle('active', next === 'master');
  init();
}

let itemsList = [];

async function init() {
  const res = await fetch('/api/puppets?scope=' + scope);
  const data = await res.json();
  puppets = data.puppets;
  presets = data.presets;
  itemsList = data.items;

  const pSel = document.getElementById('puppetId');
  pSel.innerHTML = '';
  for (const p of puppets) {
    const tag = p.origin === 'playground' ? ' [PG]' : '';
    pSel.add(new Option(p.id + tag, p.id));
  }

  const sSel = document.getElementById('presetId');
  sSel.innerHTML = '';
  for (const s of presets) sSel.add(new Option(s.name, s.id));

  const iSel = document.getElementById('heldItemId');
  iSel.innerHTML = '';
  iSel.add(new Option('(None)', ''));
  for (const item of data.items) {
    iSel.add(new Option(item.name, item.id));
  }
  if (data.items.length > 0) iSel.selectedIndex = 1;

  await onPuppetChange();
}

async function onPuppetChange() {
  loadSpriteSet();
  await playPreset();
}

function loadSpriteSet() {
  const puppetId = document.getElementById('puppetId').value;
  const puppet = puppets.find(p => p.id === puppetId);
  if (!puppet) return;
  const rigSpec = puppet.rig || puppet.rigSpec;
  const root = rigSpec?.spriteRoot || puppet.spriteRoot;
  if (rigSpec?.views) {
    for (const viewKey of ['front', 'back']) {
      const nodes = rigSpec.views[viewKey]?.nodes || [];
      for (const n of nodes) {
        if (n.sprite) loadImg(root + '/' + n.sprite + '.png');
        if (n.facelessSprite) loadImg(root + '/' + n.facelessSprite + '.png');
        if (n.holdSprite) loadImg(root + '/' + n.holdSprite + '.png');
      }
    }
  }
  if (puppet.face) {
    if (puppet.face.headSprite) loadImg(puppet.spriteRoot + '/' + puppet.face.headSprite + '.png');
    for (const st of Object.values(puppet.face.states || {})) {
      for (const val of Object.values(st.layers || {})) {
        const sp = typeof val === 'string' ? val : val?.sprite;
        if (!sp) continue;
        const path = sp.startsWith('/') ? sp.slice(1) + '.png' : puppet.spriteRoot + '/' + sp + '.png';
        loadImg(path);
      }
    }
  }
  const itemId = document.getElementById('heldItemId').value;
  if (itemId) {
    loadImg('Items/' + itemId + '/front.png');
    loadImg('Items/' + itemId + '/back.png');
  }
}

async function playPreset() {
  const res = await fetch('/api/sample?scope=' + scope, {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({
      puppetId: document.getElementById('puppetId').value,
      presetId: document.getElementById('presetId').value,
      weaponHand: document.getElementById('weaponHand').value,
      faceState: document.getElementById('faceState').value || undefined,
      fps: 30
    })
  });
  frames = await res.json();
  idx = 0;
  if (timer) clearInterval(timer);
  timer = setInterval(drawFrame, 33);
}

function drawSpriteOrBox(ctx, cx, cy, pose, img, targetH, fallbackW, fallbackH, fallbackColor) {
  ctx.save();
  ctx.translate(cx + pose.x * 1.4, cy + pose.y * 1.4);
  ctx.rotate((pose.rotationDeg * Math.PI) / 180);
  if (img && img.complete && img.naturalWidth > 0) {
    const scale = (targetH / img.naturalHeight) * (pose.scaleX || 1);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
  } else {
    ctx.fillStyle = fallbackColor;
    ctx.fillRect(-fallbackW / 2, -fallbackH / 2, fallbackW, fallbackH);
  }
  ctx.restore();
}

function computeNodeHierarchy(nodes, frame) {
  const byId = new Map();
  for (const n of nodes) byId.set(n.id, n);
  const world = new Map();
  const gait = frame.pose.gait;
  const p = frame.pose.parts;

  function getLocalMotion(n) {
    let rotDeg = 0;
    let dx = 0;
    let dy = 0;
    if (n.id === 'body') {
      rotDeg = gait.bodyRotDeg;
      dx = gait.bodyOffsetX;
      dy = gait.bodyOffsetY;
    } else if (n.id === 'torso') {
      rotDeg = p.torso.rotationDeg + gait.torsoRotDeg;
      dx = p.torso.x * 2.2;
      dy = -p.torso.y * 1.4;
    } else if (n.id === 'head') {
      rotDeg = p.head.rotationDeg + gait.headRotDeg;
      dx = frame.pose.face?.headShakeOffset || 0;
    } else if (n.id === 'arm_r') {
      rotDeg = frame.pose.state === 'Walk' ? gait.armR.upperRotDeg : p.leadArm.rotationDeg;
    } else if (n.id === 'arm_l') {
      rotDeg = frame.pose.state === 'Walk' ? gait.armL.upperRotDeg : p.offArm.rotationDeg;
    } else if (n.id === 'leg_r') {
      rotDeg = frame.pose.state === 'Walk' ? gait.legR.upperRotDeg : p.legs.rotationDeg;
    } else if (n.id === 'leg_l') {
      rotDeg = frame.pose.state === 'Walk' ? gait.legL.upperRotDeg : -p.legs.rotationDeg;
    }
    return { rotDeg, dx, dy };
  }

  function resolve(id) {
    if (world.has(id)) return world.get(id);
    const n = byId.get(id);
    if (!n) return { x: 0, y: 0, rotDeg: 0 };
    const mot = getLocalMotion(n);
    if (!n.parent || !byId.has(n.parent)) {
      const res = { x: n.x + mot.dx, y: n.y + mot.dy, rotDeg: mot.rotDeg };
      world.set(id, res);
      return res;
    }
    const parNode = byId.get(n.parent);
    const parWorld = resolve(n.parent);
    const relX = (n.x - parNode.x) + mot.dx;
    const relY = (n.y - parNode.y) + mot.dy;
    const rad = (-parWorld.rotDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rx = relX * cos - relY * sin;
    const ry = relX * sin + relY * cos;
    const res = {
      x: parWorld.x + rx,
      y: parWorld.y + ry,
      rotDeg: parWorld.rotDeg + mot.rotDeg,
    };
    world.set(id, res);
    return res;
  }

  for (const n of nodes) resolve(n.id);
  return world;
}

function drawBentLimbNode(ctx, cx, groundY, scaleFactor, node, worldTf, img, limbPose) {
  if (!img || !img.complete || img.naturalWidth === 0) return;
  const joints = node.joints || [];
  if (joints.length === 0 || !limbPose) {
    drawRigNode(ctx, cx, groundY, scaleFactor, { ...node, x: worldTf.x, y: worldTf.y }, img, worldTf.rotDeg, 0, 0);
    return;
  }

  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const pivX = (node.pivotX ?? 0.5) * W;
  const pivY = (1 - (node.pivotY ?? 0.5)) * H;

  const j0 = joints[0];
  const j1 = joints[1];
  const cut0 = Math.max(2, Math.min(H - 2, j0.y));
  const cut1 = j1 ? Math.max(cut0 + 2, Math.min(H - 1, j1.y)) : H;

  ctx.save();
  ctx.translate(cx + worldTf.x * scaleFactor, groundY - worldTf.y * scaleFactor);
  ctx.rotate((worldTf.rotDeg * Math.PI) / 180);
  ctx.scale(scaleFactor, scaleFactor);

  // Upper segment (shoulder/hip -> elbow/knee)
  ctx.drawImage(img, 0, 0, W, cut0, -pivX, -pivY, W, cut0);

  // Mid segment (elbow/knee -> wrist/ankle) rotated at j0
  ctx.save();
  ctx.translate(j0.x - pivX, j0.y - pivY);
  ctx.rotate((limbPose.midRotDeg * Math.PI) / 180);
  const midH = cut1 - cut0;
  ctx.drawImage(img, 0, cut0, W, midH, -j0.x, 0, W, midH);

  // End segment (foot/hand) rotated at j1
  if (j1 && cut1 < H) {
    ctx.save();
    ctx.translate(j1.x - j0.x, j1.y - j0.y);
    ctx.rotate((limbPose.endRotDeg * Math.PI) / 180);
    const endH = H - cut1;
    ctx.drawImage(img, 0, cut1, W, endH, -j1.x, 0, W, endH);
    ctx.restore();
  }
  ctx.restore();
  ctx.restore();
}

function drawRigNode(ctx, cx, groundY, scaleFactor, node, img, rotDeg, dx, dy) {
  if (!img || !img.complete || img.naturalWidth === 0) return;
  ctx.save();
  const px = cx + (node.x + dx) * scaleFactor;
  const py = groundY - (node.y + dy) * scaleFactor;
  ctx.translate(px, py);
  ctx.rotate((rotDeg * Math.PI) / 180);
  const w = img.naturalWidth * scaleFactor;
  const h = img.naturalHeight * scaleFactor;
  const ax = (node.pivotX ?? 0.5) * w;
  const ay = (1 - (node.pivotY ?? 0.5)) * h;
  ctx.drawImage(img, -ax, -ay, w, h);
  ctx.restore();
}

function drawFrame() {
  if (!frames.length) return;
  const frame = frames[idx % frames.length];
  idx++;

  const puppetId = document.getElementById('puppetId').value;
  const puppet = puppets.find(p => p.id === puppetId);
    const rigSpec = puppet?.rig || puppet?.rigSpec;
    const root = rigSpec?.spriteRoot || (puppet ? puppet.spriteRoot : 'Characters/mortimer/rig');
    const side = frame.pose.paperFlip.showingBack ? 'back' : 'front';
    const itemId = document.getElementById('heldItemId').value;
    const itemDef = itemsList.find(i => i.id === itemId);
    const weaponHand = document.getElementById('weaponHand').value;
    const faceOverride = document.getElementById('faceState').value;

    const canvas = document.getElementById('stage');
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const cx = 400, groundY = 430;
    if (document.getElementById('showGuides').checked) {
      ctx.strokeStyle = '#1e293b';
      ctx.beginPath(); ctx.moveTo(cx, 20); ctx.lineTo(cx, 460); ctx.moveTo(100, groundY); ctx.lineTo(700, groundY); ctx.stroke();
    }

    ctx.save();
    const rs = frame.pose.rootScale || { x: 1, y: 1 };
    const jumpY = -(frame.pose.jumpHeight || 0);
    ctx.translate(cx, groundY + jumpY);
    ctx.scale(frame.pose.paperFlip.scaleX * rs.x, frame.pose.paperFlip.scaleY * rs.y);
    ctx.translate(-cx, -groundY);

    const p = frame.pose.parts;

    if (rigSpec && rigSpec.views && rigSpec.views[side]) {
      const scaleFactor = 0.52;
      const nodes = [...rigSpec.views[side].nodes].sort((a, b) => (a.order || 0) - (b.order || 0));
      const worldMap = computeNodeHierarchy(nodes, frame);
      const gait = frame.pose.gait;

      for (const node of nodes) {
        if (!node.sprite) continue;
        const wtf = worldMap.get(node.id) || { x: node.x, y: node.y, rotDeg: 0 };

        let spriteName = node.sprite;
        const useEmpty = document.getElementById('useEmptyFace').checked;
        if (node.id === 'head' && side === 'front' && useEmpty && (puppet?.face?.headSprite || node.facelessSprite)) {
          spriteName = node.facelessSprite || spriteName;
        }
        if (itemDef && node.holdSprite && ((weaponHand === 'right_hand' && node.id === 'arm_r') || (weaponHand === 'left_hand' && node.id === 'arm_l'))) {
          spriteName = node.holdSprite;
        }
        const partImg = loadImg(root + '/' + spriteName + '.png');

        let limbPose = null;
        if (frame.pose.state === 'Walk') {
          if (node.id === 'leg_l') limbPose = gait.legL;
          else if (node.id === 'leg_r') limbPose = gait.legR;
          else if (node.id === 'arm_l') limbPose = gait.armL;
          else if (node.id === 'arm_r') limbPose = gait.armR;
        }

        if (limbPose && node.joints && node.joints.length > 0) {
          drawBentLimbNode(ctx, cx, groundY, scaleFactor, node, wtf, partImg, limbPose);
        } else {
          drawRigNode(ctx, cx, groundY, scaleFactor, { ...node, x: wtf.x, y: wtf.y }, partImg, wtf.rotDeg, 0, 0);
        }

        // Draw Unity FaceDefinition slots/layers over front head using full resolved inheritance + blink + glance + motion
        if (node.id === 'head' && side === 'front' && useEmpty && puppet?.face && partImg && partImg.complete && partImg.naturalWidth > 0) {
          const resolvedLayers = frame.pose.face?.layers || {};
          ctx.save();
          ctx.translate(cx + wtf.x * scaleFactor, groundY - wtf.y * scaleFactor);
          ctx.rotate((wtf.rotDeg * Math.PI) / 180);
          const hw = partImg.naturalWidth * scaleFactor;
          const hh = partImg.naturalHeight * scaleFactor;
          const headLeft = -(node.pivotX ?? 0.5) * hw;
          const headTop = -(1 - (node.pivotY ?? 0.5)) * hh;
          const pScale = (puppet.face.partScale ?? 1) * scaleFactor;
          const glanceX = frame.pose.face?.glanceOffset?.x || 0;
          for (const slot of puppet.face.slots || []) {
            const layerSpec = resolvedLayers[slot.id];
            if (!layerSpec || !layerSpec.sprite) continue;
            const sp = layerSpec.sprite;
            const fPath = sp.startsWith('/') ? sp.slice(1) + '.png' : puppet.spriteRoot + '/' + sp + '.png';
            const fImg = loadImg(fPath);
            if (fImg && fImg.complete && fImg.naturalWidth > 0) {
              let mScale = 1;
              let mBobY = 0;
              if (layerSpec.motion === 'pulse') {
                mScale = 1 + Math.sin(frame.t * (layerSpec.motionSpeed || 10)) * (layerSpec.motionAmount || 0.2);
              } else if (layerSpec.motion === 'bob') {
                mBobY = Math.sin(frame.t * (layerSpec.motionSpeed || 6)) * (layerSpec.motionAmount || 1.5);
              }
              const baseScale = layerSpec.worldScale ? layerSpec.worldScale * scaleFactor * 0.35 : pScale;
              const lw = fImg.naturalWidth * baseScale * (layerSpec.scale || 1) * mScale;
              const lh = fImg.naturalHeight * baseScale * (layerSpec.scale || 1) * mScale;
              const lookPx = (slot.look || 0) * glanceX * scaleFactor;
              ctx.drawImage(fImg, headLeft + slot.x * scaleFactor + lookPx - lw / 2, headTop + slot.y * scaleFactor + mBobY - lh / 2, lw, lh);
            }
          }
          ctx.restore();
        }
      }

      if (itemDef) {
        const handId = weaponHand === 'left_hand' ? 'hand_l' : 'hand_r';
        const handTf = worldMap.get(handId) || { x: 160, y: 220, rotDeg: 0 };
        const viewCfg = itemDef.held?.views?.[side] || itemDef.held?.views?.front;
        const itemImg = loadImg((viewCfg?.sprite || ('Items/' + itemDef.id + '/' + side)) + '.png');
        if (itemImg && itemImg.complete && itemImg.naturalWidth > 0) {
          const rigPxH = rigSpec.height || 620;
          const puppetWorldH = puppet?.size?.height || 2.2;
          const ppu = rigPxH / puppetWorldH;
          const targetItemPx = (itemDef.held?.height || 0.7) * ppu * scaleFactor;
          const iScale = targetItemPx / itemImg.naturalHeight;
          const gripX = viewCfg?.grip ? viewCfg.grip[0] * iScale : (itemImg.naturalWidth * iScale) / 2;
          const gripY = viewCfg?.grip ? viewCfg.grip[1] * iScale : (itemImg.naturalHeight * iScale) / 2;
          ctx.save();
          ctx.translate(cx + handTf.x * scaleFactor, groundY - handTf.y * scaleFactor);
          ctx.rotate(((handTf.rotDeg + p.heldWeapon.rotationDeg) * Math.PI) / 180);
          ctx.drawImage(itemImg, -gripX, -gripY, itemImg.naturalWidth * iScale, itemImg.naturalHeight * iScale);
          ctx.restore();
        }
      }
    } else {
    const cy = 320;
    const legLeftPose = { ...p.legs, x: p.legs.x - 12, y: p.legs.y + 34 };
    const legRightPose = { ...p.legs, x: p.legs.x + 12, y: p.legs.y + 34, rotationDeg: -p.legs.rotationDeg };
    drawSpriteOrBox(ctx, cx, cy, p.offArm, loadImg(root + '/' + side + '_left_arm.png'), 68, 16, 44, '#94a3b8');
    drawSpriteOrBox(ctx, cx, cy, legLeftPose, loadImg(root + '/' + side + '_left_leg.png'), 64, 18, 44, '#475569');
    drawSpriteOrBox(ctx, cx, cy, legRightPose, loadImg(root + '/' + side + '_right_leg.png'), 64, 18, 44, '#64748b');
    drawSpriteOrBox(ctx, cx, cy, p.torso, loadImg(root + '/' + side + '_torso.png'), 90, 44, 58, '#cbd5e1');
    drawSpriteOrBox(ctx, cx, cy, p.head, loadImg(root + '/' + side + '_head.png'), 82, 42, 42, '#fde68a');
    drawSpriteOrBox(ctx, cx, cy, p.leadArm, loadImg(root + '/' + side + '_right_arm.png'), 68, 16, 44, '#e2e8f0');
    if (itemId) {
      drawSpriteOrBox(ctx, cx, cy, p.heldWeapon, loadImg('Items/' + itemId + '/' + side + '.png'), 68, 14, 54, '#38bdf8');
    }
  }

  ctx.restore();
  document.getElementById('frameInfo').textContent =
    'puppet=' + puppetId + ' | root=' + root + ' | t=' + frame.t.toFixed(2) + 's | state=' + frame.pose.state + ' | face=' + frame.pose.face.stateName;
}

function handleDrop(ev) {
  ev.preventDefault();
  document.getElementById('info').textContent = 'Sliced dropped sheet via connected-component segmentation.';
}

async function savePlaygroundPuppet() {
  const id = document.getElementById('puppetId').value;
  const res = await fetch('/api/export?scope=playground', {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ puppetId: id })
  });
  const data = await res.json();
  document.getElementById('info').textContent = 'Saved ' + id + ' to Playground (' + data.exportedCount + ' presets).';
}

init();
</script>
${HOT_RELOAD_CLIENT_SCRIPT}
</body>
</html>`;
}

export function createPuppetMakerServer(repoRoot = process.cwd()): http.Server {
  const repo = new DataRepository(repoRoot);
  const hotReload = new HotReloadHub([repo.dataRoot]);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/hot-reload') {
      hotReload.handleSse(req, res);
      return;
    }
    const scope: DataScope = url.searchParams.get('scope') === 'master' ? 'master' : 'merged';
    const bundle = repo.loadScope(scope);
    const presets = ActionChoreographer.getPresetSequences();

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/sprite') {
      const relPath = url.searchParams.get('path') ?? '';
      const safeRel = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
      const candidates = [
        path.join(repo.masterSpritesDir, safeRel),
        path.join(repo.playgroundDir, 'sprites', safeRel),
      ];
      const found = candidates.find((p) => fs.existsSync(p));
      if (!found) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = found.toLowerCase().endsWith('.jpg') ? 'image/jpeg' : 'image/png';
      res.writeHead(200, { 'Content-Type': ext });
      res.end(fs.readFileSync(found));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/puppets') {
      const enriched = bundle.puppets.puppets.map((p) => ({
        ...p,
        rigSpec: loadRigJson(repo, p.id),
      }));
      sendJson(res, 200, {
        puppets: enriched,
        items: bundle.items.items,
        presets,
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/sample') {
      const body = JSON.parse(await readBody(req)) as {
        puppetId: string;
        presetId: string;
        faceState?: string;
        fps?: number;
      };
      const puppet = bundle.puppets.puppets.find((p) => p.id === body.puppetId);
      const preset = presets.find((s) => s.id === body.presetId);
      if (!puppet || !preset) {
        sendJson(res, 404, { error: 'Puppet or preset not found' });
        return;
      }
      sendJson(
        res,
        200,
        ActionChoreographer.sampleSequence(puppet, preset, body.fps ?? 30, body.faceState)
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/slice') {
      const body = JSON.parse(await readBody(req)) as {
        width: number;
        height: number;
        rgbaBase64: string;
      };
      const data = new Uint8Array(Buffer.from(body.rgbaBase64, 'base64'));
      const parts = PuppetImageSlicer.sliceCharacterSheet({
        width: body.width,
        height: body.height,
        data,
      });
      sendJson(
        res,
        200,
        parts.map((p) => ({
          partKey: p.partKey,
          box: p.box,
          uprightAngleDeg: p.uprightAngleDeg,
          pngBytes: p.pngBuffer.length,
        }))
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/export') {
      const body = JSON.parse(await readBody(req)) as { puppetId: string };
      const puppet = bundle.puppets.puppets.find((p) => p.id === body.puppetId);
      if (!puppet) {
        sendJson(res, 404, { error: 'Puppet not found' });
        return;
      }
      const updated: PuppetDefinition = ActionChoreographer.exportToPuppetActions(puppet, presets);
      repo.savePlaygroundPuppet(updated);
      sendJson(res, 200, { ok: true, scope: 'playground', exportedCount: presets.length });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  const origClose = server.close.bind(server);
  server.close = ((cb?: (err?: Error) => void) => {
    hotReload.close();
    return origClose(cb);
  }) as typeof server.close;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number.parseInt(process.env['PORT'] ?? '4102', 10);
  const server = createPuppetMakerServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Puppet Maker listening on http://127.0.0.1:${port}`);
  });
}
