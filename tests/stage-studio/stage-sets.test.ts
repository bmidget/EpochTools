import assert from 'node:assert/strict';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { buildCardDesign, cardboardShapesSource, designBounds } from '../../packages/stage-studio/src/cardboardShapes.ts';
import { FoliageStore } from '../../packages/stage-studio/src/foliageStore.ts';
import { buildSetPiece, setPiecesSource, type SetFace } from '../../packages/stage-studio/src/setPieces.ts';
import {
  arenaActionZones,
  attachedStairs,
  bendProfile,
  clampBend,
  cliffOutline,
  cliffTopProfile,
  pointInPolygon,
  defaultBend,
  defaultFloor,
  generateLayerInstances,
  resolveBend,
  resolveFloor,
  setPieceDefaults,
  setPieceFootprints,
  setPieceTypes,
  stageEngineSource,
  stepSpring,
  surfaceAt,
  validateFoliageConfig,
  villageLayout,
} from '../../packages/stage-studio/src/stageEngine.ts';
import type { FoliageConfig, FoliageSetPiece } from '../../shared/src/schemas.ts';

const master = (): FoliageConfig => new FoliageStore(process.cwd()).load('master');
const piece = (type: string, extra: Record<string, unknown> = {}): FoliageSetPiece => ({ id: `${type}_1`, type, ...setPieceDefaults(type), ...extra });

describe('Cardboard bend (wind & cursor response)', () => {
  it('bendProfile pivots on the base, keeps the trunk rigid-ish and reaches 1 at the tip', () => {
    for (const hinge of [0, 0.5, 1]) {
      assert.equal(bendProfile(0, 0.3, hinge), 0);
      assert.ok(Math.abs(bendProfile(1, 0.3, hinge) - 1) < 1e-12);
      assert.ok(Math.abs(bendProfile(0.3, 0.3, hinge) - 0.25 * 0.3) < 1e-12, 'below the crease only the base pivot acts');
    }
    // hinge 1: straight rigid panel above the crease (linear); hinge 0: smooth curve (quadratic)
    const lin = (v: number) => bendProfile(v, 0.2, 1) - 0.25 * v;
    assert.ok(Math.abs(lin(0.6) - (lin(0.4) + lin(0.8)) / 2) < 1e-12, 'hinged panel is straight');
    const quad = (v: number) => bendProfile(v, 0.2, 0) - 0.25 * v;
    assert.ok(quad(0.6) < (quad(0.4) + quad(0.8)) / 2 - 1e-4, 'rubbery card curves');
    assert.ok(bendProfile(0.6, 0.2, 1) > bendProfile(0.6, 0.2, 0), 'a hinged card folds more at mid height');
  });

  it('stepSpring converges; damping 1 never overshoots, low damping wobbles; stiffer is faster', () => {
    const run = (k: number, z: number, t: number) => {
      const s = { pos: 0, vel: 0 };
      let max = 0;
      for (let i = 0; i < Math.round(t * 60); i++) { stepSpring(s, 1, 1 / 60, k, z); max = Math.max(max, s.pos); }
      return { pos: s.pos, max };
    };
    const crit = run(160, 1, 3);
    assert.ok(Math.abs(crit.pos - 1) < 1e-3);
    assert.ok(crit.max <= 1 + 1e-9, 'critically damped: no overshoot');
    assert.ok(run(160, 0.2, 3).max > 1.3, 'springy card wobbles past the target');
    assert.ok(run(400, 1, 0.15).pos > run(40, 1, 0.15).pos, 'stiffer springs respond faster');
    const big = { pos: 0, vel: 0 };
    stepSpring(big, 1, 10, 1000, 0.75);
    assert.ok(Number.isFinite(big.pos) && Math.abs(big.pos) < 3, 'stable for large dt / high stiffness');
  });

  it('clampBend limits the tip lean; resolveBend fills defaults and clamps', () => {
    assert.ok(Math.abs(clampBend(5, 45) - 1) < 1e-12);
    assert.ok(Math.abs(clampBend(-5, 30) + Math.tan(Math.PI / 6)) < 1e-12);
    assert.equal(clampBend(0.1, 30), 0.1);
    const cfg = master();
    assert.deepEqual(resolveBend(cfg), defaultBend());
    cfg.bend = { hinge: 0.2, stiffness: 5000 } as FoliageConfig['bend'];
    const b = resolveBend(cfg);
    assert.equal(b.hinge, 0.2);
    assert.equal(b.stiffness, 1000);
    assert.equal(b.damping, defaultBend().damping);
  });

  it('validates bend ranges', () => {
    const cfg = master() as unknown as Record<string, any>;
    cfg['bend'] = { hinge: 1.5, damping: -1, windResponse: 2 };
    const paths = validateFoliageConfig(cfg as FoliageConfig).issues.filter((i) => i.severity === 'error').map((i) => i.path);
    assert.deepEqual(paths.sort(), ['bend.damping', 'bend.hinge']);
  });
});

describe('Flowers and the tall grass block', () => {
  it('master forest grows cute flowers and stacked tall grass blocks', () => {
    const cfg = master();
    assert.equal(validateFoliageConfig(cfg).valid, true);
    assert.deepEqual(validateFoliageConfig(cfg).warnings, []);
    const list = generateLayerInstances(cfg, 'forest', 'SEED_1');
    assert.ok(list.some((i) => i.kind === 'flower'));
    const blocks = list.filter((i) => i.cutoutId === 'grass_tallblock_a');
    assert.ok(blocks.length > 0);
    for (const b of blocks) {
      assert.equal(b.form, 'stacked');
      assert.equal(b.cardOffsets.length, b.cards);
      assert.ok(b.cards >= 3 && b.cards <= 4);
      assert.ok(Math.abs(b.cardOffsets[0]! + 0.45) < 1e-9 && Math.abs(b.cardOffsets[b.cards - 1]! - 0.45) < 1e-9, 'layers span stackDepth 0.9');
      for (let k = 1; k < b.cards; k++) assert.ok(b.cardOffsets[k]! > b.cardOffsets[k - 1]!);
      assert.ok(b.cardAngles.every((a) => Math.abs(a) <= 26), 'stacked layers face the camera');
    }
    assert.ok(list.filter((i) => i.form === 'slotted').every((i) => i.cardOffsets.every((o) => o === 0)));
  });

  it('action zones keep low flowers but not tall grass blocks', () => {
    const cfg = master();
    cfg.biomes['forest']!.ground.density = 1;
    const zones = arenaActionZones(3);
    const list = generateLayerInstances(cfg, 'forest', 'SEED_3', { exclusions: zones });
    const inZone = (x: number) => zones.some((z) => Math.abs(x - z.x) < z.halfWidth * 0.8);
    assert.ok(list.some((i) => i.layer === 'ground' && i.kind === 'flower' && inZone(i.x)), 'small flowers may grow at the fighters’ feet');
    assert.ok(!list.some((i) => i.layer === 'ground' && i.cutoutId === 'grass_tallblock_a' && inZone(i.x)), 'tall grass blocks stay out');
  });

  it('flower designs carry a face unless face: false; the grass block is a wide, hole-free block', () => {
    const cfg = master();
    for (const cut of cfg.cutouts.filter((c) => c.kind === 'flower')) {
      const d = buildCardDesign(cut);
      assert.ok(d.archetype.startsWith('flower_'), cut.id);
      assert.ok(d.parts.some((p) => p.role === 'blush') || d.parts.some((p) => p.role === 'ink'), `${cut.id} has a face`);
      const faceless = buildCardDesign({ ...cut, face: false });
      assert.ok(!faceless.parts.some((p) => p.role === 'blush'), `${cut.id} without face`);
      const b = designBounds(d);
      assert.ok(b.maxY <= 1 + 1e-9 && b.minY >= 0);
    }
    const block = buildCardDesign(cfg.cutouts.find((c) => c.id === 'grass_tallblock_a'));
    assert.equal(block.archetype, 'grassblock');
    assert.ok(block.aspect > 2.4);
    for (const part of block.parts) {
      if (!part.poly) continue;
      let area = 0;
      part.poly.forEach((a, i) => { const b = part.poly![(i + 1) % part.poly!.length]!; area += a[0] * b[1] - b[0] * a[1]; });
      assert.ok(area >= 0, 'every polygon is wound counter-clockwise (no cancelling holes)');
    }
  });

  it('validates cutout form / stackDepth / face', () => {
    const cfg = master() as unknown as Record<string, any>;
    cfg['cutouts'][0].form = 'folded';
    cfg['cutouts'][1].stackDepth = -1;
    cfg['cutouts'][2].face = 'yes';
    const paths = validateFoliageConfig(cfg as FoliageConfig).issues.filter((i) => i.severity === 'error').map((i) => i.path);
    assert.deepEqual(paths.sort(), ['cutouts[0].form', 'cutouts[1].stackDepth', 'cutouts[2].face']);
  });
});

describe('Stage set: floor', () => {
  it('defaults by biome and merges overrides', () => {
    assert.equal(defaultFloor('forest').texture, 'grass');
    assert.equal(defaultFloor('desert').texture, 'sand');
    assert.equal(defaultFloor('fire_mountain').texture, 'ash');
    assert.equal(defaultFloor('tundra').texture, 'snow');
    const cfg = master();
    assert.deepEqual(resolveFloor(cfg, 'forest'), defaultFloor('forest'));
    cfg.biomes['forest']!.floor = { texture: 'boards', scale: 2 } as FoliageConfig['biomes'][string]['floor'];
    const f = resolveFloor(cfg, 'forest');
    assert.equal(f.texture, 'boards');
    assert.equal(f.scale, 2);
    assert.equal(f.color, defaultFloor('forest').color);
  });

  it('validates floor fields', () => {
    const cfg = master() as unknown as Record<string, any>;
    cfg['biomes'].forest.floor = { texture: 'lava', color: 'green', scale: 0, detail: 2 };
    const res = validateFoliageConfig(cfg as FoliageConfig);
    const errs = res.issues.filter((i) => i.severity === 'error').map((i) => i.path).sort();
    assert.deepEqual(errs, ['biomes.forest.floor.color', 'biomes.forest.floor.detail', 'biomes.forest.floor.scale']);
    assert.ok(res.issues.some((i) => i.severity === 'warning' && i.path === 'biomes.forest.floor.texture'));
  });
});

describe('Stage set: set pieces', () => {
  it('every type has defaults that validate and build into lit, closed geometry', () => {
    const cfg = master();
    cfg.biomes['forest']!.setPieces = setPieceTypes().map((t) => piece(t, t === 'cliff' ? { stairs: 'left' } : {}));
    assert.deepEqual(validateFoliageConfig(cfg).errors, []);
    for (const p of cfg.biomes['forest']!.setPieces!) {
      const g = buildSetPiece(p);
      assert.ok(g.parts.length > 0, p.type);
      for (const part of g.parts) {
        assert.ok(part.faces.length >= 3, `${p.type} ${part.id} faces`);
        for (const f of part.faces as SetFace[]) {
          assert.ok(f.pts.length >= 3);
          assert.ok(Math.abs(Math.hypot(...f.n) - 1) < 1e-6, `${part.id} unit normal`);
          assert.ok(f.pts.every((q) => q[1] >= -1e-9), 'nothing below the floor');
        }
      }
    }
  });

  it('extruded faces point outwards (house body normals face away from its centre)', () => {
    const g = buildSetPiece(piece('house', { x: 0, z: 0 }));
    const faces = g.parts[0]!.faces.filter((f) => !f.twoSided);
    for (const f of faces) {
      const c = f.pts.reduce((a, q) => [a[0] + q[0] / f.pts.length, a[1] + q[1] / f.pts.length, a[2] + q[2] / f.pts.length], [0, 0, 0]);
      const out = f.n[0] * c[0] + f.n[1] * (c[1] - 0.9) + f.n[2] * c[2];
      assert.ok(out > 0, `face ${f.mat} n=${f.n.join(',')} points outwards`);
    }
    assert.ok(g.parts[0]!.faces.some((f) => f.mat === 'roof' && f.twoSided), 'overhanging roof panels');
    assert.ok(g.parts[0]!.faces[0]!.decals!.some((d) => d.mat === 'door'), 'front door');
  });

  it('cliff tops carry foliage at their surface height; stairs climb to the top; buildings block', () => {
    const tall = piece('tallCliff', { x: 0, z: 9, width: 8, depth: 3, height: 6 });
    const top = cliffTopProfile(tall);
    assert.equal(top[0]![0], -4);
    assert.equal(top[top.length - 1]![0], 4);
    assert.ok(top.every((p) => p[1] <= 6 + 1e-9 && p[1] >= 6 * 0.5 - 1e-9));
    const tallTop = surfaceAt(setPieceFootprints(tall), 0.5, 9)!;
    assert.equal(tallTop.kind, 'top');
    assert.ok(tallTop.y > 3 && tallTop.y <= 6);
    const cliff = piece('cliff', { x: 0, z: 3, width: 4, depth: 2, height: 1.5, stairs: 'left' });
    const stairs = attachedStairs(cliff)!;
    assert.equal(stairs.facing, 'right');
    assert.ok(Math.abs(stairs.x + stairs.depth / 2 - -2) < 1e-9, 'left stairs end at the cliff edge');
    assert.equal(stairs.height, 1.5);
    const fps = setPieceFootprints(cliff);
    assert.equal(surfaceAt(fps, 0, 3)!.kind, 'top');
    assert.equal(surfaceAt(fps, 0, 3)!.y, 1.5, 'mini cliff tops are flat');
    // climbing the stairs: higher step towards the cliff
    const zs = stairs.z;
    const low = surfaceAt(fps, stairs.x - stairs.depth / 2 + 0.05, zs)!;
    const high = surfaceAt(fps, stairs.x + stairs.depth / 2 - 0.05, zs)!;
    assert.equal(low.kind, 'stairs');
    assert.ok(low.y < high.y && Math.abs(high.y - 1.5) < 1e-9);
    for (const facing of ['back', 'left', 'right']) {
      const s = piece('stairs', { x: 0, z: 0, width: 1, depth: 2, height: 1, facing });
      const f = setPieceFootprints(s);
      const a = facing === 'back' ? surfaceAt(f, 0, -0.9)! : facing === 'right' ? surfaceAt(f, -0.9, 0)! : surfaceAt(f, 0.9, 0)!;
      const b = facing === 'back' ? surfaceAt(f, 0, 0.9)! : facing === 'right' ? surfaceAt(f, 0.9, 0)! : surfaceAt(f, -0.9, 0)!;
      assert.ok(a.y < b.y, `${facing} stairs rise towards ${facing}`);
    }
    const house = setPieceFootprints(piece('house', { x: 5, z: 5 }));
    assert.equal(surfaceAt(house, 5, 5)!.kind, 'block');
    assert.equal(surfaceAt(house, 9, 5), null);
  });

  it('mini cliff outlines are irregular, deterministic, and straight where stairs attach', () => {
    const c = piece('cliff', { x: 0, z: 4, width: 5, depth: 3, height: 1.2, stairs: 'none' });
    const o = cliffOutline(c);
    assert.ok(o.length > 8, 'many wall segments, not four sides');
    assert.deepEqual(o, cliffOutline(c));
    assert.notDeepEqual(o, cliffOutline({ ...c, seed: 'other' }));
    let area = 0;
    o.forEach((a, i) => { const b = o[(i + 1) % o.length]!; area += a[0] * b[1] - b[0] * a[1]; });
    assert.ok(area > 0, 'counter-clockwise');
    assert.ok(area / 2 < 5 * 3 && area / 2 > 5 * 3 * 0.6, 'roughly fills its width × depth');
    const offSides = o.filter((p) => Math.abs(p[0] - -2.5) > 1e-6 && Math.abs(p[0] - 2.5) > 1e-6 && Math.abs(p[1] - 2.5) > 1e-6 && Math.abs(p[1] - 5.5) > 1e-6);
    assert.ok(offSides.length >= 3, 'joints wobble off the bounding box');
    assert.equal(pointInPolygon(o, -2.49, 2.51), false, 'corners are chamfered');
    assert.equal(surfaceAt(setPieceFootprints(c), -2.49, 2.51), null);
    for (const side of ['left', 'right', 'front'] as const) {
      const s2 = { ...c, stairs: side };
      const pts = cliffOutline(s2);
      const onSide = side === 'left' ? pts.filter((p) => p[0] < -2.3) : side === 'right' ? pts.filter((p) => p[0] > 2.3) : pts.filter((p) => p[1] < 2.7);
      const coord = side === 'front' ? 1 : 0;
      const value = side === 'left' ? -2.5 : side === 'right' ? 2.5 : 2.5;
      assert.ok(onSide.length >= 2 && onSide.every((p) => Math.abs(p[coord] - value) < 1e-9), `${side} side is straight`);
    }
  });

  it('mini cliffs are slotted wall panels under a flat covering sheet creased over the edges', () => {
    const c = piece('cliff', { x: 0, z: 4, width: 5, depth: 3, height: 1.2 });
    const o = cliffOutline(c);
    const faces = buildSetPiece(c).parts[0]!.faces;
    const walls = faces.filter((f) => f.mat === 'cliff');
    assert.equal(walls.length, o.length, 'one cardboard panel per wall segment');
    for (const w of walls) {
      assert.equal(w.n[1], 0, 'panels stand upright');
      assert.equal(w.decals!.filter((d) => d.mat === 'slot').length, 2, 'notched at both joints');
      const slotYs = w.decals!.map((d) => d.pts.map((q) => q[1]));
      assert.ok(slotYs.some((ys) => Math.min(...ys) === 0) && slotYs.some((ys) => Math.abs(Math.max(...ys) - (1.2 - 0.01)) < 1e-9), 'one slot from the bottom, one from the top');
    }
    assert.ok(new Set(walls.map((w) => w.tone)).size > 1, 'panels are printed in different shades');
    const sheet = faces.filter((f) => f.sheet);
    const top = sheet.filter((f) => f.n[1] === 1);
    assert.equal(top.length, 1, 'one flat top sheet');
    assert.ok(top[0]!.pts.every((q) => Math.abs(q[1] - top[0]!.pts[0]![1]) < 1e-12 && q[1] > 1.2));
    const flaps = sheet.filter((f) => f.crease);
    assert.equal(flaps.length, o.length, 'the sheet is creased down over every wall');
    for (const f of flaps) {
      assert.ok(f.n[1] > 0 && f.n[1] < 0.6, 'flaps slope down and outwards');
      assert.ok(Math.min(...f.pts.map((q) => q[1])) < 1.2, 'flaps hang over the wall tops');
    }
    const bare = buildSetPiece({ ...c, covering: 'none' }).parts[0]!.faces;
    assert.equal(bare.filter((f) => f.sheet).length, 0);
    assert.ok(bare.some((f) => f.mat === 'cliffTop'));
  });

  it('the generator raises foliage onto cliffs and never puts it inside buildings or on stairs', () => {
    const cfg = master();
    const pieces = [
      piece('tallCliff', { x: 0, z: 7.5, width: 12, depth: 3, height: 5 }),
      piece('cliff', { x: -6, z: 3, width: 6, depth: 2, height: 1.2, stairs: 'right' }),
      piece('village', { x: 7, z: 3, width: 8, depth: 2, count: 3 }),
    ];
    cfg.biomes['forest']!.setPieces = pieces;
    const list = generateLayerInstances(cfg, 'forest', 'SEED_1');
    const fps = pieces.flatMap((p) => setPieceFootprints(p));
    const raised = list.filter((i) => i.onPiece);
    assert.ok(raised.some((i) => i.onPiece === 'tallCliff_1') && raised.some((i) => i.onPiece === 'cliff_1'));
    for (const i of list) {
      const s = surfaceAt(fps, i.x, i.z);
      if (!s) { assert.equal(i.y, 0); continue; }
      assert.equal(s.kind, 'top', `${i.id} is not inside a building or on stairs`);
      assert.ok(Math.abs(i.y - s.y) < 1e-3 && i.onPiece === s.pieceId);
    }
    const before = generateLayerInstances(master(), 'forest', 'SEED_1');
    assert.ok(before.every((i) => i.y === 0 && i.onPiece === undefined));
  });

  it('villages lay out their houses inside the village area', () => {
    const v = piece('village', { x: 2, z: 10, width: 10, depth: 5, count: 6 });
    const houses = villageLayout(v);
    assert.equal(houses.length, 6);
    assert.deepEqual(houses, villageLayout(v), 'deterministic');
    for (const h of houses) {
      assert.ok(h.x - h.width / 2 >= 2 - 5 - 0.5 && h.x + h.width / 2 <= 2 + 5 + 0.5);
      assert.ok(h.z >= 10 - 2.5 - 0.3 && h.z <= 10 + 2.5 + 0.3);
    }
    assert.equal(buildSetPiece(v).parts.length, 6);
  });

  it('castles have walls, a keep and roofed towers with flags; walls can have end towers', () => {
    const castle = buildSetPiece(piece('castle'));
    assert.equal(castle.parts.filter((p) => p.id.includes('_t')).length, 4);
    assert.ok(castle.parts.some((p) => p.id.endsWith('_keep')));
    assert.ok(castle.parts.flatMap((p) => p.faces).some((f) => f.mat === 'flag'));
    assert.ok(castle.parts.flatMap((p) => p.faces).some((f) => (f.decals || []).some((d) => d.mat === 'gate')), 'front gate');
    assert.equal(buildSetPiece(piece('castleWall', { towers: false })).parts.length, 1);
    assert.equal(buildSetPiece(piece('castleWall', { towers: true })).parts.length, 3);
  });

  it('validates set pieces with paths', () => {
    const cfg = master() as unknown as Record<string, any>;
    cfg['biomes'].forest.setPieces = [
      { ...piece('cliff'), covering: 'lava', stairs: 'up' },
      { ...piece('house'), id: 'cliff_1', width: 0 },
      { id: 'x', type: 'pyramid', x: 0, z: 0, width: 1, depth: 1, height: 1, color: 'red', count: 1.5 },
    ];
    const res = validateFoliageConfig(cfg as FoliageConfig);
    const errs = res.issues.filter((i) => i.severity === 'error').map((i) => i.path).sort();
    assert.deepEqual(errs, [
      'biomes.forest.setPieces[0].stairs', 'biomes.forest.setPieces[1].id', 'biomes.forest.setPieces[1].width',
      'biomes.forest.setPieces[2].color', 'biomes.forest.setPieces[2].count', 'biomes.forest.setPieces[2].type',
    ]);
    assert.ok(res.issues.some((i) => i.severity === 'warning' && i.path === 'biomes.forest.setPieces[0].covering'));
  });

  it('the browser bundle builds the same geometry as Node', () => {
    const sandbox: Record<string, unknown> = {};
    vm.createContext(sandbox);
    vm.runInContext(`${stageEngineSource()}\n${cardboardShapesSource()}\n${setPiecesSource()}\nthis.api = { buildSetPiece, generateLayerInstances };`, sandbox);
    const api = sandbox['api'] as Record<string, (...a: unknown[]) => unknown>;
    for (const t of setPieceTypes()) {
      const p = piece(t, t === 'cliff' ? { stairs: 'front' } : {});
      assert.deepEqual(JSON.parse(JSON.stringify(api['buildSetPiece']!(p))), JSON.parse(JSON.stringify(buildSetPiece(p))), t);
    }
    const cfg = master();
    cfg.biomes['forest']!.setPieces = [piece('cliff', { x: 0, z: 3, width: 8 })];
    assert.deepEqual(JSON.parse(JSON.stringify(api['generateLayerInstances']!(cfg, 'forest', 'S'))), generateLayerInstances(cfg, 'forest', 'S'));
  });
});
