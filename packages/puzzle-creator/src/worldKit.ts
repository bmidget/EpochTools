import type { PuzzleDefinition } from '../../../shared/src/schemas.ts';
import {
  actionElementRefs,
  applyPuzzleMove,
  atomsToLoadout,
  cellKey,
  gridInfo,
  initialPuzzleState,
  listPuzzleMoves,
  loadoutAtoms,
  parseCell,
  puzzleAtoms,
  puzzlePartOwners,
  puzzleVariant,
  solvePuzzle,
} from './puzzleEngine.ts';

/**
 * World Kit — the translation layer between puzzles and the 3D game world.
 *
 * bakeWorldKit() turns a compiled puzzle into a puzzle-local 3D layout on the locked world grid:
 * areas (owned grid cells with a floor height), objects (prefab ids at cells / positions), traversal links
 * (the only places an area edge can be crossed — edges are gated), interaction spots, the room grid mapping,
 * edge classification (open to the host / visible wall / ledge), anchors, requirements and issues.
 * Every object, link and interaction lists the routes it belongs to, so a generator drops routes by not
 * spawning those things.
 *
 * Frame (same as Stage Studio and the game): 1 unit ≈ 1 m, x right, y up, z away from the fixed front camera.
 * Kit-local origin: x as authored (centred on 0), z = 0 at the front edge, y = 0 at ground level.
 * Cell (c, r) covers x ∈ [c·s, (c+1)·s), z ∈ [r·s, (r+1)·s) for cell size s. Compass: N = +z (away from the
 * camera), S = −z (towards it), E = +x, W = −x.
 *
 * Same shipping rules as puzzleEngine.ts: plain functions, no module state, erasable TypeScript only.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

export function worldDefaults(): Loose {
  return {
    cellSize: 1.2, jumpLevels: 1, playerHeight: 2.432, playerRadius: 0.5, beamHeight: 1.2,
    groundDepthCells: 3, bandDepthCells: 2, exitDepthCells: 3,
  };
}

/** Compass direction → [dc, dr] on the kit grid (N = +z = further from the camera). */
export function kitDirs(): Record<string, number[]> {
  return { N: [0, 1], S: [0, -1], E: [1, 0], W: [-1, 0] };
}

/**
 * Bakes a (compiled) puzzle into a World Kit. opts: { world?, levelHeight?, prefabs?: PrefabDefinition[],
 * animations?: PuzzleAnimationDefinition[] }.
 */
export function bakeWorldKit(puzzle: PuzzleDefinition, opts: Loose): Loose {
  const o = opts || {};
  const p: Loose = puzzle;
  const W = Object.assign({}, worldDefaults(), o.world || {});
  const cs = W.cellSize;
  const lh = (p.layout && p.layout.levelHeight) || o.levelHeight || 1.2;
  const issues: Loose[] = [];
  const issue = function (code: string, message: string, severity: string, ref?: string): void {
    issues.push({ code: code, message: message, severity: severity || 'error', ref: ref || null });
  };
  const round = function (v: number): number { return Math.round(v * 1000) / 1000; };
  const zones: Loose[] = (p.zones || []).filter(function (z: Loose) { return !!z; });
  const zoneById: Record<string, Loose> = {};
  for (const z of zones) zoneById[z.id] = z;
  const elements: Loose[] = (p.elements || []).filter(function (e: Loose) { return !!e; });
  const elById: Record<string, Loose> = {};
  for (const e of elements) elById[e.id] = e;
  const owners = puzzlePartOwners(p);
  const routesOf = function (ids: string[]): string[] | null {
    const out: string[] = [];
    let core = false;
    for (const id of ids) {
      const o2 = owners[id];
      if (!o2 || o2.length === 0) { core = true; continue; }
      for (const s of o2) if (out.indexOf(s) < 0) out.push(s);
    }
    return core || out.length === 0 ? null : out.sort();
  };
  const info = gridInfo(p);
  const colOf = function (x: number): number { return Math.floor(x / cs + 1e-6); };
  const span = function (z: Loose): [number, number] {
    const l = z.layout;
    if (l && typeof l.x === 'number' && typeof l.width === 'number') {
      return [Math.floor((l.x - l.width / 2) / cs + 1e-6), Math.ceil((l.x + l.width / 2) / cs - 1e-6)];
    }
    return [-2, 2];
  };
  const rects: Record<string, Loose> = {};

  // --- 1. the room: its cells map one-to-one onto the kit grid (north row = furthest from the camera)
  let room: Loose = null;
  const roomExits: Loose[] = [];
  if (info && zoneById[info.zone]) {
    const rz = zoneById[info.zone];
    const cx = rz.layout && typeof rz.layout.x === 'number' ? Math.round(rz.layout.x / cs) : 0;
    room = { zone: rz.id, cols: info.cols, rows: info.rows, c0: cx - Math.floor(info.cols / 2), r0: 0 };
    // Doors of the room: moves out of (or into) it that use a room cell, through a wall cell.
    for (const a of p.actions || []) {
      if (!a || !a.to) continue;
      const inside = a.at === rz.id ? a.atCell : a.to === rz.id ? a.toCell : null;
      const other = a.at === rz.id ? a.to : a.to === rz.id ? a.at : null;
      if (!inside || !other || other === rz.id) continue;
      const t = a.target && elById[a.target];
      let wall: Loose = t && t.layout && Array.isArray(t.layout.cell) ? t.layout.cell : null;
      if (!wall) {
        for (const d of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
          const wx = inside[0] + d[0]!, wy = inside[1] + d[1]!;
          if (wx === 0 || wy === 0 || wx === info.cols - 1 || wy === info.rows - 1) { wall = [wx, wy]; break; }
        }
      }
      if (!wall) continue;
      const side = wall[1] === 0 ? 'N' : wall[1] === info.rows - 1 ? 'S' : wall[0] === 0 ? 'W' : wall[0] === info.cols - 1 ? 'E' : null;
      if (!side) { issue('DOOR_NOT_IN_OUTER_WALL', "Door '" + a.id + "' is not in the room's outer wall.", 'error', a.id); continue; }
      roomExits.push({ action: a.id, zone: other, side: side, wall: wall, inside: inside });
    }
    if (roomExits.some(function (x) { return x.side === 'S'; })) room.r0 = W.exitDepthCells;
    room.c1 = room.c0 + room.cols;
    room.r1 = room.r0 + room.rows;
    rects[rz.id] = { c0: room.c0, c1: room.c1, r0: room.r0, r1: room.r1, kind: 'room' };
  }
  const gridToKit = function (gx: number, gy: number): number[] { return [room.c0 + gx, room.r0 + (room.rows - 1 - gy)]; };

  // --- 2. areas behind a room door go outside that wall
  const exitZones: Record<string, Loose[]> = {};
  for (const ex of roomExits) (exitZones[ex.zone] = exitZones[ex.zone] || []).push(ex);
  for (const zid of Object.keys(exitZones)) {
    const z = zoneById[zid];
    if (!z || rects[zid]) continue;
    const exits = exitZones[zid]!;
    const sides = exits.map(function (x) { return x.side; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
    if (sides.length > 1) issue('EXITS_ON_SEVERAL_WALLS', "Area '" + zid + "' is reached through doors in different room walls (" + sides.join(', ') + ') — put them in one wall, or split the area.', 'error', zid);
    const side = sides[0];
    const cells = exits.map(function (x) { return gridToKit(x.wall[0], x.wall[1]); });
    const widthCells = Math.max(3, z.layout && typeof z.layout.width === 'number' ? Math.ceil(z.layout.width / cs) : 4);
    const D = W.exitDepthCells;
    if (side === 'N' || side === 'S') {
      const cMin = Math.min.apply(null, cells.map(function (c) { return c[0]!; })), cMax = Math.max.apply(null, cells.map(function (c) { return c[0]!; }));
      const w = Math.max(widthCells, cMax - cMin + 3);
      const c0 = Math.floor((cMin + cMax) / 2) - Math.floor(w / 2);
      rects[zid] = side === 'N' ? { c0: c0, c1: c0 + w, r0: room.r1, r1: room.r1 + D, kind: 'exit' } : { c0: c0, c1: c0 + w, r0: 0, r1: D, kind: 'exit' };
    } else {
      const rMin = Math.min.apply(null, cells.map(function (c) { return c[1]!; })), rMax = Math.max.apply(null, cells.map(function (c) { return c[1]!; }));
      const r0 = Math.max(room.r0, rMin - 1), r1 = Math.min(room.r1, rMax + 2);
      rects[zid] = side === 'E' ? { c0: room.c1, c1: room.c1 + widthCells, r0: r0, r1: r1, kind: 'exit' } : { c0: room.c0 - widthCells, c1: room.c0, r0: r0, r1: r1, kind: 'exit' };
    }
  }

  // --- 3. raised areas: depth bands behind the ground, one band per height
  const explicit = function (z: Loose): Loose {
    const l = z.layout || {};
    if (typeof l.z !== 'number' || typeof l.depth !== 'number') return null;
    const s = span(z);
    return { c0: s[0], c1: s[1], r0: Math.max(0, Math.floor((l.z - l.depth / 2) / cs + 1e-6)), r1: Math.ceil((l.z + l.depth / 2) / cs - 1e-6), kind: z.elevation > 0 ? 'raised' : 'ground' };
  };
  const base = W.groundDepthCells;
  const raised = zones.filter(function (z) { return !rects[z.id] && z.elevation > 0; });
  const levels = raised.map(function (z) { return z.elevation; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return a - b; });
  for (const z of raised) {
    const ex = explicit(z);
    if (ex) { rects[z.id] = ex; continue; }
    const s = span(z);
    const band = levels.indexOf(z.elevation);
    const r0 = base + band * W.bandDepthCells;
    rects[z.id] = { c0: s[0], c1: s[1], r0: r0, r1: r0 + W.bandDepthCells, kind: 'raised' };
  }
  // --- 4. ground areas reach back under the raised bands (raised cells take precedence)
  for (const z of zones) {
    if (rects[z.id]) continue;
    const ex = explicit(z);
    if (ex) { rects[z.id] = ex; continue; }
    const s = span(z);
    let back = W.groundDepthCells;
    for (const r of raised) {
      const rr = rects[r.id];
      if (rr && rr.c0 < s[1] && rr.c1 > s[0]) back = Math.max(back, rr.r0);
    }
    rects[z.id] = { c0: s[0], c1: s[1], r0: 0, r1: back, kind: 'ground' };
  }

  // --- 5. cell ownership: ground < exit areas < raised (low → high) < room
  let cMin = Infinity, cMax = -Infinity, rMax = 0;
  for (const id of Object.keys(rects)) {
    const r = rects[id];
    cMin = Math.min(cMin, r.c0); cMax = Math.max(cMax, r.c1); rMax = Math.max(rMax, r.r1);
  }
  if (!isFinite(cMin)) { cMin = 0; cMax = 1; }
  const owner: Record<string, string> = {};
  const key = function (c: number, r: number): string { return c + ',' + r; };
  const order = Object.keys(rects).sort(function (a, b) {
    const ka = rects[a].kind, kb = rects[b].kind;
    const rank: Record<string, number> = { ground: 0, exit: 1, raised: 2, room: 3 };
    return (rank[ka]! - rank[kb]!) || (zoneById[a].elevation - zoneById[b].elevation);
  });
  for (const id of order) {
    const r = rects[id];
    for (let c = r.c0; c < r.c1; c++) {
      for (let rr = r.r0; rr < r.r1; rr++) {
        const k = key(c, rr);
        if (r.kind === 'room') {
          const gx = c - room.c0, gy = room.rows - 1 - (rr - room.r0);
          const t = info.map[gy].charAt(gx) || '#';
          owner[k] = t === '#' ? '#wall' : id;
          continue;
        }
        const prev = owner[k];
        if (prev && prev !== id && prev !== '#wall' && zoneById[prev] && zoneById[prev].elevation === zoneById[id].elevation) {
          issue('AREA_OVERLAP', "Areas '" + prev + "' and '" + id + "' overlap at the same height (cell " + k + ').', 'error', id);
        }
        owner[k] = id;
      }
    }
  }
  const ownerAt = function (c: number, r: number): string | null { return owner[key(c, r)] || null; };
  const yOf = function (zid: string | null): number { return zid && zoneById[zid] ? round(zoneById[zid].elevation * lh) : 0; };
  const pos = function (c: number, r: number, y: number): number[] { return [round((c + 0.5) * cs), round(y), round((r + 0.5) * cs)]; };
  const dirs = kitDirs();
  const neighbours = function (c: number, r: number): Loose[] {
    return ['N', 'E', 'W', 'S'].map(function (d) { return { d: d, c: c + dirs[d]![0]!, r: r + dirs[d]![1]! }; });
  };
  const cellsOf = function (zid: string): number[][] {
    const out: number[][] = [];
    for (const k of Object.keys(owner)) if (owner[k] === zid) out.push(parseCell(k)!);
    return out;
  };

  // --- 6. objects
  const objects: Loose[] = [];
  const objById: Record<string, Loose> = {};
  const facingFromWall = function (gx: number, gy: number): string {
    if (gy === 0) return 'S';
    if (room && gy === room.rows - 1) return 'N';
    if (gx === 0) return 'E';
    if (room && gx === room.cols - 1) return 'W';
    return 'S';
  };
  /** Cell of zone `a` in column `col` (or beside it) that touches zone `b`; prefers b behind (N). */
  const edgeCell = function (a: string, b: string, col: number): number[] | null {
    const cand: Loose[] = [];
    for (const cell of cellsOf(a)) {
      for (const nb of neighbours(cell[0]!, cell[1]!)) {
        if (ownerAt(nb.c, nb.r) !== b) continue;
        const pref = nb.d === 'N' ? 0 : nb.d === 'E' || nb.d === 'W' ? 1 : 2;
        cand.push({ cell: cell, dist: Math.abs(cell[0]! - col), pref: pref });
      }
    }
    cand.sort(function (x, y) { return x.dist - y.dist || x.pref - y.pref || x.cell[1] - y.cell[1]; });
    return cand.length ? cand[0].cell : null;
  };
  const linkOf: Record<string, Loose> = {};
  for (const a of p.actions || []) if (a && a.to && a.target && !linkOf[a.target]) linkOf[a.target] = a;
  for (const e of elements) {
    const l = e.layout || {};
    const ob: Loose = {
      id: e.id, prefab: e.kind, name: e.name || e.id, zone: e.zone, states: e.states, initial: e.initial,
      routes: routesOf([e.id]), source: e.source || null,
    };
    if (e.variant) ob.variant = e.variant;
    if (room && e.zone === room.zone && Array.isArray(l.cell)) {
      const kc = gridToKit(l.cell[0], l.cell[1]);
      const wallCell = info.map[l.cell[1]].charAt(l.cell[0]) === '#';
      ob.cell = kc;
      ob.position = pos(kc[0]!, kc[1]!, 0);
      ob.faces = wallCell ? facingFromWall(l.cell[0], l.cell[1]) : 'S';
      ob.mount = wallCell ? 'wall' : 'floor';
    } else {
      const zl = rects[e.zone];
      const col = typeof l.x === 'number' ? colOf(l.x) : zl ? Math.floor((zl.c0 + zl.c1) / 2) : 0;
      const link = linkOf[e.id];
      const xAt = function (st: string): number | null {
        const v = l.byState && l.byState[st] && typeof l.byState[st].x === 'number' ? l.byState[st].x : l.x;
        return typeof v === 'number' ? v : null;
      };
      if (link) {
        // It stands on the edge it lets the player cross — in the state the move needs (a pushed boulder: where
        // it ends up). Other states keep the same row (a boulder slides along that row, one cell per push).
        const need = link.needs && link.needs.states && link.needs.states[e.id];
        const needState = Array.isArray(need) ? need[0] : need;
        const nx = needState ? xAt(needState) : (typeof l.x === 'number' ? l.x : null);
        const at = edgeCell(e.zone, link.to, nx === null ? col : colOf(nx));
        if (!at) issue('OBJECT_NOT_AT_EDGE', "'" + e.id + "' links '" + e.zone + "' and '" + link.to + "' but the two areas don't touch near it.", 'error', e.id);
        const row = at ? at[1]! : (zl ? zl.r0 : 0);
        const place = function (st: string): number[] {
          if (at && (st === needState || !l.byState || !l.byState[st])) return st === needState || !needState ? at : [xAt(st) === null ? at[0]! : colOf(xAt(st)!), row];
          const x = xAt(st);
          return [x === null ? col : colOf(x), row];
        };
        ob.cell = place(e.initial);
        if ((e.states || []).length > 1) {
          const sp: Loose = {};
          for (const st of e.states) { const c = place(st); sp[st] = { cell: c, position: pos(c[0]!, c[1]!, yOf(e.zone)) }; }
          ob.statePlaces = sp;
        }
      } else {
        // Mechanisms with no link stand at the back of their area.
        let best = -1;
        for (const cell of cellsOf(e.zone)) if (cell[0] === col && cell[1]! > best) best = cell[1]!;
        ob.cell = [col, best >= 0 ? best : (zl ? zl.r0 : 0)];
      }
      ob.position = pos(ob.cell[0], ob.cell[1], yOf(e.zone));
      ob.faces = 'S';
      ob.mount = 'floor';
      const under = ownerAt(ob.cell[0], ob.cell[1]);
      if (under !== e.zone) issue('OBJECT_OFF_AREA', "'" + e.id + "' stands on " + (under ? "'" + under + "'" : 'nothing') + " instead of its area '" + e.zone + "'.", 'warning', e.id);
    }
    if (e.layout && e.layout.height && !ob.size) ob.height = e.layout.height;
    objects.push(ob);
    objById[e.id] = ob;
  }
  if (room) {
    const g: Loose = p.grid;
    const addGrid = function (list: Loose[], prefab: string, extra: (x: Loose) => Loose): void {
      for (const x of list || []) {
        if (!x) continue;
        const kc = gridToKit(x.at[0], x.at[1]);
        const wallCell = info.map[x.at[1]].charAt(x.at[0]) === '#';
        const ob = Object.assign({
          id: x.id, prefab: prefab, name: x.name || x.id, zone: room.zone, cell: kc, gridCell: [x.at[0], x.at[1]],
          position: pos(kc[0]!, kc[1]!, 0), faces: wallCell ? facingFromWall(x.at[0], x.at[1]) : 'S', mount: wallCell ? 'wall' : 'floor',
          routes: routesOf([x.id]), source: null,
        }, extra(x));
        objects.push(ob);
        objById[x.id] = ob;
      }
    };
    addGrid(g.blocks, 'crate', function () { return { gridMover: true, states: ['cell'], initial: 'cell' }; });
    addGrid(g.plates, 'pressure_plate', function (x) { return { variant: { weight: x.heavy ? 'heavy' : 'light' }, states: ['up', 'pressed'], initial: 'up' }; });
    addGrid(g.lasers, 'beam_emitter', function (x) { return { faces: x.dir, beamDir: x.dir, breakable: !!x.breakable, states: ['on', 'broken'], initial: 'on' }; });
    addGrid(g.mirrors, 'mirror', function (x) {
      return { states: x.angles && x.angles.length > 1 ? x.angles : [x.angle], initial: x.angle, variant: { turnable: x.angles && x.angles.length > 1 ? 'turnable' : 'fixed' } };
    });
    addGrid(g.sensors, 'light_crystal', function () { return { states: ['dark', 'lit'], initial: 'dark' }; });
  }

  // --- 7. links: the only places an area edge can be crossed
  const links: Loose[] = [];
  const linkEdges: Record<string, string> = {};
  const edgeKey = function (a: number[], b: number[]): string { const x = key(a[0]!, a[1]!), y = key(b[0]!, b[1]!); return x < y ? x + '|' + y : y + '|' + x; };
  for (const a of p.actions || []) {
    if (!a || !a.to) continue;
    let s: number[] | null = null, t: number[] | null = null, through: number[] | null = null;
    const ex = roomExits.find(function (x) { return x.action === a.id; });
    if (ex) {
      const inside = gridToKit(ex.inside[0], ex.inside[1]);
      through = gridToKit(ex.wall[0], ex.wall[1]);
      const out = [through[0]! + (through[0]! - inside[0]!), through[1]! + (through[1]! - inside[1]!)];
      if (a.at === room.zone) { s = inside; t = out; } else { s = out; t = inside; }
      if (ownerAt(out[0]!, out[1]!) !== ex.zone) issue('LINK_NOT_ADJACENT', "Door '" + a.id + "' opens onto " + (ownerAt(out[0]!, out[1]!) || 'nothing') + " instead of '" + ex.zone + "'.", 'error', a.id);
    } else if (a.target && objById[a.target] && objById[a.target].mount !== 'wall') {
      const ob = objById[a.target];
      const need = a.needs && a.needs.states && a.needs.states[a.target];
      const st = Array.isArray(need) ? need[0] : need;
      const oc = st && ob.statePlaces && ob.statePlaces[st] ? ob.statePlaces[st].cell : ob.cell;
      s = oc;
      const nb = neighbours(oc[0], oc[1]).filter(function (n) { return ownerAt(n.c, n.r) === a.to; })[0];
      if (nb) t = [nb.c, nb.r];
    } else {
      const fromCells = cellsOf(a.at);
      const target = rects[a.to] ? (rects[a.to].c0 + rects[a.to].c1) / 2 : 0;
      let best: Loose = null;
      for (const cell of fromCells) {
        for (const nb of neighbours(cell[0]!, cell[1]!)) {
          if (ownerAt(nb.c, nb.r) !== a.to) continue;
          const score = Math.abs(cell[0]! + 0.5 - target) + (nb.d === 'N' || nb.d === 'S' ? 0 : 0.25);
          if (!best || score < best.score) best = { score: score, s: cell, t: [nb.c, nb.r] };
        }
      }
      if (best) { s = best.s; t = best.t; }
    }
    if (!s || !t) {
      issue('LINK_NOT_ADJACENT', "Move '" + a.id + "' connects '" + a.at + "' and '" + a.to + "', but those areas don't touch" + (a.target ? " at '" + a.target + "'" : '') + '.', 'error', a.id);
      continue;
    }
    const fromY = yOf(a.at), toY = yOf(a.to);
    // A jump reaches jumpLevels; jumping off a pushed block / boulder adds that object's height.
    const te = a.target ? elById[a.target] : null;
    const stepUp = te && (te.kind === 'boulder' || te.kind === 'crate') ? ((te.layout && te.layout.height) || lh) : 0;
    if ((a.animation || '') === 'jump' && toY - fromY > W.jumpLevels * lh + stepUp + 1e-6) {
      issue('LINK_TOO_HIGH', "Jump '" + a.id + "' climbs " + round(toY - fromY) + ' u — more than a jump reaches.', 'warning', a.id);
    }
    const link: Loose = {
      id: a.id, from: a.at, to: a.to, animation: a.animation || (toY > fromY ? 'jump' : toY < fromY ? 'drop' : 'walk'),
      twoWay: !!a.twoWay, object: a.target || null, needs: a.needs || {},
      start: { cell: s, position: pos(s[0]!, s[1]!, fromY) }, end: { cell: t, position: pos(t[0]!, t[1]!, toY) },
      routes: routesOf(actionElementRefs(a)),
    };
    if (through) link.through = { cell: through, position: pos(through[0]!, through[1]!, 0) };
    links.push(link);
    if (through) { linkEdges[edgeKey(s, through)] = a.id; linkEdges[edgeKey(through, t)] = a.id; }
    else linkEdges[edgeKey(s, t)] = a.id;
  }

  // --- 8. interactions (actions that change states without moving the player between areas)
  const animFor = function (a: Loose): string {
    if (a.animation === 'push') return 'push';
    const t = a.target && objById[a.target];
    if (t && t.prefab === 'wall_switch') return 'throw';
    return 'use';
  };
  const interactions: Loose[] = [];
  for (const a of p.actions || []) {
    if (!a || a.to) continue;
    const t = a.target ? objById[a.target] : null;
    const it: Loose = {
      id: a.id, object: a.target || null, zone: a.at || null, needs: a.needs || {}, sets: a.sets || {}, animation: animFor(a),
      routes: routesOf(actionElementRefs(a)),
    };
    if (Array.isArray(a.atCell) && room) {
      const kc = gridToKit(a.atCell[0], a.atCell[1]);
      it.range = 'cell';
      it.stand = { cell: kc, position: pos(kc[0]!, kc[1]!, 0) };
    } else if (t && it.animation === 'throw') {
      it.range = 'area';
      it.stand = null;
    } else if (t) {
      const oc = t.cell;
      // Pushing: stand on the far side from where the object goes. Otherwise prefer the camera side.
      let prefer = ['S', 'W', 'E', 'N'];
      const setState = a.sets && a.sets[t.id];
      const dest = setState && t.statePlaces && t.statePlaces[setState] ? t.statePlaces[setState].cell : null;
      if (it.animation === 'push' && dest) {
        const dc = dest[0] - oc[0], dr = dest[1] - oc[1];
        const behind = Math.abs(dc) >= Math.abs(dr) ? (dc < 0 ? 'E' : 'W') : (dr < 0 ? 'N' : 'S');
        prefer = [behind];
        it.pushDir = Math.abs(dc) >= Math.abs(dr) ? (dc < 0 ? 'W' : 'E') : (dr < 0 ? 'S' : 'N');
        it.pushCells = Math.abs(dc) + Math.abs(dr);
      }
      const cands = neighbours(oc[0], oc[1]).filter(function (n) { return ownerAt(n.c, n.r) === (a.at || t.zone) && prefer.indexOf(n.d) >= 0; })
        .sort(function (x, y) { return prefer.indexOf(x.d) - prefer.indexOf(y.d); });
      it.range = 'adjacent';
      it.stand = cands.length ? { cell: [cands[0].c, cands[0].r], position: pos(cands[0].c, cands[0].r, yOf(a.at || t.zone)) } : null;
      if (!cands.length) issue('NO_STAND_SPOT', "Nowhere to stand to use '" + a.target + "' for '" + a.id + "'.", 'error', a.id);
    } else {
      it.range = 'area';
      it.stand = null;
    }
    interactions.push(it);
  }

  // --- 9. edges: every area boundary is gated; say what the player sees there
  const start = p.start;
  const edges: Loose[] = [];
  for (const k of Object.keys(owner)) {
    const a = owner[k]!;
    if (a === '#wall') continue;
    const cell = parseCell(k)!;
    for (const nb of neighbours(cell[0]!, cell[1]!)) {
      const b = ownerAt(nb.c, nb.r);
      if (b === a || b === '#wall') continue;
      if (b && (zoneById[b].elevation < zoneById[a].elevation || (zoneById[b].elevation === zoneById[a].elevation && b < a))) continue;
      let type: string;
      if (!b) type = a === start && (!room || room.zone !== a) ? 'open' : zoneById[a].elevation > 0 ? 'ledge' : 'wall';
      else type = zoneById[b].elevation === zoneById[a].elevation ? 'wall' : 'ledge';
      const e: Loose = { between: [a, b], type: type, cell: cell, side: nb.d };
      const lk = linkEdges[edgeKey(cell, [nb.c, nb.r])];
      if (lk) e.link = lk;
      edges.push(e);
    }
  }
  // Merge straight runs of the same edge into segments (x / z in units).
  const segments: Loose[] = [];
  const groups: Record<string, Loose[]> = {};
  for (const e of edges) {
    const horiz = e.side === 'N' || e.side === 'S';
    const line = horiz ? (e.side === 'N' ? e.cell[1] + 1 : e.cell[1]) : (e.side === 'E' ? e.cell[0] + 1 : e.cell[0]);
    const gk = [e.between[0], e.between[1], e.type, e.side, line, e.link || ''].join('|');
    (groups[gk] = groups[gk] || []).push(Object.assign({ along: horiz ? e.cell[0] : e.cell[1], line: line, horiz: horiz }, e));
  }
  for (const gk of Object.keys(groups)) {
    const list = groups[gk]!.sort(function (x, y) { return x.along - y.along; });
    let run: Loose = null;
    const flush = function (): void {
      if (!run) return;
      const f = run.horiz ? [run.a0 * cs, run.line * cs] : [run.line * cs, run.a0 * cs];
      const t = run.horiz ? [(run.a1 + 1) * cs, run.line * cs] : [run.line * cs, (run.a1 + 1) * cs];
      const seg: Loose = { between: run.between, type: run.type, side: run.side, from: [round(f[0]!), round(f[1]!)], to: [round(t[0]!), round(t[1]!)], cells: run.a1 - run.a0 + 1 };
      if (run.link) seg.link = run.link;
      segments.push(seg);
      run = null;
    };
    for (const e of list) {
      if (run && e.along === run.a1 + 1) { run.a1 = e.along; continue; }
      flush();
      run = { a0: e.along, a1: e.along, line: e.line, horiz: e.horiz, between: e.between, type: e.type, side: e.side, link: e.link };
    }
    flush();
  }
  segments.sort(function (x, y) { return (x.type < y.type ? -1 : x.type > y.type ? 1 : 0) || x.from[0] - y.from[0] || x.from[1] - y.from[1]; });

  // --- 10. entry, anchors
  let entry: Loose = null;
  if (room && room.zone === start && Array.isArray(p.grid.entry)) {
    const ec = gridToKit(p.grid.entry[0], p.grid.entry[1]);
    const wallCell = [ec[0]!, room.r0];
    entry = { zone: start, kind: 'room_door', cell: ec, through: wallCell, side: 'S', position: pos(ec[0]!, ec[1]!, 0),
      note: 'Open the front (camera-side) wall cell below the entry: the player walks in from the host here.' };
    if (p.grid.entry[1] !== room.rows - 2) issue('ENTRY_NOT_AT_FRONT', 'The room entry is not next to the front (camera-side) wall; the player has to walk in through the front wall.', 'warning', start);
  } else {
    const open = segments.filter(function (s2) { return s2.type === 'open'; });
    if (!open.length) issue('NO_ENTRY', "The start area '" + start + "' has no open edge for the player to walk in from.", 'error', start);
    const sc = rects[start];
    const mid = sc ? [Math.floor((sc.c0 + sc.c1) / 2), sc.r0] : [0, 0];
    entry = { zone: start, kind: 'open_edges', sides: open.map(function (s2) { return s2.side; }).filter(function (v, i, a) { return a.indexOf(v) === i; }),
      cell: mid, position: pos(mid[0]!, mid[1]!, yOf(start)) };
  }
  const goalZone = p.goal && p.goal.zone;
  const goalCells = goalZone ? cellsOf(goalZone) : [];
  const bbox = function (cells: number[][]): Loose {
    if (!cells.length) return null;
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (const x of cells) { a = Math.min(a, x[0]!); b = Math.max(b, x[0]!); c = Math.min(c, x[1]!); d = Math.max(d, x[1]!); }
    return { c0: a, c1: b + 1, r0: c, r1: d + 1, x0: round(a * cs), x1: round((b + 1) * cs), z0: round(c * cs), z1: round((d + 1) * cs) };
  };
  const rewards = (p.rewardSlots || []).map(function (r: Loose) {
    const cells = cellsOf(r.zone).filter(function (c) {
      return !objects.some(function (ob) { return ob.cell && ob.cell[0] === c[0] && ob.cell[1] === c[1]; });
    }).sort(function (x, y) { return y[1]! - x[1]! || Math.abs(x[0]! - (rects[r.zone] ? (rects[r.zone].c0 + rects[r.zone].c1) / 2 : 0)) - Math.abs(y[0]! - (rects[r.zone] ? (rects[r.zone].c0 + rects[r.zone].c1) / 2 : 0)); });
    const c = cells[0];
    return { id: r.id, zone: r.zone, accepts: r.accepts || [], prefab: 'chest', cell: c || null, position: c ? pos(c[0]!, c[1]!, yOf(r.zone)) : null };
  });

  // --- 11. areas, terrain, requirements
  const areas = zones.map(function (z) {
    const cells = cellsOf(z.id);
    return {
      id: z.id, name: z.name || z.id, elevation: z.elevation, y: yOf(z.id), kind: rects[z.id] ? rects[z.id].kind : 'ground',
      start: z.id === start, goal: z.id === goalZone, cells: cells.length, bounds: bbox(cells),
      rows: rowsOf(cells),
    };
  });
  const terrain: Loose[] = [];
  for (const f of p.features || []) {
    if (!f) continue;
    const r = f.zone ? rects[f.zone] : null;
    const z = f.zone ? zoneById[f.zone] : null;
    const height = Math.max(f.minHeight || 0, z ? z.elevation * lh : 0);
    if (r && r.kind === 'room') {
      terrain.push({ id: f.id, type: f.type, enclosure: true, x: round(((r.c0 + r.c1) / 2) * cs), z: round(((r.r0 + r.r1) / 2) * cs),
        width: round((r.c1 - r.c0) * cs), depth: round((r.r1 - r.r0) * cs), height: round(height), zone: f.zone, routes: routesOf([f.id]),
        note: 'Built from room_wall tiles (see room); listed so a host knows the room needs walls.' });
    } else if (r) {
      terrain.push({ id: f.id, type: f.type, x: round(((r.c0 + r.c1) / 2) * cs), z: round(((r.r0 + r.r1) / 2) * cs), width: round((r.c1 - r.c0) * cs),
        depth: round((r.r1 - r.r0) * cs), height: round(height), zone: f.zone, routes: routesOf([f.id]) });
    } else {
      const fl = f.layout || {};
      terrain.push({ id: f.id, type: f.type, x: fl.x || 0, z: fl.z || 0, width: fl.width || cs, depth: fl.depth || cs, height: round(height), zone: f.zone || null, routes: routesOf([f.id]) });
    }
  }
  // Headroom: the player standing on the highest floor, or the tallest structure, whichever is higher.
  let maxFloor = 0, maxStructure = 0;
  for (const a of areas) maxFloor = Math.max(maxFloor, a.y);
  for (const t of terrain) maxStructure = Math.max(maxStructure, t.height);
  const maxH = Math.max(maxFloor, maxStructure);
  const prefabsUsed: string[] = [];
  const use = function (id: string): void { if (id && prefabsUsed.indexOf(id) < 0) prefabsUsed.push(id); };
  for (const ob of objects) use(ob.prefab);
  if (room) { use('room_wall'); use('room_floor'); if (info.map.some(function (r2: string) { return r2.indexOf('~') >= 0; })) use('pit'); }
  if (entry && entry.kind === 'room_door') use('doorway');
  if (segments.some(function (s2) { return s2.type === 'wall'; })) use('area_wall');
  if (rewards.length) use('chest');
  for (const t of terrain) if (!t.enclosure) use(t.type);
  const animations: string[] = [];
  const anim = function (id: string): void { if (id && animations.indexOf(id) < 0) animations.push(id); };
  for (const l of links) anim(l.animation);
  for (const it of interactions) anim(it.animation);
  if (room) { anim('walk'); if ((p.grid.blocks || []).length) anim('push'); if ((p.grid.mirrors || []).some(function (m: Loose) { return m && m.angles && m.angles.length > 1; })) anim('rotate'); if (p.grid.shield) anim('shield'); }
  prefabsUsed.sort();
  animations.sort();
  // Production check against the prefab catalog.
  if (o.prefabs) {
    const byId: Record<string, Loose> = {};
    for (const d of o.prefabs) if (d && d.id) byId[d.id] = d;
    for (const id of prefabsUsed) if (!byId[id]) issue('PREFAB_MISSING', "No production prefab '" + id + "' in prefabs.json.", 'warning', id);
    for (const ob of objects) {
      const d = byId[ob.prefab];
      if (!d || !d.states) continue;
      for (const st of ob.states || []) {
        if (ob.prefab === 'crate' || ob.prefab === 'mirror') continue;
        if (d.states[st] === undefined) issue('PREFAB_STATE_MISSING', "Prefab '" + ob.prefab + "' has no state '" + st + "' (used by '" + ob.id + "').", 'warning', ob.id);
      }
      for (const vk of Object.keys(ob.variant || {})) {
        const allowed = d.variants && d.variants[vk];
        if (!allowed || allowed.indexOf(ob.variant[vk]) < 0) issue('PREFAB_VARIANT_MISSING', "Prefab '" + ob.prefab + "' has no " + vk + " variant '" + ob.variant[vk] + "'.", 'warning', ob.id);
      }
    }
  }
  if (o.animations) {
    const ids = o.animations.map(function (x: Loose) { return x && x.id; });
    for (const a of animations) if (ids.indexOf(a) < 0) issue('ANIMATION_MISSING', "No animation definition '" + a + "'.", 'warning', a);
  }
  const x0 = round(cMin * cs), x1 = round(cMax * cs);
  return {
    version: 1,
    puzzleId: p.id,
    name: p.name,
    frame: { units: 'm', x: 'right', y: 'up', z: 'away from the camera', origin: 'kit-local: x as authored, z = 0 at the front edge, y = 0 ground' },
    grid: { cellSize: cs, levelHeight: lh, cols: [cMin, cMax], rows: [0, rMax] },
    footprint: { x0: x0, x1: x1, z0: 0, z1: round(rMax * cs), width: round(x1 - x0), depth: round(rMax * cs), cellsWide: cMax - cMin, cellsDeep: rMax },
    areas: areas,
    cells: Object.keys(owner).sort().map(function (k) { const c = parseCell(k)!; return { cell: c, area: owner[k] === '#wall' ? null : owner[k], wall: owner[k] === '#wall' }; }),
    terrain: terrain,
    room: room ? {
      zone: room.zone, cols: room.cols, rows: room.rows, origin: [room.c0, room.r0], map: info.map,
      cellToKit: 'kit cell = [origin[0] + x, origin[1] + (rows - 1 - y)] for room cell [x, y] (y = 0 is the far / north row)',
      tiles: { '#': 'room_wall', '.': 'room_floor', '~': 'pit' }, beamHeight: W.beamHeight,
      resettable: !!p.grid.resettable, shield: p.grid.shield || null,
    } : null,
    objects: objects,
    links: links,
    interactions: interactions,
    edges: segments,
    entry: entry,
    anchors: { spawn: entry ? { cell: entry.cell, position: entry.position } : null, goal: goalZone ? { zone: goalZone, bounds: bbox(goalCells) } : null, rewards: rewards },
    requirements: {
      footprint: { width: round(x1 - x0), depth: round(rMax * cs) },
      maxHeight: round(maxH),
      maxFloor: round(maxFloor),
      clearance: round(Math.max(maxFloor + W.playerHeight, maxStructure)),
      sites: (p.placement && p.placement.sites) || null,
      prefabs: prefabsUsed,
      animations: animations,
    },
    issues: issues,
  };
}

/** Cells of an area as row runs: [{ r, c0, c1 }] (c1 exclusive) — compact for drawing and importers. */
export function rowsOf(cells: number[][]): Loose[] {
  const byRow: Record<string, number[]> = {};
  for (const c of cells) (byRow[c[1]!] = byRow[c[1]!] || []).push(c[0]!);
  const out: Loose[] = [];
  for (const r of Object.keys(byRow).map(Number).sort(function (a, b) { return a - b; })) {
    const cols = byRow[r]!.sort(function (a, b) { return a - b; });
    let s = cols[0]!, prev = cols[0]!;
    for (let i = 1; i <= cols.length; i++) {
      const c = cols[i];
      if (c === prev + 1) { prev = c; continue; }
      out.push({ r: r, c0: s, c1: prev + 1 });
      if (c !== undefined) { s = c; prev = c; }
    }
  }
  return out;
}

/**
 * Conformance vectors: exact runs of the rules that a game-side interpreter must reproduce.
 * For every declared route (built on its own, with its own loadout) and for the full puzzle: the start state,
 * every step with the state after it, and which moves are available / blocked at the start.
 */
export function conformanceVectors(puzzle: PuzzleDefinition, ctx: Loose): Loose {
  const c = ctx || {};
  const abilities = c.abilities || [];
  const p: Loose = puzzle;
  const norm = function (s: Loose): Loose {
    const states: Loose = {};
    for (const k of Object.keys(s.states).sort()) states[k] = s.states[k];
    return { zone: s.zone, cell: s.cell || null, epoch: s.epoch || null, states: states };
  };
  const probe = function (s: Loose, variant: Loose, loadout: Loose): Loose {
    const out: Loose = {};
    for (const m of listPuzzleMoves(p, s, { variant: variant, loadout: loadout, abilities: abilities })) {
      if (m.noop) continue;
      out[m.move.id] = m.ok ? 'ok' : 'blocked';
    }
    return out;
  };
  const runCase = function (name: string, kept: string[] | null, atoms: string[]): Loose {
    const variant = puzzleVariant(p, kept);
    const loadout = atomsToLoadout(atoms);
    const startState = initialPuzzleState(p, variant);
    const sol = solvePuzzle(p, { abilities: abilities, variant: variant, loadout: loadout });
    let s = startState;
    const steps: Loose[] = [];
    for (const st of sol.steps) {
      s = applyPuzzleMove(p, s, st.move);
      steps.push({ move: st.move.id, state: norm(s) });
    }
    return {
      name: name, kept: kept, loadout: loadout, solvable: sol.solved,
      built: { elements: Object.keys(variant.elements).sort(), blocks: Object.keys(variant.blocks || {}).sort(), plates: Object.keys(variant.plates || {}).sort(),
        lasers: Object.keys(variant.lasers || {}).sort(), mirrors: Object.keys(variant.mirrors || {}).sort(), sensors: Object.keys(variant.sensors || {}).sort(),
        actions: Object.keys(variant.actions).sort(), triggers: Object.keys(variant.triggers || {}).sort() },
      start: norm(startState), availableAtStart: probe(startState, variant, loadout), steps: steps,
      goalReached: sol.solved,
    };
  };
  const cases: Loose[] = [];
  for (const s of p.solutions || []) {
    if (!s) continue;
    cases.push(runCase('route:' + s.id, [s.id], loadoutAtoms(p, abilities, s.loadout || {})));
  }
  cases.push(runCase('full:everything', null, puzzleAtoms(p, abilities)));
  cases.push(runCase('full:baseline-only', null, []));
  return { puzzleId: p.id, cases: cases };
}

/** Site kinds for placement checks: kind id -> definition (from sites.json). */
export function siteKindMap(list: Loose[]): Record<string, Loose> {
  const out: Record<string, Loose> = {};
  for (const k of list || []) if (k && k.id) out[k.id] = k;
  return out;
}

/**
 * Can `site` host this World Kit? site: { id, kind, biomeId, width, depth, ceiling?, isSafeHaven?, setPieces? }.
 * Checks site kind, biome, havens, footprint, headroom and whether the site may get the terrain the kit needs.
 * Returns { placeable, checks: [{ status: ok | add | block, message }], additions }.
 */
export function planKitPlacement(puzzle: PuzzleDefinition, kit: Loose, site: Loose, opts: Loose): Loose {
  const o = opts || {};
  const p: Loose = puzzle;
  const s = site || {};
  const kinds = siteKindMap(o.siteKinds || []);
  const kindDef = kinds[s.kind] || null;
  const checks: Loose[] = [];
  const check = function (status: string, message: string): void { checks.push({ status: status, message: message }); };
  const pl = p.placement || {};
  if (Array.isArray(pl.sites) && pl.sites.length) {
    check(pl.sites.indexOf(s.kind) >= 0 ? 'ok' : 'block', (kindDef ? kindDef.name : s.kind) + (pl.sites.indexOf(s.kind) >= 0 ? ' is an allowed site.' : ' is not one of ' + pl.sites.join(', ') + '.'));
  } else check('ok', 'Any kind of site is allowed.');
  if (Array.isArray(pl.biomeIds) && pl.biomeIds.length) check(pl.biomeIds.indexOf(s.biomeId) >= 0 ? 'ok' : 'block', "Biome '" + s.biomeId + "'" + (pl.biomeIds.indexOf(s.biomeId) >= 0 ? ' is allowed.' : ' is not allowed.'));
  if (pl.excludeSafeHavens) check(s.isSafeHaven ? 'block' : 'ok', s.isSafeHaven ? 'The site is a safe haven.' : 'Not a safe haven.');
  const fw = kit.requirements.footprint.width, fd = kit.requirements.footprint.depth;
  if (typeof s.width === 'number' && typeof s.depth === 'number') {
    const fits = s.width + 1e-6 >= fw && s.depth + 1e-6 >= fd;
    check(fits ? 'ok' : 'block', 'Footprint ' + fw + '×' + fd + (fits ? ' fits' : ' does not fit') + ' the ' + s.width + '×' + s.depth + ' site.');
  }
  const ceiling = s.ceiling !== undefined && s.ceiling !== null ? s.ceiling : kindDef ? kindDef.ceiling : null;
  if (typeof ceiling === 'number') {
    const ok = kit.requirements.clearance <= ceiling + 1e-6;
    check(ok ? 'ok' : 'block', 'Needs ' + kit.requirements.clearance + ' u of headroom (highest floor ' + kit.requirements.maxFloor + ' u + the player, or the tallest structure); the ceiling is ' + ceiling + ' u.');
  }
  const additions: Loose[] = [];
  const used: Record<string, boolean> = {};
  for (const t of kit.terrain || []) {
    if (o.kept && t.routes && !t.routes.some(function (r: string) { return o.kept.indexOf(r) >= 0; })) continue;
    const have = (s.setPieces || []).find(function (sp: Loose) { return sp && sp.type === t.type && !used[sp.id] && (Number(sp.height) || 0) + 1e-6 >= t.height; });
    if (have) { used[have.id] = true; check('ok', 'Uses the site\'s ' + t.type + " '" + have.id + "' for " + t.id + '.'); continue; }
    const allowed = !kindDef || kindDef.canAdd.indexOf(t.type) >= 0;
    if (!allowed) { check('block', 'Needs a ' + t.type + ' (' + t.height + ' u) for ' + t.id + ', which a ' + (kindDef ? kindDef.name.toLowerCase() : s.kind) + " can't get."); continue; }
    additions.push(t);
    check('add', 'Add a ' + t.type + ' (' + t.width + '×' + t.depth + ', ' + t.height + ' u high) for ' + t.id + '.');
  }
  return { siteId: s.id || null, placeable: !checks.some(function (c) { return c.status === 'block'; }), checks: checks, additions: additions };
}

export const WORLD_KIT_FUNCTIONS = [worldDefaults, kitDirs, bakeWorldKit, rowsOf, conformanceVectors, siteKindMap, planKitPlacement] as const;

/** Browser source for WORLD_KIT_FUNCTIONS (shipped after the puzzle engine, in the same scope). */
export function worldKitSource(): string {
  return WORLD_KIT_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
