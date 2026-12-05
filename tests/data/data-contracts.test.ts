/**
 * Data contracts: the JSON structure of every combat / sequence-battle data
 * file (master and playground), plus a golden "shape" snapshot of the master
 * files so renamed, removed or retyped fields are caught.
 *
 * When you change the structure on purpose, refresh the snapshot with:
 *   UPDATE_DATA_SHAPES=1 npm test
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DataRepository } from '../../shared/src/repository.ts';
import { validateCampaign } from '../../shared/src/validator.ts';
import { checkSequenceData, LINK_ROLES, PATTERN_CONDITIONS, STRUCTURAL_TYPES, TELEGRAPH_MODES } from '../../packages/combat-studio/src/dataChecks.ts';
import {
  assertValid,
  dataId,
  MASTER_DIR,
  nonNegative,
  PLAYGROUND_DIR,
  positiveInt,
  readJson,
  shapeLines,
  type Check,
} from './helpers.ts';

// ---------------------------------------------------------------------------
// Structure contracts
// ---------------------------------------------------------------------------

const effect: Check = {
  shape: {
    type: 'string',
    value: 'number',
    target: 'string',
    'repeat?': positiveInt,
    'statusId?': 'string',
    'valueSource?': 'string',
    'ignoresBlock?': 'boolean',
    'cardId?': 'string',
    'to?': { oneOf: ['self', 'opponent'] },
  },
};

const sequence: Check = {
  shape: {
    'link?': { oneOf: LINK_ROLES },
    'cooldown?': nonNegative,
    'canStartChain?': 'boolean',
    'canFollowTags?': 'string[]',
    'allowsNextCard?': 'boolean',
    'canSpliceAfterAny?': 'boolean',
    'canFollowFinisher?': 'boolean',
    'breaksChain?': 'boolean',
    'breaksFlow?': 'boolean',
    'kind?': 'string',
    'nextCard?': 'object',
    'effects?': { arrayOf: effect },
    'upgradedEffects?': { arrayOf: effect },
    'timing?': 'object',
    'roll?': 'object',
  },
};

/** Curse config: closed (a typo here would silently do nothing). */
const curse: Check = {
  closed: true,
  shape: {
    enter: { anyOf: [{ oneOf: ['first', 'last', 'middle'] }, positiveInt] },
    'movement?': { oneOf: ['static', 'advance'] },
    'duration?': { anyOf: [{ oneOf: [null] }, positiveInt] },
  },
};

const card: Check = {
  shape: {
    id: dataId,
    name: 'string',
    cost: 'number',
    category: { oneOf: ['ItemCard', 'UtilityCard', 'BasicCard', 'CurseCard'] },
    tags: 'string[]',
    effects: { arrayOf: effect },
    xpToUpgrade: 'number',
    'description?': 'string',
    'origin?': { oneOf: ['master', 'playground'] },
    'upgradedEffects?': { arrayOf: effect },
    'sequence?': sequence,
    'consumeOnPlay?': 'boolean',
    'cardLifecycle?': { oneOf: ['Persistent', 'OneOff'] },
    'energyCost?': 'number',
    'cooldownTurns?': nonNegative,
    'targetType?': 'string',
    'action?': 'string',
    'curse?': curse,
    'conceals?': 'boolean',
  },
};

const trigger: Check = { shape: { id: 'string', event: 'string', actions: 'array', 'conditions?': 'object' } };

const item: Check = {
  shape: {
    id: dataId,
    name: 'string',
    cardPackIds: 'string[]',
    triggers: { arrayOf: trigger },
    'description?': 'string',
    'origin?': { oneOf: ['master', 'playground'] },
    'overworldKeyTag?': 'string',
    'handsRequired?': 'integer',
    'durability?': 'number',
  },
};

const intent: Check = { shape: { id: 'string', type: 'string', value: 'number', description: 'string', 'statusId?': 'string' } };

const enemy: Check = {
  shape: {
    id: dataId,
    name: 'string',
    maxHp: positiveInt,
    staggerThreshold: nonNegative,
    staggerCondition: 'string',
    intents: { arrayOf: intent },
    'phaseThresholds?': 'array',
  },
};

const faction: Check = {
  shape: {
    id: dataId,
    name: 'string',
    epochId: 'string',
    boss: enemy,
    minions: { arrayOf: enemy },
    'origin?': { oneOf: ['master', 'playground'] },
    'fleeDifficulty?': 'number',
  },
};

const structuralRule: Check = {
  closed: true,
  shape: { type: { oneOf: STRUCTURAL_TYPES }, 'value?': 'number', 'tag?': 'string', 'label?': 'string' },
};

const level: Check = { closed: true, shape: { level: positiveInt, slots: positiveInt, 'maxHp?': positiveInt } };

const pattern: Check = {
  closed: true,
  shape: {
    id: 'string',
    cards: { arrayOf: 'string', nonEmpty: true },
    'weight?': nonNegative,
    'when?': {
      closed: true,
      shape: Object.fromEntries(
        PATTERN_CONDITIONS.map((k) => [`${k}?`, k === 'opponentCursed' || k === 'canCurse' ? 'boolean' : 'number'])
      ) as Record<string, Check>,
    },
  },
};

const phase: Check = {
  closed: true,
  shape: {
    hpPercent: 'number',
    'name?': 'string',
    'banner?': 'string',
    'cleanseDebuffs?': 'boolean',
    'block?': 'number',
    'intents?': { arrayOf: intent },
    'structural?': { arrayOf: structuralRule },
  },
};

/** Per-enemy sequence-battle config: closed so misspelled sections are caught. */
const sequenceEnemy: Check = {
  closed: true,
  shape: {
    id: dataId,
    'flee?': 'object',
    'structural?': { arrayOf: structuralRule },
    'phases?': { arrayOf: phase },
    'levels?': { arrayOf: level },
    'telegraph?': { oneOf: TELEGRAPH_MODES },
    'deck?': 'string[]',
    'patterns?': { arrayOf: pattern },
  },
};

const manifest: Check = {
  shape: {
    campaignId: 'string',
    title: 'string',
    'executionMode?': { oneOf: ['sequence', 'energy', 'hybrid'] },
    'actionCommandsEnabled?': 'boolean',
    startingSeedRules: {
      shape: {
        allowCustomSeed: 'boolean',
        defaultSeedPrefix: 'string',
        startingCorruption: 'number',
        maxCorruption: 'number',
        activeBiomeCount: 'integer',
        combatSlotCount: 'integer',
        maxHandSlots: 'integer',
        startingItemIds: 'string[]',
        startingUtilityCardIds: 'string[]',
        'sequenceSlots?': positiveInt,
      },
    },
  },
};

const rules: Check = {
  shape: {
    defaultItemCooldown: nonNegative,
    emptyHandCardId: 'string',
    handFlow: { shape: { enabled: 'boolean', bonusPerStep: 'number', maxStreak: 'integer', oneOffsKeepStreak: 'boolean' } },
    maxPlaysPerCard: positiveInt,
    maxStepsPerSequence: positiveInt,
    applyCombos: 'boolean',
    defaultTiming: 'object',
    perfectSequence: 'object',
    flee: 'object',
    'curses?': { closed: true, shape: { max: positiveInt } },
  },
};

const combo: Check = {
  shape: { id: dataId, name: 'string', requiredTagSequence: 'string[]', bonusActions: 'array', 'origin?': { oneOf: ['master', 'playground'] } },
};
const status: Check = { shape: { id: dataId, name: 'string', triggers: { arrayOf: trigger }, 'isDebuff?': 'boolean' } };

const wrap = (key: string, entry: Check): Check => ({ closed: true, shape: { [key]: { arrayOf: entry } } });

/** Every combat / sequence-battle JSON file, what wraps it and how its entries must look. */
const FILES: Array<{ file: string; contract: Check; listKey?: string; playground?: boolean; optional?: boolean }> = [
  { file: path.join(MASTER_DIR, 'manifest.json'), contract: manifest },
  { file: path.join(MASTER_DIR, 'items.json'), contract: wrap('items', item), listKey: 'items' },
  { file: path.join(MASTER_DIR, 'cards.json'), contract: wrap('cards', card), listKey: 'cards' },
  { file: path.join(MASTER_DIR, 'combos.json'), contract: wrap('combos', combo), listKey: 'combos' },
  { file: path.join(MASTER_DIR, 'statuses.json'), contract: wrap('statuses', status), listKey: 'statuses' },
  { file: path.join(MASTER_DIR, 'factions.json'), contract: wrap('factions', faction), listKey: 'factions' },
  { file: path.join(MASTER_DIR, 'SequenceBattle', 'rules.json'), contract: rules },
  { file: path.join(MASTER_DIR, 'SequenceBattle', 'enemies.json'), contract: wrap('enemies', sequenceEnemy), listKey: 'enemies' },
  { file: path.join(MASTER_DIR, 'SequenceBattle', 'enemy_cards.json'), contract: wrap('cards', card), listKey: 'cards' },
  { file: path.join(PLAYGROUND_DIR, 'combat', 'cards.json'), contract: wrap('cards', card), listKey: 'cards', playground: true, optional: true },
  { file: path.join(PLAYGROUND_DIR, 'combat', 'items.json'), contract: wrap('items', item), listKey: 'items', playground: true, optional: true },
  { file: path.join(PLAYGROUND_DIR, 'combat', 'combos.json'), contract: wrap('combos', combo), listKey: 'combos', playground: true, optional: true },
  { file: path.join(PLAYGROUND_DIR, 'combat', 'test_factions.json'), contract: wrap('factions', faction), listKey: 'factions', playground: true, optional: true },
  { file: path.join(PLAYGROUND_DIR, 'combat', 'enemy_cards.json'), contract: wrap('cards', card), listKey: 'cards', playground: true, optional: true },
  { file: path.join(PLAYGROUND_DIR, 'combat', 'enemy_sequences.json'), contract: wrap('enemies', sequenceEnemy), listKey: 'enemies', playground: true, optional: true },
];

const rel = (f: string) => path.relative(process.cwd(), f);

describe('Data contracts — combat & sequence-battle JSON files', () => {
  for (const spec of FILES) {
    it(`${rel(spec.file)} matches its structure`, () => {
      if (!fs.existsSync(spec.file)) {
        assert.ok(spec.optional, `${rel(spec.file)} is missing`);
        return;
      }
      assertValid(readJson(spec.file), spec.contract, rel(spec.file));
    });

    if (spec.listKey) {
      it(`${rel(spec.file)} has unique ids and the right origin tags`, () => {
        if (!fs.existsSync(spec.file)) return;
        const entries = readJson<Record<string, Array<{ id: string; origin?: string }>>>(spec.file)[spec.listKey!]!;
        const ids = entries.map((e) => e.id);
        const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
        assert.deepEqual(dupes, [], `duplicate ids in ${rel(spec.file)}`);
        for (const e of entries) {
          if (spec.playground) assert.ok(e.origin === undefined || e.origin === 'playground', `${e.id}: playground data must not claim origin '${e.origin}'`);
          else assert.notEqual(e.origin, 'playground', `${e.id}: master data must never be tagged playground`);
        }
      });
    }
  }
});

// ---------------------------------------------------------------------------
// Cross-references (what the engine reads from these files must resolve)
// ---------------------------------------------------------------------------

describe('Data integrity — references between files', () => {
  const repo = new DataRepository();
  for (const scope of ['master', 'merged'] as const) {
    it(`sequence-battle data is consistent (${scope} scope)`, () => {
      const issues = checkSequenceData(repo.loadScope(scope));
      assert.deepEqual(issues, [], issues.map((i) => `${i.file} ${i.id ?? ''}: ${i.message}`).join('\n'));
    });
  }
  it('campaign-wide references are valid with playground data merged in', () => {
    const report = validateCampaign(repo.loadScope('merged'));
    assert.deepEqual(report.errors, []);
  });
});

// ---------------------------------------------------------------------------
// Golden shapes of the master files
// ---------------------------------------------------------------------------

const GOLDEN = path.join(process.cwd(), 'tests', 'data', 'golden', 'combat-data-shapes.json');
const SHAPE_FILES = [
  'manifest.json',
  'items.json',
  'cards.json',
  'combos.json',
  'statuses.json',
  'factions.json',
  'SequenceBattle/rules.json',
  'SequenceBattle/enemies.json',
  'SequenceBattle/enemy_cards.json',
];
/** Subtrees owned by other tools (item visuals are edited by the Puppet Maker) are left out. */
const ignoreOwnedElsewhere = (p: string) => p === 'items[].held' || p.startsWith('items[].held.');

describe('Data shapes — master files keep their structure', () => {
  const current: Record<string, string[]> = {};
  for (const f of SHAPE_FILES) current[f] = shapeLines(readJson(path.join(MASTER_DIR, f)), ignoreOwnedElsewhere);

  if (process.env['UPDATE_DATA_SHAPES']) {
    fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
    fs.writeFileSync(GOLDEN, `${JSON.stringify(current, null, 2)}\n`, 'utf8');
  }
  const golden = fs.existsSync(GOLDEN) ? readJson<Record<string, string[]>>(GOLDEN) : {};

  for (const f of SHAPE_FILES) {
    it(`${f} matches the golden shape`, () => {
      const want = golden[f];
      assert.ok(want, `no golden shape for ${f} — run UPDATE_DATA_SHAPES=1 npm test`);
      const added = current[f]!.filter((l) => !want.includes(l));
      const removed = want.filter((l) => !current[f]!.includes(l));
      assert.ok(
        added.length === 0 && removed.length === 0,
        `${f} changed structure.\n  added:   ${added.join('\n           ') || '-'}\n  removed: ${removed.join('\n           ') || '-'}\n` +
          'If this change is intended, refresh the snapshot: UPDATE_DATA_SHAPES=1 npm test'
      );
    });
  }
});
