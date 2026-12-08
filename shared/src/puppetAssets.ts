import fs from 'node:fs';
import path from 'node:path';
import type { DataRepository } from './repository.ts';
import type {
  AnimationClip,
  AnimationSetFile,
  ClipsFile,
  DataScope,
  FaceSetDefinition,
  FaceSetsFile,
  GarmentDefinition,
  PropDefinition,
  PropsFile,
  WardrobeFile,
} from './schemas.ts';

/**
 * Puppet asset library (docs/puppets/README.md): wardrobe garments, animation clips, the
 * animation-set definition, face feature sets and props. Master files live under
 * `data/master/Sprites/…`; the studio writes only to `data/playground/sprites/…`. In the merged
 * scope playground entries override master entries with the same id (like every other record).
 */

export const ASSET_FILES = {
  wardrobe: 'Wardrobe/wardrobe.json',
  clips: 'Animations/clips.json',
  animationSet: 'Animations/animation_set.json',
  faceSets: 'FaceParts/face_sets.json',
  props: 'Props/props.json',
} as const;

export interface HeldPreviewItem {
  id: string;
  name: string;
  grip?: string;
  held: unknown;
  origin?: 'master' | 'playground';
}

export interface PuppetAssets {
  wardrobe: GarmentDefinition[];
  clips: AnimationClip[];
  animationSet: AnimationSetFile;
  faceSets: FaceSetDefinition[];
  props: PropDefinition[];
  /** Reference held items for previews (props.json `items`). */
  heldItems: HeldPreviewItem[];
}

function readJson<T>(file: string, fallback: T): T {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch (err) {
    throw new Error(`Invalid JSON in ${file}: ${(err as Error).message}`);
  }
}

function merge<T extends { id: string; origin?: string }>(master: T[], playground: T[]): T[] {
  const map = new Map<string, T>();
  for (const m of master) map.set(m.id, { ...m, origin: 'master' });
  for (const p of playground) map.set(p.id, { ...p, origin: 'playground' });
  return [...map.values()];
}

export function playgroundSpritesDir(repo: DataRepository): string {
  return path.join(repo.playgroundDir, 'sprites');
}

export function loadPuppetAssets(repo: DataRepository, scope: DataScope = 'merged'): PuppetAssets {
  const m = (rel: string) => path.join(repo.masterSpritesDir, rel);
  const pg = (rel: string) => path.join(playgroundSpritesDir(repo), rel);
  const usePg = scope === 'merged';
  const list = <T extends { id: string }>(rel: string, key: string): T[] => {
    const master = readJson<Record<string, T[]>>(m(rel), {})[key] ?? [];
    const play = usePg ? (readJson<Record<string, T[]>>(pg(rel), {})[key] ?? []) : [];
    return merge(master, play);
  };
  const propsFile = readJson<PropsFile & { items?: HeldPreviewItem[] }>(m(ASSET_FILES.props), { props: [] });
  // held item profiles (grip point, axis, layer …): playground edits override master ones by id
  const pgItems = usePg ? (readJson<{ items?: HeldPreviewItem[] }>(pg(ASSET_FILES.props), {}).items ?? []) : [];
  return {
    wardrobe: list<GarmentDefinition>(ASSET_FILES.wardrobe, 'garments'),
    clips: list<AnimationClip>(ASSET_FILES.clips, 'clips'),
    animationSet: readJson<AnimationSetFile>(m(ASSET_FILES.animationSet), { version: 1, slots: [] }),
    faceSets: list<FaceSetDefinition>(ASSET_FILES.faceSets, 'sets'),
    props: propsFile.props ?? [],
    heldItems: merge(propsFile.items ?? [], pgItems) as HeldPreviewItem[],
  };
}

function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function upsert<T extends { id: string; origin?: string }>(file: string, key: string, record: T): void {
  const doc = readJson<Record<string, T[]>>(file, {});
  const list = (doc[key] ?? []).filter((r) => r.id !== record.id);
  const { origin: _o, ...clean } = record;
  list.push(clean as T);
  list.sort((a, b) => a.id.localeCompare(b.id));
  writeJson(file, { ...doc, [key]: list });
}

function remove(file: string, key: string, id: string): boolean {
  const doc = readJson<Record<string, Array<{ id: string }>>>(file, {});
  const before = doc[key] ?? [];
  const after = before.filter((r) => r.id !== id);
  if (after.length === before.length) return false;
  writeJson(file, { ...doc, [key]: after });
  return true;
}

/** Saves a clip to the playground (a master clip with the same id is overridden, never edited). */
export function savePlaygroundClip(repo: DataRepository, clip: AnimationClip): string {
  const file = path.join(playgroundSpritesDir(repo), ASSET_FILES.clips);
  upsert(file, 'clips', clip);
  return file;
}

export function deletePlaygroundClip(repo: DataRepository, id: string): boolean {
  return remove(path.join(playgroundSpritesDir(repo), ASSET_FILES.clips), 'clips', id);
}

/** Saves a garment definition (its sprites are written by the caller under `spriteRoot`). */
export function savePlaygroundGarment(repo: DataRepository, garment: GarmentDefinition): string {
  const file = path.join(playgroundSpritesDir(repo), ASSET_FILES.wardrobe);
  upsert(file, 'garments', garment);
  return file;
}

/**
 * Saves a held item profile (grip point, axis, angle, layer — props.json `items`) to the
 * playground; the merged scope then uses it instead of the master one with the same id.
 */
export function savePlaygroundHeldItem(repo: DataRepository, item: HeldPreviewItem): string {
  const file = path.join(playgroundSpritesDir(repo), ASSET_FILES.props);
  upsert(file, 'items', item);
  return file;
}

export function savePlaygroundFaceSet(repo: DataRepository, set: FaceSetDefinition): string {
  const file = path.join(playgroundSpritesDir(repo), ASSET_FILES.faceSets);
  upsert(file, 'sets', set);
  return file;
}

/**
 * Resolves the puppet the game should use for an id: a puppet declaring `replaces: id` wins over
 * the puppet with that id (docs/puppets/format.md — replacing master puppets).
 */
export function resolvePuppetId<T extends { id: string; replaces?: string }>(puppets: T[], id: string): T | null {
  return puppets.find((p) => p.replaces === id) ?? puppets.find((p) => p.id === id) ?? null;
}
