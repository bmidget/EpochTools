import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DataRepository } from '../../../shared/src/repository.ts';
import type { DataOrigin, DataScope, WorldObjectDefinition, WorldObjectsFile } from '../../../shared/src/schemas.ts';
import { resolveInside } from '../../../shared/src/sprites.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Reader / writer for `world-objects.json` and its art.
 *
 *  - Master: `data/master/BaseCampaign/world-objects.json`, art under `data/master/Sprites/WorldObjects/`.
 *  - Playground: `data/playground/stage/world-objects.json`, art under `data/playground/sprites/WorldObjects/`.
 *
 * The playground file is an *overlay*: `objects` replace or extend master objects by id and
 * `removed` hides master ids. Saving the merged list to the playground writes only what differs
 * from master. Art file names carry a content hash, so a playground draft never collides with a
 * promoted master file.
 */

export interface WorldObjectsOverlay {
  schemaVersion: 1;
  objects: WorldObjectDefinition[];
  /** Master object ids hidden in the playground. */
  removed?: string[];
}

export interface LoadedWorldObjects {
  file: WorldObjectsFile;
  /** Where each object comes from. */
  origins: Record<string, DataOrigin>;
  hasPlayground: boolean;
}

function readJson<T>(file: string, fallback: T): T {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

function stripOrigin(def: WorldObjectDefinition): WorldObjectDefinition {
  const { origin: _origin, ...rest } = def;
  void _origin;
  return rest as WorldObjectDefinition;
}

/** Stable JSON for comparing definitions (key order independent). */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value as object).filter((k) => (value as any)[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canonical((value as any)[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export function mergeWorldObjects(master: WorldObjectsFile, overlay: Partial<WorldObjectsOverlay> | null): LoadedWorldObjects {
  const origins: Record<string, DataOrigin> = {};
  const byId = new Map<string, WorldObjectDefinition>();
  for (const d of master.objects ?? []) {
    if (!d || typeof d.id !== 'string') continue;
    byId.set(d.id, structuredClone(stripOrigin(d)));
    origins[d.id] = 'master';
  }
  if (overlay) {
    for (const id of overlay.removed ?? []) {
      byId.delete(id);
      delete origins[id];
    }
    for (const d of overlay.objects ?? []) {
      if (!d || typeof d.id !== 'string') continue;
      byId.set(d.id, structuredClone(stripOrigin(d)));
      origins[d.id] = 'playground';
    }
  }
  return { file: { schemaVersion: 1, objects: Array.from(byId.values()) }, origins, hasPlayground: !!overlay };
}

/** The overlay that turns `master` into `merged`: changed / new objects plus removed master ids. */
export function diffWorldObjects(master: WorldObjectsFile, merged: WorldObjectsFile): WorldObjectsOverlay {
  const masterById = new Map((master.objects ?? []).map((d) => [d.id, d]));
  const mergedIds = new Set((merged.objects ?? []).map((d) => d.id));
  const objects: WorldObjectDefinition[] = [];
  for (const d of merged.objects ?? []) {
    const clean = stripOrigin(d);
    const m = masterById.get(d.id);
    if (!m || canonical(stripOrigin(m)) !== canonical(clean)) objects.push(clean);
  }
  const removed = (master.objects ?? []).map((d) => d.id).filter((id) => !mergedIds.has(id));
  const out: WorldObjectsOverlay = { schemaVersion: 1, objects };
  if (removed.length) out.removed = removed;
  return out;
}

/** world-objects.json is hand-read: one object per block, 2-space JSON. */
export function formatWorldObjectsJson(file: unknown): string {
  return JSON.stringify(file, null, 2) + '\n';
}

export class WorldObjectStore {
  public readonly repo: DataRepository;

  constructor(repoRoot = process.cwd()) {
    this.repo = new DataRepository(repoRoot);
  }

  public masterPath(): string {
    return path.join(this.repo.masterCampaignDir, 'world-objects.json');
  }

  public playgroundPath(): string {
    return path.join(this.repo.playgroundDir, 'stage', 'world-objects.json');
  }

  public pathFor(target: 'master' | 'playground'): string {
    return target === 'master' ? this.masterPath() : this.playgroundPath();
  }

  public hasPlayground(): boolean {
    return fs.existsSync(this.playgroundPath());
  }

  public loadMaster(): WorldObjectsFile {
    const f = readJson<WorldObjectsFile>(this.masterPath(), { schemaVersion: 1, objects: [] });
    return { schemaVersion: 1, objects: Array.isArray(f.objects) ? f.objects : [] };
  }

  public loadOverlay(): WorldObjectsOverlay | null {
    if (!this.hasPlayground()) return null;
    const f = readJson<WorldObjectsOverlay>(this.playgroundPath(), { schemaVersion: 1, objects: [] });
    return { schemaVersion: 1, objects: Array.isArray(f.objects) ? f.objects : [], removed: Array.isArray(f.removed) ? f.removed : [] };
  }

  public load(scope: DataScope = 'merged'): LoadedWorldObjects {
    const master = this.loadMaster();
    if (scope === 'master') return mergeWorldObjects(master, null);
    return mergeWorldObjects(master, this.loadOverlay());
  }

  /**
   * Saves the full (merged) list. `master` writes it as the master file; `playground` writes the
   * overlay against master (an empty overlay deletes the playground file).
   */
  public save(file: WorldObjectsFile, target: 'master' | 'playground' = 'playground'): string {
    const clean: WorldObjectsFile = { schemaVersion: 1, objects: (file.objects ?? []).map(stripOrigin) };
    if (target === 'master') {
      fs.mkdirSync(path.dirname(this.masterPath()), { recursive: true });
      fs.writeFileSync(this.masterPath(), formatWorldObjectsJson(clean), 'utf8');
      return this.masterPath();
    }
    const overlay = diffWorldObjects(this.loadMaster(), clean);
    const p = this.playgroundPath();
    if (!overlay.objects.length && !(overlay.removed && overlay.removed.length)) {
      if (fs.existsSync(p)) fs.rmSync(p);
      return p;
    }
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, formatWorldObjectsJson(overlay), 'utf8');
    return p;
  }

  // ------------------------------------------------------------------ art

  public artRoot(target: 'master' | 'playground'): string {
    return target === 'master' ? this.repo.masterSpritesDir : path.join(this.repo.playgroundDir, 'sprites');
  }

  /** Every `WorldObjects/**.png` sprite path (without `.png`) in both roots. */
  public listArt(): Record<string, DataOrigin> {
    const out: Record<string, DataOrigin> = {};
    for (const target of ['playground', 'master'] as const) {
      const root = path.join(this.artRoot(target), 'WorldObjects');
      if (!fs.existsSync(root)) continue;
      const walk = (dir: string, rel: string): void => {
        for (const name of fs.readdirSync(dir)) {
          const abs = path.join(dir, name);
          const r = rel ? rel + '/' + name : name;
          if (fs.statSync(abs).isDirectory()) walk(abs, r);
          else if (/\.png$/i.test(name)) out['WorldObjects/' + r.replace(/\.png$/i, '')] = target;
        }
      };
      walk(root, '');
    }
    return out;
  }

  /** Writes PNG bytes for `sprite` (a `WorldObjects/…` path without `.png`). Returns the file path. */
  public saveArt(sprite: string, png: Uint8Array, target: 'master' | 'playground' = 'playground'): string {
    if (!/^WorldObjects\/[a-z0-9_-]+\/[a-z0-9_-]+$/i.test(sprite)) throw new Error(`Invalid world-object sprite path "${sprite}"`);
    const abs = resolveInside(this.artRoot(target), sprite + '.png');
    if (!abs) throw new Error('Sprite path escapes the sprite root');
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, png);
    return abs;
  }

  /** Writes the sidecar of a piece of art (`<sprite>.json` next to the PNG: bake framing). */
  public saveArtMeta(sprite: string, meta: Record<string, unknown>, target: 'master' | 'playground' = 'playground'): string {
    if (!/^WorldObjects\/[a-z0-9_-]+\/[a-z0-9_-]+$/i.test(sprite)) throw new Error(`Invalid world-object sprite path "${sprite}"`);
    const abs = resolveInside(this.artRoot(target), sprite + '.json');
    if (!abs) throw new Error('Sprite path escapes the sprite root');
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, JSON.stringify(meta, null, 2) + '\n', 'utf8');
    return abs;
  }

  /** Short content hash used in art file names. */
  public static hashBytes(bytes: Uint8Array): string {
    return crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 10);
  }

  /**
   * Promotes playground objects to master: their definitions move into the master file and their
   * playground art is copied to the master sprite root. Returns what moved.
   */
  public promote(ids: string[]): { promoted: string[]; art: string[] } {
    const merged = this.load('merged');
    const master = this.loadMaster();
    const promoted: string[] = [];
    const art: string[] = [];
    const artIndex = this.listArt();
    const masterById = new Map(master.objects.map((d) => [d.id, d]));
    for (const id of ids) {
      const def = merged.file.objects.find((d) => d.id === id);
      if (!def) continue;
      masterById.set(id, stripOrigin(def));
      promoted.push(id);
      for (const sprite of spritesOf(def)) {
        if (artIndex[sprite] !== 'playground') continue;
        const from = resolveInside(this.artRoot('playground'), sprite + '.png');
        const to = resolveInside(this.artRoot('master'), sprite + '.png');
        if (!from || !to) continue;
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
        art.push(sprite);
      }
    }
    const nextMaster: WorldObjectsFile = { schemaVersion: 1, objects: Array.from(masterById.values()) };
    fs.writeFileSync(this.masterPath(), formatWorldObjectsJson(nextMaster), 'utf8');
    // the playground keeps whatever still differs from the new master
    if (this.hasPlayground()) this.save(merged.file, 'playground');
    return { promoted, art };
  }
}

/** Every sprite path a definition refers to (base, per-state and per-epoch art). */
export function spritesOf(def: WorldObjectDefinition): string[] {
  const out = new Set<string>();
  const add = (src: any) => {
    if (!src || src.type !== 'sprite') return;
    if (typeof src.sprite === 'string' && src.sprite) out.add(src.sprite);
    if (src.states && typeof src.states === 'object') for (const v of Object.values(src.states)) if (typeof v === 'string' && v) out.add(v);
  };
  add(def.source);
  for (const v of Object.values(def.epochs ?? {})) add(v && (v as any).source);
  return Array.from(out);
}
