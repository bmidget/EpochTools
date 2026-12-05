import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOT_RELOAD_CLIENT_SCRIPT, HotReloadHub } from '../../../shared/src/hotReload.ts';
import { DataRepository } from '../../../shared/src/repository.ts';
import type { DataScope, FoliageConfig } from '../../../shared/src/schemas.ts';
import { resolveSpriteFile } from '../../../shared/src/sprites.ts';
import { cardboardShapesSource, CARDBOARD_SHAPE_FUNCTIONS } from './cardboardShapes.ts';
import { FoliageStore } from './foliageStore.ts';
import { SET_PIECE_FUNCTIONS, setPiecesSource } from './setPieces.ts';
import { STAGE_ENGINE_FUNCTIONS, stageEngineSource, validateFoliageConfig } from './stageEngine.ts';
import { describeCutoutSprites, getStageProps } from './stageProps.ts';

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= MAX_BODY_BYTES) chunks.push(c);
    });
    req.on('end', () => {
      if (size > MAX_BODY_BYTES) reject(new Error('Request body too large'));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');
const UI_FILES: Record<string, string> = {
  'app.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'preview.js': 'text/javascript; charset=utf-8',
};

/**
 * `/ui/engine.js`: the tested stageEngine + cardboardShapes + setPieces functions, exposed to the page as
 * `window.StageEngine` (see the shipping rules at the top of stageEngine.ts).
 */
export function renderEngineScript(): string {
  const names = [...STAGE_ENGINE_FUNCTIONS, ...CARDBOARD_SHAPE_FUNCTIONS, ...SET_PIECE_FUNCTIONS].map((f) => f.name);
  return `/* Generated from packages/stage-studio/src/stageEngine.ts + cardboardShapes.ts + setPieces.ts */
(function () {
'use strict';
${stageEngineSource()}

${cardboardShapesSource()}

${setPiecesSource()}

window.StageEngine = { ${names.join(', ')} };
})();
`;
}

export function renderHtml(): string {
  const html = fs.readFileSync(path.join(UI_DIR, 'index.html'), 'utf8');
  return html.replace('<!--HOT_RELOAD-->', HOT_RELOAD_CLIENT_SCRIPT);
}

export function createStageStudioServer(repoRoot = process.cwd()): http.Server {
  const repo = new DataRepository(repoRoot);
  const store = new FoliageStore(repoRoot);
  const hotReload = new HotReloadHub([repo.dataRoot]);
  const engineScript = renderEngineScript();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (req.method === 'GET' && url.pathname === '/api/hot-reload') {
      hotReload.handleSse(req, res);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/ui/engine.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(engineScript);
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/ui/')) {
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

    if (req.method === 'GET' && url.pathname === '/api/health') {
      sendJson(res, 200, { ok: true, service: 'stage-studio' });
      return;
    }

    const scopeParam = url.searchParams.get('scope');
    const scope: DataScope = scopeParam === 'playground' || scopeParam === 'merged' ? 'merged' : 'master';

    if (req.method === 'GET' && url.pathname === '/api/foliage') {
      try {
        const foliage = store.load(scope);
        const hasPlayground = store.hasPlayground();
        sendJson(res, 200, {
          foliage,
          scope,
          source: scope === 'merged' && hasPlayground ? 'playground' : 'master',
          hasPlayground,
          biomes: Object.keys(foliage.biomes ?? {}),
          epochs: Object.keys(foliage.epochLooks ?? {}),
          cutoutIds: (foliage.cutouts ?? []).map((c) => c.id),
          validation: validateFoliageConfig(foliage),
        });
      } catch (err) {
        sendJson(res, 500, { error: `Could not load foliage.json: ${(err as Error).message}` });
      }
      return;
    }

    if ((req.method === 'PUT' || req.method === 'POST') && url.pathname === '/api/foliage') {
      let parsed: FoliageConfig;
      try {
        parsed = JSON.parse(await readBody(req)) as FoliageConfig;
      } catch (err) {
        const message = `Invalid JSON body: ${(err as Error).message}`;
        sendJson(res, 400, { ok: false, error: message, errors: [message], issues: [{ path: '', message, severity: 'error' }] });
        return;
      }
      const validation = validateFoliageConfig(parsed);
      if (!validation.valid) {
        sendJson(res, 400, {
          ok: false,
          error: `foliage.json has ${validation.errors.length} error(s)`,
          errors: validation.errors,
          warnings: validation.warnings,
          issues: validation.issues,
        });
        return;
      }
      const target = url.searchParams.get('target') === 'master' ? 'master' : 'playground';
      try {
        // The page that saved already holds this state; don't hot-reload it out from under the user.
        hotReload.muteFile(store.pathFor(target));
        const savedPath = store.save(parsed, target);
        sendJson(res, 200, {
          ok: true,
          target,
          savedPath,
          savedAt: new Date().toISOString(),
          warnings: validation.warnings,
          issues: validation.issues,
        });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: (err as Error).message });
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/cutouts') {
      const foliage = store.load(scope);
      sendJson(res, 200, { cutouts: describeCutoutSprites(repo, foliage) });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/stage-props') {
      try {
        sendJson(res, 200, getStageProps(repo));
      } catch (err) {
        sendJson(res, 500, { error: (err as Error).message });
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/sprite') {
      const found = resolveSpriteFile(repo, url.searchParams.get('path') ?? '');
      if (!found) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': found.contentType, 'Cache-Control': 'no-cache' });
      res.end(fs.readFileSync(found.filePath));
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
  const port = Number.parseInt(process.env['PORT'] ?? '4104', 10);
  const server = createStageStudioServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Stage Studio listening on http://127.0.0.1:${port}`);
  });
}
