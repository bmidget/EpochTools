import { buildingBox, landmarkBox, rollTown, townSurfaces } from '../../stage-creator/src/townModel.ts';
import { placeableArchetype } from './placeableShapes.ts';
import { isExcluded, createRng, mixColor, surfaceAt, weightedPick, setPieceFootprints, defaultBandProfile } from './stageEngine.ts';
import { placeableInitialState, resolvePlaceableLook } from './placeableModel.ts';

/**
 * Where placeables stand on the Stage Studio preview — pure, deterministic, shipped to the browser.
 *
 * Town scene: a 2D side-view town layout (stage-creator towns/<id>.json) becomes a row of cardboard set pieces
 * in the 2.5D preview — ground steps as slabs, terraces as decks on posts, stairs, ladders, buildings as houses
 * (market stalls as standees), monuments as plinths — and the layout's `props` (hand-placed placeables) plus an
 * optional auto-dressing roll stand in front of the facades.
 *
 *   world x = x0 + xBricks · B     (x0 = −width·B / 2, B = catalogue.brickUnits, default 1.2)
 *   world y = (yBricks − lowest ground) · B
 *   world z: front (foreground) −1.3, street 0.75, back (against the facades) 1.3; facades stand at z = 1.6.
 *   Ground steps are flagged `ground: true`: the renderer draws them first (they are the floor) and sorts what
 *   stands on them by its own depth.
 *
 * Wild scene: `scatterPlaceables` sprinkles items over the biome arena by their placement rules and the biome's
 * dressing settings (dressing.json), the same way foliage bands are generated.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

/** Depth lanes of the town scene (world z). */
export function townDepths(): Loose {
  return { front: -1.3, street: 0.75, back: 1.3, facade: 1.6, buildingDepth: 3.2, groundFront: -3.6, groundBack: 16 };
}

/** The covering / floor texture a town ground terrain gets. */
export function townTerrainLook(terrain: string): Loose {
  const t = String(terrain || '');
  const map: Loose = {
    grass: { covering: 'grass', material: 'earth', floor: 'grass', color: '#7FA656', accent: '#5D8A3C' },
    sand: { covering: 'sand', material: 'earth', floor: 'sand', color: '#E0B274', accent: '#C99556' },
    snow: { covering: 'snow', material: 'earth', floor: 'snow', color: '#E4EDF4', accent: '#B9CFE0' },
    dirt: { covering: 'dirt', material: 'earth', floor: 'dirt', color: '#B08968', accent: '#8A6646' },
    path: { covering: 'dirt', material: 'earth', floor: 'dirt', color: '#C2A27A', accent: '#9A7B55' },
    cobble: { covering: 'stone', material: 'stone', floor: 'cobble', color: '#B9B2A3', accent: '#8A847A' },
    stone: { covering: 'stone', material: 'stone', floor: 'stone', color: '#A5A9B0', accent: '#7E838C' },
    boards: { covering: 'none', material: 'wood', floor: 'boards', color: '#B08155', accent: '#7A5232' },
    ash: { covering: 'dirt', material: 'earth', floor: 'ash', color: '#5B3B33', accent: '#FF7A3A' },
  };
  return map[t] || map['grass'];
}

/**
 * Builds the town scene: set pieces, standees and metadata for markers / placement.
 * opts: { brickUnits?, seed?, roll? (apply rollTown to optional buildings), showOptional? }
 */
export function townSceneLayout(town: Loose, defs: Loose, opts?: Loose): Loose {
  const o = opts || {};
  const B = Number(o.brickUnits) > 0 ? Number(o.brickUnits) : 1.2;
  const Z = townDepths();
  const W = town && town.size ? Math.max(1, town.size.width) : 16;
  const ground: number[] = Array.isArray(town && town.ground) ? town.ground.map((g: Loose) => Number(g) || 0) : new Array(W).fill(0);
  let gMin = Infinity;
  for (const g of ground) gMin = Math.min(gMin, g);
  if (!isFinite(gMin)) gMin = 0;
  const x0 = -(W * B) / 2;
  const look = townTerrainLook(town && town.groundTerrain);
  const pieces: Loose[] = [];
  const standees: Loose[] = [];
  const wx = (bricks: number) => x0 + bricks * B;
  const wy = (bricks: number) => (bricks - gMin) * B;
  const groundY: number[] = ground.map((g) => wy(g));
  // ground steps: one slab per run of equal height above the lowest ground
  let start = 0;
  for (let x = 1; x <= W; x++) {
    if (x < W && ground[x] === ground[start]) continue;
    const g = ground[start] as number;
    if (g > gMin) {
      pieces.push({
        id: 'ground_' + start, type: 'slab', x: wx(start + (x - start) / 2), z: (Z.groundFront + Z.groundBack) / 2,
        width: (x - start) * B, depth: Z.groundBack - Z.groundFront, height: wy(g), covering: look.covering, material: look.material,
        seed: town.id + '|g' + start, ground: true,
      });
    }
    start = x;
  }
  // terraces (one-way platforms) on posts
  for (const p of (town && town.platforms) || []) {
    if (!p) continue;
    const top = wy(p.y);
    const th = 0.22;
    pieces.push({ id: 'platform_' + p.id, type: 'slab', x: wx(p.x + p.w / 2), z: 0.3, width: p.w * B, depth: 3.4, height: th, y: top - th, covering: 'none', material: p.material === 'stone' ? 'stone' : 'wood', color: p.material === 'stone' ? '#BDB5A6' : '#A8743F', seed: String(p.id) });
    const postCols: number[] = [p.x + 0.25, p.x + p.w - 0.25];
    for (let c = p.x + 4; c < p.x + p.w - 2; c += 4) postCols.push(c);
    postCols.forEach((c, i) => {
      const col = Math.max(0, Math.min(W - 1, Math.floor(c)));
      const gy = groundY[col] as number;
      if (top - th - gy > 0.05) pieces.push({ id: 'platform_' + p.id + '_post' + i, type: 'box', x: wx(c), z: -1.2, width: 0.2, depth: 0.2, height: top - th - gy, y: gy, material: p.material === 'stone' ? 'stone' : 'wood', color: '#7A5232' });
    });
  }
  // stairs: one step up per column from the foot at (x − dir, y)
  for (const s of (town && town.stairs) || []) {
    if (!s || !(s.run > 0)) continue;
    const dir = s.dir === 'left' ? -1 : 1;
    const first = dir > 0 ? s.x : s.x - s.run + 1;
    pieces.push({ id: 'stairs_' + s.id, type: 'stairs', facing: dir > 0 ? 'right' : 'left', x: wx(first + s.run / 2), z: 0.3, width: 2.6, depth: s.run * B, height: s.run * B, y: wy(s.y), color: '#B98A5E' });
  }
  for (const l of (town && town.ladders) || []) {
    if (!l) continue;
    pieces.push({ id: 'ladder_' + l.id, type: 'ladder', x: wx(l.x + 0.5), z: 1.0, height: (l.y1 - l.y0) * B, y: wy(Math.min(l.y0, l.y1)), width: 0.7 });
  }
  // buildings
  const rolled = o.roll ? rollTown(town, o.seed || 'SEED_1') : null;
  const buildings: Loose[] = [];
  for (const b of (town && town.buildings) || []) {
    if (!b) continue;
    const box = buildingBox(defs, b);
    const present = !rolled || rolled.buildings.indexOf(b.id) >= 0;
    const meta = {
      id: b.id, type: b.type, label: b.label || (box.def ? box.def.label : b.type), required: !!b.required, chance: typeof b.chance === 'number' ? b.chance : 50,
      x: b.x, y: b.y, w: box.w, h: box.h, door: b.x + box.door, interiorStageId: b.interiorStageId || null, present,
      worldX: wx(b.x + box.w / 2), worldY: wy(b.y), worldW: box.w * B, worldH: box.h * B,
    };
    buildings.push(meta);
    if (!present && !o.showOptional) continue;
    const Wd = box.w * B - 0.2;
    const Ht = box.h * B;
    const base = box.def && box.def.color ? box.def.color : '#C9A66B';
    if (b.type === 'market_stall') {
      standees.push({ id: 'building_' + b.id, archetype: 'market_stall', x: meta.worldX, y: meta.worldY, z: Z.facade + 0.4, width: Wd, height: Math.min(Ht, 2.6), buildingId: b.id, ghost: !present });
      continue;
    }
    if (b.type === 'castle_gate') {
      pieces.push({ id: 'building_' + b.id, type: 'castleWall', x: meta.worldX, z: Z.facade + 0.7, width: Wd * 0.8, depth: 1.4, height: Ht * 0.72, towers: true, color: '#C9C1B0', accent: '#3F64A8', y: meta.worldY, ghost: !present, buildingId: b.id });
      continue;
    }
    const tall = b.type === 'watchtower' || b.type === 'chapel';
    pieces.push({
      id: 'building_' + b.id, type: 'house', x: meta.worldX, z: Z.facade + Z.buildingDepth / 2, width: Wd, depth: Z.buildingDepth,
      height: Ht * (tall ? 0.74 : 0.64), roofHeight: Ht * (tall ? 0.26 : 0.36), y: meta.worldY,
      color: mixColor(base, '#F3E3C3', 0.62), accent: mixColor(base, '#5A2E1E', 0.25),
      doorOffset: (box.door + 0.5 - box.w / 2) * B, doorWidth: B * 0.8, doorHeight: 2.1, windowSize: 0.75,
      seed: String(town.id) + '|' + b.id, ghost: !present, buildingId: b.id,
    });
  }
  // in-town monuments (special objects) as plinths
  const landmarks: Loose[] = [];
  for (const l of (town && town.landmarks) || []) {
    if (!l) continue;
    const box = landmarkBox(defs, l);
    const color = box.def && box.def.color ? box.def.color : '#B9B2A3';
    const meta = { id: l.id, key: l.key, label: l.label || (box.def ? box.def.label : l.key), x: l.x, y: l.y, w: box.w, h: box.h, worldX: wx(l.x + box.w / 2), worldY: wy(l.y), worldH: box.h * B };
    landmarks.push(meta);
    pieces.push({ id: 'landmark_' + l.id, type: 'box', x: meta.worldX, z: Z.street + 0.2, width: box.w * B * 0.9, depth: 1.6, height: 0.45, y: meta.worldY, material: 'stone', color: mixColor(color, '#8A847A', 0.4), walkable: true });
    pieces.push({ id: 'landmark_' + l.id + '_body', type: 'box', x: meta.worldX, z: Z.street + 0.2, width: box.w * B * 0.55, depth: 1.0, height: Math.max(0.4, box.h * B - 0.45), y: meta.worldY + 0.45, material: 'stone', color });
  }
  const spots = ((town && town.spots) || []).filter(Boolean).map((s: Loose) => ({ id: s.id, kind: s.kind, label: s.label || s.id, x: s.x, y: s.y, worldX: wx(s.x + 0.5), worldY: wy(s.y), params: s.params || {} }));
  const exits = ((town && town.exits) || []).filter(Boolean).map((e: Loose) => ({ id: e.id, side: e.side, y: e.y, required: !!e.required, worldX: e.side === 'right' ? wx(W) : wx(0), worldY: wy(e.y) }));
  return {
    id: town ? town.id : '', name: town ? town.name : '', biomeId: town ? town.biomeId : '', B, W, x0, gMin, width: W * B,
    floor: look.floor, floorLook: { texture: look.floor, color: look.color, accent: look.accent }, groundY, surfaces: townSurfaces(town), pieces, standees, buildings, landmarks, spots, exits, depths: Z, rolled,
  };
}

/** World position of a town prop { x, y, depth, lift } (bricks) in a scene from townSceneLayout. */
export function townPropWorld(scene: Loose, prop: Loose): Loose {
  const Z = scene.depths || townDepths();
  const depth = prop && (prop.depth === 'front' || prop.depth === 'back' || prop.depth === 'street') ? prop.depth : 'street';
  const lift = Number(prop && prop.lift) || 0;
  return {
    x: scene.x0 + (Number(prop && prop.x) || 0) * scene.B,
    y: ((Number(prop && prop.y) || 0) - scene.gMin + lift) * scene.B,
    z: Z[depth],
    depth,
  };
}

/** Ground height (world y) under world x in a town scene (stepwise by column). */
export function townGroundAt(scene: Loose, worldX: number): number {
  const col = Math.max(0, Math.min(scene.W - 1, Math.floor((worldX - scene.x0) / scene.B)));
  return scene.groundY[col] || 0;
}

/** The standing height at column `col` closest to `yBricks` (snaps a dragged prop onto a surface). */
export function townSnapSurface(scene: Loose, col: number, yBricks: number): number {
  const c = Math.max(0, Math.min(scene.W - 1, Math.floor(col)));
  const list: number[] = scene.surfaces && scene.surfaces[c] ? scene.surfaces[c] : [0];
  let best = list[0] as number;
  for (const v of list) if (Math.abs(v - yBricks) < Math.abs(best - yBricks)) best = v;
  return best;
}

/**
 * Places a town can dress, per slot (catalogue townSlots): { slot, x, y, depth, lift, maxWidth, buildingId? }.
 * x is continuous bricks (column centre = col + 0.5).
 */
export function townSlotCandidates(scene: Loose, town: Loose): Loose[] {
  const out: Loose[] = [];
  const W = scene.W;
  const ground: number[] = Array.isArray(town.ground) ? town.ground : [];
  const buildings = (scene.buildings || []).filter((b: Loose) => b.present).slice().sort((a: Loose, b: Loose) => a.x - b.x);
  const blocked: Loose = {};
  for (const b of buildings) for (let c = b.door - 1; c <= b.door + 1; c++) blocked[c + ',' + b.y] = true;
  for (const l of scene.landmarks || []) for (let c = l.x - 1; c <= l.x + l.w; c++) blocked[c + ',' + l.y] = true;
  for (let c = 2; c < W - 2; c++) {
    const y = ground[c] as number;
    if (blocked[c + ',' + y]) continue;
    out.push({ slot: 'street', x: c + 0.5, y, depth: 'street', lift: 0, maxWidth: 3 });
  }
  for (let c = 3; c < W - 3; c += 3) out.push({ slot: 'foreground', x: c + 0.5, y: ground[c], depth: 'front', lift: 0, maxWidth: 3 });
  for (const b of buildings) {
    for (const c of [b.door - 1, b.door + 1]) if (c >= 0 && c < W) out.push({ slot: 'beside_door', x: c + 0.5, y: b.y, depth: 'back', lift: 0, maxWidth: 1, buildingId: b.id });
    for (let c = b.x; c < b.x + b.w; c++) {
      if (Math.abs(c - b.door) <= 1) continue;
      out.push({ slot: 'facade', x: c + 0.5, y: b.y, depth: 'back', lift: Math.min(b.h - 1, 2), maxWidth: 2, buildingId: b.id });
    }
  }
  for (let i = 0; i < buildings.length - 1; i++) {
    const a = buildings[i];
    const b = buildings[i + 1];
    const gap = b.x - (a.x + a.w);
    if (gap < 1 || gap > 6) continue;
    const mid = a.x + a.w + gap / 2;
    const col = Math.floor(mid);
    out.push({ slot: 'between_buildings', x: mid, y: ground[col], depth: 'back', lift: 0, maxWidth: gap, hangLift: Math.max(1, Math.min(a.h, b.h) - 2), hangWidth: gap + 2 });
  }
  for (const p of town.platforms || []) {
    if (!p) continue;
    for (let c = p.x + 1; c < p.x + p.w - 1; c += 2) out.push({ slot: 'terrace', x: c + 0.5, y: p.y, depth: 'street', lift: 0, maxWidth: 2 });
  }
  return out;
}

/** Whether an item may appear under `ctx` = { context, biome, epoch, includeDrafts, flags? }. Returns its weight. */
export function placeableEligibility(item: Loose, ctx: Loose): number {
  if (!item || typeof item !== 'object') return 0;
  if (!Array.isArray(item.contexts) || item.contexts.indexOf(ctx.context) < 0) return 0;
  if (item.status !== 'production' && !ctx.includeDrafts) return 0;
  const pl = item.placement || {};
  if (ctx.epoch && Array.isArray(pl.epochs) && pl.epochs.length && pl.epochs.indexOf(ctx.epoch) < 0) return 0;
  let bw = 1;
  if (pl.biomes && pl.biomes !== 'any' && typeof pl.biomes === 'object') bw = Number(pl.biomes[ctx.biome]) || 0;
  if (bw <= 0) return 0;
  if (pl.when && ctx.flags) {
    const have = ctx.flags;
    for (const f of pl.when.flags || []) if (!have[f]) return 0;
    for (const f of pl.when.notFlags || []) if (have[f]) return 0;
  }
  const freq = typeof pl.frequency === 'number' ? pl.frequency : 0.5;
  return Math.max(0, freq) * bw;
}

/** Which authored town props appear this time (required, or by chance). */
export function rollTownProps(town: Loose, seed: unknown): string[] {
  const out: string[] = [];
  for (const p of (town && town.props) || []) {
    if (!p || !p.id) continue;
    if (p.required !== false && p.chance === undefined) {
      out.push(p.id);
      continue;
    }
    const rng = createRng(String(seed) + '|' + town.id + '|prop|' + p.id);
    const chance = typeof p.chance === 'number' ? p.chance : 100;
    if (p.required || rng.next() * 100 < chance) out.push(p.id);
  }
  return out;
}

/**
 * Auto-dressing of a town: deterministic per seed. `dress` = dressing.json scene { density, spacing, entries }.
 * opts: { seed, biome, epoch, includeDrafts, flags?, taken?: [{ x, depth, w }] }.
 * Returns props like the authored ones plus { auto: true, slot }.
 */
export function dressTown(scene: Loose, town: Loose, placeables: Loose[], dress: Loose, opts: Loose): Loose[] {
  const o = opts || {};
  const d = dress || {};
  const density = typeof d.density === 'number' ? Math.max(0, Math.min(1, d.density)) : 0.3;
  const spacing = typeof d.spacing === 'number' && d.spacing >= 0 ? d.spacing : 1.5;
  const entries: Loose[] = Array.isArray(d.entries) ? d.entries : [];
  const entryW: Loose = {};
  for (const e of entries) if (e && e.id) entryW[e.id] = Number(e.weight) || 0;
  const ctx = { context: 'town', biome: o.biome || town.biomeId, epoch: o.epoch, includeDrafts: !!o.includeDrafts, flags: o.flags };
  const pool: Loose[] = [];
  for (const item of placeables || []) {
    let w = placeableEligibility(item, ctx);
    if (entries.length) w = entryW[item.id] ? w * entryW[item.id] : 0;
    if (w > 0) pool.push({ item, weight: w });
  }
  const out: Loose[] = [];
  if (!pool.length || density <= 0) return out;
  const taken: Loose[] = (o.taken || []).map((t: Loose) => ({ x: t.x, depth: t.depth || 'street', w: t.w || 1 }));
  const count: Loose = {};
  const cands = townSlotCandidates(scene, town);
  cands.forEach((c: Loose, i: number) => {
    const rng = createRng(String(o.seed || 'SEED_1') + '|' + town.id + '|dress|' + c.slot + '|' + i);
    const keep = rng.next() < density * (c.slot === 'street' ? 0.45 : c.slot === 'facade' ? 0.35 : 1);
    const rPick = rng.next();
    if (!keep) return;
    const fits = pool.filter((p: Loose) => {
      const it = p.item;
      const slots = it.placement && it.placement.town && Array.isArray(it.placement.town.slots) ? it.placement.town.slots : [];
      if (slots.indexOf(c.slot) < 0) return false;
      const sv = it.sideView || { w: 1, h: 1, mount: 'ground' };
      const mount = sv.mount || 'ground';
      if (c.slot === 'facade' ? mount !== 'wall' && mount !== 'hang' : c.slot === 'between_buildings' ? mount === 'wall' || mount === 'roof' : mount !== 'ground') return false;
      const maxW = mount === 'hang' && c.hangWidth ? c.hangWidth : c.maxWidth;
      if ((sv.w || 1) > maxW) return false;
      const max = it.placement && it.placement.maxPerStage;
      if (max && (count[it.id] || 0) >= max) return false;
      return true;
    });
    const pick = weightedPick(fits, rPick);
    if (!pick) return;
    const it = pick.item;
    const sv = it.sideView || { w: 1, h: 1, mount: 'ground' };
    const w = sv.w || 1;
    for (const t of taken) if (t.depth === c.depth && Math.abs(t.x - c.x) < (t.w + w) / 2 + spacing) return;
    const lift = sv.mount === 'hang' ? c.hangLift || c.lift || 2 : sv.mount === 'wall' ? c.lift || 1.5 : 0;
    out.push({ id: 'auto_' + out.length, placeableId: it.id, x: c.x, y: c.y, depth: c.depth, lift, auto: true, slot: c.slot, flip: it.visual && it.visual.flip !== false && createRng('flip|' + i + '|' + o.seed).next() < 0.5 });
    taken.push({ x: c.x, depth: c.depth, w });
    count[it.id] = (count[it.id] || 0) + 1;
  });
  return out;
}

/**
 * Scatters placeables over the wild (biome arena) scene like a foliage band. `dress` = dressing.json
 * biomes.<id>.wild { density, spacing, entries }. opts: { epoch, includeDrafts, flags?, stageWidth?, exclusions?,
 * footprints?, catalogue? }. Instances: { id, placeableId, layer, x, z, y, height, flipped, phase, yaw, state, onPiece? }.
 */
export function scatterPlaceables(placeables: Loose[], dress: Loose, biomeId: string, seed: string, opts: Loose): Loose[] {
  const o = opts || {};
  const d = dress || {};
  const density = typeof d.density === 'number' ? Math.max(0, Math.min(1, d.density)) : 0.25;
  const spacing = typeof d.spacing === 'number' && d.spacing > 0.3 ? d.spacing : 3;
  const entries: Loose[] = Array.isArray(d.entries) ? d.entries : [];
  const entryW: Loose = {};
  for (const e of entries) if (e && e.id) entryW[e.id] = Number(e.weight) || 0;
  const width = Number(o.stageWidth) > 0 ? Number(o.stageWidth) : 28;
  const zones = Array.isArray(o.exclusions) ? o.exclusions : [];
  const footprints = Array.isArray(o.footprints) ? o.footprints : [];
  const ctx = { context: 'world', biome: biomeId, epoch: o.epoch, includeDrafts: !!o.includeDrafts, flags: o.flags };
  const out: Loose[] = [];
  if (density <= 0) return out;
  const count: Loose = {};
  const placed: Loose[] = [];
  const bands = ['back', 'mid', 'ground', 'front'];
  for (const band of bands) {
    const pool: Loose[] = [];
    for (const item of placeables || []) {
      const pl = item && item.placement;
      if (!pl || !Array.isArray(pl.bands) || pl.bands.indexOf(band) < 0) continue;
      let w = placeableEligibility(item, ctx);
      if (entries.length) w = entryW[item.id] ? w * entryW[item.id] : 0;
      if (w > 0) pool.push({ item, weight: w });
    }
    if (!pool.length) continue;
    const prof = defaultBandProfile(band);
    const slots = Math.max(0, Math.floor(width / spacing));
    for (let slot = 0; slot < slots; slot++) {
      const rng = createRng(String(seed) + '|' + biomeId + '|placeables|' + band + '|' + slot);
      const keep = rng.next() < density;
      const rX = rng.signed();
      const rZ = rng.next();
      const rPick = rng.next();
      const rCluster = rng.next();
      if (!keep) continue;
      const pick = weightedPick(pool, rPick);
      if (!pick) continue;
      const it = pick.item;
      const pl = it.placement;
      const cl = Array.isArray(pl.cluster) ? pl.cluster : [1, 1];
      const n = Math.max(1, Math.round(cl[0] + (cl[1] - cl[0]) * rCluster));
      const x = -width / 2 + (slot + 0.5) * spacing + rX * 0.35 * spacing;
      const z = prof.depth[0] + (prof.depth[1] - prof.depth[0]) * rZ;
      const look = resolvePlaceableLook(it, o.epoch || '', '');
      for (let k = 0; k < n; k++) {
        if (pl.maxPerStage && (count[it.id] || 0) >= pl.maxPerStage) break;
        const crng = createRng(String(seed) + '|' + biomeId + '|placeables|' + band + '|' + slot + '|c' + k);
        const h = look.height[0] + (look.height[1] - look.height[0]) * crng.next();
        const wUnits = h * look.aspect;
        const px = x + (k === 0 ? 0 : (crng.next() < 0.5 ? -1 : 1) * (wUnits * 0.6 + 0.3 + crng.next() * 0.6) * Math.ceil(k / 2));
        const pz = z + (k === 0 ? 0 : crng.signed() * 0.5);
        const rFlip = crng.next();
        const rPhase = crng.next();
        const rYaw = crng.signed();
        if (isExcluded(zones, band, 'placeable', px, h, pz)) continue;
        const surf = footprints.length ? surfaceAt(footprints, px, pz) : null;
        if (surf && surf.kind !== 'top') continue;
        const minGap = Math.max(0.4, Number(pl.spacing) || 0);
        let clash = false;
        for (const q of placed) {
          if (Math.abs(q.z - pz) > 1.2) continue;
          const gap = q.placeableId === it.id ? minGap : 0.2;
          if (Math.abs(q.x - px) < (q.w + wUnits) / 2 + (k > 0 && q.placeableId === it.id ? 0.05 : gap)) { clash = true; break; }
        }
        if (clash) continue;
        const inst: Loose = {
          id: 'pl-' + band + '-' + slot + '-' + k, placeableId: it.id, layer: band, x: Math.round(px * 1000) / 1000, z: Math.round(pz * 1000) / 1000,
          y: surf ? surf.y : 0, height: Math.round(h * 1000) / 1000, w: wUnits, flipped: look.flip && rFlip < 0.5, phase: rPhase * Math.PI * 2, yaw: rYaw * 8,
          state: o.catalogue ? placeableInitialState(it, o.catalogue) : '',
        };
        if (surf) inst.onPiece = surf.pieceId;
        out.push(inst);
        placed.push(inst);
        count[it.id] = (count[it.id] || 0) + 1;
      }
    }
  }
  return out;
}

/** Whether an archetype exists (used by the town scene for building stand-ins). */
export function townStandeeArchetypeOk(id: string): boolean {
  return !!placeableArchetype(id);
}

/** Footprints of every set piece of a town scene (foliage and props stand on slab tops, not in buildings). */
export function townSceneFootprints(scene: Loose): Loose[] {
  const out: Loose[] = [];
  for (const p of scene.pieces || []) for (const f of setPieceFootprints(p)) out.push(f);
  return out;
}

export const PLACEABLE_SCENE_FUNCTIONS = [
  townDepths, townTerrainLook, townSceneLayout, townPropWorld, townGroundAt, townSnapSurface, townSlotCandidates,
  placeableEligibility, rollTownProps, dressTown, scatterPlaceables, townStandeeArchetypeOk, townSceneFootprints,
] as const;

export function placeableSceneSource(): string {
  return PLACEABLE_SCENE_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
