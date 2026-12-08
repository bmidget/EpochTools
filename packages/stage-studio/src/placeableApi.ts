import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { PlaceableStore, PlaceableStoreError } from './placeableStore.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Stage Studio → Items (placeables) HTTP API.
 *
 *   GET    /api/placeables                       library: summaries, items, catalogue, refs, usage, dressing
 *   POST   /api/placeables                       create { archetype?, name?, id?, contexts? } or { item }
 *   GET    /api/placeables/:id                   { item, validation, completeness, usedBy }
 *   PUT    /api/placeables/:id                   save (422 when production and not valid + complete)
 *   DELETE /api/placeables/:id[?force=1]         409 while town layouts / dressing use it
 *   POST   /api/placeables/:id/duplicate|rename  { newId? }
 *   POST   /api/placeables/:id/promote|demote    production gate / back to draft
 *   POST   /api/placeables/:id/requests          log a prompt sent to another agent { kind, prompt, via, missing }
 *   PUT    /api/placeables/:id/requests/:reqId   { status: open|done, note?, delete? }
 *   POST   /api/placeables/import/image[?commit=1]   { dataUrl, removeBackground?, slot?, id? | create? }
 *   POST   /api/placeables/import/json[?commit=1]    { text | data, resolutions?, removeBackground? }
 *   POST   /api/placeables/import/from           { from: prop | foliage, id }
 *   GET    /api/placeables/brief-context?target=town:<id>|monument:<id>|biome:<id>
 *   GET    /api/placeables/export · POST { targetDir? }
 *   GET    /api/dressing · PUT
 *   GET    /api/town-layouts · GET /api/town-layouts/:id · PUT /api/town-layouts/:id/props { props }
 *   GET    /api/stage-definitions                the Stage Creator catalogue (town buildings, special objects)
 *   GET    /api/hub-gemini-key                   key from a sibling EpochToolsHub checkout (optional)
 */

export interface PlaceableApiContext {
  store: PlaceableStore;
  repoRoot: string;
  readBody: (req: http.IncomingMessage, limit?: number) => Promise<string>;
  sendJson: (res: http.ServerResponse, status: number, payload: unknown) => void;
  mute: (file: string) => void;
  /** Mutes hot-reload for every file under a directory for a moment (the page that saved keeps its state). */
  muteTree: (dir: string) => void;
}

const IMAGE_BODY_BYTES = 40 * 1024 * 1024;

function fail(ctx: PlaceableApiContext, res: http.ServerResponse, err: unknown): void {
  if (err instanceof PlaceableStoreError) {
    ctx.sendJson(res, err.status, { ok: false, error: err.message, details: err.details });
    return;
  }
  ctx.sendJson(res, 500, { ok: false, error: (err as Error).message });
}

async function json(ctx: PlaceableApiContext, req: http.IncomingMessage, limit?: number): Promise<any> {
  const text = await ctx.readBody(req, limit);
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new PlaceableStoreError(`Invalid JSON body: ${(err as Error).message}`, 400);
  }
}

export async function handlePlaceableRequest(req: http.IncomingMessage, res: http.ServerResponse, url: URL, ctx: PlaceableApiContext): Promise<boolean> {
  const p = url.pathname;
  const m = req.method || 'GET';
  const { store, sendJson } = ctx;
  const isOurs = p === '/api/placeables' || p.startsWith('/api/placeables/') || p === '/api/dressing' || p === '/api/town-layouts' || p.startsWith('/api/town-layouts/') || p === '/api/stage-definitions' || p === '/api/hub-gemini-key';
  if (!isOurs) return false;
  if (m !== 'GET') {
    ctx.muteTree(store.dir);
    ctx.muteTree(store.spriteRoot);
    ctx.muteTree(store.stages.townsDir);
    ctx.mute(store.dressingPath);
  }
  try {
    if (m === 'GET' && p === '/api/hub-gemini-key') {
      const hubDir = process.env['EPOCH_HUB_DIR'] ?? path.resolve(ctx.repoRoot, '..', 'EpochToolsHub');
      const keyFile = path.join(hubDir, 'gemini-ai-key');
      let key = '';
      if (fs.existsSync(keyFile)) {
        try {
          key = fs.readFileSync(keyFile, 'utf8').trim();
        } catch {
          key = '';
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(key ? { inHub: true, available: true, key } : { inHub: fs.existsSync(hubDir), available: false }));
      return true;
    }
    if (m === 'GET' && p === '/api/stage-definitions') {
      sendJson(res, 200, store.stages.loadDefinitions());
      return true;
    }
    if (p === '/api/dressing') {
      if (m === 'GET') sendJson(res, 200, store.loadDressing());
      else if (m === 'PUT') {
        const body = await json(ctx, req);
        ctx.mute(store.dressingPath);
        sendJson(res, 200, { ok: true, path: store.saveDressing(body) });
      } else sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }
    if (p === '/api/town-layouts' && m === 'GET') {
      sendJson(res, 200, { towns: store.townList() });
      return true;
    }
    const tm = /^\/api\/town-layouts\/([a-z0-9_]+)(\/props)?$/.exec(p);
    if (tm) {
      const id = tm[1] as string;
      if (m === 'GET' && !tm[2]) sendJson(res, 200, { town: store.loadTown(id) });
      else if (m === 'PUT' && tm[2]) {
        const body = await json(ctx, req);
        ctx.mute(store.stages.townPath(id));
        sendJson(res, 200, { ok: true, ...store.saveTownProps(id, body['props']) });
      } else sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }
    if (p === '/api/placeables') {
      if (m === 'GET') sendJson(res, 200, store.list());
      else if (m === 'POST') {
        const item = store.create(await json(ctx, req));
        const v = store.validate(item);
        sendJson(res, 201, { ok: true, item, ...v });
      } else sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }
    if (p === '/api/placeables/export') {
      if (m === 'GET') sendJson(res, 200, store.buildExport());
      else if (m === 'POST') {
        const body = await json(ctx, req);
        sendJson(res, 200, { ok: true, ...store.writeExport(typeof body['targetDir'] === 'string' ? body['targetDir'] : undefined) });
      } else sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }
    if (p === '/api/placeables/brief-context' && m === 'GET') {
      sendJson(res, 200, store.briefContext(url.searchParams.get('target') || ''));
      return true;
    }
    if (p === '/api/placeables/import/image' && m === 'POST') {
      const body = await json(ctx, req, IMAGE_BODY_BYTES);
      const commit = url.searchParams.get('commit') === '1';
      if (commit) ctx.mute(store.dir);
      sendJson(res, commit ? 201 : 200, { ok: true, ...store.importImage(body, commit) });
      return true;
    }
    if (p === '/api/placeables/import/json' && m === 'POST') {
      const body = await json(ctx, req, IMAGE_BODY_BYTES);
      const commit = url.searchParams.get('commit') === '1';
      sendJson(res, 200, { ok: true, ...store.importJson(body, commit) });
      return true;
    }
    if (p === '/api/placeables/import/from' && m === 'POST') {
      const item = store.importFrom(await json(ctx, req));
      sendJson(res, 201, { ok: true, item, ...store.validate(item) });
      return true;
    }
    const im = /^\/api\/placeables\/([a-z0-9_]+)(?:\/(duplicate|rename|promote|demote|requests)(?:\/([a-z0-9_]+))?)?$/.exec(p);
    if (!im) {
      sendJson(res, 404, { error: 'Not found' });
      return true;
    }
    const id = im[1] as string;
    const action = im[2];
    if (!action) {
      if (m === 'GET') {
        const item = store.load(id);
        sendJson(res, 200, { item, ...store.validate(item), usedBy: store.usage()[id] || [] });
      } else if (m === 'PUT') {
        const body = await json(ctx, req);
        if (body['id'] !== id) throw new PlaceableStoreError(`Body id "${body['id']}" does not match "${id}" (use rename)`, 400);
        ctx.mute(store.pathFor(id));
        const r = store.save(body);
        sendJson(res, 200, { ok: true, item: body, validation: r.validation, completeness: r.completeness, savedAt: new Date().toISOString() });
      } else if (m === 'DELETE') {
        const ok = store.delete(id, url.searchParams.get('force') === '1');
        sendJson(res, ok ? 200 : 404, { ok });
      } else sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }
    if (m !== 'POST' && !(action === 'requests' && m === 'PUT')) {
      sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }
    const body = await json(ctx, req);
    if (action === 'duplicate') sendJson(res, 201, { ok: true, item: store.duplicate(id, body['newId']) });
    else if (action === 'rename') sendJson(res, 200, { ok: true, ...store.rename(id, String(body['newId'] || '')) });
    else if (action === 'promote' || action === 'demote') {
      ctx.mute(store.pathFor(id));
      sendJson(res, 200, { ok: true, ...store.setStatus(id, action === 'promote' ? 'production' : 'draft') });
    } else if (action === 'requests') {
      ctx.mute(store.pathFor(id));
      if (m === 'POST') sendJson(res, 201, { ok: true, ...store.addRequest(id, body) });
      else sendJson(res, 200, { ok: true, ...store.updateRequest(id, String(im[3] || ''), body) });
    }
    return true;
  } catch (err) {
    fail(ctx, res, err);
    return true;
  }
}
