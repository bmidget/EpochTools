import assert from 'node:assert/strict';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import {
  applySilhouette,
  buildCardDesign,
  cardboardShapesSource,
  cutoutArchetype,
  designBounds,
} from '../../packages/stage-studio/src/cardboardShapes.ts';
import { FoliageStore } from '../../packages/stage-studio/src/foliageStore.ts';
import {
  arenaActionZones,
  createRng,
  defaultBandProfile,
  generateLayerInstances,
  getAtPath,
  hexToRgb,
  parsePath,
  resolveEpochLook,
  rgbToHex,
  sampleWindOffset,
  setAtPath,
  shadeColor,
  stageCamera,
  stageEngineSource,
  validateFoliageConfig,
  type StageLayerInstance,
} from '../../packages/stage-studio/src/stageEngine.ts';
import { SeedUtility } from '../../shared/src/loader.ts';
import type { FoliageConfig } from '../../shared/src/schemas.ts';

const master = (): FoliageConfig => new FoliageStore(process.cwd()).load('master');
const primaries = (list: StageLayerInstance[]) => list.filter((i) => !i.parentId);
const byLayer = (list: StageLayerInstance[], layer: string) => list.filter((i) => i.layer === layer);

/** A small hand-made config so assertions don't depend on tuning of the real data. */
function tinyConfig(): FoliageConfig {
  const cfg = master();
  cfg.variation = { hueDegrees: 0, saturation: 0, value: 0, scale: 0, skew: 0, flipChance: 0, jitter: 0, cardSpread: 0 };
  cfg.biomes = {
    test: {
      back: { cutouts: [{ id: 'tree_oak_a', weight: 1 }], density: 1, satellites: [0, 0] },
      mid: { cutouts: [{ id: 'bush_round_a', weight: 1 }, { id: 'rock_boulder_a', weight: 0 }], density: 1, satellites: [0, 0] },
      ground: { cutouts: [{ id: 'grass_tuft_a', weight: 1 }], density: 0, satellites: [0, 0] },
      overlayScale: 1,
    },
  };
  return cfg;
}

describe('Stage engine — seeded randomness', () => {
  it('createRng is bit-identical to SeedUtility for string and numeric seeds', () => {
    for (const seed of ['SEED_1', 'forest|back|3', '', 'ÆØÅ', 42, 0]) {
      const a = createRng(seed);
      const b = new SeedUtility(seed);
      for (let i = 0; i < 500; i++) assert.equal(a.next(), b.nextFloat(), `seed ${String(seed)} draw ${i}`);
    }
  });
});

describe('Stage engine — layer instance generator', () => {
  it('is deterministic per seed and differs across seeds', () => {
    const cfg = master();
    const a = generateLayerInstances(cfg, 'forest', 'SEED_1');
    const b = generateLayerInstances(cfg, 'forest', 'SEED_1');
    const c = generateLayerInstances(cfg, 'forest', 'SEED_2');
    assert.ok(a.length > 20);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, c);
    assert.equal(new Set(a.map((i) => i.id)).size, a.length, 'instance ids are unique');
  });

  it('fills back, mid and ground bands (and front when defined) with cutouts from that band', () => {
    const cfg = master();
    for (const biome of Object.keys(cfg.biomes)) {
      const list = generateLayerInstances(cfg, biome, 'SEED_1');
      for (const layer of ['back', 'mid', 'ground'] as const) {
        const allowed = new Set(cfg.biomes[biome]![layer].cutouts.map((c) => c.id));
        const inLayer = byLayer(list, layer);
        assert.ok(inLayer.length > 0, `${biome}.${layer} has instances`);
        for (const inst of inLayer) assert.ok(allowed.has(inst.cutoutId), `${inst.cutoutId} belongs to ${biome}.${layer}`);
      }
      assert.equal(byLayer(list, 'front').length, 0, 'no front band in master data');
    }
    cfg.biomes['forest']!.front = { cutouts: [{ id: 'bush_fern_a', weight: 1 }], density: 1, satellites: [0, 0] };
    const withFront = generateLayerInstances(cfg, 'forest', 'SEED_1');
    const front = byLayer(withFront, 'front');
    assert.ok(front.length > 0);
    const [d0, d1] = defaultBandProfile('front').depth;
    for (const f of front) assert.ok(f.z >= d0 && f.z <= d1, 'front instances sit in the front depth range');
  });

  it('returns [] for an unknown biome', () => {
    assert.deepEqual(generateLayerInstances(master(), 'atlantis', 'SEED_1'), []);
  });

  it('respects density: 0 → empty band, 1 → every slot filled, and density changes only add / remove slots', () => {
    const cfg = tinyConfig();
    const list = generateLayerInstances(cfg, 'test', 'S');
    assert.equal(byLayer(list, 'ground').length, 0);
    const slots = Math.floor(28 / defaultBandProfile('back').spacing);
    assert.equal(byLayer(list, 'back').length, slots);
    assert.deepEqual(byLayer(list, 'back').map((i) => i.slot), Array.from({ length: slots }, (_, i) => i));

    const real = master();
    real.biomes['forest']!.mid.density = 0.3;
    const low = primaries(byLayer(generateLayerInstances(real, 'forest', 'SEED_1'), 'mid'));
    real.biomes['forest']!.mid.density = 0.95;
    const high = primaries(byLayer(generateLayerInstances(real, 'forest', 'SEED_1'), 'mid'));
    assert.ok(high.length > low.length);
    const highById = new Map(high.map((i) => [i.id, i]));
    for (const inst of low) assert.deepEqual(highById.get(inst.id), inst, `${inst.id} unchanged when density rises`);
  });

  it('respects cutout weights: weight 0 is never picked, proportions follow weights, positions stay put', () => {
    const cfg = tinyConfig();
    const mid = byLayer(generateLayerInstances(cfg, 'test', 'S'), 'mid');
    assert.ok(mid.every((i) => i.cutoutId === 'bush_round_a'));

    const real = master();
    const band = real.biomes['forest']!.ground;
    band.density = 1;
    band.satellites = [0, 0];
    band.cutouts = [{ id: 'grass_tuft_a', weight: 3 }, { id: 'grass_flowers_a', weight: 1 }];
    let a = 0;
    let total = 0;
    for (let s = 0; s < 60; s++) {
      for (const inst of byLayer(generateLayerInstances(real, 'forest', `W${s}`), 'ground')) {
        total++;
        if (inst.cutoutId === 'grass_tuft_a') a++;
      }
    }
    const share = a / total;
    assert.ok(share > 0.68 && share < 0.82, `3:1 weights give ~75% (got ${(share * 100).toFixed(1)}%)`);

    const before = primaries(generateLayerInstances(real, 'forest', 'SEED_1'));
    band.cutouts[0]!.weight = 1;
    const after = primaries(generateLayerInstances(real, 'forest', 'SEED_1'));
    assert.deepEqual(after.map((i) => [i.id, i.x, i.z]), before.map((i) => [i.id, i.x, i.z]), 'weights never move slots');
  });

  it('applies variation: zero variation gives neutral instances; ranges bound scale, skew, flip and HSV', () => {
    const neutral = generateLayerInstances(tinyConfig(), 'test', 'S');
    for (const i of neutral) {
      assert.equal(i.scale, 1);
      assert.equal(i.skew, 0);
      assert.equal(i.flipped, false);
      assert.equal(i.hueShift, 0);
      assert.equal(i.saturation, 1);
      assert.equal(i.value, 1);
    }
    const cfg = master();
    cfg.variation = { hueDegrees: 10, saturation: 0.2, value: 0.3, scale: 0.25, skew: 0.1, flipChance: 1, jitter: 1, cardSpread: 0 };
    const list = generateLayerInstances(cfg, 'forest', 'SEED_1');
    const cutouts = new Map(cfg.cutouts.map((c) => [c.id, c]));
    for (const i of list) {
      assert.equal(i.flipped, true);
      assert.ok(Math.abs(i.hueShift) <= 10 && Math.abs(i.skew) <= 0.1);
      assert.ok(i.saturation >= 0.8 - 1e-9 && i.saturation <= 1.2 + 1e-9);
      assert.ok(i.value >= 0.7 - 1e-9 && i.value <= 1.3 + 1e-9);
      const cut = cutouts.get(i.cutoutId)!;
      const satMul = i.parentId ? 0.75 : 1;
      assert.ok(i.height <= cut.height[1] * 1.25 * satMul + 1e-3, `${i.id} height within range`);
      assert.ok(i.height >= cut.height[0] * 0.75 * (i.parentId ? 0.45 : 1) - 1e-3, `${i.id} height within range`);
    }
    assert.ok(list.some((i) => Math.abs(i.hueShift) > 1), 'hue actually varies');
  });

  it('rolls slotted cards from the cutout range and fans them by cardSpread', () => {
    const cfg = master();
    cfg.variation.cardSpread = 0;
    const cutouts = new Map(cfg.cutouts.map((c) => [c.id, c]));
    for (const i of generateLayerInstances(cfg, 'forest', 'SEED_1').filter((x) => x.form === 'slotted')) {
      const [lo, hi] = cutouts.get(i.cutoutId)!.cards;
      assert.ok(i.cards >= lo && i.cards <= hi);
      assert.equal(i.cardAngles.length, i.cards);
      i.cardAngles.forEach((a, k) => assert.equal(a, Math.round(((k * 180) / i.cards) * 1000) / 1000));
    }
    cfg.variation.cardSpread = 1;
    const spread = generateLayerInstances(cfg, 'forest', 'SEED_1');
    assert.ok(spread.some((i) => Math.abs(i.cardAngles[0]!) > 5), 'spread adds yaw');
    assert.ok(spread.filter((i) => i.form === 'slotted').length > 10);
    assert.ok(spread.every((i) => Math.abs(i.cardAngles[0]!) <= 60));
  });

  it('clusters satellites around their parent within the band satellite range', () => {
    const cfg = master();
    const list = generateLayerInstances(cfg, 'forest', 'SEED_1');
    const byId = new Map(list.map((i) => [i.id, i]));
    const counts = new Map<string, number>();
    for (const s of list.filter((i) => i.parentId)) {
      counts.set(s.parentId!, (counts.get(s.parentId!) ?? 0) + 1);
      const parent = byId.get(s.parentId!);
      if (!parent) continue; // parent may be excluded; satellite still belongs to its slot
      assert.equal(s.layer, parent.layer);
      assert.ok(Math.abs(s.x - parent.x) <= defaultBandProfile(s.layer).spacing * 0.8 + 1e-6);
    }
    for (const [pid, n] of counts) {
      const layer = pid.split('-')[0] as 'back' | 'mid' | 'ground';
      const [, max] = cfg.biomes['forest']![layer].satellites;
      assert.ok(n <= max, `${pid} has ${n} ≤ ${max} satellites`);
    }
    assert.ok(counts.size > 0);
  });

  it('keeps ground / front foliage out of the arena action zones (low grass / flowers still allowed)', () => {
    const cfg = master();
    const zones = arenaActionZones(3);
    assert.deepEqual(zones.map((z) => z.id), ['player', 'enemy1', 'enemy2', 'enemy3']);
    const cleared = generateLayerInstances(cfg, 'forest', 'SEED_1', { exclusions: zones });
    cfg.biomes['forest']!.front = { cutouts: [{ id: 'bush_fern_a', weight: 1 }, { id: 'rock_boulder_a', weight: 1 }], density: 1, satellites: [0, 1] };
    const withFront = generateLayerInstances(cfg, 'forest', 'SEED_1', { exclusions: zones });
    const cam = stageCamera();
    for (const i of withFront) {
      if ((i.layer !== 'ground' && i.layer !== 'front') || ((i.kind === 'grass' || i.kind === 'flower') && i.height <= 0.95)) continue;
      // seen from the camera, the card must not cover the zone on the lane
      const k = (i.z - cam.z) / -cam.z;
      for (const z of zones) assert.ok(Math.abs(i.x - z.x * k) >= z.halfWidth * k, `${i.id} (${i.cutoutId}) does not cover ${z.id}`);
    }
    assert.ok(byLayer(withFront, 'front').length > 0, 'front band keeps cutouts between the zones');
    const open = generateLayerInstances(cfg, 'forest', 'SEED_1');
    assert.ok(open.length > cleared.length, 'zones remove something');
    assert.deepEqual(byLayer(cleared, 'back'), byLayer(open, 'back'), 'back band is untouched');
  });
});

describe('Stage engine — wind sampler', () => {
  const wind = () => master().wind;

  it('returns exact zeros without wind or without flex', () => {
    assert.deepEqual(sampleWindOffset({ ...wind(), strength: 0, gustStrength: 0 }, 3.2, 1, 4), { offsetX: 0, offsetY: 0, tiltDeg: 0 });
    assert.deepEqual(sampleWindOffset(wind(), 3.2, 0, 4), { offsetX: 0, offsetY: 0, tiltDeg: 0 });
    assert.deepEqual(sampleWindOffset(wind(), 0, 0), { offsetX: 0, offsetY: 0, tiltDeg: 0 });
  });

  it('is bounded by flex × (strength + gustStrength), stays on the wind axis and mostly leans downwind', () => {
    const w = wind();
    const [dx, dz] = w.direction;
    const len = Math.hypot(dx, dz);
    for (let k = 0; k < 400; k++) {
      const t = k * 0.137;
      const s = sampleWindOffset(w, t, 0.75, (k % 23) - 11, k);
      const mag = Math.hypot(s.offsetX, s.offsetY);
      assert.ok(mag <= 0.75 * (w.strength + w.gustStrength) + 1e-9);
      // always on the wind axis (the sway may briefly swing back against the wind)
      assert.ok(Math.abs(s.offsetX * (dz / len) - s.offsetY * (dx / len)) < 1e-12);
      assert.ok(Math.abs(s.tiltDeg - (Math.atan(s.offsetX) * 180) / Math.PI) < 1e-9);
    }
    let downwind = 0;
    for (let k = 0; k < 400; k++) if (sampleWindOffset(w, k * 0.137, 1, 0).offsetX > 0) downwind++;
    assert.ok(downwind > 300, `leans downwind most of the time (${downwind}/400)`);
  });

  it('sways over time, is continuous, varies along the stage and gusts add on top', () => {
    const w = wind();
    const samples = Array.from({ length: 200 }, (_, k) => sampleWindOffset(w, k / 60, 1, 0).offsetX);
    assert.ok(Math.max(...samples) - Math.min(...samples) > 0.02, 'animates');
    for (let k = 1; k < samples.length; k++) assert.ok(Math.abs(samples[k]! - samples[k - 1]!) < 0.02, 'smooth');
    assert.notEqual(sampleWindOffset(w, 1, 1, -5).offsetX, sampleWindOffset(w, 1, 1, 5).offsetX);
    const calm = { ...w, gustStrength: 0 };
    let more = 0;
    for (let k = 0; k < 100; k++) if (sampleWindOffset(w, k * 0.3, 1, 2).offsetX >= sampleWindOffset(calm, k * 0.3, 1, 2).offsetX - 1e-12) more++;
    assert.equal(more, 100, 'gusts only ever push along the wind');
  });

  it('falls back to +x for a zero direction', () => {
    const s = sampleWindOffset({ direction: [0, 0], strength: 0.2, speed: 1, gustScale: 0.1, gustStrength: 0 }, 0.5, 1);
    assert.equal(s.offsetY, 0);
    assert.ok(s.offsetX > 0);
  });
});

describe('Stage engine — epoch look resolver', () => {
  it('scales the overlay by overlayScale and applies biome overrides for listed epochs only', () => {
    const cfg = master();
    const snapshot = JSON.stringify(cfg);
    assert.deepEqual(resolveEpochLook(cfg, 'forest', 'stone_age')?.overlay, { type: 'moss', amount: 0.6 });
    const desert = resolveEpochLook(cfg, 'desert', 'stone_age')!;
    assert.equal(desert.overlay.type, 'moss');
    assert.ok(Math.abs(desert.overlay.amount - 0.18) < 1e-9);
    assert.deepEqual(resolveEpochLook(cfg, 'tundra', 'fantasy')?.overlay, { type: 'snow', amount: 0.75 });
    assert.deepEqual(resolveEpochLook(cfg, 'tundra', 'stone_age')?.overlay, { type: 'snow', amount: 0.75 });
    assert.deepEqual(resolveEpochLook(cfg, 'tundra', 'sci_fi')?.overlay, { type: 'circuits', amount: 0.55 });
    assert.equal(resolveEpochLook(cfg, 'forest', 'sci_fi')?.rim.color, '#3EF2FF');
    assert.equal(JSON.stringify(cfg), snapshot, 'config is not mutated');
  });

  it('handles unknown epochs and biomes', () => {
    const cfg = master();
    assert.equal(resolveEpochLook(cfg, 'forest', 'bronze_age'), undefined);
    assert.deepEqual(resolveEpochLook(cfg, 'atlantis', 'fantasy'), cfg.epochLooks['fantasy']);
  });
});

describe('Stage engine — foliage.json validator', () => {
  const issuesAt = (cfg: unknown, p: string) => validateFoliageConfig(cfg as FoliageConfig).issues.filter((i) => i.path === p);

  it('accepts the master data without errors or warnings', () => {
    const res = validateFoliageConfig(master());
    assert.equal(res.valid, true);
    assert.deepEqual(res.errors, []);
    assert.deepEqual(res.warnings, []);
  });

  it('rejects non-objects', () => {
    for (const bad of [null, 3, 'x', []]) assert.equal(validateFoliageConfig(bad as unknown as FoliageConfig).valid, false);
  });

  it('reports range, type and structure errors with JSON paths', () => {
    const cfg = master() as unknown as Record<string, any>;
    cfg['cardTilt'] = 120;
    cfg['wind'].direction = [0, 0];
    cfg['wind'].strength = 'strong';
    cfg['variation'].flipChance = 1.5;
    cfg['biomes'].forest.mid.density = -0.1;
    cfg['biomes'].forest.mid.satellites = [3, 1];
    cfg['biomes'].forest.back.cutouts[1].weight = -2;
    cfg['biomes'].desert.ground.cutouts = [{ id: 'grass_dry_a', weight: 0 }];
    delete cfg['biomes'].tundra.mid;
    cfg['epochLooks'].fantasy.plantTint = 'lilac';
    cfg['epochLooks'].fantasy.rim.width = 2;
    cfg['cutouts'][0].cards = [1.5, 2];
    cfg['cutouts'][1].height = [5, 4];
    const res = validateFoliageConfig(cfg as FoliageConfig);
    assert.equal(res.valid, false);
    const paths = new Set(res.issues.filter((i) => i.severity === 'error').map((i) => i.path));
    for (const p of [
      'cardTilt', 'wind.direction', 'wind.strength', 'variation.flipChance', 'biomes.forest.mid.density',
      'biomes.forest.mid.satellites', 'biomes.forest.back.cutouts[1].weight', 'biomes.desert.ground.cutouts',
      'biomes.tundra.mid', 'epochLooks.fantasy.plantTint', 'epochLooks.fantasy.rim.width', 'cutouts[0].cards[0]', 'cutouts[1].height',
    ]) assert.ok(paths.has(p), `error reported at ${p}`);
    assert.ok(res.errors.some((e) => e.startsWith('biomes.forest.mid.density: ')), 'string errors carry the path');
  });

  it('checks cross references: unknown / duplicate cutouts and override epochs', () => {
    const cfg = master() as unknown as Record<string, any>;
    const bad = cfg['biomes'].forest.mid.cutouts.push({ id: 'tree_palm_z', weight: 1 }) - 1;
    cfg['cutouts'].push({ ...cfg['cutouts'][0] });
    cfg['biomes'].tundra.overlayOverride.epochs.push('bronze_age');
    assert.match(issuesAt(cfg, `biomes.forest.mid.cutouts[${bad}].id`)[0]!.message, /unknown cutout "tree_palm_z"/);
    assert.match(issuesAt(cfg, `cutouts[${cfg['cutouts'].length - 1}].id`)[0]!.message, /duplicate cutout id/);
    assert.match(issuesAt(cfg, 'biomes.tundra.overlayOverride.epochs[2]')[0]!.message, /unknown epoch "bronze_age"/);
  });

  it('warns (without failing) about unknown modes and unused cutouts', () => {
    const cfg = master() as unknown as Record<string, any>;
    cfg['epochLooks'].sci_fi.overlay.type = 'rust';
    cfg['biomes'].forest.back.cutouts = cfg['biomes'].forest.back.cutouts.filter((c: { id: string }) => c.id !== 'tree_oak_b');
    const res = validateFoliageConfig(cfg as FoliageConfig);
    assert.equal(res.valid, true);
    assert.ok(res.issues.some((i) => i.severity === 'warning' && i.path === 'epochLooks.sci_fi.overlay.type'));
    assert.ok(res.warnings.some((w) => /tree_oak_b" is not used/.test(w)));
  });

  it('accepts optional band overrides and a front band, and validates them', () => {
    const cfg = master();
    cfg.biomes['forest']!.front = { cutouts: [{ id: 'bush_fern_a', weight: 1 }], density: 0.3, satellites: [0, 1], depth: [-3, -2], spacing: 2, scale: [0.8, 1.2] };
    assert.equal(validateFoliageConfig(cfg).valid, true);
    cfg.biomes['forest']!.front!.depth = [-2, -3];
    cfg.biomes['forest']!.front!.spacing = 0;
    const paths = validateFoliageConfig(cfg).issues.map((i) => i.path);
    assert.ok(paths.includes('biomes.forest.front.depth'));
    assert.ok(paths.includes('biomes.forest.front.spacing'));
  });
});

describe('Stage engine — helpers', () => {
  it('round-trips colours and shades like the foliage shader', () => {
    assert.deepEqual(hexToRgb('#F2E8CF'), [242, 232, 207]);
    assert.equal(rgbToHex(hexToRgb('#3ef2ff')), '#3ef2ff');
    assert.equal(shadeColor('#4f9a3c', '#FFFFFF', 0, 1, 1), '#4f9a3c');
    assert.equal(shadeColor('#ff0000', '#FFFFFF', 120, 1, 1), '#00ff00');
    assert.equal(shadeColor('#ffffff', '#808080', 0, 1, 1), '#808080');
    assert.equal(shadeColor('#ff0000', '#FFFFFF', 0, 0, 1), '#ffffff');
  });

  it('reads and writes dotted JSON paths', () => {
    assert.deepEqual(parsePath('biomes.forest.mid.cutouts[2].weight'), ['biomes', 'forest', 'mid', 'cutouts', 2, 'weight']);
    const obj: Record<string, unknown> = {};
    setAtPath(obj, 'wind.direction[1]', 0.5);
    setAtPath(obj, 'biomes.forest.mid.density', 0.3);
    assert.ok(Array.isArray(getAtPath(obj, 'wind.direction')), 'index keys create arrays');
    assert.equal(getAtPath(obj, 'wind.direction[1]'), 0.5);
    assert.deepEqual(obj['biomes'], { forest: { mid: { density: 0.3 } } });
    assert.equal(getAtPath(obj, 'biomes.forest.mid.density'), 0.3);
    assert.equal(getAtPath(obj, 'biomes.desert.mid.density'), undefined);
  });
});

describe('Stage engine — browser build parity', () => {
  it('the shipped source produces exactly what Node produces', () => {
    const sandbox: Record<string, unknown> = {};
    vm.createContext(sandbox);
    vm.runInContext(`${stageEngineSource()}\n${cardboardShapesSource()}\nthis.api = { generateLayerInstances, validateFoliageConfig, sampleWindOffset, resolveEpochLook, buildCardDesign };`, sandbox);
    const api = sandbox['api'] as Record<string, (...args: unknown[]) => unknown>;
    const cfg = master();
    const zones = arenaActionZones(2);
    assert.deepEqual(JSON.parse(JSON.stringify(api['generateLayerInstances']!(cfg, 'tundra', 'SEED_9', { exclusions: zones }))), generateLayerInstances(cfg, 'tundra', 'SEED_9', { exclusions: zones }));
    assert.deepEqual(JSON.parse(JSON.stringify(api['validateFoliageConfig']!(cfg))), validateFoliageConfig(cfg));
    assert.deepEqual({ ...(api['sampleWindOffset']!(cfg.wind, 2.5, 0.6, 3, 1) as object) } as ReturnType<typeof sampleWindOffset>, sampleWindOffset(cfg.wind, 2.5, 0.6, 3, 1));
    assert.deepEqual(JSON.parse(JSON.stringify(api['resolveEpochLook']!(cfg, 'tundra', 'fantasy'))), resolveEpochLook(cfg, 'tundra', 'fantasy'));
    assert.deepEqual(JSON.parse(JSON.stringify(api['buildCardDesign']!(cfg.cutouts[0]))), buildCardDesign(cfg.cutouts[0]));
  });
});

describe('Cardboard cutout designs', () => {
  it('gives every master cutout a deterministic die-cut design that fits its card', () => {
    for (const cut of master().cutouts) {
      const d = buildCardDesign(cut);
      assert.deepEqual(d, buildCardDesign(cut));
      assert.ok(d.parts.some((p) => p.layer === 'body'), `${cut.id} has a silhouette`);
      const b = designBounds(d);
      assert.ok(b.minY >= 0 && b.maxY <= 1.05, `${cut.id} vertical bounds`);
      assert.ok(b.minX >= -d.aspect / 2 - 1e-9 && b.maxX <= d.aspect / 2 + 1e-9, `${cut.id} fits its ${d.aspect.toFixed(2)} aspect`);
    }
  });

  it('maps ids / kinds onto archetypes', () => {
    const a = (id: string, kind: string) => cutoutArchetype({ id, kind });
    assert.equal(a('tree_pine_a', 'tree'), 'pine');
    assert.equal(a('tree_snowpine_a', 'tree'), 'pine');
    assert.equal(a('tree_saguaro_a', 'tree'), 'cactus');
    assert.equal(a('rock_crystal_a', 'rock'), 'crystal');
    assert.equal(a('bush_fern_a', 'bush'), 'fern');
    assert.equal(a('grass_flowers_a', 'grass'), 'flowers');
    assert.equal(a('mystery', 'shrub'), 'round');
  });

  it('applies rough / soft / quantize silhouettes deterministically', () => {
    const square: Array<[number, number]> = [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]];
    assert.deepEqual(applySilhouette(square, 'none', 1, 's'), square);
    assert.deepEqual(applySilhouette(square, 'rough', 0, 's'), square);
    const rough = applySilhouette(square, 'rough', 1, 's');
    assert.ok(rough.length > square.length);
    assert.deepEqual(rough, applySilhouette(square, 'rough', 1, 's'));
    assert.ok(applySilhouette(square, 'soft', 1, 's').length >= square.length * 8);
    const grid = 0.012 + 0.5 * 0.06;
    for (const p of applySilhouette([[0.013, 0.2], [0.41, 0.03], [0.2, 0.77]], 'quantize', 0.5, 's')) {
      assert.ok(Math.abs(p[0] / grid - Math.round(p[0] / grid)) < 1e-9 && Math.abs(p[1] / grid - Math.round(p[1] / grid)) < 1e-9);
    }
  });
});
