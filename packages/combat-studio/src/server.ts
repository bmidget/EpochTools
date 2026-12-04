import http from 'node:http';
import { pathToFileURL } from 'node:url';
import {
  loadCampaign,
  resolveDefaultCampaignDir,
  saveCampaignFile,
} from '../../../shared/src/loader.ts';
import type { CampaignBundle, CardDefinition, ItemDefinition } from '../../../shared/src/schemas.ts';
import { CombatBalancer } from './balancer.ts';
import { CombatEngine } from './engine.ts';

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
<title>EpochDeckbuilder — Combat Studio</title>
<style>
  :root { color-scheme: dark; --bg: #0f131a; --panel: #181f2a; --accent: #f59e0b; --text: #e5e7eb; --muted: #9ca3af; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--text); }
  header { padding: 14px 20px; border-bottom: 1px solid #2a3342; display: flex; justify-content: space-between; align-items: center; }
  h1 { margin: 0; font-size: 18px; color: var(--accent); }
  main { display: grid; grid-template-columns: 340px 1fr 380px; gap: 16px; padding: 16px; min-height: calc(100vh - 60px); }
  .panel { background: var(--panel); border: 1px solid #2a3342; border-radius: 8px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
  label { font-size: 12px; color: var(--muted); display: flex; flex-direction: column; gap: 4px; }
  select, input, textarea, button { background: #0f131a; color: var(--text); border: 1px solid #334155; border-radius: 6px; padding: 8px; font-size: 13px; }
  button { cursor: pointer; background: var(--accent); color: #111; font-weight: 600; border: none; }
  button.secondary { background: #263143; color: var(--text); }
  .track { display: flex; gap: 8px; flex-wrap: wrap; min-height: 68px; padding: 10px; background: #0c1016; border-radius: 6px; border: 1px dashed #334155; }
  .slot { padding: 8px 10px; border-radius: 6px; background: #1e293b; border: 1px solid #475569; font-size: 12px; }
  .log { font-family: ui-monospace, monospace; font-size: 12px; max-height: 360px; overflow: auto; background: #0b0e13; padding: 10px; border-radius: 6px; }
</style>
</head>
<body>
<header>
  <h1>Combat Studio — Overhead Sequence Track &amp; Balancer</h1>
  <span>Campaign: ${bundle.manifest.title} (${bundle.cards.cards.length} cards, ${bundle.items.items.length} items)</span>
</header>
<main>
  <section class="panel">
    <h3>Loadout &amp; Battle Config</h3>
    <label>Left Hand Item
      <select id="leftItem"></select>
    </label>
    <label>Right Hand Item
      <select id="rightItem"></select>
    </label>
    <label>Target Enemy
      <select id="enemyId"></select>
    </label>
    <label>Execution Mode
      <select id="execMode">
        <option value="sequence">Sequence (Cooldowns + Flow)</option>
        <option value="energy">Energy (Shuffled Deck)</option>
        <option value="hybrid">Hybrid (Energy + Sequence)</option>
      </select>
    </label>
    <label>Seed
      <input id="seed" value="STUDIO_01" />
    </label>
    <button onclick="runSim()">Simulate Single Fight</button>
    <button class="secondary" onclick="runBalance()">Run Monte Carlo (25x)</button>
  </section>
  <section class="panel">
    <h3>Overhead Sequence Track &amp; Combat Log</h3>
    <div id="track" class="track"></div>
    <div id="metrics"></div>
    <div id="log" class="log">Click "Simulate Single Fight" to trace Sequence Flow &amp; Combos.</div>
  </section>
  <section class="panel">
    <h3>Card / Item JSON Editor</h3>
    <label>Select Card
      <select id="cardSelect" onchange="loadCardEditor()"></select>
    </label>
    <textarea id="cardJson" rows="16"></textarea>
    <button onclick="saveCard()">Save Card to BaseCampaign</button>
    <div id="saveStatus" style="font-size:12px;color:#9ca3af;"></div>
  </section>
</main>
<script>
let campaign = null;
async function init() {
  const res = await fetch('/api/campaign');
  campaign = await res.json();
  const left = document.getElementById('leftItem');
  const right = document.getElementById('rightItem');
  for (const item of campaign.items.items) {
    left.add(new Option(item.name, item.id));
    right.add(new Option(item.name, item.id));
  }
  if (campaign.items.items.length > 1) right.selectedIndex = 1;
  const enemySel = document.getElementById('enemyId');
  for (const f of campaign.factions.factions) {
    for (const m of f.minions) enemySel.add(new Option(f.name + ' — ' + m.name, m.id));
    enemySel.add(new Option(f.name + ' [BOSS] — ' + f.boss.name, f.boss.id));
  }
  const cardSel = document.getElementById('cardSelect');
  for (const c of campaign.cards.cards) cardSel.add(new Option(c.name + ' (' + c.id + ')', c.id));
  loadCardEditor();
}
function loadCardEditor() {
  const id = document.getElementById('cardSelect').value;
  const card = campaign.cards.cards.find(c => c.id === id);
  document.getElementById('cardJson').value = JSON.stringify(card, null, 2);
}
async function saveCard() {
  const card = JSON.parse(document.getElementById('cardJson').value);
  const res = await fetch('/api/cards', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(card) });
  const data = await res.json();
  document.getElementById('saveStatus').textContent = data.ok ? 'Saved ' + card.id : 'Error: ' + data.error;
  await init();
}
async function runSim() {
  const payload = {
    leftItemId: document.getElementById('leftItem').value,
    rightItemId: document.getElementById('rightItem').value,
    enemyIds: [document.getElementById('enemyId').value],
    executionMode: document.getElementById('execMode').value,
    seed: document.getElementById('seed').value,
  };
  const res = await fetch('/api/simulate', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload) });
  const data = await res.json();
  document.getElementById('metrics').textContent = 'Result: ' + (data.victory ? 'VICTORY' : 'DEFEAT') + ' | Turns: ' + data.turns + ' | Damage: ' + data.totalDamageDealt + ' | Combos: ' + data.combosTriggered;
  const track = document.getElementById('track');
  track.innerHTML = '';
  for (const entry of data.log.filter(l => l.phase === 'player_play').slice(0, 12)) {
    const div = document.createElement('div');
    div.className = 'slot';
    div.textContent = 'T' + entry.turn + ': ' + entry.cardId + ' (' + (entry.damageDealt || 0) + ' dmg)';
    track.appendChild(div);
  }
  document.getElementById('log').textContent = data.log.map(l => '[T' + l.turn + ' ' + l.phase + '] ' + l.message).join('\\n');
}
async function runBalance() {
  const payload = {
    leftItemId: document.getElementById('leftItem').value,
    rightItemId: document.getElementById('rightItem').value,
    enemyIds: [document.getElementById('enemyId').value],
    executionMode: document.getElementById('execMode').value,
    iterations: 25
  };
  const res = await fetch('/api/balance', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload) });
  const data = await res.json();
  document.getElementById('metrics').textContent = 'WinRate: ' + (data.winRate * 100).toFixed(1) + '% | Avg TTK: ' + data.avgTurnsToKill + ' | Avg Combos: ' + data.avgCombosPerFight;
  document.getElementById('log').textContent = JSON.stringify(data, null, 2);
}
init();
</script>
</body>
</html>`;
}

export function createCombatStudioServer(campaignDir = resolveDefaultCampaignDir()): http.Server {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const bundle = loadCampaign(campaignDir);

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml(bundle));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/campaign') {
      sendJson(res, 200, bundle);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/simulate') {
      const body = JSON.parse(await readBody(req)) as {
        leftItemId?: string;
        rightItemId?: string;
        enemyIds: string[];
        executionMode?: 'sequence' | 'energy' | 'hybrid';
        seed?: string;
      };
      const engine = new CombatEngine(bundle);
      const { state, rng } = engine.createBattle({
        leftItemId: body.leftItemId,
        rightItemId: body.rightItemId,
        enemyIds: body.enemyIds,
        seed: body.seed ?? 'STUDIO_01',
        config: { executionMode: body.executionMode ?? 'sequence' },
      });
      const summary = engine.autoPlayBattle(state, rng);
      sendJson(res, 200, summary);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/balance') {
      const body = JSON.parse(await readBody(req)) as {
        leftItemId?: string;
        rightItemId?: string;
        enemyIds: string[];
        executionMode?: 'sequence' | 'energy' | 'hybrid';
        iterations?: number;
      };
      const balancer = new CombatBalancer(bundle);
      const result = balancer.runMonteCarlo({
        loadout: {
          id: 'studio_custom',
          label: 'Studio Custom',
          leftItemId: body.leftItemId,
          rightItemId: body.rightItemId,
        },
        factionId: 'custom',
        enemyIds: body.enemyIds,
        iterations: body.iterations ?? 25,
        config: { executionMode: body.executionMode ?? 'sequence' },
      });
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/cards') {
      const updated = JSON.parse(await readBody(req)) as CardDefinition;
      const idx = bundle.cards.cards.findIndex((c) => c.id === updated.id);
      if (idx >= 0) {
        bundle.cards.cards[idx] = updated;
      } else {
        bundle.cards.cards.push(updated);
      }
      saveCampaignFile(campaignDir, 'cards.json', bundle.cards);
      sendJson(res, 200, { ok: true, id: updated.id });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/items') {
      const updated = JSON.parse(await readBody(req)) as ItemDefinition;
      const idx = bundle.items.items.findIndex((i) => i.id === updated.id);
      if (idx >= 0) {
        bundle.items.items[idx] = updated;
      } else {
        bundle.items.items.push(updated);
      }
      saveCampaignFile(campaignDir, 'items.json', bundle.items);
      sendJson(res, 200, { ok: true, id: updated.id });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number.parseInt(process.env['PORT'] ?? '4101', 10);
  const server = createCombatStudioServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Combat Studio listening on http://127.0.0.1:${port}`);
  });
}
