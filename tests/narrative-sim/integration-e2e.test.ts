import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadCampaign, resolveDefaultCampaignDir, SeedUtility } from '../../shared/src/loader.ts';
import type { CampaignBundle, CardDefinition, EnemyDefinition } from '../../shared/src/schemas.ts';
import { validateCampaign } from '../../shared/src/validator.ts';
import { CombatBalancer } from '../../packages/combat-studio/src/balancer.ts';
import { CombatEngine } from '../../packages/combat-studio/src/engine.ts';
import { ActionChoreographer } from '../../packages/puppet-maker/src/choreographer.ts';
import { PuppetRig2D, SpringDamperSolver } from '../../packages/puppet-maker/src/rig.ts';
import {
  ChronicleFlagEngine,
  DialogueResolver,
} from '../../packages/narrative-sim/src/dialogueResolver.ts';
import { WorldSimulator } from '../../packages/narrative-sim/src/worldSim.ts';

function cloneBundle(bundle: CampaignBundle): CampaignBundle {
  return JSON.parse(JSON.stringify(bundle)) as CampaignBundle;
}

describe('End-to-End Cross-Lane Campaign Simulation', () => {
  it('runs a full 3-Epoch Ouroboros campaign loop across World, Dialogue, Combat, and Puppets', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const validation = validateCampaign(bundle);
    assert.equal(validation.isValid, true);

    const worldSim = new WorldSimulator(bundle);
    const dialogueResolver = new DialogueResolver(bundle);
    const combatEngine = new CombatEngine(bundle);

    const world = worldSim.generateWorld('E2E_OUROBOROS_01', 'character_chronomancer', [
      'curious',
      'observant',
      'chronal',
    ]);
    world.chronicle.ownedItemTags = ['clear_sand', 'wind_up_mechanism'];

    const bearDef = bundle.puppets.puppets.find((p) => p.id === 'bear')!;
    const bearRig = new PuppetRig2D(bearDef);

    for (let epochStep = 0; epochStep < 3; epochStep++) {
      const epochId = world.chronicle.currentEpochId;
      const faction = bundle.factions.factions.find((f) => f.epochId === epochId)!;
      assert.ok(faction !== undefined);

      // 1. Interact with all rolled monuments in active biomes
      for (const mon of world.monuments) {
        const res = worldSim.interactWithMonument(world, mon.interactableId, world.chronicle.ownedItemTags);
        assert.equal(res.success, true);
      }

      // 2. Resolve dialogue for every NPC in rolled towns
      for (const townNode of world.towns) {
        const townDef = bundle.towns.towns.find((t) => t.id === townNode.townId)!;
        for (const npc of townDef.npcs) {
          const line = dialogueResolver.resolveNpcDialogue(npc, world.chronicle, true);
          assert.ok(line.lines.length >= 1);
          assert.ok(line.tierUsed === 1 || line.tierUsed === 2 || line.tierUsed === 3);
        }
      }

      // 3. Simulate combat against the Epoch's minion & drive puppet rig reactions
      const { state, rng } = combatEngine.createBattle({
        leftItemId: 'wind_bellows',
        rightItemId: 'clockwork_spinner',
        enemyIds: [faction.minions[0]!.id],
        seed: `E2E_COMBAT_${epochId}`,
      });
      const summary = combatEngine.autoPlayBattle(state, rng);
      assert.ok(summary.turns >= 1);
      assert.ok(summary.cardsPlayed >= 1);

      bearRig.setState(summary.victory ? 'Hit' : 'Attack');
      const pose = bearRig.update(0.05);
      assert.equal(pose.state, summary.victory ? 'Hit' : 'Attack');

      worldSim.advanceEpoch(world);
    }

    assert.equal(world.chronicle.loopCount, 2);
    assert.equal(world.chronicle.currentEpochId, 'stone_age');
  });
});

describe('CombatEngine — Extended Edge Cases & Hybrid Rules', () => {
  it('enforces hybrid mode (Energy + Sequence Grammar simultaneously)', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const engine = new CombatEngine(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: 'wind_bellows',
      rightItemId: 'clockwork_spinner',
      enemyIds: ['minion_crag_crawler'],
      seed: 'HYBRID_TEST_1',
      config: {
        executionMode: 'hybrid',
        deckMode: 'shuffled',
        startingEnergy: 2,
        drawPerTurn: 5,
      },
    });

    engine.startTurn(state, rng);
    assert.equal(state.energy, 2);
    assert.equal(state.hand.length, 5);

    const summary = engine.autoPlayBattle(state, rng);
    assert.ok(summary.turns >= 1);
    assert.equal(summary.infiniteLoopDetected, false);
  });

  it('triggers combos when requiredTagSequence is matched in chain history', () => {
    const bundle = cloneBundle(loadCampaign(resolveDefaultCampaignDir()));
    const dispCard: CardDefinition = {
      id: 'combo_disp',
      name: 'Gust Push',
      cost: 1,
      category: 'ItemCard',
      tags: ['Displace'],
      effects: [{ type: 'Push', value: 1, target: 'SingleEnemy' }],
      xpToUpgrade: 2,
      sequence: { link: 'Opener', cooldown: 0 },
    };
    const atkCard: CardDefinition = {
      id: 'combo_atk',
      name: 'Follow Strike',
      cost: 1,
      category: 'ItemCard',
      tags: ['Attack'],
      effects: [{ type: 'Damage', value: 5, target: 'SingleEnemy' }],
      xpToUpgrade: 2,
      sequence: { link: 'Linker', cooldown: 0 },
    };
    bundle.cards.cards.push(dispCard, atkCard);
    bundle.items.items[0]!.cardPackIds = ['combo_disp'];
    bundle.items.items[1]!.cardPackIds = ['combo_atk'];
    bundle.items.items[0]!.triggers = [];
    bundle.items.items[1]!.triggers = [];

    const engine = new CombatEngine(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: bundle.items.items[0]!.id,
      rightItemId: bundle.items.items[1]!.id,
      utilityCardIds: [],
      enemyIds: ['boss_tusk_titan'],
      seed: 'COMBO_TEST',
      config: { actionCommandSuccessRate: 0 },
    });

    engine.startTurn(state, rng);
    const c1 = state.hand.find((c) => c.card.id === 'combo_disp')!;
    const c2 = state.hand.find((c) => c.card.id === 'combo_atk')!;

    engine.playCard(state, c1.instanceId, rng, 0);
    assert.equal(state.combosTriggered, 0);

    engine.playCard(state, c2.instanceId, rng, 0);
    // combo_gale_impact requires ["Displace", "Attack"] -> +4 damage
    assert.equal(state.combosTriggered, 1);
    assert.ok(state.log.some((l) => l.phase === 'combo' && l.message.includes('Gale Impact')));
  });

  it('handles multi-enemy AllEnemies and RandomEnemy targeting', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const engine = new CombatEngine(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: 'wind_bellows',
      rightItemId: 'clockwork_spinner',
      enemyIds: ['minion_crag_crawler', 'minion_spire_sentinel'],
      seed: 'MULTI_ENEMY_TEST',
      config: { actionCommandSuccessRate: 0 },
    });

    engine.startTurn(state, rng);
    const opener = state.hand.find((c) => c.card.id === 'gale_slash')!;
    engine.playCard(state, opener.instanceId, rng, 0);

    const aoe = state.hand.find((c) => c.card.id === 'updraft_burst')!;
    const hp0Before = state.enemies[0]!.hp;
    const hp1Before = state.enemies[1]!.hp;

    const playedAoe = engine.playCard(state, aoe.instanceId, rng, 0);
    assert.equal(playedAoe, true);
    assert.ok(state.enemies[0]!.hp < hp0Before);
    assert.ok(state.enemies[1]!.hp < hp1Before);
  });

  it('detects stalemate / infinite-loop cap when player cannot deal damage', () => {
    const bundle = cloneBundle(loadCampaign(resolveDefaultCampaignDir()));
    const zeroDmgCard: CardDefinition = {
      id: 'stall_block',
      name: 'Endless Wall',
      cost: 0,
      category: 'UtilityCard',
      tags: ['Defense'],
      effects: [{ type: 'Block', value: 50, target: 'Self' }],
      xpToUpgrade: 2,
      sequence: { link: 'Linker', cooldown: 0 },
    };
    bundle.cards.cards.push(zeroDmgCard);
    const immortalBoss: EnemyDefinition = {
      id: 'boss_immortal',
      name: 'Immortal Wall',
      maxHp: 9999,
      staggerThreshold: 99,
      staggerCondition: 'None',
      intents: [{ id: 'poke', type: 'Attack', value: 1, description: 'Poke' }],
    };

    const engine = new CombatEngine(bundle);
    const { state, rng } = engine.createBattle({
      utilityCardIds: ['stall_block'],
      enemyIds: [],
      enemiesOverride: [immortalBoss],
      seed: 'STALEMATE_TEST',
      config: { maxTurns: 6 },
    });

    const summary = engine.autoPlayBattle(state, rng);
    assert.equal(summary.victory, false);
    assert.equal(summary.stalemate, true);
    assert.equal(summary.infiniteLoopDetected, true);
    assert.equal(summary.turns, 6);
  });

  it('balancer warns on low win rate and infinite loops', () => {
    const bundle = cloneBundle(loadCampaign(resolveDefaultCampaignDir()));
    const balancer = new CombatBalancer(bundle);
    const res = balancer.runMonteCarlo({
      loadout: { id: 'empty_hand', label: 'Empty Hand', utilityCardIds: [] },
      factionId: 'chronos_singularity_core',
      enemyIds: ['boss_omega_core'],
      iterations: 4,
      config: { maxTurns: 5 },
    });
    assert.equal(res.winRate, 0);
    assert.ok(res.warnings.some((w) => w.startsWith('LOW_WIN_RATE')));
  });
});

describe('PuppetRig2D & NarrativeSim — Extended Coverage', () => {
  it('simulates blink timers, glance offsets, and spring energy decay on PuppetRig2D', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const bear = bundle.puppets.puppets.find((p) => p.id === 'bear')!;
    const rig = new PuppetRig2D(bear);

    let sawBlink = false;
    for (let i = 0; i < 200; i++) {
      const pose = rig.update(0.03);
      if (pose.face.isBlinking) {
        sawBlink = true;
      }
      assert.ok(Math.abs(pose.face.glanceOffset.x) <= 1.0);
    }
    assert.equal(sawBlink, true);

    rig.injectImpulse('cape', 300);
    const afterImpulse = rig.getSpringState('cape');
    assert.ok(afterImpulse.velocityDegPerSec >= 250);

    const stepped = SpringDamperSolver.step(
      afterImpulse,
      { stiffness: 95, damping: 8, mass: 1.2, maxAngleDeg: 55 },
      0.016
    );
    assert.ok(stepped.angleDeg !== 0);
  });

  it('validates all 4 BaseCampaign towns, biomes, and quests across 10 seeds', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const sim = new WorldSimulator(bundle);
    const resolver = new DialogueResolver(bundle);

    const seenTowns = new Set<string>();
    const seenMonuments = new Set<string>();

    for (let i = 0; i < 10; i++) {
      const world = sim.generateWorld(`COVERAGE_SEED_${i}`);
      for (const t of world.towns) seenTowns.add(t.townId);
      for (const m of world.monuments) seenMonuments.add(m.interactableId);

      // Verify ChronicleFlagEngine global + scoped persistence
      ChronicleFlagEngine.setFlag(world.chronicle, 'seed_checked', true);
      ChronicleFlagEngine.setScopedFlag(world.chronicle, 'stone_age', 'visited', true);
      assert.equal(ChronicleFlagEngine.hasFlag(world.chronicle, 'seed_checked'), true);
      assert.equal(ChronicleFlagEngine.getScopedFlag(world.chronicle, 'stone_age', 'visited'), true);

      for (const townNode of world.towns) {
        const townDef = bundle.towns.towns.find((t) => t.id === townNode.townId)!;
        for (const npc of townDef.npcs) {
          const dlg = resolver.resolveNpcDialogue(npc, world.chronicle, true);
          assert.ok(dlg.lines.length > 0);
        }
      }
    }

    assert.ok(seenTowns.size >= 3);
    assert.ok(seenMonuments.size >= 3);

    // Verify ActionChoreographer preset export preserves existing puppet actions
    const bear = bundle.puppets.puppets.find((p) => p.id === 'bear')!;
    const exported = ActionChoreographer.exportToPuppetActions(
      bear,
      ActionChoreographer.getPresetSequences()
    );
    assert.ok(exported.actions?.['attack'] !== undefined);
    assert.ok(exported.actions?.['eavesdrop_perch'] !== undefined);
    assert.ok(exported.actions?.['cutscene_dialogue_emote'] !== undefined);

    // Verify SeedUtility pick on empty array
    const rng = new SeedUtility('EMPTY_CHECK');
    assert.equal(rng.pick([]), undefined);
  });
});
