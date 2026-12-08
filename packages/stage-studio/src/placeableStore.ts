import fs from 'node:fs';
import path from 'node:path';
import { DataRepository } from '../../../shared/src/repository.ts';
import { resolveSpriteFile } from '../../../shared/src/sprites.ts';
import type { DressingFile, PlaceableCatalogueFile, PlaceableDefinition } from '../../../shared/src/schemas.ts';
import { removeBackground } from '../../puppet-maker/src/spriteImport/background.ts';
import { decodeJpeg } from '../../puppet-maker/src/spriteImport/jpeg.ts';
import { cropImage, decodePng, encodePng, isJpeg, isPng, maskBounds, alphaOf, resizeImage, type RgbaImage } from '../../puppet-maker/src/spriteImport/raster.ts';
import { formatStageJson } from '../../stage-creator/src/stageModel.ts';
import { StageStore, StageStoreError } from '../../stage-creator/src/stageStore.ts';
import { validateTown } from '../../stage-creator/src/townModel.ts';
import { buildPlaceableDesign } from './placeableShapes.ts';
import {
  createPlaceable,
  normalizePlaceable,
  parseImageSlot,
  parsePlaceableImport,
  placeableArtSlots,
  placeableCompleteness,
  placeableDiff,
  placeableSlotPath,
  placeableSlug,
  placeableSpritePaths,
  placeableSummary,
  placeableUniqueId,
  placeableUsage,
  resolvePlaceableLook,
  setPlaceableSlotSprite,
  validatePlaceable,
} from './placeableModel.ts';
import { rasterizeDesign } from './rasterDesign.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A store operation failed in a way the caller should report with an HTTP status. */
export class PlaceableStoreError extends Error {
  public readonly status: number;
  public readonly details: unknown;

  constructor(message: string, status = 400, details: unknown = null) {
    super(message);
    this.name = 'PlaceableStoreError';
    this.status = status;
    this.details = details;
  }
}

function readJson<T>(file: string, fallback: T): T {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch (err) {
    throw new PlaceableStoreError(`Invalid JSON in ${file}: ${(err as Error).message}`, 500);
  }
}

const KEY_ORDER = ['schemaVersion', 'id', 'name', 'status', 'contexts', 'category', 'tags', 'description', 'source', 'size', 'visual', 'footprint', 'sideView', 'placement', 'interaction', 'requests', 'notes'];

/** Canonical key order (schema order first, anything else after) so files diff cleanly. */
export function orderPlaceable(item: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const k of KEY_ORDER) if (item[k] !== undefined) out[k] = item[k];
  for (const k of Object.keys(item)) if (out[k] === undefined && item[k] !== undefined) out[k] = item[k];
  return out;
}

/** Same compact format as stage files (short arrays / objects inline). */
export function formatPlaceableJson(item: Record<string, any>): string {
  return formatStageJson(orderPlaceable(item));
}

/** Decodes a data URL / base64 / raw bytes into an RGBA image (PNG or JPEG). */
export function decodeImageInput(input: string | Uint8Array): RgbaImage {
  let bytes: Uint8Array;
  if (typeof input === 'string') {
    const m = /^data:image\/[a-z+]+;base64,(.*)$/is.exec(input.trim());
    bytes = new Uint8Array(Buffer.from(m ? (m[1] as string) : input.trim(), 'base64'));
  } else bytes = input;
  if (isPng(bytes)) return decodePng(bytes);
  if (isJpeg(bytes)) return decodeJpeg(bytes);
  throw new PlaceableStoreError('Unsupported image: only PNG and JPEG can be imported', 400);
}

/** Whether the image already has real transparency (then background removal is skipped by default). */
export function hasTransparency(img: RgbaImage): boolean {
  let clear = 0;
  const n = img.width * img.height;
  for (let i = 0; i < n; i += 7) if ((img.data[i * 4 + 3] as number) < 200) clear++;
  return clear > n / 7 * 0.02;
}

/**
 * Prepares an imported picture: optional background removal, trimmed to its opaque pixels, scaled down to at most
 * `maxHeight` px, baseline = bottom edge.
 */
export function processImportImage(img: RgbaImage, opts: { removeBackground?: boolean | 'auto'; maxHeight?: number } = {}): { image: RgbaImage; stats: Record<string, any> } {
  const warnings: string[] = [];
  let work = img;
  const wantBg = opts.removeBackground === undefined || opts.removeBackground === 'auto' ? !hasTransparency(img) : !!opts.removeBackground;
  if (wantBg) {
    try {
      const r = removeBackground(img);
      work = r.cutout;
      warnings.push(...(r.stats.warnings || []));
    } catch (err) {
      warnings.push('Background removal failed: ' + (err as Error).message);
    }
  }
  const bounds = maskBounds(alphaOf(work), 16);
  if (!bounds) throw new PlaceableStoreError('The image is empty after removing the background', 422, { warnings });
  let out = cropImage(work, bounds);
  const maxH = Math.max(64, Math.min(2048, Math.round(opts.maxHeight || 1024)));
  if (out.height > maxH) out = resizeImage(out, Math.max(1, Math.round((out.width * maxH) / out.height)), maxH);
  return {
    image: out,
    stats: { sourceWidth: img.width, sourceHeight: img.height, width: out.width, height: out.height, backgroundRemoved: wantBg, trimmed: bounds, warnings },
  };
}

export function pngDataUrl(img: RgbaImage): string {
  return 'data:image/png;base64,' + Buffer.from(encodePng(img)).toString('base64');
}

/**
 * One JSON file per placeable under `data/master/BaseCampaign/placeables/`, art under
 * `data/master/Sprites/Placeables/<id>/`, plus the catalogue (`placeable-catalogue.json`) and the scatter settings
 * (`dressing.json`). Drafts and production items live side by side; `status` gates the export.
 */
export class PlaceableStore {
  public readonly repo: DataRepository;
  public readonly stages: StageStore;
  public readonly dir: string;

  constructor(repoRoot = process.cwd()) {
    this.repo = new DataRepository(repoRoot);
    this.stages = new StageStore(repoRoot);
    this.dir = path.join(this.repo.masterCampaignDir, 'placeables');
  }

  public get cataloguePath(): string {
    return path.join(this.repo.masterCampaignDir, 'placeable-catalogue.json');
  }

  public get dressingPath(): string {
    return path.join(this.repo.masterCampaignDir, 'dressing.json');
  }

  /** data/master/Sprites/Placeables */
  public get spriteRoot(): string {
    return path.join(this.repo.masterSpritesDir, 'Placeables');
  }

  public spriteDir(id: string): string {
    return path.join(this.spriteRoot, id);
  }

  public pathFor(id: string): string {
    if (!placeableSlug(id)) throw new PlaceableStoreError(`Invalid placeable id "${id}" (lowercase letters, digits and _ only)`, 400);
    return path.join(this.dir, `${id}.json`);
  }

  // ------------------------------------------------------------------ catalogue, dressing, references

  public loadCatalogue(): PlaceableCatalogueFile {
    if (!fs.existsSync(this.cataloguePath)) throw new PlaceableStoreError(`Missing ${this.cataloguePath}`, 500);
    return readJson<PlaceableCatalogueFile>(this.cataloguePath, {} as PlaceableCatalogueFile);
  }

  public loadDressing(): DressingFile {
    return readJson<DressingFile>(this.dressingPath, { schemaVersion: 1, biomes: {} });
  }

  public validateDressing(d: unknown): string[] {
    const errors: string[] = [];
    const x = d as any;
    if (!x || typeof x !== 'object' || typeof x.biomes !== 'object' || !x.biomes) return ['dressing must be { schemaVersion, biomes: { <biome>: { wild?, town? } } }'];
    const ids = new Set(this.ids());
    for (const b of Object.keys(x.biomes)) {
      for (const scene of Object.keys(x.biomes[b] || {})) {
        const s = x.biomes[b][scene];
        const p = `biomes.${b}.${scene}`;
        if (scene !== 'wild' && scene !== 'town') errors.push(`${p}: scene must be wild or town`);
        if (!s || typeof s !== 'object') { errors.push(`${p}: must be an object`); continue; }
        if (typeof s.density !== 'number' || s.density < 0 || s.density > 1) errors.push(`${p}.density: must be 0–1`);
        if (typeof s.spacing !== 'number' || s.spacing < 0 || s.spacing > 40) errors.push(`${p}.spacing: must be 0–40`);
        if (!Array.isArray(s.entries)) errors.push(`${p}.entries: must be a list`);
        else s.entries.forEach((e: any, i: number) => {
          if (!e || typeof e.id !== 'string' || !ids.has(e.id)) errors.push(`${p}.entries[${i}]: unknown placeable "${e && e.id}"`);
          else if (typeof e.weight !== 'number' || e.weight < 0) errors.push(`${p}.entries[${i}]: weight must be ≥ 0`);
        });
      }
    }
    return errors;
  }

  public saveDressing(d: DressingFile): string {
    const errors = this.validateDressing(d);
    if (errors.length) throw new PlaceableStoreError(`dressing.json has ${errors.length} error(s)`, 400, errors);
    fs.writeFileSync(this.dressingPath, JSON.stringify(d, null, 2) + '\n', 'utf8');
    return this.dressingPath;
  }

  /** Flag names used anywhere in the campaign (suggestions for `when` / triggers). */
  public knownFlags(): string[] {
    const flags = new Set<string>();
    const keys = new Set(['setsFlags', 'requiredFlags', 'forbiddenFlags', 'flags', 'notFlags', 'crisisFlag']);
    const walk = (v: any, key: string) => {
      if (Array.isArray(v)) { for (const x of v) walk(x, key); return; }
      if (v && typeof v === 'object') { for (const k of Object.keys(v)) walk(v[k], k); return; }
      if (typeof v === 'string' && keys.has(key) && v && v.length < 80) flags.add(v);
    };
    const dir = this.repo.masterCampaignDir;
    for (const f of ['towns.json', 'monuments.json', 'events.json', 'quests.json', 'interactables.json']) walk(readJson<any>(path.join(dir, f), {}), '');
    const stagesDir = path.join(dir, 'stages');
    if (fs.existsSync(stagesDir)) for (const f of fs.readdirSync(stagesDir)) if (f.endsWith('.json')) {
      try { walk(JSON.parse(fs.readFileSync(path.join(stagesDir, f), 'utf8')), ''); } catch { /* skip */ }
    }
    return [...flags].sort();
  }

  /** Reference lists for validation, the editor and prompts. */
  public refs(items?: Array<Record<string, any>>): Record<string, any> {
    const dir = this.repo.masterCampaignDir;
    const base = this.stages.loadRefs();
    const epochsFile = readJson<any>(path.join(dir, 'epochs.json'), {});
    const epochs = (Array.isArray(epochsFile.epochs) ? epochsFile.epochs : []).map((e: any) => ({ id: e.id, name: e.name || e.id, description: e.description || '' }));
    const biomes = (Array.isArray(epochsFile.biomes) ? epochsFile.biomes : []).map((b: any) => ({ id: b.id, name: b.name || b.displayName || b.id }));
    const itemsFile = readJson<any>(path.join(dir, 'items.json'), {});
    const gameItems = (Array.isArray(itemsFile.items) ? itemsFile.items : []).map((i: any) => ({ id: i.id, name: i.name || i.id, keyTag: i.overworldKeyTag || '' }));
    const keyTags = [...new Set(gameItems.map((i: any) => i.keyTag).filter(Boolean))].map((k) => ({ id: k, name: gameItems.filter((i: any) => i.keyTag === k).map((i: any) => i.name).join(', ') }));
    const all = items || this.loadAll();
    const sprites: Record<string, boolean> = {};
    for (const it of all) for (const p of placeableSpritePaths(it)) if (sprites[p] === undefined) sprites[p] = !!resolveSpriteFile(this.repo, `${p}.png`);
    for (const k of Object.keys(sprites)) if (!sprites[k]) delete sprites[k];
    return {
      biomes: biomes.length ? biomes : base.biomes,
      epochs: epochs.length ? epochs : base.epochs,
      events: base.events,
      cards: base.cards,
      items: gameItems,
      keyTags,
      npcs: base.npcs,
      stages: base.stages,
      townLayouts: base.townLayouts,
      towns: base.towns,
      monuments: (base.monuments || []).map((m: any) => ({ id: m.id, name: m.displayName || m.name || m.id, biomeId: m.biomeId })),
      flags: this.knownFlags(),
      placeables: all.map((i) => ({ id: i['id'], name: i['name'] })),
      puppetProps: (readJson<any>(path.join(this.repo.masterSpritesDir, 'Props', 'props.json'), { props: [] }).props || []).map((p: any) => ({ id: p.id, name: p.name || p.id, kind: p.kind || 'prop' })),
      foliageCutouts: (readJson<any>(path.join(dir, 'foliage.json'), { cutouts: [] }).cutouts || []).map((c: any) => c.id).filter((x: unknown) => typeof x === 'string'),
      sprites,
    };
  }

  // ------------------------------------------------------------------ items

  public ids(): string[] {
    if (!fs.existsSync(this.dir)) return [];
    return fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((id) => placeableSlug(id)).sort();
  }

  public exists(id: string): boolean {
    return fs.existsSync(this.pathFor(id));
  }

  public load(id: string): PlaceableDefinition {
    const file = this.pathFor(id);
    if (!fs.existsSync(file)) throw new PlaceableStoreError(`Placeable "${id}" not found`, 404);
    const item = readJson<any>(file, null);
    return normalizePlaceable(item);
  }

  public loadAll(): PlaceableDefinition[] {
    const out: PlaceableDefinition[] = [];
    for (const id of this.ids()) {
      try {
        out.push(this.load(id));
      } catch {
        // unreadable files are reported by list()
      }
    }
    return out;
  }

  public validate(item: unknown, refs?: Record<string, any>): any {
    const r = refs || this.refs();
    return { validation: validatePlaceable(item, this.loadCatalogue(), r), completeness: placeableCompleteness(item, this.loadCatalogue(), r) };
  }

  public list(): Record<string, any> {
    const items = this.loadAll();
    const catalogue = this.loadCatalogue();
    const refs = this.refs(items);
    const usage = this.usage(items);
    const summaries = items.map((it) => {
      const validation = validatePlaceable(it, catalogue, refs);
      const completeness = placeableCompleteness(it, catalogue, refs);
      return { ...placeableSummary(it, validation, completeness), usedBy: usage[it.id] || [] };
    });
    const broken = this.ids().filter((id) => !items.some((i) => i.id === id)).map((id) => ({ id, loadError: true }));
    return { items: summaries.concat(broken as any[]), placeables: items, catalogue, refs, usage, dressing: this.loadDressing() };
  }

  /** Saves an item (validated; production items with errors are refused with 422). */
  public save(item: Record<string, any>, refs?: Record<string, any>): { path: string; validation: any; completeness: any } {
    if (!item || typeof item !== 'object') throw new PlaceableStoreError('Body must be a placeable object', 400);
    if (!placeableSlug(item['id'])) throw new PlaceableStoreError(`Invalid placeable id "${item['id']}"`, 400);
    const catalogue = this.loadCatalogue();
    const r = refs || this.refs();
    const validation = validatePlaceable(item, catalogue, r);
    const completeness = placeableCompleteness(item, catalogue, r);
    if (item['status'] === 'production' && !validation.valid) throw new PlaceableStoreError(`Production items must be valid and complete (${validation.errors.length} error(s))`, 422, validation);
    fs.mkdirSync(this.dir, { recursive: true });
    const file = this.pathFor(item['id']);
    fs.writeFileSync(file, formatPlaceableJson(item), 'utf8');
    return { path: file, validation, completeness };
  }

  public create(body: Record<string, any>): PlaceableDefinition {
    const refs = this.refs();
    const taken = this.ids();
    let item: any;
    if (body && body['item'] && typeof body['item'] === 'object') item = normalizePlaceable(structuredClone(body['item']), refs);
    else item = createPlaceable({ ...(body || {}), createdAt: new Date().toISOString() }, refs);
    const wanted = typeof body?.['id'] === 'string' && body['id'] ? body['id'] : item.id;
    if (body?.['id'] && taken.includes(body['id'])) throw new PlaceableStoreError(`A placeable "${body['id']}" already exists`, 409);
    item.id = placeableUniqueId(placeableSlug(wanted) ? wanted : item.id, taken);
    item.status = 'draft';
    if (item.visual?.procedural && !item.visual.procedural.seed) item.visual.procedural.seed = item.id;
    this.save(item, refs);
    return item;
  }

  public usage(items?: Array<Record<string, any>>): Record<string, string[]> {
    void items;
    const towns = this.stages.townIds().map((id) => {
      try {
        return this.stages.loadTown(id);
      } catch {
        return null;
      }
    }).filter(Boolean) as any[];
    return placeableUsage(towns, this.loadDressing());
  }

  public delete(id: string, force = false): boolean {
    const file = this.pathFor(id);
    if (!fs.existsSync(file)) return false;
    const used = this.usage()[id] || [];
    if (used.length && !force) throw new PlaceableStoreError(`"${id}" is still used by ${used.join(', ')}`, 409, used);
    fs.rmSync(file);
    const dir = this.spriteDir(id);
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    return true;
  }

  /** Copies sprites of `from` into `to`'s folder and rewrites the paths. */
  private moveSprites(item: any, fromId: string, toId: string, copy: boolean): void {
    const src = this.spriteDir(fromId);
    const dst = this.spriteDir(toId);
    if (fs.existsSync(src)) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.cpSync(src, dst, { recursive: true });
      if (!copy) fs.rmSync(src, { recursive: true, force: true });
    }
    const prefix = `Placeables/${fromId}/`;
    const fix = (p: unknown) => (typeof p === 'string' && p.startsWith(prefix) ? `Placeables/${toId}/` + p.slice(prefix.length) : p);
    const v = item.visual || {};
    v.sprite = fix(v.sprite);
    for (const k of Object.keys(v.stateSprites || {})) v.stateSprites[k] = fix(v.stateSprites[k]);
    for (const e of Object.keys(v.epochs || {})) {
      const ov = v.epochs[e] || {};
      if (ov.sprite !== undefined) ov.sprite = fix(ov.sprite);
      for (const k of Object.keys(ov.stateSprites || {})) ov.stateSprites[k] = fix(ov.stateSprites[k]);
    }
    if (v.sprite === undefined) delete v.sprite;
  }

  public duplicate(id: string, newId?: string): PlaceableDefinition {
    const item: any = structuredClone(this.load(id));
    const target = newId && placeableSlug(newId) ? newId : placeableUniqueId(id + '_copy', this.ids());
    if (this.exists(target)) throw new PlaceableStoreError(`A placeable "${target}" already exists`, 409);
    item.id = target;
    item.name = (item.name || id) + (newId ? '' : ' (copy)');
    item.status = 'draft';
    item.requests = [];
    if (item.visual?.procedural?.seed === id) item.visual.procedural.seed = target;
    this.moveSprites(item, id, target, true);
    this.save(item);
    return item;
  }

  /** Renames an item, its sprite folder, and every town layout prop / dressing entry that uses it. */
  public rename(id: string, newId: string): { item: PlaceableDefinition; towns: string[]; dressing: boolean } {
    if (!placeableSlug(newId)) throw new PlaceableStoreError(`Invalid placeable id "${newId}"`, 400);
    if (this.exists(newId)) throw new PlaceableStoreError(`A placeable "${newId}" already exists`, 409);
    const item: any = structuredClone(this.load(id));
    item.id = newId;
    if (item.visual?.procedural?.seed === id) item.visual.procedural.seed = newId;
    this.moveSprites(item, id, newId, false);
    this.save(item);
    fs.rmSync(this.pathFor(id));
    const towns: string[] = [];
    for (const tid of this.stages.townIds()) {
      const t = this.stages.loadTown(tid);
      if (!Array.isArray(t['props']) || !t['props'].some((p: any) => p && p.placeableId === id)) continue;
      for (const p of t['props']) if (p && p.placeableId === id) p.placeableId = newId;
      this.stages.saveTown(t);
      towns.push(tid);
    }
    const d: any = this.loadDressing();
    let dressing = false;
    for (const b of Object.keys(d.biomes || {})) for (const scene of ['wild', 'town']) {
      const s = d.biomes[b]?.[scene];
      if (s && Array.isArray(s.entries)) for (const e of s.entries) if (e && e.id === id) { e.id = newId; dressing = true; }
    }
    if (dressing) fs.writeFileSync(this.dressingPath, JSON.stringify(d, null, 2) + '\n', 'utf8');
    return { item, towns, dressing };
  }

  public setStatus(id: string, status: 'draft' | 'production'): { item: PlaceableDefinition; validation: any; completeness: any } {
    const item: any = structuredClone(this.load(id));
    item.status = status;
    const r = this.save(item);
    return { item, validation: r.validation, completeness: r.completeness };
  }

  public addRequest(id: string, req: Record<string, any>): any {
    const item: any = structuredClone(this.load(id));
    const kind = req['kind'];
    if (!['art', 'data', 'unity', 'batch'].includes(kind)) throw new PlaceableStoreError('request kind must be art, data, unity or batch', 400);
    const entry = {
      id: 'req_' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36),
      kind,
      status: 'open',
      createdAt: new Date().toISOString(),
      missing: Array.isArray(req['missing']) ? req['missing'].filter((m: unknown) => typeof m === 'string') : [],
      ...(typeof req['prompt'] === 'string' ? { prompt: req['prompt'].slice(0, 60000) } : {}),
      ...(typeof req['via'] === 'string' ? { via: req['via'] } : {}),
    };
    item.requests = Array.isArray(item.requests) ? item.requests : [];
    item.requests.push(entry);
    this.save(item);
    return { item, request: entry };
  }

  public updateRequest(id: string, reqId: string, patch: Record<string, any>): any {
    const item: any = structuredClone(this.load(id));
    const r = (item.requests || []).find((x: any) => x && x.id === reqId);
    if (!r) throw new PlaceableStoreError(`Request "${reqId}" not found`, 404);
    if (patch['status'] === 'open' || patch['status'] === 'done') {
      r.status = patch['status'];
      if (r.status === 'done') r.closedAt = new Date().toISOString();
      else delete r.closedAt;
    }
    if (typeof patch['note'] === 'string') r.note = patch['note'];
    if (patch['delete']) item.requests = item.requests.filter((x: any) => x !== r);
    this.save(item);
    return { item };
  }

  // ------------------------------------------------------------------ images

  public writeSprite(id: string, slot: { epoch?: string; state?: string }, img: RgbaImage): string {
    const rel = placeableSlotPath(id, slot);
    const file = path.join(this.repo.masterSpritesDir, `${rel}.png`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, encodePng(img));
    return rel;
  }

  /**
   * Imports an image into an item slot. body: { dataUrl, removeBackground?, maxHeight?, slot?: { epoch?, state? },
   * id? (existing item), create?: { name, contexts, category, height } }. Dry runs return the processed preview.
   */
  public importImage(body: Record<string, any>, commit: boolean): Record<string, any> {
    if (typeof body?.['dataUrl'] !== 'string') throw new PlaceableStoreError('dataUrl (data:image/png;base64,…) is required', 400);
    const src = decodeImageInput(body['dataUrl']);
    const { image, stats } = processImportImage(src, { removeBackground: body['removeBackground'], maxHeight: body['maxHeight'] });
    const slot = body['slot'] && typeof body['slot'] === 'object' ? { ...(body['slot'].epoch ? { epoch: String(body['slot'].epoch) } : {}), ...(body['slot'].state ? { state: String(body['slot'].state) } : {}) } : {};
    if (!commit) return { preview: pngDataUrl(image), stats, slot };
    let item: any;
    const refs = this.refs();
    if (typeof body['id'] === 'string' && body['id']) {
      item = structuredClone(this.load(body['id']));
    } else {
      const c = body['create'] || {};
      item = createPlaceable({ name: c.name || 'Imported item', contexts: Array.isArray(c.contexts) && c.contexts.length ? c.contexts : ['world'], category: c.category || 'decor', sourceKind: 'image', createdAt: new Date().toISOString() }, refs);
      item.id = placeableUniqueId(item.id, this.ids());
      item.source = { kind: 'image', importedFrom: typeof c.fileName === 'string' ? c.fileName : '', createdAt: new Date().toISOString() };
      const h = Number(c.height) > 0 ? Number(c.height) : 1.2;
      item.size = { height: [Math.round(h * 0.95 * 100) / 100, Math.round(h * 1.05 * 100) / 100], width: Math.round(((h * image.width) / image.height) * 100) / 100 };
      if (item.sideView) item.sideView.h = Math.max(1, Math.round(h / 1.2));
      if (item.sideView) item.sideView.w = Math.max(1, Math.round((h * image.width) / image.height / 1.2));
      if (item.footprint) item.footprint.w = Math.max(1, Math.min(8, Math.round((h * image.width) / image.height / 1.2)));
    }
    const rel = this.writeSprite(item.id, slot, image);
    setPlaceableSlotSprite(item, slot, rel);
    if (!slot.epoch && !slot.state && body['fitSize'] && item.size) {
      const hMid = (item.size.height[0] + item.size.height[1]) / 2;
      item.size.width = Math.round(((hMid * image.width) / image.height) * 100) / 100;
    }
    this.closeRequests(item, 'art', body['requestId']);
    const saved = this.save(item);
    return { item, sprite: rel, stats, validation: saved.validation, completeness: saved.completeness };
  }

  /** Marks open requests of a kind done (or just the one with `requestId`). */
  private closeRequests(item: any, kind: string, requestId?: unknown): void {
    for (const r of item.requests || []) {
      if (!r || r.status !== 'open') continue;
      if (typeof requestId === 'string' && requestId ? r.id === requestId : r.kind === kind) {
        r.status = 'done';
        r.closedAt = new Date().toISOString();
      }
    }
  }

  /**
   * Imports JSON (single item, list, `{ placeables }`, agent bundles with images). Dry run: per entry, what would
   * happen (new / replace / copy / skip), its validation and diff. Commit applies `resolutions` ({ id: action }).
   */
  public importJson(body: Record<string, any>, commit: boolean): Record<string, any> {
    const parsed = parsePlaceableImport(body?.['text'] !== undefined ? body['text'] : body?.['data']);
    const catalogue = this.loadCatalogue();
    const refs = this.refs();
    const taken = new Set(this.ids());
    const resolutions: Record<string, string> = body?.['resolutions'] && typeof body['resolutions'] === 'object' ? body['resolutions'] : {};
    const entries: any[] = [];
    const committed: string[] = [];
    const skipped: string[] = [];
    parsed.entries.forEach((e: any, index: number) => {
      const raw = structuredClone(e.item);
      const id = placeableSlug(raw.id) ? raw.id : null;
      const incoming = normalizePlaceable(raw, refs);
      if (!id) incoming.id = placeableUniqueId(incoming.id || 'imported_item', taken);
      const exists = taken.has(incoming.id);
      const existing = exists ? this.load(incoming.id) : null;
      const key = String(index) + ':' + incoming.id;
      const dflt = exists ? (existing && existing.status === 'production' ? 'copy' : 'replace') : 'new';
      const action = resolutions[key] || resolutions[incoming.id] || dflt;
      // partial items from agents (e.g. just id + images, or a few fields) merge over the existing one
      let result: any = incoming;
      if (existing && action === 'replace') {
        const merged: any = structuredClone(existing);
        for (const k of Object.keys(e.item)) merged[k] = structuredClone(e.item[k]);
        result = normalizePlaceable(merged, refs);
        result.status = existing.status === 'production' && body?.['keepProduction'] ? 'production' : 'draft';
        result.requests = existing.requests || [];
      } else {
        result.status = 'draft';
      }
      if (action === 'copy') {
        result = structuredClone(result);
        result.id = placeableUniqueId(incoming.id + '_import', new Set([...taken, ...committed]) as any);
        result.id = placeableUniqueId(result.id, [...taken, ...committed]);
      }
      if (!result.source || result.source.kind === undefined) result.source = { kind: 'json' };
      if (result.source.kind === 'procedural' && !existing) result.source = { ...result.source, kind: 'agent' };
      const images = Object.keys(e.images || {});
      // images count as art when checking the result
      const preview = structuredClone(result);
      const spritesPreview = { ...(refs['sprites'] || {}) };
      for (const k of images) {
        const slot = parseImageSlot(k) || {};
        const rel = placeableSlotPath(preview.id, slot);
        setPlaceableSlotSprite(preview, slot, rel);
        spritesPreview[rel] = true;
      }
      const r2 = { ...refs, sprites: spritesPreview };
      const validation = validatePlaceable(preview, catalogue, r2);
      const completeness = placeableCompleteness(preview, catalogue, r2);
      entries.push({
        key, index, id: result.id, name: result.name, exists, existingStatus: existing ? existing.status : null, action, defaultAction: dflt,
        diff: existing ? placeableDiff(existing, preview) : [], images, validation, completeness,
      });
      if (!commit) return;
      if (action === 'skip') {
        skipped.push(incoming.id);
        return;
      }
      if (!validation.valid && validation.errors.some((x: any) => x.path === 'id')) {
        skipped.push(incoming.id);
        return;
      }
      const item = structuredClone(result);
      for (const k of images) {
        const slot = parseImageSlot(k) || {};
        const { image } = processImportImage(decodeImageInput(e.images[k]), { removeBackground: body?.['removeBackground'] ?? 'auto' });
        const rel = this.writeSprite(item.id, slot, image);
        setPlaceableSlotSprite(item, slot, rel);
      }
      if (images.length) this.closeRequests(item, 'art', body?.['requestId']);
      if (existing && action === 'replace') this.closeRequests(item, 'data', body?.['requestId']);
      this.save(item, refs);
      taken.add(item.id);
      committed.push(item.id);
    });
    return { entries, errors: parsed.errors, committed, skipped };
  }

  /** Creates draft placeables from a foliage cutout (procedural-looking standee via its sprite path) or a puppet prop. */
  public importFrom(body: Record<string, any>): PlaceableDefinition {
    const refs = this.refs();
    const kind = body?.['from'];
    let item: any;
    if (kind === 'prop') {
      const props = readJson<any>(path.join(this.repo.masterSpritesDir, 'Props', 'props.json'), { props: [] });
      const p = (props.props || []).find((x: any) => x.id === body['id']);
      if (!p) throw new PlaceableStoreError(`Unknown puppet prop "${body['id']}"`, 404);
      item = createPlaceable({ name: p.name || p.id, contexts: ['world', 'town'], category: p.kind === 'chest' ? 'container' : 'decor', sourceKind: 'prop', createdAt: new Date().toISOString() }, refs);
      const sprites = p.sprites || {};
      const first = sprites.base || sprites.frame || Object.values(sprites)[0];
      item.visual.sprite = first || '';
      const size = Array.isArray(p.size) ? p.size : [1, 1];
      item.size = { height: [size[1], size[1]], width: size[0] };
      item.source = { kind: 'prop', importedFrom: 'Props/props.json#' + p.id, createdAt: new Date().toISOString() };
      if (p.kind === 'chest') item.interaction = { kind: 'loot', params: { tier: 1 } };
      if (p.kind === 'door') item.interaction = { kind: 'door', params: { locked: false } };
      item.description = `${p.name || p.id} (puppet prop; the puppet's open animation uses it).`;
    } else if (kind === 'foliage') {
      const foliage = readJson<any>(path.join(this.repo.masterCampaignDir, 'foliage.json'), { cutouts: [] });
      const c = (foliage.cutouts || []).find((x: any) => x.id === body['id']);
      if (!c) throw new PlaceableStoreError(`Unknown foliage cutout "${body['id']}"`, 404);
      item = createPlaceable({ name: String(c.id).replace(/_/g, ' ').replace(/\b\w/g, (m: string) => m.toUpperCase()), contexts: ['world'], category: 'decor', sourceKind: 'foliage', createdAt: new Date().toISOString() }, refs);
      item.visual = { mode: 'sprite', form: c.form === 'stacked' ? 'stacked' : 'slotted', cards: c.cards, flex: c.flex, trunk: c.trunk, flip: true, sprite: c.sprite, stateSprites: {}, pivot: [0.5, 1] };
      item.size = { height: c.height, width: Math.round(((c.height[0] + c.height[1]) / 2) * 0.8 * 100) / 100 };
      item.source = { kind: 'foliage', importedFrom: 'foliage.json#' + c.id, createdAt: new Date().toISOString() };
      item.description = `Foliage cutout ${c.id} (${c.kind}) as a placeable.`;
    } else throw new PlaceableStoreError('from must be prop or foliage', 400);
    item.id = placeableUniqueId(item.id, this.ids());
    this.save(item, refs);
    return item;
  }

  // ------------------------------------------------------------------ town layouts

  public townList(): Array<Record<string, any>> {
    return this.stages.townIds().map((id) => {
      try {
        const t = this.stages.loadTown(id);
        return { id, name: t['name'], biomeId: t['biomeId'], townId: t['townId'], status: t['status'], size: t['size'], props: Array.isArray(t['props']) ? t['props'].length : 0 };
      } catch (err) {
        return { id, loadError: (err as Error).message };
      }
    });
  }

  public loadTown(id: string): Record<string, any> {
    try {
      return this.stages.loadTown(id);
    } catch (err) {
      if (err instanceof StageStoreError) throw new PlaceableStoreError(err.message, err.status);
      throw err;
    }
  }

  /** Replaces a town layout's props (validated with the layout; new prop errors are refused with 422). */
  public saveTownProps(id: string, props: unknown): Record<string, any> {
    if (!Array.isArray(props)) throw new PlaceableStoreError('props must be a list', 400);
    const town = this.loadTown(id);
    const defs = this.stages.loadDefinitions();
    const refs = { ...this.stages.townRefs(), placeables: this.ids().map((x) => ({ id: x })) };
    const before = validateTown(town, defs, refs);
    const next = structuredClone(town);
    if (props.length) next['props'] = props;
    else delete next['props'];
    const after = validateTown(next, defs, refs);
    const propErrors = after.errors.filter((e: any) => String(e.path).startsWith('props'));
    if (propErrors.length) throw new PlaceableStoreError(`${propErrors.length} prop error(s)`, 422, propErrors);
    void before;
    this.stages.saveTown(next);
    return { town: next, validation: after };
  }

  /** Context for batch briefs: `town:<layoutId>`, `monument:<id>` or `biome:<id>`. */
  public briefContext(target: string): Record<string, any> {
    const [kind, id] = String(target || '').split(':');
    const dir = this.repo.masterCampaignDir;
    const existing = this.loadAll().map((i) => ({ id: i.id, name: i.name }));
    if (kind === 'town' && id) {
      const layout = this.loadTown(id);
      const towns = readJson<any>(path.join(dir, 'towns.json'), { towns: [] });
      const rec = (towns.towns || []).find((t: any) => t.id === layout['townId']);
      const details: string[] = [];
      const defs: any = this.stages.loadDefinitions();
      const bLabel = (b: any) => b.label || (defs.townBuildings || []).find((d: any) => d.id === b.type)?.label || b.type;
      details.push('Buildings: ' + (layout['buildings'] || []).map((b: any) => `${bLabel(b)}${b.required ? '' : ' (optional)'}`).join(', '));
      if ((layout['landmarks'] || []).length) details.push('Monuments: ' + layout['landmarks'].map((l: any) => (defs.specialObjects || []).find((s: any) => s.key === l.key)?.label || l.key).join(', '));
      if (rec) {
        for (const e of Object.keys(rec.epochVariants || {})) {
          const v = rec.epochVariants[e];
          details.push(`${e}: ${v.name} — ${v.description}${v.crisisSummary ? ' Crisis (flag ' + v.crisisFlag + '): ' + v.crisisSummary : ''}`);
        }
        details.push('Residents: ' + (rec.npcs || []).map((n: any) => `${n.name} (${n.role || 'resident'})`).join(', '));
      }
      return { target: { kind: 'town', id, name: layout['name'], biomeId: layout['biomeId'], summary: `A ${layout['size']?.width || '?'}-brick wide side-view town (${layout['groundTerrain']} ground).`, lore: (layout['lore'] || []).map((l: any) => l.text), details }, existing };
    }
    if (kind === 'monument' && id) {
      const mons = readJson<any>(path.join(dir, 'monuments.json'), { monuments: [] });
      const m = (mons.monuments || []).find((x: any) => x.id === id);
      if (!m) throw new PlaceableStoreError(`Unknown monument "${id}"`, 404);
      const details = (m.scenarios || []).map((s: any) => `Scenario "${s.title}" (${s.kind || 'scenario'}, weight ${s.weight}): ${s.description}${s.setsFlags?.length ? ' Sets flags: ' + s.setsFlags.join(', ') : ''}`);
      for (const e of Object.keys(m.epochSkins || {})) details.push(`${e} skin: ${m.epochSkins[e].propTheme || ''} ${m.epochSkins[e].loreText || ''}`.trim());
      return { target: { kind: 'monument', id, name: m.displayName || m.name, biomeId: m.biomeId, summary: `${m.subtitle || ''} (${m.archetype || 'landmark'}${m.isSafeHaven ? ', safe haven' : ''}).`.trim(), lore: [], details }, existing };
    }
    if (kind === 'biome' && id) {
      const epochs = readJson<any>(path.join(dir, 'epochs.json'), { biomes: [] });
      const b = (epochs.biomes || []).find((x: any) => x.id === id);
      return { target: { kind: 'biome', id, name: b ? b.name || id : id, biomeId: id, summary: b && b.description ? b.description : `Overworld stages in the ${id} biome.`, lore: [], details: [] }, existing };
    }
    throw new PlaceableStoreError('target must be town:<layout>, monument:<id> or biome:<id>', 400);
  }

  // ------------------------------------------------------------------ export

  /**
   * Production-only bundle: { schemaVersion, brickUnits, placeables[], sprites[] }. Procedural looks are listed as
   * baked sprites (`bake[]`): `Placeables/<id>/baked/<epoch>_<state>`. POST writes the bundle, copies the sprites
   * and bakes procedural art under `targetDir` (default dist/placeables).
   */
  public buildExport(): Record<string, any> {
    const items = this.loadAll();
    const catalogue = this.loadCatalogue();
    const refs = this.refs(items);
    const production = items.filter((i) => i.status === 'production');
    const errors: Array<Record<string, any>> = [];
    const bake: Array<Record<string, any>> = [];
    const sprites = new Set<string>();
    for (const it of production) {
      const v = validatePlaceable(it, catalogue, refs);
      if (!v.valid) errors.push({ id: it.id, errors: v.errors });
      for (const p of placeableSpritePaths(it)) sprites.add(p);
      for (const slot of placeableArtSlots(it, catalogue)) {
        const look = resolvePlaceableLook(it, slot.epoch, slot.state);
        if (look.mode !== 'procedural') continue;
        bake.push({ id: it.id, epoch: slot.epoch, state: slot.state || '', sprite: `Placeables/${it.id}/baked/${slot.epoch}_${slot.state || 'base'}` });
      }
    }
    return {
      schemaVersion: 1,
      brickUnits: catalogue.brickUnits,
      catalogue: { interactionKinds: catalogue.interactionKinds, townSlots: catalogue.townSlots, mounts: catalogue.mounts },
      placeables: production,
      sprites: [...sprites].sort(),
      bake,
      errors,
      drafts: items.filter((i) => i.status !== 'production').length,
    };
  }

  public writeExport(targetDir?: string): Record<string, any> {
    const bundle = this.buildExport();
    if (bundle['errors'].length) throw new PlaceableStoreError(`${bundle['errors'].length} production placeable(s) have errors`, 422, bundle['errors']);
    const root = path.resolve(targetDir || path.join(path.dirname(this.repo.dataRoot), 'dist', 'placeables'));
    fs.mkdirSync(root, { recursive: true });
    const items = new Map((bundle['placeables'] as any[]).map((i) => [i.id, i]));
    for (const b of bundle['bake'] as any[]) {
      const look = resolvePlaceableLook(items.get(b.id), b.epoch, b.state);
      const design = buildPlaceableDesign({ archetype: look.archetype, params: look.params, style: look.style, state: b.state, aspect: look.aspect, seed: look.seed });
      const img = rasterizeDesign(look.palette, design, 512);
      const file = path.join(root, 'Sprites', `${b.sprite}.png`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, encodePng({ width: img.width, height: img.height, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) }));
    }
    for (const s of bundle['sprites'] as string[]) {
      const found = resolveSpriteFile(this.repo, `${s}.png`);
      if (!found) continue;
      const file = path.join(root, 'Sprites', `${s}.png`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, fs.readFileSync(found.filePath));
    }
    const out = path.join(root, 'placeables.json');
    fs.writeFileSync(out, JSON.stringify({ ...bundle, errors: undefined }, null, 2) + '\n', 'utf8');
    return { path: out, count: (bundle['placeables'] as any[]).length, baked: (bundle['bake'] as any[]).length, sprites: (bundle['sprites'] as any[]).length };
  }
}
