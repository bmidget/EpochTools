import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { PrefabsFile, PuzzleDefinition, PuzzlesFile, SitesFile } from '../../shared/src/schemas.ts';
import { applyPuzzleMove, compilePuzzle, listPuzzleMoves, initialPuzzleState, puzzleVariant } from '../../packages/puzzle-creator/src/puzzleEngine.ts';
import { bakeWorldKit, conformanceVectors, planKitPlacement } from '../../packages/puzzle-creator/src/worldKit.ts';

const DIR = path.join(process.cwd(), 'data', 'master', 'BaseCampaign');
const file = JSON.parse(fs.readFileSync(path.join(DIR, 'puzzles.json'), 'utf8')) as PuzzlesFile;
const prefabs = JSON.parse(fs.readFileSync(path.join(DIR, 'prefabs.json'), 'utf8')) as PrefabsFile;
const sites = JSON.parse(fs.readFileSync(path.join(DIR, 'sites.json'), 'utf8')) as SitesFile;
const get = (id: string) => structuredClone(file.puzzles.find((p) => p.id === id)!) as PuzzleDefinition;
const opts = { world: file.world, levelHeight: file.levelHeight, prefabs: prefabs.prefabs, animations: prefabs.animations };
const bake = (p: PuzzleDefinition) => bakeWorldKit(p, opts);
const manhattan = (a: number[], b: number[]) => Math.abs(a[0]! - b[0]!) + Math.abs(a[1]! - b[1]!);
const cellOwner = (kit: Record<string, any>) => {
  const m: Record<string, string | null> = {};
  for (const c of kit['cells']) m[c.cell.join(',')] = c.wall ? '#wall' : c.area;
  return m;
};

describe('world kit: baking puzzles into the 3D grid', () => {
  it('bakes every master puzzle with no issues against the production catalog', () => {
    for (const p of file.puzzles) {
      const kit = bake(p);
      assert.deepEqual(kit.issues, [], p.id);
      assert.equal(kit.grid.cellSize, 1.2);
      assert.ok(kit.requirements.prefabs.length > 0);
    }
  });

  it('every link crosses exactly one gated edge (or a door), between the areas it connects', () => {
    for (const p of file.puzzles) {
      const kit = bake(p);
      const own = cellOwner(kit);
      for (const l of kit.links) {
        if (l.through) {
          assert.equal(manhattan(l.start.cell, l.through.cell), 1, `${p.id}:${l.id} door`);
          assert.equal(manhattan(l.through.cell, l.end.cell), 1, `${p.id}:${l.id} door`);
          assert.equal(own[l.through.cell.join(',')], '#wall', `${p.id}:${l.id} goes through a wall cell`);
        } else {
          assert.equal(manhattan(l.start.cell, l.end.cell), 1, `${p.id}:${l.id}`);
        }
        assert.equal(own[l.end.cell.join(',')], l.to, `${p.id}:${l.id} lands in ${l.to}`);
        assert.equal(l.end.position[1], kit.areas.find((a: { id: string }) => a.id === l.to).y);
      }
    }
  });

  it('only the start area is open to the host: everything else is sealed by walls or ledges', () => {
    for (const p of file.puzzles) {
      const kit = bake(p);
      for (const e of kit.edges.filter((x: { type: string }) => x.type === 'open')) assert.equal(e.between[0], p.start, `${p.id} open edge`);
      assert.ok(kit.entry, p.id);
    }
    const court = bake(get('crate_courtyard'));
    const vaultEdges = court.edges.filter((e: { between: string[] }) => e.between.includes('vault'));
    assert.ok(vaultEdges.length > 0 && vaultEdges.every((e: { type: string }) => e.type === 'wall'), 'the vault is walled off — no walking around the courtyard');
    assert.equal(court.entry.kind, 'room_door');
  });

  it('High Cliff: ledge in front of the tall cliff, boulder slides along a row to the ledge, lift and vines on the cliff face', () => {
    const kit = bake(get('high_cliff_ascent'));
    const area = (id: string) => kit.areas.find((a: { id: string }) => a.id === id);
    assert.ok(area('mid_ledge').bounds.r0 > area('cliff_base').bounds.r0);
    assert.ok(area('cliff_top').bounds.r0 > area('mid_ledge').bounds.r0, 'higher areas sit further back');
    const boulder = kit.objects.find((o: { id: string }) => o.id === 'boulder');
    assert.equal(boulder.statePlaces.loose.cell[1], boulder.statePlaces.in_place.cell[1], 'same row');
    const push = kit.interactions.find((i: { id: string }) => i.id === 'boulder_push');
    assert.equal(push.pushDir, 'W');
    assert.equal(push.pushCells, 3);
    assert.deepEqual(push.stand.cell, [boulder.cell[0] + 1, boulder.cell[1]], 'the player pushes from the east side');
    for (const id of ['old_lift', 'vine_wall']) {
      const l = kit.links.find((x: { id: string }) => x.id === id);
      assert.equal(l.to, 'cliff_top');
      assert.deepEqual(l.start.cell, kit.objects.find((o: { id: string }) => o.id === id).cell);
    }
    assert.deepEqual(kit.terrain.map((t: { id: string; type: string; height: number }) => `${t.id}:${t.type}:${t.height}`), ['mid_ledge_terrain:cliff:2.4', 'cliff_top_terrain:tallCliff:3.6']);
    assert.equal(kit.requirements.clearance, 6.032);
  });

  it('rooms map cell for cell; areas behind doors go outside that wall; fittings face into the room', () => {
    const kit = bake(get('crate_courtyard'));
    assert.deepEqual(kit.room.origin, [-5, 0]);
    const vault = kit.areas.find((a: { id: string }) => a.id === 'vault');
    assert.equal(vault.bounds.c0, -5 + 7, 'vault starts right after the east wall');
    const gate = kit.objects.find((o: { id: string }) => o.id === 'vault_gate');
    assert.equal(gate.mount, 'wall');
    assert.equal(gate.faces, 'W');
    const sanctum = bake(get('sunbeam_sanctum'));
    assert.equal(sanctum.areas.find((a: { id: string }) => a.id === 'sanctum').bounds.r0, 7, 'behind the north wall');
    assert.equal(sanctum.objects.find((o: { id: string }) => o.id === 'sun_lens').faces, 'E');
  });

  it('objects carry the routes they belong to (dropped with them); core objects carry none', () => {
    const kit = bake(get('sunbeam_sanctum'));
    const routes = (id: string) => kit.objects.find((o: { id: string }) => o.id === id).routes;
    assert.equal(routes('sun_lens'), null);
    assert.deepEqual(routes('turning_mirror'), ['mirror_bank_shot']);
    assert.deepEqual(routes('wall_mirror'), ['backfire']);
    const cliff = bake(get('high_cliff_ascent'));
    assert.deepEqual(cliff.links.find((l: { id: string }) => l.id === 'old_lift').routes, ['old_lift']);
    assert.deepEqual(cliff.terrain[0].routes, ['boulder_step', 'sand_stairs']);
  });

  it('flags missing production prefabs, doors in several walls and areas that do not touch', () => {
    const noLift = bakeWorldKit(get('high_cliff_ascent'), { ...opts, prefabs: prefabs.prefabs.filter((x) => x.id !== 'lift') });
    assert.ok(noLift.issues.some((i: { code: string }) => i.code === 'PREFAB_MISSING'));
    const p = get('crate_courtyard') as PuzzleDefinition & { pieces: Array<Record<string, unknown>> };
    p.pieces.find((x) => x['id'] === 'vault_gate')!['cell'] = [3, 0];
    const split = bake(compilePuzzle(p).puzzle);
    assert.ok(split.issues.some((i: { code: string }) => i.code === 'EXITS_ON_SEVERAL_WALLS'));
    const q = get('high_cliff_ascent');
    q.zones[1]!.layout = { x: 20, width: 3 };
    assert.ok(bake(q).issues.some((i: { code: string }) => i.code === 'OBJECT_NOT_AT_EDGE' || i.code === 'LINK_NOT_ADJACENT'));
  });
});

describe('site placement', () => {
  const site = (id: string) => ({ ...sites.examples.find((s) => s.id === id)! });
  const plan = (pid: string, s: Record<string, unknown>) => planKitPlacement(get(pid), bake(get(pid)), s, { siteKinds: sites.siteKinds });

  it('a high cliff does not fit in a house (no headroom, no cliffs allowed) but does in a cave', () => {
    const house = plan('high_cliff_ascent', site('sample_cottage'));
    assert.equal(house.placeable, false);
    assert.ok(house.checks.some((c: { status: string; message: string }) => c.status === 'block' && /headroom/.test(c.message)));
    const cave = plan('high_cliff_ascent', site('sample_cave'));
    assert.equal(cave.placeable, true, JSON.stringify(cave.checks));
    assert.deepEqual(cave.additions.map((a: { type: string }) => a.type), ['cliff', 'tallCliff']);
  });

  it('rooms fit in cottages but not in a hut; monuments need the kind allowed', () => {
    assert.equal(plan('crate_courtyard', site('sample_cottage')).placeable, true);
    assert.equal(plan('crate_courtyard', site('sample_hovel')).placeable, false);
    const p = get('sunbeam_sanctum');
    p.placement = { sites: ['cave'] };
    assert.equal(planKitPlacement(p, bake(p), site('sample_clearing'), { siteKinds: sites.siteKinds }).placeable, false);
  });
});

describe('conformance vectors', () => {
  it('every route runs to the goal on its own; replaying the steps reproduces every state', () => {
    for (const p of file.puzzles) {
      const v = conformanceVectors(p, { abilities: file.abilities });
      assert.equal(v.cases.length, p.solutions.length + 2);
      for (const c of v.cases.filter((x: { name: string }) => x.name.startsWith('route:'))) {
        assert.equal(c.solvable, true, `${p.id} ${c.name}`);
        const variant = puzzleVariant(p, c.kept);
        let s = initialPuzzleState(p, variant);
        for (const st of c.steps) {
          const m = listPuzzleMoves(p, s, { variant, loadout: c.loadout, abilities: file.abilities }).find((x: { move: { id: string }; ok: boolean }) => x.move.id === st.move && x.ok);
          assert.ok(m, `${p.id} ${c.name} ${st.move}`);
          s = applyPuzzleMove(p, s, m.move);
          assert.deepEqual({ ...st.state, states: { ...st.state.states } }, { zone: s.zone, cell: s.cell ?? null, epoch: s.epoch ?? null, states: Object.fromEntries(Object.keys(s.states).sort().map((k) => [k, s.states[k]])) });
        }
      }
    }
  });

  it('records what is possible at the start, and baseline-only outcomes', () => {
    const cliff = conformanceVectors(get('high_cliff_ascent'), { abilities: file.abilities });
    const full = cliff.cases.find((c: { name: string }) => c.name === 'full:baseline-only');
    assert.equal(full.solvable, true, 'the boulder needs nothing');
    assert.equal(full.availableAtStart['boulder_push'], 'ok');
    assert.equal(full.availableAtStart['sand_stairs_clear'], 'blocked');
    const sanctum = conformanceVectors(get('sunbeam_sanctum'), { abilities: file.abilities });
    assert.equal(sanctum.cases.find((c: { name: string }) => c.name === 'full:baseline-only').solvable, false, 'nothing without the shield');
  });
});
