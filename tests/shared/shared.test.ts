import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  loadCampaign,
  resolveDefaultCampaignDir,
  saveCampaignFile,
  SeedUtility,
} from '../../shared/src/loader.ts';
import type { CampaignBundle } from '../../shared/src/schemas.ts';
import { validateCampaign } from '../../shared/src/validator.ts';

function cloneBundle(bundle: CampaignBundle): CampaignBundle {
  return JSON.parse(JSON.stringify(bundle)) as CampaignBundle;
}

describe('SeedUtility', () => {
  it('produces deterministic sequences for identical string seeds', () => {
    const a = new SeedUtility('LOOP_ALPHA_01');
    const b = new SeedUtility('LOOP_ALPHA_01');
    const seqA = Array.from({ length: 12 }, () => a.nextFloat());
    const seqB = Array.from({ length: 12 }, () => b.nextFloat());
    assert.deepEqual(seqA, seqB);
  });

  it('produces distinct sequences for different seeds', () => {
    const a = new SeedUtility('SEED_ONE');
    const b = new SeedUtility('SEED_TWO');
    const seqA = Array.from({ length: 6 }, () => a.nextInt(0, 10000));
    const seqB = Array.from({ length: 6 }, () => b.nextInt(0, 10000));
    assert.notDeepEqual(seqA, seqB);
  });

  it('respects nextInt bounds across 200 samples', () => {
    const rng = new SeedUtility(123456);
    for (let i = 0; i < 200; i++) {
      const val = rng.nextInt(3, 9);
      assert.ok(val >= 3 && val < 9, `Expected ${val} in [3, 9)`);
    }
    assert.equal(rng.nextInt(5, 5), 5);
    assert.equal(rng.nextInt(5, 2), 5);
  });

  it('shuffles without mutating the source array', () => {
    const rng = new SeedUtility('SHUFFLE_TEST');
    const source = [1, 2, 3, 4, 5, 6, 7, 8];
    const snapshot = [...source];
    const shuffled = rng.shuffle(source);
    assert.deepEqual(source, snapshot);
    assert.equal(shuffled.length, source.length);
    assert.deepEqual([...shuffled].sort((x, y) => x - y), source);
  });

  it('weightedPick favors higher weights deterministically', () => {
    const rng = new SeedUtility('WEIGHT_TEST');
    const items = [
      { id: 'rare', w: 5 },
      { id: 'common', w: 95 },
    ];
    let commonCount = 0;
    for (let i = 0; i < 200; i++) {
      const picked = rng.weightedPick(items, (x) => x.w);
      if (picked?.id === 'common') commonCount += 1;
    }
    assert.ok(commonCount > 170, `Expected commonCount > 170, got ${commonCount}`);
    assert.equal(rng.weightedPick([], () => 1), undefined);
  });

  it('rollDice parses standard NdM notation', () => {
    const rng = new SeedUtility('DICE_TEST');
    for (let i = 0; i < 50; i++) {
      const roll = rng.rollDice('2d6');
      assert.ok(roll >= 2 && roll <= 12, `2d6 out of range: ${roll}`);
    }
    assert.equal(rng.rollDice('invalid'), 0);
  });

  it('fork creates independent deterministic child RNGs', () => {
    const parentA = new SeedUtility('PARENT');
    const parentB = new SeedUtility('PARENT');
    const childA = parentA.fork('combat');
    const childB = parentB.fork('combat');
    assert.equal(childA.nextInt(0, 100000), childB.nextInt(0, 100000));
  });
});

describe('Campaign Loader & Saver', () => {
  it('loads BaseCampaign with all 12 core schemas and SequenceBattle configs', () => {
    const dir = resolveDefaultCampaignDir();
    const bundle = loadCampaign(dir);
    assert.equal(bundle.manifest.campaignId, 'base_campaign');
    assert.equal(bundle.epochs.epochs.length, 3);
    assert.equal(bundle.epochs.biomes.length, 4);
    assert.ok(bundle.items.items.length >= 2);
    assert.ok(bundle.cards.cards.length >= 6);
    assert.ok(bundle.combos.combos.length >= 4);
    assert.ok(bundle.statuses.statuses.length >= 5);
    assert.equal(bundle.factions.factions.length, 3);
    assert.ok(bundle.events.events.length >= 4);
    assert.ok(bundle.quests.quests.length >= 2);
    assert.ok(bundle.towns.towns.length >= 4);
    assert.ok(bundle.interactables.interactables.length >= 4);
    assert.ok(bundle.puppets.puppets.length >= 2);
    assert.ok(bundle.sequenceRules !== undefined);
    assert.ok(bundle.sequenceEnemies !== undefined);
  });

  it('throws a descriptive error when a required campaign file is missing', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-missing-'));
    try {
      assert.throws(() => loadCampaign(tmpDir), /Missing required campaign file/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('saveCampaignFile writes formatted JSON into a target directory', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-save-'));
    try {
      const outPath = saveCampaignFile(tmpDir, 'nested/test.json', { hello: 'epoch' });
      assert.ok(fs.existsSync(outPath));
      const parsed = JSON.parse(fs.readFileSync(outPath, 'utf8')) as { hello: string };
      assert.equal(parsed.hello, 'epoch');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Campaign Validator', () => {
  it('validates BaseCampaign cleanly with zero errors', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const report = validateCampaign(bundle);
    assert.equal(report.isValid, true, JSON.stringify(report.errors));
    assert.equal(report.errors.length, 0);
    assert.equal(report.stats.epochCount, 3);
    assert.equal(report.stats.biomeCount, 4);
  });

  it('detects missing starting card and item references in manifest.json', () => {
    const bundle = cloneBundle(loadCampaign(resolveDefaultCampaignDir()));
    bundle.manifest.startingSeedRules.startingUtilityCardIds.push('nonexistent_card');
    bundle.manifest.startingSeedRules.startingItemIds.push('nonexistent_item');
    const report = validateCampaign(bundle);
    assert.equal(report.isValid, false);
    assert.ok(report.errors.some((e) => e.code === 'MANIFEST_MISSING_CARD'));
    assert.ok(report.errors.some((e) => e.code === 'MANIFEST_MISSING_ITEM'));
  });

  it('detects missing faction and epoch references in epochs.json and factions.json', () => {
    const bundle = cloneBundle(loadCampaign(resolveDefaultCampaignDir()));
    bundle.epochs.epochs[0]!.bossFactionId = 'ghost_faction';
    bundle.epochs.landmarkTransformations[0]!.triggerEpochId = 'ghost_epoch';
    bundle.factions.factions[0]!.epochId = 'ghost_epoch_2';
    const report = validateCampaign(bundle);
    assert.equal(report.isValid, false);
    assert.ok(report.errors.some((e) => e.code === 'EPOCH_MISSING_FACTION'));
    assert.ok(report.errors.some((e) => e.code === 'XFORM_MISSING_EPOCH'));
    assert.ok(report.errors.some((e) => e.code === 'FACTION_MISSING_EPOCH'));
  });

  it('detects duplicate item/card IDs and negative cooldowns', () => {
    const bundle = cloneBundle(loadCampaign(resolveDefaultCampaignDir()));
    bundle.items.items.push({ ...bundle.items.items[0]! });
    const cardCopy = { ...bundle.cards.cards[0]!, sequence: { link: 'Linker' as const, cooldown: -2 } };
    bundle.cards.cards.push(cardCopy);
    const report = validateCampaign(bundle);
    assert.equal(report.isValid, false);
    assert.ok(report.errors.some((e) => e.code === 'DUPLICATE_ITEM_ID'));
    assert.ok(report.errors.some((e) => e.code === 'DUPLICATE_CARD_ID'));
    assert.ok(report.errors.some((e) => e.code === 'CARD_NEGATIVE_COOLDOWN'));
  });

  it('detects missing quest, town, interactable, and puppet references', () => {
    const bundle = cloneBundle(loadCampaign(resolveDefaultCampaignDir()));
    bundle.quests.quests[0]!.steps[0]!.epochId = 'bad_epoch';
    bundle.quests.quests[0]!.steps[0]!.rewardType = 'UtilityCard';
    bundle.quests.quests[0]!.steps[0]!.rewardId = 'bad_card';
    bundle.towns.towns[0]!.biomeId = 'bad_biome';
    bundle.towns.towns[0]!.npcs[0]!.puppetId = 'bad_puppet';
    bundle.interactables.interactables[0]!.scenarios[0]!.rewardCardId = 'bad_reward';
    const report = validateCampaign(bundle);
    assert.equal(report.isValid, false);
    assert.ok(report.errors.some((e) => e.code === 'QUEST_MISSING_EPOCH'));
    assert.ok(report.errors.some((e) => e.code === 'QUEST_MISSING_CARD_REWARD'));
    assert.ok(report.errors.some((e) => e.code === 'TOWN_MISSING_BIOME'));
    assert.ok(report.errors.some((e) => e.code === 'NPC_MISSING_PUPPET'));
    assert.ok(report.errors.some((e) => e.code === 'SCENARIO_MISSING_REWARD_CARD'));
  });

  it('detects puppet face state inheritance cycles and missing parents', () => {
    const bundle = cloneBundle(loadCampaign(resolveDefaultCampaignDir()));
    const bear = bundle.puppets.puppets.find((p) => p.id === 'bear')!;
    bear.face!.states['cycle_a'] = { inherits: 'cycle_b', layers: {} };
    bear.face!.states['cycle_b'] = { inherits: 'cycle_a', layers: {} };
    bear.face!.states['orphan'] = { inherits: 'does_not_exist', layers: {} };
    const report = validateCampaign(bundle);
    assert.equal(report.isValid, false);
    assert.ok(report.errors.some((e) => e.code === 'PUPPET_FACE_CYCLE'));
    assert.ok(report.errors.some((e) => e.code === 'PUPPET_FACE_MISSING_PARENT'));
  });
});
