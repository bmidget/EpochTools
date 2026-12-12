import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import * as M from '../../packages/stage-creator/src/stageModel.ts';
import { renderModelScript } from '../../packages/stage-creator/src/server.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

const MASTER = path.join(process.cwd(), 'data', 'master', 'BaseCampaign');
const defs = JSON.parse(fs.readFileSync(path.join(MASTER, 'stage-definitions.json'), 'utf8'));
const example = () => JSON.parse(fs.readFileSync(path.join(MASTER, 'stages', 'riverside_shrine.json'), 'utf8'));
const refs = {
  biomes: ['forest', 'desert', 'fire_mountain', 'tundra'],
  epochs: ['stone_age', 'fantasy', 'sci_fi'],
  factions: ['obsidian_mammoth_clan'],
  events: ['event_echoing_grove'],
  monuments: [{ id: 'sunlit_glade', allowRoamingEnemies: false, entrySides: ['south', 'west'], stageSize: { width: 34, depth: 22 } }],
};

/** A small flat valid stage: 8×6 grass with one south entrance. */
function flat(w = 8, d = 6): any {
  const s = M.createStage({ id: 'test_stage', name: 'Test', width: w, depth: d, baseTile: 'grass', biomeId: 'forest' }, defs);
  s.lore.push({ id: 'fact_1', text: 'A fact.' });
  s.entrances.push({ id: 'south', side: 'south', start: 0, width: 2, tags: [], required: true, locked: false });
  return s;
}
const messages = (v: M.StageValidationResult, sev: string = 'error') => v.issues.filter((i) => i.severity === sev).map((i) => i.message);

describe('Stage model — grid editing', () => {
  it('creates a blank stage with all layers sized width × depth', () => {
    const s = M.createStage({ id: 'a', width: 10, depth: 5 }, defs);
    assert.equal(s.layers.base.length, 5);
    assert.equal(s.layers.base[0].length, 10);
    assert.equal(s.layers.height[4].length, 10);
    assert.equal(s.layers.locks[0], '..........');
    assert.equal(M.cellTerrain(s, 3, 3), 'grass');
    assert.ok(M.gridShapeOk(s));
  });

  it('clamps sizes to the catalogue limits (non-square allowed)', () => {
    const s = M.createStage({ id: 'a', width: 2, depth: 500 }, defs);
    assert.deepEqual(s.size, { width: 4, depth: 128 });
  });

  it('paints base / overlay / height / locks and assigns legend characters on demand', () => {
    const s = flat();
    assert.equal(M.paintCells(s, 'base', [[1, 1], [2, 1]], 'sand'), 2);
    assert.equal(M.cellTerrain(s, 2, 1), 'sand');
    assert.equal(s.legend.base.s, 'sand');
    M.paintCells(s, 'base', [[1, 2]], 'snow'); // 's' is taken → another char
    assert.equal(M.cellTerrain(s, 1, 2), 'snow');
    assert.equal(Object.values(s.legend.base).filter((v) => v === 'snow').length, 1);
    M.paintCells(s, 'overlay', [[3, 3]], 'tree');
    assert.equal(M.cellOverlay(s, 3, 3), 'tree');
    M.paintCells(s, 'height', [[4, 4]], 7);
    assert.equal(M.cellHeight(s, 4, 4), 7);
    M.paintCells(s, 'locks', [[0, 0]], true);
    assert.ok(M.cellLocked(s, 0, 0));
    M.paintCells(s, 'base', [[5, 5]], null);
    assert.ok(M.isVoid(s, 5, 5));
    assert.equal(M.paintCells(s, 'base', [[99, 99]], 'sand'), 0, 'out of bounds is ignored');
  });

  it('adjusts heights within 0 … maxHeight and skips void', () => {
    const s = flat();
    const max = M.resolveGrid(defs).maxHeight;
    assert.equal(max, 12, '3 bricks per story × 4 stories');
    M.adjustHeights(s, [[0, 0]], 20, max);
    assert.equal(M.cellHeight(s, 0, 0), 12);
    M.adjustHeights(s, [[0, 0]], -30, max);
    assert.equal(M.cellHeight(s, 0, 0), 0);
    M.paintCells(s, 'base', [[1, 0]], null);
    assert.equal(M.adjustHeights(s, [[1, 0]], 1, max), 0);
  });

  it('brush, rect and flood-fill cell sets', () => {
    const s = flat();
    assert.equal(M.brushCells(s, 0, 0, 3).length, 4, 'clipped at the corner');
    assert.equal(M.brushCells(s, 3, 3, 3).length, 9);
    assert.equal(M.rectCells(2, 2, 0, 0).length, 9);
    M.paintCells(s, 'base', M.rectCells(0, 0, 7, 0), 'water');
    assert.equal(M.floodFillCells(s, 'base', 3, 0).length, 8);
    assert.equal(M.floodFillCells(s, 'base', 3, 3).length, 40);
    M.paintCells(s, 'height', [[2, 2], [2, 3]], 2);
    assert.equal(M.floodFillCells(s, 'height', 2, 2).length, 2);
  });

  it('tidy clears void cells and prunes unused legend entries', () => {
    const s = flat();
    M.paintCells(s, 'base', [[0, 0]], 'sand');
    M.paintCells(s, 'overlay', [[1, 1]], 'rock');
    M.paintCells(s, 'height', [[1, 1]], 3);
    M.paintCells(s, 'base', [[0, 0], [1, 1]], null);
    M.tidyStage(s);
    assert.equal(M.cellOverlay(s, 1, 1), null);
    assert.equal(M.cellHeight(s, 1, 1), 0);
    assert.ok(!Object.values(s.legend.base).includes('sand'));
    assert.ok(!Object.values(s.legend.overlay).includes('rock'));
    assert.equal(s.legend.base._, null);
  });

  it('normalizes older / partial files without touching valid data', () => {
    const s: any = { id: 'x', name: 'X', size: { width: 4, depth: 4 }, layers: { base: ['gggg', 'gggg', 'gggg', 'gggg'] }, legend: { base: { g: 'grass' } } };
    M.normalizeStage(s);
    assert.equal(s.status, 'draft');
    assert.deepEqual(s.objects, []);
    assert.equal(s.layers.locks.length, 4);
    assert.equal(s.variation.allow.height, false);
    assert.equal(s.legend.overlay['.'], null);
  });
});

describe('Stage model — resize with anchors', () => {
  it('computes the offset for all 9 anchors', () => {
    const expect: Record<string, [number, number]> = {
      nw: [0, 0], n: [2, 0], ne: [4, 0], w: [0, 1], c: [2, 1], e: [4, 1], sw: [0, 2], s: [2, 2], se: [4, 2],
    };
    for (const a of M.stageAnchors()) {
      const o = M.anchorOffset(a, 4, 4, 8, 6);
      assert.deepEqual([o.dx, o.dy], expect[a], a);
    }
  });

  it('grows with the content pinned to the anchor and fills new cells', () => {
    const s = flat(4, 4);
    M.paintCells(s, 'height', [[0, 0]], 5);
    const { stage: r } = M.resizeStage(s, 6, 5, 'se', 'sand');
    assert.deepEqual(r.size, { width: 6, depth: 5 });
    assert.equal(M.cellHeight(r, 2, 1), 5);
    assert.equal(M.cellTerrain(r, 0, 0), 'sand');
    assert.equal(M.cellTerrain(r, 5, 4), 'grass');
    assert.ok(M.gridShapeOk(r));
    assert.deepEqual(s.size, { width: 4, depth: 4 }, 'input untouched');
  });

  it('grows into void when no fill tile is given', () => {
    const { stage: r } = M.resizeStage(flat(4, 4), 5, 4, 'nw', null);
    assert.ok(M.isVoid(r, 4, 0));
  });

  it('shrinking reports removed and clipped elements', () => {
    const s = flat(8, 6);
    s.objects.push({ id: 'hut', type: 'hut', x: 6, y: 0, w: 2, d: 2, height: 3, facing: 'south', locked: false });
    s.hotspots.push({ id: 'hs', type: 'no_enemies', rects: [{ x: 2, y: 0, w: 5, h: 2 }], params: {}, locked: false });
    s.connectors.push({ id: 'lad', type: 'ladder', from: { x: 7, y: 3 }, to: { x: 7, y: 4 }, locked: false });
    s.entrances.push({ id: 'n', side: 'north', start: 3, width: 3, tags: [], required: false, locked: false });
    const { stage: r, report } = M.resizeStage(s, 5, 6, 'nw', 'grass');
    assert.deepEqual(report.removed.sort(), ['connector lad', 'object hut']);
    assert.deepEqual(report.clipped.sort(), ['entrance n', 'hotspot hs']);
    assert.deepEqual(r.hotspots[0].rects[0], { x: 2, y: 0, w: 3, h: 2 });
    assert.equal(r.entrances.find((e: any) => e.id === 'n').width, 2);
  });

  it('shifts elements with the anchor when growing', () => {
    const s = flat(4, 4);
    s.objects.push({ id: 'well', type: 'well', x: 1, y: 1, w: 1, d: 1, height: 1, facing: 'south', locked: false });
    const { stage: r } = M.resizeStage(s, 6, 6, 'c', 'grass');
    assert.deepEqual([r.objects[0].x, r.objects[0].y], [2, 2]);
    assert.equal(r.entrances[0].start, 1, 'south entrance slides along its edge');
  });
});

describe('Stage model — traversal and reachability', () => {
  it('walks level ground, jumps up 1 brick, drops up to 3, but cannot climb 2', () => {
    const s = flat(6, 4);
    s.entrances = [{ id: 'w', side: 'west', start: 0, width: 4, tags: [], required: false, locked: false }];
    M.paintCells(s, 'height', M.rectCells(2, 0, 2, 3), 1); // jumpable ledge
    M.paintCells(s, 'height', M.rectCells(3, 0, 5, 3), 3); // +2 from the ledge: a wall
    const r = M.stageReachability(s, defs);
    assert.equal(r.reachable[0 * 6 + 2], true, 'jumped onto the 1-brick ledge');
    assert.equal(r.reachable[0 * 6 + 3], false, 'cannot jump 2 bricks');
    // from the top, dropping down 3 is fine
    const fromTop = M.reachableFrom(s, defs, [[5, 0]]);
    assert.equal(fromTop[0], true);
  });

  it('drops higher than maxDropDown are one-way walls', () => {
    const s = flat(4, 4);
    M.paintCells(s, 'height', M.rectCells(2, 0, 3, 3), 5);
    const r = M.reachableFrom(s, defs, [[3, 0]]);
    assert.equal(r[0], false);
    s.traversal = { maxDropDown: 6 };
    assert.equal(M.reachableFrom(s, defs, [[3, 0]])[0], true, 'per-stage traversal override');
  });

  it('water, blocking overlays and blocking objects are not walkable', () => {
    const s = flat(6, 4);
    M.paintCells(s, 'base', [[0, 0]], 'water');
    M.paintCells(s, 'overlay', [[1, 0]], 'tree');
    M.paintCells(s, 'overlay', [[2, 0]], 'bush');
    s.objects.push({ id: 'h', type: 'hut', x: 3, y: 0, w: 2, d: 2, height: 3, facing: 'south', locked: false });
    const walk = M.walkGrid(s, defs);
    assert.deepEqual([walk[0], walk[1], walk[2], walk[3], walk[4], walk[5]], [false, false, true, false, false, true]);
    s.objects[0].blocksMovement = false;
    assert.equal(M.walkGrid(s, defs)[3], true, 'per-object override');
  });

  it('connectors link landings in both directions (even a 1-brick step)', () => {
    const s = flat(6, 4);
    M.paintCells(s, 'height', M.rectCells(3, 0, 5, 3), 6);
    assert.equal(M.reachableFrom(s, defs, [[0, 0]])[5], false);
    s.connectors.push({ id: 'l', type: 'ladder', from: { x: 2, y: 1 }, to: { x: 3, y: 1 }, locked: false });
    assert.equal(M.reachableFrom(s, defs, [[0, 0]])[5], true);
    assert.deepEqual(M.connectorProblems(s, defs, s.connectors[0]), []);
    const s2 = flat(6, 4);
    M.paintCells(s2, 'height', M.rectCells(3, 0, 5, 3), 1);
    s2.connectors.push({ id: 'st', type: 'stairs', from: { x: 2, y: 1 }, to: { x: 3, y: 1 }, locked: false });
    assert.deepEqual(M.connectorProblems(s2, defs, s2.connectors[0]), [], 'a connector may span a single jumpable brick');
  });

  it('derives same-level regions and their links for the generator', () => {
    const s = example();
    const d = M.deriveRegions(s, defs);
    const levels = d.regions.map((r: any) => r.level).sort();
    assert.ok(levels.includes(0) && levels.includes(4));
    assert.ok(d.links.some((l: any) => l.kind === 'stairs' && l.connectorId === 'shrine_steps'));
    assert.ok(d.links.some((l: any) => l.kind === 'bridge'));
    assert.ok(d.links.some((l: any) => l.kind === 'ladder'));
    assert.ok(d.links.some((l: any) => l.kind === 'jump'));
    assert.equal(d.regionGrid.length, s.size.depth);
    assert.ok(d.entrances.south_road.length >= 1);
    assert.ok(d.regions.every((r: any) => r.reachable));
  });
});

describe('Stage model — connector rules', () => {
  const base = () => {
    const s = flat(10, 6);
    M.paintCells(s, 'height', M.rectCells(6, 0, 9, 5), 3);
    return s;
  };
  it('stairs: straight, 1 brick per cell, ground below, auto-filled steps', () => {
    const s = base();
    const ok = { id: 's', type: 'stairs', from: { x: 3, y: 2 }, to: { x: 6, y: 2 }, locked: false };
    assert.deepEqual(M.connectorProblems(s, defs, ok), []);
    M.autoFillConnectorHeights(s, ok, defs);
    assert.deepEqual([4, 5].map((x) => M.cellHeight(s, x, 2)), [1, 2]);
    const steep = { ...ok, from: { x: 5, y: 2 } };
    M.paintCells(s, 'height', [[5, 2]], 0);
    assert.match(M.connectorProblems(s, defs, steep).join(), /needs a run of 3/);
    const diagonal = { ...ok, to: { x: 6, y: 3 } };
    assert.match(M.connectorProblems(s, defs, diagonal).join(), /straight line/);
    const flatStairs = { ...ok, from: { x: 0, y: 2 }, to: { x: 2, y: 2 } };
    assert.match(M.connectorProblems(s, defs, flatStairs).join(), /at least 1 brick/);
  });

  it('wide connectors check every lane', () => {
    const s = base();
    const c = { id: 's', type: 'stairs', from: { x: 3, y: 4 }, to: { x: 6, y: 4 }, width: 3, locked: false };
    assert.equal(M.connectorLanes(c).length, 3);
    assert.match(M.connectorProblems(s, defs, c).join(), /landing outside the stage \(lane 3\)/);
  });

  it('bridges: level landings, must cross a gap, max span', () => {
    const s = flat(12, 4);
    M.paintCells(s, 'base', M.rectCells(3, 0, 5, 3), 'water');
    const ok = { id: 'b', type: 'bridge', from: { x: 2, y: 1 }, to: { x: 6, y: 1 }, locked: false };
    assert.deepEqual(M.connectorProblems(s, defs, ok), []);
    const noGap = { ...ok, from: { x: 7, y: 1 }, to: { x: 9, y: 1 } };
    assert.match(M.connectorProblems(s, defs, noGap).join(), /not a gap/);
    M.paintCells(s, 'height', [[6, 1]], 2);
    assert.match(M.connectorProblems(s, defs, ok).join(), /must be level/);
    const tooLong = { ...ok, type: 'bridge', from: { x: 0, y: 2 }, to: { x: 11, y: 2 } };
    assert.match(M.connectorProblems(s, defs, tooLong).join(), /spans at most 8/);
    // a bridge between two raised cells over lower walkable ground is fine
    const s2 = flat(8, 4);
    M.paintCells(s2, 'height', [[1, 1], [5, 1]], 3);
    assert.deepEqual(M.connectorProblems(s2, defs, { id: 'b', type: 'rope_bridge', from: { x: 1, y: 1 }, to: { x: 5, y: 1 } }), []);
  });

  it('ladders join neighbours only', () => {
    const s = base();
    assert.match(M.connectorProblems(s, defs, { id: 'l', type: 'ladder', from: { x: 4, y: 1 }, to: { x: 6, y: 1 } }).join(), /neighbouring/);
  });

  it('landings must be walkable', () => {
    const s = base();
    M.paintCells(s, 'overlay', [[5, 1]], 'rock');
    assert.match(M.connectorProblems(s, defs, { id: 'l', type: 'ladder', from: { x: 5, y: 1 }, to: { x: 6, y: 1 } }).join(), /not walkable/);
  });
});

describe('Stage model — validation', () => {
  it('the shipped example stage is valid with no warnings', () => {
    const v = M.validateStage(example(), defs, refs);
    assert.deepEqual(v.issues, []);
  });

  it('reports structural problems without throwing', () => {
    assert.equal(M.validateStage(null, defs).valid, false);
    assert.equal(M.validateStage([], defs).valid, false);
    const s = flat();
    s.layers.base[2] = 'ggg';
    assert.match(messages(M.validateStage(s, defs)).join(), /row 2 must be 8 characters/);
    const s2 = flat();
    s2.layers.height[0][0] = 13;
    assert.match(messages(M.validateStage(s2, defs)).join(), /whole number 0…12/);
    const s3 = flat();
    s3.layers.base[0] = 'Zggggggg';
    assert.match(messages(M.validateStage(s3, defs)).join(), /"Z" which is not in the legend/);
    const s4 = flat();
    s4.legend.base.q = 'marble';
    assert.match(messages(M.validateStage(s4, defs)).join(), /unknown terrain "marble"/);
  });

  it('checks ids, biome, lore epochs and monuments against references', () => {
    const s = flat();
    s.id = 'Bad Id';
    s.biomeId = 'moon';
    s.lore.push({ id: 'fact_1', text: '' });
    s.lore.push({ id: 'fact_3', text: 'x', epochs: ['bronze_age'] });
    s.isMonument = true;
    s.monumentId = 'Not A Slug';
    M.normalizeStage(s);
    const m = messages(M.validateStage(s, defs, refs)).join('\n');
    assert.match(m, /id must be lowercase/);
    assert.match(m, /unknown biome "moon"/);
    assert.match(m, /duplicate lore id "fact_1"/);
    assert.match(m, /lore fact is empty/);
    assert.match(m, /unknown epoch "bronze_age"/);
    assert.match(m, /monument id must be a slug/);
  });

  it('objects: unknown type, unregistered special key, overlap, outside, uneven ground', () => {
    const s = flat();
    s.objects.push({ id: 'a', type: 'castle', x: 0, y: 0, w: 1, d: 1, height: 1, facing: 'south', locked: false });
    s.objects.push({ id: 'b', type: 'special', key: 'dancing_stone', x: 2, y: 0, w: 1, d: 1, height: 1, facing: 'south', locked: false });
    s.objects.push({ id: 'c', type: 'hut', x: 4, y: 0, w: 2, d: 2, height: 3, facing: 'south', locked: false });
    s.objects.push({ id: 'd', type: 'well', x: 5, y: 1, w: 1, d: 1, height: 1, facing: 'south', locked: false });
    s.objects.push({ id: 'e', type: 'tent', x: 7, y: 4, w: 2, d: 2, height: 2, facing: 'south', locked: false });
    M.paintCells(s, 'height', [[4, 0]], 1);
    const v = M.validateStage(s, defs, refs);
    const m = messages(v).join('\n');
    assert.match(m, /unknown object type "castle"/);
    assert.match(m, /special key "dancing_stone" is not registered/);
    assert.match(m, /overlaps another object/);
    assert.match(m, /outside the stage/);
    assert.match(messages(v, 'warning').join(), /uneven ground/);
  });

  it('special objects players cannot reach are flagged', () => {
    const s = flat(10, 6);
    M.paintCells(s, 'height', M.rectCells(5, 0, 9, 5), 4);
    s.objects.push({ id: 't', type: 'special', key: 'big_talking_tree', x: 6, y: 1, w: 3, d: 3, height: 9, facing: 'south', locked: true });
    assert.match(messages(M.validateStage(s, defs, refs), 'warning').join(), /cannot reach Big Talking Tree/);
    s.connectors.push({ id: 'l', type: 'ladder', from: { x: 4, y: 0 }, to: { x: 5, y: 0 }, locked: false });
    assert.ok(!/cannot reach/.test(messages(M.validateStage(s, defs, refs), 'warning').join()));
  });

  it('hot spots: type, params, refs, overlap warnings', () => {
    const s = flat();
    s.hotspots.push({ id: 'a', type: 'volcano', rects: [{ x: 0, y: 0, w: 2, h: 2 }], params: {}, locked: false });
    s.hotspots.push({ id: 'b', type: 'event_trigger', rects: [{ x: 0, y: 0, w: 2, h: 2 }], params: {}, locked: false });
    s.hotspots.push({ id: 'c', type: 'enemy_spawn', rects: [{ x: 0, y: 0, w: 3, h: 3 }], params: { factionId: 'ghosts', maxCount: 9 }, locked: false });
    s.hotspots.push({ id: 'd', type: 'no_enemies', rects: [{ x: 1, y: 1, w: 2, h: 2 }, { x: 7, y: 5, w: 2, h: 1 }], params: {}, locked: false });
    const v = M.validateStage(s, defs, refs);
    const m = messages(v).join('\n');
    assert.match(m, /unknown hot-spot type "volcano"/);
    assert.match(m, /needs "eventId"/);
    assert.match(m, /unknown factions id "ghosts"/);
    assert.match(m, /maxCount must be ≤ 3/);
    assert.match(m, /rect extends outside/);
    assert.match(messages(v, 'warning').join(), /enemy spawn overlaps a no-enemies area/);
  });

  it('entrances: bounds, walkability, required pairs must reach each other', () => {
    const s = flat(8, 6);
    s.entrances.push({ id: 'n', side: 'north', start: 6, width: 3, tags: [], required: false, locked: false });
    s.entrances.push({ id: 'w', side: 'west', start: 0, width: 1, tags: [], required: false, locked: false });
    M.paintCells(s, 'base', [[0, 0]], 'water');
    let m = messages(M.validateStage(s, defs, refs)).join('\n');
    assert.match(m, /runs past the end of the north edge/);
    assert.match(m, /entrance "w" has no walkable cell/);
    const s2 = flat(8, 6);
    M.paintCells(s2, 'height', M.rectCells(0, 0, 7, 2), 5);
    s2.entrances.push({ id: 'top', side: 'north', start: 0, width: 2, tags: [], required: true, locked: false });
    m = messages(M.validateStage(s2, defs, refs)).join('\n');
    assert.match(m, /"top" cannot be reached from "south"/);
    s2.connectors.push({ id: 'lad', type: 'ladder', from: { x: 0, y: 3 }, to: { x: 0, y: 2 }, locked: false });
    assert.equal(M.validateStage(s2, defs, refs).valid, true);
  });

  it('one-way drops make required entrances fail in one direction only', () => {
    const s = flat(4, 8);
    M.paintCells(s, 'height', M.rectCells(0, 0, 3, 3), 3);
    s.entrances.push({ id: 'top', side: 'north', start: 0, width: 2, tags: [], required: true, locked: false });
    const m = messages(M.validateStage(s, defs, refs));
    assert.deepEqual(m, ['required entrance "top" cannot be reached from "south"']);
  });

  it('unreachable cells are info (often intentional), not errors', () => {
    const s = flat(8, 6);
    M.paintCells(s, 'height', M.rectCells(6, 0, 7, 1), 6);
    const v = M.validateStage(s, defs, refs);
    assert.equal(v.valid, true);
    assert.match(v.infos.map((i) => i.message).join(), /4 walkable cell\(s\) cannot be reached/);
    assert.equal(v.infos[0]!.cells!.length, 4);
  });

  it('production needs a name and an entrance; draft only warns', () => {
    const s = flat();
    s.name = '';
    s.entrances = [];
    assert.equal(M.validateStage(s, defs, refs).valid, true);
    s.status = 'production';
    const m = messages(M.validateStage(s, defs, refs)).join('\n');
    assert.match(m, /no name/);
    assert.match(m, /no entrances/);
  });

  it('monument stages: id, ownership, details, scenarios and epoch skins', () => {
    const s = flat();
    s.isMonument = true;
    M.normalizeStage(s);
    let v = M.validateStage(s, defs, refs);
    assert.match(messages(v, 'warning').join('\n'), /needs a monument id/);
    assert.match(messages(v, 'warning').join('\n'), /no scenarios/);
    assert.match(messages(v, 'warning').join('\n'), /no fantasy epoch skin lore/);
    s.status = 'production';
    v = M.validateStage(s, defs, refs);
    assert.match(messages(v).join('\n'), /needs a monument id/);
    assert.match(messages(v).join('\n'), /no scenarios/);
    s.status = 'draft';
    s.monumentId = 'sunlit_glade';
    assert.match(messages(M.validateStage(s, defs, { ...refs, monumentOwners: { sunlit_glade: 'other_stage' } })).join(), /already defined by stage "other_stage"/);
    s.monument.scenarios = [
      { id: 'a', title: 'A', kind: 'rumor', weight: 1, description: 'x', requiredKeyTag: '', rewardCardId: 'no_such_card', setsFlags: [] },
      { id: 'a', title: '', kind: 'dance', weight: 0, description: '', requiredKeyTag: '', setsFlags: [] },
    ];
    s.monument.visualVariantPools.paletteTints = ['green'];
    s.monument.visualVariantPools.mistDensityRange = [0.5, 0.1];
    s.monument.epochSkins = { bronze_age: { paletteHex: 'red', accentHex: '#FFFFFF', propTheme: '', loreText: 'x' } };
    v = M.validateStage(s, defs, { ...refs, cards: ['quick_mend'] });
    const m = messages(v).join('\n');
    assert.match(m, /unknown card "no_such_card"/);
    assert.match(m, /duplicate scenario id "a"/);
    assert.match(m, /needs a title/);
    assert.match(m, /weight must be > 0/);
    assert.match(m, /palette tints must be #RRGGBB/);
    assert.match(m, /mist density range/);
    assert.match(m, /unknown epoch "bronze_age"/);
    assert.match(m, /paletteHex must be #RRGGBB/);
    assert.match(messages(v, 'warning').join(), /unusual kind "dance"/);
  });

  it('tells what saving as production will change in monuments.json', () => {
    const monuments = JSON.parse(fs.readFileSync(path.join(MASTER, 'monuments.json'), 'utf8')).monuments;
    const glade = monuments.find((m: any) => m.id === 'sunlit_glade');
    const s = M.stageFromMonument(glade, defs);
    let v = M.validateStage(s, defs, { ...refs, monuments });
    assert.ok(!v.infos.some((i) => /updates monuments.json/.test(i.message)), 'freshly imported = in sync');
    M.paintCells(s, 'height', M.rectCells(0, 0, 10, 10), 4);
    s.monument.subtitle = 'New subtitle';
    v = M.validateStage(s, defs, { ...refs, monuments });
    assert.match(v.infos.map((i) => i.message).join(), /updates monuments.json: subtitle, elevationLevels/);
    s.monumentId = 'brand_new';
    v = M.validateStage(s, defs, { ...refs, monuments });
    assert.match(v.infos.map((i) => i.message).join(), /renames monument "sunlit_glade" → "brand_new"/);
    delete s.publishedMonumentId;
    v = M.validateStage(s, defs, { ...refs, monuments });
    assert.match(v.infos.map((i) => i.message).join(), /no "brand_new" yet/);
    s.monumentId = 'sunlit_glade';
    v = M.validateStage(s, defs, { ...refs, monuments, playgroundMonumentOverrides: ['sunlit_glade'] });
    assert.match(v.warnings.map((i) => i.message).join(), /narrative playground has its own copy of "sunlit_glade"/);
  });

  it('variation: only known aspects; lock layer is "#" / "."', () => {
    const s = flat();
    s.variation.allow.weather = true;
    s.layers.locks[0] = 'x.......';
    const m = messages(M.validateStage(s, defs, refs)).join('\n');
    assert.match(m, /variation aspect "weather"/);
    assert.match(m, /locks may only contain/);
  });
});

describe('Stage model — monuments, export, formatting, browser shipping', () => {
  it('imports a monument record and republishes it unchanged', () => {
    const monuments = JSON.parse(fs.readFileSync(path.join(MASTER, 'monuments.json'), 'utf8')).monuments;
    const glade = monuments.find((m: any) => m.id === 'sunlit_glade');
    const s = M.stageFromMonument(glade, defs);
    assert.equal(s.isMonument, true);
    assert.equal(s.monumentId, 'sunlit_glade');
    assert.deepEqual(s.size, { width: 34, depth: 22 });
    assert.deepEqual(s.entrances.map((e: any) => e.side), ['south', 'west', 'east']);
    assert.equal(s.lore.length, 0, 'epoch lore stays in the epoch skins (one source)');
    assert.equal(s.monument.scenarios.length, 3);
    assert.ok(s.hotspots.some((h: any) => h.type === 'no_enemies'));
    assert.ok(s.hotspots.some((h: any) => h.type === 'safe_rest'));
    assert.deepEqual(M.monumentRecord(s, defs), glade, 'a flat, open haven republishes byte-for-byte');
    const v = M.validateStage(s, defs, { ...refs, monuments });
    assert.deepEqual(v.errors, []);
  });

  it('derives the layout fields of a monument record', () => {
    const s = flat(10, 6);
    s.isMonument = true;
    s.monumentId = 'test_mon';
    M.normalizeStage(s);
    let d = M.monumentDerived(s, defs);
    assert.deepEqual(d, { stageSize: { width: 10, depth: 6 }, elevationLevels: [0], entrySides: ['south'], hasRopeBridge: false, isSafeHaven: false, allowRoamingEnemies: true });
    M.paintCells(s, 'height', M.rectCells(5, 0, 9, 2), 3); // one story up
    M.paintCells(s, 'base', M.rectCells(0, 3, 9, 3), 'water');
    s.connectors.push({ id: 'rb', type: 'rope_bridge', from: { x: 2, y: 2 }, to: { x: 2, y: 4 }, locked: false });
    s.entrances.push({ id: 'w', side: 'west', start: 0, width: 2, tags: [], required: false, locked: false });
    s.hotspots.push({ id: 'rest', type: 'safe_rest', rects: [{ x: 0, y: 0, w: 2, h: 2 }], params: {}, locked: false });
    s.hotspots.push({ id: 'calm', type: 'no_enemies', rects: [{ x: 0, y: 0, w: 10, h: 6 }], params: {}, locked: false });
    d = M.monumentDerived(s, defs);
    assert.deepEqual(d.elevationLevels, [0, 1]);
    assert.deepEqual(d.entrySides, ['south', 'west']);
    assert.equal(d.hasRopeBridge, true);
    assert.equal(d.isSafeHaven, true);
    assert.equal(d.allowRoamingEnemies, false);
    const rec = M.monumentRecord(s, defs);
    assert.deepEqual(Object.keys(rec), ['id', 'displayName', 'name', 'subtitle', 'kind', 'biomeId', 'initialState', 'archetype', 'stageSize', 'elevationLevels',
      'backdropType', 'isSafeHaven', 'allowRoamingEnemies', 'dayNightBehavior', 'hasHiddenAlcove', 'hasRopeBridge', 'requiredKeyTags', 'setsFlags',
      'visualVariantPools', 'scenarios', 'epochSkins']);
    assert.equal(rec.displayName, 'Test');
  });

  it('export ships production stages only, with derived graph and special keys', () => {
    const a = example();
    a.status = 'production';
    const b = flat();
    const bundle = M.buildStageExport([b, a], defs);
    assert.equal(bundle.stages.length, 1);
    assert.equal(bundle.stages[0].id, 'riverside_shrine');
    assert.ok(bundle.stages[0].derived.regions.length > 0);
    assert.deepEqual(bundle.specialObjects.map((s: any) => [s.key, s.usedBy]), [['big_talking_tree', ['riverside_shrine']]]);
    assert.equal(bundle.grid.brickPx, 100);
  });

  it('formats one grid row per line and round-trips exactly', () => {
    const s = example();
    const text = M.formatStageJson(s);
    assert.deepEqual(JSON.parse(text), s);
    assert.ok(text.includes('      [0, 0, 1, 1, 1, 1, 0, 0, 0, 4, 4, 4, 4, 4, 4, 4],\n'));
    assert.ok(text.includes('      "__gggggggsssssss",\n'));
    const small = M.createStage({ id: 'tiny', width: 4, depth: 4 }, defs);
    assert.ok(M.formatStageJson(small).includes('      "gggg",\n'), 'small grids still one row per line');
    assert.equal(M.formatStageJson(s), fs.readFileSync(path.join(MASTER, 'stages', 'riverside_shrine.json'), 'utf8'), 'file on disk is canonical');
  });

  it('the browser bundle exposes every model function and runs the same code', () => {
    const ctx: any = vm.createContext({ window: {} });
    vm.runInContext(renderModelScript(), ctx);
    const SM = ctx.window.StageModel;
    for (const f of M.STAGE_MODEL_FUNCTIONS) assert.equal(typeof SM[f.name], 'function', f.name);
    const v = SM.validateStage(example(), defs, refs);
    assert.equal(v.valid, true);
    const r = SM.stageReachability(example(), defs);
    assert.equal(r.reached, M.stageReachability(example(), defs).reached);
  });
});

describe('Stage model — reference variation (world builder)', () => {
  const ALL = { terrain: true, overlay: true, height: true, objects: true, hotspots: true, entrances: true, connectors: true };
  const NONE = { terrain: false, overlay: false, height: false, objects: false, hotspots: false, entrances: false, connectors: false };
  const seeds = Array.from({ length: 25 }, (_, i) => 'seed_' + i);

  it('is deterministic per seed and varies across seeds', () => {
    const s = example();
    const a = M.varyStage(s, defs, 'A', { allow: ALL, strength: 0.8 });
    const b = M.varyStage(s, defs, 'A', { allow: ALL, strength: 0.8 });
    assert.equal(JSON.stringify(a.stage), JSON.stringify(b.stage));
    const distinct = new Set(seeds.map((k) => JSON.stringify(M.varyStage(s, defs, k, { allow: ALL, strength: 0.8 }).stage)));
    assert.ok(distinct.size > 20, `only ${distinct.size} distinct variants`);
    assert.deepEqual(s, example(), 'the source is never mutated');
  });

  it('never touches locked cells or locked elements', () => {
    const s = example();
    const lockedEls = (st: any) => JSON.stringify(['objects', 'hotspots', 'entrances', 'connectors'].map((k) => st[k].filter((e: any) => e.locked)));
    for (const k of seeds) {
      const v = M.varyStage(s, defs, k, { allow: ALL, strength: 1 }).stage;
      for (let y = 0; y < s.size.depth; y++) {
        for (let x = 0; x < s.size.width; x++) {
          if (!M.cellLocked(s, x, y)) continue;
          assert.equal(M.cellTerrain(v, x, y), M.cellTerrain(s, x, y), `terrain ${x},${y} seed ${k}`);
          assert.equal(M.cellOverlay(v, x, y), M.cellOverlay(s, x, y), `overlay ${x},${y} seed ${k}`);
          assert.equal(M.cellHeight(v, x, y), M.cellHeight(s, x, y), `height ${x},${y} seed ${k}`);
        }
      }
      assert.equal(lockedEls(v), lockedEls(s), `locked elements, seed ${k}`);
      assert.deepEqual(v.layers.locks, s.layers.locks);
    }
  });

  it('only varies the aspects that are allowed', () => {
    const s = example();
    assert.deepEqual(M.varyStage(s, defs, 'x', { allow: NONE, strength: 1 }).stage, s);
    assert.deepEqual(M.varyStage(s, defs, 'x', { allow: ALL, strength: 0 }).stage, s);
    for (const k of seeds.slice(0, 10)) {
      const onlyTerrain = M.varyStage(s, defs, k, { allow: { ...NONE, terrain: true }, strength: 1 });
      assert.deepEqual(onlyTerrain.stage.layers.height, s.layers.height);
      assert.deepEqual(onlyTerrain.stage.layers.overlay, s.layers.overlay);
      assert.deepEqual(onlyTerrain.stage.objects, s.objects);
      assert.deepEqual(onlyTerrain.stage.entrances, s.entrances);
      assert.ok(onlyTerrain.changes.every((c: any) => c.aspect === 'terrain'));
      const noHeight = M.varyStage(s, defs, k, { allow: { ...ALL, height: false }, strength: 1 });
      assert.deepEqual(noHeight.stage.layers.height, s.layers.height);
    }
  });

  it('uses the stage’s own allow switches and strength by default', () => {
    const s = example();
    assert.equal(M.variationStrength(s), 0.35);
    s.variation.allow = { ...NONE };
    assert.deepEqual(M.varyStage(s, defs, 'k').stage, s);
    s.variation.allow = { ...NONE, overlay: true };
    s.variation.strength = 0;
    assert.equal(M.varyStage(s, defs, 'k').changes.length, 0);
  });

  it('keeps every variant valid, without new warnings or lost reachability', () => {
    const s = example();
    const base = M.stageReachability(s, defs);
    for (const k of seeds) {
      const r = M.varyStage(s, defs, k, { allow: ALL, strength: 1, refs });
      const v = M.validateStage(r.stage, defs, refs);
      assert.deepEqual(v.errors, [], `seed ${k}`);
      assert.deepEqual(v.warnings, [], `seed ${k}`);
      assert.ok(M.stageReachability(r.stage, defs).reached >= base.reached - Math.max(2, Math.floor(0.03 * base.walkable)));
      for (const o of r.stage.objects) {
        for (const c of M.objectCells(o)) assert.ok(['grass', 'dirt', 'path', 'stone'].includes(M.cellTerrain(r.stage, c[0]!, c[1]!)!), `${o.id} on solid ground (${k})`);
      }
    }
  });

  it('keeps required entrances and at least one entrance open', () => {
    const s = example();
    for (const k of seeds) {
      const v = M.varyStage(s, defs, k, { allow: ALL, strength: 1 }).stage;
      assert.ok(v.entrances.some((e: any) => e.id === 'south_road'), 'required entrance kept');
      assert.ok(v.entrances.length >= 1);
    }
  });

  it('reports what changed with the cells involved', () => {
    const r = M.varyStage(example(), defs, 'seed_3', { allow: ALL, strength: 1 });
    assert.ok(r.changes.length > 0);
    for (const c of r.changes) {
      assert.ok(M.variationAspects().includes(c.aspect));
      assert.ok(typeof c.message === 'string' && c.message);
      assert.ok(Array.isArray(c.cells) && c.cells.length > 0);
    }
  });

  it('validates variation.strength', () => {
    const s = flat();
    s.variation.strength = 2;
    assert.match(messages(M.validateStage(s, defs, refs)).join(), /strength must be a number from 0 to 1/);
  });

  it('catalogueUsage lists the stages using each entry', () => {
    const u = M.catalogueUsage([example(), flat()]);
    assert.deepEqual(u.terrain.grass.sort(), ['riverside_shrine', 'test_stage']);
    assert.deepEqual(u.terrain.water, ['riverside_shrine']);
    assert.deepEqual(u.overlay.tree, ['riverside_shrine']);
    assert.deepEqual(u.specialObjects.big_talking_tree, ['riverside_shrine']);
    assert.deepEqual(u.objects.house, ['riverside_shrine']);
    assert.deepEqual(u.hotspotTypes.enemy_spawn, ['riverside_shrine']);
    assert.deepEqual(u.connectorTypes.ladder, ['riverside_shrine']);
    assert.equal(u.terrain.snow, undefined);
  });
});

describe('Stage model — selection stack and moving', () => {
  it('lists everything at a cell bottom → top (zones under things, big zones under small ones)', () => {
    const s = example();
    const st = M.stackAt(s, defs, 13, 1);
    assert.deepEqual(st.map((i: any) => i.kind + ':' + i.id), ['terrain:stone', 'hotspot:no_random_foliage', 'hotspot:shrine_peace', 'object:elder_tree'], 'the whole-stage foliage zone lies under the smaller terrace zone');
    assert.equal(st[0].label, 'Stone');
    assert.equal(st[0].level, 4);
    assert.equal(st[3].label, 'Elder Talking Tree');
    assert.equal(st[3].special, true);
    assert.deepEqual(M.stackAt(s, defs, 6, 11).map((i: any) => [i.kind, i.id]), [['terrain', 'path'], ['hotspot', 'no_random_foliage'], ['entrance', 'south_road']]);
    const bridge = M.stackAt(s, defs, 6, 6);
    assert.deepEqual(bridge.map((i: any) => [i.kind, i.id]), [['terrain', 'water'], ['hotspot', 'no_random_foliage'], ['connector', 'river_bridge']]);
    const tree = M.stackAt(s, defs, 1, 4);
    assert.deepEqual(tree.map((i: any) => [i.kind, i.id]), [['terrain', 'grass'], ['hotspot', 'no_random_foliage'], ['overlay', 'tree']], 'things stand on top of zones');
    assert.deepEqual(M.stackAt(s, defs, 0, 0).map((i: any) => i.label), ['Void']);
    assert.deepEqual(M.stackAt(s, defs, 99, 0), []);
  });

  it('moves objects, overlay items, hot-spot areas, entrances and connectors (clamped)', () => {
    const s = example();
    const grab = (x: number, y: number) => {
      const st = M.stackAt(s, defs, x, y);
      return st[st.length - 1];
    };
    // object
    let item = grab(11, 9);
    let orig = structuredClone(M.stackElement(s, item));
    M.moveStackItem(s, item, orig, -2, -50);
    assert.deepEqual([s.objects[1].x, s.objects[1].y], [8, 0]);
    // overlay: moves to free cells only
    item = grab(1, 4);
    orig = { x: 1, y: 4 };
    item = M.moveStackItem(s, item, orig, 1, 0);
    assert.equal(M.cellOverlay(s, 2, 4), 'tree');
    assert.equal(M.cellOverlay(s, 1, 4), null);
    item = M.moveStackItem(s, item, orig, 2, 0); // (3,4) has a bush → stays
    assert.deepEqual([item.x, item.y], [2, 4]);
    assert.equal(M.cellOverlay(s, 3, 4), 'bush');
    // hot-spot area
    item = { kind: 'hotspot', id: 'south_bank_pack', rectIndex: 0 };
    orig = structuredClone(M.stackElement(s, item));
    M.moveStackItem(s, item, orig, 20, 1);
    assert.deepEqual(s.hotspots[1].rects[0], { x: 11, y: 8, w: 5, h: 4 });
    // edge entrance slides along its edge only
    item = { kind: 'entrance', id: 'east_trail' };
    orig = structuredClone(M.stackElement(s, item));
    M.moveStackItem(s, item, orig, -5, -3);
    assert.deepEqual([s.entrances[2].side, s.entrances[2].start], ['east', 5]);
    // connector keeps every lane inside
    item = { kind: 'connector', id: 'river_bridge' };
    orig = structuredClone(M.stackElement(s, item));
    M.moveStackItem(s, item, orig, 50, 0);
    assert.deepEqual([s.connectors[1].from.x, s.connectors[1].to.x], [14, 14], 'width 2 → last lane at x 15');
  });
});

describe('Stage model — regions, clips and prefabs', () => {
  it('copies a region with its elements and pastes it elsewhere with fresh ids', () => {
    const s = example();
    const clip = M.extractRegion(s, { x: 9, y: 7, w: 5, h: 5 });
    assert.deepEqual(clip.size, { width: 5, depth: 5 });
    assert.deepEqual(clip.objects.map((o: any) => [o.id, o.x, o.y]), [['ferry_house', 1, 1]]);
    assert.equal(M.cellTerrain(clip, 0, 0), 'water');
    const t = M.createStage({ id: 'target', width: 12, depth: 12 }, defs);
    const rep = M.pasteClip(t, clip, 2, 3);
    assert.equal(rep.cells, 25);
    assert.equal(rep.objects, 1);
    assert.deepEqual([t.objects[0].id, t.objects[0].x, t.objects[0].y], ['ferry_house_1', 3, 4]);
    assert.equal(M.cellTerrain(t, 2, 3), 'water');
    M.pasteClip(t, clip, 8, 3);
    assert.equal(t.objects[1].id, 'ferry_house_2');
    assert.deepEqual(rep.skipped, []);
  });

  it('pastes void clip cells as transparent and skips what falls outside', () => {
    const s = example();
    const clip = M.extractRegion(s, { x: 0, y: 0, w: 3, h: 2 }); // includes void cells
    const t = M.createStage({ id: 't', width: 6, depth: 6, baseTile: 'sand' }, defs);
    M.pasteClip(t, clip, 0, 0);
    assert.equal(M.cellTerrain(t, 0, 0), 'sand', 'void = transparent');
    assert.equal(M.cellTerrain(t, 2, 0), 'grass');
    const big = M.extractRegion(s, { x: 9, y: 7, w: 5, h: 5 });
    const rep = M.pasteClip(t, big, 4, 4);
    assert.equal(rep.cells, 4);
    assert.deepEqual(rep.skipped, ['object ferry_house']);
  });

  it('rotates clips 90° (four turns = identity)', () => {
    const s = example();
    const clip = M.extractRegion(s, { x: 4, y: 0, w: 8, h: 6 });
    const r1 = M.rotateClip(clip);
    assert.deepEqual(r1.size, { width: 6, depth: 8 });
    // old (x, y) → new (D-1-y, x)
    assert.equal(M.cellHeight(r1, 6 - 1 - 2, 5), M.cellHeight(clip, 5, 2));
    assert.equal(M.cellTerrain(r1, 6 - 1 - 1, 2), M.cellTerrain(clip, 2, 1));
    const r4 = M.rotateClip(M.rotateClip(M.rotateClip(r1)));
    assert.deepEqual(r4, clip);
    // a wide east-west connector keeps its lanes inside after turning
    const c = { id: 'w', type: 'stairs', from: { x: 0, y: 1 }, to: { x: 3, y: 1 }, width: 2, locked: false };
    const mini = { ...M.createStage({ id: 'm', width: 4, depth: 4 }, defs), connectors: [c] };
    const turned = M.rotateClip(mini);
    const cells = M.connectorCells(turned.connectors[0]);
    assert.ok(cells.every((p: number[]) => p[0]! >= 0 && p[0]! < 4 && p[1]! >= 0 && p[1]! < 4), JSON.stringify(cells));
    const want = M.connectorCells(c).map((p: number[]) => [4 - 1 - p[1]!, p[0]!].join()).sort();
    assert.deepEqual(cells.map((p: number[]) => p.join()).sort(), want);
  });

  it('clears a region’s contents but not its terrain', () => {
    const s = example();
    const rep = M.clearRegion(s, { x: 0, y: 8, w: 16, h: 4 });
    assert.equal(rep.objects, 1);
    assert.ok(rep.overlay >= 5);
    assert.ok(!s.hotspots.some((h: any) => h.id === 'south_bank_pack'));
    assert.equal(M.cellTerrain(s, 6, 9), 'path');
  });

  it('validates prefabs against the catalogue', () => {
    const clip = M.extractRegion(example(), { x: 9, y: 0, w: 7, h: 4 });
    assert.deepEqual(M.validatePrefab({ id: 'shrine_top', name: 'Shrine top', clip }, defs).errors, []);
    const bad = M.validatePrefab({ id: 'Bad', name: '', clip: { ...clip, legend: { base: { _: null, q: 'marble' }, overlay: { '.': null } } } }, defs);
    const m = bad.errors.map((e) => e.message).join('\n');
    assert.match(m, /prefab id must be a slug/);
    assert.match(m, /needs a name/);
    assert.match(m, /unknown terrain "marble"/);
  });
});

describe('Stage model — resizing zones, objects and entrances', () => {
  it('resizes a hot-spot area from any edge or corner, clamped to the stage and ≥ 1 cell', () => {
    const s = example();
    const item = { kind: 'hotspot', id: 'south_bank_pack', rectIndex: 0 }; // 0,8 5×4
    const orig = structuredClone(M.stackElement(s, item));
    M.resizeStackItem(s, item, orig, 'e', 12, 0);
    assert.deepEqual(s.hotspots[1].rects[0], { x: 0, y: 8, w: 12, h: 4 });
    M.resizeStackItem(s, item, orig, 'nw', -5, 2);
    assert.deepEqual(s.hotspots[1].rects[0], { x: 0, y: 2, w: 5, h: 10 }, 'each drag starts from the original box');
    M.resizeStackItem(s, item, orig, 'n', 0, 40);
    assert.deepEqual(s.hotspots[1].rects[0], { x: 0, y: 11, w: 5, h: 1 }, 'never smaller than one cell');
    M.resizeStackItem(s, item, orig, 'se', 99, 99);
    assert.deepEqual(s.hotspots[1].rects[0], { x: 0, y: 8, w: 16, h: 4 }, 'clamped to the stage');
  });

  it('covers the whole stage in one go', () => {
    const s = example();
    s.hotspots[1].rects.push({ x: 10, y: 10, w: 2, h: 2 });
    assert.equal(M.coverWholeStage(s, 'south_bank_pack'), true);
    assert.deepEqual(s.hotspots[1].rects, [{ x: 0, y: 0, w: 16, h: 12 }]);
    assert.equal(M.coverWholeStage(s, 'nope'), false);
  });

  it('resizes object footprints and slides edge-entrance ends along their edge', () => {
    const s = example();
    let item: any = { kind: 'object', id: 'ferry_house' }; // 10,8 3×3
    let orig = structuredClone(M.stackElement(s, item));
    M.resizeStackItem(s, item, orig, 'sw', 8, 12);
    assert.deepEqual([s.objects[1].x, s.objects[1].y, s.objects[1].w, s.objects[1].d], [8, 8, 5, 4]);
    item = { kind: 'entrance', id: 'east_trail' }; // east, start 8, width 3
    assert.deepEqual(M.itemBox(s, item).handles, ['n', 's']);
    orig = structuredClone(M.stackElement(s, item));
    M.resizeStackItem(s, item, orig, 'n', 0, 5);
    assert.deepEqual([s.entrances[2].start, s.entrances[2].width], [5, 6]);
    M.resizeStackItem(s, item, orig, 'e', 3, 0); // not a handle of an east entrance → unchanged
    assert.deepEqual([s.entrances[2].start, s.entrances[2].width], [5, 6]);
    assert.equal(M.itemBox(s, { kind: 'connector', id: 'river_bridge' }), null);
  });
});

describe('Stage model — entrance roles, conditions and triggers', () => {
  it('entries must lead to an exit and exits must be reachable (one-way drops count)', () => {
    const s = flat(8, 8);
    s.entrances = [
      { id: 'top', side: 'north', start: 0, width: 2, tags: [], required: false, locked: false, role: 'entry' },
      { id: 'bottom', side: 'south', start: 0, width: 2, tags: [], required: false, locked: false, role: 'exit' },
    ];
    M.paintCells(s, 'height', M.rectCells(0, 0, 7, 3), 3); // a 3-brick drop: top → bottom only
    assert.deepEqual(messages(M.validateStage(s, defs, refs)), [], 'you can drop down from the entry to the exit');
    s.entrances[0].role = 'exit';
    s.entrances[1].role = 'entry';
    const m = messages(M.validateStage(s, defs, refs)).join('\n');
    assert.match(m, /entry "bottom" does not lead to any exit/);
    assert.match(m, /exit "top" cannot be reached from any entry/);
    s.entrances[0].role = 'exit';
    s.entrances[1].role = 'exit';
    assert.match(messages(M.validateStage(s, defs, refs)).join(), /has exits but no entry/);
    s.entrances[0].role = 'sideways';
    assert.match(messages(M.validateStage(s, defs, refs)).join(), /role must be both, entry or exit/);
    assert.equal(M.entranceRole({}), 'both');
  });

  it('validates when / trigger blocks on objects and hot spots', () => {
    const s = flat();
    s.objects.push({ id: 'ship', type: 'special', key: 'big_talking_tree', x: 4, y: 0, w: 3, d: 3, height: 9, facing: 'south', locked: true,
      when: { flags: ['harbor:ship_docked'] }, trigger: { eventId: 'no_such_event', setsFlags: ['harbor:boarded'] } });
    s.hotspots.push({ id: 'bell', type: 'no_enemies', rects: [{ x: 0, y: 0, w: 1, h: 1 }], params: {}, locked: false, when: {}, trigger: {} });
    s.hotspots.push({ id: 'bad', type: 'no_enemies', rects: [{ x: 1, y: 0, w: 1, h: 1 }], params: {}, locked: false, when: { flags: 'x' }, trigger: { setsFlags: [3] } });
    const v = M.validateStage(s, defs, refs);
    const m = v.issues.map((i) => i.severity + ': ' + i.message).join('\n');
    assert.match(m, /error: .*unknown event "no_such_event"/);
    assert.match(m, /warning: .*condition has no flags/);
    assert.match(m, /warning: .*trigger does nothing yet/);
    assert.match(m, /error: .*when.flags must be a list/);
    assert.match(m, /error: .*trigger.setsFlags must be a list/);
    assert.match(m, /info: flag "harbor:ship_docked" is used in a condition but not set in this stage/);
  });

  it('knows which flags a stage sets and needs', () => {
    const s = flat();
    s.isMonument = true;
    M.normalizeStage(s);
    s.monument.scenarios = [{ id: 'a', title: 'A', kind: 'ambient', weight: 1, description: 'x', setsFlags: ['harbor:ship_docked'] }];
    s.objects.push({ id: 'ship', type: 'well', x: 0, y: 0, w: 1, d: 1, height: 1, facing: 'south', locked: false, when: { flags: ['harbor:ship_docked'], notFlags: ['harbor:storm'] }, trigger: { setsFlags: ['harbor:boarded'] } });
    assert.deepEqual(M.stageFlags(s), { sets: ['harbor:boarded', 'harbor:ship_docked'], needs: ['harbor:ship_docked', 'harbor:storm'] });
    const infos = M.validateStage(s, defs, refs).infos.map((i) => i.message).join();
    assert.match(infos, /"harbor:storm" is used in a condition but not set/);
    assert.ok(!/"harbor:ship_docked" is used/.test(infos), "set by a scenario, so no note");
  });
});

describe('Stage model — foliage zones and mirroring', () => {
  const zone = (id: string, rect: any, density: string, mix?: string) => ({ id, type: 'foliage', rects: [rect], params: mix ? { density, mix } : { density }, locked: false });

  it('maps foliage levels per cell: later zones win, default outside zones', () => {
    const s = flat(10, 6);
    s.hotspots.push(zone('big', { x: 0, y: 0, w: 10, h: 6 }, 'large', 'trees'));
    s.hotspots.push(zone('clear', { x: 4, y: 0, w: 2, h: 6 }, 'none'));
    const f = M.foliageMap(s, defs);
    assert.equal(f.level[0], 'large');
    assert.equal(f.mix[0], 'trees');
    assert.equal(f.level[4], 'none');
    const s2 = flat(10, 6);
    assert.equal(M.foliageMap(s2, defs).level[0], M.resolveFoliage(defs).defaultDensity);
    assert.deepEqual(M.foliageLevels(defs), ['none', 'small', 'medium', 'large']);
  });

  it('previews random foliage by level, never on paths, entrances, objects, keep-clear or water, and never cutting a path', () => {
    const s = flat(20, 12);
    s.entrances.push({ id: 'north', side: 'north', start: 18, width: 2, tags: [], required: true, locked: false });
    M.paintCells(s, 'base', M.rectCells(0, 5, 19, 5), 'water');
    s.connectors.push({ id: 'b', type: 'bridge', from: { x: 10, y: 4 }, to: { x: 10, y: 6 }, locked: false });
    s.hotspots.push(zone('woods', { x: 0, y: 0, w: 20, h: 12 }, 'large', 'trees'));
    s.hotspots.push(zone('none', { x: 0, y: 8, w: 6, h: 4 }, 'none'));
    s.hotspots.push({ id: 'kc', type: 'keep_clear', rects: [{ x: 12, y: 8, w: 4, h: 4 }], params: {}, locked: false });
    const before = M.stageReachability(s, defs);
    const p = M.foliagePreview(s, defs, 'seed');
    assert.ok(p.items.length > 20, 'a large zone gets plenty of foliage');
    const at = new Set(p.items.map((i: any) => i.x + ',' + i.y));
    const roads = structuredClone(s);
    M.paintCells(roads, 'base', M.rectCells(0, 2, 19, 2), 'path');
    const p2 = M.foliagePreview(roads, defs, 'seed');
    assert.ok(!p2.items.some((i: any) => i.y === 2), 'random foliage never grows on roads');
    for (const i of p.items) {
      assert.notEqual(M.cellTerrain(s, i.x, i.y), 'water');
      assert.ok(!(i.x < 6 && i.y >= 8), 'none zone stays empty');
      assert.ok(!(i.x >= 12 && i.x < 16 && i.y >= 8), 'keep-clear stays empty');
      assert.ok(['tree', 'pine'].includes(i.id), 'the trees mix');
    }
    assert.ok(!at.has('10,4') && !at.has('10,6') && !at.has('0,11') && !at.has('1,11'), 'landings and entrance approaches stay free');
    // the path survives: apply the preview and check every previously reachable cell (except planted ones)
    const t = structuredClone(s);
    for (const i of p.items) M.setCellValue(t, 'overlay', i.x, i.y, i.id);
    const after = M.stageReachability(t, defs);
    for (let k = 0; k < before.reachable.length; k++) if (before.reachable[k] && !at.has((k % 20) + ',' + Math.floor(k / 20))) assert.ok(after.reachable[k], 'cell ' + k + ' still reachable');
    assert.deepEqual(M.foliagePreview(s, defs, 'seed'), p, 'deterministic');
  });

  it('mirrors left ↔ right (and twice is the original)', () => {
    const s = example();
    const m = M.mirrorStage(s);
    const W = s.size.width;
    assert.equal(M.cellTerrain(m, W - 1, 3), M.cellTerrain(s, 0, 3));
    assert.equal(M.cellHeight(m, W - 1 - 12, 1), M.cellHeight(s, 12, 1));
    const tree = m.objects.find((o: any) => o.id === 'elder_tree');
    assert.deepEqual([tree.x, tree.y], [W - 12 - 3, 0]);
    assert.equal(m.objects.find((o: any) => o.id === 'ferry_house').facing, 'east', 'west-facing house now faces east');
    assert.equal(m.entrances.find((e: any) => e.id === 'west_trail').side, 'east');
    assert.equal(m.entrances.find((e: any) => e.id === 'south_road').start, W - 6 - 2);
    assert.deepEqual(M.connectorCells(m.connectors.find((c: any) => c.id === 'river_bridge')).map((p: number[]) => p.join()).sort(),
      M.connectorCells(s.connectors.find((c: any) => c.id === 'river_bridge')).map((p: number[]) => [W - 1 - p[0]!, p[1]].join()).sort());
    assert.deepEqual(M.mirrorStage(m), s);
    assert.deepEqual(M.validateStage(m, defs, refs).errors, []);
    assert.equal(M.stageReachability(m, defs).reached, M.stageReachability(s, defs).reached);
  });

  it('canBeMirrored defaults to true and must be a boolean', () => {
    assert.equal(M.createStage({ id: 'x' }, defs).canBeMirrored, true);
    const s: any = M.normalizeStage({ id: 'y', size: { width: 4, depth: 4 } });
    assert.equal(s.canBeMirrored, true);
    const t = flat();
    t.canBeMirrored = 'yes';
    assert.match(messages(M.validateStage(t, defs, refs)).join(), /canBeMirrored must be true or false/);
  });

  it('validates the catalogue foliage settings', () => {
    const bad = structuredClone(defs);
    bad.foliage = { densities: { none: 0, lots: 2 }, defaultDensity: 'huge', mixes: { odd: ['unicorn'] } };
    const m = M.validateDefinitions(bad).errors.map((e) => e.message).join('\n');
    assert.match(m, /"lots" must be a share from 0 to 1/);
    assert.match(m, /default foliage level "huge"/);
    assert.match(m, /unknown overlay item "unicorn"/);
  });
});

describe('Stage model — foliage marks, required entrances, NPC places', () => {
  it('marks planned foliage: more symbols for denser zones, none outside zones or on blocked cells', () => {
    const s = flat(30, 12);
    s.hotspots.push({ id: 'a', type: 'foliage', rects: [{ x: 0, y: 0, w: 10, h: 12 }], params: { density: 'small', mix: 'trees' }, locked: false });
    s.hotspots.push({ id: 'b', type: 'foliage', rects: [{ x: 10, y: 0, w: 10, h: 12 }], params: { density: 'large', mix: 'meadow' }, locked: false });
    s.hotspots.push({ id: 'c', type: 'foliage', rects: [{ x: 20, y: 0, w: 10, h: 12 }], params: { density: 'none' }, locked: false });
    M.paintCells(s, 'base', M.rectCells(10, 5, 19, 5), 'path');
    const marks = M.foliageMarks(s, defs);
    const small = marks.filter((m: any) => m.x < 10);
    const large = marks.filter((m: any) => m.x >= 10 && m.x < 20);
    assert.ok(large.length > small.length * 2, `large ${large.length} vs small ${small.length}`);
    assert.equal(marks.filter((m: any) => m.x >= 20).length, 0, 'none zone has no marks');
    assert.ok(small.every((m: any) => ['tree', 'pine'].includes(m.id)));
    assert.ok(!marks.some((m: any) => m.y === 5 && m.x >= 10 && m.x < 20), 'not on roads');
    assert.ok(!marks.some((m: any) => m.y === 11 && m.x < 2), 'not on entrances');
    assert.deepEqual(M.foliageMarks(s, defs), marks, 'stable');
    assert.deepEqual(M.foliageMarks(flat(30, 12), defs), [], 'no zones, no marks');
  });

  it('needs at least one required entrance (optional ones may be removed by the world builder)', () => {
    const s = flat();
    s.entrances[0].required = false;
    assert.match(messages(M.validateStage(s, defs, refs), 'warning').join(), /no entrance is required/);
    s.status = 'production';
    assert.match(messages(M.validateStage(s, defs, refs)).join(), /no entrance is required/);
  });

  it('plans NPC places: required, chances, and groups of alternative places with weighted odds', () => {
    const s = flat(12, 8);
    const npc = (id: string, params: any) => s.hotspots.push({ id, type: 'npc_anchor', label: id, rects: [{ x: 0, y: 0, w: 1, h: 1 }], params, locked: false });
    npc('merchant_a', { npcId: 'npc_grove_keeper', group: 'merchant', weight: 3, required: true });
    npc('merchant_b', { group: 'merchant', weight: 1 });
    npc('digger', { chance: 40 });
    npc('pilgrim', {});
    const plan = M.npcPlan(s);
    assert.deepEqual(plan.map((p: any) => [p.id, p.npcId, p.required, p.chance, p.places.map((q: any) => q.id + ':' + q.share)]), [
      ['merchant', 'npc_grove_keeper', true, 100, ['merchant_a:75', 'merchant_b:25']],
      ['digger', null, false, 40, ['digger:100']],
      ['pilgrim', null, false, 100, ['pilgrim:100']],
    ]);
    const rolls = Array.from({ length: 400 }, (_, i) => M.rollNpcs(s, 'r' + i));
    assert.ok(rolls.every((r: any[]) => r.filter((x) => x.slot === 'merchant').length === 1), 'the merchant always appears, at exactly one place');
    const atA = rolls.filter((r: any[]) => r.some((x) => x.placeId === 'merchant_a')).length / 400;
    assert.ok(atA > 0.65 && atA < 0.85, `weighted place ~75% (${atA})`);
    const digger = rolls.filter((r: any[]) => r.some((x) => x.slot === 'digger')).length / 400;
    assert.ok(digger > 0.3 && digger < 0.5, `digger ~40% (${digger})`);
    assert.deepEqual(M.rollNpcs(s, 'same'), M.rollNpcs(s, 'same'));
    assert.deepEqual(M.validateStage(s, defs, { ...refs, npcs: ['npc_grove_keeper'] }).errors, []);
    npc('merchant_c', { npcId: 'npc_forge_smith', group: 'merchant' });
    assert.match(messages(M.validateStage(s, defs, refs), 'warning').join(), /group "merchant" names different NPCs/);
    s.hotspots[0].params.npcId = 'nobody';
    assert.match(messages(M.validateStage(s, defs, { ...refs, npcs: ['npc_grove_keeper'] })).join(), /unknown npcs id "nobody"/);
  });
});

describe('Stage model — kinds, links, tunnels and the cave generator', () => {
  const scenarios = JSON.parse(fs.readFileSync(path.join(MASTER, 'cave-scenarios.json'), 'utf8')).scenarios;
  const prefabs = JSON.parse(fs.readFileSync(path.join(MASTER, 'stage-prefabs.json'), 'utf8')).prefabs;

  it('stages have a kind (area, interior, cave) and entrances can lead to other stages', () => {
    const s = flat();
    assert.equal(s.kind, 'area');
    s.kind = 'dungeon';
    assert.match(messages(M.validateStage(s, defs, refs)).join(), /kind must be area, interior or cave/);
    s.kind = 'interior';
    s.entrances[0].leadsTo = { stageId: 'nowhere' };
    assert.match(messages(M.validateStage(s, defs, { ...refs, stages: ['test_stage', 'tavern'] }), 'warning').join(), /leads to unknown stage "nowhere"/);
    s.entrances[0].leadsTo = { stageId: 'test_stage' };
    assert.match(messages(M.validateStage(s, defs, refs)).join(), /leads back into this stage/);
    s.entrances[0].leadsTo = { townId: 'town_x', buildingId: 'tavern' };
    assert.match(messages(M.validateStage(s, defs, { ...refs, townLayouts: ['town_y'] }), 'warning').join(), /unknown town layout "town_x"/);
    assert.deepEqual(M.foliageMarks(s, defs), [], 'interiors get no random foliage by default');
  });

  it('carves a winding tunnel that slopes walkably between two levels', () => {
    const s = M.createStage({ id: 't', width: 30, depth: 20, baseTile: 'rock_wall' }, defs);
    M.paintCells(s, 'base', M.rectCells(1, 1, 3, 3), 'cave_floor');
    M.paintCells(s, 'height', M.rectCells(1, 1, 3, 3), 6);
    M.paintCells(s, 'base', M.rectCells(25, 15, 28, 18), 'cave_floor');
    s.entrances = [{ id: 'w', side: 'west', start: 1, width: 3, tags: [], required: true, locked: false }];
    M.paintCells(s, 'base', [[0, 1], [0, 2], [0, 3]], 'cave_floor');
    M.paintCells(s, 'height', [[0, 1], [0, 2], [0, 3]], 6);
    const r = M.carveTunnel(s, { x: 2, y: 2 }, { x: 26, y: 16 }, { width: 2, meander: 0.7, seed: 'x', defs });
    assert.ok(r.carved > 30);
    assert.deepEqual(r.path[0], [2, 2]);
    assert.deepEqual(r.path[r.path.length - 1], [26, 16]);
    const reach = M.stageReachability(s, defs);
    assert.equal(reach.reached, reach.walkable, 'the whole tunnel can be walked (down and back up)');
    assert.equal(M.cellHeight(s, 26, 16), 0, 'the far chamber keeps its level');
  });

  for (const sc of scenarios) {
    it(`cave scenario "${sc.id}" is valid and always generates a valid, fully reachable cave`, () => {
      assert.deepEqual(M.validateCaveScenario(sc, defs).errors, []);
      let stamped = 0;
      for (let i = 0; i < 12; i++) {
        const r = M.generateCave(sc, defs, 'seed_' + i, { prefabs, refs });
        assert.equal(r.ok, true, `seed ${i}`);
        const s = r.stage;
        assert.equal(s.kind, 'cave');
        assert.deepEqual(M.validateStage(s, defs, refs).errors, [], `seed ${i}`);
        const reach = M.stageReachability(s, defs);
        assert.equal(reach.reached, reach.walkable, `everything reachable from the mouth (seed ${i})`);
        assert.equal(s.entrances.length, 1);
        assert.equal(s.entrances[0].id, 'cave_mouth');
        if (sc.entrance.side !== 'any') assert.equal(s.entrances[0].side, sc.entrance.side);
        assert.ok(s.hotspots.some((h: any) => h.type === 'loot'), 'treasure');
        if (sc.features.guardian) assert.ok(s.hotspots.some((h: any) => h.id === 'guardian'));
        if (sc.lake) assert.ok(Object.values(s.legend.base).includes('water'), 'an underground lake');
        assert.ok(r.report.chambers.length >= sc.chambers.count[0]);
        stamped += r.report.chambers.filter((c: any) => c.prefab).length;
      }
      assert.ok(stamped > 0, 'hand-made chamber prefabs get stamped in');
      assert.deepEqual(M.generateCave(sc, defs, 'same', { prefabs }).stage, M.generateCave(sc, defs, 'same', { prefabs }).stage, 'deterministic');
    });
  }

  it('the winding descent goes down from the mouth to the treasure', () => {
    const sc = scenarios.find((x: any) => x.id === 'winding_descent');
    const r = M.generateCave(sc, defs, 'descent', { prefabs });
    const levels = r.report.chambers.filter((c: any) => c.kind === 'chamber').map((c: any) => c.level);
    assert.equal(levels[0], sc.descent.from);
    assert.equal(levels[levels.length - 1], sc.descent.to);
    assert.deepEqual(levels, levels.slice().sort((a: number, b: number) => b - a), 'always going down');
    assert.equal(r.report.loot, r.report.chambers.filter((c: any) => c.kind === 'chamber').pop().id);
  });
});

describe('Stage model — Stage-Camera framing, Multi-Stage Monuments & Auto-Snap', () => {
  it('enforces Stage-Camera shallow depth & wider-than-deep guardrails and exposes presets', () => {
    const presets = M.stageCameraPresets();
    assert.ok(presets.length >= 4);
    for (const p of presets) {
      assert.ok(p.width > p.depth && p.depth >= 10 && p.depth <= 14, p.id);
    }

    const safe = flat(28, 12);
    safe.entrances.push({ id: 'north_gate', side: 'north', start: 12, width: 3, tags: [], required: true, locked: false });
    const frSafe = M.stageCameraFraming(safe);
    assert.equal(frSafe.safeRatio, true);
    assert.deepEqual(frSafe.warnings, []);
    assert.equal(frSafe.northBackdropGaps.length, 1);
    assert.equal(frSafe.northBackdropGaps[0].start, 12);

    const tooDeep = flat(16, 18);
    const frDeep = M.stageCameraFraming(tooDeep);
    assert.equal(frDeep.safeRatio, false);
    assert.equal(frDeep.warnings.length, 2);
  });

  it('composes multi-stage linked monuments, detects misaligned links, 1-click snaps, and exports cleanly', () => {
    const s = flat(24, 12);
    s.id = 'orchard_monument';
    s.name = 'Orchard Rows';
    s.status = 'production';
    s.isMonument = true;
    s.areaMeta = { role: 'monument', biomeLock: true, mood: 'dusk', ambientAudio: 'wind_orchard' };
    s.entrances = [
      { id: 'west_entry', side: 'west', start: 5, width: 2, tags: [], required: true, locked: false, kind: 'external' },
      { id: 'east_to_graveyard', side: 'east', start: 4, width: 3, tags: [], required: true, locked: false, kind: 'internal', targetSubStageId: 'graveyard', targetEntranceId: 'west_from_orchard' },
    ];
    // Raise east exit cells to level 2
    M.paintCells(s, 'height', M.rectCells(23, 4, 23, 6), 2);
    s.cameraTrack = {
      mode: 'playerProgress',
      blendOutSeconds: 0.6,
      returnToStageCamera: true,
      cueType: 'canyon_descent',
      triggerRect: { x: 2, y: 2, w: 6, h: 6 },
      waypoints: [{ x: 4, z: 4, yOffset: 4, pitch: 18, zoom: 18, handoffRadius: 3.5 }],
    };

    M.ensureSubStages(s);
    const sub2 = M.createSubStage(s, defs, { subStageId: 'graveyard', label: 'Graveyard', width: 24, depth: 12 });
    // Intentionally misaligned west entrance (wrong start, width, and level 0 instead of 2)
    sub2.entrances.push({
      id: 'west_from_orchard',
      side: 'west',
      start: 7,
      width: 2,
      tags: [],
      required: true,
      locked: false,
      kind: 'internal',
      targetSubStageId: 'main',
      targetEntranceId: 'east_to_graveyard',
    });

    const ghostsBefore = M.linkedEntranceGhosts(s, 'graveyard');
    assert.equal(ghostsBefore.length, 1);
    assert.equal(ghostsBefore[0].aligned, false);
    assert.ok(ghostsBefore[0].issues.length >= 2);

    const issuesBefore = M.validateMultiStageLinks(s);
    assert.ok(issuesBefore.some((i) => /misaligned link/.test(i.message)));
    assert.ok(issuesBefore.some((i) => /elevation mismatch/.test(i.message)));

    // 1-Click Snap to Match Linked Stage
    const snap = M.snapEntranceToMatch(s, 'graveyard', 'west_from_orchard');
    assert.equal(snap.ok, true);

    const ghostsAfter = M.linkedEntranceGhosts(s, 'graveyard');
    assert.equal(ghostsAfter[0].aligned, true);
    assert.equal(M.validateMultiStageLinks(s).length, 0);

    // Round-trip normalize + export
    const roundTripped = M.normalizeStage(JSON.parse(M.formatStageJson(s)));
    assert.equal(roundTripped.subStages.length, 2);
    assert.equal(roundTripped.cameraTrack.returnToStageCamera, true);
    assert.equal(roundTripped.cameraTrack.cueType, 'canyon_descent');

    const exp = M.buildStageExport([roundTripped], defs);
    assert.equal(exp.stages.length, 1);
    assert.equal(exp.stages[0].internalLinks.length, 1);
    assert.ok(exp.stages[0].internalLinks.every((l: any) => l.aligned));
    assert.equal(exp.stages[0].externalEntrances.length, 1);
    assert.ok(exp.stages[0].miniMap);
    assert.equal(exp.stages[0].miniMap.rooms.length, 2);
    assert.equal(exp.stages[0].miniMap.edges.length, 1);
    assert.equal(exp.stages[0].miniMap.rooms[0].isEntry, true);
    assert.equal(exp.stages[0].miniMap.rooms[1].gridX, 1);
  });
});
