import http from 'node:http';
import { pathToFileURL } from 'node:url';
import {
  loadCampaign,
  resolveDefaultCampaignDir,
  saveCampaignFile,
} from '../../../shared/src/loader.ts';
import type { CampaignBundle, PuppetDefinition } from '../../../shared/src/schemas.ts';
import { ActionChoreographer } from './choreographer.ts';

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

function renderHtml(bundle: CampaignBundle): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>EpochDeckbuilder — Puppet Maker</title>
<style>
  :root { color-scheme: dark; --bg: #0f131a; --panel: #181f2a; --accent: #38bdf8; --text: #e5e7eb; --muted: #9ca3af; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--text); }
  header { padding: 14px 20px; border-bottom: 1px solid #2a3342; display: flex; justify-content: space-between; align-items: center; }
  h1 { margin: 0; font-size: 18px; color: var(--accent); }
  main { display: grid; grid-template-columns: 300px 1fr; gap: 16px; padding: 16px; min-height: calc(100vh - 60px); }
  .panel { background: var(--panel); border: 1px solid #2a3342; border-radius: 8px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
  select, button { background: #0f131a; color: var(--text); border: 1px solid #334155; border-radius: 6px; padding: 8px; font-size: 13px; }
  button { cursor: pointer; background: var(--accent); color: #0b1120; font-weight: 600; border: none; }
  canvas { background: #0b0f17; border: 1px solid #334155; border-radius: 8px; width: 100%; height: 460px; }
</style>
</head>
<body>
<header>
  <h1>Puppet Maker — Cutout Rig &amp; Action Choreographer</h1>
  <span>Puppets loaded: ${bundle.puppets.puppets.length}</span>
</header>
<main>
  <section class="panel">
    <h3>Controls</h3>
    <label>Puppet
      <select id="puppetId"></select>
    </label>
    <label>Choreography Preset
      <select id="presetId"></select>
    </label>
    <button onclick="playPreset()">Play &amp; Sample (30 FPS)</button>
    <button onclick="exportActions()">Export Presets to puppets.json</button>
    <div id="info" style="font-size:12px;color:#9ca3af;"></div>
  </section>
  <section class="panel">
    <canvas id="stage" width="800" height="460"></canvas>
    <div id="frameInfo" style="font-family:ui-monospace,monospace;font-size:12px;"></div>
  </section>
</main>
<script>
let presets = [];
let frames = [];
let idx = 0;
let timer = null;

async function init() {
  const res = await fetch('/api/puppets');
  const data = await res.json();
  const pSel = document.getElementById('puppetId');
  for (const p of data.puppets) pSel.add(new Option(p.id, p.id));
  presets = data.presets;
  const sSel = document.getElementById('presetId');
  for (const s of presets) sSel.add(new Option(s.name, s.id));
}

async function playPreset() {
  const res = await fetch('/api/sample', {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({
      puppetId: document.getElementById('puppetId').value,
      presetId: document.getElementById('presetId').value,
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
  document.getElementById('frameInfo').textContent = 't=' + frame.t.toFixed(2) + 's | state=' + frame.pose.state + ' | face=' + frame.pose.face.stateName + ' | cape=' + p.cape.rotationDeg.toFixed(1) + 'deg';
}

async function exportActions() {
  const res = await fetch('/api/export', {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ puppetId: document.getElementById('puppetId').value })
  });
  const data = await res.json();
  document.getElementById('info').textContent = 'Exported ' + data.exportedCount + ' actions to puppets.json';
}
init();
</script>
</body>
</html>`;
}

export function createPuppetMakerServer(campaignDir = resolveDefaultCampaignDir()): http.Server {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const bundle = loadCampaign(campaignDir);
    const presets = ActionChoreographer.getPresetSequences();

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml(bundle));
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
      const frames = ActionChoreographer.sampleSequence(puppet, preset, body.fps ?? 30);
      sendJson(res, 200, frames);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/export') {
      const body = JSON.parse(await readBody(req)) as { puppetId: string };
      const idx = bundle.puppets.puppets.findIndex((p) => p.id === body.puppetId);
      if (idx < 0) {
        sendJson(res, 404, { error: 'Puppet not found' });
        return;
      }
      const updated: PuppetDefinition = ActionChoreographer.exportToPuppetActions(
        bundle.puppets.puppets[idx]!,
        presets
      );
      bundle.puppets.puppets[idx] = updated;
      saveCampaignFile(campaignDir, 'puppets.json', bundle.puppets);
      sendJson(res, 200, { ok: true, exportedCount: presets.length });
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
