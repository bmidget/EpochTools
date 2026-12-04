import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { loadCampaign, resolveDefaultCampaignDir } from '../../../shared/src/loader.ts';
import type { CampaignBundle } from '../../../shared/src/schemas.ts';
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

function renderHtml(bundle: CampaignBundle): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>EpochDeckbuilder — Narrative &amp; World Simulator</title>
<style>
  :root { color-scheme: dark; --bg: #0f131a; --panel: #181f2a; --accent: #34d399; --text: #e5e7eb; --muted: #9ca3af; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--text); }
  header { padding: 14px 20px; border-bottom: 1px solid #2a3342; display: flex; justify-content: space-between; align-items: center; }
  h1 { margin: 0; font-size: 18px; color: var(--accent); }
  main { display: grid; grid-template-columns: 320px 1fr; gap: 16px; padding: 16px; min-height: calc(100vh - 60px); }
  .panel { background: var(--panel); border: 1px solid #2a3342; border-radius: 8px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
  input, select, button { background: #0f131a; color: var(--text); border: 1px solid #334155; border-radius: 6px; padding: 8px; font-size: 13px; }
  button { cursor: pointer; background: var(--accent); color: #052e16; font-weight: 600; border: none; }
  pre { background: #0b0e13; padding: 12px; border-radius: 6px; overflow: auto; max-height: 520px; font-size: 12px; }
</style>
</head>
<body>
<header>
  <h1>Narrative Sim — Ouroboros Timeline &amp; Dialogue Debugger</h1>
  <span>Towns: ${bundle.towns.towns.length} | Quests: ${bundle.quests.quests.length}</span>
</header>
<main>
  <section class="panel">
    <h3>World Seed &amp; Audit</h3>
    <label>Seed <input id="seed" value="LOOP_ALPHA_42" /></label>
    <label>Chosen Character <input id="charId" value="character_chronomancer" /></label>
    <button onclick="rollWorld()">Generate World &amp; Resolve Dialogue</button>
    <button onclick="runAudit()">Run 20-Seed Reachability Audit</button>
  </section>
  <section class="panel">
    <h3>Simulation Output</h3>
    <pre id="out">Click "Generate World" or "Run Reachability Audit".</pre>
  </section>
</main>
<script>
async function rollWorld() {
  const res = await fetch('/api/world', {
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
  const res = await fetch('/api/audit', { method: 'POST', headers: {'Content-Type':'application/json'}, body: '{}' });
  document.getElementById('out').textContent = JSON.stringify(await res.json(), null, 2);
}
</script>
</body>
</html>`;
}

export function createNarrativeSimServer(campaignDir = resolveDefaultCampaignDir()): http.Server {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const bundle = loadCampaign(campaignDir);

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml(bundle));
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
      sendJson(res, 200, { world, dialogues });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/audit') {
      const resolver = new DialogueResolver(bundle);
      const seeds = Array.from({ length: 20 }, (_, i) => `AUDIT_SEED_${i + 1}`);
      sendJson(res, 200, resolver.auditReachability(seeds));
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number.parseInt(process.env['PORT'] ?? '4103', 10);
  const server = createNarrativeSimServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Narrative Sim listening on http://127.0.0.1:${port}`);
  });
}
