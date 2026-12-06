import type {
  PuzzleAbilityDefinition,
  PuzzleDefinition,
  PuzzleLoadout,
  PuzzlesFile,
} from '../../../shared/src/schemas.ts';

/**
 * Puzzle Builder engine — pure, deterministic, DOM-free.
 *
 * Unit-tested in Node AND shipped to the browser: `puzzleEngineSource()` serialises these
 * functions with Function.prototype.toString() and the server serves them as `/ui/engine.js`,
 * so the Puzzle Builder preview runs exactly the code the tests exercise.
 *
 * Rules for anything added here (same as stage-studio/stageEngine.ts):
 *  - plain `function` declarations only; no closures over module state;
 *  - only call other functions listed in PUZZLE_ENGINE_FUNCTIONS (or JS built-ins);
 *  - erasable TypeScript only, no runtime imports.
 *
 * Model (mirrors the `puzzles.json` contract Unity implements):
 *  - state = { zone, epoch, states: { elementId: state } };
 *  - an action is possible when the player stands in `at` (if given), every `needs` is met and it is
 *    not excluded by the variant; moves change the zone, `sets` change element states;
 *  - abilities = baseline abilities ∪ abilities granted by held key tags ∪ directly granted abilities;
 *  - variants: parts (elements / features) listed by solutions are only built when a kept solution
 *    lists them; an action disappears with any element it references, a zone disappears when every
 *    feature that holds it up is dropped;
 *  - multi-epoch puzzles: `@epoch` advances to the next listed epoch (wrapping around the loop),
 *    returns the player to `start` and applies element `epochShifts`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

export type PuzzleIssueSeverity = 'error' | 'warning' | 'info';

export interface PuzzleIssue {
  /** Dotted path inside the puzzle (or file), e.g. `actions[3].needs.states.boulder`. */
  path: string;
  code: string;
  message: string;
  severity: PuzzleIssueSeverity;
}

export interface PuzzleState {
  zone: string;
  epoch: string | null;
  /** Element states, grid block cells ("x,y" / "sunk:x,y") and grid plate states ("up" / "pressed"). */
  states: Record<string, string>;
  /** Player cell "x,y" while in the grid zone, else null. */
  cell?: string | null;
}

export interface PuzzleMove {
  /** Action id, `@epoch` for the epoch advance. */
  id: string;
  actionId: string;
  reverse: boolean;
  label: string;
  at: string | null;
  to: string | null;
  target: string | null;
  needs: Loose;
  sets: Record<string, string>;
  animation: string;
  atCell?: string | null;
  toCell?: string | null;
  /** Grid moves: { kind: 'walk' | 'push' | 'reset', dir, from, to, block?, blockTo? }. */
  grid?: Loose;
}

export interface PuzzleContext {
  abilities: PuzzleAbilityDefinition[];
  /** key tag -> item names carrying it (from items.json). */
  itemKeyTags?: Record<string, string[]>;
  /** Campaign epoch ids in loop order. */
  epochIds?: string[];
  biomeIds?: string[];
  setPieceTypes?: string[];
  levelHeight?: number;
}

// ---------------------------------------------------------------------------------------------
// Basics

export function puzzleDefaults(): Loose {
  return {
    levelHeight: 1.2,
    maxStates: 20000,
    maxAtoms: 12,
    epochMoveId: '@epoch',
    elementKinds: ['boulder', 'crate', 'stairs', 'blocked_path', 'ramp', 'doorway', 'gate', 'lift', 'vines', 'ladder', 'lever', 'wall_switch', 'chest', 'plant', 'generic'],
    animations: ['walk', 'jump', 'climb', 'ride', 'drop', 'push', 'use'],
    gridChars: { wall: '#', floor: '.', pit: '~' },
    dirs: { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] },
    dirNames: { N: 'north', E: 'east', S: 'south', W: 'west' },
  };
}

/** FNV-1a hash of a seed string (same family as shared SeedUtility). */
export function puzzleHashSeed(seed: Loose): number {
  const s = String(seed);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Mulberry32 stream: { next() -> [0, 1) }. */
export function puzzleRng(seed: Loose): { next: () => number } {
  let a = puzzleHashSeed(seed);
  return {
    next: function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

function asList(v: Loose): string[] {
  if (v === undefined || v === null || v === '') return [];
  return Array.isArray(v) ? v.map(String) : [String(v)];
}

function uniqSorted(list: string[]): string[] {
  return Array.from(new Set(list)).sort();
}

function titleCaseId(id: Loose): string {
  return String(id || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
}

// ---------------------------------------------------------------------------------------------
// Abilities & loadouts

export function baselineAbilities(abilities: PuzzleAbilityDefinition[]): string[] {
  return uniqSorted((abilities || []).filter(function (a) { return a && a.baseline; }).map(function (a) { return a.id; }));
}

/** Baseline ∪ directly granted ∪ granted by held key tags. */
export function effectiveAbilities(abilities: PuzzleAbilityDefinition[], loadout: PuzzleLoadout | null | undefined): string[] {
  const out = baselineAbilities(abilities);
  const tags = asList(loadout && loadout.keyTags);
  for (const a of abilities || []) {
    if (!a) continue;
    for (const t of a.grantedByKeyTags || []) if (tags.indexOf(t) >= 0) out.push(a.id);
  }
  for (const a of asList(loadout && loadout.abilities)) out.push(a);
  return uniqSorted(out);
}

/**
 * Loadout atoms: the capability units the solver reasons about — `tag:<keyTag>` for item key tags
 * used directly by actions and `ability:<id>` for non-baseline abilities (however they are granted).
 */
export function puzzleAtoms(puzzle: PuzzleDefinition, abilities: PuzzleAbilityDefinition[]): string[] {
  const base = baselineAbilities(abilities);
  const out: string[] = [];
  for (const act of (puzzle && puzzle.actions) || []) {
    const n: Loose = (act && act.needs) || {};
    for (const t of asList(n.keyTags)) out.push('tag:' + t);
    for (const a of asList(n.abilities)) if (base.indexOf(a) < 0) out.push('ability:' + a);
  }
  const g: Loose = puzzle && (puzzle as Loose).grid;
  if (g && g.shield && g.shield.keyTag) out.push('tag:' + g.shield.keyTag);
  return uniqSorted(out);
}

/** Normalises a loadout to atoms (baseline abilities dropped, granting key tags resolved to abilities). */
export function loadoutAtoms(puzzle: PuzzleDefinition, abilities: PuzzleAbilityDefinition[], loadout: PuzzleLoadout | null | undefined): string[] {
  const base = baselineAbilities(abilities);
  const direct: string[] = [];
  for (const act of (puzzle && puzzle.actions) || []) {
    for (const t of asList(act && act.needs && act.needs.keyTags)) direct.push(t);
  }
  const g: Loose = puzzle && (puzzle as Loose).grid;
  if (g && g.shield && g.shield.keyTag) direct.push(g.shield.keyTag);
  const out: string[] = [];
  for (const t of asList(loadout && loadout.keyTags)) if (direct.indexOf(t) >= 0) out.push('tag:' + t);
  for (const a of effectiveAbilities(abilities, loadout)) if (base.indexOf(a) < 0) out.push('ability:' + a);
  return uniqSorted(out);
}

export function atomsToLoadout(atoms: string[]): { keyTags: string[]; abilities: string[] } {
  const keyTags: string[] = [];
  const abilities: string[] = [];
  for (const a of atoms || []) {
    if (a.indexOf('tag:') === 0) keyTags.push(a.slice(4));
    else if (a.indexOf('ability:') === 0) abilities.push(a.slice(8));
  }
  return { keyTags: keyTags, abilities: abilities };
}

/** Human label for an atom list, e.g. "clear_sand + climb" ("nothing extra" when empty). */
export function describeAtoms(atoms: string[]): string {
  if (!atoms || atoms.length === 0) return 'baseline only';
  return atoms.map(function (a) { return a.replace(/^tag:/, '').replace(/^ability:/, ''); }).join(' + ');
}

// ---------------------------------------------------------------------------------------------
// Push-block grids

/** "x,y" for [x, y] (null when not a pair of numbers). */
export function cellKey(c: Loose): string | null {
  if (!Array.isArray(c) || c.length !== 2 || typeof c[0] !== 'number' || typeof c[1] !== 'number') return null;
  return c[0] + ',' + c[1];
}

/** [x, y] from "x,y" or "sunk:x,y" (null when malformed). */
export function parseCell(k: Loose): [number, number] | null {
  const m = /^(?:sunk:)?(-?\d+),(-?\d+)$/.exec(String(k == null ? '' : k));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** Normalised grid (or null): { zone, rows, cols, map[], entry "x,y", cellSize, resettable }. */
export function gridInfo(puzzle: PuzzleDefinition): Loose {
  const g: Loose = puzzle && (puzzle as Loose).grid;
  if (!g || !Array.isArray(g.map) || g.map.length === 0) return null;
  const map = g.map.map(function (r: Loose) { return String(r); });
  let cols = 0;
  for (const r of map) cols = Math.max(cols, r.length);
  return { zone: g.zone, rows: map.length, cols: cols, map: map, entry: cellKey(g.entry), cellSize: g.cellSize || 1.2, resettable: !!g.resettable };
}

/**
 * Per-puzzle lookups computed once per exploration (grid info, block / plate lists, element ids, triggers)
 * so the hot loop does not re-derive them for every move. Every function taking `env` also works without it.
 */
export function puzzleEnv(puzzle: PuzzleDefinition): Loose {
  const g: Loose = (puzzle && (puzzle as Loose).grid) || null;
  const elementIds: Record<string, boolean> = {};
  for (const e of (puzzle && puzzle.elements) || []) if (e) elementIds[e.id] = true;
  return {
    info: gridInfo(puzzle),
    blocks: ((g && g.blocks) || []).filter(function (b: Loose) { return !!b; }),
    plates: ((g && g.plates) || []).filter(function (x: Loose) { return !!x; }),
    elementIds: elementIds,
    blockNames: ((g && g.blocks) || []).reduce(function (acc: Loose, b: Loose) { if (b) acc[b.id] = b.name || b.id; return acc; }, {}),
    lasers: ((g && g.lasers) || []).filter(function (x: Loose) { return !!x; }),
    mirrors: ((g && g.mirrors) || []).filter(function (x: Loose) { return !!x; }),
    sensors: ((g && g.sensors) || []).filter(function (x: Loose) { return !!x; }),
    shield: (g && g.shield) || null,
    triggers: (((puzzle as Loose) && (puzzle as Loose).triggers) || []).filter(function (t: Loose) { return !!t; }),
  };
}

/** '#', '.', '~' for a cell; null outside the map (short rows count as wall). */
export function gridTile(info: Loose, x: number, y: number): string | null {
  if (!info || y < 0 || y >= info.rows || x < 0 || x >= info.cols) return null;
  const ch = info.map[y].charAt(x);
  return ch === '' ? '#' : ch;
}

/**
 * Occupancy for a state: standing blocks by cell, filled pits, and whether a cell can be walked on.
 * Blocks are the grid blocks present in state.states.
 */
export function gridOccupancy(puzzle: PuzzleDefinition, state: PuzzleState, env?: Loose): Loose {
  const info = env ? env.info : gridInfo(puzzle);
  const standing: Record<string, string> = {};
  const filled: Record<string, string> = {};
  const g: Loose = (puzzle as Loose).grid;
  for (const b of env ? env.blocks : (g && g.blocks) || []) {
    if (!b) continue;
    const v = state.states[b.id];
    if (v === undefined) continue;
    if (v.indexOf('sunk:') === 0) filled[v.slice(5)] = b.id;
    else standing[v] = b.id;
  }
  // Fixed fittings (mirrors, emitters, light switches) occupy their cell: no walking or pushing into it.
  const solid: Record<string, string> = {};
  const fixtures = [(env ? env.mirrors : (g && g.mirrors)) || [], (env ? env.lasers : (g && g.lasers)) || [], (env ? env.sensors : (g && g.sensors)) || []];
  for (const list of fixtures) {
    for (const f of list) {
      if (!f || state.states[f.id] === undefined) continue;
      const k = cellKey(f.at);
      if (k) solid[k] = f.id;
    }
  }
  return { info: info, standing: standing, filled: filled, solid: solid };
}

export function gridWalkable(occ: Loose, x: number, y: number): boolean {
  const t = gridTile(occ.info, x, y);
  if (t === null || t === '#') return false;
  const k = x + ',' + y;
  if (occ.standing[k] || (occ.solid && occ.solid[k])) return false;
  if (t === '~') return !!occ.filled[k];
  return true;
}

/**
 * Grid moves available from `state` (only while the player is in the grid zone): a step in each
 * direction onto free floor, a push when a block is there and the cell behind it is free (the block
 * moves exactly one cell; into an open pit it sinks), and `@reset` for resettable rooms.
 */
export function gridMovesFor(puzzle: PuzzleDefinition, state: PuzzleState, env?: Loose): PuzzleMove[] {
  const out: PuzzleMove[] = [];
  const info0 = env ? env.info : gridInfo(puzzle);
  if (!info0 || state.zone !== info0.zone || !state.cell) return out;
  const occ = gridOccupancy(puzzle, state, env);
  const info = occ.info;
  const here = parseCell(state.cell);
  if (!here) return out;
  const d = puzzleDefaults();
  const g: Loose = (puzzle as Loose).grid;
  for (const dir of ['N', 'E', 'S', 'W']) {
    const v = d.dirs[dir];
    const tx = here[0] + v[0], ty = here[1] + v[1];
    const tk = tx + ',' + ty;
    const block = occ.standing[tk];
    if (block) {
      const bx = tx + v[0], by = ty + v[1];
      const bt = gridTile(info, bx, by);
      const bk = bx + ',' + by;
      if (bt === null || bt === '#' || occ.standing[bk] || occ.solid[bk]) continue;
      const sinks = bt === '~' && !occ.filled[bk];
      const name = env ? env.blockNames[block] : ((g.blocks || []).find(function (b: Loose) { return b && b.id === block; }) || {}).name || block;
      const sets: Record<string, string> = {};
      sets[block] = sinks ? 'sunk:' + bk : bk;
      out.push({
        id: '@push:' + block + ':' + dir, actionId: '@push', reverse: false,
        label: 'Push ' + name + ' ' + d.dirNames[dir] + (sinks ? ' (into the pit)' : ''),
        at: info.zone, to: null, target: block, needs: { abilities: ['push'] }, sets: sets, animation: 'push',
        grid: { kind: 'push', dir: dir, from: state.cell, to: tk, block: block, blockFrom: tk, blockTo: sets[block], sinks: sinks },
      });
    } else if (gridWalkable(occ, tx, ty)) {
      out.push({
        id: '@walk:' + dir, actionId: '@walk', reverse: false, label: 'Step ' + d.dirNames[dir],
        at: info.zone, to: null, target: null, needs: {}, sets: {}, animation: 'walk',
        grid: { kind: 'walk', dir: dir, from: state.cell, to: tk },
      });
    }
  }
  // Turn a mirror the player stands next to.
  for (const m of env ? env.mirrors : g.mirrors || []) {
    if (!m || state.states[m.id] === undefined || !Array.isArray(m.angles) || m.angles.length < 2) continue;
    if (Math.abs(m.at[0] - here[0]) + Math.abs(m.at[1] - here[1]) !== 1) continue;
    const cur = m.angles.indexOf(state.states[m.id]);
    const nextAngle = m.angles[(cur + 1) % m.angles.length];
    const sets: Record<string, string> = {};
    sets[m.id] = nextAngle;
    out.push({
      id: '@rotate:' + m.id, actionId: '@rotate', reverse: false, label: 'Turn ' + (m.name || m.id) + ' to ' + nextAngle,
      at: info.zone, to: null, target: m.id, needs: {}, sets: sets, animation: 'use',
      grid: { kind: 'rotate', from: state.cell, to: state.cell, mirror: m.id },
    });
  }
  // Angle a held reflector (the Ricochet Shield) — needs the item.
  const shield = env ? env.shield : g.shield;
  if (shield && state.states['@shield'] !== undefined) {
    const angles: string[] = Array.isArray(shield.angles) && shield.angles.length ? shield.angles : ['/', '\\'];
    for (const a of angles.concat(['down'])) {
      if (state.states['@shield'] === a) continue;
      out.push({
        id: '@shield:' + a, actionId: '@shield', reverse: false,
        label: a === 'down' ? 'Lower the shield' : 'Angle the shield ' + a,
        at: info.zone, to: null, target: null, needs: { keyTags: [shield.keyTag] }, sets: { '@shield': a }, animation: 'use',
        grid: { kind: 'shield', from: state.cell, to: state.cell, angle: a },
      });
    }
  }
  if (info.resettable) {
    let moved = false;
    for (const b of g.blocks || []) {
      if (b && state.states[b.id] !== undefined && state.states[b.id] !== cellKey(b.at)) moved = true;
    }
    if (moved) {
      out.push({
        id: '@reset', actionId: '@reset', reverse: false, label: 'Leave and re-enter (blocks reset)',
        at: info.zone, to: null, target: null, needs: {}, sets: {}, animation: 'reset',
        grid: { kind: 'reset', from: state.cell, to: info.entry },
      });
    }
  }
  return out;
}

/** Shortest walk (no pushing) from the player's cell to `target` "x,y": list of '@walk:D' ids, or null. */
export function gridWalkPath(puzzle: PuzzleDefinition, state: PuzzleState, target: string): string[] | null {
  const occ = gridOccupancy(puzzle, state);
  if (!occ.info || !state.cell || state.zone !== occ.info.zone) return null;
  if (state.cell === target) return [];
  const d = puzzleDefaults();
  const prev: Record<string, Loose> = {};
  prev[state.cell] = null;
  const queue: string[] = [state.cell];
  for (let qi = 0; qi < queue.length; qi++) {
    const c = parseCell(queue[qi])!;
    for (const dir of ['N', 'E', 'S', 'W']) {
      const v = d.dirs[dir];
      const nx = c[0] + v[0], ny = c[1] + v[1];
      const nk = nx + ',' + ny;
      if (prev[nk] !== undefined || !gridWalkable(occ, nx, ny)) continue;
      prev[nk] = { from: queue[qi], dir: dir };
      if (nk === target) {
        const path: string[] = [];
        let k: string = nk;
        while (prev[k]) { path.push('@walk:' + prev[k].dir); k = prev[k].from; }
        return path.reverse();
      }
      queue.push(nk);
    }
  }
  return null;
}

/** New direction after a beam travelling `dir` meets a reflector at `angle`; null = blocked. */
export function reflectBeam(dir: string, angle: string): string | null {
  if (angle === '/') return ({ N: 'E', E: 'N', S: 'W', W: 'S' } as Loose)[dir] || null;
  if (angle === '\\') return ({ N: 'W', W: 'N', S: 'E', E: 'S' } as Loose)[dir] || null;
  if (angle === '|') return dir === 'E' ? 'W' : dir === 'W' ? 'E' : null;
  if (angle === '-') return dir === 'N' ? 'S' : dir === 'S' ? 'N' : null;
  return null;
}

/**
 * Traces every working emitter's beam through the room. Beams pass over floor and pits, turn at mirrors and an
 * angled shield, stop at walls, blocks, fittings and the player's body (shield down), light switches they reach
 * and break breakable emitters they run back into.
 * Returns { beams: [{ laser, path: [[x, y], …], end }], lit: { sensorId: [reflectorIds] }, hits: { laserId: [reflectorIds] } }.
 */
export function traceGridBeams(puzzle: PuzzleDefinition, state: PuzzleState, env?: Loose): Loose {
  const e = env || puzzleEnv(puzzle);
  const out: Loose = { beams: [], lit: {}, hits: {} };
  const info = e.info;
  if (!info || e.lasers.length === 0) return out;
  const occ = gridOccupancy(puzzle, state, e);
  const byCell = function (list: Loose[]): Record<string, Loose> {
    const m: Record<string, Loose> = {};
    for (const x of list) { if (x && state.states[x.id] !== undefined) { const k = cellKey(x.at); if (k) m[k] = x; } }
    return m;
  };
  const lasers = byCell(e.lasers), mirrors = byCell(e.mirrors), sensors = byCell(e.sensors);
  const inRoom = state.zone === info.zone && !!state.cell;
  const stance = state.states['@shield'];
  const d = puzzleDefaults();
  for (const L of e.lasers) {
    if (!L || state.states[L.id] !== 'on') continue;
    let x = L.at[0], y = L.at[1], dir = L.dir;
    const path: number[][] = [[x, y]];
    const used: string[] = [];
    const seen: Record<string, boolean> = {};
    let end: Loose = { kind: 'edge' };
    for (let step = 0; step < info.rows * info.cols * 4 + 4; step++) {
      const v = d.dirs[dir];
      if (!v) break;
      x += v[0]; y += v[1];
      const k = x + ',' + y;
      path.push([x, y]);
      if (seen[k + dir]) { end = { kind: 'loop' }; break; }
      seen[k + dir] = true;
      const tile = gridTile(info, x, y);
      if (tile === null) { end = { kind: 'edge' }; break; }
      if (lasers[k]) {
        end = { kind: 'laser', id: lasers[k].id };
        if (lasers[k].breakable) out.hits[lasers[k].id] = [L.id].concat(used);
        break;
      }
      if (sensors[k]) { end = { kind: 'sensor', id: sensors[k].id }; out.lit[sensors[k].id] = [L.id].concat(used); break; }
      if (inRoom && state.cell === k) {
        const nd = stance && stance !== 'down' ? reflectBeam(dir, stance) : null;
        if (!nd) { end = { kind: 'player' }; break; }
        used.push('@shield');
        dir = nd;
        continue;
      }
      if (mirrors[k]) {
        const nd = reflectBeam(dir, state.states[mirrors[k].id]!);
        if (!nd) { end = { kind: 'mirror', id: mirrors[k].id }; break; }
        used.push(mirrors[k].id);
        dir = nd;
        continue;
      }
      if (occ.standing[k]) { end = { kind: 'block', id: occ.standing[k] }; break; }
      if (tile === '#') { end = { kind: 'wall' }; break; }
    }
    out.beams.push({ laser: L.id, path: path, end: end });
  }
  return out;
}

/** Recomputes light switches ("lit" / "dark") and breaks emitters hit by a returning beam, in place. */
export function updateGridBeams(puzzle: PuzzleDefinition, state: PuzzleState, env?: Loose): void {
  const e = env || puzzleEnv(puzzle);
  if (!e.lasers || e.lasers.length === 0) return;
  let tr = traceGridBeams(puzzle, state, e);
  let broke = false;
  for (const id of Object.keys(tr.hits)) {
    if (state.states[id] === 'on') { state.states[id] = 'broken'; broke = true; }
  }
  if (broke) tr = traceGridBeams(puzzle, state, e);
  for (const sn of e.sensors) {
    if (sn && state.states[sn.id] !== undefined) state.states[sn.id] = tr.lit[sn.id] ? 'lit' : 'dark';
  }
}

/** Recomputes grid plate states ("pressed" / "up") in place for plates present in the state. */
export function updateGridPlates(puzzle: PuzzleDefinition, state: PuzzleState, env?: Loose): void {
  const g: Loose = (puzzle as Loose).grid;
  const plates: Loose[] = env ? env.plates : (g && Array.isArray(g.plates) ? g.plates : []);
  if (plates.length === 0) return;
  const occ = gridOccupancy(puzzle, state, env);
  const inGrid = !!occ.info && state.zone === occ.info.zone;
  for (const p of plates) {
    if (!p || state.states[p.id] === undefined) continue;
    const k = cellKey(p.at);
    const pressed = (k !== null && !!occ.standing[k]) || (!p.heavy && inGrid && state.cell === k);
    state.states[p.id] = pressed ? 'pressed' : 'up';
  }
}

/** Applies triggers (in order, repeatedly until nothing changes) in place. Triggers whose ids are absent are skipped. */
export function applyPuzzleTriggers(puzzle: PuzzleDefinition, state: PuzzleState, env?: Loose): string[] {
  const fired: string[] = [];
  const trig: Loose[] = env ? env.triggers : ((puzzle as Loose).triggers || []).filter(function (t: Loose) { return !!t; });
  if (trig.length === 0) return fired;
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const t of trig) {
      const when = t.when || {};
      let ok = Object.keys(when).length > 0;
      for (const k of Object.keys(when)) {
        if (state.states[k] === undefined || asList(when[k]).indexOf(state.states[k]!) < 0) { ok = false; break; }
      }
      if (!ok) continue;
      for (const k of Object.keys(t.sets || {})) {
        if (state.states[k] === undefined || state.states[k] === t.sets[k]) continue;
        // Only real elements can be set by triggers (blocks / plates are physical).
        if (env ? !env.elementIds[k] : !((puzzle.elements || []).some(function (e) { return e && e.id === k; }))) continue;
        state.states[k] = t.sets[k];
        changed = true;
        if (fired.indexOf(t.id) < 0) fired.push(t.id);
      }
    }
    if (!changed) break;
  }
  return fired;
}

/** Collapses a move-id path for display: consecutive steps become "walk ×3". */
export function summarizePath(ids: string[]): string[] {
  const out: string[] = [];
  const arrows: Record<string, string> = { N: '↑', E: '→', S: '↓', W: '←' };
  let walks = 0;
  function flush(): void { if (walks > 0) { out.push(walks === 1 ? 'walk' : 'walk ×' + walks); walks = 0; } }
  for (const id of ids || []) {
    if (id.indexOf('@walk:') === 0) { walks++; continue; }
    flush();
    const m = /^@push:(.+):([NESW])$/.exec(id);
    if (m) { out.push('push ' + m[1] + ' ' + arrows[m[2]!]); continue; }
    if (id.indexOf('@rotate:') === 0) { out.push('turn ' + id.slice(8)); continue; }
    if (id.indexOf('@shield:') === 0) { out.push(id === '@shield:down' ? 'lower shield' : 'shield ' + id.slice(8)); continue; }
    out.push(id);
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------------------------
// Variants

/** Which solutions list each part (element / feature id). */
export function puzzlePartOwners(puzzle: PuzzleDefinition): Record<string, string[]> {
  const owners: Record<string, string[]> = {};
  for (const s of (puzzle && puzzle.solutions) || []) {
    for (const p of asList(s && s.parts)) {
      if (!owners[p]) owners[p] = [];
      owners[p]!.push(s.id);
    }
  }
  return owners;
}

/**
 * Resolves what is built for a set of kept solutions (null = every solution).
 * Returns included element / feature / zone / action ids as lookup maps.
 */
export function puzzleVariant(puzzle: PuzzleDefinition, kept: string[] | null | undefined): Loose {
  const owners = puzzlePartOwners(puzzle);
  const keptIds = kept === null || kept === undefined ? ((puzzle && puzzle.solutions) || []).map(function (s) { return s.id; }) : kept;
  function partIn(id: string): boolean {
    const o = owners[id];
    if (!o || o.length === 0) return true;
    for (const s of o) if (keptIds.indexOf(s) >= 0) return true;
    return false;
  }
  const elements: Record<string, boolean> = {};
  for (const e of (puzzle && puzzle.elements) || []) if (e && partIn(e.id)) elements[e.id] = true;
  const g: Loose = puzzle && (puzzle as Loose).grid;
  const blocks: Record<string, boolean> = {};
  for (const b of (g && g.blocks) || []) if (b && partIn(b.id)) blocks[b.id] = true;
  const plates: Record<string, boolean> = {};
  for (const pl of (g && g.plates) || []) if (pl && partIn(pl.id)) plates[pl.id] = true;
  const lasers: Record<string, boolean> = {};
  for (const x of (g && g.lasers) || []) if (x && partIn(x.id)) lasers[x.id] = true;
  const mirrors: Record<string, boolean> = {};
  for (const x of (g && g.mirrors) || []) if (x && partIn(x.id)) mirrors[x.id] = true;
  const sensors: Record<string, boolean> = {};
  for (const x of (g && g.sensors) || []) if (x && partIn(x.id)) sensors[x.id] = true;
  function present(id: string): boolean {
    return !!elements[id] || !!blocks[id] || !!plates[id] || !!lasers[id] || !!mirrors[id] || !!sensors[id] || (id === '@shield' && !!(g && g.shield));
  }
  const features: Record<string, boolean> = {};
  for (const f of (puzzle && puzzle.features) || []) if (f && partIn(f.id)) features[f.id] = true;
  const zones: Record<string, boolean> = {};
  for (const z of (puzzle && puzzle.zones) || []) {
    if (!z) continue;
    const holders = ((puzzle && puzzle.features) || []).filter(function (f) { return f && f.zone === z.id; });
    zones[z.id] = holders.length === 0 || holders.some(function (f) { return !!features[f.id]; });
  }
  const actions: Record<string, boolean> = {};
  for (const a of (puzzle && puzzle.actions) || []) {
    if (!a) continue;
    let ok = true;
    const refs = actionElementRefs(a);
    for (const r of refs) if (!present(r)) ok = false;
    if (a.at && zones[a.at] === false) ok = false;
    if (a.to && zones[a.to] === false) ok = false;
    if (ok) actions[a.id] = true;
  }
  const triggers: Record<string, boolean> = {};
  for (const t of (puzzle && (puzzle as Loose).triggers) || []) {
    if (!t) continue;
    const refs = Object.keys(t.when || {}).concat(Object.keys(t.sets || {}));
    if (refs.every(present)) triggers[t.id] = true;
  }
  return { solutions: keptIds.slice(), elements: elements, blocks: blocks, plates: plates, lasers: lasers, mirrors: mirrors, sensors: sensors,
    features: features, zones: zones, actions: actions, triggers: triggers };
}

/** Element ids an action depends on (target, needed states, set states). */
export function actionElementRefs(action: Loose): string[] {
  const out: string[] = [];
  if (!action) return out;
  if (action.target) out.push(String(action.target));
  const n = action.needs || {};
  for (const k of Object.keys(n.states || {})) out.push(k);
  for (const k of Object.keys(action.sets || {})) out.push(k);
  return uniqSorted(out);
}

/**
 * Seeded route selection for a generator: keeps between minSolutions and maxSolutions routes.
 * opts: { minSolutions?, maxSolutions?, exclude?: solution ids, abilities?, playerLoadout? }.
 * With `playerLoadout` (what the player will be carrying) at least one kept route is guaranteed
 * to be playable with it whenever any route is.
 */
export function rollPuzzleVariant(puzzle: PuzzleDefinition, seed: Loose, opts: Loose): Loose {
  const o = opts || {};
  const sols = ((puzzle && puzzle.solutions) || []).filter(function (s) { return !!s; });
  const excluded = asList(o.exclude);
  const pool = sols.filter(function (s) { return excluded.indexOf(s.id) < 0; });
  const n = pool.length;
  const v: Loose = (puzzle && puzzle.variation) || {};
  let min = Math.max(1, Math.min(n, Math.floor(Number(o.minSolutions != null ? o.minSolutions : v.minSolutions != null ? v.minSolutions : 1))));
  let max = Math.max(min, Math.min(n, Math.floor(Number(o.maxSolutions != null ? o.maxSolutions : v.maxSolutions != null ? v.maxSolutions : n))));
  if (n === 0) { min = 0; max = 0; }
  const rng = puzzleRng('puzzle|' + (puzzle && puzzle.id) + '|' + String(seed));
  const order = pool.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const t = order[i]; order[i] = order[j]!; order[j] = t!;
  }
  const count = min + Math.floor(rng.next() * (max - min + 1));
  const kept = order.slice(0, count);
  let guaranteed: string | null = null;
  if (o.playerLoadout) {
    const abilities = o.abilities || [];
    const have = loadoutAtoms(puzzle, abilities, o.playerLoadout);
    const playable = function (s: Loose): boolean {
      return loadoutAtoms(puzzle, abilities, s.loadout || {}).every(function (a) { return have.indexOf(a) >= 0; });
    };
    if (!kept.some(playable)) {
      const candidates = order.filter(playable);
      if (candidates.length > 0 && kept.length > 0) {
        kept[kept.length - 1] = candidates[0]!;
        guaranteed = candidates[0]!.id;
      }
    }
  }
  const keptIds = kept.map(function (s) { return s.id; });
  const ordered = sols.map(function (s) { return s.id; }).filter(function (id) { return keptIds.indexOf(id) >= 0; });
  return {
    seed: String(seed),
    kept: ordered,
    dropped: sols.map(function (s) { return s.id; }).filter(function (id) { return ordered.indexOf(id) < 0; }),
    swappedInForPlayer: guaranteed,
    variant: puzzleVariant(puzzle, ordered),
  };
}

// ---------------------------------------------------------------------------------------------
// State machine

export function initialPuzzleState(puzzle: PuzzleDefinition, variant: Loose): PuzzleState {
  const states: Record<string, string> = {};
  for (const e of (puzzle && puzzle.elements) || []) {
    if (!e) continue;
    if (variant && variant.elements && !variant.elements[e.id]) continue;
    states[e.id] = e.initial;
  }
  const g: Loose = puzzle && (puzzle as Loose).grid;
  for (const b of (g && g.blocks) || []) {
    if (!b || (variant && variant.blocks && !variant.blocks[b.id])) continue;
    const k = cellKey(b.at);
    if (k) states[b.id] = k;
  }
  for (const pl of (g && g.plates) || []) {
    if (!pl || (variant && variant.plates && !variant.plates[pl.id])) continue;
    states[pl.id] = 'up';
  }
  for (const L of (g && g.lasers) || []) if (L && !(variant && variant.lasers && !variant.lasers[L.id])) states[L.id] = 'on';
  for (const m of (g && g.mirrors) || []) if (m && !(variant && variant.mirrors && !variant.mirrors[m.id])) states[m.id] = m.angle;
  for (const sn of (g && g.sensors) || []) if (sn && !(variant && variant.sensors && !variant.sensors[sn.id])) states[sn.id] = 'dark';
  if (g && g.shield) states['@shield'] = 'down';
  const epochs = asList(puzzle && puzzle.epochs);
  const info = gridInfo(puzzle);
  const st: PuzzleState = {
    zone: puzzle.start, epoch: epochs.length > 0 ? epochs[0]! : null, states: states,
    cell: info && info.zone === puzzle.start ? info.entry : null,
  };
  updateGridPlates(puzzle, st);
  updateGridBeams(puzzle, st);
  applyPuzzleTriggers(puzzle, st);
  return st;
}

export function puzzleStateKey(state: PuzzleState, keyOrder?: string[]): string {
  if (keyOrder) {
    // Fast path for explorations: the key order is fixed, so values alone identify the state.
    let k = state.zone + (state.cell ? '@' + state.cell : '') + '|' + (state.epoch || '') + '|';
    for (let i = 0; i < keyOrder.length; i++) k += state.states[keyOrder[i]!] + ';';
    return k;
  }
  const keys = Object.keys(state.states).sort();
  return state.zone + (state.cell ? '@' + state.cell : '') + '|' + (state.epoch || '') + '|' + keys.map(function (k) { return k + '=' + state.states[k]; }).join(',');
}

/** Directed moves available in a variant (two-way actions expand to two moves; multi-epoch adds `@epoch`). */
export function puzzleMoves(puzzle: PuzzleDefinition, variant: Loose): PuzzleMove[] {
  const out: PuzzleMove[] = [];
  for (const a of (puzzle && puzzle.actions) || []) {
    if (!a) continue;
    if (variant && variant.actions && !variant.actions[a.id]) continue;
    const anim = a.animation || defaultAnimation(puzzle, a);
    out.push({
      id: a.id, actionId: a.id, reverse: false, label: a.label || titleCaseId(a.id),
      at: a.at || null, to: a.to || null, target: a.target || null,
      needs: a.needs || {}, sets: a.sets || {}, animation: anim,
      atCell: cellKey(a.atCell), toCell: cellKey(a.toCell),
    });
    if (a.to && a.twoWay) {
      const back = anim === 'jump' || anim === 'climb' || anim === 'ride' ? anim : anim === 'walk' ? 'walk' : 'drop';
      out.push({
        id: a.id + '@back', actionId: a.id, reverse: true,
        label: (a.label || titleCaseId(a.id)) + ' (back)',
        at: a.to, to: a.at || null, target: a.target || null,
        needs: a.needs || {}, sets: {}, animation: back,
        atCell: cellKey(a.toCell), toCell: cellKey(a.atCell),
      });
    }
  }
  if (asList(puzzle && puzzle.epochs).length > 1) {
    out.push({
      id: '@epoch', actionId: '@epoch', reverse: false, label: 'Advance to the next epoch',
      at: null, to: null, target: null, needs: {}, sets: {}, animation: 'epoch',
    });
  }
  return out;
}

/** Animation used when an action does not say: ride lifts, climb / jump by ability, walk otherwise. */
export function defaultAnimation(puzzle: PuzzleDefinition, action: Loose): string {
  const n = (action && action.needs) || {};
  const abil = asList(n.abilities);
  const target = ((puzzle && puzzle.elements) || []).find(function (e) { return e && e.id === action.target; });
  if (action && action.to) {
    if (target && target.kind === 'lift') return 'ride';
    if (abil.indexOf('climb') >= 0) return 'climb';
    if (abil.indexOf('jump') >= 0) return 'jump';
    const zs = (puzzle && puzzle.zones) || [];
    const from = zs.find(function (z) { return z && z.id === action.at; });
    const to = zs.find(function (z) { return z && z.id === action.to; });
    if (from && to && to.elevation < from.elevation) return 'drop';
    return 'walk';
  }
  if (abil.indexOf('push') >= 0) return 'push';
  return 'use';
}

/**
 * Why a move cannot be taken right now ([] = it can). Each reason is
 * { kind: 'zone'|'ability'|'keyTag'|'state'|'epoch', ... , message }.
 */
export function moveBlockers(puzzle: PuzzleDefinition, move: PuzzleMove, state: PuzzleState, ctx: Loose): Loose[] {
  const out: Loose[] = [];
  const c = ctx || {};
  const abil: string[] = c.effectiveAbilities || [];
  const tags: string[] = c.keyTags || [];
  if (move.at && state.zone !== move.at) {
    out.push({ kind: 'zone', zone: move.at, message: 'must be at ' + move.at });
  } else if (move.atCell && state.cell !== move.atCell) {
    out.push({ kind: 'cell', cell: move.atCell, message: 'stand on cell ' + move.atCell });
  }
  const n = move.needs || {};
  for (const a of asList(n.abilities)) {
    if (abil.indexOf(a) < 0) out.push({ kind: 'ability', ability: a, message: 'needs ability ' + a });
  }
  for (const t of asList(n.keyTags)) {
    if (tags.indexOf(t) < 0) out.push({ kind: 'keyTag', keyTag: t, message: 'needs item tag ' + t });
  }
  const st = n.states || {};
  for (const el of Object.keys(st)) {
    const want = asList(st[el]);
    const have = state.states[el];
    if (have === undefined || want.indexOf(have) < 0) {
      out.push({ kind: 'state', element: el, want: want, have: have === undefined ? null : have,
        message: el + ' must be ' + want.join(' or ') + (have === undefined ? ' (not built)' : ' (is ' + have + ')') });
    }
  }
  const ep = asList(n.epochs);
  if (ep.length > 0 && (state.epoch === null || ep.indexOf(state.epoch) < 0)) {
    out.push({ kind: 'epoch', epochs: ep, message: 'only in epoch ' + ep.join(' / ') });
  }
  return out;
}

export function applyPuzzleMove(puzzle: PuzzleDefinition, state: PuzzleState, move: PuzzleMove, env?: Loose): PuzzleState {
  const next: PuzzleState = { zone: state.zone, epoch: state.epoch, states: Object.assign({}, state.states), cell: state.cell || null };
  const info = env ? env.info : gridInfo(puzzle);
  if (move.grid) {
    if (move.grid.kind === 'reset') {
      const g: Loose = (puzzle as Loose).grid;
      for (const b of g.blocks || []) if (b && next.states[b.id] !== undefined) next.states[b.id] = cellKey(b.at)!;
      next.cell = info ? info.entry : null;
    } else {
      next.cell = move.grid.to;
      for (const k of Object.keys(move.sets || {})) if (next.states[k] !== undefined) next.states[k] = move.sets[k]!;
    }
    updateGridPlates(puzzle, next, env);
    updateGridBeams(puzzle, next, env);
    applyPuzzleTriggers(puzzle, next, env);
    return next;
  }
  if (move.id === '@epoch') {
    const epochs = asList(puzzle && puzzle.epochs);
    const i = state.epoch === null ? -1 : epochs.indexOf(state.epoch);
    const nextEpoch = epochs.length > 0 ? epochs[(i + 1) % epochs.length]! : null;
    next.epoch = nextEpoch;
    next.zone = puzzle.start;
    next.cell = info && info.zone === puzzle.start ? info.entry : null;
    for (const e of (puzzle && puzzle.elements) || []) {
      if (!e || next.states[e.id] === undefined) continue;
      for (const sh of e.epochShifts || []) {
        if (sh && sh.from === next.states[e.id] && (!sh.toEpoch || sh.toEpoch === nextEpoch)) {
          next.states[e.id] = sh.to;
          break;
        }
      }
    }
    updateGridPlates(puzzle, next, env);
    updateGridBeams(puzzle, next, env);
    applyPuzzleTriggers(puzzle, next, env);
    return next;
  }
  if (move.to) {
    next.zone = move.to;
    next.cell = info && info.zone === move.to ? move.toCell || info.entry : null;
  }
  const sets = move.sets || {};
  for (const k of Object.keys(sets)) if (next.states[k] !== undefined) next.states[k] = sets[k]!;
  updateGridPlates(puzzle, next, env);
  updateGridBeams(puzzle, next, env);
  applyPuzzleTriggers(puzzle, next, env);
  return next;
}

export function puzzleGoalReached(puzzle: PuzzleDefinition, state: PuzzleState): boolean {
  const g: Loose = (puzzle && puzzle.goal) || {};
  if (g.zone && state.zone !== g.zone) return false;
  const st = g.states || {};
  for (const el of Object.keys(st)) {
    if (asList(st[el]).indexOf(state.states[el] as string) < 0) return false;
  }
  return !!(g.zone || Object.keys(st).length > 0);
}

/** Moves from `state` with availability: [{ move, ok, blockers }] (only moves whose `at` matches or is unset). */
export function listPuzzleMoves(puzzle: PuzzleDefinition, state: PuzzleState, opts: Loose): Loose[] {
  const o = opts || {};
  const variant = o.variant || puzzleVariant(puzzle, o.kept === undefined ? null : o.kept);
  const loadout = o.loadout || {};
  const ctx = { effectiveAbilities: effectiveAbilities(o.abilities || [], loadout), keyTags: asList(loadout.keyTags) };
  const out: Loose[] = [];
  for (const m of puzzleMoves(puzzle, variant).concat(gridMovesFor(puzzle, state))) {
    if (m.at && m.at !== state.zone) continue;
    const blockers = moveBlockers(puzzle, m, state, ctx);
    // An interaction whose element is already in its target state is pointless, not blocked.
    let noop = !m.to && m.id !== '@epoch' && !m.grid;
    for (const k of Object.keys(m.sets || {})) if (state.states[k] !== m.sets[k]) noop = false;
    if (m.id !== '@epoch' && !m.to && !m.grid && Object.keys(m.sets || {}).length === 0) noop = false;
    out.push({ move: m, ok: blockers.length === 0 && !noop, noop: noop, blockers: blockers });
  }
  return out;
}

/**
 * Breadth-first exploration of every state reachable with a loadout in a variant.
 * Returns nodes (with BFS parents), goal node indices, truncation flag and dead ends:
 * reachable states from which the goal can no longer be reached (only when the goal is reachable).
 */
export function explorePuzzle(puzzle: PuzzleDefinition, opts: Loose): Loose {
  const o = opts || {};
  const maxStates = o.maxStates || puzzleDefaults().maxStates;
  const variant = o.variant || puzzleVariant(puzzle, o.kept === undefined ? null : o.kept);
  const loadout = o.loadout || {};
  const ctx = { effectiveAbilities: effectiveAbilities(o.abilities || [], loadout), keyTags: asList(loadout.keyTags) };
  // opts.memo: cache shared by one analysis (same puzzle). A full exploration also answers stopAtGoal queries.
  let memoKey = '';
  if (o.memo && !o.start) {
    memoKey = variant.solutions.slice().sort().join(',') + '|' + ctx.effectiveAbilities.join(',') + '|' + ctx.keyTags.slice().sort().join(',') + '|' + maxStates;
    if (o.memo['full|' + memoKey]) return o.memo['full|' + memoKey];
    if (o.stopAtGoal && o.memo['stop|' + memoKey]) return o.memo['stop|' + memoKey];
  }
  const moves = puzzleMoves(puzzle, variant);
  const env = puzzleEnv(puzzle);
  const start = o.start || initialPuzzleState(puzzle, variant);
  const keyOrder = Object.keys(start.states).sort();
  const nodes: Loose[] = [{ key: puzzleStateKey(start, keyOrder), state: start, parent: -1, via: null, edges: [] }];
  const index = new Map<string, number>();
  index.set(nodes[0].key, 0);
  const goals: number[] = [];
  let truncated = false;
  for (let qi = 0; qi < nodes.length; qi++) {
    const node = nodes[qi];
    if (puzzleGoalReached(puzzle, node.state)) {
      goals.push(qi);
      if (o.stopAtGoal) break;
      continue;
    }
    const here = gridMovesFor(puzzle, node.state, env);
    const total = moves.length + here.length;
    for (let mi = 0; mi < total; mi++) {
      const m = mi < moves.length ? moves[mi]! : here[mi - moves.length]!;
      if (m.at && m.at !== node.state.zone) continue;
      if (moveBlockers(puzzle, m, node.state, ctx).length > 0) continue;
      const ns = applyPuzzleMove(puzzle, node.state, m, env);
      const k = puzzleStateKey(ns, keyOrder);
      if (k === node.key) continue;
      let ni = index.get(k);
      if (ni === undefined) {
        if (nodes.length >= maxStates) { truncated = true; continue; }
        ni = nodes.length;
        index.set(k, ni);
        nodes.push({ key: k, state: ns, parent: qi, via: m.id, move: m, edges: [] });
      }
      node.edges.push(ni);
    }
  }
  // Reverse reachability to any goal.
  const canReach: boolean[] = nodes.map(function () { return false; });
  const preds: number[][] = nodes.map(function () { return []; });
  nodes.forEach(function (n, i) { for (const j of n.edges) preds[j]!.push(i); });
  const stack = goals.slice();
  for (const g of goals) canReach[g] = true;
  while (stack.length > 0) {
    const i = stack.pop()!;
    for (const p of preds[i]!) if (!canReach[p]) { canReach[p] = true; stack.push(p); }
  }
  const deadEnds: number[] = [];
  if (goals.length > 0 && !truncated && !o.stopAtGoal) {
    nodes.forEach(function (n, i) {
      // Report only the first state of each dead region (its BFS parent could still win).
      if (!canReach[i] && n.parent >= 0 && canReach[n.parent]) deadEnds.push(i);
    });
  }
  const result = { nodes: nodes, goals: goals, truncated: truncated, deadEnds: deadEnds, canReach: canReach, moves: moves, partial: !!o.stopAtGoal && goals.length > 0 };
  if (memoKey) o.memo[(result.partial ? 'stop|' : 'full|') + memoKey] = result;
  return result;
}

/** Move ids from the start to node `i` of an exploration. */
export function puzzlePathTo(explored: Loose, i: number): string[] {
  const out: string[] = [];
  let k = i;
  while (k > 0) {
    out.push(explored.nodes[k].via);
    k = explored.nodes[k].parent;
  }
  return out.reverse();
}

/** Shortest solution for a loadout in a variant: { solved, steps: [{ move, state }], explored, truncated }. */
export function solvePuzzle(puzzle: PuzzleDefinition, opts: Loose): Loose {
  const ex = explorePuzzle(puzzle, Object.assign({}, opts || {}, { stopAtGoal: true }));
  if (ex.goals.length === 0) {
    return { solved: false, steps: [], explored: ex.nodes.length, truncated: ex.truncated };
  }
  const chain: number[] = [];
  for (let k = ex.goals[0]; k > 0; k = ex.nodes[k].parent) chain.push(k);
  chain.reverse();
  const steps: Loose[] = chain.map(function (k) { return { move: ex.nodes[k].move, state: ex.nodes[k].state }; });
  return { solved: true, steps: steps, explored: ex.nodes.length, truncated: ex.truncated };
}

/**
 * Every minimal set of atoms (see puzzleAtoms) that solves the variant, smallest first.
 * Subsets are enumerated by size, so a loadout is only reported when none of its subsets works.
 */
export function minimalLoadouts(puzzle: PuzzleDefinition, opts: Loose): Loose {
  const o = opts || {};
  const atoms: string[] = o.atoms || puzzleAtoms(puzzle, o.abilities || []);
  const maxAtoms = o.maxAtoms || puzzleDefaults().maxAtoms;
  const used = atoms.slice(0, maxAtoms);
  const found: string[][] = [];
  const n = used.length;
  const masks: number[] = [];
  for (let m = 0; m < 1 << n; m++) masks.push(m);
  masks.sort(function (a, b) { return bitCount(a) - bitCount(b) || a - b; });
  const winning: number[] = [];
  for (const m of masks) {
    let covered = false;
    for (const w of winning) if ((m & w) === w) { covered = true; break; }
    if (covered) continue;
    const set = used.filter(function (_a, i) { return (m & (1 << i)) !== 0; });
    const res = explorePuzzle(puzzle, { abilities: o.abilities, variant: o.variant, kept: o.kept, loadout: atomsToLoadout(set), maxStates: o.maxStates, memo: o.memo, stopAtGoal: true });
    if (res.goals.length > 0) { winning.push(m); found.push(set); }
  }
  return { loadouts: found, atoms: used, truncated: atoms.length > used.length };
}

export function bitCount(m: number): number {
  let c = 0;
  let x = m >>> 0;
  while (x) { c += x & 1; x >>>= 1; }
  return c;
}

// ---------------------------------------------------------------------------------------------
// Solutions

/**
 * Checks one declared solution in isolation (only its own parts + core):
 * works with its loadout, every atom of it is needed, other loadouts that also beat it, its steps.
 */
export function analyzeSolution(puzzle: PuzzleDefinition, solutionId: string, ctx: PuzzleContext): Loose {
  const abilities = (ctx && ctx.abilities) || [];
  const sol = ((puzzle && puzzle.solutions) || []).find(function (s) { return s && s.id === solutionId; });
  if (!sol) return null;
  const variant = puzzleVariant(puzzle, [sol.id]);
  const atoms = loadoutAtoms(puzzle, abilities, sol.loadout || {});
  const loadout = atomsToLoadout(atoms);
  const memo = (ctx as Loose) && (ctx as Loose).memo;
  const solved = solvePuzzle(puzzle, { abilities: abilities, variant: variant, loadout: loadout, memo: memo });
  const unnecessary: string[] = [];
  if (solved.solved) {
    for (const a of atoms) {
      const fewer = atoms.filter(function (x) { return x !== a; });
      const r = explorePuzzle(puzzle, { abilities: abilities, variant: variant, loadout: atomsToLoadout(fewer), memo: memo, stopAtGoal: true });
      if (r.goals.length > 0) unnecessary.push(a);
    }
  }
  const mins = minimalLoadouts(puzzle, { abilities: abilities, variant: variant, memo: memo });
  const alternatives = mins.loadouts.filter(function (l: string[]) { return l.join('|') !== atoms.join('|'); });
  // Which abilities / tags the found route actually exercises.
  const usedAbilities: string[] = [];
  const usedTags: string[] = [];
  const touched: string[] = [];
  const visitedZones: string[] = [puzzle.start];
  for (const st of solved.steps) {
    visitedZones.push(st.state.zone);
    for (const a of asList(st.move.needs.abilities)) usedAbilities.push(a);
    for (const t of asList(st.move.needs.keyTags)) usedTags.push(t);
    for (const r of actionElementRefs(st.move)) touched.push(r);
  }
  const base = baselineAbilities(abilities);
  const usesMovement = usedAbilities.length > 0;
  const itemGranted = uniqSorted(usedAbilities.filter(function (a) { return base.indexOf(a) < 0; }));
  const usesItems = usedTags.length > 0 || itemGranted.length > 0;
  const kind = usesMovement && usesItems ? 'both' : usesMovement ? 'movement' : usesItems ? 'item' : 'free';
  let stepsCheck: Loose = null;
  if (sol.steps && sol.steps.length > 0) stepsCheck = replayPuzzleSteps(puzzle, sol.steps, { abilities: abilities, variant: variant, loadout: loadout });
  return {
    id: sol.id,
    name: sol.name,
    ok: solved.solved && (!stepsCheck || stepsCheck.ok),
    solved: solved.solved,
    atoms: atoms,
    path: solved.steps.map(function (s: Loose) { return s.move.id; }),
    kind: kind,
    usedAbilities: uniqSorted(usedAbilities),
    itemGrantedAbilities: itemGranted,
    usedKeyTags: uniqSorted(usedTags),
    touchedElements: uniqSorted(touched),
    visitedZones: uniqSorted(visitedZones),
    unnecessary: unnecessary,
    alternatives: alternatives,
    stepsCheck: stepsCheck,
    parts: asList(sol.parts),
  };
}

/** Replays an explicit list of move ids; reports the first step that is not possible. */
export function replayPuzzleSteps(puzzle: PuzzleDefinition, steps: string[], opts: Loose): Loose {
  const o = opts || {};
  const variant = o.variant || puzzleVariant(puzzle, o.kept === undefined ? null : o.kept);
  const loadout = o.loadout || {};
  const ctx = { effectiveAbilities: effectiveAbilities(o.abilities || [], loadout), keyTags: asList(loadout.keyTags) };
  const moves = puzzleMoves(puzzle, variant);
  let state = initialPuzzleState(puzzle, variant);
  for (let i = 0; i < steps.length; i++) {
    const m = moves.concat(gridMovesFor(puzzle, state)).find(function (x) { return x.id === steps[i]; });
    if (!m) return { ok: false, failedAt: i, message: 'step ' + (i + 1) + ' "' + steps[i] + '" is not an action in this variant', state: state };
    const b = moveBlockers(puzzle, m, state, ctx);
    if (b.length > 0) return { ok: false, failedAt: i, message: 'step ' + (i + 1) + ' "' + steps[i] + '": ' + b.map(function (x: Loose) { return x.message; }).join('; '), state: state };
    state = applyPuzzleMove(puzzle, state, m);
  }
  if (!puzzleGoalReached(puzzle, state)) return { ok: false, failedAt: steps.length, message: 'steps end without reaching the goal', state: state };
  return { ok: true, failedAt: -1, message: '', state: state };
}

// ---------------------------------------------------------------------------------------------
// Validation

/** Structural checks + solver analysis for one puzzle. */
export function validatePuzzle(puzzle: PuzzleDefinition, ctx: PuzzleContext): Loose {
  const issues: PuzzleIssue[] = [];
  let c: Loose = ctx || {};
  const abilities: PuzzleAbilityDefinition[] = c.abilities || [];
  function add(path: string, code: string, message: string, severity: PuzzleIssueSeverity): void {
    issues.push({ path: path, code: code, message: message, severity: severity });
  }
  const p: Loose = puzzle;
  if (!p || typeof p !== 'object') {
    add('', 'PUZZLE_NOT_OBJECT', 'Puzzle must be an object.', 'error');
    return { valid: false, issues: issues, analysis: null };
  }
  const idRe = /^[a-z0-9_]+$/;
  if (typeof p.id !== 'string' || !idRe.test(p.id)) add('id', 'BAD_ID', 'id must be snake_case (a-z, 0-9, _).', 'error');
  if (typeof p.name !== 'string' || !p.name.trim()) add('name', 'MISSING_NAME', 'name is required.', 'error');
  for (const key of ['zones', 'elements', 'actions', 'solutions']) {
    if (!Array.isArray(p[key])) add(key, 'NOT_ARRAY', key + ' must be an array.', 'error');
  }
  if (issues.some(function (i) { return i.severity === 'error' && i.code === 'NOT_ARRAY'; })) {
    return { valid: false, issues: issues, analysis: null };
  }

  function dupCheck(list: Loose[], label: string): Record<string, Loose> {
    const seen: Record<string, Loose> = {};
    list.forEach(function (x, i) {
      if (!x || typeof x.id !== 'string' || !x.id) { add(label + '[' + i + '].id', 'MISSING_ID', label + ' entry needs an id.', 'error'); return; }
      if (seen[x.id]) add(label + '[' + i + '].id', 'DUPLICATE_ID', 'Duplicate ' + label + " id '" + x.id + "'.", 'error');
      seen[x.id] = x;
    });
    return seen;
  }
  const zones = dupCheck(p.zones, 'zones');
  const elements = dupCheck(p.elements, 'elements');
  const actions = dupCheck(p.actions, 'actions');
  const solutions = dupCheck(p.solutions, 'solutions');
  const features = dupCheck(p.features || [], 'features');
  const grid: Loose = p.grid || null;
  const blocks = grid ? dupCheck(Array.isArray(grid.blocks) ? grid.blocks : [], 'grid.blocks') : {};
  const plates = grid ? dupCheck(Array.isArray(grid.plates) ? grid.plates : [], 'grid.plates') : {};
  const lasers = grid ? dupCheck(Array.isArray(grid.lasers) ? grid.lasers : [], 'grid.lasers') : {};
  const mirrors = grid ? dupCheck(Array.isArray(grid.mirrors) ? grid.mirrors : [], 'grid.mirrors') : {};
  const sensors = grid ? dupCheck(Array.isArray(grid.sensors) ? grid.sensors : [], 'grid.sensors') : {};
  (function () {
    const seen: Record<string, string> = {};
    const groups: Array<[string, Record<string, Loose>]> = [['element', elements], ['feature', features], ['block', blocks], ['plate', plates],
      ['laser', lasers], ['mirror', mirrors], ['sensor', sensors]];
    for (const pair of groups) {
      for (const id of Object.keys(pair[1])) {
        if (seen[id]) add(pair[0] === 'feature' ? 'features' : pair[0] === 'element' ? 'elements' : 'grid', 'PART_ID_CLASH',
          "Id '" + id + "' is used by a " + seen[id] + ' and a ' + pair[0] + ' (elements, features, blocks and plates share one namespace).', 'error');
        else seen[id] = pair[0];
      }
    }
  })();
  const gInfo = gridInfo(p);
  const abilityIds: Record<string, PuzzleAbilityDefinition> = {};
  for (const a of abilities) if (a && a.id) abilityIds[a.id] = a;
  const epochs = asList(p.epochs);
  const campaignEpochs: string[] = c.epochIds || [];
  const itemTags: Record<string, string[]> = c.itemKeyTags || {};
  const grantTags: Record<string, boolean> = {};
  for (const a of abilities) for (const t of (a && a.grantedByKeyTags) || []) grantTags[t] = true;

  function checkZone(path: string, z: Loose, required: boolean): void {
    if (z === undefined || z === null || z === '') {
      if (required) add(path, 'MISSING_ZONE', 'A zone is required here.', 'error');
      return;
    }
    if (!zones[z]) add(path, 'UNKNOWN_ZONE', "Unknown zone '" + z + "'.", 'error');
  }
  function checkStates(path: string, st: Loose): void {
    if (st === undefined) return;
    if (!st || typeof st !== 'object' || Array.isArray(st)) { add(path, 'BAD_STATES', 'states must map element id -> state.', 'error'); return; }
    for (const el of Object.keys(st)) {
      const e = elements[el];
      if (!e && blocks[el]) {
        for (const v of asList(st[el])) {
          const c = parseCell(v);
          if (!c || !gridTile(gInfo, c[0], c[1])) add(path + '.' + el, 'BAD_BLOCK_STATE', "Block '" + el + "' states are cells like \"3,2\" or \"sunk:3,2\" inside the grid.", 'error');
        }
        continue;
      }
      if (!e && plates[el]) {
        for (const v of asList(st[el])) if (v !== 'up' && v !== 'pressed') add(path + '.' + el, 'UNKNOWN_STATE', "Plate '" + el + "' is either up or pressed.", 'error');
        continue;
      }
      if (!e && (lasers[el] || sensors[el] || mirrors[el] || el === '@shield')) {
        const allowed = lasers[el] ? ['on', 'broken'] : sensors[el] ? ['dark', 'lit']
          : mirrors[el] ? (mirrors[el].angles && mirrors[el].angles.length ? mirrors[el].angles : [mirrors[el].angle])
          : ['down'].concat((grid && grid.shield && grid.shield.angles) || ['/', '\\']);
        for (const v of asList(st[el])) {
          if (allowed.indexOf(v) < 0) add(path + '.' + el, 'UNKNOWN_STATE', "'" + el + "' can be " + allowed.join(' / ') + ' (not ' + v + ').', 'error');
        }
        continue;
      }
      if (!e) { add(path + '.' + el, 'UNKNOWN_ELEMENT', "Unknown element '" + el + "'.", 'error'); continue; }
      for (const s of asList(st[el])) {
        if ((e.states || []).indexOf(s) < 0) add(path + '.' + el, 'UNKNOWN_STATE', "Element '" + el + "' has no state '" + s + "'.", 'error');
      }
    }
  }
  function checkKeyTag(path: string, t: string): void {
    if (!itemTags[t] || itemTags[t]!.length === 0) {
      add(path, 'KEY_TAG_NO_ITEM', "No item in items.json carries key tag '" + t + "' yet — this route cannot be played in game.", 'warning');
    }
  }
  function checkAbility(path: string, a: string): void {
    const def = abilityIds[a];
    if (!def) { add(path, 'UNKNOWN_ABILITY', "Unknown ability '" + a + "'.", 'error'); return; }
    if (!def.baseline) {
      const tags = def.grantedByKeyTags || [];
      if (tags.length === 0) add(path, 'ABILITY_NOT_GRANTED', "Ability '" + a + "' is not baseline and no key tag grants it.", 'warning');
      else if (!tags.some(function (t) { return itemTags[t] && itemTags[t]!.length > 0; })) {
        add(path, 'ABILITY_NO_ITEM', "Ability '" + a + "' needs an item tagged " + tags.join(' / ') + ' — none exists in items.json yet.', 'warning');
      }
    }
  }

  // Zones
  p.zones.forEach(function (z: Loose, i: number) {
    if (!z) return;
    if (typeof z.elevation !== 'number' || !isFinite(z.elevation) || z.elevation < 0 || Math.floor(z.elevation) !== z.elevation) {
      add('zones[' + i + '].elevation', 'BAD_ELEVATION', 'elevation must be a whole number >= 0.', 'error');
    }
    if (z.layout && (z.layout.x !== undefined || z.layout.width !== undefined)) {
      if (typeof z.layout.x !== 'number' || typeof z.layout.width !== 'number' || z.layout.width <= 0) {
        add('zones[' + i + '].layout', 'BAD_LAYOUT', 'zone layout needs numeric x and width > 0.', 'error');
      } else if (p.layout && typeof p.layout.width === 'number') {
        const half = p.layout.width / 2;
        if (z.layout.x - z.layout.width / 2 < -half - 1e-6 || z.layout.x + z.layout.width / 2 > half + 1e-6) {
          add('zones[' + i + '].layout', 'OUTSIDE_FOOTPRINT', "Zone '" + z.id + "' extends outside the puzzle footprint.", 'warning');
        }
      }
    }
  });
  checkZone('start', p.start, true);

  // Elements
  p.elements.forEach(function (e: Loose, i: number) {
    if (!e) return;
    const path = 'elements[' + i + ']';
    if (!Array.isArray(e.states) || e.states.length === 0) add(path + '.states', 'NO_STATES', 'An element needs at least one state.', 'error');
    else {
      const seen: Record<string, boolean> = {};
      for (const s of e.states) { if (seen[s]) add(path + '.states', 'DUPLICATE_STATE', "Duplicate state '" + s + "'.", 'error'); seen[s] = true; }
      if (e.states.indexOf(e.initial) < 0) add(path + '.initial', 'BAD_INITIAL', "initial '" + e.initial + "' is not one of its states.", 'error');
    }
    if (typeof e.kind !== 'string' || !e.kind) add(path + '.kind', 'MISSING_KIND', 'kind is required (boulder, stairs, lift, …).', 'error');
    checkZone(path + '.zone', e.zone, true);
    (e.epochShifts || []).forEach(function (sh: Loose, j: number) {
      const sp = path + '.epochShifts[' + j + ']';
      if (epochs.length < 2) add(sp, 'SHIFT_WITHOUT_EPOCHS', 'epochShifts only apply to puzzles that list 2+ epochs.', 'warning');
      if ((e.states || []).indexOf(sh && sh.from) < 0) add(sp + '.from', 'UNKNOWN_STATE', "No state '" + (sh && sh.from) + "'.", 'error');
      if ((e.states || []).indexOf(sh && sh.to) < 0) add(sp + '.to', 'UNKNOWN_STATE', "No state '" + (sh && sh.to) + "'.", 'error');
      if (sh && sh.toEpoch && epochs.indexOf(sh.toEpoch) < 0) add(sp + '.toEpoch', 'UNKNOWN_EPOCH', "toEpoch '" + sh.toEpoch + "' is not in this puzzle's epochs.", 'error');
    });
    if (e.layout && e.layout.byState) {
      for (const s of Object.keys(e.layout.byState)) {
        if ((e.states || []).indexOf(s) < 0) add(path + '.layout.byState.' + s, 'UNKNOWN_STATE', "No state '" + s + "'.", 'error');
      }
    }
  });

  // Actions
  const referenced: Record<string, boolean> = {};
  p.actions.forEach(function (a: Loose, i: number) {
    if (!a) return;
    const path = 'actions[' + i + ']';
    if (a.to !== undefined) {
      checkZone(path + '.at', a.at, true);
      checkZone(path + '.to', a.to, true);
      if (a.at && a.at === a.to) add(path + '.to', 'SELF_MOVE', 'A move must change zone.', 'error');
    } else {
      checkZone(path + '.at', a.at, false);
      if (a.twoWay) add(path + '.twoWay', 'TWOWAY_INTERACTION', 'twoWay only applies to moves (actions with `to`).', 'warning');
      if (!a.sets || Object.keys(a.sets).length === 0) add(path, 'INTERACTION_NO_EFFECT', 'An interaction without `to` should `sets` something.', 'warning');
    }
    if (a.target !== undefined) {
      if (!elements[a.target]) add(path + '.target', 'UNKNOWN_ELEMENT', "Unknown element '" + a.target + "'.", 'error');
      else referenced[a.target] = true;
    }
    const n = a.needs || {};
    for (const ab of asList(n.abilities)) checkAbility(path + '.needs.abilities', ab);
    for (const t of asList(n.keyTags)) checkKeyTag(path + '.needs.keyTags', t);
    checkStates(path + '.needs.states', n.states);
    for (const k of Object.keys(n.states || {})) referenced[k] = true;
    for (const ep of asList(n.epochs)) {
      if (epochs.indexOf(ep) < 0) add(path + '.needs.epochs', 'UNKNOWN_EPOCH', "Epoch '" + ep + "' is not in this puzzle's epochs.", 'error');
    }
    if (a.sets !== undefined) {
      checkStates(path + '.sets', a.sets);
      for (const k of Object.keys(a.sets || {})) {
        referenced[k] = true;
        if (Array.isArray(a.sets[k])) add(path + '.sets.' + k, 'BAD_SET', 'sets takes a single state per element.', 'error');
      }
    }
    for (const key of ['atCell', 'toCell']) {
      if (a[key] === undefined) continue;
      const zoneOfCell = key === 'atCell' ? a.at : a.to;
      const c = cellKey(a[key]) ? parseCell(cellKey(a[key])) : null;
      if (!gInfo || zoneOfCell !== gInfo.zone) add(path + '.' + key, 'CELL_OUTSIDE_GRID', key + ' only applies when ' + (key === 'atCell' ? 'at' : 'to') + ' is the grid zone.', 'error');
      else if (!c) add(path + '.' + key, 'BAD_CELL', key + ' must be [x, y].', 'error');
      else {
        const t = gridTile(gInfo, c[0], c[1]);
        if (t === null || t === '#') add(path + '.' + key, 'BAD_CELL', 'Cell ' + c.join(',') + ' is ' + (t === null ? 'outside the grid' : 'a wall') + '.', 'error');
      }
    }
    if (a.animation && puzzleDefaults().animations.indexOf(a.animation) < 0) {
      add(path + '.animation', 'UNKNOWN_ANIMATION', "Unknown animation '" + a.animation + "' (preview falls back to walk).", 'info');
    }
  });
  for (const k of Object.keys((p.goal && p.goal.states) || {})) referenced[k] = true;
  // Triggers
  (Array.isArray(p.triggers) ? p.triggers : []).forEach(function (t: Loose, i: number) {
    const path = 'triggers[' + i + ']';
    if (!t || typeof t.id !== 'string' || !t.id) { add(path + '.id', 'MISSING_ID', 'Trigger needs an id.', 'error'); return; }
    if (!t.when || Object.keys(t.when).length === 0) add(path + '.when', 'EMPTY_TRIGGER', 'A trigger needs at least one `when` condition.', 'error');
    checkStates(path + '.when', t.when);
    checkStates(path + '.sets', t.sets);
    for (const k of Object.keys(t.when || {})) referenced[k] = true;
    for (const k of Object.keys(t.sets || {})) {
      referenced[k] = true;
      if (!elements[k]) add(path + '.sets.' + k, 'TRIGGER_SETS_PHYSICAL', 'Triggers can only set elements (blocks and plates move physically).', 'error');
    }
  });
  if (p.triggers !== undefined && !Array.isArray(p.triggers)) add('triggers', 'NOT_ARRAY', 'triggers must be an array.', 'error');

  // Grid
  if (grid) {
    if (!Array.isArray(grid.map) || grid.map.length === 0) add('grid.map', 'BAD_GRID', 'grid.map needs at least one row.', 'error');
    else {
      const w = String(grid.map[0]).length;
      grid.map.forEach(function (row: Loose, y: number) {
        const r = String(row);
        if (r.length !== w) add('grid.map[' + y + ']', 'BAD_GRID', 'Every row must be ' + w + ' cells wide.', 'error');
        if (!/^[#.~]*$/.test(r)) add('grid.map[' + y + ']', 'BAD_GRID', "Cells are '#' (wall), '.' (floor) or '~' (pit).", 'error');
      });
    }
    checkZone('grid.zone', grid.zone, true);
    const onFloor = function (path: string, c: Loose, what: string): string | null {
      const k = cellKey(c);
      const xy = k ? parseCell(k) : null;
      if (!xy) { add(path, 'BAD_CELL', what + ' needs a cell [x, y].', 'error'); return null; }
      const t = gridTile(gInfo, xy[0], xy[1]);
      if (t !== '.') { add(path, 'BAD_CELL', what + ' at ' + k + ' must be on floor (is ' + (t === null ? 'outside' : t === '#' ? 'wall' : 'pit') + ').', 'error'); return null; }
      return k;
    };
    const entry = onFloor('grid.entry', grid.entry, 'The entry');
    const taken: Record<string, string> = {};
    (grid.blocks || []).forEach(function (b: Loose, i: number) {
      const k = onFloor('grid.blocks[' + i + '].at', b && b.at, "Block '" + (b && b.id) + "'");
      if (!k) return;
      if (taken[k]) add('grid.blocks[' + i + '].at', 'BAD_CELL', 'Two blocks start on ' + k + '.', 'error');
      if (k === entry) add('grid.blocks[' + i + '].at', 'BAD_CELL', 'A block starts on the entry cell.', 'error');
      taken[k] = b.id;
    });
    (grid.plates || []).forEach(function (pl: Loose, i: number) { onFloor('grid.plates[' + i + '].at', pl && pl.at, "Plate '" + (pl && pl.id) + "'"); });
    // Beam fittings: emitters and light switches may sit in walls; mirrors stand on floor. One fitting per cell.
    const angleOk = ['/', '\\', '|', '-'];
    const fitted: Record<string, string> = {};
    const fitting = function (path: string, f: Loose, what: string, wallOk: boolean): void {
      const k = cellKey(f && f.at);
      const xy = k ? parseCell(k) : null;
      if (!xy) { add(path, 'BAD_CELL', what + ' needs a cell [x, y].', 'error'); return; }
      const t = gridTile(gInfo, xy[0], xy[1]);
      if (t === null || (t === '#' && !wallOk) || t === '~') { add(path, 'BAD_CELL', what + ' at ' + k + ' must be on ' + (wallOk ? 'floor or a wall' : 'floor') + '.', 'error'); return; }
      const key = k as string;
      if (fitted[key] || taken[key] || key === entry) add(path, 'BAD_CELL', what + ' at ' + key + ' shares its cell with ' + (fitted[key] || taken[key] || 'the entry') + '.', 'error');
      fitted[key] = f.id;
    };
    (grid.lasers || []).forEach(function (L: Loose, i: number) {
      fitting('grid.lasers[' + i + '].at', L, "Emitter '" + (L && L.id) + "'", true);
      if (!L || ['N', 'E', 'S', 'W'].indexOf(L.dir) < 0) add('grid.lasers[' + i + '].dir', 'BAD_DIR', 'dir must be N, E, S or W.', 'error');
    });
    (grid.mirrors || []).forEach(function (m: Loose, i: number) {
      fitting('grid.mirrors[' + i + '].at', m, "Mirror '" + (m && m.id) + "'", false);
      if (!m || angleOk.indexOf(m.angle) < 0) add('grid.mirrors[' + i + '].angle', 'BAD_ANGLE', "angle must be '/', '\\', '|' or '-'.", 'error');
      for (const a of (m && m.angles) || []) if (angleOk.indexOf(a) < 0) add('grid.mirrors[' + i + '].angles', 'BAD_ANGLE', "Unknown angle '" + a + "'.", 'error');
      if (m && m.angles && m.angles.length && m.angles.indexOf(m.angle) < 0) add('grid.mirrors[' + i + '].angle', 'BAD_ANGLE', 'The starting angle must be one of its angles.', 'error');
    });
    (grid.sensors || []).forEach(function (sn: Loose, i: number) { fitting('grid.sensors[' + i + '].at', sn, "Light switch '" + (sn && sn.id) + "'", true); });
    if (grid.shield) {
      if (!grid.shield.keyTag) add('grid.shield.keyTag', 'MISSING_KEY_TAG', 'The shield needs the item key tag that provides it.', 'error');
      else checkKeyTag('grid.shield.keyTag', grid.shield.keyTag);
      for (const a of grid.shield.angles || []) if (angleOk.indexOf(a) < 0) add('grid.shield.angles', 'BAD_ANGLE', "Unknown angle '" + a + "'.", 'error');
    }
    if ((grid.lasers || []).length === 0 && ((grid.mirrors || []).length > 0 || (grid.sensors || []).length > 0)) {
      add('grid.lasers', 'NO_EMITTER', 'Mirrors and light switches do nothing without an emitter.', 'warning');
    }
    (grid.sensors || []).forEach(function (sn: Loose, i: number) {
      if (sn && sn.id && !referenced[sn.id]) add('grid.sensors[' + i + ']', 'UNUSED_SENSOR', "Light switch '" + sn.id + "' is not used by any trigger, action or goal.", 'warning');
    });
    if (!Array.isArray(grid.blocks)) add('grid.blocks', 'NOT_ARRAY', 'grid.blocks must be an array (can be empty).', 'error');
    (grid.plates || []).forEach(function (pl: Loose, i: number) {
      if (pl && pl.id && !referenced[pl.id]) add('grid.plates[' + i + ']', 'UNUSED_PLATE', "Plate '" + pl.id + "' is not used by any trigger, action or goal.", 'warning');
    });
  }
  p.elements.forEach(function (e: Loose, i: number) {
    if (e && e.id && !referenced[e.id]) add('elements[' + i + ']', 'UNUSED_ELEMENT', "Element '" + e.id + "' is not used by any action.", 'warning');
    if (e && e.layout && e.layout.cell !== undefined) {
      const c = parseCell(cellKey(e.layout.cell));
      if (!gInfo || e.zone !== gInfo.zone) add('elements[' + i + '].layout.cell', 'CELL_OUTSIDE_GRID', 'layout.cell only applies to elements in the grid zone.', 'warning');
      else if (!c || gridTile(gInfo, c[0], c[1]) === null) add('elements[' + i + '].layout.cell', 'BAD_CELL', 'layout.cell must be inside the grid.', 'error');
    }
  });

  // Goal
  const g = p.goal || {};
  if (!p.goal || (!g.zone && (!g.states || Object.keys(g.states).length === 0))) {
    add('goal', 'MISSING_GOAL', 'goal needs a zone and/or element states.', 'error');
  }
  if (g.zone) checkZone('goal.zone', g.zone, true);
  checkStates('goal.states', g.states);

  // Epochs
  epochs.forEach(function (ep, i) {
    if (campaignEpochs.length > 0 && campaignEpochs.indexOf(ep) < 0) add('epochs[' + i + ']', 'UNKNOWN_EPOCH', "Epoch '" + ep + "' is not in epochs.json.", 'error');
  });
  if (campaignEpochs.length > 0) {
    const idx = epochs.map(function (ep) { return campaignEpochs.indexOf(ep); }).filter(function (x) { return x >= 0; });
    for (let i = 1; i < idx.length; i++) if (idx[i]! <= idx[i - 1]!) { add('epochs', 'EPOCH_ORDER', 'epochs must follow the campaign loop order.', 'error'); break; }
  }
  if (epochs.length === 1) add('epochs', 'SINGLE_EPOCH', 'A single epoch behaves like no epochs; list 2+ to span the loop.', 'info');

  // Features
  (p.features || []).forEach(function (f: Loose, i: number) {
    if (!f) return;
    const path = 'features[' + i + ']';
    if (typeof f.type !== 'string' || !f.type) add(path + '.type', 'MISSING_TYPE', 'Feature type is required (cliff, tallCliff, …).', 'error');
    else if (c.setPieceTypes && c.setPieceTypes.length > 0 && c.setPieceTypes.indexOf(f.type) < 0) {
      add(path + '.type', 'UNKNOWN_SET_PIECE', "'" + f.type + "' is not a Stage Studio set piece type.", 'warning');
    }
    if (f.zone !== undefined) checkZone(path + '.zone', f.zone, true);
  });

  // Solutions
  const partIds: Record<string, boolean> = {};
  for (const id of Object.keys(elements)) partIds[id] = true;
  for (const id of Object.keys(features)) partIds[id] = true;
  for (const id of Object.keys(blocks)) partIds[id] = true;
  for (const id of Object.keys(plates)) partIds[id] = true;
  for (const id of Object.keys(lasers)) partIds[id] = true;
  for (const id of Object.keys(mirrors)) partIds[id] = true;
  for (const id of Object.keys(sensors)) partIds[id] = true;
  if (p.solutions.length === 0) add('solutions', 'NO_SOLUTIONS', 'Declare at least one solution (route).', 'error');
  p.solutions.forEach(function (s: Loose, i: number) {
    if (!s) return;
    const path = 'solutions[' + i + ']';
    if (typeof s.name !== 'string' || !s.name) add(path + '.name', 'MISSING_NAME', 'Solution name is required.', 'error');
    const l = s.loadout || {};
    if (!s.loadout) add(path + '.loadout', 'MISSING_LOADOUT', 'loadout is required ({} = baseline only).', 'error');
    for (const ab of asList(l.abilities)) checkAbility(path + '.loadout.abilities', ab);
    for (const t of asList(l.keyTags)) {
      if (!grantTags[t]) checkKeyTag(path + '.loadout.keyTags', t);
    }
    for (const part of asList(s.parts)) {
      if (!partIds[part]) add(path + '.parts', 'UNKNOWN_PART', "Unknown part '" + part + "' (must be an element, feature, block or plate id).", 'error');
    }
    for (const st of asList(s.steps)) {
      const base = st.replace(/@back$/, '');
      const gridStep = /^@walk:[NESW]$/.test(st) || /^@push:.+:[NESW]$/.test(st) || st === '@reset' || /^@rotate:.+$/.test(st) || /^@shield:.+$/.test(st);
      if (st !== '@epoch' && !gridStep && !actions[base]) add(path + '.steps', 'UNKNOWN_ACTION', "Unknown action '" + st + "'.", 'error');
    }
  });
  const v = p.variation || {};
  if (v.minSolutions !== undefined && (typeof v.minSolutions !== 'number' || v.minSolutions < 1 || v.minSolutions > p.solutions.length)) {
    add('variation.minSolutions', 'BAD_MIN_SOLUTIONS', 'minSolutions must be between 1 and the number of solutions.', 'error');
  }
  if (v.maxSolutions !== undefined && (typeof v.maxSolutions !== 'number' || v.maxSolutions < (v.minSolutions || 1))) {
    add('variation.maxSolutions', 'BAD_MAX_SOLUTIONS', 'maxSolutions must be >= minSolutions.', 'error');
  }

  // Placement / layout / slots
  const pl = p.placement || {};
  for (const b of asList(pl.biomeIds)) {
    if (c.biomeIds && c.biomeIds.length > 0 && c.biomeIds.indexOf(b) < 0) add('placement.biomeIds', 'UNKNOWN_BIOME', "Biome '" + b + "' is not in epochs.json.", 'error');
  }
  if (p.layout && (typeof p.layout.width !== 'number' || typeof p.layout.depth !== 'number' || p.layout.width <= 0 || p.layout.depth <= 0)) {
    add('layout', 'BAD_LAYOUT', 'layout needs width and depth > 0.', 'error');
  }
  (p.rewardSlots || []).forEach(function (r: Loose, i: number) {
    if (!r || !r.id) add('rewardSlots[' + i + '].id', 'MISSING_ID', 'Reward slot needs an id.', 'error');
    checkZone('rewardSlots[' + i + '].zone', r && r.zone, true);
  });
  for (const f of asList(p.setsFlags)) {
    if (!/^[a-z0-9_]+(:[a-z0-9_]+)?$/.test(f)) add('setsFlags', 'BAD_FLAG', "Flag '" + f + "' should look like puzzle_id:flag_name.", 'warning');
  }

  // Errors that do not break the solver (names, step lists, parts, layout, placement) still let
  // the analysis run, so a half-edited puzzle keeps showing what works.
  const solverSafe = ['BAD_ID', 'MISSING_NAME', 'UNKNOWN_ACTION', 'UNKNOWN_PART', 'MISSING_LOADOUT', 'BAD_MIN_SOLUTIONS',
    'BAD_MAX_SOLUTIONS', 'UNKNOWN_BIOME', 'BAD_LAYOUT', 'MISSING_TYPE', 'MISSING_KIND', 'PART_ID_CLASH', 'NO_SOLUTIONS', 'SELF_MOVE',
    'EMPTY_TRIGGER', 'UNUSED_PLATE', 'UNUSED_SENSOR', 'NO_EMITTER', 'KEY_TAG_NO_ITEM'];
  const fatal = issues.some(function (i) { return i.severity === 'error' && solverSafe.indexOf(i.code) < 0; });
  if (fatal) return { valid: false, issues: issues, analysis: null, playable: false };
  // ctx.skipAnalysis: structural checks only (instant) — the builder runs the solver analysis in a worker.
  if (c.skipAnalysis) return { valid: !issues.some(function (i) { return i.severity === 'error'; }), issues: issues, analysis: null, playable: true };

  // ---- Solver analysis (one memo: identical explorations are shared)
  const memo: Loose = {};
  c = Object.assign({}, c, { memo: memo });
  const all = puzzleVariant(p, null);
  const allAtoms = puzzleAtoms(p, abilities);
  const fullSolve = solvePuzzle(p, { abilities: abilities, variant: all, loadout: atomsToLoadout(allAtoms), memo: memo });
  if (!fullSolve.solved) {
    add('goal', 'GOAL_UNREACHABLE', fullSolve.truncated ? 'Goal not found before the state limit was hit.' : 'The goal cannot be reached even with every ability and item.', 'error');
  }
  const sols: Loose[] = [];
  p.solutions.forEach(function (s: Loose, i: number) {
    const r = analyzeSolution(p, s.id, c);
    sols.push(r);
    const path = 'solutions[' + i + ']';
    if (!r.solved) {
      add(path, 'SOLUTION_FAILS', "Route '" + s.id + "' cannot reach the goal with its loadout (" + describeAtoms(r.atoms) + ') using only core + its parts.' +
        (asList(s.parts).length === 0 ? ' Does it need parts listed?' : ''), 'error');
    } else {
      if (r.stepsCheck && !r.stepsCheck.ok) add(path + '.steps', 'STEPS_FAIL', 'Declared steps do not work: ' + r.stepsCheck.message + '.', 'error');
      for (const u of r.unnecessary) {
        add(path + '.loadout', 'LOADOUT_UNNEEDED', "Route '" + s.id + "' also works without " + describeAtoms([u]) + '.', 'warning');
      }
      for (const alt of r.alternatives) {
        add(path, 'ROUTE_SHORTCUT', "Route '" + s.id + "' (with only its own parts) can also be beaten with " + describeAtoms(alt) + ' — list those parts on another route or gate them.', 'warning');
      }
      const idle = r.parts.filter(function (part: string) {
        if (elements[part] || blocks[part]) return r.touchedElements.indexOf(part) < 0;
        if (plates[part] || lasers[part] || mirrors[part] || sensors[part]) return false;
        const f = features[part];
        return !!f && (!f.zone || r.visitedZones.indexOf(f.zone) < 0);
      });
      if (idle.length > 0) add(path + '.parts', 'IDLE_PART', "Route '" + s.id + "' lists " + idle.join(', ') + ' but its shortest path never uses them.', 'info');
    }
  });
  // Routes kept together must not get in each other's way (a crate or mirror of one route can block another).
  const okIds = sols.filter(function (r) { return r && r.solved; });
  for (let i = 0; i < okIds.length; i++) {
    for (let j = i + 1; j < okIds.length; j++) {
      const pair = [okIds[i].id, okIds[j].id];
      const both = puzzleVariant(p, pair);
      for (const r of [okIds[i], okIds[j]]) {
        const res = explorePuzzle(p, { abilities: abilities, variant: both, loadout: atomsToLoadout(r.atoms), memo: memo, stopAtGoal: true });
        if (res.goals.length === 0) {
          const other = r === okIds[i] ? okIds[j] : okIds[i];
          add('solutions', 'ROUTE_CONFLICT', "Route '" + r.id + "' stops working when '" + other.id + "' is built too — its parts get in the way. A generator keeping both would strand a player who only has " + describeAtoms(r.atoms) + '.', 'error');
        }
      }
    }
  }
  // Core shortcuts: what beats the puzzle when no route-specific part is built.
  const core = puzzleVariant(p, []);
  const coreMins = minimalLoadouts(p, { abilities: abilities, variant: core, memo: memo });
  const partless = sols.filter(function (r) { return r.parts.length === 0; }).map(function (r) { return r.atoms.join('|'); });
  const coreShortcuts = coreMins.loadouts.filter(function (l: string[]) { return partless.indexOf(l.join('|')) < 0; });
  for (const l of coreShortcuts) {
    add('solutions', 'CORE_SHORTCUT', 'Even with no route parts built the goal is reachable with ' + describeAtoms(l) + ' — no variant can remove this way up.', 'warning');
  }
  const fullMins = minimalLoadouts(p, { abilities: abilities, variant: all, memo: memo });
  // Dead ends per route (a player holding just that loadout).
  const deadEnds: Loose[] = [];
  const seenDead: Record<string, boolean> = {};
  sols.forEach(function (r) {
    if (!r.solved) return;
    const ex = explorePuzzle(p, { abilities: abilities, variant: puzzleVariant(p, [r.id]), loadout: atomsToLoadout(r.atoms), memo: memo });
    let reported = 0;
    for (const d of ex.deadEnds) {
      const node = ex.nodes[d];
      if (seenDead[node.key]) continue;
      seenDead[node.key] = true;
      const path = puzzlePathTo(ex, d);
      deadEnds.push({ solution: r.id, path: path, state: node.state });
      if (reported < 3) {
        add('solutions', 'DEAD_END', "Soft-lock on route '" + r.id + "': after " + summarizePath(path).join(' → ') + ' the goal can no longer be reached.', 'warning');
      }
      reported++;
    }
    if (reported > 3) {
      add('solutions', 'DEAD_END', "Route '" + r.id + "' has " + reported + ' soft-lock states in total' + (gInfo && !gInfo.resettable ? ' — consider grid.resettable.' : '.'), 'warning');
    }
  });
  // Reachable zones with everything.
  const exAll = explorePuzzle(p, { abilities: abilities, variant: all, loadout: atomsToLoadout(allAtoms), memo: memo });
  const reached: Record<string, boolean> = {};
  for (const n of exAll.nodes) reached[n.state.zone] = true;
  p.zones.forEach(function (z: Loose, i: number) {
    if (!reached[z.id]) add('zones[' + i + ']', 'UNREACHABLE_ZONE', "Zone '" + z.id + "' can never be reached.", 'warning');
  });
  const minS = v.minSolutions || 1;
  if (p.solutions.length < 2) add('solutions', 'SINGLE_ROUTE', 'Only one route — puzzles should offer multiple ways to solve.', 'info');
  const ok = !issues.some(function (i) { return i.severity === 'error'; });
  return {
    valid: ok,
    playable: true,
    issues: issues,
    analysis: {
      atoms: allAtoms,
      minimalLoadouts: fullMins.loadouts,
      coreShortcuts: coreShortcuts,
      solutions: sols,
      deadEnds: deadEnds,
      reachableZones: Object.keys(reached).sort(),
      minSolutions: minS,
      exploredStates: exAll.nodes.length,
      truncated: exAll.truncated,
    },
  };
}

/** Validates a whole puzzles.json: abilities, duplicate puzzle ids and every puzzle. */
export function validatePuzzleFile(file: PuzzlesFile, ctx: PuzzleContext): Loose {
  const issues: PuzzleIssue[] = [];
  const c: Loose = Object.assign({}, ctx || {});
  const f: Loose = file;
  if (!f || typeof f !== 'object') {
    return { valid: false, issues: [{ path: '', code: 'FILE_NOT_OBJECT', message: 'puzzles.json must be an object.', severity: 'error' }], puzzles: {} };
  }
  if (!Array.isArray(f.abilities)) issues.push({ path: 'abilities', code: 'NOT_ARRAY', message: 'abilities must be an array.', severity: 'error' });
  if (!Array.isArray(f.puzzles)) issues.push({ path: 'puzzles', code: 'NOT_ARRAY', message: 'puzzles must be an array.', severity: 'error' });
  if (f.levelHeight !== undefined && (typeof f.levelHeight !== 'number' || f.levelHeight <= 0)) {
    issues.push({ path: 'levelHeight', code: 'BAD_LEVEL_HEIGHT', message: 'levelHeight must be > 0.', severity: 'error' });
  }
  const abilities: Loose[] = Array.isArray(f.abilities) ? f.abilities : [];
  const seenA: Record<string, boolean> = {};
  abilities.forEach(function (a, i) {
    if (!a || typeof a.id !== 'string' || !a.id) { issues.push({ path: 'abilities[' + i + ']', code: 'MISSING_ID', message: 'Ability needs an id.', severity: 'error' }); return; }
    if (seenA[a.id]) issues.push({ path: 'abilities[' + i + ']', code: 'DUPLICATE_ID', message: "Duplicate ability '" + a.id + "'.", severity: 'error' });
    seenA[a.id] = true;
    if (typeof a.baseline !== 'boolean') issues.push({ path: 'abilities[' + i + '].baseline', code: 'MISSING_BASELINE', message: 'baseline must be true or false.', severity: 'error' });
    if (a.baseline && (a.grantedByKeyTags || []).length > 0) issues.push({ path: 'abilities[' + i + '].grantedByKeyTags', code: 'BASELINE_GRANTED', message: 'Baseline abilities are always available; grantedByKeyTags is ignored.', severity: 'info' });
  });
  c.abilities = abilities;
  if (f.levelHeight !== undefined) c.levelHeight = f.levelHeight;
  const results: Record<string, Loose> = {};
  const seenP: Record<string, boolean> = {};
  (Array.isArray(f.puzzles) ? f.puzzles : []).forEach(function (p: Loose, i: number) {
    const id = p && p.id;
    if (id && seenP[id]) issues.push({ path: 'puzzles[' + i + '].id', code: 'DUPLICATE_ID', message: "Duplicate puzzle '" + id + "'.", severity: 'error' });
    if (id) seenP[id] = true;
    const r = validatePuzzle(p, c);
    results[id || '#' + i] = r;
    for (const is of r.issues) issues.push({ path: 'puzzles[' + i + ']' + (is.path ? '.' + is.path : ''), code: is.code, message: is.message, severity: is.severity });
  });
  return { valid: !issues.some(function (i) { return i.severity === 'error'; }), issues: issues, puzzles: results };
}

// ---------------------------------------------------------------------------------------------
// Layout & placement

/**
 * Resolved side-view layout (stage units, x from the footprint centre, y up):
 * zones get x0/x1/y, features rectangles, elements a position per state. Missing hints are
 * filled in automatically so every puzzle can be previewed.
 */
export function layoutPuzzle(puzzle: PuzzleDefinition, opts: Loose): Loose {
  const o = opts || {};
  const p: Loose = puzzle || {};
  const lh = (p.layout && p.layout.levelHeight) || o.levelHeight || puzzleDefaults().levelHeight;
  const zones: Loose[] = (p.zones || []).filter(function (z: Loose) { return !!z; });
  const hasX = function (z: Loose): boolean { return !!z.layout && typeof z.layout.x === 'number' && typeof z.layout.width === 'number'; };
  const auto = zones.filter(function (z) { return !hasX(z); });
  const width = (p.layout && p.layout.width) || Math.max(8, zones.length * 4);
  const depth = (p.layout && p.layout.depth) || 6;
  const out: Loose = { width: width, depth: depth, levelHeight: lh, zones: {}, features: [], elements: {} };
  // Auto zones: sorted by elevation, evenly spread left → right.
  const sorted = auto.slice().sort(function (a, b) { return a.elevation - b.elevation; });
  sorted.forEach(function (z, i) {
    const w = width / Math.max(1, sorted.length);
    const x0 = -width / 2 + i * w;
    out.zones[z.id] = { id: z.id, x0: x0, x1: x0 + w, y: Math.round(z.elevation * lh * 1000) / 1000, z: 0, auto: true };
  });
  for (const z of zones) {
    if (!hasX(z)) continue;
    out.zones[z.id] = {
      id: z.id, x0: z.layout.x - z.layout.width / 2, x1: z.layout.x + z.layout.width / 2,
      y: Math.round(z.elevation * lh * 1000) / 1000, z: z.layout.z || 0, auto: false,
    };
  }
  for (const f of p.features || []) {
    if (!f) continue;
    const zl = f.zone ? out.zones[f.zone] : null;
    const zone = (p.zones || []).find(function (z: Loose) { return z && z.id === f.zone; });
    const height = Math.max(f.minHeight || 0, zone ? zone.elevation * lh : 0);
    const fl = f.layout || {};
    const w = fl.width || (zl ? zl.x1 - zl.x0 : 3);
    const x = fl.x !== undefined ? fl.x : zl ? (zl.x0 + zl.x1) / 2 : 0;
    out.features.push({ id: f.id, type: f.type, zone: f.zone || null, x0: x - w / 2, x1: x + w / 2, height: Math.round(height * 1000) / 1000, z: fl.z || 0, depth: fl.depth || 2 });
  }
  const els: Loose[] = (p.elements || []).filter(function (e: Loose) { return !!e; });
  const perZone: Record<string, number> = {};
  for (const e of els) {
    const zl = out.zones[e.zone] || { x0: -1, x1: 1, y: 0 };
    const l = e.layout || null;
    let x;
    if (l && typeof l.x === 'number') x = l.x;
    else {
      const k = perZone[e.zone] || 0;
      perZone[e.zone] = k + 1;
      x = zl.x0 + (zl.x1 - zl.x0) * (0.25 + 0.2 * k);
    }
    const base = { x: x, y: zl.y, z: (l && l.z) || 0, width: (l && l.width) || 1.2, height: (l && l.height) || 1.2 };
    const byState: Loose = {};
    for (const s of e.states || []) {
      const ov = (l && l.byState && l.byState[s]) || {};
      byState[s] = Object.assign({}, base, ov);
    }
    out.elements[e.id] = { id: e.id, kind: e.kind, zone: e.zone, base: base, byState: byState };
  }
  return out;
}

/** Default covering for a biome's generated cliffs. */
export function biomeCovering(biomeId: string): string {
  if (biomeId === 'desert') return 'sand';
  if (biomeId === 'tundra') return 'snow';
  if (biomeId === 'fire_mountain') return 'stone';
  if (biomeId === 'forest') return 'grass';
  return 'dirt';
}

/**
 * Can `host` (a monument / stage description) take this puzzle, and what must the generator add?
 * host: { id, biomeId, archetype?, backdropType?, isSafeHaven?, stageSize?, elevationLevels?, setPieces? }.
 * Returns { placeable, checks: [{ ok, blocking, message }], reuse: [...], additions: [...] }.
 */
export function planPuzzlePlacement(puzzle: PuzzleDefinition, host: Loose, opts: Loose): Loose {
  const o = opts || {};
  const p: Loose = puzzle || {};
  const h = host || {};
  const variant = o.variant || puzzleVariant(p, o.kept === undefined ? null : o.kept);
  const lh = (p.layout && p.layout.levelHeight) || o.levelHeight || puzzleDefaults().levelHeight;
  const checks: Loose[] = [];
  const pl = p.placement || {};
  /** status: 'ok' (host already satisfies it), 'add' (generator must build something), 'block' (cannot host). */
  function check(ok: boolean, blocking: boolean, message: string, add?: boolean): void {
    const status = !ok ? (blocking ? 'block' : 'add') : add ? 'add' : 'ok';
    checks.push({ ok: ok && !add, status: status, blocking: status === 'block', message: message });
  }
  const biomes = asList(pl.biomeIds);
  if (biomes.length > 0) check(biomes.indexOf(h.biomeId) >= 0, true, biomes.indexOf(h.biomeId) >= 0 ? "Biome '" + h.biomeId + "' is allowed." : "Biome '" + h.biomeId + "' is not in " + biomes.join(', ') + '.');
  else check(true, false, 'Any biome is allowed (' + (h.biomeId || 'unknown') + ').');
  const arch = asList(pl.archetypes);
  if (arch.length > 0) check(arch.indexOf(h.archetype) >= 0, true, "Archetype '" + (h.archetype || 'none') + "'" + (arch.indexOf(h.archetype) >= 0 ? ' is allowed.' : ' is not one of ' + arch.join(', ') + '.'));
  const bd = asList(pl.backdropTypes);
  if (bd.length > 0) check(bd.indexOf(h.backdropType) >= 0, true, "Backdrop '" + (h.backdropType || 'none') + "'" + (bd.indexOf(h.backdropType) >= 0 ? ' is allowed.' : ' is not one of ' + bd.join(', ') + '.'));
  if (pl.excludeSafeHavens) check(!h.isSafeHaven, true, h.isSafeHaven ? 'Host is a safe haven; this puzzle stays out of havens.' : 'Host is not a safe haven.');
  if (p.layout && h.stageSize) {
    const fits = h.stageSize.width >= p.layout.width && h.stageSize.depth >= p.layout.depth;
    check(fits, true, 'Footprint ' + p.layout.width + '×' + p.layout.depth + (fits ? ' fits' : ' does not fit') + ' the ' + h.stageSize.width + '×' + h.stageSize.depth + ' stage.');
  }
  // Elevation: compare the highest zone the variant uses with the host's levels.
  let maxLevel = 0;
  for (const z of p.zones || []) if (z && variant.zones[z.id] !== false && z.elevation > maxLevel) maxLevel = z.elevation;
  const hostLevels: number[] = Array.isArray(h.elevationLevels) ? h.elevationLevels : [0];
  const hostMax = hostLevels.length > 0 ? Math.max.apply(null, hostLevels) : 0;
  if (maxLevel > 0) {
    check(hostMax >= maxLevel, false, 'Puzzle climbs to level ' + maxLevel + ' (' + (maxLevel * lh).toFixed(1) + ' u); host terrain reaches level ' + hostMax +
      (hostMax >= maxLevel ? '.' : ' — raised terrain must be added.'));
  }
  // Features: reuse an existing set piece of the same type that is tall enough, else add one.
  const layout = layoutPuzzle(p, { levelHeight: lh });
  const used: Record<string, boolean> = {};
  const reuse: Loose[] = [];
  const additions: Loose[] = [];
  for (const f of p.features || []) {
    if (!f || !variant.features[f.id]) continue;
    const lf = layout.features.find(function (x: Loose) { return x.id === f.id; });
    const need = Math.round((lf ? lf.height : f.minHeight || 0) * 100) / 100;
    const candidates = (h.setPieces || []).filter(function (sp: Loose) {
      return sp && sp.type === f.type && !used[sp.id] && (Number(sp.height) || 0) >= need - 1e-6;
    });
    if (candidates.length > 0) {
      used[candidates[0].id] = true;
      reuse.push({ featureId: f.id, setPieceId: candidates[0].id, type: f.type, height: candidates[0].height });
      check(true, false, "Uses the host's " + f.type + " '" + candidates[0].id + "' (" + candidates[0].height + ' u ≥ ' + need.toFixed(1) + ' u) for ' + f.id + '.');
    } else {
      const fl = f.layout || {};
      const setPiece = {
        id: p.id + '_' + f.id,
        type: f.type,
        x: lf ? (lf.x0 + lf.x1) / 2 : fl.x || 0,
        z: fl.z !== undefined ? fl.z : f.type === 'tallCliff' ? 6 : 3,
        width: lf ? +(lf.x1 - lf.x0).toFixed(2) : fl.width || 3,
        depth: fl.depth || (f.type === 'tallCliff' ? 3 : 2.5),
        height: +need.toFixed(2),
        covering: biomeCovering(h.biomeId),
        stairs: 'none',
        seed: p.id + '|' + f.id + '|' + (h.id || ''),
      };
      additions.push({ featureId: f.id, type: f.type, zone: f.zone || null, height: +need.toFixed(2), setPiece: setPiece, note: f.note || '' });
      check(true, false, 'Must add a ' + f.type + ' ≥ ' + need.toFixed(1) + ' u for ' + f.id + (f.zone ? ' (holds ' + f.zone + ')' : '') + '.', true);
    }
  }
  const blocking = checks.filter(function (x) { return x.blocking; });
  return {
    hostId: h.id || null,
    placeable: blocking.length === 0,
    checks: checks,
    reuse: reuse,
    additions: additions,
    kept: variant.solutions,
    rewardSlots: (p.rewardSlots || []).filter(function (r: Loose) { return r && variant.zones[r.zone] !== false; }),
  };
}

// ---------------------------------------------------------------------------------------------
// Pieces: the authoring layer. A piece is a ready-made mechanic (a pushable step, a lift, a gate …) that
// compiles into zones' rules: elements, actions, triggers. Generated entries carry `source: <piece id>`
// (terrain features: `source: "@terrain"`) and are rebuilt by compilePuzzle(); hand-written entries are kept.

/**
 * The piece library shown in the builder. fields[].kind: zone | item | ability | number | choice | piece | cell |
 * conditions. `showIf` names another field that must be set / a room zone for the field to matter.
 */
export function pieceCatalog(): Loose[] {
  const zoneFrom = { key: 'from', label: 'From area', kind: 'zone', help: 'where the player starts this way' };
  const zoneTo = { key: 'to', label: 'To area', kind: 'zone', help: 'where it leads' };
  const x = { key: 'x', label: 'Position', kind: 'number', help: 'side view, stage units (drag it on the stage)' };
  const cell = { key: 'cell', label: 'Room wall cell', kind: 'cell', roomOnly: true, help: 'in a top-down room: the wall cell it sits in (click it in the room)' };
  return [
    { type: 'path', group: 'ways', icon: '⇗', name: 'Path / stairs', summary: 'A free way between two areas, both directions (stairs, ramp, doorway).',
      fields: [zoneFrom, zoneTo, { key: 'look', label: 'Looks like', kind: 'choice', options: ['stairs', 'door', 'ramp'], default: 'stairs' }, x, cell] },
    { type: 'jump', group: 'ways', icon: '⤒', name: 'Jump up', summary: 'Jump up to a higher area (at most one level); dropping back down is free.',
      fields: [zoneFrom, zoneTo] },
    { type: 'push_step', group: 'ways', icon: '◩', name: 'Pushable step', summary: 'A boulder or crate the player pushes next to a higher area and hops up on (two levels max).',
      fields: [zoneFrom, zoneTo, { key: 'object', label: 'Object', kind: 'choice', options: ['boulder', 'crate'], default: 'boulder' }, x,
        { key: 'stepX', label: 'Pushed to', kind: 'number', help: 'where it ends up, next to the higher area' }] },
    { type: 'cleared_path', group: 'ways', icon: '⛏', name: 'Blocked way (item clears it)', summary: 'A way that is buried or blocked until the right item clears it for good.',
      fields: [zoneFrom, zoneTo, { key: 'item', label: 'Cleared by', kind: 'item', default: 'clear_sand' },
        { key: 'blocker', label: 'Blocked by', kind: 'choice', options: ['sand', 'rubble', 'ice', 'brambles'], default: 'sand' },
        { key: 'look', label: 'Looks like', kind: 'choice', options: ['stairs', 'path'], default: 'stairs' }, x] },
    { type: 'lift', group: 'ways', icon: '⇕', name: 'Lift (item powers it)', summary: 'A seized lift between two areas; an item gets it running, then it carries the player.',
      fields: [zoneFrom, zoneTo, { key: 'item', label: 'Powered by', kind: 'item', default: 'wind_up_mechanism' }, x] },
    { type: 'climb', group: 'ways', icon: '🧗', name: 'Climbable surface', summary: 'Vines, a ladder or a rough wall the player climbs (needs an ability, usually from an item).',
      fields: [zoneFrom, zoneTo, { key: 'ability', label: 'Needs ability', kind: 'ability', default: 'climb' },
        { key: 'look', label: 'Looks like', kind: 'choice', options: ['vines', 'ladder'], default: 'vines' }, x] },
    { type: 'gate', group: 'ways', icon: '⛩', name: 'Gate / door', summary: 'A closed way between two areas. Open it with a lever, a switch or an “Opens when…” piece.',
      fields: [zoneFrom, zoneTo, x, cell] },
    { type: 'lever', group: 'openers', icon: '⏻', name: 'Lever', summary: 'Pulled by hand to open a gate. In a room the player stands next to it.',
      fields: [{ key: 'zone', label: 'In area', kind: 'zone' }, { key: 'opens', label: 'Opens', kind: 'piece', pieceType: 'gate' }, x, cell] },
    { type: 'remote_switch', group: 'openers', icon: '◎', name: 'Switch hit from afar', summary: 'A switch out of reach; an item (e.g. the Ricochet Shield) hits it from anywhere in the area to open a gate.',
      fields: [{ key: 'zone', label: 'In area', kind: 'zone' }, { key: 'opens', label: 'Opens', kind: 'piece', pieceType: 'gate' },
        { key: 'item', label: 'Hit with', kind: 'item', default: 'hit_distant_switch' }, x, cell] },
    { type: 'opens_when', group: 'openers', icon: '⚙', name: 'Opens when…', summary: 'Opens a gate automatically when pressure plates are pressed, light switches are lit or an emitter is broken.',
      fields: [{ key: 'opens', label: 'Opens', kind: 'piece', pieceType: 'gate' },
        { key: 'mode', label: 'When', kind: 'choice', options: ['all', 'any'], default: 'all', help: 'all of / any of the conditions' },
        { key: 'when', label: 'Conditions', kind: 'conditions' }] },
  ];
}

/** The floor cell inside a room next to a wall cell (where the player stands to use a door / lever in that wall). */
export function roomInnerCell(puzzle: PuzzleDefinition, cell: Loose): number[] | null {
  const info = gridInfo(puzzle);
  const k = cellKey(cell);
  if (!info || !k) return null;
  const c = parseCell(k)!;
  const inside = function (x: number, y: number): boolean { const t = gridTile(info, x, y); return t === '.' || t === '~'; };
  if (inside(c[0], c[1])) return c;
  for (const v of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    if (inside(c[0] + v[0]!, c[1] + v[1]!)) return [c[0] + v[0]!, c[1] + v[1]!];
  }
  return null;
}

/** Generated rules for one piece: { elements, actions, triggers, issues }. */
export function expandPiece(puzzle: PuzzleDefinition, piece: Loose): Loose {
  const out: Loose = { elements: [], actions: [], triggers: [], issues: [] };
  const pc: Loose = piece || {};
  const id = pc.id;
  const lh = ((puzzle as Loose).layout && (puzzle as Loose).layout.levelHeight) || 1.2;
  const zone = function (zid: string): Loose { return ((puzzle && puzzle.zones) || []).find(function (z) { return z && z.id === zid; }); };
  const info = gridInfo(puzzle);
  const inRoom = function (zid: string): boolean { return !!info && info.zone === zid; };
  const from = zone(pc.from), to = zone(pc.to);
  const rise = from && to ? Math.abs(to.elevation - from.elevation) * lh : lh;
  const lay = function (extra: Loose): Loose {
    const l: Loose = Object.assign({}, extra || {});
    if (typeof pc.x === 'number') l.x = pc.x;
    if (pc.cell) l.cell = pc.cell;
    return l;
  };
  const standCell = function (zid: string): Loose { return pc.cell && inRoom(zid) ? roomInnerCell(puzzle, pc.cell) : null; };
  const move = function (m: Loose): Loose {
    const a: Loose = Object.assign({}, m);
    const sc = standCell(a.at);
    if (sc) a.atCell = sc;
    const tc = a.to ? standCell(a.to) : null;
    if (tc) a.toCell = tc;
    return a;
  };
  const need = function (key: string, what: string): boolean {
    if (!pc[key]) { out.issues.push({ field: key, message: what + ' is not set.' }); return false; }
    return true;
  };
  const t = pc.type;
  if (t === 'path') {
    if (!need('from', 'From area') || !need('to', 'To area')) return out;
    const look = pc.look || 'stairs';
    const kind = look === 'door' ? 'doorway' : look === 'ramp' ? 'ramp' : 'stairs';
    out.elements.push({ id: id, name: pc.name || titleCaseId(id), kind: kind, zone: pc.from, states: ['open'], initial: 'open',
      layout: lay({ width: 1.8, height: look === 'door' ? 2.4 : Math.max(lh, rise) }) });
    const target = id;
    out.actions.push(move({ id: id, label: pc.label || 'Go ' + (look === 'door' ? 'through ' : 'up ') + (pc.name || titleCaseId(id)), at: pc.from, to: pc.to, target: target, twoWay: true, animation: 'walk' }));
  } else if (t === 'jump') {
    if (!need('from', 'From area') || !need('to', 'To area')) return out;
    if (from && to && to.elevation - from.elevation > 1) out.issues.push({ field: 'to', message: 'A jump only reaches one level up (this is ' + (to.elevation - from.elevation) + ').' });
    out.actions.push({ id: id, label: pc.label || 'Jump up to ' + ((to && to.name) || pc.to), at: pc.from, to: pc.to, needs: { abilities: ['jump'] }, animation: 'jump' });
    out.actions.push({ id: id + '_down', label: 'Drop down to ' + ((from && from.name) || pc.from), at: pc.to, to: pc.from, animation: 'drop' });
  } else if (t === 'push_step') {
    if (!need('from', 'From area') || !need('to', 'To area')) return out;
    if (from && to && to.elevation - from.elevation > 2) out.issues.push({ field: 'to', message: 'A step plus a jump reaches two levels at most.' });
    const obj = pc.object || 'boulder';
    const l = lay({ width: 1.2, height: 1.2 });
    if (typeof pc.stepX === 'number') l.byState = { in_place: { x: pc.stepX } };
    out.elements.push({ id: id, name: pc.name || titleCaseId(id), kind: obj, zone: pc.from, states: ['loose', 'in_place'], initial: 'loose', layout: l });
    out.actions.push({ id: id + '_push', label: 'Push the ' + obj + ' into place', at: pc.from, target: id,
      needs: { abilities: ['push'], states: obj2(id, 'loose') }, sets: obj2(id, 'in_place'), animation: 'push' });
    out.actions.push({ id: id + '_hop', label: 'Hop up the ' + obj + ' to ' + ((to && to.name) || pc.to), at: pc.from, to: pc.to, target: id,
      needs: { abilities: ['jump'], states: obj2(id, 'in_place') }, animation: 'jump' });
    out.actions.push({ id: id + '_down', label: 'Drop down to ' + ((from && from.name) || pc.from), at: pc.to, to: pc.from, animation: 'drop' });
  } else if (t === 'cleared_path') {
    if (!need('from', 'From area') || !need('to', 'To area') || !need('item', 'The clearing item')) return out;
    out.elements.push({ id: id, name: pc.name || titleCaseId(id), kind: (pc.look || 'stairs') === 'stairs' ? 'stairs' : 'blocked_path', zone: pc.from,
      states: ['blocked', 'cleared'], initial: 'blocked', variant: { blocker: pc.blocker || 'sand' }, layout: lay({ width: 1.8, height: Math.max(lh, rise) }) });
    out.actions.push({ id: id + '_clear', label: 'Clear the ' + (pc.blocker || 'sand'), at: pc.from, target: id,
      needs: { keyTags: [pc.item], states: obj2(id, 'blocked') }, sets: obj2(id, 'cleared') });
    out.actions.push({ id: id, label: 'Go up ' + (pc.name || titleCaseId(id)), at: pc.from, to: pc.to, target: id, needs: { states: obj2(id, 'cleared') }, twoWay: true, animation: 'walk' });
  } else if (t === 'lift') {
    if (!need('from', 'From area') || !need('to', 'To area') || !need('item', 'The powering item')) return out;
    out.elements.push({ id: id, name: pc.name || titleCaseId(id), kind: 'lift', zone: pc.from, states: ['seized', 'running'], initial: 'seized',
      layout: lay({ width: 1.4, height: Math.max(lh, rise) }) });
    out.actions.push({ id: id + '_power', label: 'Get the lift running', at: pc.from, target: id, needs: { keyTags: [pc.item], states: obj2(id, 'seized') }, sets: obj2(id, 'running') });
    out.actions.push({ id: id, label: 'Ride the lift to ' + ((to && to.name) || pc.to), at: pc.from, to: pc.to, target: id, needs: { states: obj2(id, 'running') }, twoWay: true, animation: 'ride' });
  } else if (t === 'climb') {
    if (!need('from', 'From area') || !need('to', 'To area') || !need('ability', 'The climbing ability')) return out;
    const look = pc.look || 'vines';
    out.elements.push({ id: id, name: pc.name || titleCaseId(id), kind: look === 'ladder' ? 'ladder' : 'vines', zone: pc.from, states: ['ready'], initial: 'ready',
      layout: lay({ width: 1.6, height: Math.max(lh, rise) }) });
    out.actions.push({ id: id, label: 'Climb the ' + look, at: pc.from, to: pc.to, target: id, needs: { abilities: [pc.ability] }, twoWay: true, animation: 'climb' });
  } else if (t === 'gate') {
    if (!need('from', 'From area') || !need('to', 'To area')) return out;
    out.elements.push({ id: id, name: pc.name || titleCaseId(id), kind: 'gate', zone: pc.from, states: ['closed', 'open'], initial: 'closed',
      layout: lay({ width: 1.6, height: 2.4 }) });
    out.actions.push(move({ id: id, label: pc.label || 'Go through ' + (pc.name || titleCaseId(id)), at: pc.from, to: pc.to, target: id,
      needs: { states: obj2(id, 'open') }, twoWay: true, animation: 'walk' }));
  } else if (t === 'lever' || t === 'remote_switch') {
    if (!need('zone', 'The area') || !need('opens', 'The gate it opens')) return out;
    if (t === 'remote_switch' && !need('item', 'The item that hits it')) return out;
    const gate = ((puzzle as Loose).pieces || []).find(function (q: Loose) { return q && q.id === pc.opens; });
    if (!gate) { out.issues.push({ field: 'opens', message: "No gate piece '" + pc.opens + "'." }); return out; }
    out.elements.push({ id: id, name: pc.name || titleCaseId(id), kind: t === 'lever' ? 'lever' : 'wall_switch', zone: pc.zone, states: ['up', 'down'], initial: 'up', layout: lay({ width: 0.8, height: 1 }) });
    const sets: Loose = obj2(id, 'down');
    sets[pc.opens] = 'open';
    const a: Loose = { id: id + (t === 'lever' ? '_pull' : '_hit'), label: t === 'lever' ? 'Pull the lever' : 'Hit the switch from afar', at: pc.zone, target: id,
      needs: { states: obj2(id, 'up') }, sets: sets };
    if (t === 'remote_switch') a.needs.keyTags = [pc.item];
    else if (pc.cell && inRoom(pc.zone)) { const sc = roomInnerCell(puzzle, pc.cell); if (sc) a.atCell = sc; }
    out.actions.push(a);
  } else if (t === 'opens_when') {
    if (!need('opens', 'The gate it opens')) return out;
    const conds: Loose[] = Array.isArray(pc.when) ? pc.when.filter(function (c: Loose) { return c && c.id; }) : [];
    if (conds.length === 0) { out.issues.push({ field: 'when', message: 'Add at least one condition.' }); return out; }
    const sets: Loose = obj2(pc.opens, 'open');
    if ((pc.mode || 'all') === 'all') {
      const when: Loose = {};
      for (const c of conds) when[c.id] = c.state;
      out.triggers.push({ id: id, when: when, sets: sets });
    } else {
      conds.forEach(function (c: Loose, i: number) { out.triggers.push({ id: id + '_' + (i + 1), when: obj2(c.id, c.state), sets: Object.assign({}, sets) }); });
    }
  } else {
    out.issues.push({ field: 'type', message: "Unknown piece type '" + t + "'." });
  }
  return out;
}

/** { [k]: v } (helper for generated rules). */
export function obj2(k: string, v: Loose): Loose {
  const o: Loose = {};
  o[k] = v;
  return o;
}

/** Auto terrain: elevated areas stand on a cliff (tall cliff from 3 units up), a room gets castle walls. */
export function terrainFeatures(puzzle: PuzzleDefinition): Loose[] {
  const out: Loose[] = [];
  const p: Loose = puzzle || {};
  const lh = (p.layout && p.layout.levelHeight) || 1.2;
  const info = gridInfo(p);
  const custom = (p.features || []).filter(function (f: Loose) { return f && !f.source; });
  for (const z of p.zones || []) {
    if (!z || z.terrain === 'none') continue;
    if (custom.some(function (f: Loose) { return f.zone === z.id; })) continue;
    const isRoom = !!info && info.zone === z.id;
    if (!isRoom && !(z.elevation > 0)) continue;
    const height = z.elevation * lh;
    const type = z.terrain && z.terrain !== 'auto' ? z.terrain : isRoom ? 'castleWall' : height >= 3 ? 'tallCliff' : 'cliff';
    const f: Loose = { id: z.id + (isRoom ? '_walls' : '_terrain'), type: type, zone: z.id, source: '@terrain' };
    if (isRoom) f.minHeight = 2.6;
    if (z.layout && typeof z.layout.x === 'number') {
      f.layout = { x: z.layout.x, width: z.layout.width, z: type === 'tallCliff' ? 6 : type === 'castleWall' ? 5 : 4, depth: type === 'tallCliff' ? 3 : type === 'castleWall' ? 0.8 : 2.5 };
    }
    out.push(f);
  }
  return out;
}

/**
 * Rebuilds every generated rule from the puzzle's pieces and areas. Returns { puzzle, issues }: a new puzzle
 * (hand-written elements / actions / triggers / features are kept) and per-piece problems.
 * Puzzles without `pieces` are returned unchanged.
 */
export function compilePuzzle(puzzle: PuzzleDefinition): Loose {
  const src: Loose = puzzle;
  if (!src || !Array.isArray(src.pieces)) return { puzzle: puzzle, issues: [] };
  const p: Loose = JSON.parse(JSON.stringify(src));
  const keep = function (list: Loose): Loose[] { return (Array.isArray(list) ? list : []).filter(function (x: Loose) { return x && !x.source; }); };
  p.elements = keep(p.elements);
  p.actions = keep(p.actions);
  const triggers = keep(p.triggers);
  const features = keep(p.features);
  const issues: Loose[] = [];
  const seen: Record<string, boolean> = {};
  p.pieces.forEach(function (pc: Loose, i: number) {
    if (!pc || typeof pc.id !== 'string' || !pc.id) { issues.push({ piece: i, field: 'id', message: 'A piece needs an id.' }); return; }
    if (seen[pc.id]) issues.push({ piece: i, field: 'id', message: "Duplicate piece id '" + pc.id + "'." });
    seen[pc.id] = true;
    const ex = expandPiece(p, pc);
    for (const e of ex.elements) { e.source = pc.id; p.elements.push(e); }
    for (const a of ex.actions) { a.source = pc.id; p.actions.push(a); }
    for (const t of ex.triggers) { t.source = pc.id; triggers.push(t); }
    for (const is of ex.issues) issues.push({ piece: i, pieceId: pc.id, field: is.field, message: is.message });
  });
  for (const f of terrainFeatures(p)) features.push(f);
  if (triggers.length) p.triggers = triggers; else delete p.triggers;
  if (features.length) p.features = features; else delete p.features;
  return { puzzle: p, issues: issues };
}

/** Variant from a predicate over part ids (discovery removes parts one by one). */
export function puzzleVariantWith(puzzle: PuzzleDefinition, isPresent: (id: string) => boolean): Loose {
  const p: Loose = puzzle || {};
  const mark = function (list: Loose): Record<string, boolean> {
    const m: Record<string, boolean> = {};
    for (const x of Array.isArray(list) ? list : []) if (x && isPresent(x.id)) m[x.id] = true;
    return m;
  };
  const g = p.grid || {};
  // `solutions` doubles as the memo key of a variant, so spell out exactly which parts are present.
  const sig = puzzlePartList(p).map(function (x: Loose) { return x.id; }).filter(isPresent).sort().join(',');
  const v: Loose = {
    solutions: ['@parts:' + sig], elements: mark(p.elements), features: mark(p.features), blocks: mark(g.blocks), plates: mark(g.plates),
    lasers: mark(g.lasers), mirrors: mark(g.mirrors), sensors: mark(g.sensors), zones: {}, actions: {}, triggers: {},
  };
  const present = function (id: string): boolean {
    return !!v.elements[id] || !!v.blocks[id] || !!v.plates[id] || !!v.lasers[id] || !!v.mirrors[id] || !!v.sensors[id] || (id === '@shield' && !!g.shield);
  };
  for (const z of p.zones || []) {
    if (!z) continue;
    const holders = (p.features || []).filter(function (f: Loose) { return f && f.zone === z.id; });
    v.zones[z.id] = holders.length === 0 || holders.some(function (f: Loose) { return !!v.features[f.id]; });
  }
  for (const a of p.actions || []) {
    if (!a) continue;
    let ok = actionElementRefs(a).every(present);
    if (a.at && v.zones[a.at] === false) ok = false;
    if (a.to && v.zones[a.to] === false) ok = false;
    if (ok) v.actions[a.id] = true;
  }
  for (const t of p.triggers || []) {
    if (t && Object.keys(t.when || {}).concat(Object.keys(t.sets || {})).every(present)) v.triggers[t.id] = true;
  }
  return v;
}

/**
 * Part ids a solved path relies on: elements / blocks / mirrors it acts on or needs, the plates, light switches,
 * emitters and mirrors behind triggers that fired, goal states, and terrain holding the zones it visits.
 */
export function routeDependencies(puzzle: PuzzleDefinition, start: PuzzleState, steps: Loose[]): string[] {
  const p: Loose = puzzle;
  const deps: Record<string, boolean> = {};
  const add = function (id: string): void { if (id && id.charAt(0) !== '@') deps[id] = true; };
  const visited: Record<string, boolean> = {};
  visited[start.zone] = true;
  let before = start;
  const env = puzzleEnv(puzzle);
  for (const st of steps) {
    const m = st.move, after = st.state;
    visited[after.zone] = true;
    for (const r of actionElementRefs(m)) add(r);
    for (const t of env.triggers) {
      const when = t.when || {};
      const holds = Object.keys(when).length > 0 && Object.keys(when).every(function (k) { return after.states[k] !== undefined && asList(when[k]).indexOf(after.states[k]!) >= 0; });
      if (!holds) continue;
      const changed = Object.keys(t.sets || {}).some(function (k) { return before.states[k] !== after.states[k] && !(m.sets && k in m.sets); });
      if (!changed) continue;
      for (const k of Object.keys(when)) {
        add(k);
        // Light: which emitter and mirrors lit the switch.
        if (after.states[k] === 'lit') {
          const tr = traceGridBeams(puzzle, after, env);
          for (const id of tr.lit[k] || []) add(id);
        }
        if (after.states[k] === 'broken' && before.states[k] === 'on') {
          const probe: PuzzleState = { zone: after.zone, epoch: after.epoch, cell: after.cell, states: Object.assign({}, after.states) };
          probe.states[k] = 'on';
          const tr = traceGridBeams(puzzle, probe, env);
          for (const id of tr.hits[k] || []) add(id);
        }
      }
    }
    before = after;
  }
  const g = (p.goal && p.goal.states) || {};
  for (const k of Object.keys(g)) add(k);
  for (const f of p.features || []) if (f && f.zone && visited[f.zone]) add(f.id);
  return Object.keys(deps).sort();
}

/**
 * Finds the distinct ways to solve the puzzle: for every combination of loadout atoms, solve; note what the path
 * relies on; then take each of those parts away in turn and solve again, until nothing is left. Each way gets
 * the smallest loadout it needs; ways that use a superset of another way's parts and loadout are dropped.
 * Returns { routes: [{ id, name, atoms, loadout, parts, allParts, path, kind }], truncated, solves }.
 * `parts` excludes parts every way relies on (those are core — always built).
 */
export function discoverRoutes(puzzle: PuzzleDefinition, ctx: Loose): Loose {
  const c = ctx || {};
  const abilities = c.abilities || [];
  const budget = c.maxSolves || 160;
  const atoms = puzzleAtoms(puzzle, abilities).slice(0, 6);
  const noBranch: Record<string, boolean> = {};
  for (const f of (puzzle as Loose).features || []) if (f && f.source === '@terrain') noBranch[f.id] = true;
  const allParts = puzzlePartList(puzzle).map(function (x: Loose) { return x.id; });
  const memo: Loose = {};
  let solves = 0;
  let truncated = false;
  const found: Loose[] = [];
  const solveWith = function (present: Record<string, boolean>, set: string[]): Loose {
    solves++;
    const variant = puzzleVariantWith(puzzle, function (id) { return !!present[id]; });
    return solvePuzzle(puzzle, { abilities: abilities, variant: variant, loadout: atomsToLoadout(set), memo: memo });
  };
  const masks: number[] = [];
  for (let m = 0; m < 1 << atoms.length; m++) masks.push(m);
  masks.sort(function (a, b) { return bitCount(a) - bitCount(b) || a - b; });
  for (const mask of masks) {
    const L = atoms.filter(function (_a, i) { return (mask & (1 << i)) !== 0; });
    const queue: string[][] = [[]];
    const tried: Record<string, boolean> = {};
    while (queue.length > 0) {
      if (solves >= budget) { truncated = true; break; }
      const removed = queue.shift()!;
      const present: Record<string, boolean> = {};
      for (const id of allParts) if (removed.indexOf(id) < 0) present[id] = true;
      const sol = solveWith(present, L);
      if (!sol.solved) continue;
      const start = initialPuzzleState(puzzle, puzzleVariantWith(puzzle, function (id) { return !!present[id]; }));
      const used = routeDependencies(puzzle, start, sol.steps).filter(function (id) { return allParts.indexOf(id) >= 0; });
      const key = used.join(',');
      if (!found.some(function (r) { return r.key === key; })) found.push({ key: key, used: used, atoms: L, path: sol.steps.map(function (x: Loose) { return x.move.id; }) });
      for (const id of used) {
        if (noBranch[id] || removed.indexOf(id) >= 0) continue;
        const next = removed.concat([id]).sort();
        const nk = next.join(',');
        if (tried[nk]) continue;
        tried[nk] = true;
        queue.push(next);
      }
    }
    if (truncated) break;
  }
  // Smallest loadout per way (with only its own parts built).
  for (const r of found) {
    const present: Record<string, boolean> = {};
    for (const id of r.used) present[id] = true;
    for (let size = 0; size <= r.atoms.length; size++) {
      let done = false;
      const n = r.atoms.length;
      for (let m = 0; m < 1 << n && !done; m++) {
        if (bitCount(m) !== size) continue;
        const set = r.atoms.filter(function (_a: string, i: number) { return (m & (1 << i)) !== 0; });
        const sol = solveWith(present, set);
        if (sol.solved) { r.atoms = set; r.path = sol.steps.map(function (x: Loose) { return x.move.id; }); r.steps = sol.steps; done = true; }
      }
      if (done) break;
    }
  }
  // Drop dominated ways (same or more parts and same or more items than another way).
  const subset = function (a: string[], b: string[]): boolean { return a.every(function (x) { return b.indexOf(x) >= 0; }); };
  const unique: Loose[] = [];
  for (const r of found) {
    if (unique.some(function (u) { return u.used.join(',') === r.used.join(',') && u.atoms.join(',') === r.atoms.join(','); })) continue;
    unique.push(r);
  }
  const kept = unique.filter(function (r) {
    return !unique.some(function (o) {
      return o !== r && subset(o.used, r.used) && subset(o.atoms, r.atoms) && (o.used.length < r.used.length || o.atoms.length < r.atoms.length);
    });
  });
  const common = kept.length > 1 ? kept[0].used.filter(function (id: string) { return kept.every(function (r) { return r.used.indexOf(id) >= 0; }); }) : [];
  const names = partNames(puzzle);
  const base = baselineAbilities(abilities);
  const routes = kept.map(function (r) {
    const parts = r.used.filter(function (id: string) { return common.indexOf(id) < 0; });
    const distinct = parts.filter(function (id: string) {
      return !noBranch[id] && kept.filter(function (o) { return o.used.indexOf(id) >= 0; }).length === 1;
    });
    const raw = (distinct.length ? distinct : parts.filter(function (id: string) { return !noBranch[id]; })).map(function (id: string) { return names[id] || titleCaseId(id); });
    const counts: Record<string, number> = {};
    for (const n of raw) counts[n] = (counts[n] || 0) + 1;
    const label = Object.keys(counts).slice(0, 2).map(function (n) { return counts[n]! > 1 ? n + ' ×' + counts[n] : n; });
    if (label.length === 0 && r.atoms.length) {
      // Nothing of its own: name it after what the player brings.
      const tagNames: Record<string, string[]> = c.itemKeyTags || {};
      label.push('With ' + r.atoms.map(function (a: string) {
        const t = a.indexOf('tag:') === 0 ? a.slice(4) : null;
        return t ? ((tagNames[t] && tagNames[t]![0]) || titleCaseId(t)) : titleCaseId(a.slice(8));
      }).join(' + '));
    }
    const usedAbilities: string[] = [];
    let usesTags = r.atoms.some(function (a: string) { return a.indexOf('tag:') === 0; });
    for (const st of r.steps || []) {
      for (const a of asList(st.move.needs && st.move.needs.abilities)) usedAbilities.push(a);
      if (asList(st.move.needs && st.move.needs.keyTags).length) usesTags = true;
    }
    const itemGranted = usedAbilities.some(function (a) { return base.indexOf(a) < 0; });
    const movement = usedAbilities.length > 0;
    const items = usesTags || itemGranted;
    return {
      id: 'via_' + ((distinct[0] || parts[0] || 'core').replace(/[^a-z0-9_]/g, '_')),
      name: label.length ? label.join(' & ') : 'Direct',
      atoms: r.atoms,
      loadout: atomsToLoadout(r.atoms),
      parts: parts,
      allParts: r.used,
      path: r.path,
      kind: movement && items ? 'both' : movement ? 'movement' : items ? 'item' : 'free',
    };
  });
  // Unique ids.
  const ids: Record<string, number> = {};
  for (const r of routes) {
    const n = (ids[r.id] || 0) + 1;
    ids[r.id] = n;
    if (n > 1) r.id = r.id + '_' + n;
  }
  return { routes: routes, truncated: truncated, solves: solves, common: common };
}

/** Display names for parts (element / block / plate / … names, piece names). */
export function partNames(puzzle: PuzzleDefinition): Record<string, string> {
  const p: Loose = puzzle || {};
  const out: Record<string, string> = {};
  const g = p.grid || {};
  for (const list of [p.elements, g.blocks, g.plates, g.lasers, g.mirrors, g.sensors, p.pieces]) {
    for (const x of list || []) if (x && x.id && x.name) out[x.id] = x.name;
  }
  return out;
}

/**
 * Solutions updated to the discovered routes: a declared route with the same parts and loadout keeps its
 * id, name and description; otherwise the most similar declared route (same loadout) lends them.
 */
export function syncSolutions(puzzle: PuzzleDefinition, routes: Loose[], abilities: PuzzleAbilityDefinition[]): Loose[] {
  const declared: Loose[] = (((puzzle && puzzle.solutions) || []) as Loose[]).filter(function (s) { return !!s; });
  const used: Record<string, boolean> = {};
  const sameAtoms = function (s: Loose, r: Loose): boolean {
    return loadoutAtoms(puzzle, abilities || [], s.loadout || {}).join(',') === r.atoms.join(',');
  };
  const overlap = function (a: string[], b: string[]): number {
    if (!a.length && !b.length) return 1;
    const inter = a.filter(function (x) { return b.indexOf(x) >= 0; }).length;
    return inter / Math.max(1, new Set(a.concat(b)).size);
  };
  return routes.map(function (r) {
    let best: Loose = null, score = 0;
    for (const s of declared) {
      if (used[s.id]) continue;
      const sc = overlap(asList(s.parts), r.parts) + (sameAtoms(s, r) ? 1 : 0);
      if (sc > score) { score = sc; best = s; }
    }
    const out: Loose = { id: r.id, name: r.name, loadout: r.loadout, parts: r.parts.slice() };
    if (best && score >= 1.5) {
      used[best.id] = true;
      out.id = best.id;
      out.name = best.name;
      if (best.description) out.description = best.description;
    }
    if (!out.loadout.keyTags.length) delete out.loadout.keyTags;
    if (!out.loadout.abilities.length) delete out.loadout.abilities;
    if (!out.parts.length) delete out.parts;
    return out;
  });
}

// ---------------------------------------------------------------------------------------------
// Editing helpers (form editor)

/** Copy of `obj` with key `from` renamed to `to`, keeping key order. */
export function renameObjectKey(obj: Loose, from: string, to: string): Loose {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || !(from in obj)) return obj;
  const out: Loose = {};
  for (const k of Object.keys(obj)) out[k === from ? to : k] = obj[k];
  return out;
}

/**
 * Renames an id everywhere it is referenced. kind: 'zone' | 'part' (element, feature, grid block or
 * plate) | 'action' | 'solution' | 'trigger'. Returns a new puzzle; the input is not modified.
 */
export function renamePuzzleRef(puzzle: PuzzleDefinition, kind: string, from: string, to: string): Loose {
  const p: Loose = JSON.parse(JSON.stringify(puzzle));
  if (!from || !to || from === to) return p;
  const each = function (list: Loose, fn: (x: Loose) => void): void { if (Array.isArray(list)) for (const x of list) if (x) fn(x); };
  if (kind === 'zone') {
    if (p.start === from) p.start = to;
    if (p.goal && p.goal.zone === from) p.goal.zone = to;
    each(p.zones, function (z) { if (z.id === from) z.id = to; });
    each(p.elements, function (e) { if (e.zone === from) e.zone = to; });
    each(p.actions, function (a) { if (a.at === from) a.at = to; if (a.to === from) a.to = to; });
    each(p.features, function (f) { if (f.zone === from) f.zone = to; });
    each(p.rewardSlots, function (r) { if (r.zone === from) r.zone = to; });
    if (p.grid && p.grid.zone === from) p.grid.zone = to;
    each(p.pieces, function (pc) { for (const k of ['from', 'to', 'zone']) if (pc[k] === from) pc[k] = to; });
  } else if (kind === 'part') {
    each(p.elements, function (e) { if (e.id === from) e.id = to; });
    each(p.features, function (f) { if (f.id === from) f.id = to; });
    if (p.grid) {
      each(p.grid.blocks, function (b) { if (b.id === from) b.id = to; });
      each(p.grid.plates, function (x) { if (x.id === from) x.id = to; });
      each(p.grid.lasers, function (x) { if (x.id === from) x.id = to; });
      each(p.grid.mirrors, function (x) { if (x.id === from) x.id = to; });
      each(p.grid.sensors, function (x) { if (x.id === from) x.id = to; });
    }
    each(p.actions, function (a) {
      if (a.target === from) a.target = to;
      if (a.needs && a.needs.states) a.needs.states = renameObjectKey(a.needs.states, from, to);
      if (a.sets) a.sets = renameObjectKey(a.sets, from, to);
    });
    if (p.goal && p.goal.states) p.goal.states = renameObjectKey(p.goal.states, from, to);
    each(p.triggers, function (t) { t.when = renameObjectKey(t.when, from, to); t.sets = renameObjectKey(t.sets, from, to); });
    each(p.solutions, function (sol) { if (Array.isArray(sol.parts)) sol.parts = sol.parts.map(function (x: string) { return x === from ? to : x; }); });
    // Pieces: the piece itself (its generated element / actions are named after it), gates it opens, conditions.
    const isPiece = (p.pieces || []).some(function (pc: Loose) { return pc && pc.id === from; });
    each(p.pieces, function (pc) {
      if (pc.id === from) pc.id = to;
      if (pc.opens === from) pc.opens = to;
      if (Array.isArray(pc.when)) for (const c of pc.when) if (c && c.id === from) c.id = to;
    });
    if (isPiece) {
      each(p.solutions, function (sol) {
        if (Array.isArray(sol.steps)) sol.steps = sol.steps.map(function (x: string) { return x === from || x.indexOf(from + '_') === 0 || x.indexOf(from + '@') === 0 ? to + x.slice(from.length) : x; });
      });
    }
  } else if (kind === 'action') {
    each(p.actions, function (a) { if (a.id === from) a.id = to; });
    each(p.solutions, function (sol) {
      if (Array.isArray(sol.steps)) sol.steps = sol.steps.map(function (x: string) { return x === from ? to : x === from + '@back' ? to + '@back' : x; });
    });
  } else if (kind === 'solution') {
    each(p.solutions, function (sol) { if (sol.id === from) sol.id = to; });
  } else if (kind === 'trigger') {
    each(p.triggers, function (t) { if (t.id === from) t.id = to; });
  }
  return p;
}

/** Renames one state of an element everywhere (states, initial, needs, sets, goal, triggers, shifts, layout, sprites). */
export function renamePuzzleState(puzzle: PuzzleDefinition, elementId: string, from: string, to: string): Loose {
  const p: Loose = JSON.parse(JSON.stringify(puzzle));
  if (!from || !to || from === to) return p;
  const swap = function (v: Loose): Loose {
    if (Array.isArray(v)) return v.map(function (x) { return x === from ? to : x; });
    return v === from ? to : v;
  };
  const fixMap = function (m: Loose): void { if (m && m[elementId] !== undefined) m[elementId] = swap(m[elementId]); };
  for (const e of p.elements || []) {
    if (!e || e.id !== elementId) continue;
    e.states = swap(e.states || []);
    e.initial = swap(e.initial);
    for (const sh of e.epochShifts || []) { if (sh) { sh.from = swap(sh.from); sh.to = swap(sh.to); } }
    if (e.layout && e.layout.byState) e.layout.byState = renameObjectKey(e.layout.byState, from, to);
    if (e.sprites) e.sprites = renameObjectKey(e.sprites, from, to);
  }
  for (const a of p.actions || []) { if (!a) continue; if (a.needs) fixMap(a.needs.states); fixMap(a.sets); }
  if (p.goal) fixMap(p.goal.states);
  for (const t of p.triggers || []) { if (t) { fixMap(t.when); fixMap(t.sets); } }
  return p;
}

/** Every id that can be a route part, with its kind: [{ id, kind: 'element' | 'feature' | 'block' | 'plate' }]. */
export function puzzlePartList(puzzle: PuzzleDefinition): Loose[] {
  const out: Loose[] = [];
  const p: Loose = puzzle || {};
  for (const e of p.elements || []) if (e && e.id) out.push({ id: e.id, kind: 'element' });
  for (const f of p.features || []) if (f && f.id) out.push({ id: f.id, kind: 'feature' });
  for (const b of (p.grid && p.grid.blocks) || []) if (b && b.id) out.push({ id: b.id, kind: 'block' });
  for (const x of (p.grid && p.grid.plates) || []) if (x && x.id) out.push({ id: x.id, kind: 'plate' });
  for (const x of (p.grid && p.grid.lasers) || []) if (x && x.id) out.push({ id: x.id, kind: 'laser' });
  for (const x of (p.grid && p.grid.mirrors) || []) if (x && x.id) out.push({ id: x.id, kind: 'mirror' });
  for (const x of (p.grid && p.grid.sensors) || []) if (x && x.id) out.push({ id: x.id, kind: 'sensor' });
  return out;
}

/** A starter push-block room for a zone (form editor "Add push-block room"). */
export function gridTemplate(zone: string): Loose {
  return {
    zone: zone,
    map: ['#######', '#.....#', '#.....#', '#.....#', '#######'],
    entry: [3, 3],
    blocks: [{ id: 'block_a', name: 'Block A', at: [2, 2] }],
    plates: [{ id: 'plate_a', name: 'Plate A', at: [4, 1], heavy: true }],
    resettable: true,
  };
}

/** Starting points for "New puzzle": [{ key, name, summary }]. */
export function puzzleTemplateList(): Loose[] {
  return [
    { key: 'reach_high', name: 'Reach a high place', summary: 'Ground and high ground; a pushable crate and climbable vines get you up.' },
    { key: 'locked_door', name: 'Open a locked door', summary: 'A gate between two areas, opened by a lever or by a switch hit from afar.' },
    { key: 'push_room', name: 'Push-block room', summary: 'A top-down room: push crates onto pressure plates to open the exit.' },
    { key: 'light_room', name: 'Light-beam room', summary: 'A top-down room: turn a mirror (or angle the Ricochet Shield) so the beam lights the switch.' },
    { key: 'blank', name: 'Blank', summary: 'Two areas and a jump between them.' },
  ];
}

/** A new, piece-based puzzle from a template (compile it before use). */
export function puzzleFromTemplate(key: string, id: string, name?: string): Loose {
  const pid = String(id || 'new_puzzle');
  const base: Loose = { id: pid, name: name || titleCaseId(pid), description: '', tags: [], elements: [], actions: [], solutions: [], variation: { minSolutions: 1 } };
  const chest = function (zone: string): Loose { return [{ id: 'reward', zone: zone, accepts: ['Chest'] }]; };
  if (key === 'reach_high') {
    return Object.assign(base, {
      tags: ['traversal'], start: 'ground', goal: { zone: 'high_ground' },
      zones: [{ id: 'ground', name: 'Ground', elevation: 0, layout: { x: -2, width: 10 } }, { id: 'high_ground', name: 'High Ground', elevation: 2, layout: { x: 5, width: 4 } }],
      pieces: [
        { id: 'crate', type: 'push_step', name: 'Crate', from: 'ground', to: 'high_ground', object: 'crate', x: -4, stepX: 2.3 },
        { id: 'vines', type: 'climb', name: 'Vines', from: 'ground', to: 'high_ground', ability: 'climb', look: 'vines', x: 6 },
      ],
      layout: { width: 16, depth: 8 }, rewardSlots: chest('high_ground'),
    });
  }
  if (key === 'locked_door') {
    return Object.assign(base, {
      tags: ['door'], start: 'outside', goal: { zone: 'inside' },
      zones: [{ id: 'outside', name: 'Outside', elevation: 0, layout: { x: -3, width: 8 } }, { id: 'inside', name: 'Inside', elevation: 0, layout: { x: 5, width: 6 } }],
      pieces: [
        { id: 'door', type: 'gate', name: 'Door', from: 'outside', to: 'inside', x: 1.5 },
        { id: 'lever', type: 'lever', name: 'Lever', zone: 'outside', opens: 'door', x: -5 },
        { id: 'switch', type: 'remote_switch', name: 'High Switch', zone: 'outside', opens: 'door', item: 'hit_distant_switch', x: -1.5 },
      ],
      layout: { width: 16, depth: 8 }, rewardSlots: chest('inside'),
    });
  }
  if (key === 'push_room') {
    return Object.assign(base, {
      tags: ['push_blocks'], start: 'room', goal: { zone: 'exit' },
      zones: [{ id: 'room', name: 'Room', elevation: 0, layout: { x: -2, width: 9 } }, { id: 'exit', name: 'Exit', elevation: 0, layout: { x: 5, width: 4 } }],
      grid: {
        zone: 'room', map: ['#######', '#.....#', '#.....#', '#.....#', '#.....#', '#######'], entry: [3, 4],
        blocks: [{ id: 'crate_1', name: 'Crate', at: [2, 2] }, { id: 'crate_2', name: 'Crate', at: [4, 3] }],
        plates: [{ id: 'plate_1', name: 'Plate', at: [1, 1], heavy: true }, { id: 'plate_2', name: 'Plate', at: [5, 1], heavy: true }],
        resettable: true,
      },
      pieces: [
        { id: 'exit_gate', type: 'gate', name: 'Exit Gate', from: 'room', to: 'exit', cell: [3, 0], x: 1 },
        { id: 'plates_open', type: 'opens_when', name: 'Plates open the gate', opens: 'exit_gate', mode: 'all',
          when: [{ id: 'plate_1', state: 'pressed' }, { id: 'plate_2', state: 'pressed' }] },
      ],
      layout: { width: 16, depth: 8 }, rewardSlots: chest('exit'),
    });
  }
  if (key === 'light_room') {
    return Object.assign(base, {
      tags: ['light_beam'], start: 'hall', goal: { zone: 'exit' },
      zones: [{ id: 'hall', name: 'Hall', elevation: 0, layout: { x: -2, width: 9 } }, { id: 'exit', name: 'Exit', elevation: 0, layout: { x: 5, width: 4 } }],
      grid: {
        zone: 'hall', map: ['#######', '#.....#', '#.....#', '#.....#', '#.....#', '#######'], entry: [2, 4], blocks: [],
        lasers: [{ id: 'emitter', name: 'Emitter', at: [0, 2], dir: 'E', breakable: true }],
        mirrors: [{ id: 'mirror', name: 'Mirror', at: [4, 2], angle: '\\', angles: ['/', '\\'] }],
        sensors: [{ id: 'light_switch', name: 'Light Switch', at: [4, 0] }],
        shield: { keyTag: 'hit_distant_switch' },
      },
      pieces: [
        { id: 'exit_gate', type: 'gate', name: 'Exit Gate', from: 'hall', to: 'exit', cell: [6, 4], x: 1 },
        { id: 'light_opens', type: 'opens_when', name: 'Light opens the gate', opens: 'exit_gate', mode: 'any', when: [{ id: 'light_switch', state: 'lit' }] },
      ],
      layout: { width: 16, depth: 8 }, rewardSlots: chest('exit'),
    });
  }
  return Object.assign(base, {
    start: 'low', goal: { zone: 'high' },
    zones: [{ id: 'low', name: 'Low Ground', elevation: 0, layout: { x: -2, width: 8 } }, { id: 'high', name: 'High Ground', elevation: 1, layout: { x: 4, width: 4 } }],
    pieces: [{ id: 'hop', type: 'jump', from: 'low', to: 'high' }],
    layout: { width: 14, depth: 6 },
  });
}

/** A starter puzzle for "New puzzle" in the builder. */
export function puzzleTemplate(id: string): Loose {
  const pid = String(id || 'new_puzzle');
  return {
    id: pid,
    name: titleCaseId(pid),
    description: '',
    tags: ['traversal'],
    start: 'ground',
    goal: { zone: 'high_ground' },
    zones: [
      { id: 'ground', name: 'Ground', elevation: 0, layout: { x: -2, width: 8 } },
      { id: 'high_ground', name: 'High Ground', elevation: 2, layout: { x: 4, width: 4 } },
    ],
    elements: [
      { id: 'crate', name: 'Crate', kind: 'crate', zone: 'ground', states: ['away', 'placed'], initial: 'away', layout: { x: -4, byState: { placed: { x: 1.4 } } } },
    ],
    actions: [
      { id: 'push_crate', label: 'Push the crate to the wall', at: 'ground', target: 'crate', needs: { abilities: ['push'], states: { crate: 'away' } }, sets: { crate: 'placed' } },
      { id: 'hop_up', label: 'Hop up via the crate', at: 'ground', to: 'high_ground', target: 'crate', needs: { abilities: ['jump'], states: { crate: 'placed' } } },
    ],
    solutions: [
      { id: 'crate_step', name: 'Crate Step', loadout: { abilities: ['push', 'jump'] }, parts: ['crate'], steps: ['push_crate', 'hop_up'] },
    ],
    layout: { width: 12, depth: 6 },
    features: [{ id: 'raised_block', type: 'cliff', zone: 'high_ground' }],
  };
}

export const PUZZLE_ENGINE_FUNCTIONS = [
  puzzleDefaults, puzzleHashSeed, puzzleRng, asList, uniqSorted, titleCaseId,
  baselineAbilities, effectiveAbilities, puzzleAtoms, loadoutAtoms, atomsToLoadout, describeAtoms,
  puzzlePartOwners, puzzleVariant, actionElementRefs, rollPuzzleVariant,
  initialPuzzleState, puzzleStateKey, puzzleMoves, defaultAnimation, moveBlockers, applyPuzzleMove, puzzleGoalReached,
  listPuzzleMoves, explorePuzzle, puzzlePathTo, solvePuzzle, minimalLoadouts, bitCount,
  analyzeSolution, replayPuzzleSteps, validatePuzzle, validatePuzzleFile,
  layoutPuzzle, biomeCovering, planPuzzlePlacement, puzzleTemplate,
  cellKey, parseCell, gridInfo, puzzleEnv, gridTile, gridOccupancy, gridWalkable, gridMovesFor, gridWalkPath, updateGridPlates,
  applyPuzzleTriggers, summarizePath, reflectBeam, traceGridBeams, updateGridBeams,
  pieceCatalog, roomInnerCell, expandPiece, obj2, terrainFeatures, compilePuzzle, puzzleVariantWith, routeDependencies,
  discoverRoutes, partNames, syncSolutions, puzzleTemplateList, puzzleFromTemplate, renameObjectKey, renamePuzzleRef, renamePuzzleState, puzzlePartList, gridTemplate,
] as const;

/** Browser source for PUZZLE_ENGINE_FUNCTIONS (types are already stripped at runtime). */
export function puzzleEngineSource(): string {
  return PUZZLE_ENGINE_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
