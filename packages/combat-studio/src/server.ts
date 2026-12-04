import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { HOT_RELOAD_CLIENT_SCRIPT, HotReloadHub } from '../../../shared/src/hotReload.ts';
import { DataRepository } from '../../../shared/src/repository.ts';
import type {
  CardDefinition,
  DataScope,
  ItemDefinition,
} from '../../../shared/src/schemas.ts';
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

function renderHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>EpochDeckbuilder — Combat Studio &amp; Battle Feel Playground</title>
<style>
  :root { color-scheme: dark; --bg: #0c1017; --panel: #151c28; --accent: #f59e0b; --pg: #a855f7; --text: #e5e7eb; --muted: #9ca3af; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--text); }
  header { padding: 12px 20px; border-bottom: 1px solid #263142; display: flex; justify-content: space-between; align-items: center; }
  h1 { margin: 0; font-size: 17px; color: var(--accent); }
  .toolbar { display: flex; gap: 10px; align-items: center; }
  main { display: grid; grid-template-columns: 300px 1fr 360px; gap: 14px; padding: 14px; min-height: calc(100vh - 58px); }
  .panel { background: var(--panel); border: 1px solid #263142; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  label { font-size: 12px; color: var(--muted); display: flex; flex-direction: column; gap: 4px; }
  select, input, textarea, button { background: #0c1017; color: var(--text); border: 1px solid #334155; border-radius: 6px; padding: 7px; font-size: 13px; }
  button { cursor: pointer; background: var(--accent); color: #111; font-weight: 700; border: none; }
  button.pg { background: var(--pg); color: #fff; }
  button.secondary { background: #263143; color: var(--text); }
  .arena { display: flex; justify-content: space-between; padding: 10px 16px; background: #0b0f16; border-radius: 6px; border: 1px solid #263142; }
  .track { display: flex; gap: 8px; flex-wrap: wrap; min-height: 76px; padding: 10px; background: #090d13; border-radius: 6px; border: 2px dashed #334155; align-items: center; }
  .slot { padding: 8px 10px; border-radius: 6px; background: #1e293b; border: 1px solid #475569; font-size: 12px; cursor: grab; user-select: none; }
  .slot.pg { border-color: var(--pg); }
  .tray { display: flex; gap: 8px; overflow-x: auto; padding: 8px; background: #0b0f16; border-radius: 6px; border: 1px solid #263142; }
  .card-pill { min-width: 120px; padding: 8px; border-radius: 6px; background: #182232; border: 1px solid #334155; cursor: grab; font-size: 12px; }
  .stomp-bar { height: 14px; background: #1e293b; border-radius: 999px; overflow: hidden; position: relative; }
  .stomp-zone { position: absolute; left: 55%; width: 25%; top: 0; bottom: 0; background: rgba(245, 158, 11, 0.35); }
  .stomp-cursor { position: absolute; width: 4px; top: 0; bottom: 0; background: #38bdf8; left: 0%; }
  .log { font-family: ui-monospace, monospace; font-size: 12px; max-height: 220px; overflow: auto; background: #090c11; padding: 8px; border-radius: 6px; }
</style>
</head>
<body>
<header>
  <h1>Combat Studio — Battle Feel Playground &amp; Balancer</h1>
  <div class="toolbar">
    <label style="flex-direction:row;align-items:center;gap:6px;">Scope:
      <select id="scopeSelect" onchange="init()">
        <option value="merged">Master + Playground Merged</option>
        <option value="master">Master Only (Canonical)</option>
      </select>
    </label>
    <label style="flex-direction:row;align-items:center;gap:6px;">
      <input type="checkbox" id="pureCardMode" /> Pure Card Mode
    </label>
  </div>
</header>
<main>
  <section class="panel">
    <h3>Loadout &amp; Arena</h3>
    <label>Left Hand Item <select id="leftItem"></select></label>
    <label>Right Hand Item <select id="rightItem"></select></label>
    <label>Target Enemy <select id="enemyId"></select></label>
    <label>Execution Mode
      <select id="execMode">
        <option value="sequence">Sequence (Cooldowns + Flow)</option>
        <option value="energy">Energy (Shuffled Deck)</option>
        <option value="hybrid">Hybrid (Energy + Sequence)</option>
      </select>
    </label>
    <label>Seed <input id="seed" value="PLAYGROUND_01" /></label>
    <button onclick="executeSequenceGo()">GO — Execute Overhead Track</button>
    <button class="secondary" onclick="runAutoSim()">Auto-Play Full Battle</button>
    <button class="secondary" onclick="runBalance()">Run Monte Carlo (25x)</button>
  </section>
  <section class="panel">
    <h3>Overhead Sequence Track (Drag Cards Here / Drag Off to Remove)</h3>
    <div id="track" class="track" ondragover="event.preventDefault()" ondrop="dropToTrack(event)"></div>
    <div class="stomp-bar"><div class="stomp-zone"></div><div id="stompCursor" class="stomp-cursor"></div></div>
    <div class="arena">
      <div id="playerHud">Player: 60/60 HP</div>
      <div id="enemyHud">Enemy: Target 0</div>
    </div>
    <h4>Available Hand Tray (No Draw/Discard Piles in Base Mode)</h4>
    <div id="tray" class="tray"></div>
    <div id="metrics" style="font-size:13px;color:#fbbf24;"></div>
    <div id="log" class="log">Drag cards onto the Overhead Sequence Track or click Auto-Play.</div>
  </section>
  <section class="panel">
    <h3>Master vs. Playground Forge</h3>
    <label>Select Card <select id="cardSelect" onchange="loadCardEditor()"></select></label>
    <textarea id="cardJson" rows="14"></textarea>
    <button class="pg" onclick="saveCard('playground')">Save to Playground (Never Exported)</button>
    <button onclick="saveCard('master')">Save to Master (Unity Canonical)</button>
    <div id="saveStatus" style="font-size:12px;color:#9ca3af;"></div>
  </section>
</main>
<script>
let campaign = null;
let trackCards = [];

async function init() {
  const scope = document.getElementById('scopeSelect').value;
  const res = await fetch('/api/campaign?scope=' + scope);
  campaign = await res.json();
  const left = document.getElementById('leftItem');
  const right = document.getElementById('rightItem');
  left.innerHTML = ''; right.innerHTML = '';
  for (const item of campaign.items.items) {
    const tag = item.origin === 'playground' ? ' [PG]' : '';
    left.add(new Option(item.name + tag, item.id));
    right.add(new Option(item.name + tag, item.id));
  }
  if (campaign.items.items.length > 1) right.selectedIndex = 1;
  const enemySel = document.getElementById('enemyId');
  enemySel.innerHTML = '';
  for (const f of campaign.factions.factions) {
    for (const m of f.minions) enemySel.add(new Option(f.name + ' — ' + m.name, m.id));
    enemySel.add(new Option(f.name + ' [BOSS] — ' + f.boss.name, f.boss.id));
  }
  const cardSel = document.getElementById('cardSelect');
  cardSel.innerHTML = '';
  for (const c of campaign.cards.cards) {
    const tag = c.origin === 'playground' ? ' [PG]' : '';
    cardSel.add(new Option(c.name + tag + ' (' + c.id + ')', c.id));
  }
  renderTray();
  loadCardEditor();
}

function renderTray() {
  const tray = document.getElementById('tray');
  tray.innerHTML = '';
  for (const c of campaign.cards.cards) {
    const div = document.createElement('div');
    div.className = 'card-pill';
    div.draggable = true;
    div.ondragstart = (ev) => ev.dataTransfer.setData('text/plain', c.id);
    div.onclick = () => { trackCards.push({ id: c.id, targetIdx: 0 }); renderTrack(); };
    div.innerHTML = '<b>' + c.name + '</b><br/><span>' + (c.origin || 'master') + ' | ' + (c.sequence?.link || 'Card') + '</span>';
    tray.appendChild(div);
  }
}

function dropToTrack(ev) {
  ev.preventDefault();
  const cardId = ev.dataTransfer.getData('text/plain');
  if (cardId) { trackCards.push({ id: cardId, targetIdx: 0 }); renderTrack(); }
}

function renderTrack() {
  const track = document.getElementById('track');
  track.innerHTML = '';
  trackCards.forEach((slot, idx) => {
    const card = campaign.cards.cards.find(c => c.id === slot.id);
    const div = document.createElement('div');
    div.className = 'slot' + (card?.origin === 'playground' ? ' pg' : '');
    div.textContent = (idx + 1) + '. ' + (card?.name || slot.id) + ' → Enemy #' + (slot.targetIdx + 1);
    div.onclick = () => { trackCards.splice(idx, 1); renderTrack(); };
    track.appendChild(div);
  });
}

function loadCardEditor() {
  const id = document.getElementById('cardSelect').value;
  const card = campaign.cards.cards.find(c => c.id === id);
  document.getElementById('cardJson').value = JSON.stringify(card, null, 2);
}

async function saveCard(targetScope) {
  const card = JSON.parse(document.getElementById('cardJson').value);
  const res = await fetch('/api/cards?target=' + targetScope, {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(card)
  });
  const data = await res.json();
  document.getElementById('saveStatus').textContent = data.ok ? 'Saved ' + card.id + ' to ' + targetScope : 'Error: ' + data.error;
  await init();
}

async function executeSequenceGo() {
  document.getElementById('stompCursor').style.left = '66%';
  await runAutoSim();
}

async function runAutoSim() {
  const res = await fetch('/api/simulate?scope=' + document.getElementById('scopeSelect').value, {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({
      leftItemId: document.getElementById('leftItem').value,
      rightItemId: document.getElementById('rightItem').value,
      enemyIds: [document.getElementById('enemyId').value],
      executionMode: document.getElementById('execMode').value,
      seed: document.getElementById('seed').value,
    })
  });
  const data = await res.json();
  document.getElementById('metrics').textContent = (data.victory ? 'VICTORY' : 'DEFEAT') + ' | Turns: ' + data.turns + ' | Damage: ' + data.totalDamageDealt + ' | Combos: ' + data.combosTriggered;
  document.getElementById('log').textContent = data.log.map(l => '[T' + l.turn + ' ' + l.phase + '] ' + l.message).join('\\n');
}

async function runBalance() {
  const res = await fetch('/api/balance?scope=' + document.getElementById('scopeSelect').value, {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({
      leftItemId: document.getElementById('leftItem').value,
      rightItemId: document.getElementById('rightItem').value,
      enemyIds: [document.getElementById('enemyId').value],
      executionMode: document.getElementById('execMode').value,
      iterations: 25
    })
  });
  const data = await res.json();
  document.getElementById('metrics').textContent = 'WinRate: ' + (data.winRate * 100).toFixed(1) + '% | Avg TTK: ' + data.avgTurnsToKill;
  document.getElementById('log').textContent = JSON.stringify(data, null, 2);
}

init();
</script>
${HOT_RELOAD_CLIENT_SCRIPT}
</body>
</html>`;
}

export function createCombatStudioServer(repoRoot = process.cwd()): http.Server {
  const repo = new DataRepository(repoRoot);
  const hotReload = new HotReloadHub([repo.dataRoot]);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/hot-reload') {
      hotReload.handleSse(req, res);
      return;
    }
    const scopeParam = url.searchParams.get('scope');
    const scope: DataScope = scopeParam === 'master' ? 'master' : 'merged';
    const bundle = repo.loadScope(scope);

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml());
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
      sendJson(res, 200, engine.autoPlayBattle(state, rng));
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
      sendJson(
        res,
        200,
        balancer.runMonteCarlo({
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
        })
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/cards') {
      try {
        const target = url.searchParams.get('target') === 'master' ? 'master' : 'playground';
        const card = JSON.parse(await readBody(req)) as CardDefinition;
        const savedPath =
          target === 'master' ? repo.saveMasterCard(card) : repo.savePlaygroundCard(card);
        sendJson(res, 200, { ok: true, id: card.id, scope: target, savedPath });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: (err as Error).message });
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/items') {
      const item = JSON.parse(await readBody(req)) as ItemDefinition;
      const savedPath = repo.savePlaygroundItem(item);
      sendJson(res, 200, { ok: true, id: item.id, scope: 'playground', savedPath });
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
  const port = Number.parseInt(process.env['PORT'] ?? '4101', 10);
  const server = createCombatStudioServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Combat Studio listening on http://127.0.0.1:${port}`);
  });
}
