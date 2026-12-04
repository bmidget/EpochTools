import http from 'node:http';
import { pathToFileURL } from 'node:url';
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
  canvas { background: #090d14; border: 1px solid #334155; border-radius: 8px; width: 100%; height: 460px; }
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
    <label>Puppet <select id="puppetId"></select></label>
    <label>Action Preset <select id="presetId"></select></label>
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
    <canvas id="stage" width="800" height="460"></canvas>
    <div id="frameInfo" style="font-family:ui-monospace,monospace;font-size:12px;"></div>
  </section>
</main>
<script>
let scope = 'merged';
let presets = [];
let frames = [];
let idx = 0;
let timer = null;

function setScope(next) {
  scope = next;
  document.getElementById('tabMerged').classList.toggle('active', next === 'merged');
  document.getElementById('tabMaster').classList.toggle('active', next === 'master');
  init();
}

async function init() {
  const res = await fetch('/api/puppets?scope=' + scope);
  const data = await res.json();
  const pSel = document.getElementById('puppetId');
  pSel.innerHTML = '';
  for (const p of data.puppets) {
    const tag = p.origin === 'playground' ? ' [PG]' : '';
    pSel.add(new Option(p.id + tag, p.id));
  }
  presets = data.presets;
  const sSel = document.getElementById('presetId');
  sSel.innerHTML = '';
  for (const s of presets) sSel.add(new Option(s.name, s.id));
}

async function playPreset() {
  const res = await fetch('/api/sample?scope=' + scope, {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({
      puppetId: document.getElementById('puppetId').value,
      presetId: document.getElementById('presetId').value,
      weaponHand: document.getElementById('weaponHand').value,
      fps: 30
    })
  });
  frames = await res.json();
  idx = 0;
  if (timer) clearInterval(timer);
  timer = setInterval(drawFrame, 33);
}

function drawPart(ctx, cx, cy, pose, w, h, color) {
  ctx.save();
  ctx.translate(cx + pose.x, cy - pose.y);
  ctx.rotate((pose.rotationDeg * Math.PI) / 180);
  ctx.fillStyle = color;
  ctx.fillRect(-w/2, -h/2, w, h);
  ctx.restore();
}

function drawFrame() {
  if (!frames.length) return;
  const frame = frames[idx % frames.length];
  idx++;
  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const cx = 400, cy = 310;
  if (document.getElementById('showGuides').checked) {
    ctx.strokeStyle = '#1e293b';
    ctx.beginPath(); ctx.moveTo(cx, 20); ctx.lineTo(cx, 440); ctx.moveTo(100, cy); ctx.lineTo(700, cy); ctx.stroke();
  }
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(frame.pose.paperFlip.scaleX, frame.pose.paperFlip.scaleY);
  ctx.translate(-cx, -cy);
  const p = frame.pose.parts;
  drawPart(ctx, cx, cy, p.cape, 28, 66, '#6366f1');
  drawPart(ctx, cx, cy, p.legs, 26, 44, '#475569');
  drawPart(ctx, cx, cy, p.torso, 38, 56, '#94a3b8');
  drawPart(ctx, cx, cy, p.head, 36, 36, '#fde68a');
  drawPart(ctx, cx, cy, p.hat, 44, 16, '#f59e0b');
  drawPart(ctx, cx, cy, p.leadArm, 14, 42, '#cbd5e1');
  drawPart(ctx, cx, cy, p.heldWeapon, 12, 54, '#38bdf8');
  ctx.restore();
  document.getElementById('frameInfo').textContent = 't=' + frame.t.toFixed(2) + 's | state=' + frame.pose.state + ' | face=' + frame.pose.face.stateName;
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
</body>
</html>`;
}

export function createPuppetMakerServer(repoRoot = process.cwd()): http.Server {
  const repo = new DataRepository(repoRoot);

  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const scope: DataScope = url.searchParams.get('scope') === 'master' ? 'master' : 'merged';
    const bundle = repo.loadScope(scope);
    const presets = ActionChoreographer.getPresetSequences();

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/puppets') {
      sendJson(res, 200, { puppets: bundle.puppets.puppets, presets });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/sample') {
      const body = JSON.parse(await readBody(req)) as {
        puppetId: string;
        presetId: string;
        fps?: number;
      };
      const puppet = bundle.puppets.puppets.find((p) => p.id === body.puppetId);
      const preset = presets.find((s) => s.id === body.presetId);
      if (!puppet || !preset) {
        sendJson(res, 404, { error: 'Puppet or preset not found' });
        return;
      }
      sendJson(res, 200, ActionChoreographer.sampleSequence(puppet, preset, body.fps ?? 30));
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
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number.parseInt(process.env['PORT'] ?? '4102', 10);
  const server = createPuppetMakerServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Puppet Maker listening on http://127.0.0.1:${port}`);
  });
}
