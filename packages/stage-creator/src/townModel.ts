/**
 * Town layouts (2D, side view) — pure, deterministic, DOM-free; unit-tested and shipped to the browser as
 * `/ui/town-model.js` (`window.TownModel`), the same way as stageModel.ts. The same shipping rules apply:
 * plain functions, no module state, only calls to functions in TOWN_MODEL_FUNCTIONS or JS built-ins.
 *
 * Coordinates: x = column (0 … width−1, left → right), y = row counted UP from the bottom (0 … height−1),
 * both in bricks (1 brick = 1 jump; 3 bricks ≈ one story). A "standing height" y at column x means a
 * character's feet can rest on a surface whose top is at y (the ground, a platform or a stair step).
 *
 *  - ground[x]      top of the ground at each column (standing height)
 *  - platforms      { id, x, y, w, material } — walkable decks (one-way: jump up through, drop down through)
 *  - stairs         { id, x, y, run, dir } — from the foot at (x − dir, y), steps rise one brick per column
 *  - ladders        { id, x, y0, y1 } — climb between two standing heights at one column
 *  - buildings      { id, type, x, y, w, h, door, required, chance, interiorStageId } — facades standing on y
 *  - landmarks      { id, key, x, y, w, h, required } — in-town monuments (special objects)
 *  - spots          { id, kind: npc | perch, x, y, label, params } — NPC places / eavesdrop perches
 *  - exits          { id, side: left | right, y, required } — where the street leaves the town
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

export interface TownIssue {
  path: string;
  message: string;
  severity: 'error' | 'warning' | 'info';
}

export function townSlug(id: unknown): boolean {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9_]{0,63}$/.test(id);
}

export function townDefById(list: Loose, id: unknown, key?: string): Loose {
  const k = key || 'id';
  if (!Array.isArray(list)) return null;
  for (const d of list) if (d && d[k] === id) return d;
  return null;
}

export function townNextId(list: Loose, prefix: string): string {
  const used: Loose = {};
  if (Array.isArray(list)) for (const e of list) if (e && e.id) used[e.id] = true;
  let n = 1;
  while (used[prefix + '_' + n]) n++;
  return prefix + '_' + n;
}

export function townTraversal(town: Loose, defs: Loose): Loose {
  const out: Loose = { maxJumpUp: 1, maxDropDown: 3 };
  for (const src of [defs && defs.traversal, town && town.traversal]) {
    if (!src || typeof src !== 'object') continue;
    for (const k of Object.keys(out)) if (typeof src[k] === 'number' && src[k] >= 0) out[k] = src[k];
  }
  return out;
}

/** The building catalogue entry and the resolved box (width, height, door) of a building. */
export function buildingBox(defs: Loose, b: Loose): Loose {
  const d = townDefById(defs && defs.townBuildings, b && b.type);
  const w = b && Number.isInteger(b.w) && b.w > 0 ? b.w : d ? d.w : 4;
  const h = b && Number.isInteger(b.h) && b.h > 0 ? b.h : d ? d.h : 4;
  const door = b && Number.isInteger(b.door) ? b.door : d ? d.door : 0;
  return { def: d, w, h, door };
}

/** The special-object entry and box of a landmark (side-view size). */
export function landmarkBox(defs: Loose, l: Loose): Loose {
  const d = townDefById(defs && defs.specialObjects, l && l.key, 'key');
  const sv = d && d.sideView ? d.sideView : d ? { w: d.footprint.w, h: d.height } : { w: 2, h: 3 };
  const w = l && Number.isInteger(l.w) && l.w > 0 ? l.w : sv.w;
  const h = l && Number.isInteger(l.h) && l.h > 0 ? l.h : sv.h;
  return { def: d, w, h };
}

export function createTown(opts: Loose, defs: Loose): Loose {
  const o = opts || {};
  const W = Math.max(16, Math.min(256, Math.round(o.width || 64)));
  const H = Math.max(6, Math.min(32, Math.round(o.height || 14)));
  const g = Math.max(0, Math.min(H - 2, Math.round(o.groundLevel === undefined ? 2 : o.groundLevel)));
  return {
    schemaVersion: 1,
    id: o.id || 'new_town',
    name: o.name || 'New Town',
    status: 'draft',
    townId: o.townId || null,
    biomeId: o.biomeId || '',
    tags: [],
    lore: [],
    size: { width: W, height: H },
    groundTerrain: o.groundTerrain || 'cobble',
    ground: new Array(W).fill(g),
    platforms: [],
    stairs: [],
    ladders: [],
    buildings: [],
    landmarks: [],
    spots: [],
    exits: [
      { id: 'left_road', side: 'left', y: g, required: true },
      { id: 'right_road', side: 'right', y: g, required: true },
    ],
    canBeMirrored: true,
  };
}

/** A town layout started from a towns.json record: its name, biome and an NPC spot for each resident. */
export function townFromRecord(record: Loose, defs: Loose, opts?: Loose): Loose {
  const r = record || {};
  const o = opts || {};
  const t = createTown({ id: o.id || r.id, name: r.name || r.id, width: o.width, height: o.height, townId: r.id, biomeId: r.biomeId, groundTerrain: o.groundTerrain }, defs);
  const g = t.ground[0];
  (Array.isArray(r.npcs) ? r.npcs : []).forEach((n: Loose, i: number) => {
    t.spots.push({ id: 'npc_' + (n.id || i), kind: 'npc', x: 8 + i * 10, y: g, label: n.name || n.id, params: { npcId: n.id, required: true, chance: 100, weight: 1 } });
  });
  return t;
}

export function normalizeTown(town: Loose): Loose {
  const t = town;
  if (typeof t.schemaVersion !== 'number') t.schemaVersion = 1;
  if (t.status !== 'production') t.status = 'draft';
  for (const k of ['tags', 'lore', 'platforms', 'stairs', 'ladders', 'buildings', 'landmarks', 'spots', 'exits']) if (!Array.isArray(t[k])) t[k] = [];
  if (t.townId === undefined || t.townId === '') t.townId = null;
  if (typeof t.biomeId !== 'string') t.biomeId = '';
  if (typeof t.groundTerrain !== 'string') t.groundTerrain = 'cobble';
  if (t.canBeMirrored === undefined) t.canBeMirrored = true;
  for (const b of t.buildings) if (b && typeof b.required !== 'boolean') b.required = false;
  for (const l of t.landmarks) if (l && typeof l.required !== 'boolean') l.required = true;
  for (const e of t.exits) if (e && typeof e.required !== 'boolean') e.required = false;
  return t;
}

/** Standing heights at every column: ground, platform tops and stair steps (sorted, unique). */
export function townSurfaces(town: Loose): number[][] {
  const W = town.size.width;
  const out: number[][] = [];
  for (let x = 0; x < W; x++) out.push([town.ground[x] || 0]);
  for (const p of town.platforms || []) {
    if (!p) continue;
    for (let x = p.x; x < p.x + p.w; x++) if (x >= 0 && x < W) (out[x] as number[]).push(p.y);
  }
  for (const s of town.stairs || []) {
    if (!s) continue;
    const dir = s.dir === 'left' ? -1 : 1;
    for (let i = 0; i < s.run; i++) {
      const x = s.x + dir * i;
      if (x >= 0 && x < W) (out[x] as number[]).push(s.y + i + 1);
    }
  }
  return out.map((list) => list.filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b));
}

export function hasSurface(surfaces: number[][], x: number, y: number): boolean {
  const col = surfaces[x];
  return !!col && col.indexOf(y) >= 0;
}

/** The highest standing height at column x that is at or below y (or the lowest surface). */
export function snapToSurface(town: Loose, x: number, y: number): number {
  const col = townSurfaces(town)[Math.max(0, Math.min(town.size.width - 1, x))] || [0];
  let best = col[0] as number;
  for (const v of col) if (v <= y) best = v;
  return best;
}

/**
 * Reachable standing spots from a set of starts (`[x, y]`), as a set of "x,y" keys. Moves: step to the
 * neighbouring column (up to maxJumpUp higher, down to maxDropDown lower), jump up through / drop down
 * through a platform in the same column, and climb ladders.
 */
export function townReachableFrom(town: Loose, defs: Loose, starts: number[][]): Loose {
  const W = town.size.width;
  const surfaces = townSurfaces(town);
  const trav = townTraversal(town, defs);
  const ladders: Loose = {};
  for (const l of town.ladders || []) {
    if (!l || !hasSurface(surfaces, l.x, l.y0) || !hasSurface(surfaces, l.x, l.y1)) continue;
    (ladders[l.x + ',' + l.y0] = ladders[l.x + ',' + l.y0] || []).push([l.x, l.y1]);
    (ladders[l.x + ',' + l.y1] = ladders[l.x + ',' + l.y1] || []).push([l.x, l.y0]);
  }
  const seen: Loose = {};
  const queue: number[][] = [];
  for (const s of starts) {
    if (!hasSurface(surfaces, s[0] as number, s[1] as number)) continue;
    const k = s[0] + ',' + s[1];
    if (!seen[k]) {
      seen[k] = true;
      queue.push(s);
    }
  }
  const ok = (from: number, to: number) => to - from <= trav.maxJumpUp && from - to <= trav.maxDropDown;
  for (let qi = 0; qi < queue.length; qi++) {
    const c = queue[qi] as number[];
    const x = c[0] as number;
    const y = c[1] as number;
    const next: number[][] = [];
    for (const nx of [x - 1, x + 1]) {
      if (nx < 0 || nx >= W) continue;
      for (const h of surfaces[nx] as number[]) if (ok(y, h)) next.push([nx, h]);
    }
    for (const h of surfaces[x] as number[]) if (h !== y && ok(y, h)) next.push([x, h]);
    for (const l of ladders[x + ',' + y] || []) next.push(l);
    for (const n of next) {
      const k = n[0] + ',' + n[1];
      if (seen[k]) continue;
      seen[k] = true;
      queue.push(n);
    }
  }
  return seen;
}

export function exitSpot(town: Loose, e: Loose): number[] {
  return [e.side === 'right' ? town.size.width - 1 : 0, e.y];
}

/** Reachability from every exit (and all of them together). */
export function townReachability(town: Loose, defs: Loose): Loose {
  const perExit: Loose = {};
  const all: Loose = {};
  for (const e of town.exits || []) {
    if (!e || !e.id) continue;
    const r = townReachableFrom(town, defs, [exitSpot(town, e)]);
    perExit[e.id] = r;
    for (const k of Object.keys(r)) all[k] = true;
  }
  let total = 0;
  const surfaces = townSurfaces(town);
  surfaces.forEach((col) => { total += col.length; });
  return { perExit, reachable: all, reached: Object.keys(all).length, total, surfaces };
}

/** The NPC plan of the town's spots (same rules as stage NPC places — see stageModel npcPlan). */
export function townNpcPlan(town: Loose): Loose[] {
  const slots: Loose[] = [];
  const byGroup: Loose = {};
  for (const s of town.spots || []) {
    if (!s || s.kind !== 'npc') continue;
    const p = s.params || {};
    const place = { id: s.id, label: s.label || s.id, weight: typeof p.weight === 'number' && p.weight > 0 ? p.weight : 1, share: 0 };
    const required = p.required === true;
    const chance = required ? 100 : typeof p.chance === 'number' ? Math.max(0, Math.min(100, p.chance)) : 100;
    const group = typeof p.group === 'string' && p.group.trim() ? p.group.trim() : null;
    if (group && byGroup[group]) {
      const slot = byGroup[group];
      slot.places.push(place);
      slot.required = slot.required || required;
      slot.chance = slot.required ? 100 : Math.max(slot.chance, chance);
      if (!slot.npcId && p.npcId) slot.npcId = p.npcId;
      continue;
    }
    const slot = { id: group || s.id, group, npcId: p.npcId || null, label: group || s.label || s.id, required, chance, places: [place] };
    if (group) byGroup[group] = slot;
    slots.push(slot);
  }
  for (const slot of slots) {
    const total = slot.places.reduce((t: number, q: Loose) => t + q.weight, 0);
    for (const q of slot.places) q.share = Math.round((q.weight / total) * 1000) / 10;
  }
  return slots;
}

function rangesOverlap(a0: number, a1: number, b0: number, b1: number): boolean {
  return a0 < b1 && b0 < a1;
}

/**
 * Validates a town layout against the catalogue and references `{ towns, biomes, stages, npcs }`.
 * Never throws. Errors block production.
 */
export function validateTown(town: Loose, defs: Loose, refs?: Loose): Loose {
  const issues: TownIssue[] = [];
  const add = (severity: 'error' | 'warning' | 'info', path: string, message: string) => issues.push({ path, message, severity });
  const err = (p: string, m: string) => add('error', p, m);
  const warn = (p: string, m: string) => add('warning', p, m);
  const info = (p: string, m: string) => add('info', p, m);
  const finish = () => {
    const errors = issues.filter((i) => i.severity === 'error');
    return { valid: errors.length === 0, errors, warnings: issues.filter((i) => i.severity === 'warning'), infos: issues.filter((i) => i.severity === 'info'), issues };
  };
  const ids = (name: string) => (refs && Array.isArray(refs[name]) ? refs[name].map((r: Loose) => (r && typeof r === 'object' ? r.id : r)) : null);
  if (!town || typeof town !== 'object') {
    err('', 'town layout must be an object');
    return finish();
  }
  const production = town.status === 'production';
  if (!townSlug(town.id)) err('id', 'id must be a slug (lowercase letters, digits, _)');
  if (typeof town.name !== 'string' || !town.name.trim()) (production ? err : warn)('name', 'town layout has no name');
  if (town.status !== 'draft' && town.status !== 'production') err('status', 'status must be draft or production');
  const towns = ids('towns');
  if (town.townId && towns && towns.indexOf(town.townId) < 0) err('townId', 'unknown town "' + town.townId + '" (towns.json)');
  if (!town.townId) info('townId', 'not linked to a towns.json town yet');
  const biomes = ids('biomes');
  if (town.biomeId && biomes && biomes.indexOf(town.biomeId) < 0) err('biomeId', 'unknown biome "' + town.biomeId + '"');
  const size = town.size;
  if (!size || !Number.isInteger(size.width) || !Number.isInteger(size.height) || size.width < 16 || size.width > 256 || size.height < 6 || size.height > 32) {
    err('size', 'size must be { width 16–256, height 6–32 } bricks');
    return finish();
  }
  const W = size.width;
  const H = size.height;
  if (!Array.isArray(town.ground) || town.ground.length !== W) {
    err('ground', 'ground must have one height per column (' + W + ')');
    return finish();
  }
  for (let x = 0; x < W; x++) {
    const g = town.ground[x];
    if (!Number.isInteger(g) || g < 0 || g > H - 2) {
      err('ground', 'ground height at column ' + x + ' must be a whole number 0…' + (H - 2));
      return finish();
    }
  }
  if (terrainOk(defs, town.groundTerrain) === false) err('groundTerrain', 'unknown terrain "' + town.groundTerrain + '"');
  for (const k of ['platforms', 'stairs', 'ladders', 'buildings', 'landmarks', 'spots', 'exits']) {
    if (!Array.isArray(town[k])) {
      err(k, k + ' must be a list');
      return finish();
    }
    const seen: Loose = {};
    town[k].forEach((e: Loose, i: number) => {
      if (!e || !townSlug(e.id)) err(k + '[' + i + ']', k + ': id must be a slug');
      else if (seen[e.id]) err(k + '[' + i + ']', k + ': duplicate id "' + e.id + '"');
      else seen[e.id] = true;
    });
  }
  // platforms / stairs / ladders
  town.platforms.forEach((p: Loose, i: number) => {
    const path = 'platforms[' + i + ']';
    if (![p.x, p.y, p.w].every((v: Loose) => Number.isInteger(v)) || p.w < 1) return err(path, 'platform needs whole-number x, y and w ≥ 1');
    if (p.x < 0 || p.x + p.w > W || p.y < 1 || p.y > H - 2) return err(path, 'platform ' + p.id + ' is outside the town');
    for (let x = p.x; x < p.x + p.w; x++) if (town.ground[x] >= p.y) return err(path, 'platform ' + p.id + ' is buried in the ground at column ' + x);
  });
  const surfaces = townSurfaces(town);
  town.stairs.forEach((s: Loose, i: number) => {
    const path = 'stairs[' + i + ']';
    if (![s.x, s.y, s.run].every((v: Loose) => Number.isInteger(v)) || s.run < 1 || (s.dir !== 'left' && s.dir !== 'right')) return err(path, 'stairs need whole-number x, y, run ≥ 1 and dir left / right');
    const dir = s.dir === 'left' ? -1 : 1;
    const end = s.x + dir * (s.run - 1);
    if (Math.min(s.x, end) < 0 || Math.max(s.x, end) >= W || s.y + s.run > H - 1 || s.y < 0) return err(path, 'stairs ' + s.id + ' run outside the town');
    const foot = s.x - dir;
    const top = end + dir;
    if (foot >= 0 && foot < W && !hasSurface(surfaces, foot, s.y)) warn(path, 'stairs ' + s.id + ' have no landing at their foot (column ' + foot + ', height ' + s.y + ')');
    if (top >= 0 && top < W && !hasSurface(surfaces, top, s.y + s.run)) warn(path, 'stairs ' + s.id + ' lead nowhere (no landing at column ' + top + ', height ' + (s.y + s.run) + ')');
  });
  town.ladders.forEach((l: Loose, i: number) => {
    const path = 'ladders[' + i + ']';
    if (![l.x, l.y0, l.y1].every((v: Loose) => Number.isInteger(v)) || l.x < 0 || l.x >= W) return err(path, 'ladder needs whole-number x, y0, y1 inside the town');
    if (!hasSurface(surfaces, l.x, l.y0) || !hasSurface(surfaces, l.x, l.y1)) err(path, 'ladder ' + l.id + ' must join two standing heights at column ' + l.x);
  });
  // exits & reachability
  const reach = townReachability(town, defs);
  const at = (x: number, y: number) => !!reach.reachable[x + ',' + y];
  if (!town.exits.length) (production ? err : warn)('exits', 'the town has no exits');
  if (town.exits.length && !town.exits.some((e: Loose) => e.required)) (production ? err : warn)('exits', 'no exit is required');
  town.exits.forEach((e: Loose, i: number) => {
    const path = 'exits[' + i + ']';
    if (e.side !== 'left' && e.side !== 'right') return err(path, 'exit side must be left or right');
    const spot = exitSpot(town, e);
    if (!hasSurface(surfaces, spot[0] as number, spot[1] as number)) err(path, 'exit ' + e.id + ' is not on a surface (column ' + spot[0] + ', height ' + e.y + ')');
  });
  const reqExits = town.exits.filter((e: Loose) => e.required && reach.perExit[e.id]);
  for (const a of reqExits) {
    for (const b of reqExits) {
      if (a === b) continue;
      const s = exitSpot(town, b);
      if (!reach.perExit[a.id][s[0] + ',' + s[1]]) err('exits[' + town.exits.indexOf(b) + ']', 'required exit "' + b.id + '" cannot be reached from "' + a.id + '"');
    }
  }
  // buildings, landmarks: supported, no overlaps, reachable doors
  const boxes: Loose[] = [];
  const stages = refs && Array.isArray(refs.stages) ? refs.stages : null;
  town.buildings.forEach((b: Loose, i: number) => {
    const path = 'buildings[' + i + ']';
    const bx = buildingBox(defs, b);
    if (!bx.def) err(path, 'unknown building type "' + b.type + '"');
    if (![b.x, b.y].every((v: Loose) => Number.isInteger(v))) return err(path, 'building needs whole-number x, y');
    const label = b.label || (bx.def ? bx.def.label : b.type);
    if (b.x < 0 || b.x + bx.w > W || b.y < 0 || b.y + bx.h > H) return err(path, label + ' sticks out of the town');
    if (bx.door < 0 || bx.door >= bx.w) err(path, label + ': door must be within the building');
    for (let x = b.x; x < b.x + bx.w; x++) {
      if (!hasSurface(surfaces, x, b.y)) {
        err(path, label + ' is not standing on ground or a platform at column ' + x + ' (height ' + b.y + ')');
        break;
      }
    }
    if (b.chance !== undefined && (!Number.isInteger(b.chance) || b.chance < 0 || b.chance > 100)) err(path, label + ': chance must be 0–100');
    const doorAt = at(b.x + bx.door, b.y);
    if (!doorAt) (b.required ? err : warn)(path, (b.required ? 'required ' : '') + label + '’s door cannot be reached from an exit');
    if (b.interiorStageId) {
      const st = stages ? stages.find((s: Loose) => s && s.id === b.interiorStageId) : null;
      if (stages && !st) warn(path, label + ' links to unknown interior "' + b.interiorStageId + '"');
      else if (st && st.kind && st.kind !== 'interior') warn(path, label + ' links to "' + b.interiorStageId + '", which is not an interior');
    } else if (bx.def && bx.def.interiorKind) {
      info(path, label + ' has no interior linked yet');
    }
    boxes.push({ path, label, x0: b.x, x1: b.x + bx.w, y0: b.y, y1: b.y + bx.h });
  });
  town.landmarks.forEach((l: Loose, i: number) => {
    const path = 'landmarks[' + i + ']';
    const lb = landmarkBox(defs, l);
    if (!lb.def) err(path, 'special object key "' + l.key + '" is not registered');
    if (![l.x, l.y].every((v: Loose) => Number.isInteger(v))) return err(path, 'landmark needs whole-number x, y');
    const label = l.label || (lb.def ? lb.def.label : l.key);
    if (l.x < 0 || l.x + lb.w > W || l.y < 0 || l.y + lb.h > H) return err(path, label + ' sticks out of the town');
    for (let x = l.x; x < l.x + lb.w; x++) {
      if (!hasSurface(surfaces, x, l.y)) {
        err(path, label + ' is not standing on ground or a platform at column ' + x);
        break;
      }
    }
    let near = false;
    for (let x = l.x - 1; x <= l.x + lb.w; x++) if (at(x, l.y)) near = true;
    if (!near) (l.required ? err : warn)(path, label + ' cannot be reached from an exit');
    boxes.push({ path, label, x0: l.x, x1: l.x + lb.w, y0: l.y, y1: l.y + lb.h });
  });
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (rangesOverlap(a.x0, a.x1, b.x0, b.x1) && rangesOverlap(a.y0, a.y1, b.y0, b.y1)) err(b.path, b.label + ' overlaps ' + a.label);
    }
  }
  // placeables placed in the town (Stage Studio → Items)
  if (town.props !== undefined) {
    if (!Array.isArray(town.props)) err('props', 'props must be a list');
    else {
      const placeables = ids('placeables');
      const seenProps: Loose = {};
      town.props.forEach((p: Loose, i: number) => {
        const path = 'props[' + i + ']';
        if (!p || !townSlug(p.id)) return err(path, 'props: id must be a slug');
        if (seenProps[p.id]) return err(path, 'props: duplicate id "' + p.id + '"');
        seenProps[p.id] = true;
        if (typeof p.placeableId !== 'string' || !p.placeableId) return err(path, 'prop ' + p.id + ' needs a placeableId');
        if (placeables && placeables.indexOf(p.placeableId) < 0) warn(path, 'prop ' + p.id + ' uses unknown placeable "' + p.placeableId + '"');
        if (typeof p.x !== 'number' || !(p.x >= 0 && p.x < W) || !Number.isInteger(p.y)) return err(path, 'prop ' + p.id + ' needs x (0…' + W + ') and a whole-number y');
        if (!hasSurface(surfaces, Math.floor(p.x), p.y)) err(path, 'prop ' + p.id + ' is not standing on a surface at column ' + Math.floor(p.x) + ' (height ' + p.y + ')');
        if (p.depth !== undefined && ['back', 'street', 'front'].indexOf(p.depth) < 0) err(path, 'prop depth must be back, street or front');
        if (p.lift !== undefined && (typeof p.lift !== 'number' || p.lift < 0 || p.lift > H)) err(path, 'prop lift must be 0…' + H + ' bricks');
        if (p.chance !== undefined && (!Number.isInteger(p.chance) || p.chance < 0 || p.chance > 100)) err(path, 'prop chance must be 0–100');
      });
    }
  }
  // spots
  const npcs = ids('npcs');
  town.spots.forEach((s: Loose, i: number) => {
    const path = 'spots[' + i + ']';
    if (s.kind !== 'npc' && s.kind !== 'perch') err(path, 'spot kind must be npc or perch');
    if (!Number.isInteger(s.x) || !Number.isInteger(s.y) || !hasSurface(surfaces, s.x, s.y)) return err(path, 'spot ' + s.id + ' is not on a surface');
    if (!at(s.x, s.y)) (s.params && s.params.required ? err : warn)(path, 'spot ' + s.id + ' cannot be reached from an exit');
    const p = s.params || {};
    if (p.npcId && npcs && npcs.indexOf(p.npcId) < 0) err(path, 'unknown NPC "' + p.npcId + '"');
    if (p.chance !== undefined && (!Number.isInteger(p.chance) || p.chance < 0 || p.chance > 100)) err(path, 'chance must be 0–100');
  });
  if (reach.reached < reach.total) info('', (reach.total - reach.reached) + ' standing spot(s) cannot be reached from an exit');
  if (!town.buildings.some((b: Loose) => b.required)) warn('buildings', 'no building is required');
  if (!Array.isArray(town.lore) || !town.lore.length) warn('lore', 'no lore facts yet');
  return finish();
}

function terrainOk(defs: Loose, id: unknown): boolean | null {
  if (!defs || !Array.isArray(defs.terrain)) return null;
  return !!townDefById(defs.terrain, id);
}

/** Reference roll: which optional buildings (by their chance, default 50 %) and NPCs appear this time. */
export function rollTown(town: Loose, seed: unknown): Loose {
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
  const buildings = (town.buildings || []).filter((b: Loose) => b.required || next() * 100 < (typeof b.chance === 'number' ? b.chance : 50)).map((b: Loose) => b.id);
  const npcs: Loose[] = [];
  for (const slot of townNpcPlan(town)) {
    if (!slot.required && next() * 100 >= slot.chance) continue;
    const total = slot.places.reduce((t: number, q: Loose) => t + q.weight, 0);
    let r = next() * total;
    let place = slot.places[slot.places.length - 1];
    for (const q of slot.places) {
      r -= q.weight;
      if (r < 0) {
        place = q;
        break;
      }
    }
    npcs.push({ slot: slot.id, npcId: slot.npcId, spotId: place.id });
  }
  return { buildings, npcs };
}

/** The town mirrored left ↔ right (for towns with canBeMirrored). */
export function mirrorTown(town: Loose, defs: Loose): Loose {
  const t = JSON.parse(JSON.stringify(town));
  const W = t.size.width;
  t.ground = town.ground.slice().reverse();
  for (const p of t.platforms) p.x = W - p.x - p.w;
  for (const s of t.stairs) {
    s.x = W - 1 - s.x;
    s.dir = s.dir === 'left' ? 'right' : 'left';
  }
  for (const l of t.ladders) l.x = W - 1 - l.x;
  for (const b of t.buildings) {
    const bx = buildingBox(defs, b);
    b.x = W - b.x - bx.w;
    const door = bx.w - 1 - bx.door;
    // keep the catalogue default implicit so mirroring twice gives back the same file
    if (bx.def && door === bx.def.door && (b.w === undefined || b.w === bx.def.w)) delete b.door;
    else b.door = door;
  }
  for (const l of t.landmarks) l.x = W - l.x - landmarkBox(defs, l).w;
  for (const s of t.spots) s.x = W - 1 - s.x;
  for (const e of t.exits) e.side = e.side === 'left' ? 'right' : 'left';
  if (Array.isArray(t.props)) for (const p of t.props) {
    if (!p) continue;
    p.x = W - p.x;
    if (Math.abs(p.x - Math.round(p.x)) < 1e-9 && p.x >= W) p.x = W - 0.5;
    if (p.flip) delete p.flip;
    else p.flip = true;
  }
  return t;
}

export function townSummary(town: Loose, validation: Loose): Loose {
  const t = town || {};
  return {
    id: t.id, name: t.name, status: t.status, townId: t.townId || null, biomeId: t.biomeId || '', size: t.size || null,
    buildings: (t.buildings || []).length, required: (t.buildings || []).filter((b: Loose) => b.required).length,
    landmarks: (t.landmarks || []).map((l: Loose) => l.key),
    errorCount: validation ? validation.errors.length : 0, warningCount: validation ? validation.warnings.length : 0,
  };
}

/**
 * Which town layouts use each catalogue entry — `{ terrain, specialObjects, townBuildings }`, each
 * `{ id: ['town:<layoutId>', …] }` (merged with the stage usage so catalogue edits cannot orphan a town).
 */
export function townCatalogueUsage(towns: Loose[]): Loose {
  const out: Loose = { terrain: {}, specialObjects: {}, townBuildings: {} };
  const add = (group: string, id: unknown, tid: string) => {
    if (typeof id !== 'string' || !id) return;
    const list = out[group][id] || (out[group][id] = []);
    if (list.indexOf(tid) < 0) list.push(tid);
  };
  for (const t of Array.isArray(towns) ? towns : []) {
    if (!t || !t.id) continue;
    const tid = 'town:' + t.id;
    add('terrain', t.groundTerrain, tid);
    for (const b of Array.isArray(t.buildings) ? t.buildings : []) if (b) add('townBuildings', b.type, tid);
    for (const l of Array.isArray(t.landmarks) ? t.landmarks : []) if (l) add('specialObjects', l.key, tid);
  }
  return out;
}

export const TOWN_MODEL_FUNCTIONS = [
  townSlug, townDefById, townNextId, townTraversal, buildingBox, landmarkBox, createTown, townFromRecord, normalizeTown,
  townSurfaces, hasSurface, snapToSurface, townReachableFrom, exitSpot, townReachability, townNpcPlan, rangesOverlap,
  validateTown, terrainOk, rollTown, mirrorTown, townSummary, townCatalogueUsage,
] as const;

export function townModelSource(): string {
  return TOWN_MODEL_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
