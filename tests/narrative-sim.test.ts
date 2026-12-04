import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadCampaign, resolveDefaultCampaignDir } from '../shared/src/loader.ts';
import {
  ChronicleFlagEngine,
  DialogueResolver,
} from '../packages/narrative-sim/src/dialogueResolver.ts';
import { createNarrativeSimServer } from '../packages/narrative-sim/src/server.ts';
import { WorldSimulator } from '../packages/narrative-sim/src/worldSim.ts';

describe('WorldSimulator — Ouroboros 3-Biome, 3-Epoch Generation', () => {
  it('generates deterministic 3-biome worlds with visible/fog towns and unchosen cameos', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const sim = new WorldSimulator(bundle);

    const worldA = sim.generateWorld('OUROBOROS_77', 'character_chronomancer');
    const worldB = sim.generateWorld('OUROBOROS_77', 'character_chronomancer');
    assert.deepEqual(worldA, worldB);

    assert.equal(worldA.activeBiomes.length, 3);
    assert.equal(worldA.epochCycle.length, 3);
    assert.ok(worldA.towns.some((t) => t.visibility === 'visible'));

    for (const town of worldA.towns) {
      assert.notEqual(town.cameoCharacterId, 'character_chronomancer');
    }
    for (const mon of worldA.monuments) {
      assert.ok(mon.physicalSetPiece.length > 0);
      assert.ok(mon.rolledScenario !== null);
    }
  });

  it('cycles epochs 1 -> 2 -> 3 -> 1 and increments loopCount on wrap', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const sim = new WorldSimulator(bundle);
    const world = sim.generateWorld('CYCLE_TEST');

    assert.equal(world.chronicle.currentEpochId, 'stone_age');
    assert.equal(world.chronicle.loopCount, 1);

    const step1 = sim.advanceEpoch(world);
    assert.equal(step1.currentEpochId, 'fantasy');
    assert.equal(step1.wrappedLoop, false);

    const step2 = sim.advanceEpoch(world);
    assert.equal(step2.currentEpochId, 'sci_fi');
    assert.equal(step2.wrappedLoop, false);

    const step3 = sim.advanceEpoch(world);
    assert.equal(step3.currentEpochId, 'stone_age');
    assert.equal(step3.wrappedLoop, true);
    assert.equal(world.chronicle.loopCount, 2);
  });

  it('transforms desert_boulder across Stone Age -> Fantasy -> Sci-Fi', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const sim = new WorldSimulator(bundle);

    // Find a seed where desert is among the 3 active biomes
    let world = sim.generateWorld('DESERT_SEED_1');
    for (let i = 0; i < 20; i++) {
      if (world.monuments.some((m) => m.interactableId === 'desert_boulder')) break;
      world = sim.generateWorld(`DESERT_SEED_${i + 2}`);
    }
    assert.ok(world.monuments.some((m) => m.interactableId === 'desert_boulder'));

    // Without clear_sand key tag -> fails
    const failRes = sim.interactWithMonument(world, 'desert_boulder', []);
    assert.equal(failRes.success, false);

    // With clear_sand in stone_age -> transforms to steam_geyser
    const stoneRes = sim.interactWithMonument(world, 'desert_boulder', ['clear_sand']);
    assert.equal(stoneRes.success, true);
    assert.equal(stoneRes.newState, 'steam_geyser');

    // Advance to fantasy & apply wind_up_mechanism -> transforms to geothermal_turbine
    sim.advanceEpoch(world);
    assert.equal(world.chronicle.currentEpochId, 'fantasy');
    const fantasyRes = sim.interactWithMonument(world, 'desert_boulder', [
      'clear_sand',
      'wind_up_mechanism',
    ]);
    assert.equal(fantasyRes.success, true);
    assert.equal(fantasyRes.newState, 'geothermal_turbine');
    assert.equal(world.chronicle.globalFlags['desert_boulder:geothermal_turbine'], true);
  });
});

describe('DialogueResolver — 3-Tier Resolution & Soft-Lock Auditor', () => {
  it('resolves Tier 1 Personal -> Tier 2 Trait -> Tier 3 Local Crisis in priority order', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const sim = new WorldSimulator(bundle);
    const resolver = new DialogueResolver(bundle);

    const oasisTown = bundle.towns.towns.find((t) => t.id === 'town_oasis_camp')!;
    const tinker = oasisTown.npcs[0]!;

    // Tier 3: no matching personal flags or item tags
    const worldT3 = sim.generateWorld('DIALOGUE_T3', 'character_warden', ['stoic']);
    const res3 = resolver.resolveNpcDialogue(tinker, worldT3.chronicle, false);
    assert.equal(res3.tierUsed, 3);
    assert.equal(res3.entryId, 'tinker_crisis_default');

    // Tier 2: matching trait + owned item tag 'clear_sand'
    const worldT2 = sim.generateWorld('DIALOGUE_T2', 'character_warden', ['curious']);
    worldT2.chronicle.ownedItemTags = ['clear_sand'];
    const res2 = resolver.resolveNpcDialogue(tinker, worldT2.chronicle, false);
    assert.equal(res2.tierUsed, 2);
    assert.equal(res2.entryId, 'tinker_trait_wind');

    // Tier 1: personal history flag set
    ChronicleFlagEngine.setFlag(worldT2.chronicle, 'cleared_oasis_mill_sand', true);
    const res1 = resolver.resolveNpcDialogue(tinker, worldT2.chronicle, true);
    assert.equal(res1.tierUsed, 1);
    assert.equal(res1.entryId, 'tinker_hist_mill');
    assert.equal(ChronicleFlagEngine.hasFlag(worldT2.chronicle, 'tinker_grateful'), true);

    // Scoped flags work independently of global flags
    ChronicleFlagEngine.setScopedFlag(worldT2.chronicle, 'fantasy', 'local_valve_tuned', true);
    assert.equal(
      ChronicleFlagEngine.getScopedFlag(worldT2.chronicle, 'fantasy', 'local_valve_tuned'),
      true
    );
    assert.equal(
      ChronicleFlagEngine.getScopedFlag(worldT2.chronicle, 'sci_fi', 'local_valve_tuned'),
      false
    );
  });

  it('audits 30 seeds for soft-locks and quest reachability cleanly', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const resolver = new DialogueResolver(bundle);
    const seeds = Array.from({ length: 30 }, (_, i) => `REACH_SEED_${i + 1}`);
    const report = resolver.auditReachability(seeds);
    assert.equal(report.seedsTested, 30);
    assert.equal(report.softLocks.length, 0, JSON.stringify(report.softLocks));
    assert.equal(report.unreachableQuests.length, 0, JSON.stringify(report.unreachableQuests));
  });

  it('serves Narrative Sim HTML and world/audit APIs over node:http', async () => {
    const server = createNarrativeSimServer(resolveDefaultCampaignDir());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const htmlRes = await fetch(`${baseUrl}/`);
      assert.equal(htmlRes.status, 200);
      assert.match(await htmlRes.text(), /Narrative Sim/);

      const worldRes = await fetch(`${baseUrl}/api/world`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seed: 'HTTP_WORLD_1' }),
      });
      assert.equal(worldRes.status, 200);
      const worldJson = (await worldRes.json()) as { world: { towns: unknown[] }; dialogues: unknown[] };
      assert.ok(worldJson.world.towns.length >= 1);
      assert.ok(worldJson.dialogues.length >= 1);

      const auditRes = await fetch(`${baseUrl}/api/audit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(auditRes.status, 200);
      const auditJson = (await auditRes.json()) as { seedsTested: number; allClear: boolean };
      assert.equal(auditJson.seedsTested, 20);
      assert.equal(auditJson.allClear, true);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });
});
