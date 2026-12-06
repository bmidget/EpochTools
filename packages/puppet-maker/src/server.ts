import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOT_RELOAD_CLIENT_SCRIPT, HotReloadHub } from '../../../shared/src/hotReload.ts';
import { DataRepository } from '../../../shared/src/repository.ts';
import type { DataScope, PuppetDefinition } from '../../../shared/src/schemas.ts';
import { ActionChoreographer } from './choreographer.ts';
import { handleImportRequest } from './importApi.ts';
import { handleStudioRequest } from './studioApi.ts';
import { PuppetImageSlicer } from './slicer.ts';
import { ImportSessionStore } from './spriteImport/session.ts';
import { encodePng } from './spriteImport/raster.ts';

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

function loadRigJson(repo: DataRepository, puppetId: string): unknown | null {
  const candidates = [
    path.join(repo.masterSpritesDir, puppetId, 'rig.json'),
    path.join(repo.masterSpritesDir, 'Characters', puppetId, 'rig.json'),
    path.join(repo.masterSpritesDir, 'Enemies', puppetId, 'rig.json'),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) return null;
  return JSON.parse(fs.readFileSync(found, 'utf8'));
}

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');
const UI_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

/** The studio page (rig tester + sprite-from-image wizard). */
export function renderHtml(): string {
  const html = fs.readFileSync(path.join(UI_DIR, 'index.html'), 'utf8');
  return html.replace('<!--HOT_RELOAD-->', HOT_RELOAD_CLIENT_SCRIPT);
}

export function createPuppetMakerServer(repoRoot = process.cwd()): http.Server {
  const repo = new DataRepository(repoRoot);
  const hotReload = new HotReloadHub([repo.dataRoot]);
  // Import sessions live outside data/ so editing an import never triggers a hot reload.
  const importStore = new ImportSessionStore(path.resolve(repoRoot, '.studio-cache', 'sprite-import'));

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

    if (req.method === 'GET' && url.pathname.startsWith('/ui/')) {
      const name = url.pathname.slice(4);
      const ext = name.slice(name.lastIndexOf('.'));
      // plain file names, optionally one folder deep (ui/sections/*.js); nothing else is served
      const type = /^([a-z0-9_-]+\/)?[a-z0-9_-]+\.(js|css)$/.test(name) && fs.existsSync(path.join(UI_DIR, name)) ? UI_TYPES[ext] : undefined;
      if (!type) {
        sendJson(res, 404, { error: 'Not found' });
        return;
      }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      res.end(fs.readFileSync(path.join(UI_DIR, name)));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/hub-gemini-key') {
      const hubDir = process.env['EPOCH_HUB_DIR'] ?? path.resolve(repoRoot, '..', 'EpochToolsHub');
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
      return;
    }

    if (url.pathname.startsWith('/api/import/')) {
      await handleImportRequest(req, res, url, { repo, store: importStore, readBody, sendJson });
      return;
    }
    if (await handleStudioRequest(req, res, url, { repo, store: importStore, readBody, sendJson, mute: (f) => hotReload.muteFile(f) })) return;

    const scope: DataScope = url.searchParams.get('scope') === 'master' ? 'master' : 'merged';
    const bundle = repo.loadScope(scope);
    const presets = ActionChoreographer.getPresetSequences();

    if (req.method === 'GET' && url.pathname === '/api/sprite') {
      const relPath = url.searchParams.get('path') ?? '';
      // Draft garment sprites: __import/<sessionId>[/<version>]/g/<garmentId>/<name>.png
      const gDraft = relPath.match(/^__import\/([a-z0-9]+)\/(?:[a-z0-9]+\/)?g\/([a-z0-9_]+)\/([a-z0-9_]+)\.png$/);
      if (gDraft) {
        const session = importStore.get(gDraft[1]!);
        const g = session?.pipeline.rig(session.settings).garments.find((x) => x.def.id === gDraft[2]);
        const sprite = g?.sprites.find((sp) => sp.name === gDraft[3]);
        if (!sprite) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        res.end(encodePng(sprite.image, true));
        return;
      }
      // Draft sprites of an import session: __import/<sessionId>[/<version>]/<name>.png
      const draft = relPath.match(/^__import\/([a-z0-9]+)\/(?:[a-z0-9]+\/)?([a-z0-9_]+)\.png$/);
      if (draft) {
        const session = importStore.get(draft[1]!);
        const sprite = session?.pipeline.rig(session.settings).sprites.find((sp) => sp.name === draft[2]);
        if (!sprite) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        res.end(encodePng(sprite.image, true));
        return;
      }
      const safeRel = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
      const candidates = [
        path.join(repo.masterSpritesDir, safeRel),
        path.join(repo.playgroundDir, 'sprites', safeRel),
      ];
      const found = candidates.find((p) => fs.existsSync(p));
      if (!found) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = found.toLowerCase().endsWith('.jpg') ? 'image/jpeg' : 'image/png';
      res.writeHead(200, { 'Content-Type': ext });
      res.end(fs.readFileSync(found));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/puppets') {
      const enriched = bundle.puppets.puppets.map((p) => ({
        ...p,
        rigSpec: loadRigJson(repo, p.id),
      }));
      sendJson(res, 200, {
        puppets: enriched,
        items: bundle.items.items,
        presets,
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/sample') {
      const body = JSON.parse(await readBody(req)) as {
        puppetId: string;
        presetId: string;
        faceState?: string;
        fps?: number;
        /** Inline (unsaved) puppet, e.g. a draft from the sprite importer. */
        puppet?: PuppetDefinition;
      };
      const puppet =
        body.puppet && typeof body.puppet === 'object' && body.puppet.id
          ? body.puppet
          : bundle.puppets.puppets.find((p) => p.id === body.puppetId);
      const preset = presets.find((s) => s.id === body.presetId);
      if (!puppet || !preset) {
        sendJson(res, 404, { error: 'Puppet or preset not found' });
        return;
      }
      sendJson(
        res,
        200,
        ActionChoreographer.sampleSequence(puppet, preset, body.fps ?? 30, body.faceState)
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/slice') {
      const body = JSON.parse(await readBody(req)) as {
        width: number;
        height: number;
        rgbaBase64: string;
      };
      const data = new Uint8Array(Buffer.from(body.rgbaBase64, 'base64'));
      const parts = PuppetImageSlicer.sliceCharacterSheet({
        width: body.width,
        height: body.height,
        data,
      });
      sendJson(
        res,
        200,
        parts.map((p) => ({
          partKey: p.partKey,
          box: p.box,
          uprightAngleDeg: p.uprightAngleDeg,
          pngBytes: p.pngBuffer.length,
        }))
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/export') {
      const body = JSON.parse(await readBody(req)) as { puppetId: string };
      const puppet = bundle.puppets.puppets.find((p) => p.id === body.puppetId);
      if (!puppet) {
        sendJson(res, 404, { error: 'Puppet not found' });
        return;
      }
      const updated: PuppetDefinition = ActionChoreographer.exportToPuppetActions(puppet, presets);
      repo.savePlaygroundPuppet(updated);
      sendJson(res, 200, { ok: true, scope: 'playground', exportedCount: presets.length });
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
  const port = Number.parseInt(process.env['PORT'] ?? '4102', 10);
  const server = createPuppetMakerServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Puppet Maker listening on http://127.0.0.1:${port}`);
  });
}
