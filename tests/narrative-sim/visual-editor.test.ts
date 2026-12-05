import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadCampaign, resolveDefaultCampaignDir } from '../../shared/src/loader.ts';
import { DataRepository } from '../../shared/src/repository.ts';
import type { CampaignBundle } from '../../shared/src/schemas.ts';
import { ChronicleFlagEngine, DialogueResolver } from '../../packages/narrative-sim/src/dialogueResolver.ts';
import { buildInteractionGraph, nodeId } from '../../packages/narrative-sim/src/interactionGraph.ts';
import { createNarrativeSimServer } from '../../packages/narrative-sim/src/server.ts';
import { ICON_NAMES, loadPhosphorIcons } from '../../packages/narrative-sim/src/icons.ts';
import { renderNarrativeSimHtml } from '../../packages/narrative-sim/src/ui.ts';
import { WorldSimulator } from '../../packages/narrative-sim/src/worldSim.ts';

function cloneBundle(bundle: CampaignBundle): CampaignBundle {
  return JSON.parse(JSON.stringify(bundle)) as CampaignBundle;
}

describe('DialogueResolver.explainNpcDialogue — "why this line?" trace', () => {
  it('always agrees with resolveNpcDialogue and never mutates the chronicle', () => {
    const bundle = new DataRepository(process.cwd()).loadScope('merged');
    const sim = new WorldSimulator(bundle);
    const resolver = new DialogueResolver(bundle);
    const npcs = bundle.towns.towns.flatMap((t) => t.npcs);
    const allTags = bundle.items.items.map((i) => i.overworldKeyTag).filter(Boolean);
    const traitSets = [[], ['curious'], ['cautious', 'observant'], ['stoic', 'chronal', 'wind_attuned']];
    let comparisons = 0;

    for (let s = 0; s < 12; s++) {
      const world = sim.generateWorld(`TRACE_${s}`, 'character_chronomancer', traitSets[s % traitSets.length]);
      if (s % 2 === 1) world.chronicle.ownedItemTags = [...allTags];
      for (let epoch = 0; epoch < world.epochCycle.length * 2; epoch++) {
        for (const npc of npcs) {
          const before = JSON.stringify(world.chronicle);
          const trace = resolver.explainNpcDialogue(npc, world.chronicle);
          assert.equal(JSON.stringify(world.chronicle), before, 'explain must be side-effect free');

          const actual = resolver.resolveNpcDialogue(npc, world.chronicle, true);
          assert.equal(trace.tierUsed, actual.tierUsed, `${npc.id} tier`);
          assert.equal(trace.entryId, actual.entryId, `${npc.id} entry`);
          assert.equal(trace.entries.filter((e) => e.selected).length, actual.entryId === 'fallback_empty' ? 0 : 1);
          comparisons++;
        }
        for (const mon of world.monuments) sim.interactWithMonument(world, mon.interactableId, allTags);
        sim.advanceEpoch(world);
      }
    }
    assert.ok(comparisons > 100);
  });

  it('explains exactly which condition blocks each tier', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const resolver = new DialogueResolver(bundle);
    const world = new WorldSimulator(bundle).generateWorld('TRACE_REASONS', 'character_warden', ['curious']);
    const tinker = bundle.towns.towns.find((t) => t.id === 'town_oasis_camp')!.npcs[0]!;

    const trace = resolver.explainNpcDialogue(tinker, world.chronicle);
    assert.equal(trace.tierUsed, 3);
    const mill = trace.entries.find((e) => e.entryId === 'tinker_hist_mill')!;
    assert.deepEqual(mill.conditions, [{ label: 'flag cleared_oasis_mill_sand', ok: false }]);
    const wind = trace.entries.find((e) => e.entryId === 'tinker_trait_wind')!;
    assert.equal(wind.matched, false);
    assert.deepEqual(
      wind.conditions.map((c) => c.ok),
      [true, false],
      'trait passes (curious) but the clear_sand item tag is missing'
    );
    const used = trace.entries.find((e) => e.selected)!;
    assert.equal(used.entryId, 'tinker_crisis_default');
    assert.match(used.note ?? '', /current epoch/);

    // Once the flag is set, tier 1 wins and lower tiers that still fit are reported, not selected.
    world.chronicle.ownedItemTags = ['clear_sand'];
    ChronicleFlagEngine.setFlag(world.chronicle, 'cleared_oasis_mill_sand');
    const trace1 = resolver.explainNpcDialogue(tinker, world.chronicle);
    assert.equal(trace1.entryId, 'tinker_hist_mill');
    assert.equal(trace1.entries.find((e) => e.entryId === 'tinker_trait_wind')!.matched, true);
    assert.equal(trace1.entries.find((e) => e.entryId === 'tinker_trait_wind')!.selected, false);
  });
});

describe('buildInteractionGraph — cause/effect map', () => {
  it('produces a well-formed graph where every edge points at a real node', () => {
    for (const scope of ['master', 'merged'] as const) {
      const graph = buildInteractionGraph(new DataRepository(process.cwd()).loadScope(scope));
      const ids = new Set(graph.nodes.map((n) => n.id));
      assert.equal(ids.size, graph.nodes.length, 'node ids are unique');
      for (const e of graph.edges) {
        assert.ok(ids.has(e.from), `${scope}: missing edge source ${e.from}`);
        assert.ok(ids.has(e.to), `${scope}: missing edge target ${e.to}`);
      }
    }
  });

  it('models the desert boulder chain across epochs', () => {
    const graph = buildInteractionGraph(loadCampaign(resolveDefaultCampaignDir()));
    const has = (from: string, to: string, kind: string) =>
      graph.edges.some((e) => e.from === from && e.to === to && e.kind === kind);

    const aquifer = nodeId.scenario('desert_boulder', 'scenario_boulder_aquifer');
    assert.ok(has(nodeId.keyTag('clear_sand'), aquifer, 'requires'));
    assert.ok(has(aquifer, nodeId.monument('desert_boulder'), 'triggers'));
    assert.ok(has(nodeId.monument('desert_boulder'), nodeId.flag('cleared_oasis_mill_sand'), 'sets'));
    assert.ok(has(nodeId.transform('boulder_to_geyser'), nodeId.transform('geyser_to_turbine'), 'state'));
    assert.ok(has(nodeId.transform('geyser_to_turbine'), nodeId.flag('desert_boulder:geothermal_turbine'), 'sets'));
    assert.ok(has(nodeId.flag('desert_boulder:geothermal_turbine'), nodeId.questStep('quest_chronos_anchor', 1), 'requires'));
    // Monuments with scenarios are gated by the rolled scenario, never directly by their own tag.
    assert.ok(!graph.edges.some((e) => e.to === nodeId.monument('desert_boulder') && e.kind === 'requires'));

    const aquiferNode = graph.nodes.find((n) => n.id === aquifer)!;
    assert.equal(aquiferNode.rollChance, 0.5);
  });

  it('matches WorldSimulator.interactWithMonument for every monument x scenario', () => {
    const bundle = new DataRepository(process.cwd()).loadScope('merged');
    const graph = buildInteractionGraph(bundle);
    const sim = new WorldSimulator(bundle);

    for (const inter of bundle.interactables.interactables) {
      const monNode = nodeId.monument(inter.id);
      const variants = inter.scenarios.length > 0 ? inter.scenarios : [null];
      for (const scn of variants) {
        const gateNode = scn ? nodeId.scenario(inter.id, scn.id) : monNode;
        const requiredTags = graph.edges
          .filter((e) => e.to === gateNode && e.kind === 'requires')
          .map((e) => e.from.slice('tag:'.length));
        const predictedFlags = new Set(
          graph.edges
            .filter((e) => (e.from === monNode || (scn && e.from === gateNode)) && e.kind === 'sets')
            .map((e) => e.to.slice('flag:'.length))
        );

        const world = sim.generateWorld('GRAPH_CONFORMANCE');
        world.monuments = [
          {
            interactableId: inter.id,
            biomeId: inter.biomeId,
            physicalSetPiece: inter.name,
            rolledScenario: scn,
            currentState: 'graph_test_state', // avoid landmark transformations in this check
          },
        ];
        world.chronicle.landmarkStates[inter.id] = 'graph_test_state';

        const bare = sim.interactWithMonument(world, inter.id, []);
        assert.equal(bare.success, requiredTags.length === 0, `${inter.id}/${scn?.id}: gate`);

        const keyed = sim.interactWithMonument(world, inter.id, requiredTags);
        assert.equal(keyed.success, true, `${inter.id}/${scn?.id}: should pass with ${requiredTags}`);
        assert.deepEqual(new Set(keyed.flagsSet), predictedFlags, `${inter.id}/${scn?.id}: flags`);
      }
    }
  });

  it('warns about flags nothing can set and combat-only flags', () => {
    const master = loadCampaign(resolveDefaultCampaignDir());
    const clean = buildInteractionGraph(master);
    assert.deepEqual(clean.warnings.map((w) => w.kind), ['flagFromCombat']);
    assert.ok(clean.nodes.some((n) => n.id === nodeId.combat('obsidian_mammoth_clan')));

    const broken = cloneBundle(master);
    broken.quests.quests[0]!.steps.push({
      stepIndex: 9,
      epochId: 'sci_fi',
      description: 'Impossible step',
      requiredFlag: 'flag_nobody_sets',
      rewardType: 'UtilityCard',
      rewardId: 'temporal_step',
    });
    broken.interactables.interactables[0]!.scenarios[0]!.requiredKeyTag = 'tag_no_item_has';
    const graph = buildInteractionGraph(broken);
    assert.ok(graph.warnings.some((w) => w.kind === 'flagNeverSet' && w.nodeId === 'flag:flag_nobody_sets'));
    assert.ok(graph.warnings.some((w) => w.kind === 'keyTagUnavailable' && w.nodeId === 'tag:tag_no_item_has'));
  });
});

describe('Narrative Sim visual editor — HTTP + page', () => {
  it('ships a syntactically valid client script with Visual and JSON views', () => {
    const html = renderNarrativeSimHtml();
    assert.match(html, /data-mode="visual"/);
    assert.match(html, /data-mode="json"/);
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    assert.ok(scripts.length >= 1);
    for (const src of scripts) {
      let parseError: unknown = null;
      try {
        new Function(src); // compiles (syntax check) without executing
      } catch (err) {
        parseError = err;
      }
      assert.equal(parseError, null, `client script must parse: ${String(parseError)}`);
    }
  });

  it('loads Phosphor icons and inlines them without breaking the page scripts', () => {
    const icons = loadPhosphorIcons(process.cwd());
    if (Object.keys(icons).length === 0) return; // package not installed: UI runs without icons
    assert.deepEqual(Object.keys(icons).sort(), [...ICON_NAMES].sort());
    for (const svg of Object.values(icons)) assert.match(svg, /^<svg[\s\S]*<\/svg>$/);

    const html = renderNarrativeSimHtml(icons);
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    const iconScript = scripts.find((src) => src.includes('__NARRATIVE_ICONS__'))!;
    assert.ok(!iconScript.includes('</'), 'SVG markup is escaped inside the inline script');
    assert.ok(!html.includes('</svg></script>'));
  });

  it('serves /api/narrative and enriches /api/world without changing existing fields', async () => {
    const server = createNarrativeSimServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const narrative = (await (await fetch(`${baseUrl}/api/narrative?scope=master`)).json()) as {
        scope: string;
        towns: unknown[];
        interactables: unknown[];
        graph: { nodes: Array<{ origin?: string }>; edges: unknown[] };
      };
      assert.equal(narrative.scope, 'master');
      assert.ok(narrative.towns.length > 0 && narrative.interactables.length > 0);
      assert.ok(narrative.graph.nodes.length > 0 && narrative.graph.edges.length > 0);
      assert.ok(narrative.graph.nodes.every((n) => n.origin !== 'playground'));

      const res = await fetch(`${baseUrl}/api/world?scope=merged`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seed: 'VISUAL_HTTP_1' }),
      });
      const body = (await res.json()) as {
        scope: string;
        world: { seed: string };
        dialogues: Array<{ npcId: string; entryId: string }>;
        dialogueTraces: Array<{ npcId: string; entryId: string; townId: string }>;
        quests: { totalQuests: number };
      };
      assert.equal(body.world.seed, 'VISUAL_HTTP_1');
      assert.equal(body.dialogueTraces.length, body.dialogues.length);
      body.dialogues.forEach((d, i) => {
        assert.equal(body.dialogueTraces[i]!.npcId, d.npcId);
        assert.equal(body.dialogueTraces[i]!.entryId, d.entryId);
        assert.ok(body.dialogueTraces[i]!.townId);
      });
      assert.ok(body.quests.totalQuests >= 1);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
