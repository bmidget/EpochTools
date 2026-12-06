import fs from 'node:fs';
import path from 'node:path';
import { loadCampaign, saveCampaignFile } from './loader.ts';
import type {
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

  public loadScope(scope: DataScope): CampaignBundle {
    const master = this.loadMaster();
    if (scope === 'master') {
      return master;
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

    return {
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
