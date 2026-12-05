import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadCampaign, resolveDefaultCampaignDir } from '../../shared/src/loader.ts';
import { DataRepository } from '../../shared/src/repository.ts';
import { CombatEngine } from '../../packages/combat-studio/src/engine.ts';
import { cardNeedsTarget } from '../../packages/combat-studio/src/arena.ts';
import {
  ARENA_ICON_NAMES,
  loadPhosphorIcons,
  toInlineScriptJson,
} from '../../packages/combat-studio/src/icons.ts';
import { createCombatStudioServer } from '../../packages/combat-studio/src/server.ts';

function newBattle(left = 'wind_bellows', right = 'ricochet_shield') {
  const engine = new CombatEngine(loadCampaign(resolveDefaultCampaignDir()));
  const { state, rng } = engine.createBattle({
    leftItemId: left,
    rightItemId: right,
    enemyIds: ['minion_crag_crawler'],
    seed: 'ARENA_TEST',
    config: { executionMode: 'sequence', deckMode: 'all_available', playerSlots: 8 },
  });
  return { engine, state, rng };
}

describe('CombatEngine.executeSequenceTurn (Interactive Arena)', () => {
  it('plays a player-authored sequence in order with Left <-> Right flow bonuses', () => {
    const { engine, state, rng } = newBattle();
    const result = engine.executeSequenceTurn(state, rng, [
      { cardId: 'bastion_stance', side: 'right' },
      { cardId: 'gale_slash', side: 'left' },
      { cardId: 'ricochet_bash', side: 'right' },
    ]);

    assert.equal(result.turn, 1);
    assert.equal(result.steps.length, 3);
    assert.ok(result.steps.every((s) => s.played));
    assert.equal(result.steps[0]!.flowBonus, false);
    assert.equal(result.steps[1]!.flowBonus, true);
    assert.equal(result.steps[1]!.flowStreak, 2);
    assert.equal(result.steps[2]!.flowStreak, 3);
    assert.ok(result.steps[0]!.block > 0);
    assert.ok(result.steps[1]!.damage > 0);
    // Each step carries a snapshot for UI playback; enemy phase ran afterwards.
    assert.ok(result.steps[2]!.after.enemies[0]!.hp < result.turnStart.after.enemies[0]!.hp);
    assert.ok(result.enemyPhase.messages.some((m) => /Turn 1 ended/.test(m)));
  });

  it('breaks the sequence at the first illegal step and skips everything after it', () => {
    const { engine, state, rng } = newBattle();
    const result = engine.executeSequenceTurn(state, rng, [
      { cardId: 'gale_slash', side: 'left' },
      { cardId: 'gale_slash', side: 'left' }, // on cooldown now -> breaks
      { cardId: 'sand_veil', side: 'left' }, // would be legal, but comes after the break
    ]);
    assert.equal(result.steps[0]!.played, true);
    assert.equal(result.steps[1]!.played, false);
    assert.equal(result.steps[1]!.broken, true);
    assert.match(result.steps[1]!.reason ?? '', /cooldown/i);
    assert.equal(result.steps[2]!.played, false);
    assert.equal(result.steps[2]!.afterBreak, true);
    assert.match(result.steps[2]!.reason ?? '', /broken at step 2/);
  });

  it('can still skip illegal steps and continue when stopOnBreak is false', () => {
    const { engine, state, rng } = newBattle();
    const result = engine.executeSequenceTurn(
      state,
      rng,
      [
        { cardId: 'gale_slash', side: 'left' },
        { cardId: 'gale_slash', side: 'right' }, // not equipped on that side
        { cardId: 'sand_veil', side: 'left' },
      ],
      { stopOnBreak: false }
    );
    assert.equal(result.steps[1]!.played, false);
    assert.match(result.steps[1]!.reason ?? '', /not in loadout/i);
    assert.equal(result.steps[1]!.broken, undefined);
    assert.equal(result.steps[2]!.played, true);
  });

  it('rejects a Finisher as the first card of a chain and ends the chain after a Finisher', () => {
    const first = newBattle();
    const rejected = first.engine.executeSequenceTurn(first.state, first.rng, [
      { cardId: 'updraft_burst', side: 'left' },
    ]);
    assert.equal(rejected.steps[0]!.played, false);
    assert.equal(rejected.steps[0]!.broken, true);
    assert.match(rejected.steps[0]!.reason ?? '', /cannot start/);

    const second = newBattle();
    const chained = second.engine.executeSequenceTurn(second.state, second.rng, [
      { cardId: 'bastion_stance', side: 'right' },
      { cardId: 'shield_throw', side: 'right' },
    ]);
    assert.equal(chained.steps[1]!.played, true);
    assert.equal(chained.steps[1]!.chainEnded, true);
  });

  it('reports turn-start effects, and a cooldown-N card sits out exactly the next N turns', () => {
    const { engine, state, rng } = newBattle();
    const before = engine.snapshot(state).enemies[0]!.hp;
    const bastion = { cardId: 'bastion_stance', side: 'right' as const }; // cooldown 1
    const updraft = { cardId: 'updraft_burst', side: 'left' as const }; // cooldown 2 (Finisher)
    const t1 = engine.executeSequenceTurn(state, rng, [bastion, updraft]);
    // Wind Bellows deals damage at turn start before any card is played.
    assert.ok(t1.turnStart.after.enemies[0]!.hp < before);
    assert.ok(t1.steps.every((s) => s.played));

    const played = (steps: Array<{ played: boolean }>) => steps.map((s) => s.played);
    // Turn 2: Bastion (cd 1) sits out.
    assert.deepEqual(played(engine.executeSequenceTurn(state, rng, [bastion]).steps), [false]);
    // Turn 3: Updraft (cd 2) is still sitting out.
    assert.deepEqual(played(engine.executeSequenceTurn(state, rng, [updraft]).steps), [false]);
    // Turn 4: both are back.
    const t4 = engine.executeSequenceTurn(state, rng, [bastion, updraft]);
    assert.equal(t4.turn, 4);
    assert.deepEqual(played(t4.steps), [true, true]);
  });

  it('a cooldown-2 card is still cooling two turns later', () => {
    const { engine, state, rng } = newBattle();
    const bastion = { cardId: 'bastion_stance', side: 'right' as const };
    const updraft = { cardId: 'updraft_burst', side: 'left' as const };
    engine.executeSequenceTurn(state, rng, [bastion, updraft]); // turn 1
    const t2 = engine.executeSequenceTurn(state, rng, [{ cardId: 'gale_slash', side: 'left' }]);
    assert.equal(t2.steps[0]!.played, true);
    const t3 = engine.executeSequenceTurn(state, rng, [bastion, updraft]);
    assert.equal(t3.steps[0]!.played, true); // cooldown 1: sat out turn 2 only
    assert.equal(t3.steps[1]!.played, false); // cooldown 2: sits out turns 2 and 3
    assert.match(t3.steps[1]!.reason ?? '', /cooldown/i);
  });

  it('exposes the enemy next intent in snapshots', () => {
    const { engine, state } = newBattle();
    const snap = engine.snapshot(state);
    assert.equal(snap.enemies[0]!.nextIntent?.id, 'claw_swipe');
    assert.equal(snap.turn, 0);
    assert.equal(snap.cooldowns['left:gale_slash'], 0);
  });

  it('only adds the empty-hand card (Punch) when fillEmptyHands is requested', () => {
    const engine = new CombatEngine(loadCampaign(resolveDefaultCampaignDir()));
    const base = { enemyIds: ['minion_crag_crawler'], seed: 'X', leftItemId: 'wind_bellows' };
    const plain = engine.createBattle(base).state;
    assert.equal(plain.allCards.some((c) => c.card.id === 'punch'), false);
    const filled = engine.createBattle({ ...base, fillEmptyHands: true }).state;
    const punches = filled.allCards.filter((c) => c.card.id === 'punch');
    assert.deepEqual(punches.map((c) => c.handSide), ['right']);
  });
});

describe('CombatEngine — cooldown breaking, one-offs and preview', () => {
  const battle = (consumeOneOffs = true) => {
    const engine = new CombatEngine(loadCampaign(resolveDefaultCampaignDir()));
    const { state, rng } = engine.createBattle({
      leftItemId: 'wind_bellows',
      rightItemId: 'ricochet_shield',
      enemyIds: ['minion_crag_crawler'],
      seed: 'CD_TEST',
      config: { executionMode: 'sequence', deckMode: 'all_available', consumeOneOffs, playerSlots: 8 },
    });
    return { engine, state, rng };
  };
  const cooldownOf = (state: ReturnType<typeof battle>['state'], id: string) =>
    state.allCards.find((c) => c.card.id === id)!.cooldownRemaining;

  it("honours Temporal Step's setCooldown: the next card gets no cooldown", () => {
    const { engine, state, rng } = battle();
    engine.startTurn(state, rng);
    const steps = engine.runSequenceSteps(state, rng, [
      { cardId: 'temporal_step', side: 'utility' },
      { cardId: 'gale_slash', side: 'left' },
      { cardId: 'gale_slash', side: 'left' },
    ]);
    assert.ok(steps.every((s) => s.played), JSON.stringify(steps.map((s) => s.reason)));
    assert.equal(cooldownOf(state, 'gale_slash'), 1); // the second play had no Temporal Step before it
  });

  it('lets a cooling card be played again right after Temporal Step', () => {
    const { engine, state, rng } = battle();
    engine.startTurn(state, rng);
    const steps = engine.runSequenceSteps(state, rng, [
      { cardId: 'gale_slash', side: 'left' },
      { cardId: 'temporal_step', side: 'utility' },
      { cardId: 'gale_slash', side: 'left' },
    ]);
    assert.ok(steps.every((s) => s.played));
    assert.equal(cooldownOf(state, 'gale_slash'), 0);
  });

  it("applies Hourglass Sand's cooldownDelta to the next card", () => {
    const { engine, state, rng } = battle();
    engine.startTurn(state, rng);
    engine.runSequenceSteps(state, rng, [
      { cardId: 'hourglass_sand', side: 'utility' },
      { cardId: 'updraft_burst', side: 'left' },
    ]);
    assert.equal(cooldownOf(state, 'updraft_burst'), 1); // 2 - 1
  });

  it('a Finisher in the middle ends the sequence when finisherEndsSequence is on', () => {
    const engine = new CombatEngine(loadCampaign(resolveDefaultCampaignDir()));
    const run = (finisherEndsSequence: boolean, steps: Parameters<CombatEngine['runSequenceSteps']>[2]) => {
      const { state, rng } = engine.createBattle({
        leftItemId: 'wind_bellows',
        rightItemId: 'ricochet_shield',
        enemyIds: ['minion_crag_crawler'],
        seed: 'FIN_TEST',
        config: { executionMode: 'sequence', deckMode: 'all_available', finisherEndsSequence, playerSlots: 8 },
      });
      engine.startTurn(state, rng);
      return engine.runSequenceSteps(state, rng, steps).map((s) =>
        s.played ? 'ok' : s.broken ? `broken:${s.reason}` : s.afterBreak ? 'after' : 'x'
      );
    };
    const midFinisher = [
      { cardId: 'bastion_stance', side: 'right' as const },
      { cardId: 'updraft_burst', side: 'left' as const },
      { cardId: 'gale_slash', side: 'left' as const },
      { cardId: 'ricochet_bash', side: 'right' as const },
    ];
    assert.deepEqual(run(true, midFinisher), [
      'ok',
      'ok',
      'broken:A Finisher already ended this sequence',
      'after',
    ]);
    // Default (auto-play / balancer): the next card just starts a new chain.
    assert.deepEqual(run(false, midFinisher), ['ok', 'ok', 'ok', 'ok']);
    // Knot of Fate can follow a Finisher, and lets the sequence carry on.
    assert.deepEqual(
      run(true, [
        { cardId: 'bastion_stance', side: 'right' },
        { cardId: 'shield_throw', side: 'right' },
        { cardId: 'fate_knot', side: 'utility' },
        { cardId: 'gale_slash', side: 'left' },
      ]),
      ['ok', 'ok', 'ok', 'ok']
    );
  });

  it('uses up one-offs only when consumeOneOffs is on', () => {
    for (const consume of [true, false]) {
      const { engine, state, rng } = battle(consume);
      engine.startTurn(state, rng);
      const [step] = engine.runSequenceSteps(state, rng, [{ cardId: 'echo_charm', side: 'utility' }]);
      assert.equal(step!.consumed, consume);
      const inst = state.allCards.find((c) => c.card.id === 'echo_charm')!;
      assert.equal(inst.consumed, consume);
    }
  });

  it('reports hand availability: cooling after use, ready again when the cooldown is broken', () => {
    const { engine, state, rng } = battle();
    const preview = engine.previewSequence(state, rng, [{ cardId: 'gale_slash', side: 'left' }]);
    assert.equal(preview.availability['left:gale_slash']?.status, 'cooling');
    assert.equal(preview.availability['left:sand_veil']?.status, 'ready');

    const b = battle();
    const broken = b.engine.previewSequence(b.state, b.rng, [
      { cardId: 'gale_slash', side: 'left' },
      { cardId: 'temporal_step', side: 'utility' },
    ]);
    assert.equal(broken.availability['left:gale_slash']?.status, 'ready');
    assert.equal(broken.availability['left:gale_slash']?.cooldownBroken, true);
    assert.equal(broken.availability['utility:temporal_step']?.status, 'used');
  });
});

describe('CombatEngine.describeSequenceGrammar (card bands)', () => {
  const bundle = new DataRepository().loadScope('merged');
  const engine = new CombatEngine(bundle);
  const grammar = (id: string) => {
    const card = bundle.cards.cards.find((c) => c.id === id);
    assert.ok(card, id);
    return engine.describeSequenceGrammar(card);
  };

  it('Openers cannot have anything before them; Linkers connect on both sides', () => {
    assert.equal(grammar('bastion_stance').before, 'prohibit');
    assert.equal(grammar('bastion_stance').after, 'caret');
    assert.equal(grammar('gale_slash').before, 'caret');
    assert.equal(grammar('gale_slash').after, 'caret');
  });

  it('Finishers close the chain and cannot start one', () => {
    const g = grammar('updraft_burst');
    assert.equal(g.before, 'caret');
    assert.equal(g.after, 'prohibit');
    assert.equal(g.canStartChain, false);
    assert.equal(grammar('pg_orbital_drop').after, 'prohibit');
    assert.deepEqual(grammar('pg_orbital_drop').followTags, ['Displace']);
  });

  it('sequence-breaking cards (splice-after-any / follow-finisher) get a double caret', () => {
    assert.equal(grammar('pg_prism_split').before, 'double');
    assert.equal(grammar('fate_knot').before, 'double');
  });

  it('flags cards that modify the next card', () => {
    assert.equal(grammar('sand_veil').modifiesNext, true);
    assert.equal(grammar('pg_turbo_twirl').modifiesNext, true);
    assert.equal(grammar('gale_slash').modifiesNext, false);
  });

  it('uses the card cooldown, falling back to the rules default like the engine does', () => {
    assert.equal(grammar('updraft_burst').cooldown, 2);
    assert.equal(grammar('pg_turbo_twirl').cooldown, 0);
    assert.equal(grammar('echo_charm').cooldown, bundle.sequenceRules?.defaultItemCooldown ?? 1);
  });

  it('treats only single-target attacks as needing a target', () => {
    const needs = (id: string) => cardNeedsTarget(bundle.cards.cards.find((c) => c.id === id)!);
    for (const id of ['gale_slash', 'punch', 'shield_throw', 'ricochet_bash', 'pg_turbo_twirl']) {
      assert.equal(needs(id), true, id);
    }
    for (const id of ['updraft_burst', 'gear_ricochet', 'bastion_stance', 'echo_charm', 'pg_orbital_drop']) {
      assert.equal(needs(id), false, id);
    }
  });

  it('marks one-off cards (kind oneOff / OneOff lifecycle)', () => {
    assert.equal(grammar('echo_charm').oneOff, true);
    assert.equal(grammar('pg_orbital_drop').oneOff, true);
    assert.equal(grammar('gale_slash').oneOff, false);
  });
});

describe('Phosphor icons', () => {
  it('loads every arena icon as an inline SVG from @phosphor-icons/core', () => {
    const icons = loadPhosphorIcons(process.cwd(), ARENA_ICON_NAMES, 'bold');
    for (const name of ARENA_ICON_NAMES) {
      assert.match(icons[name] ?? '', /^<svg[^>]*fill="currentColor"/, name);
    }
  });

  it('skips unknown or unsafe icon names instead of throwing', () => {
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
      const icons = loadPhosphorIcons(process.cwd(), ['no-such-icon', '../../package', 'prohibit']);
      assert.deepEqual(Object.keys(icons), ['prohibit']);
    } finally {
      console.warn = originalWarn;
    }
  });

  it('escapes markup when embedding icons in an inline script', () => {
    const out = toInlineScriptJson({ a: '</script><svg>' });
    assert.equal(out.includes('<'), false);
    assert.deepEqual(JSON.parse(out), { a: '</script><svg>' });
  });
});

describe('Combat Studio — Interactive Arena HTTP API', () => {
  async function withServer(fn: (baseUrl: string) => Promise<void>) {
    const server = createCombatStudioServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    try {
      await fn(`http://127.0.0.1:${addr.port}`);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  }
  const post = (url: string, body: unknown) =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });

  it('serves the Interactive Battle view alongside the existing Balancer view', async () => {
    await withServer(async (baseUrl) => {
      const html = await (await fetch(`${baseUrl}/`)).text();
      assert.match(html, /id="viewArena"/);
      assert.match(html, /id="viewBalancer"/);
      assert.match(html, /id="arGo"/);
      assert.match(html, /id="arClear"/);
      assert.match(html, /id="arLeftItem"/);
      assert.match(html, /id="arRightItem"/);
      assert.match(html, /window\.PHOSPHOR_ICONS = \{"prohibit"/);
    });
  });

  it('embeds only syntactically valid inline scripts', async () => {
    await withServer(async (baseUrl) => {
      const html = await (await fetch(`${baseUrl}/`)).text();
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '');
      assert.ok(scripts.length >= 3);
      for (const [i, src] of scripts.entries()) {
        // Compiles without executing; throws SyntaxError on broken escapes etc.
        let error: string | null = null;
        try {
          new Function(src);
        } catch (err) {
          error = (err as Error).message;
        }
        assert.equal(error, null, `inline script #${i}`);
      }
    });
  });

  it('lists the stage fighters; siren/bear are playground-only opponents', async () => {
    await withServer(async (baseUrl) => {
      const merged = (await (await fetch(`${baseUrl}/api/arena`)).json()) as {
        player: { id: string; visual: { kind: string; rig?: unknown } };
        opponents: Array<{ id: string; available: boolean; visual: { kind: string } }>;
      };
      assert.equal(merged.player.id, 'mortimer');
      assert.equal(merged.player.visual.kind, 'rig');
      assert.ok(merged.player.visual.rig);
      assert.deepEqual(merged.opponents.map((o) => o.id).sort(), ['bear', 'siren']);
      assert.ok(merged.opponents.every((o) => o.available));

      const master = (await (await fetch(`${baseUrl}/api/arena?scope=master`)).json()) as {
        opponents: Array<{ available: boolean }>;
      };
      assert.ok(master.opponents.every((o) => !o.available));
    });
  });

  it('serves sprite images read-only and refuses paths outside the sprite folders', async () => {
    await withServer(async (baseUrl) => {
      const ok = await fetch(`${baseUrl}/api/sprite?path=Enemies/siren/front.png`);
      assert.equal(ok.status, 200);
      assert.equal(ok.headers.get('content-type'), 'image/png');
      await ok.arrayBuffer();
      for (const bad of [
        '../../package.json',
        'Enemies/../../../package.json',
        '../master/BaseCampaign/items.json',
        'mortimer/rig.json',
        '/etc/passwd',
      ]) {
        const res = await fetch(`${baseUrl}/api/sprite?path=${encodeURIComponent(bad)}`);
        assert.equal(res.status, 404, bad);
        await res.text();
      }
    });
  });

  it('replays turns deterministically from the seed (stateless server)', async () => {
    await withServer(async (baseUrl) => {
      const body = {
        leftItemId: 'wind_bellows',
        rightItemId: 'ricochet_shield',
        opponentId: 'bear',
        seed: 'ARENA_HTTP',
        turns: [
          [
            { cardId: 'bastion_stance', side: 'right' },
            { cardId: 'gale_slash', side: 'left' },
          ],
          [{ cardId: 'ricochet_bash', side: 'right' }],
        ],
      };
      const a = (await (await post(`${baseUrl}/api/arena/turn`, body)).json()) as {
        history: unknown[];
        current: { turn: number; enemies: Array<{ hp: number; definitionId: string }> };
        loadout: { left: { cards: Array<{ id: string }> }; oneOff: { cards: unknown[] } };
      };
      const b = await (await post(`${baseUrl}/api/arena/turn`, body)).json();
      assert.deepEqual(a, b);
      assert.equal(a.history.length, 2);
      assert.equal(a.current.turn, 2);
      assert.equal(a.current.enemies[0]!.definitionId, 'pg_minion_bear');
      assert.deepEqual(
        a.loadout.left.cards.map((c) => c.id),
        ['gale_slash', 'sand_veil', 'updraft_burst']
      );
      assert.ok(a.loadout.oneOff.cards.length > 0);
      const cards = a.loadout as unknown as {
        left: { cards: Array<{ id: string; grammar: { before: string; after: string } }> };
      };
      const updraft = cards.left.cards.find((c) => c.id === 'updraft_burst');
      assert.equal(updraft?.grammar.after, 'prohibit');

      const setupOnly = (await (
        await post(`${baseUrl}/api/arena/turn`, { ...body, turns: [], leftItemId: null })
      ).json()) as {
        history: unknown[];
        loadout: { left: { item: unknown; cards: Array<{ id: string }> } };
      };
      assert.equal(setupOnly.history.length, 0);
      assert.equal(setupOnly.loadout.left.item, null);
      assert.deepEqual(setupOnly.loadout.left.cards.map((c) => c.id), ['punch']);
    });
  });

  it('fights up to 3 enemies (repeats allowed) and hits the chosen target', async () => {
    await withServer(async (baseUrl) => {
      type Resp = {
        enemies: Array<{ index: number; opponentId: string; enemyId: string }>;
        history: Array<{
          turnStart: { after: { enemies: Array<{ hp: number }> } };
          steps: Array<{ played: boolean; after: { enemies: Array<{ hp: number }> } }>;
        }>;
        loadout: { left: { cards: Array<{ id: string; needsTarget: boolean }> } };
      };
      const hpLoss = async (targetIndex: number) => {
        const res = await post(`${baseUrl}/api/arena/turn`, {
          leftItemId: 'wind_bellows',
          opponentIds: ['bear', 'bear', 'siren'],
          turns: [[{ cardId: 'gale_slash', side: 'left', targetIndex }]],
        });
        assert.equal(res.status, 200);
        const data = (await res.json()) as Resp;
        assert.deepEqual(
          data.enemies.map((e) => e.opponentId),
          ['bear', 'bear', 'siren']
        );
        const turn = data.history[0]!;
        assert.equal(turn.steps[0]!.played, true);
        const before = turn.turnStart.after.enemies.map((e) => e.hp);
        const after = turn.steps[0]!.after.enemies.map((e) => e.hp);
        return { loss: before.map((hp, i) => hp - after[i]!), data };
      };
      for (const target of [0, 1, 2]) {
        const { loss } = await hpLoss(target);
        loss.forEach((l, i) => assert.equal(l > 0, i === target, `target ${target}: ${loss}`));
      }
      const { data } = await hpLoss(0);
      const needs = Object.fromEntries(data.loadout.left.cards.map((c) => [c.id, c.needsTarget]));
      assert.deepEqual(needs, { gale_slash: true, sand_veil: false, updraft_burst: false });
    });
  });

  it('previews a planned track: break point, ghosted steps and hand availability', async () => {
    await withServer(async (baseUrl) => {
      const res = await post(`${baseUrl}/api/arena/preview`, {
        leftItemId: 'wind_bellows',
        rightItemId: 'ricochet_shield',
        opponentIds: ['bear'],
        playerSlots: 6,
        turns: [[{ cardId: 'echo_charm', side: 'utility' }]],
        track: [
          { cardId: 'bastion_stance', side: 'right' },
          { cardId: 'updraft_burst', side: 'left' }, // Finisher in the middle
          { cardId: 'ricochet_bash', side: 'right', targetIndex: 0 },
          { cardId: 'gale_slash', side: 'left', targetIndex: 0 },
        ],
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        steps: Array<{ played: boolean; broken: boolean; afterBreak: boolean }>;
        availability: Record<string, { status: string }>;
      };
      assert.deepEqual(
        data.steps.map((s) => (s.played ? 'ok' : s.broken ? 'broken' : s.afterBreak ? 'after' : 'x')),
        ['ok', 'ok', 'broken', 'after']
      );
      assert.equal(data.availability['right:bastion_stance']?.status, 'cooling');
      assert.equal(data.availability['utility:echo_charm']?.status, 'used'); // used in turn 1
      assert.equal(data.availability['left:gale_slash']?.status, 'ready'); // never reached
    });
  });

  it('returns 400 for invalid arena requests', async () => {
    await withServer(async (baseUrl) => {
      const cases: Array<[string, unknown]> = [
        ['/api/arena/turn', { turns: [] }],
        ['/api/arena/turn', { opponentId: 'dragon' }],
        ['/api/arena/turn', { opponentId: 'bear', turns: [[{ cardId: 'gale_slash' }]] }],
        ['/api/arena/turn', 'not json'],
        ['/api/arena/turn?scope=master', { opponentId: 'bear' }],
        ['/api/arena/turn', { opponentIds: [] }],
        ['/api/arena/turn', { opponentIds: ['bear', 'bear', 'siren', 'bear'] }],
        ['/api/arena/turn', { opponentIds: ['bear', 7] }],
        ['/api/arena/preview', { opponentIds: ['bear'], track: 'nope' }],
        [
          '/api/arena/turn',
          { opponentIds: ['bear'], turns: [[{ cardId: 'punch', side: 'left', targetIndex: 3 }]] },
        ],
      ];
      for (const [path, body] of cases) {
        const res = await post(`${baseUrl}${path}`, body);
        assert.equal(res.status, 400, `${path} ${JSON.stringify(body)}`);
        const json = (await res.json()) as { error: string };
        assert.ok(json.error.length > 0);
      }
    });
  });
});
