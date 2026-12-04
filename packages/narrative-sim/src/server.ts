import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { HOT_RELOAD_CLIENT_SCRIPT, HotReloadHub } from '../../../shared/src/hotReload.ts';
import { DataRepository } from '../../../shared/src/repository.ts';
import type { DataScope, MonumentScenario } from '../../../shared/src/schemas.ts';
import { DialogueResolver } from './dialogueResolver.ts';
import { WorldSimulator } from './worldSim.ts';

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
<title>EpochDeckbuilder — Scenario &amp; Complexity Generator</title>
<style>
  :root { color-scheme: dark; --bg: #0c1017; --panel: #151c28; --accent: #34d399; --pg: #a855f7; --text: #e5e7eb; --muted: #9ca3af; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--text); }
  header { padding: 12px 20px; border-bottom: 1px solid #263142; display: flex; justify-content: space-between; align-items: center; }
  h1 { margin: 0; font-size: 17px; color: var(--accent); }
  main { display: grid; grid-template-columns: 330px 1fr; gap: 14px; padding: 14px; min-height: calc(100vh - 58px); }
  .panel { background: var(--panel); border: 1px solid #263142; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  input, select, button { background: #0c1017; color: var(--text); border: 1px solid #334155; border-radius: 6px; padding: 7px; font-size: 13px; }
  button { cursor: pointer; background: var(--accent); color: #052e16; font-weight: 700; border: none; }
  button.pg { background: var(--pg); color: #fff; }
  pre { background: #090c11; padding: 12px; border-radius: 6px; overflow: auto; max-height: 540px; font-size: 12px; }
</style>
</head>
<body>
<header>
  <h1>Narrative Sim — Ouroboros Timeline &amp; Scenario Complexity Generator</h1>
  <label style="font-size:12px;">Scope:
    <select id="scopeSelect">
      <option value="merged">Master + Playground Scenarios</option>
      <option value="master">Master Scenarios Only</option>
    </select>
  </label>
</header>
<main>
  <section class="panel">
    <h3>World Seed &amp; 100-Seed Audit</h3>
    <label>Seed <input id="seed" value="LOOP_ALPHA_42" /></label>
    <label>Chosen Character <input id="charId" value="character_chronomancer" /></label>
    <button onclick="rollWorld()">Generate World &amp; Step Dialogue</button>
    <button onclick="runAudit()">Run 100-Seed Reachability Audit</button>
    <hr style="border-color:#263142;width:100%;" />
    <h4>Playground Scenario Builder</h4>
    <label>Scenario ID <input id="scId" value="pg_scenario_custom" /></label>
    <label>Title <input id="scTitle" value="Custom Sandbox Rift" /></label>
    <button class="pg" onclick="saveScenario()">Save to Playground Scenarios</button>
  </section>
  <section class="panel">
    <h3>Simulation Output</h3>
    <pre id="out">Click "Generate World" or "Run 100-Seed Reachability Audit".</pre>
  </section>
</main>
<script>
async function rollWorld() {
  const scope = document.getElementById('scopeSelect').value;
  const res = await fetch('/api/world?scope=' + scope, {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({
      seed: document.getElementById('seed').value,
      chosenCharacterId: document.getElementById('charId').value
    })
  });
  document.getElementById('out').textContent = JSON.stringify(await res.json(), null, 2);
}
async function runAudit() {
  const scope = document.getElementById('scopeSelect').value;
  const res = await fetch('/api/audit?scope=' + scope, { method: 'POST', headers: {'Content-Type':'application/json'}, body: '{}' });
  document.getElementById('out').textContent = JSON.stringify(await res.json(), null, 2);
}
async function saveScenario() {
  const res = await fetch('/api/scenarios', {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({
      id: document.getElementById('scId').value,
      title: document.getElementById('scTitle').value,
      weight: 30,
      description: 'Authored in Playground Narrative Sim.',
      requiredKeyTag: 'clear_sand',
      setsFlags: ['pg_custom_flag']
    })
  });
  document.getElementById('out').textContent = JSON.stringify(await res.json(), null, 2);
}
</script>
${HOT_RELOAD_CLIENT_SCRIPT}
</body>
</html>`;
}

export function createNarrativeSimServer(repoRoot = process.cwd()): http.Server {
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

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml());
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/world') {
      const body = JSON.parse(await readBody(req)) as {
        seed?: string;
        chosenCharacterId?: string;
      };
      const sim = new WorldSimulator(bundle);
      const resolver = new DialogueResolver(bundle);
      const world = sim.generateWorld(
        body.seed ?? 'LOOP_ALPHA_42',
        body.chosenCharacterId ?? 'character_chronomancer'
      );
      const dialogues = world.towns.flatMap((tn) => {
        const townDef = bundle.towns.towns.find((t) => t.id === tn.townId);
        return (townDef?.npcs ?? []).map((npc) =>
          resolver.resolveNpcDialogue(npc, world.chronicle, true)
        );
      });
      sendJson(res, 200, { scope, world, dialogues });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/audit') {
      const resolver = new DialogueResolver(bundle);
      const seeds = Array.from({ length: 100 }, (_, i) => `AUDIT_SEED_${i + 1}`);
      sendJson(res, 200, resolver.auditReachability(seeds));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/scenarios') {
      const scenario = JSON.parse(await readBody(req)) as MonumentScenario;
      const savedPath = repo.savePlaygroundScenario(scenario);
      sendJson(res, 200, { ok: true, scope: 'playground', id: scenario.id, savedPath });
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
  const port = Number.parseInt(process.env['PORT'] ?? '4103', 10);
  const server = createNarrativeSimServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Narrative Sim listening on http://127.0.0.1:${port}`);
  });
}
