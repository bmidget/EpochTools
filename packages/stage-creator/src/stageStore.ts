import fs from 'node:fs';
import path from 'node:path';
import { DataRepository } from '../../../shared/src/repository.ts';
import type { StageDefinition, StageDefinitionsFile } from '../../../shared/src/schemas.ts';
import { normalizeTown, townCatalogueUsage, townSummary, validateTown } from './townModel.ts';
import {
  generateCave,
  validateCaveScenario,
  buildStageExport,
  catalogueUsage,
  monumentDiff,
  monumentRecord,
  stageFromMonument,
  validatePrefab,
  formatStageJson,
  isSlug,
  normalizeStage,
  stageSummary,
  tidyStage,
  validateDefinitions,
  validateStage,
  type StageIssue,
} from './stageModel.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A store operation failed in a way the caller should report with an HTTP status. */
export class StageStoreError extends Error {
  public readonly status: number;
  public readonly issues: StageIssue[];

  constructor(message: string, status = 400, issues: StageIssue[] = []) {
    super(message);
    this.name = 'StageStoreError';
    this.status = status;
    this.issues = issues;
  }
}

/** Reference lists stage validation checks against (read from the master campaign). */
export interface StageRefs {
  biomes: Array<{ id: string; name?: string }>;
  epochs: Array<{ id: string; name?: string }>;
  factions: Array<{ id: string; name?: string }>;
  events: Array<{ id: string; name?: string }>;
  cards: Array<{ id: string; name?: string }>;
  /** NPCs from towns.json. */
  npcs: Array<{ id: string; name?: string }>;
  /** The published monuments.json records. */
  monuments: Array<Record<string, any>>;
  /** monumentId → id of the stage that defines it. */
  monumentOwners: Record<string, string>;
  /** Monument ids that the narrative playground overrides with its own copy (hiding the published record there). */
  playgroundMonumentOverrides: string[];
  /** Every stage: id, name, kind (for entrance / door links). */
  stages: Array<{ id: string; name?: string; kind?: string }>;
  /** Town layouts (2D): id, name. */
  townLayouts: Array<{ id: string; name?: string }>;
  /** Towns from towns.json. */
  towns: Array<{ id: string; name?: string }>;
}

function readJson<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${(err as Error).message}`);
  }
}

function idName(list: unknown): Array<{ id: string; name?: string }> {
  if (!Array.isArray(list)) return [];
  return list
    .filter((x) => x && typeof x === 'object' && typeof (x as any).id === 'string')
    .map((x: any) => ({ id: x.id, name: x.displayName || x.name || x.title || x.id }));
}

/**
 * One JSON file per stage under `data/master/BaseCampaign/stages/`, plus the shared catalogue
 * `data/master/BaseCampaign/stage-definitions.json`. Drafts and production stages live side by side;
 * `status` gates what the world-builder export ships.
 */
export class StageStore {
  public readonly campaignDir: string;
  public readonly stagesDir: string;
  public readonly definitionsPath: string;

  constructor(repoRoot = process.cwd()) {
    const repo = new DataRepository(repoRoot);
    this.campaignDir = repo.masterCampaignDir;
    this.stagesDir = path.join(this.campaignDir, 'stages');
    this.definitionsPath = path.join(this.campaignDir, 'stage-definitions.json');
  }

  // ------------------------------------------------------------------ catalogue & references

  public loadDefinitions(): StageDefinitionsFile {
    if (!fs.existsSync(this.definitionsPath)) {
      throw new StageStoreError(`Missing ${this.definitionsPath}`, 500);
    }
    return readJson<StageDefinitionsFile>(this.definitionsPath, {} as StageDefinitionsFile);
  }

  /**
   * Saves the catalogue. Refuses (409) to drop entries that stages (or town layouts) still use unless `force`; reports the
   * stages whose error count the change increases (`impact`) without blocking.
   */
  public saveDefinitions(defs: StageDefinitionsFile, opts: { force?: boolean } = {}): { path: string; impact: Array<Record<string, any>> } {
    const validation = validateDefinitions(defs);
    if (!validation.valid) {
      throw new StageStoreError(`stage-definitions.json has ${validation.errors.length} error(s)`, 422, validation.errors);
    }
    const stages = this.loadAll();
    const usage = this.usage();
    const keyOf: Record<string, string> = { specialObjects: 'key' };
    const missing: StageIssue[] = [];
    for (const group of Object.keys(usage)) {
      const list: any[] = Array.isArray((defs as any)[group]) ? (defs as any)[group] : [];
      const have = new Set(list.map((d) => d && d[keyOf[group] ?? 'id']));
      const used = usage[group] ?? {};
      for (const id of Object.keys(used)) {
        if (!have.has(id)) {
          missing.push({ path: `${group}.${id}`, message: `${group} "${id}" is still used by ${(used[id] ?? []).join(', ')}`, severity: 'error' });
        }
      }
    }
    if (missing.length && !opts.force) {
      throw new StageStoreError(`Cannot remove ${missing.length} catalogue entr${missing.length === 1 ? 'y' : 'ies'} that stages or towns still use`, 409, missing);
    }
    const before = this.loadDefinitions();
    const refs = this.loadRefs();
    const impact: Array<Record<string, any>> = [];
    for (const stage of stages) {
      const a = validateStage(stage, before, refs).errors.length;
      const b = validateStage(stage, defs, refs);
      if (b.errors.length > a) impact.push({ id: stage.id, errorsBefore: a, errorsAfter: b.errors.length, firstError: b.errors[0]?.message ?? '' });
    }
    fs.writeFileSync(this.definitionsPath, formatStageJson(defs), 'utf8');
    return { path: this.definitionsPath, impact };
  }

  /** Which stages (and prefabs as `prefab:<id>`, town layouts as `town:<id>`) use each catalogue entry. */
  public usage(): Record<string, Record<string, string[]>> {
    const usage = catalogueUsage([...this.loadAll(), ...this.prefabPseudoStages()]);
    const towns = townCatalogueUsage(this.townIds().map((id) => {
      try {
        return this.loadTown(id);
      } catch {
        return null;
      }
    }));
    for (const group of Object.keys(towns)) {
      const into = usage[group] || (usage[group] = {});
      for (const id of Object.keys(towns[group])) into[id] = [...(into[id] || []), ...towns[group][id]];
    }
    return usage;
  }

  private prefabPseudoStages(): any[] {
    return this.loadPrefabs().filter((p) => p && p['clip']).map((p) => ({ ...p['clip'], id: `prefab:${p['id']}` }));
  }

  /** Every stage that loads (unreadable files are skipped). */
  public loadAll(): StageDefinition[] {
    const out: StageDefinition[] = [];
    for (const id of this.ids()) {
      try {
        out.push(this.load(id));
      } catch {
        // listed with loadError by list()
      }
    }
    return out;
  }

  public loadRefs(): StageRefs {
    const dir = this.campaignDir;
    const epochs = readJson<any>(path.join(dir, 'epochs.json'), {});
    const factions = readJson<any>(path.join(dir, 'factions.json'), {});
    const events = readJson<any>(path.join(dir, 'events.json'), {});
    const cards = readJson<any>(path.join(dir, 'cards.json'), {});
    const towns = readJson<any>(path.join(dir, 'towns.json'), {});
    const npcs = (Array.isArray(towns.towns) ? towns.towns : []).flatMap((t: any) => (Array.isArray(t.npcs) ? t.npcs : []));
    const monumentOwners: Record<string, string> = {};
    const all = this.loadAll();
    for (const st of all) if (st.isMonument && st.monumentId && !monumentOwners[st.monumentId]) monumentOwners[st.monumentId] = st.id;
    return {
      biomes: idName(epochs.biomes),
      epochs: idName(epochs.epochs),
      factions: idName(factions.factions),
      events: idName(events.events),
      cards: idName(cards.cards),
      npcs: idName(npcs),
      monuments: this.loadMonumentRecords(),
      monumentOwners,
      playgroundMonumentOverrides: this.playgroundMonumentOverrides(),
      stages: all.map((st: any) => ({ id: st.id, name: st.name, kind: st.kind || 'area' })),
      townLayouts: this.townLayoutSummaries(),
      towns: idName(towns.towns),
    };
  }

  // ------------------------------------------------------------------ cave scenarios

  public get caveScenariosPath(): string {
    return path.join(this.campaignDir, 'cave-scenarios.json');
  }

  public loadCaveScenarios(): Array<Record<string, any>> {
    const file = readJson<any>(this.caveScenariosPath, { scenarios: [] });
    return Array.isArray(file.scenarios) ? file.scenarios : [];
  }

  /** A new cave stage generated from a cave scenario (chamber prefabs come from the prefab library). */
  public generateCaveStage(scenarioId: string, seed: string, id: string, name?: string): { stage: StageDefinition; report: any; attempts: number } {
    const sc = this.loadCaveScenarios().find((x) => x['id'] === scenarioId);
    if (!sc) throw new StageStoreError(`Unknown cave scenario "${scenarioId}"`, 400);
    const defs = this.loadDefinitions();
    const v = validateCaveScenario(sc, defs);
    if (!v.valid) throw new StageStoreError(`Cave scenario "${scenarioId}" is invalid`, 422, v.errors);
    const res = generateCave(sc, defs, seed, { id, name: name || sc['name'], prefabs: this.loadPrefabs(), refs: this.loadRefs() });
    return { stage: res.stage as StageDefinition, report: res.report, attempts: res.attempts };
  }

  /** Town layout summaries (filled in by the town store; empty when there are none). */
  public townLayoutSummaries(): Array<{ id: string; name?: string }> {
    const dir = path.join(this.campaignDir, 'towns');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => {
      try {
        const t = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        return { id: t.id || f.slice(0, -5), name: t.name };
      } catch {
        return { id: f.slice(0, -5) };
      }
    });
  }

  // ------------------------------------------------------------------ monuments (stages are the source of truth)

  public get monumentsPath(): string {
    return path.join(this.campaignDir, 'monuments.json');
  }

  public loadMonumentRecords(): Array<Record<string, any>> {
    const file = readJson<any>(this.monumentsPath, { monuments: [] });
    return (Array.isArray(file.monuments) ? file.monuments : []).filter((m: any) => m && typeof m.id === 'string');
  }

  /**
   * Writes a monument stage's record into monuments.json (replacing the record with the same id, keeping the
   * file order; new monuments are appended). When the stage was published before under another id
   * (`publishedMonumentId`), the old record is renamed in place and every exact reference to the old id in
   * the other campaign files (master and playground) is rewritten. Other monuments are untouched.
   */
  public publishMonument(stage: StageDefinition): {
    path: string; action: 'added' | 'updated' | 'unchanged' | 'renamed'; changed: string[]; renamedFrom?: string; references?: Array<{ file: string; count: number }>;
  } {
    const defs = this.loadDefinitions();
    const file = readJson<any>(this.monumentsPath, { monuments: [] });
    const list: any[] = Array.isArray(file.monuments) ? file.monuments : [];
    const record = monumentRecord(stage, defs);
    const prev = stage.publishedMonumentId;
    const iNew = list.findIndex((m) => m && m.id === record.id);
    const iOld = prev && prev !== record.id ? list.findIndex((m) => m && m.id === prev) : -1;
    if (iOld >= 0) {
      if (iNew >= 0) {
        throw new StageStoreError(`Cannot rename monument "${prev}" to "${record.id}": monuments.json already has "${record.id}"`, 409);
      }
      const changed = monumentDiff(record, list[iOld]);
      list[iOld] = record;
      fs.writeFileSync(this.monumentsPath, formatStageJson({ ...file, monuments: list }), 'utf8');
      const references = this.renameReferences(prev!, record.id, false);
      return { path: this.monumentsPath, action: 'renamed', changed, renamedFrom: prev!, references };
    }
    let action: 'added' | 'updated' | 'unchanged';
    let changed: string[] = [];
    if (iNew < 0) {
      list.push(record);
      action = 'added';
      changed = Object.keys(record);
    } else {
      changed = monumentDiff(record, list[iNew]);
      action = changed.length ? 'updated' : 'unchanged';
      list[iNew] = record;
    }
    if (action !== 'unchanged') fs.writeFileSync(this.monumentsPath, formatStageJson({ ...file, monuments: list }), 'utf8');
    return { path: this.monumentsPath, action, changed };
  }

  /** Campaign JSON files that may refer to monuments: master (except Stage Creator files) and playground. */
  private referenceFiles(): string[] {
    const out: string[] = [];
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) {
          if (full === this.stagesDir || name === 'Sprites') continue;
          walk(full);
        } else if (name.endsWith('.json') && full !== this.monumentsPath && full !== this.definitionsPath && full !== this.prefabsPath) {
          out.push(full);
        }
      }
    };
    walk(this.campaignDir);
    walk(path.join(path.dirname(path.dirname(this.campaignDir)), 'playground'));
    return out.sort();
  }

  /**
   * Exact references (the quoted id) to a monument id in other campaign files. With `write`, rewrites them to
   * `newId` — only the quoted id strings change, so file formatting is kept. Flags such as "old_id:rested"
   * are names, not references, and are left alone.
   */
  public renameReferences(oldId: string, newId: string, dryRun: boolean): Array<{ file: string; count: number }> {
    const needle = JSON.stringify(oldId);
    const repl = JSON.stringify(newId);
    const out: Array<{ file: string; count: number }> = [];
    for (const file of this.referenceFiles()) {
      const text = fs.readFileSync(file, 'utf8');
      const count = text.split(needle).length - 1;
      if (!count) continue;
      out.push({ file: path.relative(path.dirname(path.dirname(path.dirname(this.campaignDir))), file), count });
      if (!dryRun) fs.writeFileSync(file, text.split(needle).join(repl), 'utf8');
    }
    return out;
  }

  private get playgroundMonumentsPath(): string {
    return path.join(path.dirname(path.dirname(this.campaignDir)), 'playground', 'scenarios', 'monuments.json');
  }

  /** Monument ids that have a copy in the narrative playground (data/playground/scenarios/monuments.json). */
  public playgroundMonumentOverrides(): string[] {
    const pg = readJson<any>(this.playgroundMonumentsPath, {});
    const ids = new Set<string>();
    for (const key of ['monuments', 'interactables']) for (const m of Array.isArray(pg[key]) ? pg[key] : []) if (m && typeof m.id === 'string') ids.add(m.id);
    const published = new Set(this.loadMonumentRecords().map((m) => m['id']));
    return [...ids].filter((id) => published.has(id)).sort();
  }

  /** Removes the narrative playground's copy of a monument so the published record shows everywhere. */
  public removePlaygroundMonumentOverride(id: string): boolean {
    const file = this.playgroundMonumentsPath;
    const pg = readJson<any>(file, null);
    if (!pg) return false;
    let removed = false;
    for (const key of ['monuments', 'interactables']) {
      if (!Array.isArray(pg[key])) continue;
      const next = pg[key].filter((m: any) => !(m && m.id === id));
      if (next.length !== pg[key].length) removed = true;
      pg[key] = next;
    }
    if (removed) fs.writeFileSync(file, `${JSON.stringify(pg, null, 2)}\n`, 'utf8');
    return removed;
  }

  /** Every monument (published records and monument stages) with its sync state. */
  public monumentOverview(): Array<Record<string, any>> {
    const defs = this.loadDefinitions();
    const records = this.loadMonumentRecords();
    const stages = this.loadAll().filter((s) => s.isMonument && s.monumentId);
    const out: Array<Record<string, any>> = [];
    for (const r of records) {
      const st = stages.find((s) => s.monumentId === r['id']);
      const diff = st ? monumentDiff(monumentRecord(st, defs), r) : [];
      out.push({
        id: r['id'], name: r['displayName'] || r['name'] || r['id'], recordExists: true, stageId: st ? st.id : null, stageStatus: st ? st.status : null,
        playgroundOverride: this.playgroundMonumentOverrides().includes(r['id']),
        sync: !st ? 'no_stage' : diff.length ? 'pending' : 'in_sync', differs: diff,
      });
    }
    for (const st of stages) {
      if (records.some((r) => r['id'] === st.monumentId)) continue;
      out.push({ id: st.monumentId, name: st.name, recordExists: false, stageId: st.id, stageStatus: st.status, sync: 'new', differs: [] });
    }
    return out;
  }

  /** Creates draft stages for published monuments that have no stage yet. Returns the created stage ids. */
  public importMonuments(ids?: string[]): string[] {
    const defs = this.loadDefinitions();
    const created: string[] = [];
    for (const row of this.monumentOverview()) {
      if (row['sync'] !== 'no_stage' || (ids && !ids.includes(row['id']))) continue;
      const record = this.loadMonumentRecords().find((r) => r['id'] === row['id']);
      if (!record) continue;
      let id = row['id'] as string;
      if (this.exists(id)) id = `${id}_stage`;
      let n = 2;
      while (this.exists(id)) id = `${row['id']}_stage_${n++}`;
      this.save(stageFromMonument(record, defs, { id }) as StageDefinition);
      created.push(id);
    }
    return created;
  }

  // ------------------------------------------------------------------ prefabs

  public get prefabsPath(): string {
    return path.join(this.campaignDir, 'stage-prefabs.json');
  }

  public loadPrefabs(): Array<Record<string, any>> {
    const file = readJson<any>(this.prefabsPath, { prefabs: [] });
    return Array.isArray(file.prefabs) ? file.prefabs : [];
  }

  public savePrefab(prefab: Record<string, any>): string {
    const v = validatePrefab(prefab, this.loadDefinitions());
    if (!v.valid) throw new StageStoreError(`Prefab has ${v.errors.length} error(s)`, 422, v.errors);
    const list = this.loadPrefabs().filter((p) => p['id'] !== prefab['id']);
    list.push(prefab);
    list.sort((a, b) => String(a['name']).localeCompare(String(b['name'])));
    fs.writeFileSync(this.prefabsPath, formatStageJson({ schemaVersion: 1, prefabs: list }), 'utf8');
    return this.prefabsPath;
  }

  public deletePrefab(id: string): boolean {
    const list = this.loadPrefabs();
    const next = list.filter((p) => p['id'] !== id);
    if (next.length === list.length) return false;
    fs.writeFileSync(this.prefabsPath, formatStageJson({ schemaVersion: 1, prefabs: next }), 'utf8');
    return true;
  }

  // ------------------------------------------------------------------ stages

  public pathFor(id: string): string {
    if (!isSlug(id)) throw new StageStoreError(`Invalid stage id "${id}" (lowercase letters, digits and _ only)`, 400);
    return path.join(this.stagesDir, `${id}.json`);
  }

  public exists(id: string): boolean {
    return fs.existsSync(this.pathFor(id));
  }

  public ids(): string[] {
    if (!fs.existsSync(this.stagesDir)) return [];
    return fs
      .readdirSync(this.stagesDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -5))
      .filter((id) => isSlug(id))
      .sort();
  }

  public load(id: string): StageDefinition {
    const file = this.pathFor(id);
    if (!fs.existsSync(file)) throw new StageStoreError(`Stage "${id}" not found`, 404);
    let parsed: any;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      throw new StageStoreError(`Invalid JSON in ${file}: ${(err as Error).message}`, 500);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new StageStoreError(`${file} does not contain a stage object`, 500);
    }
    return normalizeStage(parsed) as StageDefinition;
  }

  /** Library listing: one summary per file (files that fail to parse are listed with `loadError`). */
  public list(): Array<Record<string, any>> {
    const defs = this.loadDefinitions();
    const refs = this.loadRefs();
    return this.ids().map((id) => {
      const mtime = new Date(fs.statSync(this.pathFor(id)).mtimeMs).toISOString();
      try {
        const stage = this.load(id);
        let monumentSync: string | null = null;
        if (stage.isMonument && stage.monumentId) {
          const rec = refs.monuments.find((m) => m['id'] === stage.monumentId);
          monumentSync = !rec ? 'new' : monumentDiff(monumentRecord(stage, defs), rec).length ? 'pending' : 'in_sync';
        }
        return { ...stageSummary(stage, validateStage(stage, defs, refs)), monumentSync, updatedAt: mtime };
      } catch (err) {
        return { id, name: id, status: 'draft', loadError: (err as Error).message, updatedAt: mtime, errorCount: 1, warningCount: 0 };
      }
    });
  }

  /** Writes a stage (normalised + tidied + compact-formatted). Validation / gating is the caller's job. */
  public save(stage: StageDefinition): string {
    const file = this.pathFor(stage.id);
    fs.mkdirSync(this.stagesDir, { recursive: true });
    const clean = tidyStage(normalizeStage(structuredClone(stage)));
    fs.writeFileSync(file, formatStageJson(clean), 'utf8');
    return file;
  }

  public delete(id: string): boolean {
    const file = this.pathFor(id);
    if (!fs.existsSync(file)) return false;
    fs.rmSync(file);
    return true;
  }

  // ------------------------------------------------------------------ town layouts (2D)

  public get townsDir(): string {
    return path.join(this.campaignDir, 'towns');
  }

  public townPath(id: string): string {
    if (!isSlug(id)) throw new StageStoreError(`Invalid town layout id "${id}" (lowercase letters, digits and _ only)`, 400);
    return path.join(this.townsDir, `${id}.json`);
  }

  public townIds(): string[] {
    if (!fs.existsSync(this.townsDir)) return [];
    return fs.readdirSync(this.townsDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((id) => isSlug(id)).sort();
  }

  public townExists(id: string): boolean {
    return fs.existsSync(this.townPath(id));
  }

  public loadTown(id: string): Record<string, any> {
    const file = this.townPath(id);
    if (!fs.existsSync(file)) throw new StageStoreError(`Town layout "${id}" not found`, 404);
    try {
      return normalizeTown(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (err) {
      throw new StageStoreError(`Invalid JSON in ${file}: ${(err as Error).message}`, 500);
    }
  }

  public saveTown(town: Record<string, any>): string {
    const file = this.townPath(town['id']);
    fs.mkdirSync(this.townsDir, { recursive: true });
    fs.writeFileSync(file, formatStageJson(normalizeTown(structuredClone(town))), 'utf8');
    return file;
  }

  public deleteTown(id: string): boolean {
    const file = this.townPath(id);
    if (!fs.existsSync(file)) return false;
    fs.rmSync(file);
    return true;
  }

  /** References for town validation: towns.json towns, biomes, stages (interiors), NPCs. */
  public townRefs(): Record<string, any> {
    const r = this.loadRefs();
    return { towns: r.towns, biomes: r.biomes, stages: r.stages, npcs: r.npcs };
  }

  public validateTownFull(town: unknown): any {
    return validateTown(town, this.loadDefinitions(), this.townRefs());
  }

  public listTowns(): Array<Record<string, any>> {
    const defs = this.loadDefinitions();
    const refs = this.townRefs();
    return this.townIds().map((id) => {
      try {
        const t = this.loadTown(id);
        return { ...townSummary(t, validateTown(t, defs, refs)), updatedAt: new Date(fs.statSync(this.townPath(id)).mtimeMs).toISOString() };
      } catch (err) {
        return { id, name: id, status: 'draft', loadError: (err as Error).message, errorCount: 1, warningCount: 0 };
      }
    });
  }

  // ------------------------------------------------------------------ export

  /**
   * The world-builder bundle: every production stage (re-validated) with its derived region graph.
   * Throws `StageStoreError` (422) listing the issues when any production stage has errors.
   */
  public buildExport(): Record<string, any> {
    const defs = this.loadDefinitions();
    const refs = this.loadRefs();
    const stages: StageDefinition[] = [];
    const blocking: StageIssue[] = [];
    for (const id of this.ids()) {
      const stage = this.load(id);
      if (stage.status !== 'production') continue;
      const v = validateStage(stage, defs, refs);
      for (const e of v.errors) blocking.push({ ...e, path: `${id}: ${e.path}` });
      stages.push(stage);
    }
    const towns: Array<Record<string, any>> = [];
    const townRefs = this.townRefs();
    for (const id of this.townIds()) {
      const t = this.loadTown(id);
      if (t['status'] !== 'production') continue;
      for (const e of validateTown(t, defs, townRefs).errors) blocking.push({ ...e, path: `town ${id}: ${e.path}` });
      towns.push(t);
    }
    if (blocking.length) {
      throw new StageStoreError(`Export blocked: ${blocking.length} error(s) in production stages / towns`, 422, blocking);
    }
    const bundle = buildStageExport(stages, defs);
    // which world object (Stage Studio → World Objects, world-objects.json) draws each special object
    const visuals = this.worldObjectVisuals();
    for (const so of bundle['specialObjects'] ?? []) {
      const v = visuals['specialObjects:' + so.key];
      if (v) so.visual = v;
    }
    return { ...bundle, towns };
  }

  /** `catalogue:key` → id of the default world object for it (master world-objects.json). */
  public worldObjectVisuals(): Record<string, string> {
    const file = readJson<any>(path.join(this.campaignDir, 'world-objects.json'), { objects: [] });
    const out: Record<string, string> = {};
    for (const o of Array.isArray(file.objects) ? file.objects : []) {
      for (const l of Array.isArray(o?.links) ? o.links : []) {
        const k = l?.catalogue + ':' + l?.key;
        if (l?.default && typeof o.id === 'string' && !out[k]) out[k] = o.id;
      }
    }
    return out;
  }

  public writeExport(targetDir: string): { path: string; stageCount: number; specialKeys: string[] } {
    const bundle = this.buildExport();
    fs.mkdirSync(targetDir, { recursive: true });
    const file = path.join(path.resolve(targetDir), 'stages.json');
    fs.writeFileSync(file, formatStageJson(bundle), 'utf8');
    return { path: file, stageCount: bundle['stages'].length, specialKeys: bundle['specialObjects'].map((s: any) => s.key) };
  }
}
