import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { rollTown } from '../../packages/stage-creator/src/townModel.ts';
import {
  defaultWorldRules,
  explainTownRoll,
  generateWorld,
  resolveWorldRules,
  validateWorldRules,
  verifyWorldProgression,
  worldChecks,
  worldRuleSpecs,
} from '../../packages/world-gen/src/worldGen.ts';
import { WorldStore } from '../../packages/world-gen/src/worldStore.ts';

/**
 * The world generator (docs/world-generation/WORLD_GENERATION.md): deterministic per seed, every spec check holds on
 * many seeds with the campaign data, the town roll explanation matches TownRules.RollTown, progression finds
 * soft-locks, and the rules steer the output.
 */

const store = new WorldStore(process.cwd());
const input = store.buildInputs();
const rules = store.loadRules();
const gen = (seed: string, r: any = rules) => generateWorld(input, r, seed, {});

describe('world generator', () => {
  it('documents every rule and ships valid defaults', () => {
    const specs = worldRuleSpecs();
    const paths = new Set(specs.map((s: any) => s.path));
    assert.equal(paths.size, specs.length, 'unique paths');
    for (const s of specs) {
      assert.ok(['spec', 'tool'].includes(s.origin), `${s.path} origin`);
      assert.ok(s.help.length > 20, `${s.path} explains itself`);
    }
    assert.deepEqual(validateWorldRules(defaultWorldRules()), []);
    assert.deepEqual(validateWorldRules(rules), [], 'world-rules.json is valid');
    const r = resolveWorldRules({ layout: { rowCount: 7 } });
    assert.equal(r.layout.rowCount, 7);
    assert.equal(r.layout.stageGap, 10, 'missing values come from the defaults');
    const bad = validateWorldRules({ layout: { zoneMinWidth: 30, zoneMaxWidth: 20, pocketsMin: 3, pocketsMaxExclusive: 3 }, content: { obstacleChance: 2 } }).map((p: any) => p.path);
    assert.ok(bad.includes('layout.zoneMinWidth') && bad.includes('layout.pocketsMaxExclusive') && bad.includes('content.obstacleChance'));
  });

  it('is deterministic per seed', () => {
    assert.deepEqual(gen('DET_1'), gen('DET_1'));
    assert.notDeepEqual(gen('DET_1').zones, gen('DET_2').zones);
  });

  it('passes every spec check on 150 seeds with the campaign data', () => {
    const failures: string[] = [];
    for (let i = 1; i <= 150; i++) {
      const w = gen('CHK_' + i);
      for (const c of w.checks) if (!c.ok) failures.push(`CHK_${i}: ${c.label} (${c.detail})`);
    }
    assert.deepEqual(failures, []);
  });

  it('builds the terraced layout the spec describes', () => {
    const w = gen('LAYOUT');
    const L = resolveWorldRules(rules).layout;
    assert.equal(w.rows.length, L.rowCount);
    w.rows.forEach((r: any, i: number) => {
      assert.equal(r.dir, i % 2 ? 'west' : 'east', 'rows snake');
      assert.equal(r.zones.length, L.rowZones[i]);
    });
    const start = w.zones.find((z: any) => z.id === w.anchors.start);
    const boss = w.zones.find((z: any) => z.id === w.anchors.boss);
    assert.equal(start.row, 0);
    assert.equal(start.id, w.spine[0]);
    assert.equal(boss.row, L.rowCount - 1);
    assert.equal(boss.id, w.spine[w.spine.length - 1]);
    assert.equal(boss.width, L.bossZoneWidth);
    // each row climbs to the next through a north passage inside both zones' margins
    const passages = w.edges.filter((e: any) => e.type === 'passage' && !e.branch);
    assert.equal(passages.length, L.rowCount - 1);
    for (const p of passages) assert.equal(p.direction, 'north');
    // every passage between clusters is a portal
    const clusterOf = (id: string) => w.zones.find((z: any) => z.id === id).clusterId;
    for (const e of w.edges.filter((x: any) => x.type === 'passage')) assert.equal(!!e.portal, clusterOf(e.from) !== clusterOf(e.to));
    assert.ok(w.trace.length > 20 && w.trace.every((t: any) => t.step && t.message && Array.isArray(t.refs)), 'a readable trace');
  });

  it('places towns, authored stages, combat and content by the rules', () => {
    for (let i = 1; i <= 40; i++) {
      const w = gen('RULES_' + i);
      const zone = (id: string) => w.zones.find((z: any) => z.id === id);
      const cluster = (id: string) => w.clusters.find((c: any) => c.id === id);
      // towns: start town on the Start zone; ruined late town; layouts match by townId
      assert.equal(w.towns.length, 3);
      assert.equal(w.towns[0].zoneId, w.anchors.start);
      assert.equal(w.towns[2].state, 'ruined');
      for (const t of w.towns) {
        assert.ok(zone(t.zoneId).onSpine && t.zoneId !== w.anchors.boss);
        const layout = input.townLayouts.find((l: any) => l.id === t.layoutId);
        assert.ok(layout && layout.townId === t.townId && t.matchedBy === 'townId');
        assert.ok(t.gateX >= zone(t.zoneId).x0 + 5.5 - 1e-9 && t.gateX <= zone(t.zoneId).x1 - 5.5 + 1e-9, 'gate inside the margins');
      }
      // authored: never Start / Boss / town clusters; monuments prefer their biome
      for (const c of w.clusters) {
        if (!c.authored) continue;
        assert.ok(!c.start && !c.boss && !c.town, `${c.id} may hold an authored stage`);
        const st = input.stages.find((s: any) => s.id === c.authored.stageId);
        assert.equal(st.status, 'production');
        assert.equal(st.kind, 'area');
        if (c.authored.why.startsWith('monument biome matches')) assert.equal(st.biomeId, c.biomeId);
      }
      const used = w.clusters.filter((c: any) => c.authored).map((c: any) => c.authored.stageId);
      assert.equal(new Set(used).size, used.length, 'each stage at most once');
      // combat never in a safe cluster, never on a town gate zone
      for (const id of w.anchors.combat) {
        assert.ok(!cluster(zone(id).clusterId).safe);
        assert.ok(!w.towns.some((t: any) => t.zoneId === id));
      }
      // obstacles: their key is outside the branch they lock
      for (const o of w.obstacles) assert.notEqual(o.keyZoneId, o.zoneId);
      assert.ok(w.progression.ok);
    }
  });

  it('explains the town roll exactly as TownRules.RollTown rolls it', () => {
    for (const layout of input.townLayouts) {
      for (let i = 0; i < 60; i++) {
        const seed = 'TOWN_' + i;
        const ex = explainTownRoll(layout, seed);
        const roll = rollTown(layout, seed);
        assert.deepEqual(ex.buildings.filter((b: any) => b.present).map((b: any) => b.id), roll.buildings, `${layout.id} buildings (${seed})`);
        assert.deepEqual(ex.npcs.filter((n: any) => n.present).map((n: any) => n.spotId), roll.npcs.map((n: any) => n.spotId), `${layout.id} NPCs (${seed})`);
      }
    }
  });

  it('resolves each town (rolled, mirrored) into the layout the game builds', () => {
    let mirrored = 0;
    for (let i = 1; i <= 30; i++) {
      for (const t of gen('TOWNS_' + i).towns) {
        const r = t.resolved;
        const kept = t.roll.buildings.filter((b: any) => b.present).map((b: any) => b.id).sort();
        assert.deepEqual(r.buildings.map((b: any) => b.id).sort(), kept);
        const spots = t.roll.npcs.filter((n: any) => n.present).map((n: any) => n.spotId).sort();
        assert.deepEqual(r.spots.filter((s: any) => s.kind === 'npc').map((s: any) => s.id).sort(), spots);
        if (t.mirrored) mirrored++;
        if (t.props) assert.deepEqual((r.props || []).map((p: any) => p.id).sort(), t.props.filter((p: any) => p.present).map((p: any) => p.id).sort());
      }
    }
    assert.ok(mirrored > 10 && mirrored < 80, `about half the towns are mirrored (${mirrored}/90)`);
  });

  it('finds soft-locks and unlocks in passes', () => {
    const zones = [
      { id: 'a', content: [] },
      { id: 'b', content: [{ kind: 'key', keyTag: 'k1' }] },
      { id: 'c', content: [{ kind: 'key', keyTag: 'k2' }] },
      { id: 'd', content: [] },
    ];
    const edges: any[] = [
      { id: 'ab', from: 'a', to: 'b' },
      { id: 'ac', from: 'a', to: 'c', obstacle: { keyTag: 'k1' } },
      { id: 'cd', from: 'c', to: 'd', obstacle: { keyTag: 'k2' } },
    ];
    const ok = verifyWorldProgression(zones, edges, 'a', 10);
    assert.equal(ok.ok, true);
    assert.equal(ok.iterations.length, 3, 'k1 opens c, k2 then opens d');
    assert.deepEqual(ok.iterations[1].unlocked, ['ac']);
    edges[0].obstacle = { keyTag: 'k2' }; // k2 is behind the door it opens
    const locked = verifyWorldProgression(zones, edges, 'a', 10);
    assert.equal(locked.ok, false);
    assert.deepEqual(locked.unreachable.sort(), ['b', 'c', 'd']);
  });

  it('follows rule changes', () => {
    const r = JSON.parse(JSON.stringify(rules));
    r.layout.rowCount = 7;
    r.layout.rowZones = [2, 4, 2, 4, 2, 4, 2];
    r.layout.targetArea = [5000, 7000];
    r.layout.pocketsMin = 0;
    r.layout.pocketsMaxExclusive = 1;
    r.authored.maxMonuments = 0;
    r.towns.gates = [{ role: 'start', at: 0, state: 'active' }];
    r.content.obstacleChance = 0;
    const w = gen('CHANGED', r);
    assert.equal(w.rows.length, 7);
    assert.equal(w.stats.pockets, 0);
    assert.equal(w.stats.monuments, 0);
    assert.equal(w.towns.length, 1);
    assert.equal(w.obstacles.length, 0);
    assert.deepEqual(worldChecks(w, r).filter((c: any) => !c.ok), []);
    // keeping town clusters open lets monuments onto them
    const open = JSON.parse(JSON.stringify(rules));
    open.authored.avoidTownClusters = false;
    let onTown = 0;
    for (let i = 1; i <= 20; i++) onTown += gen('OPEN_' + i, open).clusters.filter((c: any) => c.town && c.authored).length;
    assert.ok(onTown > 0, 'monuments replace town clusters when allowed');
  });

  it('resolves authored stages through the Stage Creator (mirror, variation, NPCs, foliage)', () => {
    const w = store.generate({ seed: 'RESOLVE' });
    const authored = w.clusters.filter((c: any) => c.authored);
    assert.ok(authored.length > 0);
    for (const c of authored) {
      assert.ok(c.authored.resolution, `${c.id} resolved`);
      assert.equal(typeof c.authored.resolution.variation.changes, 'number');
      assert.ok(Array.isArray(c.authored.resolution.npcs));
      assert.ok(c.authored.entry, `${c.id} has an entry spawn`);
      assert.ok(Math.abs(c.authored.bounds.width - c.authored.size.width * 1.2) < 1e-9, 'bounds = bricks × 1.2 u');
    }
    const withScenario = authored.filter((c: any) => c.authored.scenario);
    assert.ok(withScenario.length > 0, 'monument scenarios are rolled');
  });

  it('scatters NPCs by the town, stage and scenario rules (residents of absent towns wander in)', () => {
    const townHome: Record<string, string> = {};
    for (const t of input.towns) for (const n of t.npcs) townHome[n.id] = t.id;
    let wanderers = 0;
    for (let i = 1; i <= 12; i++) {
      const w = store.generate({ seed: 'NPC_' + i });
      assert.equal(w.stats.npcs, w.npcs.length);
      assert.equal(new Set(w.npcs.map((n: any) => n.id)).size, w.npcs.length, 'unique NPC entries');
      const named = w.npcs.filter((n: any) => n.npcId && townHome[n.npcId]).map((n: any) => n.npcId);
      assert.equal(new Set(named).size, named.length, 'a campaign NPC stands in one place only');
      // every NPC place the town roll filled is there, on its spot
      for (const t of w.towns) {
        if (!t.roll) continue;
        for (const r of t.roll.npcs.filter((x: any) => x.present)) {
          const n = w.npcs.find((x: any) => x.place.townGateId === t.id && x.place.spotId === r.spotId);
          assert.ok(n, `${t.id}/${r.spotId} has its NPC`);
          if (r.npcId) assert.equal(n.npcId, r.npcId, 'the layout\'s named NPC');
          assert.equal(n.place.zoneId, t.zoneId);
        }
        for (const r of t.roll.npcs.filter((x: any) => !x.present)) assert.ok(!w.npcs.some((x: any) => x.place.townGateId === t.id && x.place.spotId === r.spotId), 'absent places stay empty');
      }
      // authored stages: their resolved NPC places, and the scenario's NPC
      for (const c of w.clusters.filter((x: any) => x.authored)) {
        for (const r of c.authored.resolution.npcs) assert.ok(w.npcs.some((x: any) => x.place.clusterId === c.id && x.place.anchorId === r.placeId), `${c.id}/${r.placeId}`);
        if (c.authored.scenario && c.authored.scenario.npcId) assert.ok(w.npcs.some((x: any) => x.scenarioId === c.authored.scenario.id && x.npcId === c.authored.scenario.npcId));
      }
      // wanderers come from towns that are not in this world
      const present = new Set(w.towns.map((t: any) => t.townId));
      for (const n of w.npcs.filter((x: any) => x.wanderer)) {
        wanderers++;
        assert.ok(!present.has(townHome[n.npcId]), `${n.npcId}'s home is not in this world`);
        assert.ok(w.trace.some((t: any) => t.step === 'npcs' && t.message.includes('wanders')));
      }
      assert.deepEqual(store.generate({ seed: 'NPC_' + i }).npcs, w.npcs, 'deterministic');
    }
    assert.ok(wanderers > 0, 'residents of absent towns fill open places');
  });
});
