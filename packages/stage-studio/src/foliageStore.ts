import fs from 'node:fs';
import path from 'node:path';
import { saveCampaignFile } from '../../../shared/src/loader.ts';
import { DataRepository } from '../../../shared/src/repository.ts';
import type { DataScope, FoliageConfig } from '../../../shared/src/schemas.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

function isPlainObject(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Deep-merges a playground foliage override onto master:
 *  - objects merge key by key (biomes / epochLooks / bands can be partially overridden);
 *  - arrays are replaced wholesale (a band's cutout list is edited as one unit);
 *  - top-level `cutouts` merge by id (playground entries replace or extend master ones).
 */
export function mergeFoliage(master: FoliageConfig, overlay: Partial<FoliageConfig>): FoliageConfig {
  function merge(base: any, over: any): any {
    if (over === undefined) return structuredClone(base);
    if (!isPlainObject(base) || !isPlainObject(over)) return structuredClone(over);
    const out: Record<string, any> = structuredClone(base);
    for (const [k, v] of Object.entries(over)) out[k] = merge(base[k], v);
    return out;
  }
  const { cutouts: overCutouts, ...rest } = overlay;
  const merged = merge(master, rest) as FoliageConfig;
  if (Array.isArray(overCutouts)) {
    const byId = new Map(master.cutouts.map((c) => [c.id, structuredClone(c)]));
    for (const c of overCutouts) byId.set(c.id, structuredClone(c));
    merged.cutouts = Array.from(byId.values());
  }
  return merged;
}

/**
 * Scope-aware reader/writer for `foliage.json` backed by `DataRepository`.
 * Master lives in `data/master/BaseCampaign/foliage.json`; Stage Studio edits go to
 * `data/playground/stage/foliage.json` and are layered on top when loading the merged scope.
 */
export class FoliageStore {
  private readonly repo: DataRepository;

  constructor(repoRoot = process.cwd()) {
    this.repo = new DataRepository(repoRoot);
  }

  public getMasterFoliagePath(): string {
    return path.join(this.repo.masterCampaignDir, 'foliage.json');
  }

  public getPlaygroundFoliagePath(): string {
    return path.join(this.repo.playgroundDir, 'stage', 'foliage.json');
  }

  public hasPlayground(): boolean {
    return fs.existsSync(this.getPlaygroundFoliagePath());
  }

  public load(scope: DataScope = 'master'): FoliageConfig {
    const masterRaw = fs.readFileSync(this.getMasterFoliagePath(), 'utf8');
    const master = JSON.parse(masterRaw) as FoliageConfig;
    if (scope === 'master') {
      return master;
    }
    const pgPath = this.getPlaygroundFoliagePath();
    if (!fs.existsSync(pgPath)) {
      return master;
    }
    const overlay = JSON.parse(fs.readFileSync(pgPath, 'utf8')) as Partial<FoliageConfig>;
    return mergeFoliage(master, overlay);
  }

  /** Path a save to `target` will write (lets the server mute its own hot-reload event). */
  public pathFor(target: 'master' | 'playground'): string {
    return target === 'master' ? this.getMasterFoliagePath() : this.getPlaygroundFoliagePath();
  }

  public save(config: FoliageConfig, target: 'master' | 'playground' = 'playground'): string {
    if (target === 'master') {
      return saveCampaignFile(this.repo.masterCampaignDir, 'foliage.json', config);
    }
    return saveCampaignFile(path.join(this.repo.playgroundDir, 'stage'), 'foliage.json', config);
  }
}
