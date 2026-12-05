/**
 * Interactive Arena — server-side helpers for the Combat Studio "Interactive
 * Battle" tab.
 *
 * Sprites: this module only *references* the existing puppet assets in place
 * (read-only) under `data/master/Sprites` (and `data/playground/sprites`).
 * It deliberately does not import from or modify the puppet-maker package,
 * which is being developed in parallel.
 *
 * Turns are stateless: the client sends the loadout, seed and the full list of
 * turns played so far; the server deterministically replays them from the
 * seed. No battle state is held on the server.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { DataRepository } from '../../../shared/src/repository.ts';
import type {
  CampaignBundle,
  CardDefinition,
  EnemyDefinition,
  ItemDefinition,
} from '../../../shared/src/schemas.ts';
import {
  CombatEngine,
  type BattleSnapshot,
  type CardSequenceGrammar,
  type HandSide,
  type SequenceStepRequest,
  type SequenceTurnResult,
} from './engine.ts';

export const ARENA_MAX_TURNS = 60;
export const ARENA_MAX_ENEMIES = 3;
export const ARENA_MAX_SLOTS = 8;
export const ARENA_MAX_LEVEL = 10;
export const ARENA_MAX_STEPS_PER_TURN = 40;
export const ARENA_DEFAULT_SEED = 'ARENA_01';

export type ArenaVisual =
  | { kind: 'rig'; rigPath: string; heightUnits: number }
  | { kind: 'image'; sprite: string; heightUnits: number };

interface ArenaFighterConfig {
  id: string;
  label: string;
  /** Puppet id in puppets.json used for world-size lookup (optional). */
  puppetId?: string;
  visual: ArenaVisual;
}

interface ArenaOpponentConfig extends ArenaFighterConfig {
  enemyId: string;
}

/** Static Mortimer for now (no rig animation). */
const ARENA_PLAYER: ArenaFighterConfig = {
  id: 'mortimer',
  label: 'Mortimer',
  puppetId: 'mortimer',
  visual: { kind: 'rig', rigPath: 'mortimer/rig.json', heightUnits: 2.432 },
};

/** Opponents map a stage visual onto a combat enemy definition (playground data). */
const ARENA_OPPONENTS: ArenaOpponentConfig[] = [
  {
    id: 'siren',
    label: 'Chained Siren',
    enemyId: 'pg_minion_siren',
    visual: { kind: 'image', sprite: 'Enemies/siren/front.png', heightUnits: 2.3 },
  },
  {
    id: 'bear',
    label: 'Timber Bear',
    enemyId: 'pg_minion_bear',
    puppetId: 'bear',
    visual: { kind: 'rig', rigPath: 'bear/rig.json', heightUnits: 2.015 },
  },
];

const SPRITE_CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

/**
 * Resolves a sprite-relative path to an absolute file inside one of the
 * allowed sprite roots. Returns null for traversal attempts, unknown
 * extensions or missing files.
 */
export function resolveArenaSprite(
  repo: DataRepository,
  relPath: string
): { filePath: string; contentType: string } | null {
  const dot = relPath.lastIndexOf('.');
  const ext = dot >= 0 ? relPath.slice(dot).toLowerCase() : '';
  const contentType = SPRITE_CONTENT_TYPES[ext];
  if (!contentType || relPath.includes('\0')) return null;
  const roots = [repo.masterSpritesDir, path.join(repo.playgroundDir, 'sprites')];
  for (const root of roots) {
    const candidate = resolveInside(root, relPath);
    if (!candidate || !fs.existsSync(candidate)) continue;
    try {
      fs.readFileSync(candidate); // directories (e.g. "foo.png/") throw here
      return { filePath: candidate, contentType };
    } catch {
      continue;
    }
  }
  return null;
}

/** Resolves `rel` under `root`, rejecting anything that escapes the root. */
function resolveInside(root: string, rel: string): string | null {
  const absRoot = path.resolve(root);
  const candidate = path.resolve(absRoot, rel.replace(/^[/\\]+/, ''));
  const inside = candidate.startsWith(absRoot + '/') || candidate.startsWith(absRoot + '\\');
  return inside ? candidate : null;
}

function readRig(repo: DataRepository, rigPath: string): unknown | null {
  const abs = resolveInside(repo.masterSpritesDir, rigPath);
  if (!abs || !fs.existsSync(abs)) return null;
  try {
    return JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch {
    return null;
  }
}

function findEnemy(bundle: CampaignBundle, enemyId: string): EnemyDefinition | null {
  for (const f of bundle.factions.factions) {
    if (f.boss.id === enemyId) return f.boss;
    const m = f.minions.find((x) => x.id === enemyId);
    if (m) return m;
  }
  return null;
}

function describeFighter(repo: DataRepository, bundle: CampaignBundle, cfg: ArenaFighterConfig) {
  const puppetSize = cfg.puppetId
    ? bundle.puppets.puppets.find((p) => p.id === cfg.puppetId)?.size?.height
    : undefined;
  const heightUnits = typeof puppetSize === 'number' ? puppetSize : cfg.visual.heightUnits;
  const visual =
    cfg.visual.kind === 'rig'
      ? { kind: 'rig' as const, heightUnits, rig: readRig(repo, cfg.visual.rigPath) }
      : { kind: 'image' as const, heightUnits, sprite: cfg.visual.sprite };
  return { id: cfg.id, label: cfg.label, visual };
}

/** Sequence-battle levels for an enemy (from SequenceBattle/enemies.json or playground enemy_sequences.json). */
function enemyLevels(bundle: CampaignBundle, enemyId: string) {
  return bundle.sequenceEnemies?.enemies.find((e) => e.id === enemyId)?.levels ?? [];
}

/** Enemy cards (incl. curses) with their chain grammar, for rendering telegraphs and curse slots. */
function enemyCardCatalog(bundle: CampaignBundle) {
  const engine = new CombatEngine(bundle);
  const out: Record<string, CardDefinition & { grammar: CardSequenceGrammar; needsTarget: boolean }> = {};
  for (const c of bundle.enemyCards?.cards ?? []) {
    out[c.id] = { ...c, grammar: engine.describeSequenceGrammar(c), needsTarget: false };
  }
  return out;
}

/** Payload for `GET /api/arena`: stage fighters, opponents and hand options. */
export function getArenaSetup(repo: DataRepository, bundle: CampaignBundle) {
  const engine = new CombatEngine(bundle);
  const enemyCards = enemyCardCatalog(bundle);
  return {
    player: describeFighter(repo, bundle, ARENA_PLAYER),
    opponents: ARENA_OPPONENTS.map((o) => {
      const enemy = findEnemy(bundle, o.enemyId);
      return {
        ...describeFighter(repo, bundle, o),
        enemyId: o.enemyId,
        available: enemy !== null,
        enemy,
        levels: enemyLevels(bundle, o.enemyId),
      };
    }),
    defaultSlots: Math.min(ARENA_MAX_SLOTS, engine.defaultPlayerSlots()),
    maxSlots: ARENA_MAX_SLOTS,
    enemyCards,
    curses: Object.values(enemyCards)
      .filter((c) => c.curse)
      .map((c) => ({ id: c.id, name: c.name, description: (c as { description?: string }).description ?? '' })),
    items: bundle.items.items.map((i) => ({
      id: i.id,
      name: i.name,
      origin: i.origin ?? 'master',
      description: i.description,
      cardPackIds: i.cardPackIds,
    })),
    emptyHandCardId: bundle.sequenceRules?.emptyHandCardId ?? 'punch',
    maxEnemies: ARENA_MAX_ENEMIES,
    defaultSeed: ARENA_DEFAULT_SEED,
  };
}

export interface ArenaTurnRequest {
  leftItemId?: string | null;
  rightItemId?: string | null;
  /** 1..ARENA_MAX_ENEMIES opponents, left-to-right; repeats allowed. */
  opponentIds: string[];
  /** Player sequence slots (simulation variable); default = campaign start. */
  playerSlots?: number;
  /** Level per opponent (same order as opponentIds). */
  enemyLevels?: number[];
  /** Curse card the player starts the battle with (simulation option). */
  startingCurse?: string | null;
  seed?: string;
  turns: SequenceStepRequest[][];
}

export class ArenaRequestError extends Error {}

const HAND_SIDES: HandSide[] = ['left', 'right', 'utility'];

function parseTurnRequest(raw: unknown): ArenaTurnRequest {
  if (!raw || typeof raw !== 'object') throw new ArenaRequestError('Body must be a JSON object');
  const body = raw as Record<string, unknown>;
  // `opponentIds` (array) is preferred; a single legacy `opponentId` is still accepted.
  const opponentIds = Array.isArray(body['opponentIds'])
    ? body['opponentIds']
    : typeof body['opponentId'] === 'string'
      ? [body['opponentId']]
      : null;
  if (!opponentIds || opponentIds.length === 0) {
    throw new ArenaRequestError('opponentIds is required (1 to ' + ARENA_MAX_ENEMIES + ' opponents)');
  }
  if (opponentIds.length > ARENA_MAX_ENEMIES) {
    throw new ArenaRequestError(`Too many opponents (max ${ARENA_MAX_ENEMIES})`);
  }
  if (!opponentIds.every((id): id is string => typeof id === 'string')) {
    throw new ArenaRequestError('opponentIds must be strings');
  }
  const turnsRaw = body['turns'] ?? [];
  if (!Array.isArray(turnsRaw)) throw new ArenaRequestError('turns must be an array');
  if (turnsRaw.length > ARENA_MAX_TURNS) {
    throw new ArenaRequestError(`Too many turns (max ${ARENA_MAX_TURNS})`);
  }
  const turns = turnsRaw.map((turn, t) => parseSteps(turn, `turns[${t}]`));
  const optId = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : null);
  const slots = body['playerSlots'];
  if (slots !== undefined && slots !== null && !(Number.isInteger(slots) && (slots as number) >= 1 && (slots as number) <= ARENA_MAX_SLOTS)) {
    throw new ArenaRequestError(`playerSlots must be 1..${ARENA_MAX_SLOTS}`);
  }
  const levels = body['enemyLevels'];
  if (levels !== undefined && levels !== null &&
      !(Array.isArray(levels) && levels.every((l) => Number.isInteger(l) && l >= 1 && l <= ARENA_MAX_LEVEL))) {
    throw new ArenaRequestError(`enemyLevels must be a list of levels 1..${ARENA_MAX_LEVEL}`);
  }
  return {
    leftItemId: optId(body['leftItemId']),
    rightItemId: optId(body['rightItemId']),
    opponentIds,
    seed: typeof body['seed'] === 'string' && body['seed'] ? body['seed'] : ARENA_DEFAULT_SEED,
    turns,
    ...(typeof slots === 'number' ? { playerSlots: slots } : {}),
    ...(Array.isArray(levels) ? { enemyLevels: levels as number[] } : {}),
    startingCurse: optId(body['startingCurse']),
  };
}

function parseSteps(raw: unknown, label: string): SequenceStepRequest[] {
  if (!Array.isArray(raw)) throw new ArenaRequestError(`${label} must be an array`);
  if (raw.length > ARENA_MAX_STEPS_PER_TURN) {
    throw new ArenaRequestError(`${label} has too many steps (max ${ARENA_MAX_STEPS_PER_TURN})`);
  }
  return raw.map((step: unknown, i: number): SequenceStepRequest => {
    const s = step as Record<string, unknown> | null;
    if (!s || typeof s['cardId'] !== 'string' || !HAND_SIDES.includes(s['side'] as HandSide)) {
      throw new ArenaRequestError(`${label}[${i}] needs cardId and side (left|right|utility)`);
    }
    const target = s['targetIndex'];
    if (
      target !== undefined &&
      target !== null &&
      !(Number.isInteger(target) && (target as number) >= 0 && (target as number) < ARENA_MAX_ENEMIES)
    ) {
      throw new ArenaRequestError(`${label}[${i}].targetIndex must be 0..${ARENA_MAX_ENEMIES - 1}`);
    }
    return typeof target === 'number'
      ? { cardId: s['cardId'], side: s['side'] as HandSide, targetIndex: target }
      : { cardId: s['cardId'], side: s['side'] as HandSide };
  });
}

interface LoadoutColumn {
  item: Pick<ItemDefinition, 'id' | 'name'> | null;
  cards: Array<CardDefinition & { grammar: CardSequenceGrammar; needsTarget: boolean }>;
}

/** A single-target attack: the player picks which enemy it hits. */
export function cardNeedsTarget(card: CardDefinition): boolean {
  const seqEffects = (card.sequence as { effects?: CardDefinition['effects'] } | undefined)?.effects;
  const effects = Array.isArray(seqEffects) ? seqEffects : card.effects;
  return effects.some((e) => e.type === 'Damage' && e.target === 'SingleEnemy');
}

/**
 * `POST /api/arena/turn`: replays all submitted turns from the seed and returns
 * the authoritative loadout, the pre-battle snapshot and each turn's trace.
 * Sending `turns: []` just sets up the battle (used on loadout changes).
 */
/** Builds the battle for a request and replays every submitted turn from the seed. */
function replayArena(bundle: CampaignBundle, req: ArenaTurnRequest) {
  const lineup = req.opponentIds.map((id) => {
    const opponent = ARENA_OPPONENTS.find((o) => o.id === id);
    if (!opponent) throw new ArenaRequestError(`Unknown opponent '${id}'`);
    const enemy = findEnemy(bundle, opponent.enemyId);
    if (!enemy) {
      throw new ArenaRequestError(
        `Enemy '${opponent.enemyId}' is not in this scope (it lives in playground data — use the merged scope)`
      );
    }
    return { opponent, enemy };
  });

  const engine = new CombatEngine(bundle);
  if (req.startingCurse && !engine.enemyCard(req.startingCurse)?.curse) {
    throw new ArenaRequestError(`Unknown curse '${req.startingCurse}'`);
  }
  const { state, rng } = engine.createBattle({
    leftItemId: req.leftItemId ?? undefined,
    rightItemId: req.rightItemId ?? undefined,
    enemyIds: lineup.map((l) => l.enemy.id),
    seed: req.seed ?? ARENA_DEFAULT_SEED,
    config: {
      executionMode: 'sequence',
      deckMode: 'all_available',
      consumeOneOffs: true,
      finisherEndsSequence: true,
      playerSlots: req.playerSlots ?? Math.min(ARENA_MAX_SLOTS, engine.defaultPlayerSlots()),
    },
    enemyLevels: req.enemyLevels,
    startingCurses: req.startingCurse ? [req.startingCurse] : [],
    fillEmptyHands: true,
  });

  const initial = engine.snapshot(state);
  const history: SequenceTurnResult[] = [];
  for (const steps of req.turns) {
    if (state.finished) break;
    history.push(engine.executeSequenceTurn(state, rng, steps));
  }
  return { engine, state, rng, lineup, initial, history };
}

export function runArenaTurns(bundle: CampaignBundle, rawBody: unknown) {
  const req = parseTurnRequest(rawBody);
  const { engine, state, lineup, initial, history } = replayArena(bundle, req);

  const column = (side: HandSide, itemId: string | null | undefined): LoadoutColumn => {
    const item = itemId ? bundle.items.items.find((i) => i.id === itemId) : undefined;
    return {
      item: item ? { id: item.id, name: item.name } : null,
      cards: state.allCards
        .filter((c) => c.handSide === side)
        .map((c) => ({
          ...c.card,
          grammar: engine.describeSequenceGrammar(c.card),
          needsTarget: cardNeedsTarget(c.card),
        })),
    };
  };
  const loadout = {
    left: column('left', req.leftItemId),
    right: column('right', req.rightItemId),
    oneOff: column('utility', null),
  };

  const current: BattleSnapshot = engine.snapshot(state);

  // Between turns, cooldownRemaining is exactly the number of turns still to sit out. -1 = used up.
  const readyNextTurn: Record<string, number> = { ...current.cooldowns };

  return {
    enemies: lineup.map((l, index) => ({
      index,
      opponentId: l.opponent.id,
      enemyId: l.enemy.id,
      label: l.opponent.label,
    })),
    seed: req.seed,
    loadout,
    initial,
    history,
    current,
    nextTurnCooldowns: readyNextTurn,
  };
}

/**
 * `POST /api/arena/preview`: same body as /api/arena/turn plus `track` (the turn
 * being built). Replays the history, then dry-runs the track without the enemy
 * phase to report where the sequence breaks and which hand cards are still
 * available (not cooling down / used up) after it.
 */
export function previewArenaTrack(bundle: CampaignBundle, rawBody: unknown) {
  const req = parseTurnRequest(rawBody);
  const track = parseSteps((rawBody as Record<string, unknown>)['track'] ?? [], 'track');
  const { engine, state, rng } = replayArena(bundle, req);
  const preview = engine.previewSequence(state, rng, track);
  return {
    steps: preview.steps.map((s) => ({
      index: s.index,
      cardId: s.cardId,
      side: s.side,
      played: s.played,
      reason: s.reason,
      broken: s.broken ?? false,
      afterBreak: s.afterBreak ?? false,
      consumed: s.consumed,
    })),
    availability: preview.availability,
    slotLayout: preview.slotLayout,
    curses: preview.curses.map((c) => ({ slot: c.slot, beforeStep: c.beforeStep, cardId: c.cardId, damage: c.damage, nonBreaking: c.nonBreaking })),
    enemyPlans: preview.enemyPlans,
  };
}
