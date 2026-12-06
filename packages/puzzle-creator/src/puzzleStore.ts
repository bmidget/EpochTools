import fs from 'node:fs';
import path from 'node:path';
import { saveCampaignFile } from '../../../shared/src/loader.ts';
import { DataRepository, mergePuzzleFiles } from '../../../shared/src/repository.ts';
import type {
  CampaignBundle,
  DataScope,
  FoliageConfig,
  InteractableDefinition,
  PrefabDefinition,
  PrefabsFile,
  PuzzleAnimationDefinition,
  PuzzleDefinition,
  PuzzlesFile,
  SitesFile,
} from '../../../shared/src/schemas.ts';
import { resolveSpriteFile } from '../../../shared/src/sprites.ts';
import { FoliageStore } from '../../stage-studio/src/foliageStore.ts';
import { setPieceTypes } from '../../stage-studio/src/stageEngine.ts';
import type { PuzzleContext } from './puzzleEngine.ts';

/**
 * Scope-aware reader/writer for `puzzles.json`.
 * Master: `data/master/BaseCampaign/puzzles.json` (exported to Unity).
 * Playground: `data/playground/puzzles/puzzles.json` — Puzzle Builder saves land here and are
 * layered over master by id when loading the merged scope.
 */

const EMPTY_FILE: PuzzlesFile = { abilities: [], puzzles: [] };

function readJson<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${(err as Error).message}`);
  }
}

function stripOrigin<T extends { origin?: unknown }>(x: T): T {
  const copy = { ...x };
  delete copy.origin;
  return copy;
}

/** What the generator knows about a place a puzzle could go (a monument stage, a cave, a house, an overworld spot). */
export interface PuzzleHost {
  id: string;
  name: string;
  /** Site kind: overworld | cave | house | monument. */
  kind: string;
  width?: number;
  depth?: number;
  ceiling?: number | null;
  biomeId: string;
  archetype?: string;
  backdropType?: string;
  isSafeHaven?: boolean;
  stageSize?: { width: number; depth: number };
  elevationLevels?: number[];
  setPieces: Array<Record<string, unknown>>;
}

export class PuzzleStore {
  public readonly repo: DataRepository;
  private readonly foliage: FoliageStore;

  constructor(repoRoot = process.cwd()) {
    this.repo = new DataRepository(repoRoot);
    this.foliage = new FoliageStore(repoRoot);
  }

  public masterPath(): string {
    return path.join(this.repo.masterCampaignDir, 'puzzles.json');
  }

  public playgroundPath(): string {
    return path.join(this.repo.playgroundDir, 'puzzles', 'puzzles.json');
  }

  public readMaster(): PuzzlesFile {
    return readJson<PuzzlesFile>(this.masterPath(), EMPTY_FILE);
  }

  public readPlayground(): Partial<PuzzlesFile> {
    return readJson<Partial<PuzzlesFile>>(this.playgroundPath(), {});
  }

  /** master = master file as-is; merged = playground layered over master, entries tagged with origin. */
  public load(scope: DataScope = 'merged'): PuzzlesFile {
    const master = this.readMaster();
    if (scope === 'master') return master;
    return mergePuzzleFiles(master, this.readPlayground()) ?? { ...EMPTY_FILE };
  }

  public prefabsMasterPath(): string {
    return path.join(this.repo.masterCampaignDir, 'prefabs.json');
  }

  public prefabsPlaygroundPath(): string {
    return path.join(this.repo.playgroundDir, 'puzzles', 'prefabs.json');
  }

  /** Production prefabs + animations: master, with playground edits layered on by id (tagged origin). */
  public loadPrefabs(scope: DataScope = 'merged'): PrefabsFile {
    const master = readJson<PrefabsFile>(this.prefabsMasterPath(), { prefabs: [], animations: [] });
    if (scope === 'master') return master;
    const pg = readJson<Partial<PrefabsFile>>(this.prefabsPlaygroundPath(), {});
    const merge = <T extends { id: string; origin?: unknown }>(a: T[], b: T[]): T[] => {
      const m = new Map<string, T>();
      for (const x of a) m.set(x.id, { ...x, origin: 'master' });
      for (const x of b) m.set(x.id, { ...x, origin: 'playground' });
      return Array.from(m.values());
    };
    return { prefabs: merge(master.prefabs ?? [], pg.prefabs ?? []), animations: merge(master.animations ?? [], pg.animations ?? []) };
  }

  /** Saves one prefab (or animation, kind = 'animation') definition to the playground file. */
  public savePrefab(def: PrefabDefinition | PuzzleAnimationDefinition, kind: 'prefab' | 'animation' = 'prefab'): string {
    const current = readJson<Partial<PrefabsFile>>(this.prefabsPlaygroundPath(), {});
    const key = kind === 'animation' ? 'animations' : 'prefabs';
    const list = ((current[key] ?? []) as Array<{ id: string }>).filter((x) => x.id !== def.id);
    list.push(stripOrigin(def));
    return saveCampaignFile(path.dirname(this.prefabsPlaygroundPath()), 'prefabs.json', {
      prefabs: current.prefabs ?? [], animations: current.animations ?? [], [key]: list,
    });
  }

  public loadSites(): SitesFile {
    return readJson<SitesFile>(path.join(this.repo.masterCampaignDir, 'sites.json'), { siteKinds: [], examples: [] });
  }

  public playgroundPuzzleIds(): string[] {
    return (this.readPlayground().puzzles ?? []).map((p) => p.id);
  }

  /** Saves (adds or replaces) one puzzle in the playground file. */
  public savePuzzle(puzzle: PuzzleDefinition): string {
    const current = this.readPlayground();
    const list = (current.puzzles ?? []).filter((p) => p.id !== puzzle.id);
    list.push(stripOrigin(puzzle));
    return saveCampaignFile(path.dirname(this.playgroundPath()), 'puzzles.json', {
      ...current,
      abilities: current.abilities ?? [],
      puzzles: list,
    });
  }

  /** Drops a playground puzzle (reverting to master if master has it). Returns false when absent. */
  public removePuzzle(id: string): boolean {
    const current = this.readPlayground();
    const list = current.puzzles ?? [];
    const kept = list.filter((p) => p.id !== id);
    if (kept.length === list.length) return false;
    saveCampaignFile(path.dirname(this.playgroundPath()), 'puzzles.json', { ...current, abilities: current.abilities ?? [], puzzles: kept });
    return true;
  }

  /** Items, epochs, biomes, hosts and vocabularies the builder and validator need. */
  public context(scope: DataScope = 'merged'): {
    bundle: CampaignBundle;
    file: PuzzlesFile;
    validatorContext: PuzzleContext;
    items: Array<{ id: string; name: string; keyTag: string; sprite: string | null; origin: string }>;
    hosts: PuzzleHost[];
  } {
    const bundle = this.repo.loadScope(scope);
    const file = this.load(scope);
    const itemKeyTags: Record<string, string[]> = {};
    const items = bundle.items.items.map((i) => {
      if (i.overworldKeyTag) (itemKeyTags[i.overworldKeyTag] ??= []).push(i.name);
      const rel = `Items/${i.id}/front.png`;
      return {
        id: i.id,
        name: i.name,
        keyTag: i.overworldKeyTag,
        sprite: resolveSpriteFile(this.repo, rel) ? rel : null,
        origin: i.origin ?? 'master',
      };
    });
    let foliage: FoliageConfig | null = null;
    try {
      foliage = this.foliage.load(scope);
    } catch {
      foliage = null;
    }
    const monuments: PuzzleHost[] = bundle.interactables.interactables.map((m: InteractableDefinition) => ({
      id: m.id,
      name: m.displayName || m.name || m.id,
      kind: 'monument',
      ...(m.stageSize ? { width: m.stageSize.width, depth: m.stageSize.depth } : {}),
      biomeId: m.biomeId,
      ...(m.archetype !== undefined ? { archetype: m.archetype } : {}),
      ...(m.backdropType !== undefined ? { backdropType: m.backdropType } : {}),
      ...(m.isSafeHaven !== undefined ? { isSafeHaven: m.isSafeHaven } : {}),
      ...(m.stageSize ? { stageSize: m.stageSize } : {}),
      ...(m.elevationLevels ? { elevationLevels: m.elevationLevels } : {}),
      setPieces: ((foliage?.biomes?.[m.biomeId]?.setPieces ?? []) as unknown as Array<Record<string, unknown>>),
    }));
    // Example caves / houses / overworld spots (real ones come from the game's world generator).
    const sites = this.loadSites();
    const hosts: PuzzleHost[] = monuments.concat(sites.examples.map((e) => ({
      id: e.id, name: e.name, kind: e.kind, width: e.width, depth: e.depth, biomeId: e.biomeId,
      ...(e.ceiling !== undefined ? { ceiling: e.ceiling } : {}), setPieces: [],
    })));
    return {
      bundle,
      file,
      items,
      hosts,
      validatorContext: {
        abilities: file.abilities,
        itemKeyTags,
        epochIds: [...bundle.epochs.epochs].sort((a, b) => a.order - b.order).map((e) => e.id),
        biomeIds: bundle.epochs.biomes.map((b) => b.id),
        setPieceTypes: setPieceTypes(),
        ...(file.levelHeight !== undefined ? { levelHeight: file.levelHeight } : {}),
      },
    };
  }
}
