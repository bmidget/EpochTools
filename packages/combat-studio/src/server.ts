import fs from 'node:fs';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { HOT_RELOAD_CLIENT_SCRIPT, HotReloadHub } from '../../../shared/src/hotReload.ts';
import { DataRepository } from '../../../shared/src/repository.ts';
import type {
  CardDefinition,
  DataScope,
  ItemDefinition,
} from '../../../shared/src/schemas.ts';
import {
  ArenaRequestError,
  getArenaSetup,
  previewArenaTrack,
  resolveArenaSprite,
  runArenaTurns,
} from './arena.ts';
import { ARENA_CSS, ARENA_HTML, ARENA_SCRIPT } from './arenaUi.ts';
import { BALANCER_CSS, BALANCER_HTML, BALANCER_SCRIPT } from './balancerUi.ts';
import { CombatBalancer } from './balancer.ts';
import { CARD_KIT_CSS, CARD_KIT_SCRIPT } from './cardKit.ts';
import { CombatEngine } from './engine.ts';
import { getStudioCatalog, previewCardDraft, validateCardDraft } from './forge.ts';
import { ARENA_ICON_NAMES, loadPhosphorIcons, toInlineScriptJson } from './icons.ts';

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

function renderHtml(icons: Record<string, string>): string {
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
  label { font-size: 12px; color: var(--muted); display: flex; flex-direction: column; gap: 4px; }
  select, input, textarea, button { background: #0c1017; color: var(--text); border: 1px solid #334155; border-radius: 6px; padding: 7px; font-size: 13px; }
  button { cursor: pointer; background: var(--accent); color: #111; font-weight: 700; border: none; }
  button.pg { background: var(--pg); color: #fff; }
  button.secondary { background: #263143; color: var(--text); }
  .view-tabs { display: flex; gap: 6px; }
  .view-tab { background: #1e293b; color: var(--text); border: 1px solid #334155; font-weight: 600; }
  .view-tab.active { background: var(--accent); color: #111; border-color: var(--accent); }
${CARD_KIT_CSS}
${ARENA_CSS}
${BALANCER_CSS}
</style>
</head>
<body>
<header>
  <h1>Combat Studio — Battle Feel Playground &amp; Balancer</h1>
  <nav class="view-tabs">
    <button class="view-tab" data-view="arena" onclick="showView('arena')">Interactive Battle</button>
    <button class="view-tab" data-view="balancer" onclick="showView('balancer')">Balancer &amp; Forge</button>
  </nav>
  <div class="toolbar">
    <label style="flex-direction:row;align-items:center;gap:6px;">Scope:
      <select id="scopeSelect">
        <option value="merged">Master + Playground Merged</option>
        <option value="master">Master Only (Canonical)</option>
      </select>
    </label>
    <label style="flex-direction:row;align-items:center;gap:6px;">
      <input type="checkbox" id="pureCardMode" /> Pure Card Mode
    </label>
  </div>
</header>
${ARENA_HTML}
${BALANCER_HTML}
<script>
function showView(name) {
  const view = name === 'balancer' ? 'balancer' : 'arena';
  document.getElementById('viewArena').style.display = view === 'arena' ? '' : 'none';
  document.getElementById('viewBalancer').style.display = view === 'balancer' ? '' : 'none';
  for (const t of document.querySelectorAll('.view-tab')) t.classList.toggle('active', t.dataset.view === view);
  if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
  if (view === 'arena' && window.arenaRedraw) window.arenaRedraw();
}
showView(location.hash === '#balancer' ? 'balancer' : 'arena');
</script>
<script>window.PHOSPHOR_ICONS = ${toInlineScriptJson(icons)};</script>
<script>
${CARD_KIT_SCRIPT}
</script>
<script>
${ARENA_SCRIPT}
</script>
<script>
${BALANCER_SCRIPT}
</script>
${HOT_RELOAD_CLIENT_SCRIPT}
</body>
</html>`;
}

export function createCombatStudioServer(repoRoot = process.cwd()): http.Server {
  const repo = new DataRepository(repoRoot);
  const hotReload = new HotReloadHub([repo.dataRoot]);
  const icons = loadPhosphorIcons(repoRoot, ARENA_ICON_NAMES, 'bold');

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/hot-reload') {
      hotReload.handleSse(req, res);
      return;
    }
    const scopeParam = url.searchParams.get('scope');
    const scope: DataScope = scopeParam === 'master' ? 'master' : 'merged';
    const styleParam = url.searchParams.get('style') || undefined;

    if (req.method === 'GET' && url.pathname === '/api/battle-styles') {
      sendJson(res, 200, {
        activeStyleId: repo.getActiveBattleStyleId(),
        styles: repo.listBattleStyles(),
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/battle-styles/active') {
      try {
        const body = JSON.parse(await readBody(req)) as { styleId?: string; target?: 'master' | 'playground' };
        if (!body.styleId) {
          sendJson(res, 400, { error: 'styleId is required' });
          return;
        }
        const activeStyleId = repo.setActiveBattleStyleId(
          body.styleId,
          body.target === 'playground' ? 'playground' : 'master'
        );
        sendJson(res, 200, { ok: true, activeStyleId });
      } catch (err) {
        sendJson(res, 400, { error: (err as Error).message });
      }
      return;
    }

    const styleMatch = url.pathname.match(/^\/api\/battle-styles\/([a-z0-9_-]+)$/);
    if (styleMatch) {
      const styleId = styleMatch[1]!;
      if (req.method === 'GET') {
        const setup = repo.loadBattleStyleSetup(styleId, scope);
        if (!setup) {
          sendJson(res, 404, { error: `Battle style "${styleId}" not found.` });
          return;
        }
        sendJson(res, 200, setup);
        return;
      }
      if (req.method === 'PUT') {
        try {
          const target = url.searchParams.get('target') === 'master' ? 'master' : 'playground';
          const setup = JSON.parse(await readBody(req));
          const savedDir = repo.saveBattleStyle(styleId, setup, target);
          sendJson(res, 200, { ok: true, styleId, scope: target, savedDir });
        } catch (err) {
          sendJson(res, 400, { error: (err as Error).message });
        }
        return;
      }
    }

    let bundle;
    try {
      bundle = repo.loadScope(scope, styleParam);
    } catch (err) {
      sendJson(res, 404, { error: (err as Error).message });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml(icons));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/studio') {
      sendJson(res, 200, getStudioCatalog(bundle));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/card-preview') {
      try {
        sendJson(res, 200, previewCardDraft(bundle, JSON.parse(await readBody(req))));
      } catch (err) {
        sendJson(res, 400, { error: (err as Error).message });
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/campaign') {
      sendJson(res, 200, bundle);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/sprite') {
      // Read-only reference to the puppet sprite assets (kept in place).
      const found = resolveArenaSprite(repo, url.searchParams.get('path') ?? '');
      if (!found) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': found.contentType, 'Cache-Control': 'no-cache' });
      res.end(fs.readFileSync(found.filePath));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/arena') {
      sendJson(res, 200, getArenaSetup(repo, bundle));
      return;
    }

    if (req.method === 'POST' && (url.pathname === '/api/arena/turn' || url.pathname === '/api/arena/preview')) {
      try {
        const body = JSON.parse(await readBody(req));
        const run = url.pathname === '/api/arena/turn' ? runArenaTurns : previewArenaTrack;
        sendJson(res, 200, run(bundle, body));
      } catch (err) {
        const status = err instanceof ArenaRequestError || err instanceof SyntaxError ? 400 : 500;
        sendJson(res, status, { error: (err as Error).message });
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/simulate') {
      const body = JSON.parse(await readBody(req)) as {
        leftItemId?: string;
        rightItemId?: string;
        enemyIds: string[];
        executionMode?: 'sequence' | 'energy' | 'hybrid';
        seed?: string;
        playerSlots?: number;
        enemyLevels?: number[];
        startingCurse?: string | null;
      };
      const engine = new CombatEngine(bundle);
      const { state, rng } = engine.createBattle({
        leftItemId: body.leftItemId,
        rightItemId: body.rightItemId,
        enemyIds: body.enemyIds,
        enemyLevels: body.enemyLevels,
        startingCurses: body.startingCurse ? [body.startingCurse] : [],
        seed: body.seed ?? 'STUDIO_01',
        config: {
          executionMode: body.executionMode ?? 'sequence',
          ...(body.playerSlots ? { playerSlots: body.playerSlots } : {}),
        },
      });
      sendJson(res, 200, engine.autoPlayBattle(state, rng, { timeline: true }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/balance') {
      const body = JSON.parse(await readBody(req)) as {
        leftItemId?: string;
        rightItemId?: string;
        enemyIds: string[];
        executionMode?: 'sequence' | 'energy' | 'hybrid';
        iterations?: number;
        playerSlots?: number;
        enemyLevels?: number[];
        startingCurse?: string | null;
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
          enemyLevels: body.enemyLevels,
          startingCurses: body.startingCurse ? [body.startingCurse] : [],
          iterations: Math.min(500, Math.max(1, body.iterations ?? 25)),
          config: {
            executionMode: body.executionMode ?? 'sequence',
            ...(body.playerSlots ? { playerSlots: body.playerSlots } : {}),
          },
        })
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/cards') {
      try {
        const target = url.searchParams.get('target') === 'master' ? 'master' : 'playground';
        const card = JSON.parse(await readBody(req)) as CardDefinition;
        const issues = validateCardDraft(card);
        if (issues.length > 0) {
          sendJson(res, 400, { ok: false, error: issues.join(' '), issues });
          return;
        }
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
