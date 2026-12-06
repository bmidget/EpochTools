import fs from 'node:fs';
import path from 'node:path';
import type {
  CampaignBundle,
  CampaignManifest,
  CardsFile,
  CombosFile,
  EpochsFile,
  EventsFile,
  FactionsFile,
  InteractableDefinition,
  InteractablesFile,
  ItemsFile,
  PuppetsFile,
  PuzzlesFile,
  QuestsFile,
  SequenceEnemiesFile,
  SequenceRulesFile,
  StatusesFile,
  TownsFile,
} from './schemas.ts';

/**
 * Deterministic PRNG matching Unity-style seed hashing (FNV-1a + Mulberry32).
 * Guarantees identical rolls across Node simulation, tests, and browser tools.
 */
export class SeedUtility {
  private state: number;
  public readonly seedString: string;

  constructor(seed: string | number) {
    this.seedString = String(seed);
    this.state = typeof seed === 'number' ? seed >>> 0 : SeedUtility.hashString(seed);
    if (this.state === 0) {
      this.state = 0x6d2b79f5;
    }
  }

  public static hashString(input: string): number {
    let hash = 2166136261 >>> 0;
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  public nextFloat(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  public nextInt(minInclusive: number, maxExclusive: number): number {
    if (maxExclusive <= minInclusive) {
      return minInclusive;
    }
    return minInclusive + Math.floor(this.nextFloat() * (maxExclusive - minInclusive));
  }

  public nextBool(probability = 0.5): boolean {
    return this.nextFloat() < probability;
  }

  public pick<T>(items: readonly T[]): T | undefined {
    if (items.length === 0) {
      return undefined;
    }
    return items[this.nextInt(0, items.length)];
  }

  public shuffle<T>(items: readonly T[]): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i + 1);
      const tmp = copy[i]!;
      copy[i] = copy[j]!;
      copy[j] = tmp;
    }
    return copy;
  }

  public weightedPick<T>(items: readonly T[], getWeight: (item: T) => number): T | undefined {
    if (items.length === 0) {
      return undefined;
    }
    let total = 0;
    for (const item of items) {
      total += Math.max(0, getWeight(item));
    }
    if (total <= 0) {
      return items[0];
    }
    let roll = this.nextFloat() * total;
    for (const item of items) {
      const w = Math.max(0, getWeight(item));
      if (roll < w) {
        return item;
      }
      roll -= w;
    }
    return items[items.length - 1];
  }

  public rollDice(notation: string): number {
    const match = /^(\d+)d(\d+)$/i.exec(notation.trim());
    if (!match) {
      return 0;
    }
    const count = Number.parseInt(match[1] ?? '1', 10);
    const sides = Number.parseInt(match[2] ?? '6', 10);
    let sum = 0;
    for (let i = 0; i < count; i++) {
      sum += this.nextInt(1, sides + 1);
    }
    return sum;
  }

  public fork(label: string): SeedUtility {
    const combined = `${this.seedString}::${label}::${this.nextInt(0, 1_000_000)}`;
    return new SeedUtility(combined);
  }
}

export const REQUIRED_CAMPAIGN_FILES = [
  'manifest.json',
  'epochs.json',
  'items.json',
  'cards.json',
  'combos.json',
  'statuses.json',
  'factions.json',
  'events.json',
  'quests.json',
  'towns.json',
  'interactables.json',
  'puppets.json',
] as const;

function readJsonFile<T>(filePath: string): T {
  const raw = fs.readFileSync(filePath, 'utf8');
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${(err as Error).message}`);
  }
}

function readOptionalJsonFile<T>(filePath: string): T | undefined {
  if (!fs.existsSync(filePath)) {
    return undefined;
  }
  return readJsonFile<T>(filePath);
}

/**
 * Loads all 12 core campaign JSON files (plus optional SequenceBattle configs)
 * from a campaign directory such as `campaigns/BaseCampaign`.
 */
export function loadCampaign(campaignDir: string): CampaignBundle {
  const resolved = path.resolve(campaignDir);

  for (const fileName of REQUIRED_CAMPAIGN_FILES) {
    const fullPath = path.join(resolved, fileName);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Missing required campaign file: ${fullPath}`);
    }
  }

  const manifest = readJsonFile<CampaignManifest>(path.join(resolved, 'manifest.json'));
  const epochs = readJsonFile<EpochsFile>(path.join(resolved, 'epochs.json'));
  const items = readJsonFile<ItemsFile>(path.join(resolved, 'items.json'));
  const cards = readJsonFile<CardsFile>(path.join(resolved, 'cards.json'));
  const combos = readJsonFile<CombosFile>(path.join(resolved, 'combos.json'));
  const statuses = readJsonFile<StatusesFile>(path.join(resolved, 'statuses.json'));
  const factions = readJsonFile<FactionsFile>(path.join(resolved, 'factions.json'));
  const events = readJsonFile<EventsFile>(path.join(resolved, 'events.json'));
  const quests = readJsonFile<QuestsFile>(path.join(resolved, 'quests.json'));
  const towns = readJsonFile<TownsFile>(path.join(resolved, 'towns.json'));
  const interactablesRaw = readJsonFile<InteractablesFile>(path.join(resolved, 'interactables.json'));
  const monumentsRaw = readOptionalJsonFile<{ monuments?: InteractableDefinition[]; interactables?: InteractableDefinition[] }>(
    path.join(resolved, 'monuments.json')
  );
  const byId = new Map<string, InteractableDefinition>();
  for (const item of interactablesRaw.interactables ?? []) {
    if (item?.id) byId.set(item.id, item);
  }
  for (const mon of monumentsRaw?.monuments ?? monumentsRaw?.interactables ?? []) {
    if (!mon?.id) continue;
    const normalized: InteractableDefinition = {
      ...mon,
      name: mon.name || mon.displayName || mon.id,
      displayName: mon.displayName || mon.name || mon.id,
      requiredKeyTag: mon.requiredKeyTag ?? (mon.requiredKeyTags?.[0] ?? ''),
    };
    byId.set(mon.id, normalized);
  }
  const interactables: InteractablesFile = { interactables: Array.from(byId.values()) };
  const puppets = readJsonFile<PuppetsFile>(path.join(resolved, 'puppets.json'));

  const sequenceRules = readOptionalJsonFile<SequenceRulesFile>(
    path.join(resolved, 'SequenceBattle', 'rules.json')
  );
  const sequenceEnemies = readOptionalJsonFile<SequenceEnemiesFile>(
    path.join(resolved, 'SequenceBattle', 'enemies.json')
  );
  const enemyCards = readOptionalJsonFile<CardsFile>(
    path.join(resolved, 'SequenceBattle', 'enemy_cards.json')
  );
  const puzzles = readOptionalJsonFile<PuzzlesFile>(path.join(resolved, 'puzzles.json'));

  return {
    campaignDir: resolved,
    manifest,
    epochs,
    items,
    cards,
    combos,
    statuses,
    factions,
    events,
    quests,
    towns,
    interactables,
    puppets,
    sequenceRules,
    sequenceEnemies,
    enemyCards,
    ...(puzzles ? { puzzles } : {}),
  };
}

/**
 * Writes a formatted JSON file back into the campaign directory.
 */
export function saveCampaignFile(campaignDir: string, fileName: string, data: unknown): string {
  const resolved = path.resolve(campaignDir);
  const targetPath = path.join(resolved, fileName);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  return targetPath;
}

/**
 * Resolves the default BaseCampaign directory relative to the repo root.
 */
export function resolveDefaultCampaignDir(cwd = process.cwd()): string {
  const masterDir = path.resolve(cwd, 'data', 'master', 'BaseCampaign');
  if (fs.existsSync(masterDir)) {
    return masterDir;
  }
  const direct = path.resolve(cwd, 'campaigns', 'BaseCampaign');
  if (fs.existsSync(direct)) {
    return direct;
  }
  const upOne = path.resolve(cwd, '..', 'data', 'master', 'BaseCampaign');
  if (fs.existsSync(upOne)) {
    return upOne;
  }
  const upTwo = path.resolve(cwd, '..', '..', 'data', 'master', 'BaseCampaign');
  if (fs.existsSync(upTwo)) {
    return upTwo;
  }
  return masterDir;
}
