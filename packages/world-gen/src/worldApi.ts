import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { WorldStore, WorldStoreError } from './worldStore.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * World generator HTTP API (`npm run dev:world-gen`).
 *
 *   GET  /api/world-rules                 { rules, resolved, specs, problems }
 *   PUT  /api/world-rules                 save world-rules.json (400 with problems)
 *   POST /api/world/generate              { seed, rules?, includeDraftStages?, resolveStages? } → world JSON
 *   POST /api/world/audit                 { count, prefix?, rules?, includeDraftStages?, play? } → check pass rates, distributions
 *                                         (+ with play: how far a play-through gets — boss, keys, quests, flags nothing sets)
 *   POST /api/world/package               same body as generate → the engine-facing package (epoch.world, worldPackage.ts)
 *   GET  /api/world/stage/:id?seed=&mirror=1   resolved authored stage (mirror + variation) for map thumbnails
 *   GET  /api/world/spec                  docs/world-generation/WORLD_GENERATION.md
 *   GET  /api/worlds · POST /api/worlds   saved worlds (data/playground/worlds/<seed>.json)
 *   GET  /api/world/play-context          campaign rules for "What can I do now" (NPC dialogue, quests, stages, …)
 *   GET  /api/world/placeable-art?id=&epoch=&state=   a placeable as a PNG (2D town view)
 */

export interface WorldApiContext {
  store: WorldStore;
  repoRoot: string;
  readBody: (req: http.IncomingMessage, limit?: number) => Promise<string>;
  sendJson: (res: http.ServerResponse, status: number, payload: unknown) => void;
  mute: (file: string) => void;
  muteTree: (dir: string) => void;
}

async function json(ctx: WorldApiContext, req: http.IncomingMessage): Promise<any> {
  const text = await ctx.readBody(req, 20 * 1024 * 1024);
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new WorldStoreError(`Invalid JSON body: ${(err as Error).message}`, 400);
  }
}

export async function handleWorldRequest(req: http.IncomingMessage, res: http.ServerResponse, url: URL, ctx: WorldApiContext): Promise<boolean> {
  const p = url.pathname;
  const m = req.method || 'GET';
  if (!(p === '/api/world-rules' || p.startsWith('/api/world/') || p === '/api/worlds')) return false;
  const { store, sendJson } = ctx;
  try {
    if (p === '/api/world-rules') {
      if (m === 'GET') sendJson(res, 200, store.rulesInfo());
      else if (m === 'PUT') {
        ctx.mute(store.rulesPath);
        sendJson(res, 200, { ok: true, path: store.saveRules(await json(ctx, req)), ...store.rulesInfo() });
      } else sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }
    if (p === '/api/world/generate' && m === 'POST') {
      sendJson(res, 200, store.generate(await json(ctx, req)));
      return true;
    }
    if (p === '/api/world/package' && m === 'POST') {
      sendJson(res, 200, store.exportPackage(await json(ctx, req)));
      return true;
    }
    if (p === '/api/world/audit' && m === 'POST') {
      sendJson(res, 200, store.audit(await json(ctx, req)));
      return true;
    }
    if (p === '/api/world/play-context' && m === 'GET') {
      sendJson(res, 200, store.playContext());
      return true;
    }
    if (p === '/api/world/placeable-art' && m === 'GET') {
      const art = store.placeableArt(url.searchParams.get('id') || '', url.searchParams.get('epoch') || '', url.searchParams.get('state') || '');
      if (!art) sendJson(res, 404, { error: 'No art for that placeable' });
      else {
        res.writeHead(200, { 'Content-Type': art.contentType, 'Cache-Control': 'max-age=60' });
        res.end(art.body);
      }
      return true;
    }
    if (p === '/api/world/spec' && m === 'GET') {
      const file = path.join(ctx.repoRoot, 'docs', 'world-generation', 'WORLD_GENERATION.md');
      sendJson(res, 200, { path: 'docs/world-generation/WORLD_GENERATION.md', text: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '' });
      return true;
    }
    const sm = /^\/api\/world\/stage\/([a-z0-9_]+)$/.exec(p);
    if (sm && m === 'GET') {
      try {
        sendJson(res, 200, store.resolvedStage(sm[1] as string, url.searchParams.get('seed') || '', url.searchParams.get('mirror') === '1'));
      } catch (err) {
        sendJson(res, 404, { error: (err as Error).message });
      }
      return true;
    }
    if (p === '/api/worlds') {
      if (m === 'GET') sendJson(res, 200, { worlds: store.listWorlds() });
      else if (m === 'POST') {
        ctx.muteTree(store.worldsDir);
        sendJson(res, 201, { ok: true, path: store.saveWorld(await json(ctx, req)) });
      } else sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }
    sendJson(res, 404, { error: 'Not found' });
    return true;
  } catch (err) {
    if (err instanceof WorldStoreError) sendJson(res, err.status, { ok: false, error: err.message, details: err.details });
    else sendJson(res, 500, { ok: false, error: (err as Error).message });
    return true;
  }
}
