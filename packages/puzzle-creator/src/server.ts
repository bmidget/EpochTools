import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getArenaCast } from '../../combat-studio/src/arena.ts';
import { HOT_RELOAD_CLIENT_SCRIPT, HotReloadHub } from '../../../shared/src/hotReload.ts';
import type { DataScope, PuzzleDefinition, PuzzleLoadout } from '../../../shared/src/schemas.ts';
import { resolveSpriteFile } from '../../../shared/src/sprites.ts';
import {
  PUZZLE_ENGINE_FUNCTIONS,
  compilePuzzle,
  discoverRoutes,
  puzzleEngineSource,
  rollPuzzleVariant,
  solvePuzzle,
  validatePuzzle,
  validatePuzzleFile,
} from './puzzleEngine.ts';
import { PuzzleStore } from './puzzleStore.ts';
import { WORLD_KIT_FUNCTIONS, bakeWorldKit, planKitPlacement, worldKitSource } from './worldKit.ts';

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

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readBody(req);
  const parsed: unknown = raw.trim() ? JSON.parse(raw) : {};
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Body must be a JSON object');
  return parsed as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');
const UI_FILES: Record<string, string> = {
  'app.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'stage.js': 'text/javascript; charset=utf-8',
  'form.js': 'text/javascript; charset=utf-8',
  'build.js': 'text/javascript; charset=utf-8',
  'plan.js': 'text/javascript; charset=utf-8',
  'worker.js': 'text/javascript; charset=utf-8',
};

/** `/ui/engine.js`: the tested puzzle engine exposed to the page as `window.PuzzleEngine`. */
export function renderEngineScript(): string {
  const names = [...PUZZLE_ENGINE_FUNCTIONS, ...WORLD_KIT_FUNCTIONS].map((f) => f.name);
  return `/* Generated from packages/puzzle-creator/src/puzzleEngine.ts + worldKit.ts */
(function () {
'use strict';
${puzzleEngineSource()}

${worldKitSource()}

window.PuzzleEngine = { ${names.join(', ')} };
})();
`;
}

export function renderHtml(): string {
  const html = fs.readFileSync(path.join(UI_DIR, 'index.html'), 'utf8');
  return html.replace('<!--HOT_RELOAD-->', HOT_RELOAD_CLIENT_SCRIPT);
}

export function createPuzzleCreatorServer(repoRoot = process.cwd()): http.Server {
  const store = new PuzzleStore(repoRoot);
  const hotReload = new HotReloadHub([UI_DIR, store.repo.dataRoot]);
  const engineScript = renderEngineScript();

  /** Resolves `{ puzzle }` (compiled from its pieces) or `{ puzzleId }` from a request body against the merged scope. */
  function puzzleFromBody(body: Record<string, unknown>, scope: DataScope): PuzzleDefinition | null {
    if (body['puzzle'] && typeof body['puzzle'] === 'object') return compilePuzzle(body['puzzle'] as PuzzleDefinition).puzzle as PuzzleDefinition;
    const id = body['puzzleId'];
    if (typeof id !== 'string') return null;
    return store.load(scope).puzzles.find((p) => p.id === id) ?? null;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const scope: DataScope = url.searchParams.get('scope') === 'master' ? 'master' : 'merged';

    try {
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
        sendJson(res, 200, { ok: true, service: 'puzzle-creator', repoRoot });
        return;
      }

      // Everything the builder needs in one go: puzzles, vocabularies, items, hosts, validation.
      if (req.method === 'GET' && url.pathname === '/api/puzzles') {
        const ctx = store.context(scope);
        sendJson(res, 200, {
          scope,
          file: ctx.file,
          playgroundIds: store.playgroundPuzzleIds(),
          items: ctx.items,
          epochs: [...ctx.bundle.epochs.epochs].sort((a, b) => a.order - b.order).map((e) => ({ id: e.id, name: e.name })),
          biomes: ctx.bundle.epochs.biomes.map((b) => ({ id: b.id, name: b.name, color: b.themeColorHex })),
          hosts: ctx.hosts,
          world: ctx.file.world ?? null,
          prefabs: store.loadPrefabs(scope),
          sites: store.loadSites(),
          context: ctx.validatorContext,
          // Structural checks only (fast); POST /api/validate runs the full solver analysis per puzzle.
          validation: validatePuzzleFile(ctx.file, { ...ctx.validatorContext, skipAnalysis: true } as typeof ctx.validatorContext),
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/validate') {
        const body = await readJsonBody(req);
        const ctx = store.context(scope);
        const puzzle = puzzleFromBody(body, scope);
        if (!puzzle) {
          sendJson(res, 400, { error: 'Provide `puzzle` or a known `puzzleId`.' });
          return;
        }
        sendJson(res, 200, validatePuzzle(puzzle, ctx.validatorContext));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/solve') {
        const body = await readJsonBody(req);
        const ctx = store.context(scope);
        const puzzle = puzzleFromBody(body, scope);
        if (!puzzle) {
          sendJson(res, 400, { error: 'Provide `puzzle` or a known `puzzleId`.' });
          return;
        }
        const kept = Array.isArray(body['kept']) ? (body['kept'] as string[]) : null;
        const loadout = (body['loadout'] ?? {}) as PuzzleLoadout;
        const result = solvePuzzle(puzzle, { abilities: ctx.file.abilities, kept, loadout });
        sendJson(res, 200, {
          solved: result.solved,
          explored: result.explored,
          truncated: result.truncated,
          steps: result.steps.map((s: { move: { id: string; label: string }; state: unknown }) => ({ id: s.move.id, label: s.move.label, state: s.state })),
        });
        return;
      }

      // The distinct ways to solve a puzzle, found by the solver (what a designer would keep as routes).
      if (req.method === 'POST' && url.pathname === '/api/discover') {
        const body = await readJsonBody(req);
        const ctx = store.context(scope);
        const puzzle = puzzleFromBody(body, scope);
        if (!puzzle) {
          sendJson(res, 400, { error: 'Provide `puzzle` or a known `puzzleId`.' });
          return;
        }
        sendJson(res, 200, discoverRoutes(puzzle, ctx.validatorContext));
        return;
      }

      // Generator preview: roll routes for a seed, then check the host and list what must be added.
      if (req.method === 'POST' && url.pathname === '/api/plan') {
        const body = await readJsonBody(req);
        const ctx = store.context(scope);
        const puzzle = puzzleFromBody(body, scope);
        if (!puzzle) {
          sendJson(res, 400, { error: 'Provide `puzzle` or a known `puzzleId`.' });
          return;
        }
        const hostId = body['hostId'];
        const host = body['host'] && typeof body['host'] === 'object'
          ? body['host']
          : ctx.hosts.find((h) => h.id === hostId);
        if (!host) {
          sendJson(res, 400, { error: 'Provide `host` or a known `hostId`.' });
          return;
        }
        const seed = typeof body['seed'] === 'string' || typeof body['seed'] === 'number' ? body['seed'] : 'SEED_1';
        const roll = Array.isArray(body['kept'])
          ? { seed: String(seed), kept: body['kept'] as string[], dropped: [], swappedInForPlayer: null }
          : rollPuzzleVariant(puzzle, seed, {
              abilities: ctx.file.abilities,
              ...(body['playerLoadout'] ? { playerLoadout: body['playerLoadout'] } : {}),
            });
        const kit = bakeWorldKit(puzzle, { world: ctx.file.world, levelHeight: ctx.file.levelHeight });
        const plan = planKitPlacement(puzzle, kit, host, { kept: roll.kept, siteKinds: store.loadSites().siteKinds });
        sendJson(res, 200, {
          roll: { seed: roll.seed, kept: roll.kept, dropped: roll.dropped, swappedInForPlayer: roll.swappedInForPlayer },
          plan,
        });
        return;
      }

      // The World Kit: the puzzle baked into the 3D grid (optionally checked against a site).
      if (req.method === 'POST' && url.pathname === '/api/kit') {
        const body = await readJsonBody(req);
        const ctx = store.context(scope);
        const puzzle = puzzleFromBody(body, scope);
        if (!puzzle) {
          sendJson(res, 400, { error: 'Provide `puzzle` or a known `puzzleId`.' });
          return;
        }
        const prefabs = store.loadPrefabs(scope);
        const kit = bakeWorldKit(puzzle, { world: ctx.file.world, levelHeight: ctx.file.levelHeight, prefabs: prefabs.prefabs, animations: prefabs.animations });
        const site = body['site'] && typeof body['site'] === 'object' ? body['site'] : ctx.hosts.find((h) => h.id === body['siteId']);
        sendJson(res, 200, site ? { kit, placement: planKitPlacement(puzzle, kit, site, { siteKinds: store.loadSites().siteKinds }) } : { kit });
        return;
      }

      // The running production list: every prefab / animation, who uses it, and what is used but not defined yet.
      if (req.method === 'GET' && url.pathname === '/api/production') {
        const ctx = store.context(scope);
        const cat = store.loadPrefabs(scope);
        const usage: Record<string, Set<string>> = {};
        const anims: Record<string, Set<string>> = {};
        const states: Record<string, Set<string>> = {};
        for (const p of ctx.file.puzzles) {
          const kit = bakeWorldKit(compilePuzzle(p).puzzle, { world: ctx.file.world, levelHeight: ctx.file.levelHeight });
          for (const id of kit.requirements.prefabs) (usage[id] ??= new Set()).add(p.id);
          for (const id of kit.requirements.animations) (anims[id] ??= new Set()).add(p.id);
          for (const o of kit.objects) for (const st of o.states ?? []) (states[o.prefab] ??= new Set()).add(st);
        }
        const prefabs = cat.prefabs.map((d) => ({ ...d, usedBy: [...(usage[d.id] ?? [])].sort(), statesUsed: [...(states[d.id] ?? [])].sort() }));
        const missing = Object.keys(usage).filter((id) => !cat.prefabs.some((d) => d.id === id)).sort()
          .map((id) => ({ id, usedBy: [...usage[id]!].sort(), statesUsed: [...(states[id] ?? [])].sort() }));
        const animations = cat.animations.map((a) => ({ ...a, usedBy: [...(anims[a.id] ?? [])].sort() }));
        const missingAnimations = Object.keys(anims).filter((id) => !cat.animations.some((a) => a.id === id)).sort()
          .map((id) => ({ id, usedBy: [...anims[id]!].sort() }));
        sendJson(res, 200, { prefabs, missing, animations, missingAnimations });
        return;
      }

      const prefabMatch = /^\/api\/(prefabs|animations)\/([A-Za-z0-9_]+)$/.exec(url.pathname);
      if (prefabMatch && req.method === 'PUT') {
        const def = (await readJsonBody(req)) as unknown as { id: string; name?: string };
        if (def.id !== prefabMatch[2]) {
          sendJson(res, 400, { ok: false, error: `Body id '${String(def.id)}' does not match URL id '${prefabMatch[2]}'.` });
          return;
        }
        if (typeof def.name !== 'string' || !def.name) {
          sendJson(res, 400, { ok: false, error: 'A name is required.' });
          return;
        }
        hotReload.muteFile(store.prefabsPlaygroundPath());
        const savedPath = store.savePrefab(def as never, prefabMatch[1] === 'animations' ? 'animation' : 'prefab');
        sendJson(res, 200, { ok: true, target: 'playground', savedPath });
        return;
      }

      const puzzleMatch = /^\/api\/puzzles\/([a-z0-9_]+)$/.exec(url.pathname);
      if (puzzleMatch && (req.method === 'PUT' || req.method === 'POST')) {
        const id = puzzleMatch[1]!;
        let puzzle: PuzzleDefinition;
        try {
          puzzle = (await readJsonBody(req)) as unknown as PuzzleDefinition;
        } catch (err) {
          sendJson(res, 400, { ok: false, error: `Invalid JSON body: ${(err as Error).message}` });
          return;
        }
        if (puzzle.id !== id) {
          sendJson(res, 400, { ok: false, error: `Body id '${String(puzzle.id)}' does not match URL id '${id}'.` });
          return;
        }
        // Pieces are the source of truth: the rules saved (and exported to Unity) are always compiled from them.
        const compiled = compilePuzzle(puzzle);
        if (compiled.issues.length > 0) {
          sendJson(res, 400, {
            ok: false,
            error: `${compiled.issues.length} piece(s) are incomplete`,
            issues: compiled.issues.map((i: { pieceId?: string; piece: number; field: string; message: string }) => ({
              path: `pieces[${i.piece}].${i.field}`, code: 'PIECE_INCOMPLETE', message: `${i.pieceId ?? 'piece'}: ${i.message}`, severity: 'error',
            })),
          });
          return;
        }
        puzzle = compiled.puzzle as PuzzleDefinition;
        const ctx = store.context(scope);
        const result = validatePuzzle(puzzle, ctx.validatorContext);
        if (!result.valid) {
          sendJson(res, 400, {
            ok: false,
            error: `Puzzle has ${result.issues.filter((i: { severity: string }) => i.severity === 'error').length} error(s)`,
            issues: result.issues,
          });
          return;
        }
        hotReload.muteFile(store.playgroundPath());
        const savedPath = store.savePuzzle(puzzle);
        sendJson(res, 200, { ok: true, target: 'playground', savedPath, savedAt: new Date().toISOString(), issues: result.issues });
        return;
      }

      if (puzzleMatch && req.method === 'DELETE') {
        hotReload.muteFile(store.playgroundPath());
        const removed = store.removePuzzle(puzzleMatch[1]!);
        sendJson(res, removed ? 200 : 404, removed ? { ok: true } : { ok: false, error: 'No playground copy of that puzzle.' });
        return;
      }

      // Player visual for the preview (same Mortimer rig as the Combat Studio arena / Stage Studio).
      if (req.method === 'GET' && url.pathname === '/api/cast') {
        const bundle = store.repo.loadScope('merged');
        sendJson(res, 200, getArenaCast(store.repo, bundle));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/sprite') {
        const found = resolveSpriteFile(store.repo, url.searchParams.get('path') ?? '');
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
    } catch (err) {
      const message = (err as Error).message;
      const badRequest = err instanceof SyntaxError || /^Body must be/.test(message) || /too large/.test(message);
      try {
        sendJson(res, badRequest ? 400 : 500, { error: message });
      } catch {
        res.end(); // headers already sent
      }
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
  const port = Number.parseInt(process.env['PORT'] ?? '4106', 10);
  const server = createPuzzleCreatorServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Puzzle Builder listening on http://127.0.0.1:${port}`);
  });
}
