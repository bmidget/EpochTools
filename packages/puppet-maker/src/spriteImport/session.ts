import fs from 'node:fs';
import path from 'node:path';
import type { PuppetDefinition } from '../../../../shared/src/schemas.ts';
import { decodeJpeg } from './jpeg.ts';
import { type ImportSettings, SpriteImportPipeline, defaultImportSettings } from './pipeline.ts';
import { type RgbaImage, decodePng, encodePng, isJpeg, isPng } from './raster.ts';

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
    // Strip nulls from background so "auto" values fall back to defaults.
    for (const [k, v] of Object.entries(next.background)) {
      if (v === undefined) delete (next.background as Record<string, unknown>)[k];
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

  public create(image: RgbaImage, sourceName: string, sourcePath: string | null): ImportSession {
    if (image.width * image.height > 4096 * 4096) throw new Error('Image is too large (max 16 megapixels).');
    const id = newId();
    const dir = path.join(this.root, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'source.png'), encodePng(image, true));
    const settings = defaultImportSettings();
    const base = sourceName.replace(/\.[a-z0-9]+$/i, '').replace(/_sheet$/i, '');
    const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'character';
    settings.output.id = `pg_${slug}`;
    settings.output.name = base.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    const now = Date.now();
    const info: SessionInfo = {
      id,
      createdAt: now,
      updatedAt: now,
      sourceName,
      sourcePath,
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

  public sourcePng(id: string): Uint8Array | null {
    const p = path.join(this.root, id, 'source.png');
    return /^[a-z0-9]+$/.test(id) && fs.existsSync(p) ? fs.readFileSync(p) : null;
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
