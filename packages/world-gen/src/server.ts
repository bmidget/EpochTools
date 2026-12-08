import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOT_RELOAD_CLIENT_SCRIPT, HotReloadHub } from '../../../shared/src/hotReload.ts';
import {
  mergeKids, personCommonFlags, refId, seqBuildTree, seqCauses, seqChildren, seqEffects, seqIndex, seqLayout, seqOpenable, seqRootRef,
} from '../../narrative-sim/src/clientLogic.ts';
import { TOWN_MODEL_FUNCTIONS } from '../../stage-creator/src/townModel.ts';
import { STAGE_ENGINE_FUNCTIONS } from '../../stage-studio/src/stageEngine.ts';
import { handleWorldRequest } from './worldApi.ts';
import { WORLD_PLAY_FUNCTIONS } from './worldPlay.ts';
import { WorldStore } from './worldStore.ts';

/**
 * World Generator preview server (`npm run dev:world-gen`, http://127.0.0.1:4107).
 *
 *  - 🛠 Generate: world seed + world-rules.json (the source of truth) → the generated map, spec checks, the generation
 *    log, multi-seed audits; town gates open the 2D town (how it was assembled, drawn flat as a side view).
 *  - ▶ What can I do now: a play state (epoch, loop, flags, key tags, traits) evaluated against every rule in the
 *    world (stages, towns, monuments, NPC dialogue, placeables, landmarks, quests) — see worldPlay.ts.
 *
 * Routes: `/` (ui/index.html), `/ui/*.js|css`, `/ui/engine.js` (shipped pure functions), `/api/hot-reload`,
 * `/api/health`, `/api/stage-definitions`, `/api/town-layouts/:id`, and the world API (worldApi.ts).
 */

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function readBody(req: http.IncomingMessage, limit = MAX_BODY_BYTES): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= limit) chunks.push(c);
    });
    req.on('end', () => {
      if (size > limit) reject(new Error('Request body too large'));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');
const UI_FILES: Record<string, string> = {
  'app.css': 'text/css; charset=utf-8',
  'world.js': 'text/javascript; charset=utf-8',
  'town2d.js': 'text/javascript; charset=utf-8',
  'play.js': 'text/javascript; charset=utf-8',
  'sequencer.js': 'text/javascript; charset=utf-8',
};

/** The Narrative Sim's sequencer (clientLogic.ts), re-used as is: it walks the world's cause → effect graph. */
export const SEQUENCER_FUNCTIONS = [
  seqRootRef, refId, seqIndex, seqEffects, seqCauses, mergeKids, personCommonFlags, seqChildren, seqBuildTree, seqLayout, seqOpenable,
] as const;

/** Every function shipped to the page (they are hoisted inside one closure). */
export function worldEngineFunctions(): Array<(...args: any[]) => unknown> {
  return [...STAGE_ENGINE_FUNCTIONS, ...TOWN_MODEL_FUNCTIONS, ...WORLD_PLAY_FUNCTIONS, ...SEQUENCER_FUNCTIONS] as Array<(...args: any[]) => unknown>;
}

/**
 * `/ui/engine.js`: the Stage Studio engine helpers, the Stage Creator's town model and the world play rules, exposed
 * as `window.StageEngine`. Throws when two shipped functions share a name (they would shadow each other).
 */
export function renderWorldEngineScript(): string {
  const fns = worldEngineFunctions();
  const seen = new Set<string>();
  for (const f of fns) {
    if (seen.has(f.name)) throw new Error(`engine.js: two shipped functions are named "${f.name}"`);
    seen.add(f.name);
  }
  return `/* Generated from packages/stage-studio/src/stageEngine.ts + stage-creator/src/townModel.ts + world-gen/src/worldPlay.ts + narrative-sim/src/clientLogic.ts (sequencer) */
(function () {
'use strict';
${fns.map((f) => f.toString()).join('\n\n')}

window.StageEngine = { ${fns.map((f) => f.name).join(', ')} };
})();
`;
}

export function renderWorldHtml(): string {
  return fs.readFileSync(path.join(UI_DIR, 'index.html'), 'utf8').replace('<!--HOT_RELOAD-->', HOT_RELOAD_CLIENT_SCRIPT);
}

export function createWorldGenServer(repoRoot = process.cwd()): http.Server {
  const store = new WorldStore(repoRoot);
  const hotReload = new HotReloadHub([store.repo.dataRoot]);
  const engineScript = renderWorldEngineScript();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const get = req.method === 'GET';
    try {
      if (get && url.pathname === '/api/hot-reload') {
        hotReload.handleSse(req, res);
        return;
      }
      if (get && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderWorldHtml());
        return;
      }
      if (get && url.pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (get && url.pathname === '/ui/engine.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(engineScript);
        return;
      }
      if (get && url.pathname.startsWith('/ui/')) {
        const name = url.pathname.slice(4);
        const mime = UI_FILES[name];
        if (!mime) {
          sendJson(res, 404, { error: 'Not found' });
          return;
        }
        res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
        res.end(fs.readFileSync(path.join(UI_DIR, name)));
        return;
      }
      if (get && url.pathname === '/api/health') {
        sendJson(res, 200, { ok: true, service: 'world-gen' });
        return;
      }
      if (get && url.pathname === '/api/stage-definitions') {
        sendJson(res, 200, store.stages.loadDefinitions());
        return;
      }
      const tm = /^\/api\/town-layouts\/([a-z0-9_]+)$/.exec(url.pathname);
      if (get && tm) {
        try {
          sendJson(res, 200, { town: store.stages.loadTown(tm[1] as string) });
        } catch (err) {
          sendJson(res, 404, { error: (err as Error).message });
        }
        return;
      }
      if (
        await handleWorldRequest(req, res, url, {
          store,
          repoRoot,
          readBody,
          sendJson,
          mute: (f) => hotReload.muteFile(f),
          muteTree: (d) => hotReload.muteTree(d),
        })
      ) {
        return;
      }
      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: (err as Error).message });
    }
  });

  const origClose = server.close.bind(server);
  server.close = ((cb?: (err?: Error) => void) => {
    hotReload.close();
    return origClose(cb);
  }) as typeof server.close;

  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number.parseInt(process.env['PORT'] ?? '4107', 10);
  const server = createWorldGenServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`World Generator listening on http://127.0.0.1:${port}`);
  });
}
