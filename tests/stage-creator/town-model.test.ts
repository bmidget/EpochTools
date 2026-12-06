import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import * as T from '../../packages/stage-creator/src/townModel.ts';
import { renderTownModelScript } from '../../packages/stage-creator/src/server.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

const MASTER = path.join(process.cwd(), 'data', 'master', 'BaseCampaign');
const defs = JSON.parse(fs.readFileSync(path.join(MASTER, 'stage-definitions.json'), 'utf8'));
const records = JSON.parse(fs.readFileSync(path.join(MASTER, 'towns.json'), 'utf8')).towns;
const refs = {
  towns: records.map((t: any) => t.id), biomes: ['forest', 'desert', 'fire_mountain', 'tundra'],
  stages: [{ id: 'tavern_tipsy_cog', kind: 'interior' }, { id: 'riverside_shrine', kind: 'area' }],
  npcs: records.flatMap((t: any) => t.npcs.map((n: any) => n.id)),
};
const errs = (t: any) => T.validateTown(t, defs, refs).errors.map((e: any) => e.message).join('\n');
const warns = (t: any) => T.validateTown(t, defs, refs).warnings.map((e: any) => e.message).join('\n');

/** A flat 32×10 town with ground at 2, exits both sides, one required house. */
function flat(): any {
  const t = T.createTown({ id: 't', name: 'T', width: 32, height: 10, biomeId: 'forest' }, defs);
  t.lore = [{ id: 't_1', text: 'x' }];
  t.buildings.push({ id: 'home', type: 'house', x: 4, y: 2, required: true });
  return t;
}

describe('Town model — surfaces and walking', () => {
  it('creates a flat town with exits on the ground', () => {
    const t = flat();
    assert.deepEqual(t.size, { width: 32, height: 10 });
    assert.equal(t.ground.length, 32);
    assert.deepEqual(t.exits.map((e: any) => [e.side, e.y, e.required]), [['left', 2, true], ['right', 2, true]]);
    assert.deepEqual(T.validateTown(t, defs, refs).errors, []);
  });

  it('collects ground, platform and stair surfaces per column', () => {
    const t = flat();
    t.platforms.push({ id: 'deck', x: 10, y: 6, w: 4, material: 'wood' });
    t.stairs.push({ id: 'st', x: 6, y: 2, run: 3, dir: 'right' });
    const s = T.townSurfaces(t);
    assert.deepEqual(s[10], [2, 6]);
    assert.deepEqual(s[6], [2, 3]);
    assert.deepEqual(s[8], [2, 5]);
    assert.equal(T.snapToSurface(t, 11, 9), 6);
    assert.equal(T.snapToSurface(t, 11, 4), 2);
  });

  it('walks, jumps one brick, drops three, jumps up through and drops down through platforms', () => {
    const t = flat();
    t.platforms.push({ id: 'low', x: 10, y: 3, w: 3, material: 'wood' });
    t.platforms.push({ id: 'high', x: 20, y: 7, w: 3, material: 'wood' });
    const r = T.townReachability(t, defs).reachable;
    assert.ok(r['11,3'], 'jumped up through the 1-brick platform');
    assert.ok(!r['21,7'], 'the 5-brick platform is out of reach without stairs or a ladder');
    t.ladders.push({ id: 'lad', x: 20, y0: 2, y1: 7 });
    assert.ok(T.townReachability(t, defs).reachable['22,7'], 'a ladder reaches it');
    // stairs: 2 → 7 in five steps, landing on the deck
    const t2 = flat();
    t2.platforms.push({ id: 'high', x: 20, y: 7, w: 3, material: 'wood' });
    t2.stairs.push({ id: 'st', x: 15, y: 2, run: 5, dir: 'right' });
    assert.ok(T.townReachability(t2, defs).reachable['22,7']);
    assert.deepEqual(T.validateTown(t2, defs, refs).warnings.filter((w: any) => /stairs/.test(w.message)), []);
    // a cliff of 4 can be dropped down only with traversal allowing it
    const t3 = flat();
    for (let x = 16; x < 32; x++) t3.ground[x] = 6;
    t3.exits[1].y = 6;
    assert.match(errs(t3), /"right_road" cannot be reached from "left_road"/);
    assert.match(errs(t3), /"left_road" cannot be reached from "right_road"/);
  });
});

describe('Town model — validation', () => {
  it('buildings must stand on a surface, stay inside, not overlap, and have reachable doors', () => {
    const t = flat();
    t.buildings.push({ id: 'floating', type: 'house', x: 10, y: 5, required: false });
    t.buildings.push({ id: 'overlap', type: 'shop', x: 6, y: 2, required: false });
    t.buildings.push({ id: 'outside', type: 'tavern', x: 28, y: 2, required: false });
    t.buildings.push({ id: 'mystery', type: 'spaceship', x: 20, y: 2, required: false });
    const m = errs(t);
    assert.match(m, /House is not standing on ground or a platform at column 10/);
    assert.match(m, /Shop overlaps House/);
    assert.match(m, /Tavern sticks out of the town/);
    assert.match(m, /unknown building type "spaceship"/);
  });

  it('required things must be reachable; optional ones only warn', () => {
    const t = flat();
    t.platforms.push({ id: 'high', x: 20, y: 5, w: 6, material: 'wood' });
    t.buildings.push({ id: 'up_high', type: 'house', x: 21, y: 5, required: false, chance: 40 });
    assert.match(warns(t), /House’s door cannot be reached/);
    t.buildings[1].required = true;
    assert.match(errs(t), /required House’s door cannot be reached/);
  });

  it('links buildings to interiors, landmarks to special keys, spots to NPCs', () => {
    const t = flat();
    t.buildings.push({ id: 'pub', type: 'tavern', x: 14, y: 2, required: true, interiorStageId: 'riverside_shrine' });
    t.landmarks.push({ id: 'val', key: 'statue_of_val', x: 24, y: 2, required: true });
    t.landmarks.push({ id: 'nope', key: 'no_such_statue', x: 28, y: 2, required: false });
    t.spots.push({ id: 'sylva', kind: 'npc', x: 10, y: 2, label: 'S', params: { npcId: 'npc_nobody', required: true } });
    t.spots.push({ id: 'air', kind: 'npc', x: 10, y: 8, label: 'A', params: {} });
    const v = T.validateTown(t, defs, refs);
    const all = v.issues.map((i: any) => i.message).join('\n');
    assert.match(all, /links to "riverside_shrine", which is not an interior/);
    assert.match(all, /special object key "no_such_statue" is not registered/);
    assert.match(all, /unknown NPC "npc_nobody"/);
    assert.match(all, /spot air is not on a surface/);
    t.buildings[1].interiorStageId = 'tavern_tipsy_cog';
    assert.ok(!/not an interior/.test(T.validateTown(t, defs, refs).issues.map((i: any) => i.message).join()));
  });

  it('needs a required exit and building (errors for production)', () => {
    const t = flat();
    t.exits.forEach((e: any) => { e.required = false; });
    t.buildings[0].required = false;
    assert.match(warns(t), /no exit is required/);
    assert.match(warns(t), /no building is required/);
    t.status = 'production';
    assert.match(errs(t), /no exit is required/);
  });

  it('never throws on junk', () => {
    for (const junk of [null, 5, { id: 'x' }, { id: 'x', size: { width: 32, height: 10 }, ground: 'flat' }]) {
      assert.equal(T.validateTown(junk, defs, refs).valid, false);
    }
  });
});

describe('Town model — NPCs, rolls, mirroring, records', () => {
  it('plans NPC spots like stage NPC places and rolls optional buildings by chance', () => {
    const t = flat();
    t.buildings.push({ id: 'stall', type: 'market_stall', x: 12, y: 2, required: false, chance: 25 });
    t.spots.push({ id: 'a', kind: 'npc', x: 10, y: 2, label: 'A', params: { group: 'vendor', weight: 3, required: true } });
    t.spots.push({ id: 'b', kind: 'npc', x: 20, y: 2, label: 'B', params: { group: 'vendor', weight: 1 } });
    t.spots.push({ id: 'p', kind: 'perch', x: 22, y: 2, label: 'P', params: {} });
    const plan = T.townNpcPlan(t);
    assert.deepEqual(plan.map((s: any) => [s.id, s.required, s.places.map((q: any) => q.share)]), [['vendor', true, [75, 25]]]);
    const rolls = Array.from({ length: 400 }, (_, i) => T.rollTown(t, i));
    assert.ok(rolls.every((r: any) => r.buildings.includes('home')), 'required buildings always appear');
    const stall = rolls.filter((r: any) => r.buildings.includes('stall')).length / 400;
    assert.ok(stall > 0.17 && stall < 0.33, `stall ~25% (${stall})`);
    assert.ok(rolls.every((r: any) => r.npcs.filter((n: any) => n.slot === 'vendor').length === 1));
  });

  it('mirrors left ↔ right (twice = the original)', () => {
    const t = flat();
    t.ground[0] = 3;
    t.exits[0].y = 3;
    t.stairs.push({ id: 'st', x: 15, y: 2, run: 2, dir: 'right' });
    const m = T.mirrorTown(t, defs);
    assert.equal(m.ground[31], 3);
    assert.equal(m.buildings[0].x, 32 - 4 - 4);
    assert.equal(m.stairs[0].dir, 'left');
    assert.equal(m.exits.find((e: any) => e.id === 'left_road').side, 'right');
    assert.deepEqual(T.mirrorTown(m, defs), t);
    assert.deepEqual(T.validateTown(m, defs, refs).errors, []);
  });

  it('starts a layout from a towns.json town (name, biome, an NPC spot per resident)', () => {
    const rec = records.find((r: any) => r.id === 'town_canopy_hearth');
    const t = T.townFromRecord(rec, defs, { id: 'ch' });
    assert.equal(t.townId, 'town_canopy_hearth');
    assert.equal(t.biomeId, 'forest');
    assert.deepEqual(t.spots.map((s: any) => s.params.npcId), ['npc_grove_keeper']);
  });

  it('the four proposed town layouts are valid and fully walkable', () => {
    const dir = path.join(MASTER, 'towns');
    const ids = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
    assert.deepEqual(ids, ['canopy_hearth', 'cinder_watch', 'rime_outpost', 'sun_dune_oasis']);
    const landmarks: string[] = [];
    for (const id of ids) {
      const t = JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8'));
      assert.deepEqual(T.validateTown(t, defs, refs).errors.filter((e: any) => !/interior/.test(e.message)), [], id);
      const r = T.townReachability(t, defs);
      assert.equal(r.reached, r.total, id + ' fully walkable');
      assert.ok(t.buildings.some((b: any) => b.required) && t.buildings.some((b: any) => !b.required), id + ' has required and optional buildings');
      for (const l of t.landmarks) landmarks.push(l.key);
    }
    assert.ok(landmarks.includes('statue_of_val') && landmarks.includes('trigs_fountain_of_yufe'));
  });

  it('the browser bundle exposes every town function', () => {
    const ctx: any = vm.createContext({ window: {} });
    vm.runInContext(renderTownModelScript(), ctx);
    for (const f of T.TOWN_MODEL_FUNCTIONS) assert.equal(typeof ctx.window.TownModel[f.name], 'function', f.name);
    assert.equal(ctx.window.TownModel.validateTown(flat(), defs, refs).valid, true);
  });
});
