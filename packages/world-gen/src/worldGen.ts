import { mirrorTown, townNpcPlan, rollTown } from '../../stage-creator/src/townModel.ts';
import { rollTownProps } from '../../stage-studio/src/placeableScene.ts';
import { createRng, hashSeed } from '../../stage-studio/src/stageEngine.ts';

/**
 * World generator (`npm run dev:world-gen`) — the reference implementation of docs/world-generation/WORLD_GENERATION.md.
 *
 * Deterministic from a world seed, in two passes:
 *   Pass 1  macro terraced layout: rows of zones snaking north, passages between rows, dead-end zones, side pockets;
 *   Pass 2  biomes along the spine, clusters, Start / Boss, town gates (+ rolled 2D town layouts), authored
 *           monuments / area stages, static combat zones, branch content (key items, treasure, field), key-gated
 *           obstacles, portals, and a progression check that proves every room is reachable.
 *
 * Every decision is recorded in `trace` (step, message, refs = ids it concerns), so the tool can explain the world
 * it built. The constants live in data/master/BaseCampaign/world-rules.json (the source of truth); `worldRuleSpecs`
 * documents each one and marks whether it comes from the original spec or is a decision this tool made.
 *
 * Pure and DOM-free: it only reads `input` (built by worldStore.ts from the campaign files). Each step draws from its
 * own seeded stream (`seed|<step>`), so changing one rule does not reshuffle unrelated steps.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

/**
 * Version of the generator's output. Same seed + same rules (rulesHash) + same campaign content (contentHash) + same
 * version ⇒ the same world, bit for bit. Bump it whenever a change alters the world for an unchanged seed, rules and
 * content, and re-run `npm run world:export` (the conformance vectors test fails until you do).
 */
export const WORLD_GENERATOR_VERSION = 2;

export interface WorldTraceEntry {
  step: string;
  message: string;
  refs: string[];
  level?: 'info' | 'warn' | 'error';
  data?: Loose;
}

/** Documentation of every rule: where it comes from (original spec or a decision of this tool) and what it does. */
export function worldRuleSpecs(): Loose[] {
  const S = (path: string, label: string, type: string, origin: 'spec' | 'tool', help: string, extra?: Loose) => Object.assign({ path, label, type, origin, help }, extra || {});
  return [
    S('layout.rowCount', 'Rows', 'int', 'spec', 'Terrace rows: row 0 (south) holds Start, the last row (north) holds the Boss.', { min: 3, max: 9 }),
    S('layout.rowZones', 'Zones per row', 'intList', 'tool', 'Route zones per row, south → north. The spec says short rows (2 zones) alternate with long rows (4 zones) between row 0 and the last row; the zone counts of row 0 and the last row are not specified (the tool uses 2).'),
    S('layout.stageDepth', 'Stage depth (u)', 'number', 'spec', 'Z-depth of a procedural side-scrolling terrace strip.', { min: 6, max: 30, step: 0.5 }),
    S('layout.rowSpacing', 'Rock between rows (u)', 'number', 'tool', 'Solid rock between two terrace strips on the map (not in the spec; only affects map coordinates).', { min: 0, max: 30, step: 0.5 }),
    S('layout.zoneMinWidth', 'Zone min width (u)', 'number', 'spec', 'Narrowest normal route / pocket / dead-end zone (the Boss zone has its own width).', { min: 6, max: 60, step: 0.5 }),
    S('layout.zoneMaxWidth', 'Zone max width (u)', 'number', 'spec', 'Widest normal route / pocket / dead-end zone (the Boss zone has its own width).', { min: 6, max: 80, step: 0.5 }),
    S('layout.bossZoneWidth', 'Boss zone width (u)', 'number', 'spec', 'Width of the Boss zone, the last zone of the top row.', { min: 10, max: 80, step: 0.5 }),
    S('layout.edgeMargin', 'Edge margin (u)', 'number', 'spec', 'Minimum clearance from zone edges for passages, gates and spawns.', { min: 0, max: 15, step: 0.5 }),
    S('layout.stageGap', 'Stage gap (u)', 'number', 'spec', 'Minimum solid rock between two stages on the same row.', { min: 0, max: 40, step: 0.5 }),
    S('layout.pocketsMin', 'Pockets min', 'int', 'spec', 'Target number of side pockets is a seeded integer in [min, maxExclusive).', { min: 0, max: 8 }),
    S('layout.pocketsMaxExclusive', 'Pockets max (exclusive)', 'int', 'spec', 'Upper bound (exclusive) of the seeded pocket target (2 – 3 gives exactly 2).', { min: 1, max: 9 }),
    S('layout.pocketAttempts', 'Pocket attempts', 'int', 'spec', 'Placement attempts for side pockets before the generator gives up on the target.', { min: 1, max: 60 }),
    S('layout.deadEndChance', 'Dead-end chance', 'number', 'tool', 'Chance that a row (after row 0) grows a dead-end zone at its arrival end. The spec only says dead-end zones are optional.', { min: 0, max: 1, step: 0.05 }),
    S('layout.targetArea', 'Target walkable area (u²)', 'pair', 'spec', 'Overall footprint (sum of zone widths × stage depth). Layouts outside it are re-rolled.', { min: 500, max: 20000, step: 50 }),
    S('layout.layoutAttempts', 'Layout attempts', 'int', 'tool', 'How many layouts are tried to land inside the target area (the closest one wins otherwise).', { min: 1, max: 200 }),
    S('biomes.activeCount', 'Active biomes', 'int', 'spec', 'Biomes mapped along the spine from Start to Boss. 0 = the campaign manifest (startingSeedRules.activeBiomeCount).', { min: 0, max: 8 }),
    S('anchors.combatZones', 'Static combat zones', 'list', 'spec', 'Route zones with a standing enemy (spec: 2, one early and one late). Each picks a zone in its [from, to] share of the spine.'),
    S('towns.gates', 'Town gates', 'list', 'spec', 'Towns per world (spec: 3 — start, mid-world, late-world ruined / inactive). `at` = share of the spine (tool decision), `state` = active | ruined.'),
    S('towns.match', 'Town layout matching', 'list', 'spec', 'How a gate finds its 2D town layout: by towns.json townId, layout id, then biomeId.'),
    S('towns.mirrorChance', 'Town mirror chance', 'number', 'tool', 'Chance to mirror a town layout left ↔ right (spec: optional mirroring, chance not given).', { min: 0, max: 1, step: 0.05 }),
    S('towns.requireProduction', 'Only production town layouts', 'bool', 'tool', 'The spec loads every layout; keep false while the layouts are drafts.'),
    S('towns.rollProps', 'Roll town props', 'bool', 'tool', 'Resolve the layout’s placed items (town props placed in Stage Studio → Items) with their chance.'),
    S('content.treasureChance', 'Treasure chance', 'number', 'tool', 'Branch rooms without a key item become Treasure with this chance, else Field.', { min: 0, max: 1, step: 0.05 }),
    S('content.obstacleChance', 'Obstacle chance', 'number', 'tool', 'Chance to try locking each branch entrance with a key-gated obstacle (kept only if the key is obtainable earlier).', { min: 0, max: 1, step: 0.05 }),
    S('authored.kinds', 'Authored stage kinds', 'list', 'spec', 'Stage kinds placed on clusters (spec: area; caves and interiors deferred).'),
    S('authored.requireProduction', 'Only production stages', 'bool', 'spec', 'Authored stages must be production ready.'),
    S('authored.maxMonuments', 'Max monuments', 'int', 'spec', 'Unique monuments rolled per world.', { min: 0, max: 12 }),
    S('authored.priority', 'Cluster priority', 'list', 'spec', 'Side pocket clusters first, then mid-world clusters by row.'),
    S('authored.avoidTownClusters', 'Keep town clusters procedural', 'bool', 'tool', 'Do not replace a cluster that holds a town gate with an authored stage (the spec does not say).'),
    S('authored.brickSize', 'Brick size (u)', 'number', 'spec', '1 brick = 1.2 u (one jump). Authored bounds = width × depth × brick.', { min: 0.5, max: 3, step: 0.05 }),
    S('authored.mirrorChance', 'Stage mirror chance', 'number', 'spec', '~50% chance to flip E ↔ W when canBeMirrored !== false.', { min: 0, max: 1, step: 0.05 }),
    S('authored.rollScenarios', 'Roll monument scenarios', 'bool', 'tool', 'Pick each placed monument’s scenario by weight (EpochTools extension).'),
    S('verification.maxIterations', 'Progression iterations', 'int', 'spec', 'Fixed-point passes of VerifyProgression (walk → collect keys → unlock → repeat).', { min: 1, max: 100 }),
  ];
}

export function defaultWorldRules(): Loose {
  return {
    schemaVersion: 1,
    layout: {
      rowCount: 5, rowZones: [2, 4, 2, 4, 2], stageDepth: 12, rowSpacing: 6, zoneMinWidth: 11, zoneMaxWidth: 26, bossZoneWidth: 28,
      edgeMargin: 5.5, stageGap: 10, pocketsMin: 2, pocketsMaxExclusive: 3, pocketAttempts: 12, deadEndChance: 0.35, targetArea: [3600, 4400], layoutAttempts: 24,
    },
    biomes: { activeCount: 0, order: 'shuffle' },
    anchors: { combatZones: [{ id: 'early', from: 0.15, to: 0.45 }, { id: 'late', from: 0.55, to: 0.9 }] },
    towns: { gates: [{ role: 'start', at: 0, state: 'active' }, { role: 'mid', at: 0.5, state: 'active' }, { role: 'late', at: 0.85, state: 'ruined' }], match: ['townId', 'layoutId', 'biomeId'], mirrorChance: 0.5, requireProduction: false, rollProps: true },
    content: { treasureChance: 0.5, obstacleChance: 0.6 },
    authored: { kinds: ['area'], requireProduction: true, maxMonuments: 4, priority: ['pocket', 'row'], avoidTownClusters: true, brickSize: 1.2, mirrorChance: 0.5, rollScenarios: true },
    verification: { maxIterations: 16 },
  };
}

/** Rules with every missing value filled from the defaults (never mutates the argument). */
export function resolveWorldRules(rules: Loose): Loose {
  const base = defaultWorldRules();
  const r = rules && typeof rules === 'object' ? rules : {};
  const out: Loose = {};
  for (const k of Object.keys(base)) {
    const b = base[k];
    const v = r[k];
    if (b && typeof b === 'object' && !Array.isArray(b)) out[k] = Object.assign({}, b, v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    else out[k] = v !== undefined ? v : b;
  }
  return out;
}

/** Problems with a rules object (`{ path, message }`). */
export function validateWorldRules(rules: Loose): Loose[] {
  const out: Loose[] = [];
  const r = resolveWorldRules(rules);
  const err = (path: string, message: string) => out.push({ path, message });
  const L = r.layout;
  if (!Number.isInteger(L.rowCount) || L.rowCount < 3 || L.rowCount > 9) err('layout.rowCount', 'rows must be a whole number 3–9');
  if (!Array.isArray(L.rowZones) || L.rowZones.some((n: Loose) => !Number.isInteger(n) || n < 1 || n > 8)) err('layout.rowZones', 'zones per row must be whole numbers 1–8');
  for (const k of ['stageDepth', 'zoneMinWidth', 'zoneMaxWidth', 'bossZoneWidth']) if (!(L[k] > 0)) err('layout.' + k, k + ' must be positive');
  if (L.zoneMinWidth > L.zoneMaxWidth) err('layout.zoneMinWidth', 'min width is above max width');
  if (L.edgeMargin * 2 > L.zoneMinWidth) err('layout.edgeMargin', 'two edge margins must fit in the narrowest zone');
  if (!(L.stageGap >= 0)) err('layout.stageGap', 'stage gap must be ≥ 0');
  if (!Number.isInteger(L.pocketsMin) || !Number.isInteger(L.pocketsMaxExclusive) || L.pocketsMin < 0 || L.pocketsMaxExclusive <= L.pocketsMin) err('layout.pocketsMaxExclusive', 'pockets need 0 ≤ min < maxExclusive');
  if (!Array.isArray(L.targetArea) || L.targetArea.length !== 2 || !(L.targetArea[0] < L.targetArea[1])) err('layout.targetArea', 'target area must be [min, max]');
  if (!(L.deadEndChance >= 0 && L.deadEndChance <= 1)) err('layout.deadEndChance', 'chance must be 0–1');
  if (!Array.isArray(r.towns.gates)) err('towns.gates', 'gates must be a list');
  else r.towns.gates.forEach((g: Loose, i: number) => {
    if (!g || typeof g.role !== 'string' || !(g.at >= 0 && g.at <= 1)) err('towns.gates[' + i + ']', 'a gate needs a role and at 0–1');
  });
  if (!Array.isArray(r.anchors.combatZones)) err('anchors.combatZones', 'combat zones must be a list');
  else r.anchors.combatZones.forEach((c: Loose, i: number) => {
    if (!c || !(c.from >= 0 && c.to <= 1 && c.from <= c.to)) err('anchors.combatZones[' + i + ']', 'a combat zone needs 0 ≤ from ≤ to ≤ 1');
  });
  for (const k of ['treasureChance', 'obstacleChance']) if (!(r.content[k] >= 0 && r.content[k] <= 1)) err('content.' + k, 'chance must be 0–1');
  for (const k of ['mirrorChance']) {
    if (!(r.towns[k] >= 0 && r.towns[k] <= 1)) err('towns.' + k, 'chance must be 0–1');
    if (!(r.authored[k] >= 0 && r.authored[k] <= 1)) err('authored.' + k, 'chance must be 0–1');
  }
  if (!(r.authored.brickSize > 0)) err('authored.brickSize', 'brick size must be positive');
  if (!Number.isInteger(r.authored.maxMonuments) || r.authored.maxMonuments < 0) err('authored.maxMonuments', 'max monuments must be a whole number ≥ 0');
  return out;
}

/** Overlap-free check on one band: [a0, a1] and [b0, b1] are at least `gap` apart. */
export function worldIntervalsClear(a0: number, a1: number, b0: number, b1: number, gap: number): boolean {
  return a1 + gap <= b0 + 1e-9 || b1 + gap <= a0 + 1e-9;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Weighted pick over [{ weight }] with a roll in [0, 1). */
function pickWeighted(list: Loose[], roll: number): Loose {
  let total = 0;
  for (const x of list) total += Math.max(0, Number(x.weight) || 0);
  if (total <= 0) return list[0] || null;
  let r = roll * total;
  for (const x of list) {
    const w = Math.max(0, Number(x.weight) || 0);
    if (r < w) return x;
    r -= w;
  }
  return list[list.length - 1];
}

function shuffled(list: Loose[], rng: Loose): Loose[] {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const t = out[i];
    out[i] = out[j];
    out[j] = t;
  }
  return out;
}

/**
 * Pass 1 — one attempt at the macro terraced layout. Returns { rows, zones, edges, spine, area, log }.
 * Rows snake: even rows run west → east, odd rows east → west; each row's first zone sits over the passage that
 * comes up from the row below (EdgeMargin from its edges). Short and long rows alternate, so long rows overhang.
 */
export function layoutWorld(rules: Loose, seed: string, attempt: number): Loose {
  const L = rules.layout;
  const rng = createRng(seed + '|layout|' + attempt);
  const log: Loose[] = [];
  const rows: Loose[] = [];
  const zones: Loose[] = [];
  const edges: Loose[] = [];
  const spine: string[] = [];
  const m = L.edgeMargin;
  const pitch = L.stageDepth + L.rowSpacing;
  let arrival: Loose = null;
  const width = () => L.zoneMinWidth + (L.zoneMaxWidth - L.zoneMinWidth) * rng.next();
  for (let r = 0; r < L.rowCount; r++) {
    const n = Math.max(1, Math.round((L.rowZones && L.rowZones[r]) || (r % 2 ? 4 : 2)));
    const dir = r % 2 === 0 ? 1 : -1;
    const last = r === L.rowCount - 1;
    const widths: number[] = [];
    for (let i = 0; i < n; i++) widths.push(round2(width()));
    if (last) widths[n - 1] = L.bossZoneWidth;
    const z0 = r * pitch;
    const row: Loose = { index: r, kind: n >= 4 ? 'long' : 'short', zoneCount: n, dir: dir > 0 ? 'east' : 'west', z0, z1: z0 + L.stageDepth, zones: [], clusterId: 'row_' + r };
    // first zone: over the arrival passage (row 0 starts at x = 0)
    let x: number;
    const w0 = widths[0] as number;
    if (!arrival) x = dir > 0 ? 0 : -w0;
    else {
      const offset = m + rng.next() * Math.max(0, w0 - 2 * m);
      x = dir > 0 ? arrival.x - offset : arrival.x + offset - w0;
    }
    const rowZoneIds: string[] = [];
    for (let i = 0; i < n; i++) {
      const w = widths[i] as number;
      const zx0 = dir > 0 ? x : x;
      const zone: Loose = { id: 'z' + r + '_' + i, row: r, index: i, x0: round2(zx0), x1: round2(zx0 + w), width: w, z0, z1: z0 + L.stageDepth, role: 'route', clusterId: row.clusterId, onSpine: true, content: [] };
      zones.push(zone);
      rowZoneIds.push(zone.id);
      if (i > 0) edges.push({ id: 'e_' + rowZoneIds[i - 1] + '_' + zone.id, type: 'walk', from: rowZoneIds[i - 1], to: zone.id });
      const next = widths[i + 1];
      if (next !== undefined) x = dir > 0 ? x + w : x - (next as number);
    }
    // order zones west → east for geometry, keep travel order for the spine
    row.zones = rowZoneIds.slice();
    for (const id of rowZoneIds) spine.push(id);
    if (arrival) {
      edges.push({ id: 'p_' + arrival.from + '_' + rowZoneIds[0], type: 'passage', from: arrival.from, to: rowZoneIds[0], x: round2(arrival.x), direction: 'north' });
    }
    // exit passage from the last zone, near its outer end
    if (!last) {
      const lz = zones[zones.length - 1];
      const slack = Math.min(3, Math.max(0, lz.width - 2 * m));
      const px = dir > 0 ? lz.x1 - m - rng.next() * slack : lz.x0 + m + rng.next() * slack;
      arrival = { x: px, from: lz.id };
    }
    const xs = zones.filter((z) => z.row === r);
    row.x0 = Math.min(...xs.map((z) => z.x0));
    row.x1 = Math.max(...xs.map((z) => z.x1));
    rows.push(row);
    log.push({ step: 'layout', message: 'Row ' + r + ': ' + row.kind + ' row of ' + n + ' zone' + (n === 1 ? '' : 's') + ' running ' + row.dir + ' (' + widths.map((w) => w.toFixed(1)).join(' + ') + ' u)' + (last ? ' — the last zone is the ' + L.bossZoneWidth + ' u Boss zone' : ''), refs: [row.clusterId].concat(rowZoneIds) });
  }
  // dead-end zones at the arrival end of rows after row 0
  for (let r = 1; r < L.rowCount; r++) {
    const drng = createRng(seed + '|deadend|' + attempt + '|' + r);
    const roll = drng.next();
    if (roll >= L.deadEndChance) continue;
    const row = rows[r];
    const first = zones.find((z) => z.id === row.zones[0]);
    const w = round2(L.zoneMinWidth + (L.zoneMaxWidth - L.zoneMinWidth) * drng.next());
    // the arrival end faces away from the row's travel direction
    const x0 = row.dir === 'east' ? first.x0 - w : first.x1;
    const zone: Loose = { id: 'd' + r, row: r, index: -1, x0: round2(x0), x1: round2(x0 + w), width: w, z0: row.z0, z1: row.z1, role: 'dead_end', clusterId: row.clusterId, onSpine: false, attachedTo: first.id, content: [] };
    zones.push(zone);
    edges.push({ id: 'e_' + first.id + '_' + zone.id, type: 'walk', from: first.id, to: zone.id, branch: true });
    row.x0 = Math.min(row.x0, zone.x0);
    row.x1 = Math.max(row.x1, zone.x1);
    log.push({ step: 'layout', message: 'Row ' + r + ' grows a dead-end zone (' + w.toFixed(1) + ' u) behind its arrival zone ' + first.id + ' (roll ' + roll.toFixed(2) + ' < ' + L.deadEndChance + ')', refs: [zone.id, first.id] });
  }
  let area = 0;
  for (const z of zones) area += z.width * L.stageDepth;
  return { rows, zones, edges, spine, area: round2(area), log };
}

/**
 * Side pockets: extra stages on the bands above / below long rows, where the overhang leaves room. A pocket keeps
 * StageGap from every other stage on its band and joins a long-row zone through a north / south passage placed
 * EdgeMargin inside both.
 */
export function placePockets(rules: Loose, seed: string, world: Loose, attempt?: number): Loose {
  const L = rules.layout;
  const rng = createRng(seed + '|pockets' + (attempt ? '|' + attempt : ''));
  const log: Loose[] = [];
  const target = L.pocketsMin + Math.floor(rng.next() * (L.pocketsMaxExclusive - L.pocketsMin));
  const m = L.edgeMargin;
  const longRows = world.rows.filter((r: Loose) => r.kind === 'long');
  log.push({ step: 'pockets', message: 'Pocket target: ' + target + ' (seeded integer in [' + L.pocketsMin + ', ' + L.pocketsMaxExclusive + ')), up to ' + L.pocketAttempts + ' attempts', refs: [] });
  const pockets: Loose[] = [];
  if (!longRows.length) {
    log.push({ step: 'pockets', message: 'No long rows — no overhang for pockets', refs: [], level: 'warn' });
    return { pockets, log, target };
  }
  /** Free intervals on a band: the complement of every stage on it, widened by the stage gap. */
  const freeOn = (band: number): Loose[] => {
    const taken = world.zones
      .filter((z: Loose) => (z.role === 'pocket' ? z.band === band : z.row === band))
      .map((z: Loose) => [z.x0 - L.stageGap, z.x1 + L.stageGap])
      .sort((a: Loose, b: Loose) => a[0] - b[0]);
    const out: Loose[] = [];
    let cur = -1e6;
    for (const t of taken) {
      if (t[0] > cur) out.push([cur, t[0]]);
      cur = Math.max(cur, t[1]);
    }
    out.push([cur, 1e6]);
    return out;
  };
  for (let a = 0; a < L.pocketAttempts && pockets.length < target; a++) {
    const row = longRows[Math.floor(rng.next() * longRows.length)];
    const up = rng.next() < 0.5;
    const band = row.index + (up ? 1 : -1);
    const where = (up ? 'above' : 'below') + ' row ' + row.index;
    if (band < 0 || band >= L.rowCount) {
      log.push({ step: 'pockets', message: 'Attempt ' + (a + 1) + ': ' + where + ' — rejected: no row band there', refs: [row.clusterId] });
      continue;
    }
    // pockets hang off the main stage's route zones (never off a dead end or another pocket) into the overhang
    const rowZones = world.zones.filter((z: Loose) => z.row === row.index && z.onSpine);
    const options: Loose[] = [];
    for (const z of rowZones) {
      for (const f of freeOn(band)) {
        const lo = Math.max(z.x0 + m, f[0] + m);
        const hi = Math.min(z.x1 - m, f[1] - m);
        if (hi >= lo && Math.min(f[1], 1e5) - Math.max(f[0], -1e5) >= L.zoneMinWidth) options.push({ z, f, lo, hi });
      }
    }
    if (!options.length) {
      log.push({ step: 'pockets', message: 'Attempt ' + (a + 1) + ': ' + where + ' — rejected: no overhang there keeps the ' + L.stageGap + ' u stage gap', refs: [row.clusterId] });
      continue;
    }
    const op = options[Math.floor(rng.next() * options.length)];
    const px = op.lo + rng.next() * (op.hi - op.lo);
    const room = Math.min(op.f[1], px + 1e5) - Math.max(op.f[0], px - 1e5);
    const w = round2(L.zoneMinWidth + (Math.min(L.zoneMaxWidth, room) - L.zoneMinWidth) * rng.next());
    const x0lo = Math.max(op.f[0], px - w + m);
    const x0hi = Math.min(op.f[1] - w, px - m);
    if (x0hi < x0lo) {
      log.push({ step: 'pockets', message: 'Attempt ' + (a + 1) + ': ' + where + ' — rejected: a ' + w.toFixed(1) + ' u pocket does not fit the overhang over ' + op.z.id, refs: [op.z.id] });
      continue;
    }
    const x0 = round2(x0lo + rng.next() * (x0hi - x0lo));
    const x1 = round2(x0 + w);
    const pitch = L.stageDepth + L.rowSpacing;
    const id = 'pk' + pockets.length;
    const pocket: Loose = {
      id, row: row.index, band, index: -1, x0, x1, width: w, z0: band * pitch, z1: band * pitch + L.stageDepth, role: 'pocket', clusterId: 'pocket_' + pockets.length,
      onSpine: false, attachedTo: op.z.id, content: [],
    };
    pockets.push(pocket);
    world.zones.push(pocket);
    world.edges.push({ id: 'p_' + op.z.id + '_' + id, type: 'passage', from: op.z.id, to: id, x: round2(px), direction: up ? 'north' : 'south', branch: true });
    log.push({ step: 'pockets', message: 'Attempt ' + (a + 1) + ': ' + w.toFixed(1) + ' u pocket ' + (up ? 'above' : 'below') + ' ' + op.z.id + ' — placed on band ' + band + ' (' + x0.toFixed(1) + '…' + x1.toFixed(1) + ') in the overhang, passage ' + (up ? 'north' : 'south') + ' at x ' + px.toFixed(1), refs: [id, op.z.id] });
  }
  if (pockets.length < target) log.push({ step: 'pockets', message: 'Placed ' + pockets.length + ' of ' + target + ' pockets after ' + L.pocketAttempts + ' attempts', refs: [], level: 'warn' });
  return { pockets, log, target };
}

/**
 * The town roll with its reasons — replays townModel.rollTown's random sequence exactly (same results) and records
 * each decision: optional buildings (roll vs chance) and NPC slots (presence roll, weighted place).
 */
export function explainTownRoll(town: Loose, seed: unknown): Loose {
  const str = String(seed) + '|' + town.id;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let a = h || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const buildings: Loose[] = [];
  for (const b of town.buildings || []) {
    if (b.required) {
      buildings.push({ id: b.id, type: b.type, label: b.label || b.type, required: true, present: true });
      continue;
    }
    const chance = typeof b.chance === 'number' ? b.chance : 50;
    const roll = next() * 100;
    buildings.push({ id: b.id, type: b.type, label: b.label || b.type, required: false, chance, roll: Math.round(roll * 10) / 10, present: roll < chance });
  }
  const npcs: Loose[] = [];
  for (const slot of townNpcPlan(town)) {
    const entry: Loose = { slot: slot.id, group: slot.group, npcId: slot.npcId, required: slot.required, chance: slot.chance, places: slot.places.map((p: Loose) => ({ id: p.id, label: p.label, weight: p.weight, share: p.share })) };
    if (!slot.required) {
      const roll = next() * 100;
      entry.presenceRoll = Math.round(roll * 10) / 10;
      if (roll >= slot.chance) {
        entry.present = false;
        npcs.push(entry);
        continue;
      }
    }
    entry.present = true;
    const total = slot.places.reduce((t: number, q: Loose) => t + q.weight, 0);
    const r0 = next() * total;
    let r = r0;
    let place = slot.places[slot.places.length - 1];
    for (const q of slot.places) {
      r -= q.weight;
      if (r < 0) {
        place = q;
        break;
      }
    }
    entry.placeRoll = Math.round((r0 / Math.max(1e-9, total)) * 1000) / 1000;
    entry.spotId = place.id;
    npcs.push(entry);
  }
  return { buildings, npcs };
}

/**
 * A town gate's 2D town: the rolled layout (optional buildings and NPC places resolved, props rolled) and mirrored
 * when the mirror roll says so. `resolved` is the layout the game instantiates.
 */
export function resolveWorldTown(layout: Loose, defs: Loose, seed: string, opts: Loose): Loose {
  const o = opts || {};
  const explain = explainTownRoll(layout, seed);
  const roll = rollTown(layout, seed);
  const mrng = createRng(seed + '|mirror');
  const mirrorRoll = mrng.next();
  const canMirror = layout.canBeMirrored !== false;
  const mirrored = canMirror && mirrorRoll < (typeof o.mirrorChance === 'number' ? o.mirrorChance : 0.5);
  const t = JSON.parse(JSON.stringify(layout));
  t.buildings = (t.buildings || []).filter((b: Loose) => roll.buildings.indexOf(b.id) >= 0);
  const chosenSpots: Loose = {};
  for (const n of roll.npcs) chosenSpots[n.spotId] = n.npcId || true;
  t.spots = (t.spots || []).filter((s: Loose) => s.kind !== 'npc' || chosenSpots[s.id]);
  let props: Loose = null;
  if (Array.isArray(t.props)) {
    const present = o.rollProps === false ? t.props.map((p: Loose) => p.id) : rollTownProps(layout, seed);
    props = (layout.props || []).map((p: Loose) => ({ id: p.id, placeableId: p.placeableId, required: p.required !== false && p.chance === undefined, chance: p.chance, present: present.indexOf(p.id) >= 0 }));
    t.props = t.props.filter((p: Loose) => present.indexOf(p.id) >= 0);
  }
  const resolved = mirrored ? mirrorTown(t, defs) : t;
  return { explain, roll, mirrorRoll: Math.round(mirrorRoll * 1000) / 1000, canMirror, mirrored, props, resolved };
}

/**
 * VerifyProgression: walk from Start, collect every key item in reached rooms, unlock matching obstacles, repeat to a
 * fixed point. Returns { ok, iterations: [{ reached, keys, unlocked }], unreachable, reachedOrder }.
 */
export function verifyWorldProgression(zones: Loose[], edges: Loose[], startId: string, maxIterations: number): Loose {
  const adj: Loose = {};
  for (const z of zones) adj[z.id] = [];
  for (const e of edges) {
    if (!adj[e.from] || !adj[e.to]) continue;
    adj[e.from].push(e);
    adj[e.to].push(e);
  }
  const keysIn: Loose = {};
  for (const z of zones) for (const c of z.content || []) if (c.kind === 'key') (keysIn[z.id] = keysIn[z.id] || []).push(c.keyTag);
  const reached: Loose = {};
  const keys: Loose = {};
  const unlocked: Loose = {};
  const iterations: Loose[] = [];
  const order: string[] = [];
  for (let it = 0; it < Math.max(1, maxIterations); it++) {
    const newRooms: string[] = [];
    const newUnlocks: string[] = [];
    const queue: string[] = [];
    if (!reached[startId]) {
      reached[startId] = true;
      newRooms.push(startId);
      order.push(startId);
    }
    for (const id of Object.keys(reached)) queue.push(id);
    for (let qi = 0; qi < queue.length; qi++) {
      const id = queue[qi] as string;
      for (const e of adj[id] || []) {
        const other = e.from === id ? e.to : e.from;
        if (reached[other]) continue;
        if (e.obstacle && !keys[e.obstacle.keyTag]) continue;
        if (e.obstacle && !unlocked[e.id]) {
          unlocked[e.id] = true;
          newUnlocks.push(e.id);
        }
        reached[other] = true;
        newRooms.push(other);
        order.push(other);
        queue.push(other);
      }
    }
    const newKeys: string[] = [];
    for (const id of Object.keys(reached)) for (const k of keysIn[id] || []) if (!keys[k]) {
      keys[k] = true;
      newKeys.push(k);
    }
    iterations.push({ reached: newRooms, keys: newKeys, unlocked: newUnlocks });
    if (!newKeys.length) break;
  }
  const unreachable = zones.filter((z) => !reached[z.id]).map((z) => z.id);
  return { ok: unreachable.length === 0, iterations, unreachable, reachedOrder: order, keys: Object.keys(keys) };
}

/**
 * Generates a world. `input` (from worldStore.buildInputs): { biomes, activeBiomeCount, keyItems, towns, townLayouts,
 * defs, stages, monuments, placeables }. `opts.resolveStage(stage, seed, mirror)` may add a resolution summary
 * (variation / NPCs / foliage) for each authored cluster.
 */
export function generateWorld(input: Loose, rulesIn: Loose, seedIn: unknown, opts?: Loose): Loose {
  const o = opts || {};
  const rules = resolveWorldRules(rulesIn);
  const seed = String(seedIn === undefined || seedIn === null || seedIn === '' ? 'LOOP_1' : seedIn);
  const L = rules.layout;
  const trace: WorldTraceEntry[] = [];
  const T = (step: string, message: string, refs?: string[], level?: 'info' | 'warn' | 'error', data?: Loose) => {
    const e: WorldTraceEntry = { step, message, refs: refs || [] };
    if (level && level !== 'info') e.level = level;
    if (data !== undefined) e.data = data;
    trace.push(e);
  };
  const ruleProblems = validateWorldRules(rules);
  for (const p of ruleProblems) T('rules', p.path + ': ' + p.message, [], 'error');
  T('input', 'Seed "' + seed + '" · ' + (input.biomes || []).length + ' campaign biomes · ' + (input.townLayouts || []).length + ' town layouts · ' + (input.stages || []).length + ' authored stages · ' + (input.keyItems || []).length + ' key items');

  // ---------------------------------------------------------------- Pass 1: layout (re-rolled into the target area)
  let best: Loose = null;
  let bestDist = Infinity;
  const tries = Math.max(1, L.layoutAttempts);
  for (let a = 0; a < tries; a++) {
    const lay = layoutWorld(rules, seed, a);
    const pkA = placePockets(rules, seed, lay, a);
    let areaA = 0;
    for (const z of lay.zones) areaA += z.width * L.stageDepth;
    lay.area = round2(areaA);
    lay.pk = pkA;
    const dist = lay.area < L.targetArea[0] ? L.targetArea[0] - lay.area : lay.area > L.targetArea[1] ? lay.area - L.targetArea[1] : 0;
    // a layout must land in the target area; among those, prefer one that reached its pocket target
    const score = dist + (pkA.pockets.length < pkA.target ? 0.5 : 0);
    if (score < bestDist) {
      best = lay;
      bestDist = score;
      best.attempt = a;
    }
    if (score === 0) break;
    T('layout', 'Layout attempt ' + (a + 1) + ': ' + (dist > 0 ? 'walkable area ' + Math.round(lay.area) + ' u² is outside ' + L.targetArea[0] + '–' + L.targetArea[1] : 'only ' + pkA.pockets.length + ' of ' + pkA.target + ' pockets fit') + ' — re-rolled', []);
  }
  const world: Loose = best;
  const pk = world.pk;
  delete world.pk;
  for (const e of world.log) trace.push(e);
  delete world.log;
  for (const e of pk.log) trace.push(e);
  if (bestDist >= 1) T('layout', 'No layout landed in the target area after ' + tries + ' attempts; kept the closest (' + Math.round(world.area) + ' u²)', [], 'warn');
  else if (bestDist > 0) T('layout', 'No layout reached the pocket target after ' + tries + ' attempts; kept attempt ' + (world.attempt + 1) + ' (' + Math.round(world.area) + ' u², ' + pk.pockets.length + ' pocket' + (pk.pockets.length === 1 ? '' : 's') + ')', [], 'warn');
  else T('layout', 'Layout attempt ' + (world.attempt + 1) + ' accepted: ' + Math.round(world.area) + ' u² walkable incl. ' + pk.pockets.length + ' pocket' + (pk.pockets.length === 1 ? '' : 's') + ' (target ' + L.targetArea[0] + '–' + L.targetArea[1] + ')');
  const zoneById: Loose = {};
  for (const z of world.zones) zoneById[z.id] = z;

  // ---------------------------------------------------------------- Pass 2a: biomes along the spine
  const brng = createRng(seed + '|biomes');
  const campaignBiomes = (input.biomes || []).slice();
  const wanted = rules.biomes.activeCount > 0 ? rules.biomes.activeCount : input.activeBiomeCount || 3;
  const activeCount = Math.max(1, Math.min(campaignBiomes.length || 1, wanted));
  const ordered = rules.biomes.order === 'fixed' ? campaignBiomes : shuffled(campaignBiomes, brng);
  const active = ordered.slice(0, activeCount);
  const spine: string[] = world.spine;
  T('biomes', 'Active biomes (' + activeCount + ', ' + (rules.biomes.activeCount > 0 ? 'rules' : 'campaign manifest') + '), Start → Boss: ' + active.map((b: Loose) => b.name || b.id).join(' → '), active.map((b: Loose) => 'biome:' + b.id));
  spine.forEach((id, i) => {
    const b = active[Math.min(active.length - 1, Math.floor((i * active.length) / spine.length))];
    zoneById[id].biomeId = b ? b.id : '';
    zoneById[id].spineIndex = i;
  });
  for (let bi = 0; bi < active.length; bi++) {
    const seg = spine.filter((id) => zoneById[id].biomeId === active[bi].id);
    if (seg.length) T('biomes', (active[bi].name || active[bi].id) + ' covers spine zones ' + (zoneById[seg[0] as string].spineIndex + 1) + '–' + (zoneById[seg[seg.length - 1] as string].spineIndex + 1), seg.concat(['biome:' + active[bi].id]));
  }
  for (const z of world.zones) if (!z.onSpine) z.biomeId = zoneById[z.attachedTo] ? zoneById[z.attachedTo].biomeId : active[0] ? active[0].id : '';

  // ---------------------------------------------------------------- Pass 2b: clusters
  const clusters: Loose[] = [];
  for (const r of world.rows) clusters.push({ id: r.clusterId, kind: 'row', row: r.index, zones: world.zones.filter((z: Loose) => z.clusterId === r.clusterId).map((z: Loose) => z.id) });
  for (const p of pk.pockets) clusters.push({ id: p.clusterId, kind: 'pocket', row: p.band, attachedTo: p.attachedTo, zones: [p.id] });
  const clusterById: Loose = {};
  for (const c of clusters) {
    clusterById[c.id] = c;
    const counts: Loose = {};
    for (const zid of c.zones) counts[zoneById[zid].biomeId] = (counts[zoneById[zid].biomeId] || 0) + zoneById[zid].width;
    c.biomeId = Object.keys(counts).sort((x, y) => counts[y] - counts[x])[0] || '';
    const zs = c.zones.map((id: string) => zoneById[id]);
    c.bounds = { x0: Math.min(...zs.map((z: Loose) => z.x0)), x1: Math.max(...zs.map((z: Loose) => z.x1)), z0: zs[0].z0, z1: zs[0].z1 };
  }
  const startZone = zoneById[spine[0] as string];
  const bossZone = zoneById[spine[spine.length - 1] as string];
  startZone.role = 'start';
  startZone.content.push({ kind: 'start', label: 'Start room' });
  bossZone.role = 'boss';
  bossZone.content.push({ kind: 'boss', label: 'Boss room' });
  const startCluster = startZone.clusterId;
  const bossCluster = bossZone.clusterId;
  clusterById[startCluster].start = true;
  clusterById[bossCluster].boss = true;
  T('anchors', 'Start room: ' + startZone.id + ' (first zone of row 0); Boss room: ' + bossZone.id + ' (last zone of row ' + (L.rowCount - 1) + ', ' + bossZone.width + ' u)', [startZone.id, bossZone.id]);
  T('clusters', clusters.length + ' stage clusters: ' + world.rows.length + ' terrace rows + ' + pk.pockets.length + ' side pocket' + (pk.pockets.length === 1 ? '' : 's'), clusters.map((c) => c.id));

  // ---------------------------------------------------------------- Pass 2c: town gates and their 2D towns
  const gates = Array.isArray(rules.towns.gates) ? rules.towns.gates : [];
  const used: Loose = {};
  const towns: Loose[] = [];
  const usedTownRecords: Loose = {};
  const layouts = (input.townLayouts || []).filter((t: Loose) => !rules.towns.requireProduction || t.status === 'production');
  if (rules.towns.requireProduction && layouts.length < (input.townLayouts || []).length) T('towns', ((input.townLayouts || []).length - layouts.length) + ' draft town layout(s) skipped (only production layouts)', [], 'warn');
  gates.forEach((g: Loose, gi: number) => {
    const target = Math.round(g.at * (spine.length - 1));
    let idx = target;
    const free = (i: number) => i >= 0 && i < spine.length - 1 && !used[spine[i] as string];
    if (!free(idx)) {
      let k = 1;
      while (!free(idx - k) && !free(idx + k) && k < spine.length) k++;
      idx = free(idx - k) ? idx - k : idx + k;
    }
    const zone = zoneById[spine[idx] as string];
    if (!zone) {
      T('towns', 'No free route zone for the ' + g.role + ' town', [], 'error');
      return;
    }
    used[zone.id] = true;
    const grng = createRng(seed + '|gate|' + g.role);
    const gx = round2(zone.x0 + L.edgeMargin + grng.next() * Math.max(0, zone.width - 2 * L.edgeMargin));
    // town record: same biome first, else any unused
    const records = input.towns || [];
    let rec = records.find((t: Loose) => t.biomeId === zone.biomeId && !usedTownRecords[t.id]);
    let recWhy = 'same biome (' + zone.biomeId + ')';
    if (!rec) {
      rec = records.find((t: Loose) => !usedTownRecords[t.id]);
      recWhy = 'no unused ' + zone.biomeId + ' town — first unused town';
    }
    if (!rec) {
      rec = records[gi % Math.max(1, records.length)];
      recWhy = 'every town is used — reused';
    }
    if (rec) usedTownRecords[rec.id] = true;
    // layout: townId, layout id, biome
    let layout: Loose = null;
    let how = '';
    for (const m of rules.towns.match || []) {
      if (layout || !rec) break;
      if (m === 'townId') layout = layouts.find((t: Loose) => t.townId === rec.id);
      else if (m === 'layoutId') layout = layouts.find((t: Loose) => t.id === rec.id);
      else if (m === 'biomeId') layout = layouts.find((t: Loose) => t.biomeId === (rec.biomeId || zone.biomeId));
      if (layout) how = m;
    }
    const id = 'town_' + g.role;
    const entry: Loose = {
      id, role: g.role, state: g.state || 'active', zoneId: zone.id, clusterId: zone.clusterId, gateX: gx, biomeId: zone.biomeId,
      townId: rec ? rec.id : null, townName: rec ? rec.name : null, recordWhy: recWhy, layoutId: layout ? layout.id : null, matchedBy: how || null,
      seed: seed + '|town|' + g.role,
    };
    zone.content.push({ kind: 'town', townGateId: id, label: (rec ? rec.name : 'Town') + ' gate', x: gx, state: entry.state });
    clusterById[zone.clusterId].town = true;
    T('towns', g.role + ' town gate in ' + zone.id + ' (spine ' + (idx + 1) + '/' + spine.length + ', target ' + (target + 1) + ') at x ' + gx.toFixed(1) + ' on the back wall', [id, zone.id]);
    T('towns', id + ': town ' + (rec ? rec.name + ' (' + rec.id + ')' : 'none') + ' — ' + recWhy, [id].concat(rec ? ['town:' + rec.id] : []));
    if (!layout) {
      T('towns', id + ': no 2D town layout matched ' + (rec ? rec.id : '') + ' by ' + (rules.towns.match || []).join(' / '), [id], 'error');
    } else {
      const res = resolveWorldTown(layout, input.defs, entry.seed, { mirrorChance: rules.towns.mirrorChance, rollProps: rules.towns.rollProps });
      entry.roll = res.explain;
      entry.mirrored = res.mirrored;
      entry.mirrorRoll = res.mirrorRoll;
      entry.canMirror = res.canMirror;
      entry.props = res.props;
      entry.resolved = res.resolved;
      const opt = res.explain.buildings.filter((b: Loose) => !b.required);
      T('towns', id + ': layout ' + layout.id + ' matched by ' + how + '; seed "' + entry.seed + '"; ' + opt.filter((b: Loose) => b.present).length + ' of ' + opt.length + ' optional buildings, ' + res.explain.npcs.filter((n: Loose) => n.present).length + ' NPC slot(s) filled; ' + (res.mirrored ? 'mirrored (roll ' + res.mirrorRoll + ' < ' + rules.towns.mirrorChance + ')' : res.canMirror ? 'not mirrored (roll ' + res.mirrorRoll + ')' : 'cannot be mirrored'), [id, 'layout:' + layout.id]);
    }
    towns.push(entry);
  });

  // ---------------------------------------------------------------- Pass 2d: authored monuments and area stages
  const A = rules.authored;
  const monumentRecords: Loose = {};
  for (const m of input.monuments || []) monumentRecords[m.id] = m;
  const stagesOk = (input.stages || []).filter((s: Loose) => (A.kinds || ['area']).indexOf(s.kind || 'area') >= 0 && (!A.requireProduction || s.status === 'production'));
  const skipped = (input.stages || []).length - stagesOk.length;
  if (skipped) T('authored', skipped + ' stage(s) not eligible (kind not in ' + (A.kinds || []).join(', ') + (A.requireProduction ? ' or not production' : '') + ')', []);
  const arng = createRng(seed + '|authored');
  const monuments = shuffled(stagesOk.filter((s: Loose) => s.isMonument), arng);
  const regular = shuffled(stagesOk.filter((s: Loose) => !s.isMonument), arng);
  const priority = Array.isArray(A.priority) ? A.priority : ['pocket', 'row'];
  const eligible: Loose[] = [];
  for (const kind of priority) {
    const list = clusters.filter((c) => c.kind === kind).sort((a, b) => a.row - b.row);
    for (const c of list) {
      if (c.start || c.boss) {
        T('authored', c.id + ' is the ' + (c.start ? 'Start' : 'Boss') + ' cluster — stays procedural', [c.id]);
        continue;
      }
      if (A.avoidTownClusters && c.town) {
        T('authored', c.id + ' holds a town gate — stays procedural (rule: keep town clusters procedural)', [c.id]);
        continue;
      }
      eligible.push(c);
    }
  }
  const usedStages: Loose = {};
  let monumentCount = 0;
  const assign = (c: Loose, stage: Loose, why: string) => {
    usedStages[stage.id] = true;
    const cseed = seed + '|cluster|' + c.id;
    const mrng = createRng(cseed + '|mirror');
    const mirrorRoll = mrng.next();
    const canMirror = stage.canBeMirrored !== false;
    const mirror = canMirror && mirrorRoll < A.mirrorChance;
    const rec = stage.isMonument ? monumentRecords[stage.monumentId || stage.id] : null;
    const hasNoEnemies = (stage.hotspotTypes || []).indexOf('no_enemies') >= 0;
    const safe = !!(rec && (rec.isSafeHaven || rec.allowRoamingEnemies === false)) || hasNoEnemies;
    // the player arrives through the portal into this cluster: from below (north portal) → south entrance, etc.
    const arriveFrom = c.kind === 'pocket' && zoneById[c.zones[0]].band < zoneById[c.attachedTo].row ? 'north' : 'south';
    const sides = (stage.entrances || []).map((e: Loose) => (mirror && e.side === 'east' ? 'west' : mirror && e.side === 'west' ? 'east' : e.side));
    let entry = (stage.entrances || [])[sides.indexOf(arriveFrom)];
    let entryWhy = arriveFrom + ' entrance (portal arrives from the ' + arriveFrom + ')';
    if (!entry) {
      entry = (stage.entrances || []).find((e: Loose) => e.required) || (stage.entrances || [])[0];
      entryWhy = 'no ' + arriveFrom + ' entrance — ' + (entry ? (entry.required ? 'first required entrance' : 'first entrance') : 'none');
    }
    const brick = A.brickSize;
    const auth: Loose = {
      stageId: stage.id, name: stage.name, isMonument: !!stage.isMonument, monumentId: stage.isMonument ? stage.monumentId || stage.id : null, biomeId: stage.biomeId,
      why, seed: cseed, mirror, mirrorRoll: Math.round(mirrorRoll * 1000) / 1000, canMirror,
      size: stage.size, bounds: { width: round2(stage.size.width * brick), depth: round2(stage.size.depth * brick) },
      entry: entry ? { id: entry.id, side: entry.side && mirror && (entry.side === 'east' || entry.side === 'west') ? (entry.side === 'east' ? 'west' : 'east') : entry.side, why: entryWhy } : null,
      safe, safeWhy: safe ? (rec && rec.isSafeHaven ? 'monument is a safe haven' : rec && rec.allowRoamingEnemies === false ? 'monument forbids roaming enemies' : 'no_enemies hot spot') : '',
    };
    if (rec && A.rollScenarios && Array.isArray(rec.scenarios) && rec.scenarios.length) {
      const srng = createRng(cseed + '|scenario');
      const roll = srng.next();
      const sc = pickWeighted(rec.scenarios, roll);
      const total = rec.scenarios.reduce((t: number, s: Loose) => t + (Number(s.weight) || 0), 0);
      auth.scenario = { id: sc.id, title: sc.title, kind: sc.kind, weight: sc.weight, share: total ? Math.round((sc.weight / total) * 100) : 0, roll: Math.round(roll * 1000) / 1000, description: sc.description, setsFlags: sc.setsFlags || [], requiredKeyTag: sc.requiredKeyTag || '', npcId: sc.npcId || '' };
      T('scenarios', c.id + ': ' + (rec.displayName || rec.name) + ' scenario "' + sc.title + '" (' + auth.scenario.share + '% by weight, roll ' + auth.scenario.roll + ')', [c.id, 'stage:' + stage.id]);
    }
    if (typeof o.resolveStage === 'function') {
      try {
        auth.resolution = o.resolveStage(stage, cseed, mirror);
      } catch (err) {
        T('authored', c.id + ': resolving ' + stage.id + ' failed: ' + String(err), [c.id], 'warn');
      }
    }
    c.authored = auth;
    if (safe) c.safe = true;
    T('authored', c.id + ' ← ' + (stage.isMonument ? 'monument ' : 'area stage ') + stage.name + ' (' + stage.id + ') — ' + why + '; ' + (mirror ? 'mirrored E↔W (roll ' + auth.mirrorRoll + ')' : canMirror ? 'not mirrored (roll ' + auth.mirrorRoll + ')' : 'cannot be mirrored') + '; island ' + auth.bounds.width + ' × ' + auth.bounds.depth + ' u' + (safe ? '; safe: ' + auth.safeWhy : ''), [c.id, 'stage:' + stage.id].concat(c.zones));
  };
  for (const c of eligible) {
    if (monumentCount >= A.maxMonuments) break;
    const free = monuments.filter((s: Loose) => !usedStages[s.id]);
    if (!free.length) break;
    const match = free.find((s: Loose) => s.biomeId === c.biomeId);
    assign(c, match || free[0], match ? 'monument biome matches the cluster (' + c.biomeId + ')' : 'no unused ' + c.biomeId + ' monument — fallback to any unused monument');
    monumentCount++;
  }
  T('authored', monumentCount + ' monument(s) placed (max ' + A.maxMonuments + ', ' + monuments.length + ' eligible, ' + eligible.length + ' eligible cluster(s))', []);
  for (const c of eligible) {
    if (c.authored) continue;
    const free = regular.filter((s: Loose) => !usedStages[s.id]);
    if (!free.length) break;
    const match = free.find((s: Loose) => s.biomeId === c.biomeId);
    assign(c, match || free[0], match ? 'area stage biome matches the cluster (' + c.biomeId + ')' : 'no unused ' + c.biomeId + ' area stage — fallback');
  }
  for (const c of eligible) if (!c.authored) T('authored', c.id + ' stays procedural (no authored stage left)', [c.id]);

  // ---------------------------------------------------------------- Pass 2e: static combat zones
  const crng = createRng(seed + '|combat');
  const combat: string[] = [];
  for (const cz of rules.anchors.combatZones || []) {
    const ok = (z: Loose) => z.onSpine && z.role === 'route' && !used[z.id] && combat.indexOf(z.id) < 0 && !clusterById[z.clusterId].safe && !z.content.some((c: Loose) => c.kind === 'town');
    const inRange = spine.map((id) => zoneById[id]).filter((z: Loose) => ok(z) && z.spineIndex / Math.max(1, spine.length - 1) >= cz.from && z.spineIndex / Math.max(1, spine.length - 1) <= cz.to);
    let pool = inRange;
    let why = 'in its ' + Math.round(cz.from * 100) + '–' + Math.round(cz.to * 100) + '% of the spine';
    if (!pool.length) {
      pool = spine.map((id) => zoneById[id]).filter(ok);
      why = 'nothing free in ' + Math.round(cz.from * 100) + '–' + Math.round(cz.to * 100) + '% — any free route zone';
    }
    const z = pool[Math.floor(crng.next() * pool.length)];
    if (!z) {
      T('combat', 'No zone for the ' + cz.id + ' static combat', [], 'warn');
      continue;
    }
    combat.push(z.id);
    z.content.push({ kind: 'combat', label: 'Standing enemy (' + cz.id + ')', slot: cz.id });
    T('combat', cz.id + ' static combat zone: ' + z.id + ' — ' + why + (clusterById[z.clusterId].authored ? ' (inside ' + clusterById[z.clusterId].authored.name + ')' : ''), [z.id]);
  }

  // ---------------------------------------------------------------- Pass 2e½: NPCs (town rules, stage rules, scenarios)
  const npcs = placeWorldNpcs(input, seed, towns, clusters, zoneById, T);

  // ---------------------------------------------------------------- Pass 2f: branch content (keys, treasure, field)
  const krng = createRng(seed + '|content');
  const branches = world.zones.filter((z: Loose) => z.role === 'dead_end' || z.role === 'pocket').sort((a: Loose, b: Loose) => zoneById[a.attachedTo].spineIndex - zoneById[b.attachedTo].spineIndex);
  const keyItems = shuffled(input.keyItems || [], krng);
  const items: Loose[] = [];
  const branchPool = shuffled(branches, krng);
  keyItems.forEach((k: Loose, i: number) => {
    let room = branchPool[i];
    let why = 'branch room';
    if (!room) {
      const route = spine.map((id) => zoneById[id]).filter((z: Loose) => z.role === 'route' && !z.content.some((c: Loose) => c.kind === 'key'));
      room = route[Math.floor(krng.next() * route.length)];
      why = 'more key items than branch rooms — on the route';
    }
    if (!room) return;
    room.content.push({ kind: 'key', itemId: k.id, keyTag: k.keyTag, label: k.name + ' (' + k.keyTag + ')' });
    if (room.role !== 'route') room.branchContent = 'treasure';
    items.push({ itemId: k.id, name: k.name, keyTag: k.keyTag, zoneId: room.id });
    T('content', k.name + ' (key tag ' + k.keyTag + ') → ' + room.id + ' (' + why + ')', [room.id, 'item:' + k.id]);
  });
  for (const b of branches) {
    if (b.branchContent) continue;
    const roll = krng.next();
    b.branchContent = roll < rules.content.treasureChance ? 'treasure' : 'field';
    b.content.push({ kind: b.branchContent, label: b.branchContent === 'treasure' ? 'Treasure (reward)' : 'Field' });
    T('content', b.id + ' (' + (b.role === 'pocket' ? 'side pocket' : 'dead end') + ') → ' + b.branchContent + ' (roll ' + roll.toFixed(2) + ' vs ' + rules.content.treasureChance + ')', [b.id]);
  }
  for (const b of branches) if (b.branchContent === 'treasure' && !b.content.some((c: Loose) => c.kind === 'treasure')) b.content.push({ kind: 'treasure', label: 'Treasure (key item)' });

  // ---------------------------------------------------------------- Pass 2g: key-gated obstacles on branch entrances
  const orng = createRng(seed + '|obstacles');
  const branchEdges = shuffled(world.edges.filter((e: Loose) => e.branch), orng);
  const obstacles: Loose[] = [];
  const obstacleVisual = (tag: string) => {
    const list = (input.placeables || []).filter((p: Loose) => p && p.interaction && p.interaction.kind === 'obstacle' && p.interaction.params && p.interaction.params.requiredKeyTag === tag);
    const prod = list.find((p: Loose) => p.status === 'production');
    return prod || list[0] || null;
  };
  for (const e of branchEdges) {
    const roll = orng.next();
    const branchRoom = zoneById[e.to];
    if (roll >= rules.content.obstacleChance) {
      T('obstacles', e.id + ' into ' + branchRoom.id + ': left open (roll ' + roll.toFixed(2) + ' ≥ ' + rules.content.obstacleChance + ')', [e.id, branchRoom.id]);
      continue;
    }
    const tags = shuffled(items.map((i: Loose) => i), orng);
    let placed = false;
    const tried: string[] = [];
    for (const it of tags) {
      if (it.zoneId === branchRoom.id) {
        tried.push(it.keyTag + ' (its own key is inside)');
        continue;
      }
      e.obstacle = { keyTag: it.keyTag, itemId: it.itemId };
      const check = verifyWorldProgression(world.zones, world.edges, startZone.id, rules.verification.maxIterations);
      if (check.ok) {
        const vis = obstacleVisual(it.keyTag);
        e.obstacle.placeableId = vis ? vis.id : null;
        obstacles.push({ edgeId: e.id, zoneId: branchRoom.id, keyTag: it.keyTag, itemId: it.itemId, keyZoneId: it.zoneId, placeableId: e.obstacle.placeableId });
        T('obstacles', e.id + ' into ' + branchRoom.id + ': locked with ' + it.keyTag + ' — ' + it.name + ' is obtainable earlier in ' + it.zoneId + (vis ? '; looks like placeable ' + vis.id : '; no obstacle placeable for this key tag yet'), [e.id, branchRoom.id, it.zoneId, 'item:' + it.itemId], vis ? 'info' : 'warn');
        placed = true;
        break;
      }
      tried.push(it.keyTag + ' (would soft-lock: ' + check.unreachable.join(', ') + ')');
      delete e.obstacle;
    }
    if (!placed) T('obstacles', e.id + ' into ' + branchRoom.id + ': wanted a lock, but no key fits — ' + (tried.join('; ') || 'no key items'), [e.id, branchRoom.id]);
  }

  // ---------------------------------------------------------------- portals
  const portals: Loose[] = [];
  for (const e of world.edges) {
    if (e.type !== 'passage') continue;
    const a = zoneById[e.from];
    const b = zoneById[e.to];
    if (a.clusterId === b.clusterId) continue;
    e.portal = true;
    portals.push({ id: 'portal_' + portals.length, edgeId: e.id, fromCluster: a.clusterId, toCluster: b.clusterId, direction: e.direction === 'south' ? 'South' : 'North', x: e.x });
  }
  T('portals', portals.length + ' directional stage portals (passages between clusters)', portals.map((p) => p.edgeId));

  // ---------------------------------------------------------------- VerifyProgression
  const prog = verifyWorldProgression(world.zones, world.edges, startZone.id, rules.verification.maxIterations);
  prog.iterations.forEach((it: Loose, i: number) => {
    T('progression', 'Pass ' + (i + 1) + ': reached ' + it.reached.length + ' room(s)' + (it.unlocked.length ? ', unlocked ' + it.unlocked.join(', ') : '') + (it.keys.length ? ', collected ' + it.keys.join(', ') : ''), it.reached.concat(it.unlocked));
  });
  if (prog.ok) T('progression', 'Every room is reachable (' + world.zones.length + ' rooms, ' + prog.iterations.length + ' pass' + (prog.iterations.length === 1 ? '' : 'es') + ') — no soft-locks');
  else T('progression', 'SOFT-LOCK: unreachable rooms ' + prog.unreachable.join(', '), prog.unreachable, 'error');

  // ---------------------------------------------------------------- bounds & output
  const xs0 = world.zones.map((z: Loose) => z.x0);
  const xs1 = world.zones.map((z: Loose) => z.x1);
  const out: Loose = {
    schemaVersion: 1,
    generatorVersion: WORLD_GENERATOR_VERSION,
    seed,
    rulesHash: hashSeed(JSON.stringify(rules)).toString(36),
    contentHash: worldContentHash(input),
    biomes: active.map((b: Loose) => ({ id: b.id, name: b.name || b.id, color: b.themeColorHex || null })),
    rows: world.rows,
    zones: world.zones,
    edges: world.edges,
    spine,
    clusters,
    portals,
    towns,
    npcs,
    anchors: { start: startZone.id, boss: bossZone.id, combat },
    items,
    obstacles,
    progression: prog,
    stats: {
      walkableArea: world.area,
      layoutAttempt: world.attempt + 1,
      bounds: { x0: Math.min(...xs0), x1: Math.max(...xs1), z0: 0, z1: (L.rowCount - 1) * (L.stageDepth + L.rowSpacing) + L.stageDepth },
      zones: world.zones.length,
      pockets: pk.pockets.length,
      pocketTarget: pk.target,
      deadEnds: world.zones.filter((z: Loose) => z.role === 'dead_end').length,
      monuments: monumentCount,
      areaStages: clusters.filter((c) => c.authored && !c.authored.isMonument).length,
      npcs: npcs.length,
      namedNpcs: npcs.filter((n: Loose) => n.npcId).length,
    },
    trace,
  };
  out.checks = worldChecks(out, rules);
  return out;
}

/**
 * Scatters NPCs over the world by the rules that already exist:
 *  - town layouts: the NPC places the town roll kept (TownRules.RollTown — required / chance / group / weight);
 *  - authored stages: `npc_anchor` hot spots rolled by the Stage Creator's rollNpcs (with their `when` flags);
 *  - monument scenarios that name an NPC (e.g. a rumour-teller) stand at the monument;
 *  - "any NPC" places take the residents of towns that are not in this world (wanderers), else townsfolk.
 */
export function placeWorldNpcs(input: Loose, seed: string, towns: Loose[], clusters: Loose[], zoneById: Loose, T: Loose): Loose[] {
  const out: Loose[] = [];
  const people: Loose = {};
  const homeOf: Loose = {};
  for (const t of input.towns || []) for (const n of t.npcs || []) {
    people[n.id] = n;
    homeOf[n.id] = t.id;
  }
  const nameOf = (id: string | null) => (id && people[id] ? people[id].name : id ? id.replace(/^npc_/, '').replace(/_/g, ' ') : null);
  for (const t of towns) {
    if (!t.resolved || !t.roll) continue;
    for (const n of t.roll.npcs) {
      if (!n.present) continue;
      const spot = (t.resolved.spots || []).find((s: Loose) => s.id === n.spotId) || {};
      out.push({
        id: 'npc_' + t.id + '_' + n.spotId, npcId: n.npcId || null, name: nameOf(n.npcId),
        place: { kind: 'town', townGateId: t.id, zoneId: t.zoneId, spotId: n.spotId, label: spot.label || n.spotId, x: spot.x, y: spot.y },
        rule: n.required ? 'required' : n.chance + '% (rolled ' + n.presenceRoll + ')', group: n.group || null,
      });
    }
  }
  for (const c of clusters) {
    const a = c.authored;
    if (!a) continue;
    for (const n of (a.resolution && a.resolution.npcs) || []) {
      out.push({
        id: 'npc_' + c.id + '_' + n.placeId, npcId: n.npcId || null, name: nameOf(n.npcId),
        place: { kind: 'stage', clusterId: c.id, zoneId: c.zones[0], stageId: a.stageId, anchorId: n.placeId, label: n.label || n.placeId, at: n.at || null },
        when: n.when || null, rule: n.required ? 'required' : n.chance + '%', group: n.group || null,
      });
    }
    const sc = a.scenario;
    if (sc && sc.npcId) {
      out.push({
        id: 'npc_' + c.id + '_scenario', npcId: sc.npcId, name: nameOf(sc.npcId), scenarioId: sc.id,
        place: { kind: 'scenario', clusterId: c.id, zoneId: c.zones[0], stageId: a.stageId, label: 'with the scenario “' + sc.title + '”' },
        rule: 'scenario', group: null,
      });
    }
  }
  // wanderers: residents of towns this world does not have fill the open places (stages first, then towns)
  const present: Loose = {};
  for (const t of towns) if (t.townId) present[t.townId] = true;
  const rng = createRng(seed + '|npcs');
  const wanderers = shuffled(Object.keys(people).filter((id) => !present[homeOf[id]] && !out.some((o) => o.npcId === id)), rng);
  const open = out.filter((o) => !o.npcId && o.place.kind === 'stage').concat(out.filter((o) => !o.npcId && o.place.kind === 'town'));
  for (const o of open) {
    const w = wanderers.shift();
    if (!w) break;
    o.npcId = w;
    o.name = nameOf(w);
    o.wanderer = true;
    T('npcs', people[w].name + ' (home ' + homeOf[w] + ' is not in this world) wanders to ' + o.place.label + ' in ' + (o.place.kind === 'town' ? o.place.townGateId : o.place.clusterId), [o.place.zoneId, 'npc:' + w]);
  }
  for (const o of out) if (!o.npcId) o.name = 'Townsfolk (' + o.place.label + ')';
  for (const o of out) {
    if (o.wanderer) continue;
    T('npcs', (o.npcId ? o.name : 'Any NPC') + ' at ' + o.place.label + ' — ' + (o.place.kind === 'town' ? 'town roll (' + o.rule + ')' : o.place.kind === 'stage' ? 'stage NPC place (' + o.rule + ')' + (o.when ? ' while ' + JSON.stringify(o.when) : '') : 'monument scenario'), [o.place.zoneId].concat(o.place.townGateId ? [o.place.townGateId] : []).concat(o.place.clusterId ? [o.place.clusterId] : []).concat(o.npcId ? ['npc:' + o.npcId] : []));
  }
  return out;
}

/**
 * Hash of the campaign content the generator read (biomes, key items, towns, layouts, stages, monuments, placeables):
 * a saved world records it, so the game can tell whether a seed still builds the same world.
 */
export function worldContentHash(input: Loose): string {
  const i = input || {};
  const pick = { biomes: i.biomes, activeBiomeCount: i.activeBiomeCount, keyItems: i.keyItems, towns: i.towns, townLayouts: i.townLayouts, defs: i.defs, stages: i.stages, monuments: i.monuments, placeables: i.placeables };
  return hashSeed(JSON.stringify(pick)).toString(36);
}

/** Spec checks of a generated world: [{ id, label, ok, detail }]. */
export function worldChecks(world: Loose, rulesIn: Loose): Loose[] {
  const rules = resolveWorldRules(rulesIn);
  const L = rules.layout;
  const checks: Loose[] = [];
  const add = (id: string, label: string, ok: boolean, detail: string) => checks.push({ id, label, ok, detail });
  const s = world.stats;
  add('area', 'Walkable area in ' + L.targetArea[0] + '–' + L.targetArea[1] + ' u²', s.walkableArea >= L.targetArea[0] && s.walkableArea <= L.targetArea[1], Math.round(s.walkableArea) + ' u²');
  add('rows', L.rowCount + ' terrace rows', world.rows.length === L.rowCount, world.rows.length + ' rows');
  add('pockets', 'Side pockets in [' + L.pocketsMin + ', ' + L.pocketsMaxExclusive + ')', s.pockets >= L.pocketsMin && s.pockets < L.pocketsMaxExclusive, s.pockets + ' placed (target ' + s.pocketTarget + ')');
  const boss = world.zones.find((z: Loose) => z.id === world.anchors.boss);
  add('boss', 'Boss zone is ' + L.bossZoneWidth + ' u wide on the last row', !!boss && boss.width === L.bossZoneWidth && boss.row === L.rowCount - 1, boss ? boss.width + ' u on row ' + boss.row : 'missing');
  const widthsOk = world.zones.filter((z: Loose) => z.role !== 'boss').every((z: Loose) => z.width >= L.zoneMinWidth - 1e-9 && z.width <= L.zoneMaxWidth + 1e-9);
  add('widths', 'Zone widths in ' + L.zoneMinWidth + '–' + L.zoneMaxWidth + ' u', widthsOk, widthsOk ? 'all zones' : 'a zone is out of range');
  // stage gap on every band: different clusters keep the gap
  let gapOk = true;
  let gapDetail = 'every band';
  const band = (z: Loose) => (z.role === 'pocket' ? z.band : z.row);
  for (const a of world.zones) for (const b of world.zones) {
    if (a.id >= b.id || a.clusterId === b.clusterId || band(a) !== band(b)) continue;
    if (!worldIntervalsClear(a.x0, a.x1, b.x0, b.x1, L.stageGap)) { gapOk = false; gapDetail = a.id + ' / ' + b.id; }
  }
  add('gap', 'Stages on a row keep the ' + L.stageGap + ' u gap', gapOk, gapDetail);
  let marginOk = true;
  let marginDetail = 'every passage';
  for (const e of world.edges) {
    if (e.type !== 'passage') continue;
    for (const id of [e.from, e.to]) {
      const z = world.zones.find((q: Loose) => q.id === id);
      if (z && (e.x < z.x0 + L.edgeMargin - 1e-6 || e.x > z.x1 - L.edgeMargin + 1e-6)) { marginOk = false; marginDetail = e.id + ' in ' + id; }
    }
  }
  add('margin', 'Passages keep the ' + L.edgeMargin + ' u edge margin', marginOk, marginDetail);
  const gates = rules.towns.gates.length;
  add('towns', gates + ' towns with a 2D layout', world.towns.length === gates && world.towns.every((t: Loose) => t.layoutId), world.towns.filter((t: Loose) => t.layoutId).length + ' / ' + gates);
  const monOnEnds = world.clusters.some((c: Loose) => (c.start || c.boss) && c.authored);
  add('monuments', '≤ ' + rules.authored.maxMonuments + ' monuments, never on Start / Boss', world.stats.monuments <= rules.authored.maxMonuments && !monOnEnds, world.stats.monuments + ' placed');
  add('combat', (rules.anchors.combatZones || []).length + ' static combat zones', world.anchors.combat.length === (rules.anchors.combatZones || []).length, world.anchors.combat.join(', ') || 'none');
  add('biomes', 'Every active biome is on the spine', world.biomes.every((b: Loose) => world.zones.some((z: Loose) => z.onSpine && z.biomeId === b.id)), world.biomes.map((b: Loose) => b.id).join(' → '));
  add('progression', 'Every room reachable (no soft-locks)', !!world.progression.ok, world.progression.ok ? world.zones.length + ' rooms' : 'unreachable: ' + world.progression.unreachable.join(', '));
  return checks;
}

export const WORLD_GEN_FUNCTIONS = [
  worldRuleSpecs, defaultWorldRules, resolveWorldRules, validateWorldRules, worldIntervalsClear, round2, pickWeighted, shuffled,
  layoutWorld, placePockets, explainTownRoll, resolveWorldTown, verifyWorldProgression, placeWorldNpcs, generateWorld, worldContentHash, worldChecks,
] as const;

export function worldGenSource(): string {
  return WORLD_GEN_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
