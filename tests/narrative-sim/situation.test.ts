import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SeedUtility } from '../../shared/src/loader.ts';
import { DataRepository } from '../../shared/src/repository.ts';
import type { ChronicleState } from '../../shared/src/schemas.ts';
import { DialogueResolver } from '../../packages/narrative-sim/src/dialogueResolver.ts';
import { buildInteractionGraph } from '../../packages/narrative-sim/src/interactionGraph.ts';
import { createNarrativeSimServer } from '../../packages/narrative-sim/src/server.ts';
import {
  evaluateSituation,
  parseSituationRequest,
  SituationRequestError,
  type SituationRequest,
} from '../../packages/narrative-sim/src/situation.ts';

const bundle = new DataRepository(process.cwd()).loadScope('merged');
const allFlags = buildInteractionGraph(bundle).nodes.filter((n) => n.kind === 'flag').map((n) => n.label);
const allTags = [...new Set(bundle.items.items.map((i) => i.overworldKeyTag).filter(Boolean))];
const allTraits = ['curious', 'cautious', 'observant', 'stoic', 'chronal', 'wind_attuned', 'botanical'];
const epochs = bundle.epochs.epochs.map((e) => e.id);

function chronicle(req: SituationRequest): ChronicleState {
  return {
    loopCount: req.loopCount, currentEpochId: req.epochId, corruption: 0,
    globalFlags: Object.fromEntries(req.flags.map((f) => [f, true])), scopedFlags: {},
    playerTraits: req.traits, ownedItemTags: req.itemTags, landmarkStates: {},
  };
}

describe('Situation — what is available when these things are true', () => {
  it('reports exactly what the dialogue resolver would say, across random situations', () => {
    const rng = new SeedUtility('SITUATION_FUZZ');
    const resolver = new DialogueResolver(bundle);
    for (let i = 0; i < 60; i++) {
      const req: SituationRequest = {
        epochId: rng.pick(epochs)!, loopCount: 1 + Math.floor(rng.nextFloat() * 3),
        flags: allFlags.filter(() => rng.nextBool(0.3)), itemTags: allTags.filter(() => rng.nextBool(0.5)),
        traits: allTraits.filter(() => rng.nextBool(0.3)), landmarkStates: {},
      };
      const result = evaluateSituation(bundle, req);
      for (const p of result.people) {
        const npc = bundle.towns.towns.flatMap((t) => t.npcs).find((n) => n.id === p.npcId)!;
        const actual = resolver.resolveNpcDialogue(npc, chronicle(req), false);
        assert.equal(p.says?.entryId ?? 'fallback_empty', actual.entryId, `${p.npcId} in situation ${i}`);
      }
    }
  });

  it('lists lines one piece away, and supplying that piece really unlocks them', () => {
    const base = parseSituationRequest({ epochId: 'fantasy', flags: ['cleared_oasis_mill_sand'], itemTags: ['clear_sand'], traits: ['curious'] }, bundle);
    const result = evaluateSituation(bundle, base);
    const sylva = result.people.find((p) => p.npcId === 'npc_grove_keeper')!;
    const sealed = sylva.oneAway.find((o) => o.entryId === 'sylva_hist_sealed')!;
    assert.deepEqual(sealed.missing, { kind: 'flag', id: 'sealed_echoing_hollow' });
    assert.equal(sealed.wouldPlay, true);
    const after = evaluateSituation(bundle, { ...base, flags: [...base.flags, 'sealed_echoing_hollow'] });
    assert.equal(after.people.find((p) => p.npcId === 'npc_grove_keeper')!.says!.entryId, 'sylva_hist_sealed');

    // Kaelen's turbine line is one flag away but outranked by the mill line (the repeat bug).
    const kaelen = result.people.find((p) => p.npcId === 'npc_dune_tinker')!;
    assert.equal(kaelen.says!.entryId, 'tinker_hist_mill');
    const turbine = kaelen.oneAway.find((o) => o.entryId === 'tinker_hist_turbine')!;
    assert.equal(turbine.wouldPlay, false);
  });

  it('reports monument rolls and landmark shifts against carried keys, epoch and state', () => {
    const req = parseSituationRequest({ epochId: 'fantasy', itemTags: ['wind_up_mechanism'], landmarkStates: { desert_boulder: 'steam_geyser' } }, bundle);
    const boulder = evaluateSituation(bundle, req).places.find((p) => p.interactableId === 'desert_boulder')!;
    assert.equal(boulder.state, 'steam_geyser');
    assert.deepEqual(boulder.shiftsNow.map((x) => [x.toState, x.canDo]), [['geothermal_turbine', true]]);
    for (const o of boulder.options) assert.equal(o.canDo, !o.keyTag || o.keyTag === 'wind_up_mechanism', o.title);
    const stone = evaluateSituation(bundle, parseSituationRequest({ epochId: 'fantasy' }, bundle)).places.find((p) => p.interactableId === 'desert_boulder')!;
    assert.deepEqual(stone.shiftsNow, []);
    assert.deepEqual(stone.shiftsLater.map((x) => [x.toState, x.epochId]), [['steam_geyser', 'stone_age']]);
  });

  it('validates input and serves over HTTP', async () => {
    assert.throws(() => parseSituationRequest({ epochId: 'nope' }, bundle), SituationRequestError);
    assert.throws(() => parseSituationRequest({ flags: 'x' }, bundle), SituationRequestError);
    assert.throws(() => parseSituationRequest({ loopCount: 0 }, bundle), SituationRequestError);
    assert.equal(parseSituationRequest({}, bundle).epochId, 'stone_age');

    const server = createNarrativeSimServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const post = (body: string) => fetch(`http://127.0.0.1:${addr.port}/api/situation?scope=master`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    try {
      const ok = await post(JSON.stringify({ flags: ['chronos_anchor_stabilized'] }));
      assert.equal(ok.status, 200);
      const body = (await ok.json()) as { quests: Array<{ questId: string; steps: Array<{ done: boolean }> }> };
      assert.equal(body.quests.find((q) => q.questId === 'quest_chronos_anchor')!.steps[2]!.done, true);
      assert.equal((await post(JSON.stringify({ epochId: 42 }))).status, 400);
      assert.equal((await post('{bad')).status, 400);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
