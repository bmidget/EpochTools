/**
 * The integrity checker and the contract/shape helpers must actually catch
 * broken data — each test here breaks one thing on a copy and expects it to be
 * reported.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DataRepository } from '../../shared/src/repository.ts';
import type { CampaignBundle, CardDefinition, EnemyDefinition } from '../../shared/src/schemas.ts';
import { checkSequenceData } from '../../packages/combat-studio/src/dataChecks.ts';
import { shapeLines, validate, type Check } from './helpers.ts';

const base = new DataRepository().loadScope('merged');
const clone = (): CampaignBundle => JSON.parse(JSON.stringify(base)) as CampaignBundle;
const bear = (b: CampaignBundle) => b.sequenceEnemies!.enemies.find((e) => e.id === 'pg_minion_bear')! as EnemyDefinition;
const enemyCard = (b: CampaignBundle, id: string) => b.enemyCards!.cards.find((c) => c.id === id)! as CardDefinition;
const messages = (b: CampaignBundle) => checkSequenceData(b).map((i) => `${i.id ?? ''}: ${i.message}`);
const expectIssue = (b: CampaignBundle, pattern: RegExp) => {
  const found = messages(b);
  assert.ok(found.some((m) => pattern.test(m)), `expected an issue matching ${pattern}, got:\n  ${found.join('\n  ') || '(none)'}`);
};

describe('Integrity checker catches broken sequence-battle data', () => {
  it('starts clean', () => assert.deepEqual(messages(base), []));

  it('deck references a missing enemy card', () => {
    const b = clone();
    bear(b).deck!.push('bear_ghost_card');
    expectIssue(b, /pg_minion_bear: deck references missing enemy card 'bear_ghost_card'/);
  });

  it('pattern uses a card the deck does not have (or not enough copies)', () => {
    const b = clone();
    bear(b).patterns!.push({ id: 'double_maul', cards: ['bear_maul', 'bear_maul'] });
    expectIssue(b, /pattern 'double_maul' uses 'bear_maul' 2x but the deck has 1/);
  });

  it('pattern that breaks the chain rules (card after a Finisher)', () => {
    const b = clone();
    bear(b).patterns!.push({ id: 'bad_order', cards: ['bear_crushing_swipe', 'bear_swipe'] });
    expectIssue(b, /pattern 'bad_order' breaks the chain rules/);
  });

  it('pattern longer than the highest level can hold', () => {
    const b = clone();
    bear(b).deck!.push('bear_swipe');
    bear(b).patterns!.push({ id: 'too_long', cards: ['bear_swipe', 'bear_maul', 'bear_swipe', 'bear_crushing_swipe'] });
    expectIssue(b, /pattern 'too_long' needs 4 slots but the highest level has 3/);
  });

  it('unknown pattern condition, duplicate pattern id, negative weight', () => {
    const b = clone();
    bear(b).patterns!.push({ id: 'swipe', cards: ['bear_swipe'], weight: -1, when: { hpBelowPercnt: 50 } as never });
    expectIssue(b, /unknown condition 'hpBelowPercnt'/);
    expectIssue(b, /pattern 'swipe' id is used twice/);
    expectIssue(b, /weight must be >= 0/);
  });

  it('bad levels: duplicates, zero slots, descending order', () => {
    const b = clone();
    bear(b).levels = [{ level: 2, slots: 2 }, { level: 1, slots: 0 }, { level: 1, slots: 1 }];
    expectIssue(b, /level 1: slots must be an integer >= 1/);
    expectIssue(b, /level 1 is listed twice/);
    expectIssue(b, /ascending order/);
  });

  it('bad telegraph mode and unknown enemy id', () => {
    const b = clone();
    bear(b).telegraph = 'sometimes' as never;
    b.sequenceEnemies!.enemies.push({ id: 'pg_minion_dragon', deck: [] } as unknown as EnemyDefinition);
    expectIssue(b, /telegraph 'sometimes'/);
    expectIssue(b, /'pg_minion_dragon' is not an enemy in any faction/);
  });

  it('curses: missing entry slot, bad movement/duration, wrong category', () => {
    const b = clone();
    enemyCard(b, 'curse_fear').curse = { enter: 'top', movement: 'sideways', duration: 0 } as never;
    enemyCard(b, 'curse_poison').category = 'ItemCard';
    const noConfig = enemyCard(b, 'curse_shackles');
    delete noConfig.curse;
    expectIssue(b, /curse_fear: curse.enter must be first, last, middle or a slot number/);
    expectIssue(b, /curse.movement must be static or advance/);
    expectIssue(b, /curse.duration must be null or an integer >= 1/);
    expectIssue(b, /curse_poison: has a curse config but category is 'ItemCard'/);
    expectIssue(b, /curse_shackles: is a CurseCard without a curse config/);
  });

  it('AddCard to the opponent must point at an existing curse', () => {
    const b = clone();
    enemyCard(b, 'siren_venom_kiss').effects[1]!.cardId = 'bear_swipe';
    enemyCard(b, 'bear_terrifying_roar').effects[0]!.cardId = 'curse_missing';
    expectIssue(b, /siren_venom_kiss: effects\[1\] AddCard to opponent must reference a curse card/);
    expectIssue(b, /bear_terrifying_roar: effects\[0\] AddCard references missing card 'curse_missing'/);
  });

  it('curses never belong in an enemy deck; enemy ids may not collide with player card ids', () => {
    const b = clone();
    bear(b).deck!.push('curse_fear');
    b.enemyCards!.cards.push({ ...enemyCard(b, 'bear_swipe'), id: 'gale_slash' });
    expectIssue(b, /deck contains curse 'curse_fear'/);
    expectIssue(b, /enemy card id 'gale_slash' also exists in cards.json/);
  });

  it('restrictions: unknown type, ChainLimit without value, BanTag without tag', () => {
    const b = clone();
    bear(b).structural = [{ type: 'ChainLimitt' }, { type: 'ChainLimit' }, { type: 'BanTag' }];
    expectIssue(b, /unknown restriction type 'ChainLimitt'/);
    expectIssue(b, /ChainLimit needs a numeric value/);
    expectIssue(b, /BanTag needs a tag/);
  });

  it('player data: bad roles/cooldowns, item packs with missing cards, slot and curse settings', () => {
    const b = clone();
    b.cards.cards[0]!.sequence = { link: 'Closer' as never, cooldown: -1 };
    b.items.items[0]!.cardPackIds.push('no_such_card');
    b.manifest.startingSeedRules.sequenceSlots = 0;
    b.sequenceRules!.curses = { max: 0 };
    expectIssue(b, /sequence.link 'Closer'/);
    expectIssue(b, /sequence.cooldown must be >= 0/);
    expectIssue(b, /cardPackIds references missing card 'no_such_card'/);
    expectIssue(b, /sequenceSlots must be an integer >= 1/);
    expectIssue(b, /curses.max must be an integer >= 1/);
  });
});

describe('Contract and shape helpers catch structural changes', () => {
  const spec: Check = { closed: true, shape: { id: 'string', 'slots?': 'integer' } };

  it('reports missing, mistyped and unknown fields in closed structures', () => {
    assert.deepEqual(validate({ id: 'a', slots: 2 }, spec), []);
    const errors = validate({ slot: 2, slots: 'two' }, spec);
    assert.ok(errors.some((e) => /\$\.id: missing required field/.test(e)));
    assert.ok(errors.some((e) => /\$\.slots: expected integer/.test(e)));
    assert.ok(errors.some((e) => /\$\.slot: unknown field/.test(e)));
  });

  it('shape snapshots change on renamed fields and type changes, not on added content', () => {
    const original = { cards: [{ id: 'a', sequence: { cooldown: 1 } }] };
    const moreContent = { cards: [{ id: 'a', sequence: { cooldown: 1 } }, { id: 'b', sequence: { cooldown: 2 } }] };
    const renamed = { cards: [{ id: 'a', sequence: { coolDown: 1 } }] };
    const retyped = { cards: [{ id: 'a', sequence: { cooldown: '1' } }] };
    assert.deepEqual(shapeLines(moreContent), shapeLines(original));
    assert.notDeepEqual(shapeLines(renamed), shapeLines(original));
    assert.notDeepEqual(shapeLines(retyped), shapeLines(original));
  });
});
