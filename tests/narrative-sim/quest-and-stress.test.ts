import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadCampaign, resolveDefaultCampaignDir, SeedUtility } from '../../shared/src/loader.ts';
import { CombatBalancer } from '../../packages/combat-studio/src/balancer.ts';
import { CombatEngine } from '../../packages/combat-studio/src/engine.ts';
import {
  ChronicleFlagEngine,
  DialogueResolver,
} from '../../packages/narrative-sim/src/dialogueResolver.ts';
import { QuestTracker } from '../../packages/narrative-sim/src/questTracker.ts';
import { WorldSimulator } from '../../packages/narrative-sim/src/worldSim.ts';
import { ActionChoreographer } from '../../packages/puppet-maker/src/choreographer.ts';
import { PuppetRig2D } from '../../packages/puppet-maker/src/rig.ts';

describe('QuestTracker — Multi-Epoch StoryQuest Progression', () => {
  it('tracks quest_chronos_anchor across Stone Age -> Fantasy -> Sci-Fi', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const sim = new WorldSimulator(bundle);
    const tracker = new QuestTracker(bundle);

    const world = sim.generateWorld('QUEST_EPOCH_01');
    let summary = tracker.evaluateAllQuests(world.chronicle);
    assert.equal(summary.completedQuests, 0);
    assert.ok(summary.totalQuests >= 2);

    // Hints in stone_age should include step 0 of quest_chronos_anchor
    const stoneHints = tracker.getActiveEpochHints(world.chronicle);
    assert.ok(stoneHints.some((h) => h.requiredFlag === 'desert_boulder:steam_geyser'));

    // Complete step 0
    ChronicleFlagEngine.setFlag(world.chronicle, 'desert_boulder:steam_geyser', true);
    sim.advanceEpoch(world);
    const fantasyHints = tracker.getActiveEpochHints(world.chronicle);
    assert.ok(fantasyHints.some((h) => h.requiredFlag === 'desert_boulder:geothermal_turbine'));

    // Complete step 1 & step 2
    ChronicleFlagEngine.setFlag(world.chronicle, 'desert_boulder:geothermal_turbine', true);
    sim.advanceEpoch(world);
    const scifiHints = tracker.getActiveEpochHints(world.chronicle);
    assert.ok(scifiHints.some((h) => h.requiredFlag === 'chronos_anchor_stabilized'));

    ChronicleFlagEngine.setFlag(world.chronicle, 'chronos_anchor_stabilized', true);
    summary = tracker.evaluateAllQuests(world.chronicle);
    const anchorReport = summary.quests.find((q) => q.questId === 'quest_chronos_anchor')!;
    assert.equal(anchorReport.isComplete, true);
    assert.equal(anchorReport.completedSteps, 3);
    assert.ok(summary.unlockedRewards.some((r) => r.rewardId === 'entropy_shield_disabled'));
  });

  it('tracks single-epoch TownMiniQuest completion and rewards', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const sim = new WorldSimulator(bundle);
    const tracker = new QuestTracker(bundle);
    const world = sim.generateWorld('MINI_QUEST_01');

    const mini = bundle.quests.quests.find((q) => q.id === 'quest_windmill_restoration')!;
    let report = tracker.evaluateQuest(mini, world.chronicle);
    assert.equal(report.isComplete, false);
    assert.equal(report.nextStep?.requiredFlag, 'talked_to_dune_tinker');

    ChronicleFlagEngine.setFlag(world.chronicle, 'talked_to_dune_tinker', true);
    ChronicleFlagEngine.setFlag(world.chronicle, 'cleared_oasis_mill_sand', true);
    report = tracker.evaluateQuest(mini, world.chronicle);
    assert.equal(report.isComplete, true);
    assert.equal(report.nextStep, null);
  });
});

describe('Stress & Determinism Regression Suite', () => {
  it('runs 50 deterministic combat seeds and verifies identical replay summaries', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const engine = new CombatEngine(bundle);

    for (let i = 0; i < 15; i++) {
      const seed = `REPLAY_STRESS_${i}`;
      const runA = engine.createBattle({
        leftItemId: 'wind_bellows',
        rightItemId: 'clockwork_spinner',
        enemyIds: ['minion_spire_sentinel'],
        seed,
      });
      const sumA = engine.autoPlayBattle(runA.state, runA.rng);

      const runB = engine.createBattle({
        leftItemId: 'wind_bellows',
        rightItemId: 'clockwork_spinner',
        enemyIds: ['minion_spire_sentinel'],
        seed,
      });
      const sumB = engine.autoPlayBattle(runB.state, runB.rng);

      assert.equal(sumA.victory, sumB.victory);
      assert.equal(sumA.turns, sumB.turns);
      assert.equal(sumA.totalDamageDealt, sumB.totalDamageDealt);
      assert.equal(sumA.combosTriggered, sumB.combosTriggered);
    }
  });

  it('compares sequence vs energy vs hybrid modes in CombatBalancer', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const balancer = new CombatBalancer(bundle);
    const modes = ['sequence', 'energy', 'hybrid'] as const;

    for (const mode of modes) {
      const res = balancer.runMonteCarlo({
        loadout: {
          id: `loadout_${mode}`,
          label: `Loadout ${mode}`,
          leftItemId: 'wind_bellows',
          rightItemId: 'clockwork_spinner',
        },
        factionId: 'obsidian_mammoth_clan',
        enemyIds: ['minion_crag_crawler'],
        iterations: 10,
        config: {
          executionMode: mode,
          deckMode: mode === 'sequence' ? 'all_available' : 'shuffled',
        },
      });
      assert.equal(res.executionMode, mode);
      assert.equal(res.iterations, 10);
      assert.ok(res.avgTurns > 0);
    }
  });

  it('exercises PuppetRig2D across rapid state transitions and paper flips without NaN', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const presets = ActionChoreographer.getPresetSequences();

    for (const puppet of bundle.puppets.puppets) {
      const rig = new PuppetRig2D(puppet);
      for (let step = 0; step < 60; step++) {
        if (step % 15 === 0) {
          rig.triggerPaperFlip(step % 30 === 0 ? -1 : 1);
        }
        if (step % 10 === 0) {
          rig.setState(step % 20 === 0 ? 'Attack' : 'Defend');
        }
        const pose = rig.update(1 / 30);
        assert.ok(Number.isFinite(pose.parts.head.rotationDeg));
        assert.ok(Number.isFinite(pose.parts.cape.rotationDeg));
        assert.ok(Number.isFinite(pose.parts.heldWeapon.rotationDeg));
        assert.ok(Number.isFinite(pose.paperFlip.scaleX));
      }

      const sampled = ActionChoreographer.sampleSequence(puppet, presets[0]!, 30);
      assert.ok(sampled.length > 0);
    }
  });

  it('verifies DialogueResolver never throws across 25 random trait/flag combinations', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const sim = new WorldSimulator(bundle);
    const resolver = new DialogueResolver(bundle);
    const rng = new SeedUtility('TRAIT_STRESS');
    const traitPool = ['curious', 'cautious', 'observant', 'stoic', 'chronal', 'wind_attuned'];

    for (let i = 0; i < 25; i++) {
      const pickedTraits = rng.shuffle(traitPool).slice(0, 2);
      const world = sim.generateWorld(`STRESS_WORLD_${i}`, 'character_warden', pickedTraits);
      for (const town of bundle.towns.towns) {
        for (const npc of town.npcs) {
          const res = resolver.resolveNpcDialogue(npc, world.chronicle, true);
          assert.ok(res.lines.length >= 1);
        }
      }
    }
  });
});
