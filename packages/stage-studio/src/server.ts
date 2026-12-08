import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serveSharedModule } from '../../../shared/src/browserModules.ts';
import { HOT_RELOAD_CLIENT_SCRIPT, HotReloadHub } from '../../../shared/src/hotReload.ts';
import { sendHubGeminiKey } from '../../../shared/src/hubKey.ts';
import { DataRepository } from '../../../shared/src/repository.ts';
import type { DataScope, FoliageConfig, WorldObjectsFile } from '../../../shared/src/schemas.ts';
import { resolveSpriteFile } from '../../../shared/src/sprites.ts';
import { cardboardShapesSource, CARDBOARD_SHAPE_FUNCTIONS } from './cardboardShapes.ts';
import { FoliageStore } from './foliageStore.ts';
import { SET_PIECE_FUNCTIONS, setPiecesSource } from './setPieces.ts';
import { STAGE_ENGINE_FUNCTIONS, stageEngineSource, validateFoliageConfig } from './stageEngine.ts';
import { describeCutoutSprites, getStageProps } from './stageProps.ts';
import { TOWN_MODEL_FUNCTIONS } from '../../stage-creator/src/townModel.ts';
import { handlePlaceableRequest } from './placeableApi.ts';
import { PLACEABLE_MODEL_FUNCTIONS } from './placeableModel.ts';
import { PLACEABLE_SCENE_FUNCTIONS } from './placeableScene.ts';
import { PLACEABLE_SHAPE_FUNCTIONS } from './placeableShapes.ts';
import { PlaceableStore } from './placeableStore.ts';
import { base64Bytes, processArtImage, type ArtBackgroundMode } from './worldObjectArt.ts';
import { catalogueEntries, worldObjectCoverage, worldObjectRefs } from './worldObjectCatalog.ts';
import { WORLD_OBJECT_FUNCTIONS, worldObjectArtPath, worldObjectGenerators, worldObjectMaterials, worldObjectsSource, validateWorldObjects } from './worldObjects.ts';
import { bakedSpritePath } from './exportWorldObjects.ts';
import { WorldObjectStore } from './worldObjectStore.ts';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
/** Image uploads (imports, AI results, bakes) are larger than JSON edits. */
const MAX_ART_BODY_BYTES = 24 * 1024 * 1024;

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
  res.end(JSON.stringify(payload, null, 2));
}

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');
const UI_FILES: Record<string, string> = {
  'app.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'preview.js': 'text/javascript; charset=utf-8',
  'items.js': 'text/javascript; charset=utf-8',
  'ai.js': 'text/javascript; charset=utf-8',
  'objects.js': 'text/javascript; charset=utf-8',
};

/** Every function shipped to the page, in dependency-free order (they are hoisted inside one closure). */
export function engineFunctions(): Array<(...args: any[]) => unknown> {
  return [
    ...STAGE_ENGINE_FUNCTIONS, ...CARDBOARD_SHAPE_FUNCTIONS, ...SET_PIECE_FUNCTIONS,
    ...PLACEABLE_SHAPE_FUNCTIONS, ...PLACEABLE_MODEL_FUNCTIONS, ...PLACEABLE_SCENE_FUNCTIONS, ...TOWN_MODEL_FUNCTIONS,
  ] as Array<(...args: any[]) => unknown>;
}

/**
 * `/ui/engine.js`: the tested stageEngine + cardboardShapes + setPieces + placeables (shapes, model, scene) + the
 * Stage Creator's town model, exposed to the page as `window.StageEngine` (see the shipping rules at the top of
 * stageEngine.ts). Throws when two shipped functions share a name (they would shadow each other in the page).
 */
export function renderEngineScript(): string {
  const fns = engineFunctions();
  const seen = new Set<string>();
  for (const f of fns) {
    if (seen.has(f.name)) throw new Error(`engine.js: two shipped functions are named "${f.name}"`);
    seen.add(f.name);
  }
  const allNames = [...fns.map((f) => f.name), ...WORLD_OBJECT_FUNCTIONS.map((f) => f.name)];
  return `/* Generated from stageEngine, cardboardShapes, setPieces, placeables, townModel, and worldObjects */
(function () {
'use strict';
${stageEngineSource()}

${cardboardShapesSource()}

${setPiecesSource()}

${fns.slice(STAGE_ENGINE_FUNCTIONS.length + CARDBOARD_SHAPE_FUNCTIONS.length + SET_PIECE_FUNCTIONS.length).map((f) => f.toString()).join('\n\n')}

${worldObjectsSource()}

window.StageEngine = { ${allNames.join(', ')}, WORLD_OBJECT_PROMPT_VERSION: WORLD_OBJECT_PROMPT_VERSION };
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
  const placeables = new PlaceableStore(repoRoot);
  const objects = new WorldObjectStore(repoRoot);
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

    if (req.method === 'GET' && url.pathname === '/api/hub-gemini-key') {
      sendHubGeminiKey(res, repoRoot);
      return;
    }

    if (req.method === 'GET' && serveSharedModule(res, url.pathname)) return;

    if (url.pathname === '/api/world-objects' || url.pathname.startsWith('/api/world-objects/') || url.pathname === '/api/monuments') {
      await handleWorldObjects(req, res, url, { repoRoot, objects, hotReload });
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

    if (
      await handlePlaceableRequest(req, res, url, {
        store: placeables,
        repoRoot,
        readBody,
        sendJson,
        mute: (f) => hotReload.muteFile(f),
        muteTree: (d) => hotReload.muteTree(d),
      })
    ) {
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

/**
 * World Objects maker API:
 *   GET  /api/world-objects?scope=merged|master   definitions, origins, validation, generators, catalogue
 *   PUT  /api/world-objects?target=playground|master   validate + save (errors are refused with 400)
 *   GET  /api/world-objects/coverage             catalogue keys × placements × objects × art
 *   GET  /api/world-objects/catalogue            linkable catalogue entries
 *   POST /api/world-objects/art                  { id, variant, state, imageBase64, background?, tolerance?, dryRun?, origin? }
 *   POST /api/world-objects/bake                 { id, epoch, state, pngBase64, variant?, frame? } → WorldObjects/<id>/bake__<epoch>__<state>[__live].png (+ .json framing)
 *   POST /api/world-objects/promote              { ids } → copy definitions + art to master
 *   GET  /api/monuments                          monuments.json records (prompt context, monument links)
 */
async function handleWorldObjects(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  ctx: { repoRoot: string; objects: WorldObjectStore; hotReload: HotReloadHub }
): Promise<void> {
  const { repoRoot, objects, hotReload } = ctx;
  const p = url.pathname;
  try {
    if (req.method === 'GET' && p === '/api/monuments') {
      const file = path.join(objects.repo.masterCampaignDir, 'monuments.json');
      const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { monuments: [] };
      sendJson(res, 200, { monuments: Array.isArray(data.monuments) ? data.monuments : [] });
      return;
    }
    if (req.method === 'GET' && p === '/api/world-objects') {
      const scope: DataScope = url.searchParams.get('scope') === 'master' ? 'master' : 'merged';
      const loaded = objects.load(scope);
      const refs = worldObjectRefs(repoRoot, objects);
      sendJson(res, 200, {
        file: loaded.file,
        origins: loaded.origins,
        hasPlayground: objects.hasPlayground(),
        scope,
        validation: validateWorldObjects(loaded.file, refs),
        refs,
        generators: worldObjectGenerators(),
        materials: worldObjectMaterials(),
        catalogue: catalogueEntries(repoRoot),
      });
      return;
    }
    if ((req.method === 'PUT' || req.method === 'POST') && p === '/api/world-objects') {
      let parsed: WorldObjectsFile;
      try {
        parsed = JSON.parse(await readBody(req)) as WorldObjectsFile;
      } catch (err) {
        const message = `Invalid JSON body: ${(err as Error).message}`;
        sendJson(res, 400, { ok: false, error: message, issues: [{ path: '', message, severity: 'error' }] });
        return;
      }
      const validation = validateWorldObjects(parsed, worldObjectRefs(repoRoot, objects));
      if (!validation.valid) {
        sendJson(res, 400, { ok: false, error: `world-objects.json has ${validation.errors.length} error(s)`, errors: validation.errors, warnings: validation.warnings, issues: validation.issues });
        return;
      }
      const target = url.searchParams.get('target') === 'master' ? 'master' : 'playground';
      hotReload.muteFile(objects.pathFor(target));
      const savedPath = objects.save(parsed, target);
      sendJson(res, 200, { ok: true, target, savedPath, savedAt: new Date().toISOString(), warnings: validation.warnings, issues: validation.issues, origins: objects.load('merged').origins });
      return;
    }
    if (req.method === 'GET' && p === '/api/world-objects/catalogue') {
      sendJson(res, 200, { catalogue: catalogueEntries(repoRoot) });
      return;
    }
    if (req.method === 'GET' && p === '/api/world-objects/coverage') {
      const loaded = objects.load('merged');
      const sprites: Record<string, boolean> = {};
      for (const k of Object.keys(objects.listArt())) sprites[k] = true;
      sendJson(res, 200, { rows: worldObjectCoverage(repoRoot, loaded.file, sprites) });
      return;
    }
    if (req.method === 'POST' && p === '/api/world-objects/art') {
      const body = JSON.parse(await readBody(req, MAX_ART_BODY_BYTES)) as Record<string, any>;
      const id = String(body['id'] || '');
      if (!/^[a-z0-9][a-z0-9_]*$/.test(id)) {
        sendJson(res, 400, { ok: false, error: 'id must be a world-object id' });
        return;
      }
      const variant = String(body['variant'] || 'base');
      const state = String(body['state'] || 'default');
      const background = (['auto', 'off', 'solid', 'checker', 'alpha'].includes(body['background']) ? body['background'] : 'auto') as ArtBackgroundMode;
      const out = processArtImage(base64Bytes(String(body['imageBase64'] || '')), {
        background,
        tolerance: typeof body['tolerance'] === 'number' ? body['tolerance'] : null,
        maxSize: typeof body['maxSize'] === 'number' ? body['maxSize'] : 1024,
      });
      const hash = WorldObjectStore.hashBytes(out.png);
      const sprite = worldObjectArtPath(id, variant, state, hash);
      const result: Record<string, unknown> = { ok: true, sprite, width: out.width, height: out.height, foregroundShare: out.foregroundShare, mode: out.mode, warnings: out.warnings };
      if (body['dryRun']) result['pngBase64'] = Buffer.from(out.png).toString('base64');
      else {
        const target = body['target'] === 'master' ? 'master' : 'playground';
        const file = objects.saveArt(sprite, out.png, target);
        hotReload.muteFile(file);
        result['target'] = target;
        result['savedPath'] = file;
      }
      sendJson(res, 200, result);
      return;
    }
    if (req.method === 'POST' && p === '/api/world-objects/bake') {
      // browser-rendered PNG of procedural art for one epoch × state (Unity export input; overwritten each bake)
      const body = JSON.parse(await readBody(req, MAX_ART_BODY_BYTES)) as Record<string, any>;
      const id = String(body['id'] || '');
      const epoch = String(body['epoch'] || '');
      const state = String(body['state'] || '');
      if (![id, epoch, state].every((x) => /^[a-z0-9][a-z0-9_]*$/.test(x))) {
        sendJson(res, 400, { ok: false, error: 'id, epoch and state must be slugs' });
        return;
      }
      const bytes = base64Bytes(String(body['pngBase64'] || ''));
      const out = processArtImage(bytes, { background: 'off', maxSize: 1024, margin: 2 });
      // `live` is the base the animated effects play over (no bake-only parts, no effects)
      const live = body['variant'] === 'live';
      const sprite = bakedSpritePath(id, epoch, state) + (live ? '__live' : '');
      const target = body['target'] === 'master' ? 'master' : 'playground';
      const file = objects.saveArt(sprite, out.png, target);
      hotReload.muteFile(file);
      // framing (where the object origin is, how tall the picture is in world units), moved into the trimmed picture
      const fr = body['frame'] as { pivot?: unknown; unitsPerImage?: unknown } | undefined;
      let frame: { pivot: [number, number]; unitsPerImage: number } | null = null;
      if (fr && Array.isArray(fr.pivot) && fr.pivot.length === 2 && fr.pivot.every((v) => Number.isFinite(Number(v))) && Number(fr.unitsPerImage) > 0) {
        const c = out.crop;
        const round = (v: number) => Math.round(v * 10000) / 10000;
        frame = {
          pivot: [round((Number(fr.pivot[0]) - c.x0) / (c.x1 - c.x0)), round((Number(fr.pivot[1]) - c.y0) / (c.y1 - c.y0))],
          unitsPerImage: round(Number(fr.unitsPerImage) * (c.y1 - c.y0)),
        };
        hotReload.muteFile(objects.saveArtMeta(sprite, { ...frame, width: out.width, height: out.height }, target));
      }
      sendJson(res, 200, { ok: true, sprite, width: out.width, height: out.height, target, savedPath: file, frame });
      return;
    }
    if (req.method === 'POST' && p === '/api/world-objects/promote') {
      const body = JSON.parse(await readBody(req)) as { ids?: unknown };
      const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string') : [];
      if (!ids.length) {
        sendJson(res, 400, { ok: false, error: 'ids must list world-object ids' });
        return;
      }
      hotReload.muteFile(objects.masterPath());
      hotReload.muteFile(objects.playgroundPath());
      const result = objects.promote(ids);
      // the copied art must not reload the page that asked for it (watch events arrive after this tick)
      for (const sprite of result.art) hotReload.muteFile(path.join(objects.artRoot('master'), sprite + '.png'));
      sendJson(res, 200, { ok: true, ...result });
      return;
    }
    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 400, { ok: false, error: (err as Error).message });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number.parseInt(process.env['PORT'] ?? '4104', 10);
  const server = createStageStudioServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Stage Studio listening on http://127.0.0.1:${port}`);
  });
}
