import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadCampaign, resolveDefaultCampaignDir } from '../../shared/src/loader.ts';
import { DialogueResolver } from '../../packages/narrative-sim/src/dialogueResolver.ts';
import {
  forecastNextEpoch,
  PlaythroughRequestError,
  parsePlaythroughRequest,
  runPlaythrough,
} from '../../packages/narrative-sim/src/playthrough.ts';
import { createNarrativeSimServer } from '../../packages/narrative-sim/src/server.ts';
import { WorldSimulator } from '../../packages/narrative-sim/src/worldSim.ts';

const bundle = loadCampaign(resolveDefaultCampaignDir());

/** A seed whose rolled world includes the desert (boulder + Kaelen's oasis). */
function desertSeed(): string {
  const sim = new WorldSimulator(bundle);
  for (let i = 0; i < 50; i++) {
    const seed = `PLAY_DESERT_${i}`;
    if (sim.generateWorld(seed).monuments.some((m) => m.interactableId === 'desert_boulder')) return seed;
  }
  throw new Error('no desert seed found');
}

describe('runPlaythrough — stepping a seeded world through epochs', () => {
  it('with no actions matches the original single-epoch world + arrival dialogue', () => {
    const result = runPlaythrough(bundle, { seed: 'LOOP_ALPHA_42', chosenCharacterId: 'character_chronomancer' });

    const sim = new WorldSimulator(bundle);
    const resolver = new DialogueResolver(bundle);
    const world = sim.generateWorld('LOOP_ALPHA_42', 'character_chronomancer');
    const dialogues = world.towns.flatMap((tn) =>
      (bundle.towns.towns.find((t) => t.id === tn.townId)?.npcs ?? []).map((npc) =>
        resolver.resolveNpcDialogue(npc, world.chronicle, true)
      )
    );
    assert.deepEqual(result.world, world);
    assert.deepEqual(result.dialogues, dialogues);
    assert.equal(result.timeline.length, 1);
    assert.equal(result.timeline[0]!.epochId, 'stone_age');
  });

  it('carries epoch 1 actions into epoch 2: landmark shifts, quests and new dialogue', () => {
    const result = runPlaythrough(bundle, {
      seed: desertSeed(),
      chosenCharacterId: 'character_chronomancer',
      ownedItemTags: ['clear_sand', 'wind_up_mechanism'],
      actions: [
        { type: 'interact', interactableId: 'desert_boulder' },
        { type: 'advance' },
        { type: 'interact', interactableId: 'desert_boulder' },
      ],
    });
    const [stone, fantasy] = result.timeline;
    assert.equal(result.timeline.length, 2);
    assert.equal(stone!.epochId, 'stone_age');
    assert.equal(fantasy!.epochId, 'fantasy');

    const first = stone!.interactions[0]!;
    assert.equal(first.success, true);
    assert.equal(first.stateBefore, 'intact_boulder');
    assert.equal(first.newState, 'steam_geyser');
    assert.equal(new Set(first.flagsSet).size, first.flagsSet.length, 'flags are de-duplicated');
    assert.ok(stone!.flagsSet.includes('cleared_oasis_mill_sand'));
    assert.equal(stone!.landmarkStates['desert_boulder'], 'steam_geyser');

    // Epoch 2 arrival: Kaelen remembers the cleared mill (Tier 1 personal history).
    const kaelen = fantasy!.dialogues.find((d) => d.npcId === 'npc_dune_tinker')!;
    assert.equal(kaelen.tierUsed, 1);
    assert.equal(kaelen.entryId, 'tinker_hist_mill');
    assert.deepEqual(result.dialogues, fantasy!.dialogues, 'top-level dialogues = current epoch arrival');

    assert.equal(fantasy!.interactions[0]!.newState, 'geothermal_turbine');
    assert.deepEqual(fantasy!.questStepsCompleted, [{ questId: 'quest_chronos_anchor', stepIndex: 1 }]);
    const anchor = result.quests.quests.find((q) => q.questId === 'quest_chronos_anchor')!;
    assert.equal(anchor.completedSteps, 2);
  });

  it('fails monument interactions without the key item and says why', () => {
    const result = runPlaythrough(bundle, {
      seed: desertSeed(),
      chosenCharacterId: 'character_chronomancer',
      actions: [{ type: 'interact', interactableId: 'desert_boulder' }],
    });
    const attempt = result.timeline[0]!.interactions[0]!;
    assert.equal(attempt.success, false);
    assert.match(attempt.reason ?? '', /clear_sand/);
    assert.equal(result.world.chronicle.landmarkStates['desert_boulder'], 'intact_boulder');
  });

  it('wraps the Ouroboros loop and is fully deterministic', () => {
    const req = {
      seed: 'PLAY_WRAP',
      chosenCharacterId: 'character_chronomancer',
      actions: [{ type: 'advance' as const }, { type: 'advance' as const }, { type: 'advance' as const }],
    };
    const a = runPlaythrough(bundle, req);
    assert.deepEqual(
      a.timeline.map((v) => [v.epochId, v.loopCount]),
      [['stone_age', 1], ['fantasy', 1], ['sci_fi', 1], ['stone_age', 2]]
    );
    assert.deepEqual(runPlaythrough(bundle, req), a);
  });

  it('validates request bodies', () => {
    assert.deepEqual(parsePlaythroughRequest({}).actions, []);
    assert.deepEqual(parsePlaythroughRequest({ ownedItemTags: ['a', 'a', 'b'] }).ownedItemTags, ['a', 'b']);
    assert.throws(() => parsePlaythroughRequest({ actions: [{ type: 'teleport' }] }), PlaythroughRequestError);
    assert.throws(() => parsePlaythroughRequest({ actions: [{ type: 'interact' }] }), PlaythroughRequestError);
    assert.throws(() => parsePlaythroughRequest({ ownedItemTags: 'clear_sand' }), PlaythroughRequestError);
    assert.throws(
      () => parsePlaythroughRequest({ actions: Array.from({ length: 501 }, () => ({ type: 'advance' })) }),
      PlaythroughRequestError
    );
  });

  it('serves playthroughs over HTTP and rejects bad input with 400', async () => {
    const server = createNarrativeSimServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const post = (body: string) =>
      fetch(`http://127.0.0.1:${addr.port}/api/world?scope=master`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    try {
      const ok = await post(JSON.stringify({ seed: 'HTTP_PLAY', actions: [{ type: 'advance' }] }));
      assert.equal(ok.status, 200);
      const body = (await ok.json()) as { timeline: Array<{ epochId: string }>; actions: unknown[] };
      assert.deepEqual(body.timeline.map((v) => v.epochId), ['stone_age', 'fantasy']);
      assert.equal(body.actions.length, 1);

      assert.equal((await post('{not json')).status, 400);
      assert.equal((await post(JSON.stringify({ actions: [{ type: 'nope' }] }))).status, 400);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});

describe('acquire actions and the next-epoch forecast', () => {
  it('picking up an item counts from that moment on, never retroactively', () => {
    const seed = desertSeed();
    const world = new WorldSimulator(bundle).generateWorld(seed);
    const boulder = world.monuments.find((m) => m.interactableId === 'desert_boulder')!;
    const gate = boulder.rolledScenario!.requiredKeyTag;
    assert.ok(gate, 'test seed needs a key-gated boulder scenario');

    const result = runPlaythrough(bundle, {
      seed,
      chosenCharacterId: 'character_chronomancer',
      actions: [
        { type: 'interact', interactableId: 'desert_boulder' },
        { type: 'advance' },
        { type: 'acquire', itemTag: gate },
        { type: 'interact', interactableId: 'desert_boulder' },
      ],
    });
    const [e1, e2] = result.timeline;
    assert.equal(e1!.interactions[0]!.success, false, 'E1 attempt stays failed');
    assert.deepEqual(e1!.acquired, []);
    assert.deepEqual(e2!.acquired, [gate]);
    assert.equal(e2!.interactions[0]!.success, true);
    assert.equal(e2!.interactions[0]!.keyTag, gate);
  });

  it('forecasts what an action now opens later, by replaying it', () => {
    const seed = desertSeed();
    const req = { seed, chosenCharacterId: 'character_chronomancer', ownedItemTags: ['clear_sand', 'wind_up_mechanism'] };
    const e1 = runPlaythrough(bundle, req);
    const f1 = forecastNextEpoch(bundle, req, e1);
    assert.equal(f1.fromEpochId, 'stone_age');
    assert.equal(f1.nextEpochId, 'fantasy');

    const boulder = f1.options.find((o) => o.interactableId === 'desert_boulder')!;
    assert.ok(boulder.success);
    const keys = boulder.unlocks.map((u) => u.key);
    assert.ok(keys.includes('line:npc_dune_tinker:tinker_hist_mill'), 'Kaelen remembers in E2');
    assert.ok(keys.includes('quest:quest_windmill_restoration:1'));
    assert.ok(keys.includes('state:desert_boulder:steam_geyser'));
    const line = boulder.unlocks.find((u) => u.key === 'line:npc_dune_tinker:tinker_hist_mill')!;
    assert.equal(line.when, 'next');
    assert.deepEqual(line.because, [{ kind: 'flag', id: 'cleared_oasis_mill_sand' }]);
    // Advancing without doing anything opens nothing that depends on the boulder.
    assert.ok(!f1.onAdvance.some((u) => u.key === line.key));
  });

  it('offers picking up the landmark-shift key when only the shift needs it', () => {
    const seed = desertSeed();
    const req = {
      seed,
      chosenCharacterId: 'character_chronomancer',
      ownedItemTags: ['clear_sand'],
      actions: [{ type: 'interact' as const, interactableId: 'desert_boulder' }, { type: 'advance' as const }],
    };
    const now = runPlaythrough(bundle, req);
    if (now.world.chronicle.landmarkStates['desert_boulder'] !== 'steam_geyser') return; // seed rolled a wind-up gate
    const f = forecastNextEpoch(bundle, req, now);
    const withSpinner = f.options.find((o) => o.interactableId === 'desert_boulder' && o.acquire.includes('wind_up_mechanism'))!;
    assert.ok(withSpinner, 'suggests getting the wind-up key');
    assert.ok(withSpinner.unlocks.some((u) => u.key === 'state:desert_boulder:geothermal_turbine' && u.when === 'now'));
  });
});
