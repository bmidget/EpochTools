import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createPlaceable } from '../../packages/stage-studio/src/placeableModel.ts';
import {
  dressTown,
  placeableEligibility,
  rollTownProps,
  scatterPlaceables,
  townGroundAt,
  townPropWorld,
  townSceneFootprints,
  townSceneLayout,
  townSlotCandidates,
  townSnapSurface,
} from '../../packages/stage-studio/src/placeableScene.ts';
import { buildSetPiece } from '../../packages/stage-studio/src/setPieces.ts';
import { arenaActionZones, isExcluded, surfaceAt } from '../../packages/stage-studio/src/stageEngine.ts';

/**
 * Where placeables stand: town layouts as 2.5D scenes (set pieces, slots, props, auto-dressing) and the wild
 * scatter, all deterministic per seed.
 */

const camp = path.join(process.cwd(), 'data', 'master', 'BaseCampaign');
const defs = JSON.parse(fs.readFileSync(path.join(camp, 'stage-definitions.json'), 'utf8'));
const catalogue = JSON.parse(fs.readFileSync(path.join(camp, 'placeable-catalogue.json'), 'utf8'));
const townIds = fs.readdirSync(path.join(camp, 'towns')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
const loadTown = (id: string) => JSON.parse(fs.readFileSync(path.join(camp, 'towns', `${id}.json`), 'utf8'));

function items() {
  const list = ['lamp_post', 'bench', 'planter', 'hanging_sign', 'bunting', 'barrel', 'crate', 'chest', 'signpost', 'campfire', 'fence', 'market_stall'].map((a) => createPlaceable({ archetype: a, id: a + '_x' }));
  list.forEach((i) => { i.status = 'production'; });
  return list;
}

describe('town scene', () => {
  for (const id of townIds) {
    it(`builds ${id} as set pieces`, () => {
      const town = loadTown(id);
      const sc = townSceneLayout(town, defs, {});
      assert.equal(sc.W, town.size.width);
      assert.ok(Math.abs(sc.width - town.size.width * 1.2) < 1e-9);
      assert.equal(sc.buildings.length, town.buildings.length);
      assert.equal(sc.landmarks.length, town.landmarks.length);
      for (const p of sc.pieces) {
        const geo = buildSetPiece(p);
        assert.ok(geo.parts.length > 0, `${p.id} (${p.type}) builds`);
        for (const part of geo.parts) for (const f of part.faces) for (const q of f.pts) assert.ok(q.every(Number.isFinite), `${p.id}: finite geometry`);
      }
      // ground steps are flagged, stand on y = 0 and carry foliage / props
      const fps = townSceneFootprints(sc);
      town.ground.forEach((g: number, col: number) => {
        const wx = sc.x0 + (col + 0.5) * sc.B;
        assert.ok(Math.abs(townGroundAt(sc, wx) - (g - sc.gMin) * sc.B) < 1e-9, `ground at column ${col}`);
        if (g > sc.gMin) {
          const s = surfaceAt(fps, wx, 8);
          assert.ok(s && s.kind === 'top' && Math.abs(s.y - (g - sc.gMin) * sc.B) < 1e-9, `slab top at column ${col}`);
        }
      });
      assert.ok(sc.pieces.filter((p: any) => p.type === 'slab' && p.ground).every((p: any) => !p.y), 'ground slabs stand on the floor');
      // every building stands at its layout height
      for (const b of sc.buildings) assert.ok(Math.abs(b.worldY - (b.y - sc.gMin) * sc.B) < 1e-9);
    });
  }

  it('places props in world space and snaps to surfaces', () => {
    const town = loadTown('sun_dune_oasis');
    const sc = townSceneLayout(town, defs, {});
    const w = townPropWorld(sc, { x: 10, y: 3, depth: 'back', lift: 2 });
    assert.ok(Math.abs(w.x - (sc.x0 + 12)) < 1e-9);
    assert.ok(Math.abs(w.y - (3 - sc.gMin + 2) * 1.2) < 1e-9);
    assert.equal(w.z, sc.depths.back);
    assert.equal(townPropWorld(sc, { x: 1, y: 3 }).depth, 'street');
    const terrace = town.platforms[0];
    assert.equal(townSnapSurface(sc, terrace.x + 2, terrace.y + 0.4), terrace.y, 'nearest surface: the terrace');
    assert.equal(townSnapSurface(sc, terrace.x + 2, 1), town.ground[terrace.x + 2], 'nearest surface: the ground');
  });

  it('rolls optional buildings and props by seed', () => {
    const town = loadTown('sun_dune_oasis');
    const rolled = townSceneLayout(town, defs, { roll: true, seed: 'A' });
    const optional = town.buildings.filter((b: any) => !b.required).map((b: any) => b.id);
    assert.ok(rolled.buildings.every((b: any) => b.present || optional.includes(b.id)), 'required buildings are always present');
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) for (const b of townSceneLayout(town, defs, { roll: true, seed: 'S' + i }).buildings) if (!b.present) seen.add(b.id);
    assert.ok(seen.size > 0, 'optional buildings sometimes stay away');
    const t2 = { ...town, props: [{ id: 'a', placeableId: 'x', x: 1, y: 3 }, { id: 'b', placeableId: 'x', x: 2, y: 3, required: false, chance: 0 }, { id: 'c', placeableId: 'x', x: 3, y: 3, required: false, chance: 100 }] };
    assert.deepEqual(rollTownProps(t2, 'seed'), ['a', 'c']);
  });

  it('lists slot candidates the catalogue knows', () => {
    const town = loadTown('sun_dune_oasis');
    const sc = townSceneLayout(town, defs, {});
    const cands = townSlotCandidates(sc, town);
    const slots = new Set(cands.map((c: any) => c.slot));
    for (const s of ['street', 'beside_door', 'facade', 'between_buildings', 'terrace', 'foreground']) assert.ok(slots.has(s), `slot ${s}`);
    for (const s of slots) assert.ok(catalogue.townSlots.some((t: any) => t.id === s), `${s} is a catalogue slot`);
    for (const b of sc.buildings) assert.ok(!cands.some((c: any) => c.slot === 'street' && Math.floor(c.x) === b.door && c.y === b.y), `${b.id}'s door stays clear`);
  });

  it('auto-dresses a town deterministically, by slot, mount, context and flags', () => {
    const town = loadTown('sun_dune_oasis');
    const sc = townSceneLayout(town, defs, {});
    const list = items();
    const opts = { seed: 'S1', biome: 'desert', epoch: 'fantasy', includeDrafts: false };
    const a = dressTown(sc, town, list, { density: 0.6, spacing: 1, entries: [] }, opts);
    assert.deepEqual(a, dressTown(sc, town, list, { density: 0.6, spacing: 1, entries: [] }, opts), 'same seed, same dressing');
    assert.ok(a.length > 5, `dressed ${a.length}`);
    assert.notDeepEqual(a, dressTown(sc, town, list, { density: 0.6, spacing: 1, entries: [] }, { ...opts, seed: 'S2' }));
    const byId = Object.fromEntries(list.map((i) => [i.id, i]));
    for (const p of a) {
      const it = byId[p.placeableId];
      assert.ok(it.contexts.includes('town'), `${p.placeableId} is an in-town item`);
      assert.ok(it.placement.town.slots.includes(p.slot), `${p.placeableId} may go in ${p.slot}`);
      if (p.slot === 'facade') assert.ok(['wall', 'hang'].includes(it.sideView.mount));
      if (it.sideView.mount === 'ground') assert.equal(p.lift, 0);
    }
    // drafts only with includeDrafts; explicit entries restrict the pool
    list.forEach((i) => { i.status = 'draft'; });
    assert.deepEqual(dressTown(sc, town, list, { density: 0.6, spacing: 1, entries: [] }, opts), []);
    const only = dressTown(sc, town, list, { density: 1, spacing: 1, entries: [{ id: 'barrel_x', weight: 1 }] }, { ...opts, includeDrafts: true });
    assert.ok(only.length > 0 && only.every((p: any) => p.placeableId === 'barrel_x'));
    // scenario flags and max per stage
    const barrel = byId['barrel_x'];
    barrel.placement.when = { flags: ['oasis_sand_choked'], notFlags: [] };
    barrel.placement.maxPerStage = 2;
    assert.deepEqual(dressTown(sc, town, list, { density: 1, spacing: 0, entries: [{ id: 'barrel_x', weight: 1 }] }, { ...opts, includeDrafts: true, flags: {} }), []);
    const capped = dressTown(sc, town, list, { density: 1, spacing: 0, entries: [{ id: 'barrel_x', weight: 1 }] }, { ...opts, includeDrafts: true, flags: { oasis_sand_choked: true } });
    assert.equal(capped.length, 2);
  });

  it('checks eligibility by context, epoch, biome weight and status', () => {
    const lamp = createPlaceable({ archetype: 'lamp_post' });
    const ctx = { context: 'town', biome: 'forest', epoch: 'fantasy', includeDrafts: true };
    assert.ok(placeableEligibility(lamp, ctx) > 0);
    assert.equal(placeableEligibility(lamp, { ...ctx, includeDrafts: false }), 0);
    lamp.placement.epochs = ['sci_fi'];
    assert.equal(placeableEligibility(lamp, ctx), 0);
    lamp.placement.epochs = ['fantasy'];
    lamp.placement.biomes = { forest: 2, desert: 0 };
    assert.equal(placeableEligibility(lamp, ctx), 2 * lamp.placement.frequency);
    assert.equal(placeableEligibility(lamp, { ...ctx, biome: 'desert' }), 0);
    assert.equal(placeableEligibility(lamp, { ...ctx, context: 'cave' }), 0);
  });
});

describe('wild scatter', () => {
  it('scatters by band, keeps the action zones clear and is deterministic', () => {
    const list = items();
    const zones = arenaActionZones(2);
    const dress = { density: 0.9, spacing: 2.5, entries: [] };
    const a = scatterPlaceables(list, dress, 'forest', 'SEED', { epoch: 'fantasy', exclusions: zones, catalogue });
    assert.deepEqual(a, scatterPlaceables(list, dress, 'forest', 'SEED', { epoch: 'fantasy', exclusions: zones, catalogue }));
    assert.ok(a.length >= 6, `scattered ${a.length}`);
    const byId = Object.fromEntries(list.map((i) => [i.id, i]));
    for (const inst of a) {
      const it = byId[inst.placeableId];
      assert.ok(it.contexts.includes('world'), `${inst.placeableId} is an in-world item`);
      assert.ok(it.placement.bands.includes(inst.layer), `${inst.placeableId} may stand in ${inst.layer}`);
      assert.ok(inst.height >= it.size.height[0] - 1e-9 && inst.height <= it.size.height[1] + 1e-9);
      // zones are projected through the camera onto each depth (a foreground card blocks what it covers on screen)
      assert.ok(!isExcluded(zones, inst.layer, 'placeable', inst.x, inst.height, inst.z), `${inst.id} stays out of the action zones`);
    }
    const initial = a.find((i: any) => i.placeableId === 'chest_x');
    if (initial) assert.equal(initial.state, 'closed');
    assert.notDeepEqual(a, scatterPlaceables(list, dress, 'forest', 'OTHER', { epoch: 'fantasy', exclusions: zones, catalogue }));
    assert.deepEqual(scatterPlaceables(list, { density: 0, spacing: 2, entries: [] }, 'forest', 'SEED', {}), []);
  });

  it('stands items on set-piece tops and never inside blocks', () => {
    const list = items();
    const pieces = [{ id: 'house', type: 'house', x: 0, z: 3, width: 30, depth: 3, height: 2 }];
    const fps = pieces.flatMap((p) => (townSceneFootprints({ pieces: [p] })));
    const a = scatterPlaceables(list, { density: 1, spacing: 2, entries: [] }, 'forest', 'S', { epoch: 'fantasy', footprints: fps });
    for (const inst of a) {
      const s = surfaceAt(fps, inst.x, inst.z);
      assert.ok(!s || s.kind === 'top', `${inst.id} is not inside the house`);
    }
  });
});
