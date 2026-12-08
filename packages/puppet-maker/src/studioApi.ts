import fs from 'node:fs';
import type http from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deletePlaygroundClip,
  loadPuppetAssets,
  playgroundSpritesDir,
  savePlaygroundClip,
} from '../../../shared/src/puppetAssets.ts';
import type { DataRepository } from '../../../shared/src/repository.ts';
import type { AnimationClip, DataScope, PuppetDefinition } from '../../../shared/src/schemas.ts';
import { ActionChoreographer } from './choreographer.ts';
import { validateClip } from './engine/clips.ts';
import { validateFeatureFace } from './engine/face.ts';
import { GARMENT_SLOTS, compositionOf } from './engine/layers.ts';
import { coverageReport } from './engine/animationSet.ts';
import { applyStature, validateStature } from './engine/stature.ts';
import type { ImportSessionStore } from './spriteImport/session.ts';
import { decodePng, encodePng } from './spriteImport/raster.ts';
import { decodeImageBytes } from './spriteImport/session.ts';
import { faceSetFromCells, sliceFaceSheet } from './faceSheet.ts';
import { FACE_SHEET_ORDER } from './engine/gemini.ts';
import { savePlaygroundFaceSet } from '../../../shared/src/puppetAssets.ts';
import { sessionSummary } from './importApi.ts';

/**
 * Studio API (the single Create / Edit workspace):
 *
 *   GET    /src/<file>.ts                 engine modules, type-stripped for the browser
 *   GET    /api/assets                    wardrobe, clips, animation set, face sets, props, presets, items
 *   GET    /api/library                   every puppet (master + playground) and recent import sessions
 *   GET    /api/puppets/:id               one puppet (with its rig)
 *   GET    /api/puppets/:id/coverage      animation-set coverage report
 *   POST   /api/puppets/:id/edit          open a saved imported puppet in a new import session
 *   PUT    /api/puppets/:id/meta          edit face / outfit / body type / replaces of a playground puppet
 *   PUT    /api/clips/:id                 save a clip to the playground
 *   DELETE /api/clips/:id                 delete a playground clip
 *   POST   /api/face-sets/from-sheet      slice a 3×3 expression sheet into a face set (dry run / save)
 */

export interface StudioApiContext {
  repo: DataRepository;
  store: ImportSessionStore;
  readBody: (req: http.IncomingMessage) => Promise<string>;
  sendJson: (res: http.ServerResponse, status: number, payload: unknown) => void;
  /** Suppresses the hot reload for a file the server writes on behalf of the page. */
  mute?: (file: string) => void;
}

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
/** Modules outside src/engine that browser code imports. */
const BROWSER_MODULES = new Set(['rig.ts']);
const stripped = new Map<string, { mtime: number; code: string }>();

/** Serves a puppet-maker TypeScript module to the browser with its types stripped. */
export function serveEngineSource(res: http.ServerResponse, urlPath: string): boolean {
  const rel = decodeURIComponent(urlPath.slice('/src/'.length));
  if (!/^[a-zA-Z0-9_/.-]+\.ts$/.test(rel) || rel.includes('..')) return false;
  // only what the page runs: the engine modules and the rig (never the server code)
  if (!(rel.startsWith('engine/') || BROWSER_MODULES.has(rel))) return false;
  const file = path.resolve(SRC_DIR, rel);
  if (!file.startsWith(SRC_DIR + path.sep) || !fs.existsSync(file)) return false;
  const mtime = fs.statSync(file).mtimeMs;
  let hit = stripped.get(file);
  if (!hit || hit.mtime !== mtime) {
    hit = { mtime, code: stripTypeScriptTypes(fs.readFileSync(file, 'utf8'), { mode: 'strip' }) };
    stripped.set(file, hit);
  }
  res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(hit.code);
  return true;
}

function loadRigJson(repo: DataRepository, puppetId: string): unknown | null {
  const candidates = [
    path.join(repo.masterSpritesDir, puppetId, 'rig.json'),
    path.join(repo.masterSpritesDir, 'Characters', puppetId, 'rig.json'),
    path.join(repo.masterSpritesDir, 'Enemies', puppetId, 'rig.json'),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  return found ? JSON.parse(fs.readFileSync(found, 'utf8')) : null;
}

function importDirOf(repo: DataRepository, id: string): string {
  return path.join(playgroundSpritesDir(repo), 'Imported', id);
}

function readPlaygroundPuppets(repo: DataRepository): { puppets: PuppetDefinition[] } {
  const f = path.join(playgroundSpritesDir(repo), 'puppets.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { puppets: [] };
}

export function puppetWithRig(repo: DataRepository, scope: DataScope, id: string): PuppetDefinition | null {
  const bundle = repo.loadScope(scope);
  const p = bundle.puppets.puppets.find((x) => x.id === id);
  if (!p) return null;
  return p.rig ? p : { ...p, rig: (loadRigJson(repo, id) ?? undefined) as PuppetDefinition['rig'] };
}

export async function handleStudioRequest(req: http.IncomingMessage, res: http.ServerResponse, url: URL, ctx: StudioApiContext): Promise<boolean> {
  const { repo, store, sendJson } = ctx;
  const p = url.pathname;
  const scope: DataScope = url.searchParams.get('scope') === 'master' ? 'master' : 'merged';

  if (req.method === 'GET' && p.startsWith('/src/')) {
    if (!serveEngineSource(res, p)) sendJson(res, 404, { error: 'Not found' });
    return true;
  }

  if (req.method === 'GET' && p === '/api/assets') {
    const assets = loadPuppetAssets(repo, scope);
    const bundle = repo.loadScope(scope);
    sendJson(res, 200, {
      ...assets,
      presets: ActionChoreographer.getPresetSequences().map((s) => ({ id: s.id, name: s.name, duration: s.duration, gait: s.gait ?? null, events: s.events })),
      items: bundle.items.items,
      slots: GARMENT_SLOTS,
    });
    return true;
  }

  if (req.method === 'GET' && p === '/api/library') {
    const bundle = repo.loadScope(scope);
    const all = bundle.puppets.puppets;
    const puppets = all.map((pp) => {
      const importFile = path.join(importDirOf(repo, pp.id), 'import.json');
      const hasImport = pp.origin === 'playground' && fs.existsSync(importFile);
      const rig = pp.rig ?? (loadRigJson(repo, pp.id) as PuppetDefinition['rig'] | null);
      const replacedBy = all.find((q) => q.replaces === pp.id)?.id ?? null;
      return {
        id: pp.id,
        name: pp.name ?? pp.id,
        origin: pp.origin ?? 'master',
        composition: compositionOf(pp),
        replaces: pp.replaces ?? null,
        replacedBy,
        hasRig: !!rig,
        hasImport,
        editable: pp.origin === 'playground' ? (hasImport ? 'session' : 'meta') : 'readonly',
        thumb: rig ? { spriteRoot: rig.spriteRoot, views: Object.keys(rig.views ?? {}) } : null,
      };
    });
    const sessions = store.list(20).map((s) => ({
      id: s.id,
      sourceName: s.sourceName,
      savedAs: s.savedAs,
      updatedAt: s.updatedAt,
      width: s.width,
      height: s.height,
      name: s.settings?.output?.name ?? s.sourceName,
    }));
    sendJson(res, 200, { puppets, sessions });
    return true;
  }

  const pm = p.match(/^\/api\/puppets\/([a-z][a-z0-9_]*)(\/[a-z]+)?$/);
  if (pm) {
    const id = pm[1]!;
    const sub = pm[2] ?? '';
    if (req.method === 'GET' && sub === '') {
      const puppet = puppetWithRig(repo, scope, id);
      if (!puppet) sendJson(res, 404, { error: `No puppet "${id}"` });
      else sendJson(res, 200, { puppet });
      return true;
    }
    if (req.method === 'GET' && sub === '/coverage') {
      const puppet = puppetWithRig(repo, scope, id);
      if (!puppet) {
        sendJson(res, 404, { error: `No puppet "${id}"` });
        return true;
      }
      const assets = loadPuppetAssets(repo, scope);
      sendJson(res, 200, coverageReport(puppet, assets.animationSet, assets.clips));
      return true;
    }
    if (req.method === 'POST' && sub === '/edit') {
      const puppet = puppetWithRig(repo, 'merged', id);
      if (!puppet) {
        sendJson(res, 404, { error: `No puppet "${id}"` });
        return true;
      }
      if (puppet.origin !== 'playground') {
        sendJson(res, 403, { error: `${id} is a master puppet and stays read-only. Build a new puppet and set "Replaces" to ${id} to take its place.` });
        return true;
      }
      const dir = importDirOf(repo, id);
      const importFile = path.join(dir, 'import.json');
      const sourceFile = path.join(dir, 'source.png');
      if (!fs.existsSync(importFile) || !fs.existsSync(sourceFile)) {
        sendJson(res, 409, { error: `${id} has no saved import recipe — its face, outfit and animations can still be edited.` });
        return true;
      }
      const recipe = JSON.parse(fs.readFileSync(importFile, 'utf8')) as { sessionId?: string; sourceName?: string; sourcePath?: string | null; exampleName?: string | null; settings: Record<string, unknown> };
      const existing = recipe.sessionId ? store.get(recipe.sessionId) : null;
      if (existing && existing.info.savedAs === id) {
        sendJson(res, 200, sessionSummary(existing));
        return true;
      }
      const exampleFile = path.join(dir, 'example.png');
      const example = fs.existsSync(exampleFile)
        ? { image: decodePng(fs.readFileSync(exampleFile)), name: recipe.exampleName ?? 'example.png' }
        : null;
      const session = store.createFromSaved(decodePng(fs.readFileSync(sourceFile)), recipe.sourceName ?? `${id}.png`, recipe.sourcePath ?? null, recipe.settings as never, id, example);
      sendJson(res, 200, sessionSummary(session));
      return true;
    }
    if (req.method === 'DELETE' && sub === '') {
      const merged = puppetWithRig(repo, 'merged', id);
      const pg = readPlaygroundPuppets(repo).puppets.some((x) => x.id === id);
      if (!pg) {
        if (merged?.origin === 'master') {
          sendJson(res, 403, { error: `Only playground puppets can be deleted (${id} is a master puppet).` });
        } else {
          sendJson(res, 404, { error: `No playground puppet "${id}".` });
        }
        return true;
      }
      const dir = importDirOf(repo, id);
      ctx.mute?.(path.join(playgroundSpritesDir(repo), 'puppets.json'));
      ctx.mute?.(dir);
      repo.deletePlaygroundPuppet(id);
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
      sendJson(res, 200, { ok: true, id });
      return true;
    }
    if (req.method === 'PUT' && sub === '/meta') {
      const patch = JSON.parse(await ctx.readBody(req)) as Partial<PuppetDefinition>;
      const file = readPlaygroundPuppets(repo);
      const cur = file.puppets.find((x) => x.id === id);
      if (!cur) {
        sendJson(res, 403, { error: `Only playground puppets can be edited (${id} is not one).` });
        return true;
      }
      const errors = metaErrors(repo, id, patch);
      if (errors.length) {
        sendJson(res, 400, { error: errors.join(' '), errors });
        return true;
      }
      let next: PuppetDefinition = { ...cur };
      for (const k of ['name', 'features', 'outfit', 'bodyType', 'replaces', 'animations', 'height'] as const) {
        if (!(k in patch)) continue;
        const v = patch[k];
        if (v === null || v === undefined || v === '') delete (next as unknown as Record<string, unknown>)[k];
        else (next as unknown as Record<string, unknown>)[k] = v;
      }
      // top of the head lives on the rig (inline rigs only; rigFile rigs are left alone)
      const crown = (patch as { crown?: number | null }).crown;
      if (crown !== undefined && next.rig) {
        next.rig = { ...next.rig };
        if (crown === null) delete next.rig.crown;
        else next.rig.crown = crown;
      }
      next = applyStature(next);
      ctx.mute?.(path.join(playgroundSpritesDir(repo), 'puppets.json'));
      repo.savePlaygroundPuppet(next);
      sendJson(res, 200, { ok: true, puppet: next });
      return true;
    }
  }

  if (req.method === 'POST' && p === '/api/face-sets/from-sheet') {
    let body: { dataBase64?: string; feature?: string; id?: string; name?: string; save?: boolean };
    try {
      body = JSON.parse(await ctx.readBody(req));
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON body' });
      return true;
    }
    const feature = body.feature as 'eyes' | 'nose' | 'mouth';
    if (!['eyes', 'nose', 'mouth'].includes(feature)) {
      sendJson(res, 400, { error: 'feature must be eyes, nose or mouth' });
      return true;
    }
    const id = (body.id || '').trim();
    if (body.save && !/^[a-z][a-z0-9_]{1,47}$/.test(id)) {
      sendJson(res, 400, { error: 'Face set id: lowercase letters, digits and _ (2–48 chars).' });
      return true;
    }
    try {
      const img = decodeImageBytes(new Uint8Array(Buffer.from((body.dataBase64 || '').replace(/^data:[^,]*,/, ''), 'base64')));
      const sliced = sliceFaceSheet(img);
      const built = faceSetFromCells(id || 'preview', body.name || id || 'AI set', feature, sliced.cells, FACE_SHEET_ORDER);
      if (body.save) {
        const existing = loadPuppetAssets(repo, 'merged').faceSets.find((f) => f.id === id);
        if (existing?.origin === 'master') {
          sendJson(res, 409, { error: `"${id}" is a built-in face set — pick another id.` });
          return true;
        }
        const dir = path.join(playgroundSpritesDir(repo), 'FaceParts', id);
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        for (const sp of built.sprites) fs.writeFileSync(path.join(dir, `${sp.name}.png`), encodePng(sp.image));
        ctx.mute?.(path.join(playgroundSpritesDir(repo), 'FaceParts', 'face_sets.json'));
        ctx.mute?.(dir);
        savePlaygroundFaceSet(repo, built.def);
      }
      sendJson(res, 200, {
        set: built.def,
        notes: sliced.notes,
        cells: built.sprites.map((sp) => ({ expression: sp.name, png: 'data:image/png;base64,' + Buffer.from(encodePng(sp.image, true)).toString('base64') })),
        saved: !!body.save,
      });
    } catch (err) {
      sendJson(res, 400, { error: (err as Error).message });
    }
    return true;
  }

  const cm = p.match(/^\/api\/clips\/([a-z][a-z0-9_]*)$/);
  if (cm) {
    const id = cm[1]!;
    if (req.method === 'PUT') {
      let clip: AnimationClip;
      try {
        clip = JSON.parse(await ctx.readBody(req)) as AnimationClip;
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return true;
      }
      if (clip.id !== id) {
        sendJson(res, 400, { error: 'The clip id in the body must match the URL.' });
        return true;
      }
      const errors = validateClip(clip);
      if (errors.length) {
        sendJson(res, 400, { error: errors.join(' '), errors });
        return true;
      }
      ctx.mute?.(path.join(playgroundSpritesDir(repo), 'Animations', 'clips.json'));
      savePlaygroundClip(repo, clip);
      sendJson(res, 200, { ok: true, id });
      return true;
    }
    if (req.method === 'DELETE') {
      ctx.mute?.(path.join(playgroundSpritesDir(repo), 'Animations', 'clips.json'));
      const ok = deletePlaygroundClip(repo, id);
      sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'Only playground clips can be deleted.' });
      return true;
    }
  }
  return false;
}

/** Checks puppet-level edits (replaces target, face sets, outfit slots). */
export function metaErrors(repo: DataRepository, id: string, patch: Partial<PuppetDefinition> & { crown?: number | null }): string[] {
  const errors: string[] = [];
  if (patch.replaces) {
    const master = repo.loadScope('master').puppets.puppets;
    if (patch.replaces === id) errors.push('A puppet cannot replace itself.');
    else if (!master.some((m) => m.id === patch.replaces)) errors.push(`"Replaces" must name a master puppet (no "${patch.replaces}").`);
  }
  if (patch.features) {
    const sets = loadPuppetAssets(repo, 'merged').faceSets;
    errors.push(...validateFeatureFace(patch.features, sets));
  }
  if (patch.outfit) {
    for (const slot of Object.keys(patch.outfit)) if (!GARMENT_SLOTS.includes(slot as never)) errors.push(`Unknown outfit slot "${slot}".`);
  }
  if (patch.height) errors.push(...validateStature(patch.height));
  const crown = (patch as { crown?: number | null }).crown;
  if (crown !== undefined && crown !== null) errors.push(...validateStature(undefined, crown));
  return errors;
}
