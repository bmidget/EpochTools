import fs from 'node:fs';
import path from 'node:path';
import { DataRepository } from '../../../shared/src/repository.ts';
import { foliagePreview, mirrorStage, rollNpcs, varyStage } from '../../stage-creator/src/stageModel.ts';
import { StageStore } from '../../stage-creator/src/stageStore.ts';
import { resolveSpriteFile } from '../../../shared/src/sprites.ts';
import { encodePng } from '../../puppet-maker/src/spriteImport/raster.ts';
import { resolvePlaceableLook } from '../../stage-studio/src/placeableModel.ts';
import { buildPlaceableDesign, placeablePalette } from '../../stage-studio/src/placeableShapes.ts';
import { PlaceableStore } from '../../stage-studio/src/placeableStore.ts';
import { rasterizeDesign } from '../../stage-studio/src/rasterDesign.ts';
import { generateWorld, resolveWorldRules, validateWorldRules, WORLD_GENERATOR_VERSION, worldRuleSpecs } from './worldGen.ts';
import { exportWorldPackage, WORLD_PACKAGE_FORMAT, WORLD_PACKAGE_VERSION, worldPackageDigest, worldRngVectors } from './worldPackage.ts';
import { auditWorldPlay } from './worldPlay.ts';

/** The seeds of the conformance vectors (world_conformance.json). */
export const WORLD_CONFORMANCE_SEEDS = ['LOOP_1', 'LOOP_2', 'LOOP_3', 'LOOP_4', 'LOOP_5', 'LOOP_6', 'LOOP_7', 'LOOP_8'];

/* eslint-disable @typescript-eslint/no-explicit-any */

export class WorldStoreError extends Error {
  public readonly status: number;
  public readonly details: unknown;

  constructor(message: string, status = 400, details: unknown = null) {
    super(message);
    this.name = 'WorldStoreError';
    this.status = status;
    this.details = details;
  }
}

function readJson<T>(file: string, fallback: T): T {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch (err) {
    throw new WorldStoreError(`Invalid JSON in ${file}: ${(err as Error).message}`, 500);
  }
}

/**
 * World generation data access: the rules (data/master/BaseCampaign/world-rules.json — the source of truth), the
 * generator's inputs from the campaign files, stage resolution through the Stage Creator's reference functions, seed
 * audits and saved worlds (data/playground/worlds/<seed>.json).
 */
export class WorldStore {
  public readonly repo: DataRepository;
  public readonly stages: StageStore;
  public readonly placeables: PlaceableStore;
  private readonly artCache = new Map<string, { contentType: string; body: Buffer }>();

  constructor(repoRoot = process.cwd()) {
    this.repo = new DataRepository(repoRoot);
    this.stages = new StageStore(repoRoot);
    this.placeables = new PlaceableStore(repoRoot);
  }

  public get rulesPath(): string {
    return path.join(this.repo.masterCampaignDir, 'world-rules.json');
  }

  public get worldsDir(): string {
    return path.join(this.repo.playgroundDir, 'worlds');
  }

  public loadRules(): any {
    return readJson<any>(this.rulesPath, {});
  }

  public rulesInfo(): any {
    const rules = this.loadRules();
    return { rules, resolved: resolveWorldRules(rules), specs: worldRuleSpecs(), problems: validateWorldRules(rules) };
  }

  public saveRules(rules: any): string {
    const problems = validateWorldRules(rules);
    if (problems.length) throw new WorldStoreError(`world-rules.json has ${problems.length} problem(s)`, 400, problems);
    fs.writeFileSync(this.rulesPath, JSON.stringify(rules, null, 2) + '\n', 'utf8');
    return this.rulesPath;
  }

  /** Everything the generator reads, from the master campaign. */
  public buildInputs(opts: { includeDraftStages?: boolean } = {}): any {
    const dir = this.repo.masterCampaignDir;
    const epochs = readJson<any>(path.join(dir, 'epochs.json'), { biomes: [] });
    const manifest = readJson<any>(path.join(dir, 'manifest.json'), {});
    const items = readJson<any>(path.join(dir, 'items.json'), { items: [] });
    const towns = readJson<any>(path.join(dir, 'towns.json'), { towns: [] });
    const monuments = readJson<any>(path.join(dir, 'monuments.json'), { monuments: [] });
    const defs = this.stages.loadDefinitions();
    const townLayouts = this.stages.townIds().map((id) => {
      try {
        return this.stages.loadTown(id);
      } catch {
        return null;
      }
    }).filter(Boolean);
    const stages = this.stages.loadAll().map((s: any) => ({
      id: s.id, name: s.name, kind: s.kind || 'area', status: opts.includeDraftStages ? 'production' : s.status, realStatus: s.status,
      isMonument: !!s.isMonument, monumentId: s.monumentId || null, biomeId: s.biomeId, size: s.size, canBeMirrored: s.canBeMirrored !== false,
      entrances: (s.entrances || []).map((e: any) => ({ id: e.id, side: e.side, required: !!e.required })),
      hotspotTypes: [...new Set((s.hotspots || []).map((h: any) => h.type))],
    }));
    return {
      biomes: (epochs.biomes || []).map((b: any) => ({ id: b.id, name: b.name, themeColorHex: b.themeColorHex })),
      activeBiomeCount: manifest.startingSeedRules?.activeBiomeCount || 3,
      keyItems: (items.items || []).filter((i: any) => i.overworldKeyTag).map((i: any) => ({ id: i.id, name: i.name, keyTag: i.overworldKeyTag })),
      towns: (towns.towns || []).map((t: any) => ({
        id: t.id, name: t.name, biomeId: t.biomeId,
        epochVariants: Object.fromEntries(Object.entries(t.epochVariants || {}).map(([k, v]: [string, any]) => [k, { name: v.name, description: v.description, crisisFlag: v.crisisFlag, crisisSummary: v.crisisSummary }])),
        npcs: (t.npcs || []).map((n: any) => ({ id: n.id, name: n.name, role: n.role })),
      })),
      townLayouts,
      defs: { townBuildings: (defs as any).townBuildings, specialObjects: (defs as any).specialObjects, terrain: (defs as any).terrain, traversal: (defs as any).traversal },
      stages,
      monuments: monuments.monuments || [],
      placeables: this.placeables.loadAll(),
    };
  }

  /**
   * The campaign rules "What can I do now" evaluates a world against (worldPlay.ts): full NPC definitions (with
   * dialogue), town records (eavesdrop perches), quests, landmark transformations, epochs, the authored stages'
   * hot spots / objects / entrances, monuments, placeables and the interaction kinds.
   */
  public playContext(): any {
    const dir = this.repo.masterCampaignDir;
    const epochs = readJson<any>(path.join(dir, 'epochs.json'), { epochs: [], biomes: [] });
    const towns = readJson<any>(path.join(dir, 'towns.json'), { towns: [] });
    const quests = readJson<any>(path.join(dir, 'quests.json'), { quests: [] });
    const monuments = readJson<any>(path.join(dir, 'monuments.json'), { monuments: [] });
    const catalogue = this.placeables.loadCatalogue() as any;
    const npcs: Record<string, any> = {};
    const townRecords: Record<string, any> = {};
    for (const t of towns.towns || []) {
      townRecords[t.id] = { id: t.id, name: t.name, biomeId: t.biomeId, eavesdropPerches: t.eavesdropPerches || [], epochVariants: t.epochVariants || {} };
      for (const n of t.npcs || []) npcs[n.id] = { ...n, townId: t.id };
    }
    const stages: Record<string, any> = {};
    for (const s of this.stages.loadAll() as any[]) {
      stages[s.id] = { id: s.id, name: s.name, hotspots: s.hotspots || [], objects: s.objects || [], entrances: s.entrances || [] };
    }
    const mons: Record<string, any> = {};
    for (const m of monuments.monuments || []) mons[m.id] = { id: m.id, name: m.name, subtitle: m.subtitle || '', setsFlags: m.setsFlags || [], requiredKeyTags: m.requiredKeyTags || [] };
    const placeables: Record<string, any> = {};
    for (const p of this.placeables.loadAll() as any[]) placeables[p.id] = p;
    const kinds: Record<string, any> = {};
    for (const k of catalogue.interactionKinds || []) kinds[k.id] = { label: k.label, icon: k.icon, states: k.states || [] };
    const biomeLandmarks: Record<string, string[]> = {};
    for (const b of epochs.biomes || []) biomeLandmarks[b.id] = b.landmarkIds || [];
    return {
      npcs,
      townRecords,
      quests: quests.quests || [],
      transformations: epochs.landmarkTransformations || [],
      biomeLandmarks,
      epochs: (epochs.epochs || []).map((e: any) => ({ id: e.id, name: e.name, order: e.order })),
      stages,
      monuments: mons,
      placeables,
      interactionKinds: kinds,
      defaultTraits: ['curious', 'observant'],
      traits: ['curious', 'cautious', 'observant', 'stoic', 'chronal', 'wind_attuned'],
    };
  }

  /** A placeable drawn as a PNG (procedural design rasterised, or its sprite file) for the 2D town view. */
  public placeableArt(id: string, epoch: string, state: string): { contentType: string; body: Buffer } | null {
    const key = id + '|' + epoch + '|' + state;
    const hit = this.artCache.get(key);
    if (hit) return hit;
    let item: any;
    try {
      item = this.placeables.load(id);
    } catch {
      return null;
    }
    const look = resolvePlaceableLook(item, epoch, state);
    let out: { contentType: string; body: Buffer } | null = null;
    if (look.mode === 'sprite' && look.sprite) {
      const found = resolveSpriteFile(this.repo, `${look.sprite}.png`);
      if (found) out = { contentType: found.contentType, body: fs.readFileSync(found.filePath) };
    }
    if (!out && look.archetype) {
      const design = buildPlaceableDesign({ archetype: look.archetype, params: look.params, style: look.style, state, aspect: look.aspect, seed: look.seed });
      const pal = look.palette || placeablePalette(look.archetype, look.style, look.paletteOverrides || {}, state);
      const img = rasterizeDesign(pal, design, 192);
      out = { contentType: 'image/png', body: Buffer.from(encodePng({ width: img.width, height: img.height, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) }, true)) };
    }
    if (out) this.artCache.set(key, out);
    return out;
  }

  /** Stage resolution summary (StageRules.Resolve): mirror, seeded variation, NPCs, foliage. */
  public resolveStageSummary(stageId: string, seed: string, mirror: boolean, cache?: { defs?: any; stages: Record<string, any> }): any {
    const defs = cache ? cache.defs || (cache.defs = this.stages.loadDefinitions()) : this.stages.loadDefinitions();
    const base = cache ? cache.stages[stageId] || (cache.stages[stageId] = this.stages.load(stageId)) : this.stages.load(stageId);
    const stage = mirror ? mirrorStage(base) : base;
    const varied = varyStage(stage, defs, seed);
    const npcs = rollNpcs(varied.stage, seed);
    const foliage = foliagePreview(varied.stage, defs, seed);
    const anchor = (id: string) => (varied.stage.hotspots || []).find((h: any) => h.id === id) || {};
    return {
      variation: { changes: varied.changes.length, rejected: varied.rejected, strength: varied.strength, kinds: [...new Set(varied.changes.map((c: any) => c.aspect || c.kind))].filter(Boolean) },
      npcs: npcs.map((n: any) => {
        const h = anchor(n.placeId);
        const p = h.params || {};
        const r = (h.rects || [])[0];
        return {
          slot: n.slot, npcId: n.npcId, placeId: n.placeId, label: h.label || n.placeId, when: h.when || null,
          required: !!p.required, chance: typeof p.chance === 'number' ? p.chance : 100, group: p.group || null,
          at: r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null,
        };
      }),
      foliage: { count: foliage.items.length, byLevel: foliage.byLevel },
    };
  }

  /** The resolved stage (mirror + variation) for map thumbnails. */
  public resolvedStage(stageId: string, seed: string, mirror: boolean): any {
    const defs = this.stages.loadDefinitions();
    const base = this.stages.load(stageId);
    const stage = mirror ? mirrorStage(base) : base;
    return { stage: seed ? varyStage(stage, defs, seed).stage : stage, terrain: (defs as any).terrain, overlay: (defs as any).overlay };
  }

  public generate(body: any = {}): any {
    const rules = body.rules && typeof body.rules === 'object' ? body.rules : this.loadRules();
    const inputs = this.buildInputs({ includeDraftStages: !!body.includeDraftStages });
    const seed = typeof body.seed === 'string' || typeof body.seed === 'number' ? String(body.seed) : 'LOOP_1';
    const cache = { stages: {} as Record<string, any> };
    const resolve = body.resolveStages === false ? undefined : (stage: any, s: string, m: boolean) => this.resolveStageSummary(stage.id, s, m, cache);
    const world = generateWorld(inputs, rules, seed, { resolveStage: resolve });
    world.options = { includeDraftStages: !!body.includeDraftStages, rulesSource: body.rules ? 'editor (unsaved)' : 'world-rules.json' };
    return world;
  }

  /** Generates `count` worlds and summarises the checks, counts and usage. */
  public audit(body: any = {}): any {
    const rules = body.rules && typeof body.rules === 'object' ? body.rules : this.loadRules();
    const inputs = this.buildInputs({ includeDraftStages: !!body.includeDraftStages });
    const count = Math.max(1, Math.min(500, Math.round(Number(body.count) || 50)));
    const prefix = typeof body.prefix === 'string' && body.prefix ? body.prefix : 'AUDIT_';
    const play = !!body.play;
    const ctx = play ? this.playContext() : null;
    const cache = { stages: {} as Record<string, any> };
    const resolve = play ? (stage: any, sd: string, m: boolean) => this.resolveStageSummary(stage.id, sd, m, cache) : undefined;
    const playSum = { bossReached: 0, allKeys: 0, allRooms: 0, steps: 0, quests: {} as Record<string, { title: string; done: number }>, neverSet: {} as Record<string, number>, neverAvailable: {} as Record<string, number>, failSeeds: [] as string[] };
    const checks: Record<string, { label: string; pass: number; failSeeds: string[] }> = {};
    const hist = (o: Record<string, number>, k: string) => { o[k] = (o[k] || 0) + 1; };
    const pockets: Record<string, number> = {};
    const monumentsPerWorld: Record<string, number> = {};
    const monumentUse: Record<string, number> = {};
    const townUse: Record<string, number> = {};
    const layoutAttempts: Record<string, number> = {};
    const areas: number[] = [];
    const obstaclesPerWorld: Record<string, number> = {};
    let softLocks = 0;
    const t0 = Date.now();
    for (let i = 0; i < count; i++) {
      const seed = prefix + (i + 1);
      const w = generateWorld(inputs, rules, seed, { resolveStage: resolve });
      if (play) {
        const a = auditWorldPlay(w, ctx);
        if (a.bossReached) playSum.bossReached++;
        else if (playSum.failSeeds.length < 12) playSum.failSeeds.push(seed);
        if (!a.keysMissing.length) playSum.allKeys++;
        if (a.reachedRooms === a.rooms) playSum.allRooms++;
        playSum.steps += a.steps;
        for (const q of a.quests) {
          const e = playSum.quests[q.id] || (playSum.quests[q.id] = { title: q.title, done: 0 });
          if (q.done) e.done++;
        }
        for (const f of a.neverSet) playSum.neverSet[f.id] = (playSum.neverSet[f.id] || 0) + 1;
        for (const x of a.neverAvailable) {
          const k = x.label + ' — needs ' + x.missing.join(', ');
          playSum.neverAvailable[k] = (playSum.neverAvailable[k] || 0) + 1;
        }
      }
      for (const c of w.checks) {
        const e = checks[c.id] || (checks[c.id] = { label: c.label, pass: 0, failSeeds: [] as string[] });
        if (c.ok) e.pass++;
        else if (e.failSeeds.length < 12) e.failSeeds.push(seed);
      }
      hist(pockets, String(w.stats.pockets));
      hist(monumentsPerWorld, String(w.stats.monuments));
      hist(layoutAttempts, String(w.stats.layoutAttempt));
      hist(obstaclesPerWorld, String(w.obstacles.length));
      for (const c of w.clusters) if (c.authored) hist(monumentUse, c.authored.stageId);
      for (const t of w.towns) if (t.layoutId) hist(townUse, t.role + ':' + t.layoutId);
      areas.push(w.stats.walkableArea);
      if (!w.progression.ok) softLocks++;
    }
    areas.sort((a, b) => a - b);
    return {
      count, prefix, ms: Date.now() - t0,
      checks: Object.entries(checks).map(([id, c]) => ({ id, label: c.label, pass: c.pass, rate: c.pass / count, failSeeds: c.failSeeds })),
      softLocks,
      distributions: { pockets, monumentsPerWorld, layoutAttempts, obstaclesPerWorld },
      usage: { stages: monumentUse, towns: townUse },
      area: { min: areas[0], median: areas[Math.floor(areas.length / 2)], max: areas[areas.length - 1] },
      play: play
        ? {
            bossReached: playSum.bossReached / count, allKeys: playSum.allKeys / count, allRooms: playSum.allRooms / count, avgSteps: playSum.steps / count,
            failSeeds: playSum.failSeeds,
            quests: Object.entries(playSum.quests).map(([id, q]) => ({ id, title: q.title, rate: q.done / count })),
            neverSet: Object.entries(playSum.neverSet).sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, rate: n / count })),
            neverAvailable: Object.entries(playSum.neverAvailable).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([label, n]) => ({ label, rate: n / count })),
          }
        : null,
    };
  }

  /** The engine-facing package of a world (worldPackage.ts) for the same body as generate(). */
  public exportPackage(body: any = {}): any {
    const rules = body.rules && typeof body.rules === 'object' ? body.rules : this.loadRules();
    return exportWorldPackage(this.generate(body), rules, this.playContext());
  }

  /**
   * Conformance vectors for ports of the generator (docs/unity-importer/conformance/world_conformance.json): the random
   * number vectors, and per seed the package digest plus a step-by-step summary (layout, biomes, towns, clusters,
   * combat, items, obstacles, NPCs, paths) so a port can find where it diverges. `npm run world:export` writes it.
   */
  public conformance(seeds: string[] = WORLD_CONFORMANCE_SEEDS): any {
    const rules = this.loadRules();
    const ctx = this.playContext();
    const cache = { stages: {} as Record<string, any> };
    const inputs = this.buildInputs();
    const worlds = seeds.map((seed) => {
      const w = generateWorld(inputs, rules, seed, { resolveStage: (st: any, sd: string, m: boolean) => this.resolveStageSummary(st.id, sd, m, cache) });
      const pkg = exportWorldPackage(w, rules, ctx);
      return {
        seed, rulesHash: w.rulesHash, contentHash: w.contentHash, digest: worldPackageDigest(pkg),
        layout: { attempt: w.stats.layoutAttempt, area: w.stats.walkableArea, rooms: w.zones.map((z: any) => [z.id, z.role, z.x0, z.x1, z.z0]), spine: w.spine },
        biomes: w.biomes.map((b: any) => b.id),
        towns: w.towns.map((t: any) => [t.role, t.zoneId, t.townId, t.layoutId, !!t.mirrored]),
        clusters: w.clusters.map((c: any) => [c.id, c.authored ? c.authored.stageId : null, c.authored ? !!c.authored.mirror : false, c.authored && c.authored.scenario ? c.authored.scenario.id : null]),
        combat: w.anchors.combat,
        items: w.items.map((i: any) => [i.itemId, i.zoneId]),
        obstacles: w.obstacles.map((o: any) => [o.edgeId, o.keyTag]),
        npcs: w.npcs.map((n: any) => [n.id, n.npcId]),
        criticalPath: pkg.progression.criticalPath.map((s: any) => s.actionId || 'reach:' + s.roomId),
        completionPath: pkg.progression.completionPath.map((s: any) => s.actionId || 'reach:' + s.roomId),
      };
    });
    return {
      generatedBy: 'EpochTools world-gen (npm run world:export)',
      source: 'world-rules.json + the master campaign',
      formatVersion: 1,
      generatorVersion: WORLD_GENERATOR_VERSION,
      packageFormat: { format: WORLD_PACKAGE_FORMAT, version: WORLD_PACKAGE_VERSION },
      rng: worldRngVectors(['LOOP_1', 'LOOP_1|layout|0', 'LOOP_1|biomes', 'LOOP_1|town|start', 'LOOP_1|content', 'LOOP_1|obstacles', 'LOOP_1|npcs']),
      worlds,
    };
  }

  /**
   * Outside the campaign data on purpose: the vectors repeat stage / monument ids, and campaign-wide renames (Stage
   * Creator → monuments) must not rewrite a generated file.
   */
  public get conformancePath(): string {
    return path.join(this.repo.dataRoot, '..', 'docs', 'unity-importer', 'conformance', 'world_conformance.json');
  }

  public saveWorld(world: any): string {
    if (!world || typeof world !== 'object' || typeof world.seed !== 'string') throw new WorldStoreError('Body must be a generated world', 400);
    const name = world.seed.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60) || 'world';
    fs.mkdirSync(this.worldsDir, { recursive: true });
    const file = path.join(this.worldsDir, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(world, null, 2) + '\n', 'utf8');
    return file;
  }

  public listWorlds(): any[] {
    if (!fs.existsSync(this.worldsDir)) return [];
    return fs.readdirSync(this.worldsDir).filter((f) => f.endsWith('.json')).sort().map((f) => {
      const w = readJson<any>(path.join(this.worldsDir, f), {});
      return { file: f, seed: w.seed, rulesHash: w.rulesHash, ok: w.progression ? w.progression.ok : null };
    });
  }
}
