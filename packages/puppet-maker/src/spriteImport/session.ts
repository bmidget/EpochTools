import fs from 'node:fs';
import path from 'node:path';
import type { PuppetDefinition } from '../../../../shared/src/schemas.ts';
import { DEFAULT_STATURE } from '../engine/stature.ts';
import { decodeJpeg } from './jpeg.ts';
import type { LayerSettings } from './garments.ts';
import { type ImportSettings, type PuppetMeta, SpriteImportPipeline, defaultImportSettings } from './pipeline.ts';
import { type RgbaImage, decodePng, encodePng, isJpeg, isPng } from './raster.ts';
import { matchIslands } from './layout.ts';

/** Rewrites island ids in assignments, garment tags and fits (in place) through `map`. */
export function remapIslandRefs(settings: ImportSettings, map: Map<number, number>): ImportSettings {
  if (![...map].some(([a, b]) => a !== b)) return settings;
  const m = (id: number) => map.get(id) ?? id;
  if (settings.assignments) settings.assignments = settings.assignments.map((a) => ({ ...a, islandId: m(a.islandId) }));
  if (settings.layers?.tags) settings.layers = { ...settings.layers, tags: settings.layers.tags.map((t) => ({ ...t, islandId: m(t.islandId) })) };
  if (settings.layers?.fit) {
    const fit: NonNullable<LayerSettings['fit']> = {};
    for (const [k, v] of Object.entries(settings.layers.fit)) fit[String(m(Number(k)))] = v;
    settings.layers = { ...settings.layers, fit };
  }
  return settings;
}

/**
 * Import sessions: one source image + its settings, persisted under a cache
 * directory that is *outside* `data/` (so working on an import never triggers
 * the studio's hot reload). Survives server restarts.
 */

export interface SessionInfo {
  id: string;
  createdAt: number;
  updatedAt: number;
  sourceName: string;
  /** Library path (relative to the sprites root) when imported from an existing sheet. */
  sourcePath: string | null;
  /** Optional example/ideal reference image stored alongside source.png. */
  hasExample?: boolean;
  exampleName?: string | null;
  width: number;
  height: number;
  settings: ImportSettings;
  /** Puppet id this session was last saved as. */
  savedAs: string | null;
}

export class ImportSession {
  public info: SessionInfo;
  public readonly pipeline: SpriteImportPipeline;
  private readonly dir: string;

  constructor(info: SessionInfo, source: RgbaImage, dir: string) {
    this.info = info;
    this.pipeline = new SpriteImportPipeline(source);
    this.dir = dir;
  }

  public get settings(): ImportSettings {
    return this.info.settings;
  }

  /**
   * Shallow-merges a settings patch. `background`, `fill` and `output` merge
   * key-by-key; `cut` and `rig` merge per view; `assignments` is replaced.
   */
  public updateSettings(patch: Partial<ImportSettings>): ImportSettings {
    const cur = this.info.settings;
    const next: ImportSettings = {
      ...(patch.plan !== undefined ? { plan: patch.plan } : cur.plan ? { plan: cur.plan } : {}),
      background: patch.background ? { ...cur.background, ...patch.background } : cur.background,
      assignments: patch.assignments !== undefined ? patch.assignments : cur.assignments,
      parts: patch.parts ? { ...(cur.parts ?? {}), ...patch.parts } : (cur.parts ?? {}),
      cut: patch.cut ? { ...cur.cut, ...patch.cut } : cur.cut,
      fill: patch.fill ? { ...cur.fill, ...patch.fill } : cur.fill,
      rig: patch.rig ? { ...cur.rig, ...patch.rig } : cur.rig,
      output: patch.output ? { ...cur.output, ...patch.output } : cur.output,
    };
    const layers = mergeLayers(cur.layers, patch.layers);
    if (layers) next.layers = layers;
    const meta = mergeMeta(cur.meta, patch.meta);
    if (meta) next.meta = meta;
    // Strip nulls from background so "auto" values fall back to defaults.
    for (const [k, v] of Object.entries(next.background)) {
      if (v === undefined) delete (next.background as Record<string, unknown>)[k];
    }
    // A background change can renumber islands: keep tags / fits / assignments on the same drawings.
    if (patch.background && JSON.stringify(cur.background) !== JSON.stringify(next.background)) {
      try {
        remapIslandRefs(next, matchIslands(this.pipeline.layout(cur).islands, this.pipeline.layout(next).islands));
      } catch {
        // a layout that can't be computed leaves the references as they are
      }
    }
    this.info = { ...this.info, settings: next, updatedAt: Date.now() };
    this.persist();
    return next;
  }

  /** Replaces all settings (used by undo/redo). Missing sections fall back to defaults. */
  public replaceSettings(full: Partial<ImportSettings>): ImportSettings {
    const d = defaultImportSettings();
    const next: ImportSettings = {
      ...(full.plan ? { plan: full.plan } : {}),
      background: full.background ?? {},
      assignments: full.assignments ?? null,
      parts: full.parts ?? {},
      cut: full.cut ?? {},
      fill: { ...d.fill, ...(full.fill ?? {}) },
      rig: full.rig ?? {},
      output: { ...d.output, ...(full.output ?? {}) },
      ...(full.layers ? { layers: full.layers } : {}),
      ...(full.meta ? { meta: full.meta } : {}),
    };
    this.info = { ...this.info, settings: next, updatedAt: Date.now() };
    this.persist();
    return next;
  }

  public persist(): void {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(path.join(this.dir, 'session.json'), JSON.stringify(this.info, null, 2), 'utf8');
  }
}

/**
 * Layer settings merge: `tags` and `composition` replace (null tags = automatic again); `fit`,
 * `bands` and `names` merge per key (a null value removes that key).
 */
export function mergeLayers(cur: LayerSettings | undefined, patch: Partial<LayerSettings> | undefined): LayerSettings | undefined {
  if (!patch) return cur;
  const out: LayerSettings = { ...(cur ?? {}) };
  if ('composition' in patch) {
    if (patch.composition) out.composition = patch.composition;
    else delete out.composition;
  }
  if ('tags' in patch) {
    if (patch.tags) out.tags = patch.tags;
    else delete out.tags;
  }
  for (const k of ['fit', 'bands', 'names', 'stiff'] as const) {
    const p = patch[k] as Record<string, unknown> | undefined;
    if (!p) continue;
    const merged: Record<string, unknown> = { ...((out[k] as Record<string, unknown> | undefined) ?? {}) };
    for (const [key, v] of Object.entries(p)) {
      if (v === null) delete merged[key];
      else merged[key] = v;
    }
    (out as Record<string, unknown>)[k] = merged;
  }
  return out;
}

/** Meta merge: keys replace (null removes); `outfit` merges per slot. */
export function mergeMeta(cur: PuppetMeta | undefined, patch: Partial<PuppetMeta> | undefined): PuppetMeta | undefined {
  if (!patch) return cur;
  const out: Record<string, unknown> = { ...(cur ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else if (k === 'outfit' && v && typeof v === 'object') out[k] = { ...((out[k] as object | undefined) ?? {}), ...(v as object) };
    else out[k] = v;
  }
  return out as PuppetMeta;
}

export function decodeImageBytes(bytes: Uint8Array): RgbaImage {
  if (isPng(bytes)) return decodePng(bytes);
  if (isJpeg(bytes)) return decodeJpeg(bytes);
  throw new Error('Unsupported image format — use PNG or JPEG (the browser converts other formats automatically).');
}

function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export class ImportSessionStore {
  private readonly root: string;
  private readonly live = new Map<string, ImportSession>();
  private readonly maxLive: number;

  constructor(cacheRoot: string, maxLive = 4) {
    this.root = cacheRoot;
    this.maxLive = maxLive;
  }

  public create(
    image: RgbaImage,
    sourceName: string,
    sourcePath: string | null,
    example?: { image: RgbaImage; name?: string | null } | null
  ): ImportSession {
    if (image.width * image.height > 4096 * 4096) throw new Error('Image is too large (max 16 megapixels).');
    const id = newId();
    const dir = path.join(this.root, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'source.png'), encodePng(image, true));
    if (example) {
      fs.writeFileSync(path.join(dir, 'example.png'), encodePng(example.image, true));
    }
    const settings = defaultImportSettings();
    const base = sourceName.replace(/\.[a-z0-9]+$/i, '').replace(/_sheet$/i, '');
    const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'character';
    settings.output.id = `pg_${slug}`;
    settings.output.name = base.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    // every new puppet gets a height (docs/puppets/format.md#height); the user adjusts it
    settings.meta = { height: { ...DEFAULT_STATURE } };
    const now = Date.now();
    const info: SessionInfo = {
      id,
      createdAt: now,
      updatedAt: now,
      sourceName,
      sourcePath,
      hasExample: Boolean(example),
      exampleName: example?.name ?? null,
      width: image.width,
      height: image.height,
      settings,
      savedAs: null,
    };
    const session = new ImportSession(info, image, dir);
    session.persist();
    this.remember(session);
    return session;
  }

  public get(id: string): ImportSession | null {
    if (!/^[a-z0-9]+$/.test(id)) return null;
    const hit = this.live.get(id);
    if (hit) {
      this.live.delete(id);
      this.live.set(id, hit);
      return hit;
    }
    const dir = path.join(this.root, id);
    const infoPath = path.join(dir, 'session.json');
    const srcPath = path.join(dir, 'source.png');
    if (!fs.existsSync(infoPath) || !fs.existsSync(srcPath)) return null;
    const info = JSON.parse(fs.readFileSync(infoPath, 'utf8')) as SessionInfo;
    const defaults = defaultImportSettings();
    info.settings = {
      ...defaults,
      ...info.settings,
      parts: info.settings?.parts ?? {},
      fill: { ...defaults.fill, ...(info.settings?.fill ?? {}) },
      output: { ...defaults.output, ...(info.settings?.output ?? {}) },
    };
    const session = new ImportSession(info, decodePng(fs.readFileSync(srcPath)), dir);
    this.remember(session);
    return session;
  }

  /** Recent sessions (newest first), read from disk without decoding their images. */
  public list(limit = 30): SessionInfo[] {
    if (!fs.existsSync(this.root)) return [];
    const out: SessionInfo[] = [];
    for (const id of fs.readdirSync(this.root)) {
      if (!/^[a-z0-9]+$/.test(id)) continue;
      const f = path.join(this.root, id, 'session.json');
      if (!fs.existsSync(f)) continue;
      try {
        out.push(JSON.parse(fs.readFileSync(f, 'utf8')) as SessionInfo);
      } catch {
        /* skip broken sessions */
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
  }

  /** A new session from a saved import (its source image and recipe), for editing a saved puppet. */
  public createFromSaved(
    image: RgbaImage,
    sourceName: string,
    sourcePath: string | null,
    settings: Partial<ImportSettings>,
    savedAs: string,
    example?: { image: RgbaImage; name?: string | null } | null
  ): ImportSession {
    const session = this.create(image, sourceName, sourcePath, example);
    session.replaceSettings(settings);
    session.info.savedAs = savedAs;
    session.persist();
    return session;
  }

  public sourcePng(id: string): Uint8Array | null {
    const p = path.join(this.root, id, 'source.png');
    return /^[a-z0-9]+$/.test(id) && fs.existsSync(p) ? fs.readFileSync(p) : null;
  }

  public examplePng(id: string): Uint8Array | null {
    const p = path.join(this.root, id, 'example.png');
    return /^[a-z0-9]+$/.test(id) && fs.existsSync(p) ? fs.readFileSync(p) : null;
  }

  public setExample(id: string, image: RgbaImage, name?: string | null): SessionInfo | null {
    const session = this.get(id);
    if (!session) return null;
    if (image.width * image.height > 4096 * 4096) throw new Error('Example image is too large (max 16 megapixels).');
    const dir = path.join(this.root, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'example.png'), encodePng(image, true));
    session.info = {
      ...session.info,
      hasExample: true,
      exampleName: name || 'example.png',
      updatedAt: Date.now(),
    };
    session.persist();
    return session.info;
  }

  public clearExample(id: string): SessionInfo | null {
    const session = this.get(id);
    if (!session) return null;
    const exPath = path.join(this.root, id, 'example.png');
    if (fs.existsSync(exPath)) fs.rmSync(exPath, { force: true });
    session.info = {
      ...session.info,
      hasExample: false,
      exampleName: null,
      updatedAt: Date.now(),
    };
    session.persist();
    return session.info;
  }

  /** Permanently deletes an import session and its uploaded source image from disk. */
  public delete(id: string): boolean {
    if (!/^[a-z0-9]+$/.test(id)) return false;
    const hadLive = this.live.delete(id);
    const dir = path.join(this.root, id);
    const existed = fs.existsSync(dir);
    if (existed) fs.rmSync(dir, { recursive: true, force: true });
    return hadLive || existed;
  }

  private remember(s: ImportSession): void {
    this.live.set(s.info.id, s);
    while (this.live.size > this.maxLive) {
      const oldest = this.live.keys().next().value;
      if (oldest === undefined) break;
      this.live.delete(oldest);
    }
  }
}

/** Puppet ids: lowercase letters, digits and underscores. */
export function isValidPuppetId(id: string): boolean {
  return /^[a-z][a-z0-9_]{1,47}$/.test(id);
}

export type { PuppetDefinition };
