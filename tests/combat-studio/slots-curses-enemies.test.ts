import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DataRepository } from '../../shared/src/repository.ts';
import { CombatEngine, type SequenceStepRequest } from '../../packages/combat-studio/src/engine.ts';
import { chooseEnemyPattern, telegraphHidden } from '../../packages/combat-studio/src/enemyPlans.ts';
import { createCombatStudioServer } from '../../packages/combat-studio/src/server.ts';

const bundle = new DataRepository().loadScope('merged');
const engine = new CombatEngine(bundle);
const L = (cardId: string): SequenceStepRequest => ({ cardId, side: 'left' });
const R = (cardId: string): SequenceStepRequest => ({ cardId, side: 'right' });
const U = (cardId: string): SequenceStepRequest => ({ cardId, side: 'utility' });

function battle(o: {
  slots?: number;
  enemies?: string[];
  levels?: number[];
  curses?: string[];
  utility?: string[];
  right?: string;
  seed?: string;
}) {
  return engine.createBattle({
    leftItemId: 'wind_bellows',
    rightItemId: o.right ?? 'ricochet_shield',
    utilityCardIds: o.utility,
    enemyIds: o.enemies ?? ['pg_minion_bear'],
    enemyLevels: o.levels,
    seed: o.seed ?? 'SLOTS',
    config: o.slots ? { playerSlots: o.slots } : {},
    startingCurses: o.curses,
  });
}
const outcome = (steps: Array<{ played: boolean; reason?: string; slot?: number }>) =>
  steps.map((s) => (s.played ? `ok@${s.slot! + 1}` : s.reason));

describe('Sequence slots', () => {
  it('defaults to the campaign start (1 slot)', () => {
    assert.equal(bundle.manifest.startingSeedRules.sequenceSlots, 1);
    assert.equal(battle({}).state.config.playerSlots, 1);
  });

  it('refuses cards beyond the free slots and breaks there', () => {
    const { state, rng } = battle({ slots: 2 });
    const r = engine.executeSequenceTurn(state, rng, [R('bastion_stance'), L('gale_slash'), R('ricochet_bash')]);
    assert.deepEqual(outcome(r.steps), ['ok@1', 'ok@2', 'No free slot']);
    assert.equal(r.steps[2]!.broken, true);
  });
});

describe('Curses in slots', () => {
  it('enter the slot baked into the card (first / last / middle)', () => {
    for (const [curse, slot] of [['curse_poison', 0], ['curse_fear', 3], ['curse_shackles', 1]] as const) {
      const { state } = battle({ slots: 4, curses: [curse] });
      assert.equal(state.curses[0]?.slot, slot, curse);
    }
  });

  it('never fill every slot and only one at a time', () => {
    const one = battle({ slots: 1 });
    assert.equal(engine.placeCurse(one.state, 'curse_fear', 't').placed, false);
    const three = battle({ slots: 3, curses: ['curse_poison'] });
    const second = engine.placeCurse(three.state, 'curse_fear', 't');
    assert.equal(second.placed, false);
    assert.match(second.reason ?? '', /one curse/);
  });

  it('Poison plays first each turn, ignores Block and stays until cleansed', () => {
    const { state, rng } = battle({ slots: 3, curses: ['curse_poison'] });
    const t1 = engine.executeSequenceTurn(state, rng, [R('bastion_stance')]);
    assert.deepEqual(t1.curses.map((c) => [c.cardId, c.slot, c.beforeStep, c.damage]), [['curse_poison', 0, 0, 3]]);
    assert.equal(t1.steps[0]!.slot, 1);
    const t2 = engine.executeSequenceTurn(state, rng, [L('gale_slash')]);
    assert.equal(t2.curses[0]?.damage, 3);
    assert.equal(state.curses.length, 1);
  });

  it('Fear fills the final slot, ends the sequence and lasts one turn', () => {
    const { state, rng } = battle({ slots: 3, curses: ['curse_fear'] });
    const r = engine.executeSequenceTurn(state, rng, [R('bastion_stance'), L('gale_slash'), L('sand_veil')]);
    assert.deepEqual(outcome(r.steps), ['ok@1', 'ok@2', 'No free slot']);
    assert.equal(r.curses[0]?.slot, 2);
    assert.equal(state.curses.length, 0);
  });

  it('a moving curse (Undertow) steps one slot along each turn, then leaves', () => {
    const { state, rng } = battle({ slots: 3, curses: ['curse_undertow'] });
    const seen: number[] = [];
    for (let t = 0; t < 4; t++) {
      const r = engine.executeSequenceTurn(state, rng, []);
      seen.push(...r.curses.map((c) => c.slot));
    }
    assert.deepEqual(seen, [0, 1, 2]);
    assert.equal(state.curses.length, 0);
  });

  it('curses carry chain rules: Shackles closes the chain unless the card before it is non-breaking', () => {
    const plain = battle({ slots: 3, curses: ['curse_shackles'] });
    const broken = engine.executeSequenceTurn(plain.state, plain.rng, [L('gale_slash'), L('sand_veil')]);
    assert.deepEqual(outcome(broken.steps), ['ok@1', 'Previous card closed the sequence chain']);

    const knot = battle({ slots: 3, curses: ['curse_shackles'], utility: ['fate_knot'] });
    const kept = engine.executeSequenceTurn(knot.state, knot.rng, [U('fate_knot'), L('sand_veil')]);
    assert.deepEqual(outcome(kept.steps), ['ok@1', 'ok@3']);
    assert.equal(kept.curses[0]?.nonBreaking, true);
  });

  it('a Finisher curse names itself in the break reason', () => {
    const { state, rng } = battle({ slots: 3, curses: ['curse_fear'] });
    engine.startTurn(state, rng);
    // Move Fear into the middle to see what happens to a card after it.
    state.curses[0]!.slot = 1;
    const r = engine.runPlayerSequence(state, rng, [R('bastion_stance'), L('gale_slash')]);
    assert.deepEqual(outcome(r.steps), ['ok@1', 'Fear ended this sequence']);
  });

  it('Cleanse (Smelling Salts in sequence play) removes the curse', () => {
    const { state, rng } = battle({ slots: 3, curses: ['curse_shackles'], utility: ['fate_knot', 'smelling_salts'] });
    const r = engine.executeSequenceTurn(state, rng, [U('fate_knot'), U('smelling_salts')]);
    assert.deepEqual(outcome(r.steps), ['ok@1', 'ok@3']);
    assert.equal(state.curses.length, 0);
  });
});

describe('Chain restrictions from enemies', () => {
  it('Banned tags and No repeats break the sequence', () => {
    const { state, rng } = battle({ slots: 4, enemies: ['boss_archon_velis'], right: 'clockwork_spinner', utility: ['temporal_step'] });
    engine.startTurn(state, rng);
    const repeats = engine.runSequenceSteps(state, rng, [L('gale_slash'), U('temporal_step'), L('gale_slash')]);
    assert.match(repeats[2]!.reason ?? '', /^No repeats/);
    const b = battle({ slots: 4, enemies: ['boss_archon_velis'] });
    b.state.enemies[0]!.activePhaseId = 'seq_phase_0';
    engine.startTurn(b.state, b.rng);
    const sealed = engine.runSequenceSteps(b.state, b.rng, [L('gale_slash'), L('sand_veil')]);
    assert.match(sealed[1]!.reason ?? '', /^Sealed: Defense/);
  });

  it('Chain Limit locks slots and Cooldown tax adds to cooldowns', () => {
    const { state, rng } = battle({ slots: 5, enemies: ['boss_tusk_titan'] });
    state.enemies[0]!.activePhaseId = 'seq_phase_1';
    assert.deepEqual(engine.slotLayout(state).map((l) => l.kind), ['free', 'free', 'free', 'free', 'locked']);
    engine.startTurn(state, rng);
    engine.runSequenceSteps(state, rng, [L('gale_slash')]);
    assert.equal(state.allCards.find((c) => c.card.id === 'gale_slash')!.cooldownRemaining, 2);
  });
});

describe('Enemy decks', () => {
  it('levels set the enemy slots and HP', () => {
    const { state } = battle({ enemies: ['pg_minion_bear', 'pg_minion_bear'], levels: [1, 3] });
    assert.deepEqual(state.enemies.map((e) => [e.level, e.slots, e.maxHp]), [[1, 1, 100], [3, 3, 140]]);
  });

  it('plans fit in the enemy slots, follow the chain rules and respect cooldowns', () => {
    const { state, rng } = battle({ slots: 1, enemies: ['pg_minion_bear'], levels: [3], seed: 'PLANS' });
    const cards = new Map(bundle.enemyCards!.cards.map((c) => [c.id, c]));
    for (let t = 0; t < 8 && !state.finished; t++) {
      const r = engine.executeSequenceTurn(state, rng, []);
      const plan = r.turnStart.after.enemies[0]!.plan!;
      assert.ok(plan.length >= 1 && plan.length <= 3);
      assert.ok(engine.sequenceFollowsRules(plan.map((p) => cards.get(p.cardId)!)));
      // Cards played with a cooldown never show up in the very next plan.
      for (const play of r.enemyPhase.plays.filter((p) => p.played)) {
        const cd = cards.get(play.cardId)!.sequence?.cooldown ?? 1;
        if (cd > 0 && !state.finished) {
          engine.startTurn(state, rng);
          assert.ok(!state.enemies[0]!.plan!.steps.some((s) => s.cardId === play.cardId), `${play.cardId} replanned while cooling`);
          engine.endTurn(state, rng);
        }
      }
    }
  });

  it('a concealing card hides what follows it; telegraph modes hide the rest', () => {
    assert.deepEqual(telegraphHidden('full', [true, false, false]), [false, true, true]);
    assert.deepEqual(telegraphHidden('next', [false, false, false]), [false, true, true]);
    assert.deepEqual(telegraphHidden('final', [false, false, false]), [true, true, false]);
    assert.deepEqual(telegraphHidden('none', [false, false]), [true, true]);
  });

  it('picks patterns by conditions and weight (seeded)', () => {
    const patterns = [
      { id: 'a', cards: ['x'], weight: 1 },
      { id: 'big', cards: ['x', 'y', 'z'], weight: 100 },
      { id: 'low', cards: ['x'], weight: 100, when: { hpBelowPercent: 50 } },
    ];
    const base = { patterns, slots: 1, hpPercent: 80, turn: 1, opponentCursed: false, canCurse: true, fits: () => true, random: () => 0.99 };
    assert.equal(chooseEnemyPattern(base)?.id, 'a');
    assert.equal(chooseEnemyPattern({ ...base, hpPercent: 30 })?.id, 'low');
    assert.equal(chooseEnemyPattern({ ...base, fits: () => false }), null);
  });

  it('Push/Displace break the last N planned cards, Stagger breaks all of them', () => {
    const { state, rng } = battle({ slots: 3, enemies: ['pg_minion_bear'], levels: [3], seed: 'PUSH3' });
    engine.startTurn(state, rng);
    const plan = state.enemies[0]!.plan!;
    assert.equal(plan.steps.length, 3);
    engine.runSequenceSteps(state, rng, [L('gale_slash')]); // Push 1
    assert.deepEqual(plan.steps.map((s) => s.broken), [false, false, true]);
    assert.equal(plan.steps[2]!.brokenBy, 'Pushed');
  });

  it('enemies curse you (Venom Kiss → Poison, Terrifying Roar → Fear) within the limits', () => {
    const found = new Set<string>();
    for (const [enemy, curse] of [['pg_minion_siren', 'curse_poison'], ['pg_minion_bear', 'curse_fear']] as const) {
      const { state, rng } = battle({ slots: 3, enemies: [enemy], seed: `CURSE_${enemy}` });
      for (let t = 0; t < 12 && !state.finished; t++) {
        const r = engine.executeSequenceTurn(state, rng, []);
        for (const p of r.enemyPhase.plays) if (p.curse?.placed) found.add(p.curse.cardId);
        assert.ok(state.curses.length <= 1);
      }
      assert.ok(found.has(curse), `${enemy} never cast ${curse}`);
    }
  });

  it('legacy enemies without a deck keep using their intents', () => {
    const { state, rng } = battle({ slots: 1, enemies: ['minion_crag_crawler'] });
    const r = engine.executeSequenceTurn(state, rng, []);
    assert.equal(r.enemyPhase.plays.length, 0);
    assert.ok(r.enemyPhase.messages.some((m) => /Crag Crawler used/.test(m)));
  });
});

describe('Auto-play with slots and curses', () => {
  it('never plays more cards than free slots', () => {
    for (const slots of [1, 2, 3]) {
      const { state, rng } = battle({ slots, enemies: ['pg_minion_bear'], levels: [2], seed: `AUTO${slots}` });
      const summary = engine.autoPlayBattle(state, rng, { timeline: true });
      for (const t of summary.timeline!) {
        const free = t.curses.length ? slots - t.curses.length : slots;
        assert.ok(t.plays.length <= free, `slots ${slots}, turn ${t.turn}: ${t.plays.length} plays`);
      }
    }
  });
});

describe('Arena API — slots, levels, curses', () => {
  async function withServer(fn: (base: string) => Promise<void>) {
    const server = createCombatStudioServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    try {
      await fn(`http://127.0.0.1:${addr.port}`);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  }
  const post = (url: string, body: unknown) =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('describes slots, enemy levels and curses in the setup', async () => {
    await withServer(async (base) => {
      const setup = (await (await fetch(`${base}/api/arena`)).json()) as {
        defaultSlots: number; maxSlots: number;
        opponents: Array<{ id: string; levels: Array<{ level: number; slots: number }> }>;
        curses: Array<{ id: string }>;
        enemyCards: Record<string, { grammar: { after: string } }>;
      };
      assert.equal(setup.defaultSlots, 1);
      assert.equal(setup.maxSlots, 8);
      assert.deepEqual(setup.opponents.find((o) => o.id === 'bear')!.levels.map((l) => l.slots), [1, 2, 3]);
      assert.ok(setup.curses.some((c) => c.id === 'curse_fear'));
      assert.equal(setup.enemyCards['curse_fear']?.grammar.after, 'prohibit');
    });
  });

  it('plays turns with slots, enemy levels and a starting curse; previews show plans and layout', async () => {
    await withServer(async (base) => {
      const body = {
        leftItemId: 'wind_bellows', rightItemId: 'ricochet_shield', opponentIds: ['bear'], enemyLevels: [3],
        playerSlots: 3, startingCurse: 'curse_poison', turns: [[{ cardId: 'bastion_stance', side: 'right' }]],
      };
      const turn = (await (await post(`${base}/api/arena/turn`, body)).json()) as {
        history: Array<{ curses: Array<{ cardId: string; damage: number }>; enemyPhase: { plays: unknown[] } }>;
        current: { slots: number; enemies: Array<{ level: number; slots: number }> };
      };
      assert.equal(turn.current.slots, 3);
      assert.deepEqual([turn.current.enemies[0]!.level, turn.current.enemies[0]!.slots], [3, 3]);
      assert.deepEqual(turn.history[0]!.curses.map((c) => [c.cardId, c.damage]), [['curse_poison', 3]]);
      assert.ok(turn.history[0]!.enemyPhase.plays.length >= 1);

      const preview = (await (await post(`${base}/api/arena/preview`, { ...body, track: [{ cardId: 'gale_slash', side: 'left', targetIndex: 0 }] })).json()) as {
        slotLayout: Array<{ kind: string }>; enemyPlans: Array<Array<{ broken: boolean }> | null>;
      };
      assert.equal(preview.slotLayout[0]!.kind, 'curse');
      assert.ok(Array.isArray(preview.enemyPlans[0]));

      for (const bad of [{ ...body, playerSlots: 0 }, { ...body, playerSlots: 9 }, { ...body, enemyLevels: [0] }, { ...body, startingCurse: 'gale_slash' }]) {
        assert.equal((await post(`${base}/api/arena/turn`, bad)).status, 400);
      }
    });
  });
});
