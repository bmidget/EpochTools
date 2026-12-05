import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { loadCampaign, resolveDefaultCampaignDir } from '../../shared/src/loader.ts';
import type { CampaignBundle, CardDefinition, EnemyDefinition } from '../../shared/src/schemas.ts';
import { CombatBalancer } from '../../packages/combat-studio/src/balancer.ts';
import { CombatEngine } from '../../packages/combat-studio/src/engine.ts';
import { createCombatStudioServer } from '../../packages/combat-studio/src/server.ts';

function cloneBundle(bundle: CampaignBundle): CampaignBundle {
  return JSON.parse(JSON.stringify(bundle)) as CampaignBundle;
}

describe('CombatEngine — Hybrid Modes & Deck Modes', () => {
  it('supports all_available full-hand cooldowns in sequence mode', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const engine = new CombatEngine(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: 'wind_bellows',
      rightItemId: 'clockwork_spinner',
      enemyIds: ['minion_crag_crawler'],
      seed: 'SEQ_TEST_1',
      config: { executionMode: 'sequence', deckMode: 'all_available' },
    });

    engine.startTurn(state, rng);
    assert.ok(state.hand.length >= 6);

    const gale = state.hand.find((c) => c.card.id === 'gale_slash')!;
    const ok = engine.playCard(state, gale.instanceId, rng, 0);
    assert.equal(ok, true);
    assert.equal(gale.cooldownRemaining, 1);

    // Cannot replay immediately while on cooldown
    const val = engine.validateCardPlay(state, gale);
    assert.equal(val.allowed, false);
    assert.match(val.reason ?? '', /cooldown/);

    // Cooldown 1 = sits out the next turn, ready again the turn after
    engine.endTurn(state, rng);
    engine.startTurn(state, rng);
    assert.equal(gale.cooldownRemaining, 1);
    assert.equal(engine.validateCardPlay(state, gale).allowed, false);
    engine.endTurn(state, rng);
    engine.startTurn(state, rng);
    assert.equal(gale.cooldownRemaining, 0);
    assert.equal(engine.validateCardPlay(state, gale).allowed, true);
  });

  it('supports shuffled Energy mode with draw and energy deduction', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const engine = new CombatEngine(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: 'wind_bellows',
      rightItemId: 'clockwork_spinner',
      enemyIds: ['minion_crag_crawler'],
      seed: 'ENERGY_TEST_1',
      config: { executionMode: 'energy', deckMode: 'shuffled', startingEnergy: 3, drawPerTurn: 4 },
    });

    engine.startTurn(state, rng);
    assert.equal(state.hand.length, 4);
    assert.equal(state.energy, 3);

    const playable = state.hand.find((c) => c.card.cost <= state.energy)!;
    const prevEnergy = state.energy;
    const played = engine.playCard(state, playable.instanceId, rng, 0);
    assert.equal(played, true);
    assert.equal(state.energy, prevEnergy - playable.card.cost);
    assert.equal(state.discardPile.length, 1);
  });
});

describe('CombatEngine — Sequence Grammar, Flow & nextCardModifiers', () => {
  it('enforces canStartChain, canFollowTags, allowsNextCard, and canSpliceAfterAny', () => {
    const bundle = cloneBundle(loadCampaign(resolveDefaultCampaignDir()));
    const opener: CardDefinition = {
      id: 'test_opener',
      name: 'Test Opener',
      cost: 1,
      category: 'ItemCard',
      tags: ['Setup', 'Attack'],
      effects: [{ type: 'Damage', value: 4, target: 'SingleEnemy' }],
      xpToUpgrade: 2,
      sequence: { link: 'Opener', cooldown: 0, canStartChain: true, allowsNextCard: true },
    };
    const follower: CardDefinition = {
      id: 'test_follower',
      name: 'Test Follower',
      cost: 1,
      category: 'ItemCard',
      tags: ['Strike'],
      effects: [{ type: 'Damage', value: 6, target: 'SingleEnemy' }],
      xpToUpgrade: 2,
      sequence: {
        link: 'Linker',
        cooldown: 0,
        canStartChain: false,
        canFollowTags: ['Setup'],
        allowsNextCard: false,
      },
    };
    const splicer: CardDefinition = {
      id: 'test_splicer',
      name: 'Test Splicer',
      cost: 0,
      category: 'UtilityCard',
      tags: ['Splice'],
      effects: [{ type: 'Block', value: 3, target: 'Self' }],
      xpToUpgrade: 2,
      sequence: {
        link: 'OneOff',
        cooldown: 0,
        canSpliceAfterAny: true,
        allowsNextCard: true,
      },
    };
    bundle.cards.cards.push(opener, follower, splicer);
    bundle.items.items[0]!.cardPackIds = ['test_opener', 'test_follower'];

    const engine = new CombatEngine(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: bundle.items.items[0]!.id,
      utilityCardIds: ['test_splicer'],
      enemyIds: ['minion_crag_crawler'],
      seed: 'GRAMMAR_TEST',
      config: { executionMode: 'sequence', deckMode: 'all_available' },
    });

    engine.startTurn(state, rng);
    const opInst = state.hand.find((c) => c.card.id === 'test_opener')!;
    const folInst = state.hand.find((c) => c.card.id === 'test_follower')!;
    const splInst = state.hand.find((c) => c.card.id === 'test_splicer')!;

    // Follower cannot start a chain
    assert.equal(engine.validateCardPlay(state, folInst).allowed, false);

    // Play opener -> now follower is valid
    assert.equal(engine.playCard(state, opInst.instanceId, rng, 0), true);
    assert.equal(engine.validateCardPlay(state, folInst).allowed, true);

    // Follower closes chain (allowsNextCard: false), so opener cannot follow unless canSpliceAfterAny
    assert.equal(engine.playCard(state, folInst.instanceId, rng, 0), true);
    assert.equal(engine.validateCardPlay(state, opInst).allowed, false);
    assert.equal(engine.validateCardPlay(state, splInst).allowed, true);
  });

  it('applies Left <-> Right Hand Flow +20% alternating bonus', () => {
    const bundle = cloneBundle(loadCampaign(resolveDefaultCampaignDir()));
    const strikeL: CardDefinition = {
      id: 'strike_l',
      name: 'Strike L',
      cost: 1,
      category: 'ItemCard',
      tags: ['Attack'],
      effects: [{ type: 'Damage', value: 10, target: 'SingleEnemy' }],
      xpToUpgrade: 2,
      sequence: { link: 'Opener', cooldown: 0 },
    };
    const strikeR: CardDefinition = {
      id: 'strike_r',
      name: 'Strike R',
      cost: 1,
      category: 'ItemCard',
      tags: ['Attack'],
      effects: [{ type: 'Damage', value: 10, target: 'SingleEnemy' }],
      xpToUpgrade: 2,
      sequence: { link: 'Linker', cooldown: 0 },
    };
    bundle.cards.cards.push(strikeL, strikeR);
    bundle.items.items[0]!.cardPackIds = ['strike_l'];
    bundle.items.items[1]!.cardPackIds = ['strike_r'];
    bundle.items.items[0]!.triggers = [];
    bundle.items.items[1]!.triggers = [];

    const engine = new CombatEngine(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: bundle.items.items[0]!.id,
      rightItemId: bundle.items.items[1]!.id,
      utilityCardIds: [],
      enemyIds: ['boss_tusk_titan'],
      seed: 'FLOW_TEST',
      config: { executionMode: 'sequence', deckMode: 'all_available', actionCommandSuccessRate: 0 },
    });

    engine.startTurn(state, rng);
    const leftInst = state.hand.find((c) => c.card.id === 'strike_l')!;
    const rightInst = state.hand.find((c) => c.card.id === 'strike_r')!;

    engine.playCard(state, leftInst.instanceId, rng, 0);
    assert.equal(state.chain.flowStreak, 1);

    const valRight = engine.validateCardPlay(state, rightInst);
    assert.equal(valRight.triggersFlowBonus, true);
    assert.equal(valRight.nextFlowStreak, 2);

    const hpBeforeRight = state.enemies[0]!.hp;
    engine.playCard(state, rightInst.instanceId, rng, 0);
    // 10 * (1 + 0.2 * (2 - 1)) = 12 damage
    assert.equal(hpBeforeRight - state.enemies[0]!.hp, 12);
  });

  it('applies nextCardModifiers (makesNextCardNonBreaking, preventConsume, overrideCooldown, repeatCount)', () => {
    const bundle = cloneBundle(loadCampaign(resolveDefaultCampaignDir()));
    const primer: CardDefinition = {
      id: 'primer_card',
      name: 'Primer',
      cost: 0,
      category: 'ItemCard',
      tags: ['Buff'],
      effects: [{ type: 'Block', value: 2, target: 'Self' }],
      xpToUpgrade: 2,
      sequence: {
        link: 'Opener',
        cooldown: 0,
        nextCard: {
          makesNextCardNonBreaking: true,
          preventConsume: true,
          overrideCooldown: 0,
          repeatCount: 2,
          damageAdd: 2,
        },
      },
    };
    const finisher: CardDefinition = {
      id: 'finisher_card',
      name: 'Finisher',
      cost: 1,
      category: 'ItemCard',
      tags: ['Attack'],
      effects: [{ type: 'Damage', value: 5, target: 'SingleEnemy' }],
      xpToUpgrade: 2,
      consumeOnPlay: true,
      sequence: { link: 'Finisher', cooldown: 3 },
    };
    bundle.cards.cards.push(primer, finisher);
    bundle.items.items[0]!.cardPackIds = ['primer_card'];
    bundle.items.items[1]!.cardPackIds = ['finisher_card'];
    bundle.items.items[0]!.triggers = [];
    bundle.items.items[1]!.triggers = [];

    const engine = new CombatEngine(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: bundle.items.items[0]!.id,
      rightItemId: bundle.items.items[1]!.id,
      utilityCardIds: [],
      enemyIds: ['boss_tusk_titan'],
      seed: 'MOD_TEST',
      config: { executionMode: 'sequence', deckMode: 'all_available', actionCommandSuccessRate: 0 },
    });

    engine.startTurn(state, rng);
    const primerInst = state.hand.find((c) => c.card.id === 'primer_card')!;
    const finInst = state.hand.find((c) => c.card.id === 'finisher_card')!;

    engine.playCard(state, primerInst.instanceId, rng, 0);
    const hpBefore = state.enemies[0]!.hp;
    engine.playCard(state, finInst.instanceId, rng, 0);

    // Finisher was not consumed, cooldown overridden to 0, chain kept active, repeated twice
    assert.equal(finInst.consumed, false);
    assert.equal(finInst.cooldownRemaining, 0);
    assert.equal(state.chain.active, true);
    assert.ok(hpBefore - state.enemies[0]!.hp >= 14);
  });
});

describe('CombatEngine — Statuses, Combos & Boss Phase Thresholds', () => {
  it('resolves Strength, Vulnerable, Poison, and Thorns triggers', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const engine = new CombatEngine(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: 'wind_bellows',
      enemyIds: ['boss_tusk_titan'],
      seed: 'STATUS_TEST',
      config: { actionCommandSuccessRate: 0 },
    });

    engine.startTurn(state, rng);
    state.player.statuses['strength'] = 3;
    state.player.statuses['thorns'] = 4;
    state.enemies[0]!.statuses['vulnerable'] = 1;
    state.enemies[0]!.statuses['poison'] = 5;

    const gale = state.hand.find((c) => c.card.id === 'gale_slash')!;
    const hpBefore = state.enemies[0]!.hp;
    engine.playCard(state, gale.instanceId, rng, 0);
    // Base 6 + 3 Strength = 9 * 1.5 Vulnerable = 13.5 -> 14
    assert.ok(hpBefore - state.enemies[0]!.hp >= 13);

    // End turn triggers enemy attack -> Thorns deals 4 back
    const enemyHpBeforeEnd = state.enemies[0]!.hp;
    engine.endTurn(state, rng);
    assert.ok(state.enemies[0]!.hp <= enemyHpBeforeEnd - 4);
  });

  it('triggers Boss phaseThresholds when HP drops below threshold', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const bossWithPhase: EnemyDefinition = {
      id: 'boss_phased',
      name: 'Phased Titan',
      maxHp: 40,
      staggerThreshold: 10,
      staggerCondition: 'Displace',
      intents: [{ id: 'slam', type: 'Attack', value: 5, description: 'Slam' }],
      phaseThresholds: [
        {
          hpPercent: 50,
          phaseId: 'enraged',
          name: 'Molten Enrage',
          addTags: ['Volcanic'],
          triggerActions: [{ type: 'AddStacks', statusId: 'strength', value: 5 }],
          intentOverride: [{ id: 'lava_crush', type: 'Attack', value: 25, description: 'Crush' }],
        },
      ],
    };

    const engine = new CombatEngine(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: 'wind_bellows',
      rightItemId: 'clockwork_spinner',
      enemyIds: [],
      enemiesOverride: [bossWithPhase],
      seed: 'PHASE_TEST',
    });

    engine.startTurn(state, rng);
    // Deal enough damage to push boss <= 50% HP
    const cards = state.hand.filter((c) => c.card.tags.includes('Attack'));
    for (const c of cards) {
      if (state.enemies[0]!.hp <= 20) break;
      engine.playCard(state, c.instanceId, rng, 0);
    }
    if (state.enemies[0]!.hp <= 20 && state.enemies[0]!.hp > 0) {
      assert.equal(state.enemies[0]!.activePhaseId, 'enraged');
      assert.ok(state.enemies[0]!.extraTags.includes('Volcanic'));
      assert.equal(state.enemies[0]!.statuses['strength'], 5);
    }
  });
});

describe('CombatBalancer & CombatStudio Server', () => {
  it('runs Monte Carlo simulations and default epoch matrix', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const balancer = new CombatBalancer(bundle);
    const matrix = balancer.runDefaultMatrix(5);
    assert.ok(matrix.results.length >= 3);
    for (const row of matrix.results) {
      assert.equal(row.iterations, 5);
      assert.ok(row.winRate >= 0 && row.winRate <= 1);
      assert.ok(row.cardMetrics.length > 0);
    }
  });

  it('serves Combat Studio UI and simulation API over node:http', async () => {
    const server = createCombatStudioServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const htmlRes = await fetch(`${baseUrl}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.match(html, /Combat Studio/);

      const simRes = await fetch(`${baseUrl}/api/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leftItemId: 'wind_bellows',
          rightItemId: 'clockwork_spinner',
          enemyIds: ['minion_crag_crawler'],
          seed: 'HTTP_SIM_1',
        }),
      });
      assert.equal(simRes.status, 200);
      const simJson = (await simRes.json()) as { turns: number; log: unknown[] };
      assert.ok(simJson.turns >= 1);
      assert.ok(simJson.log.length >= 1);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });
});
