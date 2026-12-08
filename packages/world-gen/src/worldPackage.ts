import { createRng, hashSeed } from '../../stage-studio/src/stageEngine.ts';
import { resolveWorldRules, WORLD_GENERATOR_VERSION } from './worldGen.ts';
import { playLandmarks, worldCriticalPath } from './worldPlay.ts';

/**
 * The world package — what the game loads (`epoch.world`, format 1).
 *
 * The generator's own JSON (worldGen.ts) explains itself: it carries the trace, the rolls, the spec checks. The
 * package is the engine-facing subset: rooms with world-space bounds, connections (walks, passages, portals, locks),
 * what each cluster's stage is (procedural strip or an authored stage with its seed / mirror / entry / scenario),
 * the built 2D towns, spawns, NPC placements, key items, obstacles, landmarks and the critical / completion paths.
 * Schema: docs/unity-importer/schemas/world-package.schema.json. Hand-off: docs/unity-importer/WORLD_AGENT_INSTRUCTIONS.md.
 *
 * Identity: { seed, rulesHash, contentHash, generator.version } — the same four always build the same world, so a
 * save game only needs to store them (the package can be rebuilt, or cached and checked against them).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

export const WORLD_PACKAGE_FORMAT = 'epoch.world';
export const WORLD_PACKAGE_VERSION = 1;

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Builds the package from a generated world (`ctx` = worldStore.playContext(), for landmarks; optional). */
export function exportWorldPackage(world: Loose, rulesIn: Loose, ctx?: Loose): Loose {
  const w = world || {};
  const rules = resolveWorldRules(rulesIn);
  const zoneById: Loose = {};
  for (const z of w.zones || []) zoneById[z.id] = z;
  const centre = (id: string) => {
    const z = zoneById[id] || { x0: 0, x1: 0, z0: 0, z1: 0 };
    return { roomId: id, x: r2((z.x0 + z.x1) / 2), z: r2((z.z0 + z.z1) / 2) };
  };
  const portalByEdge: Loose = {};
  for (const p of w.portals || []) portalByEdge[p.edgeId] = p;
  const critical = worldCriticalPath(w);
  const completion = worldCriticalPath(w, { all: true });
  const pathOut = (steps: Loose) => (steps ? steps.map((s: Loose) => ({ kind: s.kind, roomId: s.zoneId, actionId: s.actionId, keyTag: s.keyTag || null })) : null);
  return {
    format: WORLD_PACKAGE_FORMAT,
    formatVersion: WORLD_PACKAGE_VERSION,
    generator: { name: 'EpochTools world-gen', version: w.generatorVersion || WORLD_GENERATOR_VERSION },
    seed: w.seed,
    rulesHash: w.rulesHash,
    contentHash: w.contentHash || null,
    units: { length: 'u', brickSize: rules.authored.brickSize, stageDepth: rules.layout.stageDepth, rowSpacing: rules.layout.rowSpacing, axes: 'x east, z north' },
    bounds: w.stats ? w.stats.bounds : null,
    biomes: (w.biomes || []).map((b: Loose) => {
      const spine = (w.spine || []).filter((id: string) => zoneById[id] && zoneById[id].biomeId === b.id).map((id: string) => zoneById[id].spineIndex);
      return { id: b.id, name: b.name, color: b.color || null, spine: spine.length ? [Math.min(...spine), Math.max(...spine)] : null };
    }),
    rooms: (w.zones || []).map((z: Loose) => ({
      id: z.id, role: z.role, row: z.row, band: z.band === undefined ? null : z.band, clusterId: z.clusterId, biomeId: z.biomeId,
      onSpine: !!z.onSpine, spineIndex: z.spineIndex === undefined ? null : z.spineIndex, attachedTo: z.attachedTo || null,
      bounds: { x0: z.x0, x1: z.x1, z0: z.z0, z1: z.z1 },
      content: (z.content || []).map((c: Loose) => c.kind),
    })),
    spine: (w.spine || []).slice(),
    connections: (w.edges || []).map((e: Loose) => ({
      id: e.id, type: e.type, from: e.from, to: e.to, x: e.x === undefined ? null : e.x, direction: e.direction || null, branch: !!e.branch,
      portalId: portalByEdge[e.id] ? portalByEdge[e.id].id : null,
      lock: e.obstacle ? { keyTag: e.obstacle.keyTag, itemId: e.obstacle.itemId, placeableId: e.obstacle.placeableId || null } : null,
    })),
    portals: (w.portals || []).map((p: Loose) => ({ id: p.id, connectionId: p.edgeId, fromCluster: p.fromCluster, toCluster: p.toCluster, direction: p.direction, x: p.x })),
    clusters: (w.clusters || []).map((c: Loose) => {
      const a = c.authored;
      return {
        id: c.id, kind: c.kind, rooms: c.zones.slice(), biomeId: c.biomeId, bounds: c.bounds,
        start: !!c.start, boss: !!c.boss, safe: !!c.safe,
        stage: a
          ? {
              type: 'authored', stageId: a.stageId, isMonument: !!a.isMonument, monumentId: a.monumentId || null, seed: a.seed, mirror: !!a.mirror,
              size: a.size, islandBounds: a.bounds, entry: a.entry ? { id: a.entry.id, side: a.entry.side } : null,
              scenario: a.scenario ? { id: a.scenario.id, title: a.scenario.title, kind: a.scenario.kind, setsFlags: a.scenario.setsFlags || [], requiredKeyTag: a.scenario.requiredKeyTag || null, npcId: a.scenario.npcId || null } : null,
            }
          : { type: 'procedural', seed: w.seed + '|cluster|' + c.id, depth: rules.layout.stageDepth },
      };
    }),
    towns: (w.towns || []).map((t: Loose) => ({
      id: t.id, role: t.role, state: t.state, roomId: t.zoneId, gateX: t.gateX, townId: t.townId || null, layoutId: t.layoutId || null,
      seed: t.seed || null, mirrored: !!t.mirrored, layout: t.resolved || null,
    })),
    spawns: {
      player: centre(w.anchors ? w.anchors.start : ''),
      boss: centre(w.anchors ? w.anchors.boss : ''),
      combat: ((w.anchors && w.anchors.combat) || []).map((id: string, i: number) => Object.assign({ slot: i }, centre(id))),
    },
    npcs: (w.npcs || []).map((n: Loose) => ({
      id: n.id, npcId: n.npcId || null, roomId: n.place.zoneId, kind: n.place.kind, townId: n.place.townGateId || null, spotId: n.place.spotId || null,
      clusterId: n.place.clusterId || null, stageId: n.place.stageId || null, anchorId: n.place.anchorId || null, scenarioId: n.scenarioId || null,
      when: n.when || null, wanderer: !!n.wanderer,
    })),
    items: (w.items || []).map((i: Loose) => ({ itemId: i.itemId, keyTag: i.keyTag, roomId: i.zoneId })),
    obstacles: (w.obstacles || []).map((o: Loose) => ({ connectionId: o.edgeId, roomId: o.zoneId, keyTag: o.keyTag, itemId: o.itemId, keyRoomId: o.keyZoneId, placeableId: o.placeableId || null })),
    landmarks: ctx ? playLandmarks(w, ctx).map((l: Loose) => ({ id: l.id, biomeId: l.biomeId, roomId: l.zoneId, initialState: l.initial })) : [],
    progression: { ok: !!(w.progression && w.progression.ok), criticalPath: pathOut(critical), completionPath: pathOut(completion) },
    checks: (w.checks || []).map((c: Loose) => ({ id: c.id, ok: !!c.ok })),
  };
}

/**
 * Structural and referential checks of a package (what a game-side loader should assert): [{ path, message }].
 * Unique ids; every room / cluster / connection / portal / town reference resolves; bounds are ordered; the spine
 * runs over rooms; spawns stand in rooms; locks name a key item that is in the world.
 */
export function validateWorldPackage(pkg: Loose): Loose[] {
  const out: Loose[] = [];
  const bad = (path: string, message: string) => out.push({ path, message });
  const p = pkg || {};
  if (p.format !== WORLD_PACKAGE_FORMAT) bad('format', 'must be "' + WORLD_PACKAGE_FORMAT + '"');
  if (p.formatVersion !== WORLD_PACKAGE_VERSION) bad('formatVersion', 'must be ' + WORLD_PACKAGE_VERSION);
  if (typeof p.seed !== 'string' || !p.seed) bad('seed', 'missing');
  if (typeof p.rulesHash !== 'string') bad('rulesHash', 'missing');
  if (!p.generator || typeof p.generator.version !== 'number') bad('generator.version', 'missing');
  const ids = (list: Loose[], what: string) => {
    const seen: Loose = {};
    (list || []).forEach((x: Loose, i: number) => {
      if (!x || typeof x.id !== 'string' || !x.id) bad(what + '[' + i + '].id', 'missing');
      else if (seen[x.id]) bad(what + '[' + i + '].id', 'duplicate "' + x.id + '"');
      else seen[x.id] = x;
    });
    return seen;
  };
  for (const k of ['rooms', 'connections', 'clusters', 'portals', 'towns', 'npcs', 'items', 'spine']) if (!Array.isArray(p[k])) bad(k, 'must be a list');
  const rooms = ids(p.rooms, 'rooms');
  const conns = ids(p.connections, 'connections');
  const clusters = ids(p.clusters, 'clusters');
  ids(p.portals, 'portals');
  ids(p.towns, 'towns');
  ids(p.npcs, 'npcs');
  const room = (path: string, id: unknown) => { if (typeof id !== 'string' || !rooms[id]) bad(path, 'unknown room "' + String(id) + '"'); };
  (p.rooms || []).forEach((r: Loose, i: number) => {
    const b = r.bounds || {};
    if (!(b.x0 < b.x1) || !(b.z0 < b.z1)) bad('rooms[' + i + '].bounds', 'x0 < x1 and z0 < z1');
    if (typeof r.clusterId !== 'string' || !clusters[r.clusterId]) bad('rooms[' + i + '].clusterId', 'unknown cluster "' + r.clusterId + '"');
    if (r.attachedTo) room('rooms[' + i + '].attachedTo', r.attachedTo);
  });
  (p.spine || []).forEach((id: string, i: number) => room('spine[' + i + ']', id));
  const itemTags: Loose = {};
  for (const it of p.items || []) itemTags[it.keyTag] = true;
  (p.connections || []).forEach((c: Loose, i: number) => {
    room('connections[' + i + '].from', c.from);
    room('connections[' + i + '].to', c.to);
    if (c.type !== 'walk' && c.type !== 'passage') bad('connections[' + i + '].type', 'walk | passage');
    if (c.lock && !itemTags[c.lock.keyTag]) bad('connections[' + i + '].lock.keyTag', 'no key item with "' + c.lock.keyTag + '" in this world');
  });
  (p.portals || []).forEach((x: Loose, i: number) => {
    if (!conns[x.connectionId]) bad('portals[' + i + '].connectionId', 'unknown connection');
    if (!clusters[x.fromCluster] || !clusters[x.toCluster]) bad('portals[' + i + ']', 'unknown cluster');
  });
  (p.clusters || []).forEach((c: Loose, i: number) => {
    (c.rooms || []).forEach((id: string, j: number) => room('clusters[' + i + '].rooms[' + j + ']', id));
    if (!c.stage || (c.stage.type !== 'authored' && c.stage.type !== 'procedural')) bad('clusters[' + i + '].stage.type', 'authored | procedural');
    else if (c.stage.type === 'authored' && !c.stage.stageId) bad('clusters[' + i + '].stage.stageId', 'missing');
  });
  (p.towns || []).forEach((t: Loose, i: number) => room('towns[' + i + '].roomId', t.roomId));
  (p.npcs || []).forEach((n: Loose, i: number) => room('npcs[' + i + '].roomId', n.roomId));
  (p.items || []).forEach((it: Loose, i: number) => room('items[' + i + '].roomId', it.roomId));
  (p.obstacles || []).forEach((o: Loose, i: number) => {
    if (!conns[o.connectionId]) bad('obstacles[' + i + '].connectionId', 'unknown connection');
    room('obstacles[' + i + '].roomId', o.roomId);
  });
  const s = p.spawns || {};
  if (!s.player) bad('spawns.player', 'missing');
  else room('spawns.player.roomId', s.player.roomId);
  if (!s.boss) bad('spawns.boss', 'missing');
  else room('spawns.boss.roomId', s.boss.roomId);
  return out;
}

/** A short, stable digest of a package (what a port compares to prove it builds the same world). */
export function worldPackageDigest(pkg: Loose): string {
  return hashSeed(JSON.stringify(pkg)).toString(36);
}

/**
 * Random-number vectors a port must reproduce first: FNV-1a (`hashSeed`) of a few stream names and the first values
 * of Mulberry32 (`createRng`) seeded with them.
 */
export function worldRngVectors(seeds: string[]): Loose[] {
  return seeds.map((s) => {
    const rng = createRng(s);
    const first: number[] = [];
    for (let i = 0; i < 5; i++) first.push(rng.next());
    return { seed: s, hash: hashSeed(s), first };
  });
}

export const WORLD_PACKAGE_FUNCTIONS = [exportWorldPackage, validateWorldPackage] as const;
