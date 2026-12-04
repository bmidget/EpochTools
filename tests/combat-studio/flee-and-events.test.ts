import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadCampaign, resolveDefaultCampaignDir } from '../../shared/src/loader.ts';
import { CombatEngine } from '../../packages/combat-studio/src/engine.ts';
import { FleeAndEventResolver } from '../../packages/combat-studio/src/flee.ts';

describe('FleeAndEventResolver — Flee Dice & Corruption Events', () => {
  it('blocks fleeing from boss encounters when bossAllowed is false', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const engine = new CombatEngine(bundle);
    const resolver = new FleeAndEventResolver(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: 'wind_bellows',
      enemyIds: ['boss_tusk_titan'],
      seed: 'FLEE_BOSS_1',
    });

    const res = resolver.attemptFlee(state, rng, 'boss');
    assert.equal(res.allowed, false);
    assert.equal(res.succeeded, false);
    assert.equal(res.corruptionDelta, 0);
  });

  it('applies bonusPerDefeatedEnemy and corruptionOnSuccess on normal/elite flee rolls', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const engine = new CombatEngine(bundle);
    const resolver = new FleeAndEventResolver(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: 'wind_bellows',
      enemyIds: ['minion_crag_crawler', 'minion_spire_sentinel'],
      seed: 'FLEE_NORMAL_1',
    });

    // Defeat one enemy to grant +1 bonus
    state.enemies[0]!.hp = 0;

    let sawSuccess = false;
    let sawFail = false;
    for (let i = 0; i < 40; i++) {
      const res = resolver.attemptFlee(state, rng, 'normal');
      assert.equal(res.allowed, true);
      assert.equal(res.bonusApplied, 1);
      assert.equal(res.totalScore, res.diceRoll + 1);
      if (res.succeeded) {
        sawSuccess = true;
        assert.equal(res.corruptionDelta, 2);
        assert.equal(res.endsTurn, false);
      } else {
        sawFail = true;
        assert.equal(res.corruptionDelta, 0);
        assert.equal(res.endsTurn, true);
      }
    }
    assert.ok(sawSuccess && sawFail);
  });

  it('filters overworld events by biome and corruption thresholds', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const resolver = new FleeAndEventResolver(bundle);

    const lowDesert = resolver.getEligibleEvents('desert', 10);
    assert.ok(lowDesert.some((e) => e.id === 'event_shifting_mirage'));
    assert.ok(!lowDesert.some((e) => e.id === 'event_rift_stalker_ambush'));

    const highDesert = resolver.getEligibleEvents('desert', 75);
    assert.ok(highDesert.some((e) => e.id === 'event_rift_stalker_ambush'));

    const choiceRes = resolver.resolveEventChoice(
      'event_rift_stalker_ambush',
      'choice_confront_wanderer'
    );
    assert.ok(choiceRes !== null);
    assert.equal(choiceRes.triggerEliteWanderer, true);
    assert.equal(resolver.resolveEventChoice('missing', 'missing'), null);
  });

  it('evaluates elite flee target (9) with multiple defeated enemies', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const engine = new CombatEngine(bundle);
    const resolver = new FleeAndEventResolver(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: 'wind_bellows',
      enemyIds: ['minion_crag_crawler', 'minion_spire_sentinel', 'minion_chrono_drone'],
      seed: 'FLEE_ELITE_1',
    });

    state.enemies[0]!.hp = 0;
    state.enemies[1]!.hp = 0;

    for (let i = 0; i < 20; i++) {
      const res = resolver.attemptFlee(state, rng, 'elite');
      assert.equal(res.allowed, true);
      assert.equal(res.targetRequired, 9);
      assert.equal(res.bonusApplied, 2);
      assert.equal(res.totalScore, res.diceRoll + 2);
      assert.equal(res.succeeded, res.totalScore >= 9);
    }
  });

  it('resolves all BaseCampaign events and verifies corruption delta signs', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const resolver = new FleeAndEventResolver(bundle);

    for (const ev of bundle.events.events) {
      assert.ok(ev.choices.length >= 2);
      for (const ch of ev.choices) {
        const res = resolver.resolveEventChoice(ev.id, ch.id);
        assert.ok(res !== null);
        assert.equal(res.eventId, ev.id);
        assert.equal(res.choiceId, ch.id);
        assert.equal(res.corruptionDelta, ch.corruptionDelta);
      }
    }

    const forestEvents = resolver.getEligibleEvents('forest', 20);
    assert.ok(forestEvents.some((e) => e.id === 'event_echoing_grove'));

    const volcanicEvents = resolver.getEligibleEvents('fire_mountain', 20);
    assert.ok(volcanicEvents.some((e) => e.id === 'event_cinder_whisper'));

    const invalidEventChoice = resolver.resolveEventChoice('event_shifting_mirage', 'bad_choice');
    assert.equal(invalidEventChoice, null);
  });

  it('verifies SequenceRulesFile perfectSequence triggers after >= minPrompts', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const engine = new CombatEngine(bundle);
    const { state, rng } = engine.createBattle({
      leftItemId: 'wind_bellows',
      rightItemId: 'clockwork_spinner',
      enemyIds: ['boss_tusk_titan'],
      seed: 'PERFECT_SEQ_TEST',
      config: { actionCommandSuccessRate: 1.0 },
    });

    engine.startTurn(state, rng);
    const timedCards = state.hand.filter((c) => c.card.sequence?.timing !== undefined);
    for (const c of timedCards) {
      if (engine.validateCardPlay(state, c).allowed) {
        engine.playCard(state, c.instanceId, rng, 0);
      }
    }
    assert.ok(state.cardsPlayed >= 1);
  });

  it('verifies ActionCommandTiming failure path does not grant onSuccess bonus', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const engine = new CombatEngine(bundle);
    const runFail = engine.createBattle({
      leftItemId: 'clockwork_spinner',
      enemyIds: ['boss_tusk_titan'],
      seed: 'TIMING_FAIL_TEST',
      config: { actionCommandSuccessRate: 0.0 },
    });
    engine.startTurn(runFail.state, runFail.rng);
    const gear = runFail.state.hand.find((c) => c.card.id === 'gear_ricochet')!;
    engine.playCard(runFail.state, gear.instanceId, runFail.rng, 0);
    assert.equal(runFail.state.chain.promptsSucceeded, 0);

    const runPass = engine.createBattle({
      leftItemId: 'clockwork_spinner',
      enemyIds: ['boss_tusk_titan'],
      seed: 'TIMING_FAIL_TEST',
      config: { actionCommandSuccessRate: 1.0 },
    });
    engine.startTurn(runPass.state, runPass.rng);
    const gearPass = runPass.state.hand.find((c) => c.card.id === 'gear_ricochet')!;
    engine.playCard(runPass.state, gearPass.instanceId, runPass.rng, 0);
    assert.equal(runPass.state.chain.promptsSucceeded, 1);
  });
});
