import fs from 'node:fs';
import path from 'node:path';
import { loadCampaign, saveCampaignFile } from './loader.ts';
import type {
  BattleStyleManifest,
  BattleStyleSetup,
  BattleStyleSummary,
  CampaignBundle,
  CardDefinition,
  CharactersFile,
  ComboDefinition,
  DataOrigin,
  DataScope,
  EnemyDefinition,
  FactionDefinition,
  InteractableDefinition,
  ItemDefinition,
  LandmarkTransformation,
  MonumentScenario,
  PuppetDefinition,
  PuzzleAbilityDefinition,
  PuzzleDefinition,
  PuzzlesFile,
  QuestDefinition,
  ScenariosFile,
  SequenceEnemiesFile,
  SequenceRulesFile,
  StatusDefinition,
  TownDefinition,
} from './schemas.ts';

export class MasterOnlyExportError extends Error {
  public readonly offendingIds: string[];

  constructor(message: string, offendingIds: string[] = []) {
    super(message);
    this.name = 'MasterOnlyExportError';
    this.offendingIds = offendingIds;
  }
}

export interface ExportResult {
  exportedFiles: string[];
  targetDir: string;
  itemCount: number;
  cardCount: number;
  puppetCount: number;
}

function readOptionalJson<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) {
    return fallback;
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${(err as Error).message}`);
  }
}

function assertNoPlaygroundOrigin(
  records: ReadonlyArray<{ id: string; origin?: string }>,
  label: string
): void {
  const offending = records.filter((r) => r.origin === 'playground').map((r) => r.id);
  if (offending.length > 0) {
    throw new MasterOnlyExportError(
      `Hard Export Guard blocked ${label}: playground-origin entries cannot be exported to Unity (${offending.join(', ')}).`,
      offending
    );
  }
}

function mergeById<T extends { id: string }>(base: readonly T[], overlay: readonly T[]): T[] {
  const map = new Map<string, T>();
  for (const item of base) {
    map.set(item.id, item);
  }
  for (const item of overlay) {
    map.set(item.id, item);
  }
  return Array.from(map.values());
}

/**
 * Layers a playground `puzzles.json` over master: puzzles and abilities merge by id
 * (playground entries are tagged `origin: "playground"`), scalar settings are overridden.
 */
export function mergePuzzleFiles(
  master: PuzzlesFile | undefined,
  overlay: Partial<PuzzlesFile>
): PuzzlesFile | undefined {
  const hasOverlay = (overlay.puzzles?.length ?? 0) > 0 || (overlay.abilities?.length ?? 0) > 0 || overlay.levelHeight !== undefined;
  if (!master && !hasOverlay) return undefined;
  const tag = <T extends { origin?: DataOrigin }>(x: T): T => ({ ...x, origin: 'playground' as const });
  const levelHeight = overlay.levelHeight ?? master?.levelHeight;
  const world = overlay.world ?? master?.world;
  return {
    ...(levelHeight !== undefined ? { levelHeight } : {}),
    ...(world !== undefined ? { world } : {}),
    abilities: mergeById<PuzzleAbilityDefinition>(
      (master?.abilities ?? []).map((x) => ({ ...x, origin: x.origin ?? ('master' as const) })),
      (overlay.abilities ?? []).map(tag)
    ),
    puzzles: mergeById<PuzzleDefinition>(
      (master?.puzzles ?? []).map((x) => ({ ...x, origin: x.origin ?? ('master' as const) })),
      (overlay.puzzles ?? []).map(tag)
    ),
  };
}

/**
 * Two-tier DataRepository enforcing strict separation between:
 * - `data/master/`: Canonical Unity-synced data (exportable)
 * - `data/playground/`: Sandbox-only experimental data (never exported)
 */
export class DataRepository {
  public readonly dataRoot: string;
  public readonly masterCampaignDir: string;
  public readonly masterSpritesDir: string;
  public readonly playgroundDir: string;

  constructor(repoRoot = process.cwd()) {
    this.dataRoot = path.resolve(repoRoot, 'data');
    this.masterCampaignDir = path.join(this.dataRoot, 'master', 'BaseCampaign');
    this.masterSpritesDir = path.join(this.dataRoot, 'master', 'Sprites');
    this.playgroundDir = path.join(this.dataRoot, 'playground');
  }

  public loadMaster(): CampaignBundle {
    const bundle = loadCampaign(this.masterCampaignDir);
    for (const puppet of bundle.puppets.puppets) {
      if (!puppet.rig) {
        const rigCandidates = [
          path.join(this.masterSpritesDir, puppet.id, 'rig.json'),
          path.join(this.masterSpritesDir, 'Characters', puppet.id, 'rig.json'),
          path.join(this.masterSpritesDir, 'Enemies', puppet.id, 'rig.json'),
        ];
        const found = rigCandidates.find((p) => fs.existsSync(p));
        if (found) {
          puppet.rig = JSON.parse(fs.readFileSync(found, 'utf8')) as PuppetDefinition['rig'];
        }
      }
    }
    return bundle;
  }

  public loadScope(scope: DataScope, battleStyleId?: string): CampaignBundle {
    const activeStyleId = battleStyleId ?? this.getActiveBattleStyleId();
    const master = this.loadMaster();
    if (scope === 'master') {
      return activeStyleId === 'main'
        ? { ...master, battleStyleId: 'main' }
        : this.applyBattleStyle(master, activeStyleId, 'master');
    }

    const pgCombatDir = path.join(this.playgroundDir, 'combat');
    const pgSpritesDir = path.join(this.playgroundDir, 'sprites');
    const pgScenariosDir = path.join(this.playgroundDir, 'scenarios');

    const pgItems = readOptionalJson<{ items: ItemDefinition[] }>(
      path.join(pgCombatDir, 'items.json'),
      { items: [] }
    );
    const pgCards = readOptionalJson<{ cards: CardDefinition[] }>(
      path.join(pgCombatDir, 'cards.json'),
      { cards: [] }
    );
    const pgCombos = readOptionalJson<{ combos: ComboDefinition[] }>(
      path.join(pgCombatDir, 'combos.json'),
      { combos: [] }
    );
    const pgFactions = readOptionalJson<{ factions: FactionDefinition[] }>(
      path.join(pgCombatDir, 'test_factions.json'),
      { factions: [] }
    );
    const pgEnemyCards = readOptionalJson<{ cards: CardDefinition[] }>(
      path.join(pgCombatDir, 'enemy_cards.json'),
      { cards: [] }
    );
    const pgEnemySequences = readOptionalJson<{ enemies: EnemyDefinition[] }>(
      path.join(pgCombatDir, 'enemy_sequences.json'),
      { enemies: [] }
    );
    const pgPuppets = readOptionalJson<{ puppets: PuppetDefinition[] }>(
      path.join(pgSpritesDir, 'puppets.json'),
      { puppets: [] }
    );
    const pgTowns = readOptionalJson<{ towns: TownDefinition[] }>(
      path.join(pgScenariosDir, 'towns.json'),
      { towns: [] }
    );
    const pgMonuments = readOptionalJson<{ monuments?: InteractableDefinition[]; interactables?: InteractableDefinition[] }>(
      path.join(pgScenariosDir, 'monuments.json'),
      { monuments: [] }
    );
    const pgScenarios = readOptionalJson<ScenariosFile>(
      path.join(pgScenariosDir, 'scenarios.json'),
      { scenarios: [] }
    );
    const pgQuests = readOptionalJson<{ quests: QuestDefinition[] }>(
      path.join(pgScenariosDir, 'quests.json'),
      { quests: [] }
    );
    const pgShifts = readOptionalJson<{ landmarkTransformations: LandmarkTransformation[] }>(
      path.join(pgScenariosDir, 'landmark_shifts.json'),
      { landmarkTransformations: [] }
    );

    const pgPuzzles = readOptionalJson<Partial<PuzzlesFile>>(path.join(this.playgroundDir, 'puzzles', 'puzzles.json'), {});
    const mergedPuzzles = mergePuzzleFiles(master.puzzles, pgPuzzles);

    const mergedInteractables = mergeById(
      master.interactables.interactables,
      pgMonuments.monuments ?? pgMonuments.interactables ?? []
    );
    if (pgScenarios.scenarios.length > 0 && mergedInteractables.length > 0) {
      mergedInteractables[0] = {
        ...mergedInteractables[0]!,
        scenarios: mergeById(mergedInteractables[0]!.scenarios, pgScenarios.scenarios),
      };
    }

    const merged: CampaignBundle = {
      ...master,
      items: {
        items: mergeById(
          master.items.items.map((x) => ({ ...x, origin: x.origin ?? ('master' as const) })),
          pgItems.items.map((x) => ({ ...x, origin: 'playground' as const }))
        ),
      },
      cards: {
        cards: mergeById(
          master.cards.cards.map((x) => ({ ...x, origin: x.origin ?? ('master' as const) })),
          pgCards.cards.map((x) => ({ ...x, origin: 'playground' as const }))
        ),
      },
      combos: {
        combos: mergeById(
          master.combos.combos.map((x) => ({ ...x, origin: x.origin ?? ('master' as const) })),
          pgCombos.combos.map((x) => ({ ...x, origin: 'playground' as const }))
        ),
      },
      factions: {
        factions: mergeById(
          master.factions.factions.map((x) => ({ ...x, origin: x.origin ?? ('master' as const) })),
          pgFactions.factions.map((x) => ({ ...x, origin: 'playground' as const }))
        ),
      },
      puppets: {
        puppets: mergeById(
          master.puppets.puppets.map((x) => ({ ...x, origin: x.origin ?? ('master' as const) })),
          pgPuppets.puppets.map((x) => ({ ...x, origin: 'playground' as const }))
        ),
      },
      towns: {
        towns: mergeById(
          master.towns.towns.map((x) => ({ ...x, origin: x.origin ?? ('master' as const) })),
          pgTowns.towns.map((x) => ({ ...x, origin: 'playground' as const }))
        ),
      },
      interactables: { interactables: mergedInteractables },
      quests: {
        quests: mergeById(
          master.quests.quests,
          pgQuests.quests.map((x) => ({ ...x, origin: 'playground' as const }))
        ),
      },
      epochs: {
        ...master.epochs,
        landmarkTransformations: mergeById(
          master.epochs.landmarkTransformations,
          pgShifts.landmarkTransformations.map((x) => ({ ...x, origin: 'playground' as const }))
        ),
      },
      enemyCards: {
        cards: mergeById(
          (master.enemyCards?.cards ?? []).map((x) => ({ ...x, origin: x.origin ?? ('master' as const) })),
          pgEnemyCards.cards.map((x) => ({ ...x, origin: 'playground' as const }))
        ),
      },
      sequenceEnemies: {
        enemies: mergeById(master.sequenceEnemies?.enemies ?? [], pgEnemySequences.enemies),
      },
      ...(mergedPuzzles ? { puzzles: mergedPuzzles } : {}),
    };
    return activeStyleId === 'main'
      ? { ...merged, battleStyleId: 'main' }
      : this.applyBattleStyle(merged, activeStyleId, 'merged');
  }

  public battleStylesDir(tier: 'master' | 'playground'): string {
    return tier === 'master'
      ? path.join(this.masterCampaignDir, 'battle-styles')
      : path.join(this.playgroundDir, 'battle-styles');
  }

  public getActiveBattleStyleId(): string {
    const pgActive = readOptionalJson<{ activeStyleId?: string }>(
      path.join(this.battleStylesDir('playground'), 'active.json'),
      {}
    );
    if (pgActive.activeStyleId) return pgActive.activeStyleId;
    const masterActive = readOptionalJson<{ activeStyleId?: string }>(
      path.join(this.battleStylesDir('master'), 'active.json'),
      {}
    );
    return masterActive.activeStyleId || 'main';
  }

  public setActiveBattleStyleId(styleId: string, tier: 'master' | 'playground' = 'master'): string {
    const clean = styleId.trim();
    if (!/^[a-z0-9_-]+$/.test(clean)) {
      throw new Error(`Invalid battle style id "${styleId}". Use lowercase letters, digits, _ or -.`);
    }
    const exists =
      fs.existsSync(path.join(this.battleStylesDir('master'), clean, 'manifest.json')) ||
      fs.existsSync(path.join(this.battleStylesDir('playground'), clean, 'manifest.json')) ||
      clean === 'main';
    if (!exists) {
      throw new Error(`Battle style "${clean}" does not exist.`);
    }
    const dir = this.battleStylesDir(tier);
    saveCampaignFile(dir, 'active.json', { activeStyleId: clean });
    return clean;
  }

  public listBattleStyles(): BattleStyleSummary[] {
    const activeId = this.getActiveBattleStyleId();
    const ids = new Set<string>(['main']);
    for (const tier of ['master', 'playground'] as const) {
      const root = this.battleStylesDir(tier);
      if (!fs.existsSync(root)) continue;
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (entry.isDirectory() && /^[a-z0-9_-]+$/.test(entry.name)) {
          ids.add(entry.name);
        }
      }
    }
    const summaries: BattleStyleSummary[] = [];
    for (const id of ids) {
      const setup = this.loadBattleStyleSetup(id, 'merged');
      if (!setup) continue;
      summaries.push({
        ...setup.manifest,
        cardCount: setup.cards.cards.length,
        itemCount: setup.items.items.length,
        active: id === activeId,
      });
    }
    return summaries;
  }

  public loadBattleStyleSetup(styleId: string, scope: DataScope = 'merged'): BattleStyleSetup | null {
    const clean = styleId.trim();
    if (!/^[a-z0-9_-]+$/.test(clean)) return null;
    const masterDir = path.join(this.battleStylesDir('master'), clean);
    const pgDir = path.join(this.battleStylesDir('playground'), clean);
    const hasMaster = fs.existsSync(path.join(masterDir, 'manifest.json'));
    const hasPg = scope === 'merged' && fs.existsSync(path.join(pgDir, 'manifest.json'));
    if (!hasMaster && !hasPg) {
      if (clean === 'main') {
        const master = this.loadMaster();
        return {
          manifest: {
            id: 'main',
            name: 'Main (Epoch Sequence)',
            description: 'Current EpochDeckbuilder sequence battle setup.',
            executionMode: master.manifest.executionMode,
            deckMode: master.manifest.deckMode,
            energyPerTurn: master.manifest.energyPerTurn,
            origin: 'master',
          },
          items: master.items,
          cards: master.cards,
          combos: master.combos,
          statuses: master.statuses,
          ...(master.sequenceRules ? { sequenceRules: master.sequenceRules } : {}),
          ...(master.sequenceEnemies ? { sequenceEnemies: master.sequenceEnemies } : {}),
          ...(master.enemyCards ? { enemyCards: master.enemyCards } : {}),
        };
      }
      return null;
    }

    const readSetupDir = (dir: string, origin: DataOrigin): Partial<BattleStyleSetup> => {
      if (!fs.existsSync(dir)) return {};
      const manifest = readOptionalJson<BattleStyleManifest | undefined>(path.join(dir, 'manifest.json'), undefined);
      const items = readOptionalJson<{ items: ItemDefinition[] } | undefined>(path.join(dir, 'items.json'), undefined);
      const cards = readOptionalJson<{ cards: CardDefinition[] } | undefined>(path.join(dir, 'cards.json'), undefined);
      const combos = readOptionalJson<{ combos: ComboDefinition[] } | undefined>(path.join(dir, 'combos.json'), undefined);
      const statuses = readOptionalJson<{ statuses: StatusDefinition[] } | undefined>(path.join(dir, 'statuses.json'), undefined);
      const sequenceRules = readOptionalJson<SequenceRulesFile | undefined>(path.join(dir, 'SequenceBattle', 'rules.json'), undefined);
      const sequenceEnemies = readOptionalJson<SequenceEnemiesFile | undefined>(path.join(dir, 'SequenceBattle', 'enemies.json'), undefined);
      const enemyCards = readOptionalJson<{ cards: CardDefinition[] } | undefined>(path.join(dir, 'SequenceBattle', 'enemy_cards.json'), undefined);
      const asArr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
      return {
        ...(manifest ? { manifest: { ...manifest, origin } } : {}),
        ...(items ? { items: { items: asArr<ItemDefinition>(items.items).map((x) => ({ ...x, origin })) } } : {}),
        ...(cards ? { cards: { cards: asArr<CardDefinition>(cards.cards).map((x) => ({ ...x, origin })) } } : {}),
        ...(combos ? { combos: { combos: asArr<ComboDefinition>(combos.combos).map((x) => ({ ...x, origin })) } } : {}),
        ...(statuses ? { statuses: { statuses: asArr<StatusDefinition>(statuses.statuses) } } : {}),
        ...(sequenceRules ? { sequenceRules } : {}),
        ...(sequenceEnemies ? { sequenceEnemies: { enemies: asArr<EnemyDefinition>(sequenceEnemies.enemies) } } : {}),
        ...(enemyCards ? { enemyCards: { cards: asArr<CardDefinition>(enemyCards.cards).map((x) => ({ ...x, origin })) } } : {}),
      };
    };

    const m = hasMaster ? readSetupDir(masterDir, 'master') : {};
    const p = hasPg ? readSetupDir(pgDir, 'playground') : {};
    const manifest: BattleStyleManifest = {
      id: clean,
      name: p.manifest?.name ?? m.manifest?.name ?? clean,
      description: p.manifest?.description ?? m.manifest?.description ?? '',
      executionMode: p.manifest?.executionMode ?? m.manifest?.executionMode,
      deckMode: p.manifest?.deckMode ?? m.manifest?.deckMode,
      energyPerTurn: p.manifest?.energyPerTurn ?? m.manifest?.energyPerTurn,
      origin: p.manifest ? 'playground' : 'master',
    };
    const items = { items: mergeById(m.items?.items ?? [], p.items?.items ?? []) };
    const cards = { cards: mergeById(m.cards?.cards ?? [], p.cards?.cards ?? []) };
    const combos = { combos: mergeById(m.combos?.combos ?? [], p.combos?.combos ?? []) };
    const statuses = { statuses: mergeById(m.statuses?.statuses ?? [], p.statuses?.statuses ?? []) };
    const sequenceRules = p.sequenceRules ?? m.sequenceRules;
    const sequenceEnemies = { enemies: mergeById(m.sequenceEnemies?.enemies ?? [], p.sequenceEnemies?.enemies ?? []) };
    const enemyCards = { cards: mergeById(m.enemyCards?.cards ?? [], p.enemyCards?.cards ?? []) };

    return {
      manifest,
      items,
      cards,
      combos,
      statuses,
      ...(sequenceRules ? { sequenceRules } : {}),
      sequenceEnemies,
      enemyCards,
    };
  }

  public saveBattleStyle(
    styleId: string,
    setup: BattleStyleSetup,
    target: 'master' | 'playground' = 'playground'
  ): string {
    const clean = styleId.trim();
    if (!/^[a-z0-9_-]+$/.test(clean)) {
      throw new Error(`Invalid battle style id "${styleId}". Use lowercase letters, digits, _ or -.`);
    }
    const dir = path.join(this.battleStylesDir(target), clean);
    const origin: DataOrigin = target === 'master' ? 'master' : 'playground';
    saveCampaignFile(dir, 'manifest.json', { ...setup.manifest, id: clean, origin });
    saveCampaignFile(dir, 'items.json', setup.items);
    saveCampaignFile(dir, 'cards.json', setup.cards);
    saveCampaignFile(dir, 'combos.json', setup.combos);
    saveCampaignFile(dir, 'statuses.json', setup.statuses);
    if (setup.sequenceRules) {
      saveCampaignFile(path.join(dir, 'SequenceBattle'), 'rules.json', setup.sequenceRules);
    }
    if (setup.sequenceEnemies) {
      saveCampaignFile(path.join(dir, 'SequenceBattle'), 'enemies.json', setup.sequenceEnemies);
    }
    if (setup.enemyCards) {
      saveCampaignFile(path.join(dir, 'SequenceBattle'), 'enemy_cards.json', setup.enemyCards);
    }
    return dir;
  }

  public applyBattleStyle(bundle: CampaignBundle, styleId: string, scope: DataScope): CampaignBundle {
    const setup = this.loadBattleStyleSetup(styleId, scope);
    if (!setup) {
      throw new Error(`Battle style "${styleId}" not found.`);
    }
    return {
      ...bundle,
      battleStyleId: setup.manifest.id,
      manifest: {
        ...bundle.manifest,
        ...(setup.manifest.executionMode ? { executionMode: setup.manifest.executionMode } : {}),
        ...(setup.manifest.deckMode ? { deckMode: setup.manifest.deckMode } : {}),
        ...(setup.manifest.energyPerTurn !== undefined ? { energyPerTurn: setup.manifest.energyPerTurn } : {}),
      },
      items: setup.items,
      cards: setup.cards,
      combos: setup.combos,
      statuses: setup.statuses,
      ...(setup.sequenceRules ? { sequenceRules: setup.sequenceRules } : {}),
      ...(setup.sequenceEnemies ? { sequenceEnemies: setup.sequenceEnemies } : {}),
      ...(setup.enemyCards ? { enemyCards: setup.enemyCards } : {}),
    };
  }

  public loadPlaygroundCharacters(): CharactersFile {
    return readOptionalJson<CharactersFile>(
      path.join(this.playgroundDir, 'scenarios', 'characters.json'),
      { characters: [] }
    );
  }

  public savePlaygroundCard(card: CardDefinition): string {
    const filePath = path.join(this.playgroundDir, 'combat', 'cards.json');
    const current = readOptionalJson<{ cards: CardDefinition[] }>(filePath, { cards: [] });
    const tagged: CardDefinition = { ...card, origin: 'playground' };
    current.cards = mergeById(current.cards, [tagged]);
    return saveCampaignFile(path.join(this.playgroundDir, 'combat'), 'cards.json', current);
  }

  public savePlaygroundItem(item: ItemDefinition): string {
    const filePath = path.join(this.playgroundDir, 'combat', 'items.json');
    const current = readOptionalJson<{ items: ItemDefinition[] }>(filePath, { items: [] });
    const tagged: ItemDefinition = { ...item, origin: 'playground' };
    current.items = mergeById(current.items, [tagged]);
    return saveCampaignFile(path.join(this.playgroundDir, 'combat'), 'items.json', current);
  }

  public savePlaygroundPuppet(puppet: PuppetDefinition): string {
    const filePath = path.join(this.playgroundDir, 'sprites', 'puppets.json');
    const current = readOptionalJson<{ puppets: PuppetDefinition[] }>(filePath, { puppets: [] });
    const tagged: PuppetDefinition = { ...puppet, origin: 'playground' };
    current.puppets = mergeById(current.puppets, [tagged]);
    return saveCampaignFile(path.join(this.playgroundDir, 'sprites'), 'puppets.json', current);
  }

  public deletePlaygroundPuppet(id: string): boolean {
    const filePath = path.join(this.playgroundDir, 'sprites', 'puppets.json');
    const current = readOptionalJson<{ puppets: PuppetDefinition[] }>(filePath, { puppets: [] });
    const next = current.puppets.filter((p) => p.id !== id);
    if (next.length === current.puppets.length) return false;
    current.puppets = next;
    saveCampaignFile(path.join(this.playgroundDir, 'sprites'), 'puppets.json', current);
    return true;
  }

  public savePlaygroundScenario(scenario: MonumentScenario): string {
    const filePath = path.join(this.playgroundDir, 'scenarios', 'scenarios.json');
    const current = readOptionalJson<ScenariosFile>(filePath, { scenarios: [] });
    const tagged: MonumentScenario = { ...scenario, origin: 'playground' };
    current.scenarios = mergeById(current.scenarios, [tagged]);
    return saveCampaignFile(path.join(this.playgroundDir, 'scenarios'), 'scenarios.json', current);
  }

  public static readonly PLAYGROUND_NARRATIVE_FILES = {
    town: { file: 'towns.json', key: 'towns' },
    interactable: { file: 'monuments.json', key: 'monuments' },
    quest: { file: 'quests.json', key: 'quests' },
    transform: { file: 'landmark_shifts.json', key: 'landmarkTransformations' },
  } as const;

  public savePlaygroundRecord(
    kind: keyof typeof DataRepository.PLAYGROUND_NARRATIVE_FILES,
    record: { id: string; origin?: DataOrigin }
  ): string {
    const { file, key } = DataRepository.PLAYGROUND_NARRATIVE_FILES[kind];
    const dir = path.join(this.playgroundDir, 'scenarios');
    const current = readOptionalJson<Record<string, Array<{ id: string; origin?: DataOrigin }>>>(
      path.join(dir, file),
      { [key]: [] }
    );
    current[key] = mergeById(current[key] ?? [], [{ ...record, origin: 'playground' as const }]);
    return saveCampaignFile(dir, file, current);
  }

  public removePlaygroundRecord(
    kind: keyof typeof DataRepository.PLAYGROUND_NARRATIVE_FILES,
    id: string
  ): boolean {
    const { file, key } = DataRepository.PLAYGROUND_NARRATIVE_FILES[kind];
    const dir = path.join(this.playgroundDir, 'scenarios');
    const filePath = path.join(dir, file);
    const current = readOptionalJson<Record<string, Array<{ id: string; origin?: DataOrigin }>>>(
      filePath,
      { [key]: [] }
    );
    const list = current[key] ?? [];
    const kept = list.filter((r) => r.id !== id);
    if (kept.length === list.length) return false;
    saveCampaignFile(dir, file, { ...current, [key]: kept });
    return true;
  }

  public playgroundScenarioIds(): string[] {
    return readOptionalJson<ScenariosFile>(
      path.join(this.playgroundDir, 'scenarios', 'scenarios.json'),
      { scenarios: [] }
    ).scenarios.map((s) => s.id);
  }

  public savePlaygroundTown(town: TownDefinition): string {
    return this.savePlaygroundRecord('town', town);
  }

  public removePlaygroundTown(townId: string): boolean {
    return this.removePlaygroundRecord('town', townId);
  }

  public saveMasterCard(card: CardDefinition): string {
    if (card.origin === 'playground') {
      throw new MasterOnlyExportError(
        `Cannot save playground-origin card '${card.id}' into Master.`,
        [card.id]
      );
    }
    const master = this.loadMaster();
    const clean: CardDefinition = { ...card };
    delete clean.origin;
    master.cards.cards = mergeById(master.cards.cards, [clean]);
    return saveCampaignFile(this.masterCampaignDir, 'cards.json', master.cards);
  }

  /**
   * Hard-guarded export: only reads `data/master/` (or validates an explicit bundle)
   * and throws `MasterOnlyExportError` if any entry has `origin === "playground"`.
   */
  public exportMasterToUnity(
    targetUnityCampaignDir: string,
    bundleOverride?: CampaignBundle
  ): ExportResult {
    const bundle = bundleOverride ?? this.loadMaster();

    assertNoPlaygroundOrigin(bundle.items.items, 'items.json');
    assertNoPlaygroundOrigin(bundle.cards.cards, 'cards.json');
    assertNoPlaygroundOrigin(bundle.combos.combos, 'combos.json');
    assertNoPlaygroundOrigin(bundle.factions.factions, 'factions.json');
    assertNoPlaygroundOrigin(bundle.puppets.puppets, 'puppets.json');
    assertNoPlaygroundOrigin(bundle.towns.towns, 'towns.json');
    assertNoPlaygroundOrigin(bundle.interactables.interactables, 'interactables.json');
    for (const inter of bundle.interactables.interactables) {
      assertNoPlaygroundOrigin(inter.scenarios, `interactables[${inter.id}].scenarios`);
    }
    if (bundle.puzzles) {
      assertNoPlaygroundOrigin(bundle.puzzles.puzzles, 'puzzles.json');
      assertNoPlaygroundOrigin(bundle.puzzles.abilities, 'puzzles.json abilities');
    }

    const exportedFiles: string[] = [];
    const filesToWrite: Array<[string, unknown]> = [
      ['manifest.json', bundle.manifest],
      ['epochs.json', bundle.epochs],
      ['items.json', bundle.items],
      ['cards.json', bundle.cards],
      ['combos.json', bundle.combos],
      ['statuses.json', bundle.statuses],
      ['factions.json', bundle.factions],
      ['events.json', bundle.events],
      ['quests.json', bundle.quests],
      ['towns.json', bundle.towns],
      ['interactables.json', bundle.interactables],
      ['puppets.json', bundle.puppets],
    ];
    if (bundle.puzzles) filesToWrite.push(['puzzles.json', bundle.puzzles]);

    for (const [name, data] of filesToWrite) {
      exportedFiles.push(saveCampaignFile(targetUnityCampaignDir, name, data));
    }
    // Puzzle world translation files (production prefabs, site kinds, baked World Kits, conformance vectors)
    // are copied verbatim when master has them.
    if (!bundleOverride) {
      for (const name of ['prefabs.json', 'sites.json', 'puzzle_kits.json', 'puzzle_conformance.json']) {
        const src = path.join(this.masterCampaignDir, name);
        if (!fs.existsSync(src)) continue;
        exportedFiles.push(saveCampaignFile(targetUnityCampaignDir, name, JSON.parse(fs.readFileSync(src, 'utf8'))));
      }
    }

    return {
      exportedFiles,
      targetDir: path.resolve(targetUnityCampaignDir),
      itemCount: bundle.items.items.length,
      cardCount: bundle.cards.cards.length,
      puppetCount: bundle.puppets.puppets.length,
    };
  }
}
