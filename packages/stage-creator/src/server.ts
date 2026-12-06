import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOT_RELOAD_CLIENT_SCRIPT, HotReloadHub } from '../../../shared/src/hotReload.ts';
import type { StageDefinition, StageDefinitionsFile } from '../../../shared/src/schemas.ts';
import {
  STAGE_MODEL_FUNCTIONS,
  createStage,
  gridShapeOk,
  isSlug,
  normalizeStage,
  resolveGrid,
  stageFromMonument,
  stageModelSource,
  validateDefinitions,
  validateStage,
} from './stageModel.ts';
import { StageStore, StageStoreError } from './stageStore.ts';
import { TOWN_MODEL_FUNCTIONS, createTown, normalizeTown, townFromRecord, townModelSource } from './townModel.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

const MAX_BODY_BYTES = 8 * 1024 * 1024;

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

async function readJsonBody(req: http.IncomingMessage): Promise<any> {
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new StageStoreError(`Invalid JSON body: ${(err as Error).message}`, 400);
  }
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

function sendError(res: http.ServerResponse, err: unknown): void {
  if (err instanceof StageStoreError) {
    sendJson(res, err.status, { ok: false, error: err.message, issues: err.issues });
    return;
  }
  sendJson(res, 500, { ok: false, error: (err as Error).message ?? String(err) });
}

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');
const UI_FILES: Record<string, string> = {
  'app.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'draw.js': 'text/javascript; charset=utf-8',
  'mapView.js': 'text/javascript; charset=utf-8',
  'brickView.js': 'text/javascript; charset=utf-8',
  'catalogue.js': 'text/javascript; charset=utf-8',
  'townApp.js': 'text/javascript; charset=utf-8',
  'townView.js': 'text/javascript; charset=utf-8',
};

/** `/ui/model.js`: the tested stageModel functions, exposed to the page as `window.StageModel`. */
export function renderModelScript(): string {
  const names = STAGE_MODEL_FUNCTIONS.map((f) => f.name);
  return `/* Generated from packages/stage-creator/src/stageModel.ts */
(function () {
'use strict';
${stageModelSource()}

window.StageModel = { ${names.join(', ')} };
})();
`;
}

/** `/ui/town-model.js`: the tested townModel functions, exposed to the page as `window.TownModel`. */
export function renderTownModelScript(): string {
  const names = TOWN_MODEL_FUNCTIONS.map((f) => f.name);
  return `/* Generated from packages/stage-creator/src/townModel.ts */
(function () {
'use strict';
${townModelSource()}

window.TownModel = { ${names.join(', ')} };
})();
`;
}

export function renderTownHtml(): string {
  const html = fs.readFileSync(path.join(UI_DIR, 'town.html'), 'utf8');
  return html.replace('<!--HOT_RELOAD-->', HOT_RELOAD_CLIENT_SCRIPT);
}

export function renderHtml(): string {
  const html = fs.readFileSync(path.join(UI_DIR, 'index.html'), 'utf8');
  return html.replace('<!--HOT_RELOAD-->', HOT_RELOAD_CLIENT_SCRIPT);
}

export function createStageCreatorServer(repoRoot = process.cwd()): http.Server {
  const store = new StageStore(repoRoot);
  const hotReload = new HotReloadHub([UI_DIR]);
  const modelScript = renderModelScript();
  const townModelScript = renderTownModelScript();

  const validateFull = (stage: unknown) => validateStage(stage, store.loadDefinitions(), store.loadRefs());

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';
    const p = url.pathname;

    try {
      if (method === 'GET' && p === '/api/hot-reload') {
        hotReload.handleSse(req, res);
        return;
      }
      if (method === 'GET' && p === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderHtml());
        return;
      }
      if (method === 'GET' && p === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (method === 'GET' && p === '/towns') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderTownHtml());
        return;
      }
      if (method === 'GET' && p === '/ui/town-model.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(townModelScript);
        return;
      }
      if (method === 'GET' && p === '/ui/model.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(modelScript);
        return;
      }
      if (method === 'GET' && p.startsWith('/ui/')) {
        const name = p.slice(4);
        const mime = UI_FILES[name];
        if (!mime) {
          sendJson(res, 404, { error: 'Not found' });
          return;
        }
        res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
        res.end(fs.readFileSync(path.join(UI_DIR, name)));
        return;
      }
      if (method === 'GET' && p === '/api/health') {
        sendJson(res, 200, { ok: true, service: 'stage-creator', repoRoot, stageCount: store.ids().length });
        return;
      }

      // ---------------------------------------------------------------- catalogue
      if (p === '/api/stage-definitions') {
        if (method === 'GET') {
          const definitions = store.loadDefinitions();
          sendJson(res, 200, {
            definitions,
            grid: resolveGrid(definitions),
            refs: store.loadRefs(),
            validation: validateDefinitions(definitions),
          });
          return;
        }
        if (method === 'PUT') {
          const defs = (await readJsonBody(req)) as StageDefinitionsFile;
          const saved = store.saveDefinitions(defs, { force: url.searchParams.get('force') === '1' });
          sendJson(res, 200, { ok: true, savedPath: saved.path, impact: saved.impact, definitions: defs, grid: resolveGrid(defs), validation: validateDefinitions(defs) });
          return;
        }
      }
      if (p === '/api/stage-definitions/usage' && method === 'GET') {
        sendJson(res, 200, { usage: store.usage() });
        return;
      }

      // ---------------------------------------------------------------- stage library
      if (p === '/api/stages') {
        if (method === 'GET') {
          sendJson(res, 200, { stages: store.list() });
          return;
        }
        if (method === 'POST') {
          // Create: { id, name, width, depth, baseTile, biomeId } or { id, fromMonumentId }
          const body = await readJsonBody(req);
          const id = String(body.id ?? '');
          if (!isSlug(id)) throw new StageStoreError(`Invalid stage id "${id}" (lowercase letters, digits and _ only)`, 400);
          if (store.exists(id)) throw new StageStoreError(`Stage "${id}" already exists`, 409);
          const defs = store.loadDefinitions();
          let stage: StageDefinition;
          let report: any = null;
          if (body.fromCaveScenario) {
            const gen = store.generateCaveStage(String(body.fromCaveScenario), String(body.seed || id), id, body.name);
            stage = gen.stage;
            report = { ...gen.report, attempts: gen.attempts };
          } else if (body.fromMonumentId) {
            const monument = store.loadRefs().monuments.find((m) => m['id'] === body.fromMonumentId);
            if (!monument) throw new StageStoreError(`Unknown monument "${body.fromMonumentId}"`, 400);
            stage = stageFromMonument(monument, defs, { id, baseTile: body.baseTile });
          } else {
            stage = createStage({ ...body, id }, defs);
          }
          const savedPath = store.save(stage);
          sendJson(res, 201, { ok: true, savedPath, stage: store.load(id), validation: validateFull(stage), report });
          return;
        }
      }

      const m = /^\/api\/stages\/([^/]+)(?:\/(duplicate|rename))?$/.exec(p);
      if (m) {
        const id = decodeURIComponent(m[1]!);
        const action = m[2];
        if (!action && method === 'GET') {
          const stage = store.load(id);
          sendJson(res, 200, { stage, validation: validateFull(stage) });
          return;
        }
        if (!action && method === 'PUT') {
          const body = await readJsonBody(req);
          if (!body || typeof body !== 'object' || Array.isArray(body)) throw new StageStoreError('Body must be a stage object', 400);
          if (body.id !== id) throw new StageStoreError(`Body id "${body.id}" does not match URL id "${id}"`, 400);
          store.pathFor(id); // slug guard
          const stage = normalizeStage(body) as StageDefinition;
          if (!gridShapeOk(stage)) {
            const v = validateFull(stage);
            throw new StageStoreError('Stage grid is malformed; not saved', 400, v.errors);
          }
          const validation = validateFull(stage);
          if (stage.status === 'production' && !validation.valid) {
            sendJson(res, 422, {
              ok: false,
              error: `Cannot mark production-ready: ${validation.errors.length} error(s)`,
              issues: validation.errors,
              validation,
            });
            return;
          }
          const created = !store.exists(id);
          // what this stage last published is tracked on disk, not trusted from the client
          const onDisk = created ? null : store.load(id);
          if (onDisk) stage.publishedMonumentId = onDisk.publishedMonumentId ?? null;
          let savedPath = store.save(stage);
          // Production-ready monument stages are the source of truth for their monuments.json record.
          const monument = stage.isMonument && stage.monumentId && stage.status === 'production' ? store.publishMonument(stage) : null;
          if (monument && stage.publishedMonumentId !== stage.monumentId) {
            stage.publishedMonumentId = stage.monumentId;
            savedPath = store.save(stage);
          }
          sendJson(res, created ? 201 : 200, { ok: true, savedPath, savedAt: new Date().toISOString(), validation, monument });
          return;
        }
        if (!action && method === 'DELETE') {
          const removed = store.delete(id);
          if (!removed) throw new StageStoreError(`Stage "${id}" not found`, 404);
          sendJson(res, 200, { ok: true, deleted: id });
          return;
        }
        if ((action === 'duplicate' || action === 'rename') && method === 'POST') {
          const body = await readJsonBody(req);
          const newId = String(body.newId ?? '');
          if (!isSlug(newId)) throw new StageStoreError(`Invalid stage id "${newId}" (lowercase letters, digits and _ only)`, 400);
          if (store.exists(newId)) throw new StageStoreError(`Stage "${newId}" already exists`, 409);
          const stage = store.load(id);
          stage.id = newId;
          if (action === 'duplicate') {
            stage.status = 'draft';
            if (stage.isMonument) {
              stage.monumentId = null; // a monument is defined by exactly one stage
              stage.publishedMonumentId = null;
            }
            stage.name = typeof body.name === 'string' && body.name ? body.name : `${stage.name} (copy)`;
          }
          const savedPath = store.save(stage);
          if (action === 'rename') store.delete(id);
          sendJson(res, 201, { ok: true, savedPath, stage: store.load(newId) });
          return;
        }
      }

      // ---------------------------------------------------------------- monuments
      if (p === '/api/monuments' && method === 'GET') {
        sendJson(res, 200, { monuments: store.monumentOverview() });
        return;
      }
      const mref = /^\/api\/monuments\/([^/]+)\/(references|playground-override)$/.exec(p);
      if (mref) {
        const mid = decodeURIComponent(mref[1]!);
        if (mref[2] === 'references' && method === 'GET') {
          sendJson(res, 200, { id: mid, references: store.renameReferences(mid, mid, true) });
          return;
        }
        if (mref[2] === 'playground-override' && method === 'DELETE') {
          if (!store.removePlaygroundMonumentOverride(mid)) throw new StageStoreError(`No playground copy of "${mid}"`, 404);
          sendJson(res, 200, { ok: true, removed: mid });
          return;
        }
      }
      if (p === '/api/monuments/import' && method === 'POST') {
        const body = await readJsonBody(req);
        const ids = Array.isArray(body.ids) ? body.ids.map(String) : undefined;
        sendJson(res, 201, { ok: true, created: store.importMonuments(ids) });
        return;
      }

      // ---------------------------------------------------------------- town layouts (2D)
      if (p === '/api/towns' && method === 'GET') {
        sendJson(res, 200, { towns: store.listTowns() });
        return;
      }
      if (p === '/api/towns' && method === 'POST') {
        const body = await readJsonBody(req);
        const id = String(body.id ?? '');
        store.townPath(id);
        if (store.townExists(id)) throw new StageStoreError(`Town layout "${id}" already exists`, 409);
        const defs = store.loadDefinitions();
        let town: any;
        if (body.fromTownId) {
          const rec = store.loadRefs().towns.find((t) => t.id === body.fromTownId);
          if (!rec) throw new StageStoreError(`Unknown town "${body.fromTownId}"`, 400);
          const full = JSON.parse(fs.readFileSync(path.join(store.campaignDir, 'towns.json'), 'utf8')).towns.find((t: any) => t.id === body.fromTownId);
          town = townFromRecord(full, defs, { id, width: body.width, height: body.height });
        } else {
          town = createTown({ ...body, id }, defs);
        }
        const savedPath = store.saveTown(town);
        sendJson(res, 201, { ok: true, savedPath, town: store.loadTown(id), validation: store.validateTownFull(town) });
        return;
      }
      const tm = /^\/api\/towns\/([^/]+)$/.exec(p);
      if (tm) {
        const tid = decodeURIComponent(tm[1]!);
        if (method === 'GET') {
          const town = store.loadTown(tid);
          sendJson(res, 200, { town, validation: store.validateTownFull(town) });
          return;
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          if (!body || typeof body !== 'object' || body.id !== tid) throw new StageStoreError(`Body id "${body && body.id}" does not match URL id "${tid}"`, 400);
          store.townPath(tid);
          const town = normalizeTown(body);
          const validation = store.validateTownFull(town);
          if (town.status === 'production' && !validation.valid) {
            sendJson(res, 422, { ok: false, error: `Cannot mark production-ready: ${validation.errors.length} error(s)`, issues: validation.errors, validation });
            return;
          }
          const created = !store.townExists(tid);
          const savedPath = store.saveTown(town);
          sendJson(res, created ? 201 : 200, { ok: true, savedPath, savedAt: new Date().toISOString(), validation });
          return;
        }
        if (method === 'DELETE') {
          if (!store.deleteTown(tid)) throw new StageStoreError(`Town layout "${tid}" not found`, 404);
          sendJson(res, 200, { ok: true, deleted: tid });
          return;
        }
      }

      // ---------------------------------------------------------------- cave scenarios
      if (p === '/api/cave-scenarios' && method === 'GET') {
        sendJson(res, 200, { scenarios: store.loadCaveScenarios() });
        return;
      }

      // ---------------------------------------------------------------- prefabs
      if (p === '/api/prefabs' && method === 'GET') {
        sendJson(res, 200, { prefabs: store.loadPrefabs() });
        return;
      }
      const pm = /^\/api\/prefabs\/([^/]+)$/.exec(p);
      if (pm) {
        const pid = decodeURIComponent(pm[1]!);
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          if (!body || body.id !== pid) throw new StageStoreError(`Body id "${body && body.id}" does not match URL id "${pid}"`, 400);
          sendJson(res, 200, { ok: true, savedPath: store.savePrefab(body) });
          return;
        }
        if (method === 'DELETE') {
          if (!store.deletePrefab(pid)) throw new StageStoreError(`Prefab "${pid}" not found`, 404);
          sendJson(res, 200, { ok: true, deleted: pid });
          return;
        }
      }

      // ---------------------------------------------------------------- world-builder export
      if (p === '/api/export' && method === 'GET') {
        sendJson(res, 200, store.buildExport());
        return;
      }
      if (p === '/api/export' && method === 'POST') {
        const body = await readJsonBody(req);
        const target = typeof body.targetDir === 'string' && body.targetDir ? body.targetDir : path.join(repoRoot, 'dist', 'stages');
        sendJson(res, 200, { ok: true, ...store.writeExport(path.resolve(repoRoot, target)) });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendError(res, err);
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
  const port = Number.parseInt(process.env['PORT'] ?? '4105', 10);
  const server = createStageCreatorServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Stage Creator listening on http://127.0.0.1:${port}`);
  });
}
