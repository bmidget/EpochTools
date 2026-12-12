/**
 * Stage Creator model — pure, deterministic, DOM-free.
 *
 * Unit-tested in Node AND shipped to the browser: `stageModelSource()` serialises these functions with
 * Function.prototype.toString() and the server serves them as `/ui/model.js` (`window.StageModel`), so the
 * editor runs exactly the code the tests exercise (same pattern as stage-studio/stageEngine.ts).
 *
 * Rules for anything added here:
 *  - plain `function` declarations only; no closures over module state (constants live inside functions);
 *  - only call other functions listed in STAGE_MODEL_FUNCTIONS (or JS built-ins);
 *  - erasable TypeScript only, no runtime imports.
 *
 * Conventions:
 *  - Grid space: cell (x, y); x runs west→east, y runs north→south (row 0 = north edge).
 *  - One cell = one cube brick. Height is an integer level (bricks). 1 brick = 1 jump, 3 bricks ≈ 1 story.
 *  - World space (Unity): worldX = x·b, worldZ = (depth−1−y)·b, worldY = level·b, b = one brick.
 *  - The stage JSON is the single source of truth; editing functions mutate it in place.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

export type StageIssueSeverity = 'error' | 'warning' | 'info';

export interface StageIssue {
  /** Dotted JSON path, e.g. `objects[2].key`, `layers.base[3]` ('' = whole stage). */
  path: string;
  message: string;
  severity: StageIssueSeverity;
  /** Cells to highlight in the editor ([x, y] pairs). */
  cells?: number[][];
}

export interface StageValidationResult {
  valid: boolean;
  errors: StageIssue[];
  warnings: StageIssue[];
  infos: StageIssue[];
  issues: StageIssue[];
}

// ---------------------------------------------------------------------------------------------
// Constants & defaults
// ---------------------------------------------------------------------------------------------

export function stageGridDefaults(): Loose {
  return { brickPx: 100, bricksPerStory: 3, maxStories: 4, minSize: 4, maxSize: 128 };
}

/** The catalogue's grid block with defaults filled in, plus `maxHeight` (= bricksPerStory × maxStories). */
export function resolveGrid(defs: Loose): Loose {
  const base = stageGridDefaults();
  const g = defs && defs.grid && typeof defs.grid === 'object' ? defs.grid : {};
  const out: Loose = {};
  for (const k of Object.keys(base)) out[k] = typeof g[k] === 'number' && g[k] > 0 ? g[k] : base[k];
  out.maxHeight = out.bricksPerStory * out.maxStories;
  return out;
}

/** Natural movement rules: catalogue defaults, overridden per stage by `stage.traversal`. */
export function resolveTraversal(stage: Loose, defs: Loose): { maxJumpUp: number; maxDropDown: number } {
  const out: Loose = { maxJumpUp: 1, maxDropDown: 3 };
  const sources = [defs && defs.traversal, stage && stage.traversal];
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const k of Object.keys(out)) {
      if (typeof src[k] === 'number' && src[k] >= 0) out[k] = src[k];
    }
  }
  return out;
}

export function isSlug(id: unknown): boolean {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9_]{0,63}$/.test(id);
}

/** Kinds of stage: overworld areas (incl. monuments), building interiors and caves / dungeons. */
export function stageKinds(): string[] {
  return ['area', 'interior', 'cave'];
}

export function stageSides(): string[] {
  return ['north', 'east', 'south', 'west'];
}

export function stageAnchors(): string[] {
  return ['nw', 'n', 'ne', 'w', 'c', 'e', 'sw', 's', 'se'];
}

export function variationAspects(): string[] {
  return ['terrain', 'overlay', 'height', 'objects', 'hotspots', 'entrances', 'connectors'];
}

/** What a new stage lets the generator vary (outside locked cells / elements). */
export function defaultVariationAllow(): Loose {
  return { terrain: true, overlay: true, height: false, objects: true, hotspots: false, entrances: true, connectors: false };
}

export function defById(list: Loose, id: unknown): Loose {
  if (!Array.isArray(list)) return null;
  for (const d of list) if (d && d.id === id) return d;
  return null;
}

export function specialDef(defs: Loose, key: unknown): Loose {
  const list = defs && Array.isArray(defs.specialObjects) ? defs.specialObjects : [];
  for (const d of list) if (d && d.key === key) return d;
  return null;
}

/** The catalogue entry behind a placed object (`special` objects resolve through their key). */
export function objectDef(defs: Loose, obj: Loose): Loose {
  if (!obj) return null;
  if (obj.type === 'special') return specialDef(defs, obj.key);
  return defById(defs && defs.objects, obj.type);
}

export function objectBlocks(defs: Loose, obj: Loose): boolean {
  if (obj && typeof obj.blocksMovement === 'boolean') return obj.blocksMovement;
  const d = objectDef(defs, obj);
  return d ? d.blocksMovement !== false : true;
}

export function objectLabel(defs: Loose, obj: Loose): string {
  if (obj && typeof obj.label === 'string' && obj.label) return obj.label;
  const d = objectDef(defs, obj);
  if (d && d.label) return d.label;
  return obj ? String(obj.type === 'special' ? obj.key : obj.type) : '';
}

/** A fresh id `<prefix>_<n>` not used by any element in `list`. */
export function nextId(list: Loose, prefix: string): string {
  const used: Loose = {};
  if (Array.isArray(list)) for (const e of list) if (e && typeof e.id === 'string') used[e.id] = true;
  let n = 1;
  while (used[prefix + '_' + n]) n++;
  return prefix + '_' + n;
}

export function cloneStage(stage: Loose): Loose {
  return JSON.parse(JSON.stringify(stage));
}

// ---------------------------------------------------------------------------------------------
// Grid access
// ---------------------------------------------------------------------------------------------

export function inBounds(stage: Loose, x: number, y: number): boolean {
  const w = stage && stage.size ? stage.size.width : 0;
  const d = stage && stage.size ? stage.size.depth : 0;
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < w && y < d;
}

export function layerChar(stage: Loose, layer: string, x: number, y: number): string {
  const rows = stage && stage.layers ? stage.layers[layer] : null;
  const row = Array.isArray(rows) ? rows[y] : null;
  return typeof row === 'string' ? row.charAt(x) : '';
}

/** Terrain id at a cell, or null for void / unknown. */
export function cellTerrain(stage: Loose, x: number, y: number): string | null {
  const ch = layerChar(stage, 'base', x, y);
  if (!ch || ch === '_') return null;
  const id = stage.legend && stage.legend.base ? stage.legend.base[ch] : null;
  return typeof id === 'string' ? id : null;
}

export function isVoid(stage: Loose, x: number, y: number): boolean {
  return cellTerrain(stage, x, y) === null;
}

/** Overlay item id at a cell, or null. */
export function cellOverlay(stage: Loose, x: number, y: number): string | null {
  const ch = layerChar(stage, 'overlay', x, y);
  if (!ch || ch === '.') return null;
  const id = stage.legend && stage.legend.overlay ? stage.legend.overlay[ch] : null;
  return typeof id === 'string' ? id : null;
}

export function cellHeight(stage: Loose, x: number, y: number): number {
  const rows = stage && stage.layers ? stage.layers.height : null;
  const row = Array.isArray(rows) ? rows[y] : null;
  const v = Array.isArray(row) ? row[x] : 0;
  return typeof v === 'number' && isFinite(v) ? v : 0;
}

export function cellLocked(stage: Loose, x: number, y: number): boolean {
  return layerChar(stage, 'locks', x, y) === '#';
}

export function legendCharPool(layer: string): string {
  const lower = 'abcdefghijklmnopqrstuvwxyz';
  const upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const more = '0123456789!$%&*+-/:;<=>?@^`|~';
  return layer === 'base' ? lower + upper + more : upper + lower + more;
}

/** The legend character for a tile id, assigning a fresh one if needed (prefers the id's initial). */
export function ensureLegendChar(stage: Loose, layer: string, id: string | null): string {
  const empty = layer === 'base' ? '_' : '.';
  if (id === null || id === undefined || id === '') return empty;
  if (!stage.legend) stage.legend = { base: { _: null }, overlay: { '.': null } };
  if (!stage.legend[layer]) stage.legend[layer] = {};
  const legend = stage.legend[layer];
  for (const ch of Object.keys(legend)) if (legend[ch] === id) return ch;
  const initial = String(id).charAt(0);
  const preferred = layer === 'base' ? initial.toLowerCase() : initial.toUpperCase();
  const pool = preferred + legendCharPool(layer);
  for (let i = 0; i < pool.length; i++) {
    const ch = pool.charAt(i);
    if (ch === '_' || ch === '.' || ch === '#' || ch === '"' || ch === '\\') continue;
    if (!Object.prototype.hasOwnProperty.call(legend, ch)) {
      legend[ch] = id;
      return ch;
    }
  }
  for (let code = 0xc0; code < 0x2000; code++) {
    const ch = String.fromCharCode(code);
    if (!Object.prototype.hasOwnProperty.call(legend, ch)) {
      legend[ch] = id;
      return ch;
    }
  }
  throw new Error('legend is full');
}

/**
 * Sets one cell of a layer. `base` / `overlay` take a tile id (null = void / nothing), `height` a level,
 * `locks` a boolean. Returns true when something changed.
 */
export function setCellValue(stage: Loose, layer: string, x: number, y: number, value: Loose): boolean {
  if (!inBounds(stage, x, y)) return false;
  if (layer === 'height') {
    const row = stage.layers.height[y];
    const v = Math.max(0, Math.round(Number(value) || 0));
    if (row[x] === v) return false;
    row[x] = v;
    return true;
  }
  let ch: string;
  if (layer === 'locks') ch = value ? '#' : '.';
  else ch = ensureLegendChar(stage, layer, value);
  const rows = stage.layers[layer];
  const row = rows[y];
  if (row.charAt(x) === ch) return false;
  rows[y] = row.slice(0, x) + ch + row.slice(x + 1);
  return true;
}

export function paintCells(stage: Loose, layer: string, cells: number[][], value: Loose): number {
  let n = 0;
  for (const c of cells) if (setCellValue(stage, layer, c[0] as number, c[1] as number, value)) n++;
  return n;
}

/** Raises / lowers heights by `delta`, clamped to 0 … maxHeight; void cells are skipped. */
export function adjustHeights(stage: Loose, cells: number[][], delta: number, maxHeight: number): number {
  let n = 0;
  for (const c of cells) {
    const x = c[0] as number;
    const y = c[1] as number;
    if (!inBounds(stage, x, y) || isVoid(stage, x, y)) continue;
    const v = Math.max(0, Math.min(maxHeight, cellHeight(stage, x, y) + delta));
    if (setCellValue(stage, 'height', x, y, v)) n++;
  }
  return n;
}

export function rectCells(x0: number, y0: number, x1: number, y1: number): number[][] {
  const out: number[][] = [];
  const ax = Math.min(x0, x1);
  const bx = Math.max(x0, x1);
  const ay = Math.min(y0, y1);
  const by = Math.max(y0, y1);
  for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) out.push([x, y]);
  return out;
}

/** A size×size square brush centred on (cx, cy), clipped to the stage. */
export function brushCells(stage: Loose, cx: number, cy: number, size: number): number[][] {
  const s = Math.max(1, Math.round(size || 1));
  const o = -Math.floor((s - 1) / 2);
  const out: number[][] = [];
  for (let dy = 0; dy < s; dy++) {
    for (let dx = 0; dx < s; dx++) {
      const x = cx + o + dx;
      const y = cy + o + dy;
      if (inBounds(stage, x, y)) out.push([x, y]);
    }
  }
  return out;
}

/** Cells 4-connected to (x, y) with the same value in `layer`. */
export function floodFillCells(stage: Loose, layer: string, x: number, y: number): number[][] {
  if (!inBounds(stage, x, y)) return [];
  const w = stage.size.width;
  const keyAt = (cx: number, cy: number): string =>
    layer === 'height' ? String(cellHeight(stage, cx, cy)) : layerChar(stage, layer, cx, cy);
  const target = keyAt(x, y);
  const seen = new Uint8Array(w * stage.size.depth);
  const out: number[][] = [];
  const stack = [[x, y]];
  seen[y * w + x] = 1;
  while (stack.length) {
    const c = stack.pop() as number[];
    out.push(c);
    const nbs = [[c[0]! + 1, c[1]!], [c[0]! - 1, c[1]!], [c[0]!, c[1]! + 1], [c[0]!, c[1]! - 1]];
    for (const nb of nbs) {
      const nx = nb[0]!;
      const ny = nb[1]!;
      if (!inBounds(stage, nx, ny) || seen[ny * w + nx]) continue;
      if (keyAt(nx, ny) !== target) continue;
      seen[ny * w + nx] = 1;
      stack.push([nx, ny]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Creating, normalising, resizing
// ---------------------------------------------------------------------------------------------

export function clampSize(v: unknown, defs: Loose): number {
  const g = resolveGrid(defs);
  const n = Math.round(Number(v) || 0);
  return Math.max(g.minSize, Math.min(g.maxSize, n));
}

/** A new blank stage filled with `baseTile` (default: the first walkable terrain). */
export function createStage(opts: Loose, defs: Loose): Loose {
  const o = opts || {};
  const w = clampSize(o.width || 24, defs);
  const d = clampSize(o.depth || 16, defs);
  let baseTile = o.baseTile;
  if (!baseTile) {
    const terr = defs && Array.isArray(defs.terrain) ? defs.terrain : [];
    const firstWalk = terr.find((t: Loose) => t && t.walkable !== false);
    baseTile = firstWalk ? firstWalk.id : 'grass';
  }
  const stage: Loose = {
    schemaVersion: 1,
    id: o.id || 'new_stage',
    name: o.name || 'New Stage',
    kind: stageKinds().indexOf(o.kind) >= 0 ? o.kind : 'area',
    status: 'draft',
    isMonument: !!o.isMonument,
    monumentId: o.monumentId || null,
    biomeId: o.biomeId || '',
    tags: [],
    lore: [],
    size: { width: w, depth: d },
    legend: { base: { _: null }, overlay: { '.': null } },
    layers: { base: [], overlay: [], height: [], locks: [] },
    objects: [],
    hotspots: [],
    entrances: [],
    connectors: [],
    variation: { allow: defaultVariationAllow() },
    canBeMirrored: true,
  };
  if (stage.isMonument) {
    stage.monumentId = o.monumentId || stage.id;
    stage.monument = monumentDefaults();
  }
  const ch = ensureLegendChar(stage, 'base', baseTile);
  for (let y = 0; y < d; y++) {
    stage.layers.base.push(ch.repeat(w));
    stage.layers.overlay.push('.'.repeat(w));
    stage.layers.height.push(new Array(w).fill(0));
    stage.layers.locks.push('.'.repeat(w));
  }
  return stage;
}

/** True when size and all grid layers have the right shape (other checks rely on this). */
export function gridShapeOk(stage: Loose): boolean {
  if (!stage || !stage.size || !stage.layers) return false;
  const w = stage.size.width;
  const d = stage.size.depth;
  if (!Number.isInteger(w) || !Number.isInteger(d) || w < 1 || d < 1) return false;
  for (const layer of ['base', 'overlay', 'locks']) {
    const rows = stage.layers[layer];
    if (!Array.isArray(rows) || rows.length !== d) return false;
    for (const r of rows) if (typeof r !== 'string' || r.length !== w) return false;
  }
  const h = stage.layers.height;
  if (!Array.isArray(h) || h.length !== d) return false;
  for (const r of h) if (!Array.isArray(r) || r.length !== w) return false;
  return true;
}

/**
 * Fills in optional / newer fields so older or hand-written files load (mutates and returns the stage).
 * Does not repair malformed grids — validation reports those.
 */
export function normalizeStage(stage: Loose): Loose {
  const s = stage;
  if (typeof s.schemaVersion !== 'number') s.schemaVersion = 1;
  if (s.status !== 'production') s.status = 'draft';
  s.isMonument = !!s.isMonument;
  if (s.monumentId === undefined || s.monumentId === '') s.monumentId = null;
  if (typeof s.biomeId !== 'string') s.biomeId = '';
  if (typeof s.name !== 'string') s.name = '';
  if (stageKinds().indexOf(s.kind) < 0) s.kind = 'area';
  if (s.canBeMirrored === undefined) s.canBeMirrored = true;
  for (const k of ['tags', 'lore', 'objects', 'hotspots', 'entrances', 'connectors']) if (!Array.isArray(s[k])) s[k] = [];
  if (!s.legend || typeof s.legend !== 'object') s.legend = {};
  if (!s.legend.base || typeof s.legend.base !== 'object') s.legend.base = {};
  if (!s.legend.overlay || typeof s.legend.overlay !== 'object') s.legend.overlay = {};
  s.legend.base['_'] = null;
  s.legend.overlay['.'] = null;
  if (!s.layers || typeof s.layers !== 'object') s.layers = {};
  const w = s.size && Number.isInteger(s.size.width) ? s.size.width : 0;
  const d = s.size && Number.isInteger(s.size.depth) ? s.size.depth : 0;
  if (!Array.isArray(s.layers.locks) && w > 0 && d > 0) {
    s.layers.locks = [];
    for (let y = 0; y < d; y++) s.layers.locks.push('.'.repeat(w));
  }
  if (!s.variation || typeof s.variation !== 'object') s.variation = {};
  const allow = defaultVariationAllow();
  const given = s.variation.allow && typeof s.variation.allow === 'object' ? s.variation.allow : {};
  for (const k of Object.keys(allow)) if (typeof given[k] === 'boolean') allow[k] = given[k];
  s.variation.allow = allow;
  for (const list of [s.objects, s.hotspots, s.entrances, s.connectors]) {
    for (const e of list) if (e && typeof e === 'object' && typeof e.locked !== 'boolean') e.locked = false;
  }
  if (s.isMonument || (s.monument && typeof s.monument === 'object')) {
    const given = s.monument && typeof s.monument === 'object' ? s.monument : {};
    const m = Object.assign(monumentDefaults(), given);
    m.visualVariantPools = Object.assign(monumentDefaults().visualVariantPools, given.visualVariantPools || {});
    s.monument = m;
  }
  for (const h of s.hotspots) {
    if (h && typeof h === 'object') {
      if (!Array.isArray(h.rects)) h.rects = [];
      if (!h.params || typeof h.params !== 'object') h.params = {};
    }
  }
  for (const e of s.entrances) {
    if (e && typeof e === 'object') {
      if (!Array.isArray(e.tags)) e.tags = [];
      e.required = !!e.required;
    }
  }
  if (s.cameraTrack && typeof s.cameraTrack === 'object') {
    const ct = s.cameraTrack;
    const mode = ct.mode === 'playerProgress' || ct.mode === 'entrySweep' ? ct.mode : 'none';
    const wps = Array.isArray(ct.waypoints)
      ? ct.waypoints
          .filter((wp: Loose) => wp && typeof wp === 'object' && isFinite(wp.x) && isFinite(wp.z))
          .map((wp: Loose) => ({
            x: Math.round(Number(wp.x) * 100) / 100,
            z: Math.round(Number(wp.z) * 100) / 100,
            yOffset: isFinite(wp.yOffset) ? Number(wp.yOffset) : 4,
            pitch: isFinite(wp.pitch) ? Number(wp.pitch) : 18,
            zoom: isFinite(wp.zoom) ? Number(wp.zoom) : 18,
            handoffRadius: isFinite(wp.handoffRadius) ? Math.max(0.5, Number(wp.handoffRadius)) : 3.5,
          }))
      : [];
    s.cameraTrack = {
      mode,
      blendOutSeconds: isFinite(ct.blendOutSeconds) ? Math.max(0.05, Number(ct.blendOutSeconds)) : 0.6,
      ...(ct.returnToStageCamera !== undefined ? { returnToStageCamera: !!ct.returnToStageCamera } : {}),
      ...(typeof ct.cueType === 'string' && ct.cueType ? { cueType: ct.cueType } : {}),
      ...(ct.triggerRect && typeof ct.triggerRect === 'object' && isFinite(ct.triggerRect.x) && isFinite(ct.triggerRect.y)
        ? { triggerRect: { x: Math.round(ct.triggerRect.x), y: Math.round(ct.triggerRect.y), w: Math.max(1, Math.round(ct.triggerRect.w || 1)), h: Math.max(1, Math.round(ct.triggerRect.h || 1)) } }
        : {}),
      ...(ct.progressStart && isFinite(ct.progressStart.x) && isFinite(ct.progressStart.z)
        ? { progressStart: { x: Number(ct.progressStart.x), z: Number(ct.progressStart.z) } }
        : {}),
      ...(ct.progressEnd && isFinite(ct.progressEnd.x) && isFinite(ct.progressEnd.z)
        ? { progressEnd: { x: Number(ct.progressEnd.x), z: Number(ct.progressEnd.z) } }
        : {}),
      waypoints: wps,
    };
  }
  if (Array.isArray(s.subStages)) {
    s.subStages = s.subStages.filter((ss: Loose) => ss && typeof ss === 'object').map((ss: Loose, idx: number) => {
      const sid = typeof ss.subStageId === 'string' && ss.subStageId.trim()
        ? ss.subStageId.trim()
        : typeof ss.id === 'string' && ss.id.trim()
          ? ss.id.trim()
          : 'sub_' + (idx + 1);
      const lbl = typeof ss.label === 'string' && ss.label.trim()
        ? ss.label.trim()
        : typeof ss.name === 'string' && ss.name.trim()
          ? ss.name.trim()
          : 'Sub-Stage ' + (idx + 1);
      return {
        id: sid,
        subStageId: sid,
        name: typeof ss.name === 'string' && ss.name.trim() ? ss.name.trim() : lbl,
        label: lbl,
        kind: typeof ss.kind === 'string' && ss.kind ? ss.kind : (s.kind || 'area'),
        status: typeof ss.status === 'string' && ss.status ? ss.status : (s.status || 'draft'),
        biomeId: typeof ss.biomeId === 'string' && ss.biomeId ? ss.biomeId : (s.biomeId || ''),
        ...(typeof ss.backdropType === 'string' && ss.backdropType ? { backdropType: ss.backdropType } : {}),
        ...(typeof ss.customBackdropRef === 'string' && ss.customBackdropRef ? { customBackdropRef: ss.customBackdropRef } : {}),
        size: ss.size && typeof ss.size === 'object' ? { width: Math.max(4, Math.round(ss.size.width || 24)), depth: Math.max(4, Math.round(ss.size.depth || 12)) } : { width: 24, depth: 12 },
        legend: ss.legend && typeof ss.legend === 'object' ? ss.legend : { base: { _: null }, overlay: { '.': null } },
        layers: ss.layers && typeof ss.layers === 'object' ? ss.layers : { base: [], overlay: [], height: [], locks: [] },
        objects: Array.isArray(ss.objects) ? ss.objects : [],
        hotspots: Array.isArray(ss.hotspots) ? ss.hotspots : [],
        entrances: Array.isArray(ss.entrances) ? ss.entrances : [],
        connectors: Array.isArray(ss.connectors) ? ss.connectors : [],
        ...(ss.cameraTrack ? { cameraTrack: ss.cameraTrack } : {}),
      };
    });
    if (s.subStages.length > 0 && (Array.isArray(s.internalLinks) || Array.isArray(s.externalEntrances))) {
      const linkSummary = summarizeMultiStageExport(s);
      s.internalLinks = linkSummary.internalLinks;
      s.externalEntrances = linkSummary.externalEntrances;
    }
  }
  if (s.miniMap && typeof s.miniMap === 'object') {
    s.miniMap = buildStageMiniMap(s);
  }
  return s;
}

/**
 * Save-time tidy (only when the grid shape is valid): void cells carry no overlay / height / lock, and
 * legend entries no cell uses are dropped.
 */
export function tidyStage(stage: Loose): Loose {
  if (!gridShapeOk(stage)) return stage;
  const w = stage.size.width;
  const d = stage.size.depth;
  for (let y = 0; y < d; y++) {
    for (let x = 0; x < w; x++) {
      if (layerChar(stage, 'base', x, y) !== '_') continue;
      setCellValue(stage, 'overlay', x, y, null);
      setCellValue(stage, 'height', x, y, 0);
      setCellValue(stage, 'locks', x, y, false);
    }
  }
  for (const layer of ['base', 'overlay']) {
    const used: Loose = {};
    for (const row of stage.layers[layer]) for (let i = 0; i < row.length; i++) used[row.charAt(i)] = true;
    const legend = stage.legend[layer];
    for (const ch of Object.keys(legend)) {
      if (ch === '_' || ch === '.') continue;
      if (!used[ch]) delete legend[ch];
    }
  }
  return stage;
}

/** Column / row shift applied when resizing from `oldW×oldD` to `newW×newD` pinned at `anchor`. */
export function anchorOffset(anchor: string, oldW: number, oldD: number, newW: number, newD: number): { dx: number; dy: number } {
  const a = stageAnchors().indexOf(anchor) >= 0 ? anchor : 'nw';
  const col = a === 'nw' || a === 'w' || a === 'sw' ? 0 : a === 'ne' || a === 'e' || a === 'se' ? 2 : 1;
  const row = a === 'nw' || a === 'n' || a === 'ne' ? 0 : a === 'sw' || a === 's' || a === 'se' ? 2 : 1;
  const dx = col === 0 ? 0 : col === 2 ? newW - oldW : Math.floor((newW - oldW) / 2);
  const dy = row === 0 ? 0 : row === 2 ? newD - oldD : Math.floor((newD - oldD) / 2);
  return { dx, dy };
}

/**
 * Returns a resized copy (the input is untouched) and a report of what was clipped or removed.
 * New cells get `fillTile` (null = void). Elements shift with the anchor.
 */
export function resizeStage(stage: Loose, newW: number, newD: number, anchor: string, fillTile: string | null): Loose {
  const src = stage;
  const oldW = src.size.width;
  const oldD = src.size.depth;
  const off = anchorOffset(anchor, oldW, oldD, newW, newD);
  const s = cloneStage(src);
  s.size = { width: newW, depth: newD };
  const fillCh = ensureLegendChar(s, 'base', fillTile);
  s.layers = { base: [], overlay: [], height: [], locks: [] };
  for (let y = 0; y < newD; y++) {
    let b = '';
    let o = '';
    let l = '';
    const h: number[] = [];
    for (let x = 0; x < newW; x++) {
      const ox = x - off.dx;
      const oy = y - off.dy;
      const inside = ox >= 0 && oy >= 0 && ox < oldW && oy < oldD;
      b += inside ? layerChar(src, 'base', ox, oy) || fillCh : fillCh;
      o += inside ? layerChar(src, 'overlay', ox, oy) || '.' : '.';
      l += inside ? (layerChar(src, 'locks', ox, oy) === '#' ? '#' : '.') : '.';
      h.push(inside ? cellHeight(src, ox, oy) : 0);
    }
    s.layers.base.push(b);
    s.layers.overlay.push(o);
    s.layers.height.push(h);
    s.layers.locks.push(l);
  }
  const removed: string[] = [];
  const clipped: string[] = [];
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < newW && y < newD;

  s.objects = (s.objects || []).filter((o: Loose) => {
    o.x += off.dx;
    o.y += off.dy;
    const ok = inside(o.x, o.y) && inside(o.x + o.w - 1, o.y + o.d - 1);
    if (!ok) removed.push('object ' + o.id);
    return ok;
  });
  s.hotspots = (s.hotspots || []).filter((h: Loose) => {
    let cut = false;
    h.rects = (h.rects || [])
      .map((r: Loose) => {
        const x0 = Math.max(0, r.x + off.dx);
        const y0 = Math.max(0, r.y + off.dy);
        const x1 = Math.min(newW, r.x + off.dx + r.w);
        const y1 = Math.min(newD, r.y + off.dy + r.h);
        const nr = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        if (nr.w !== r.w || nr.h !== r.h) cut = true;
        return nr;
      })
      .filter((r: Loose) => r.w > 0 && r.h > 0);
    if (h.rects.length === 0) {
      removed.push('hotspot ' + h.id);
      return false;
    }
    if (cut) clipped.push('hotspot ' + h.id);
    return true;
  });
  s.entrances = (s.entrances || []).filter((e: Loose) => {
    if (e.side === 'interior') {
      const at = e.at || { x: 0, y: 0 };
      e.at = { x: at.x + off.dx, y: at.y + off.dy };
      const ok = inside(e.at.x, e.at.y);
      if (!ok) removed.push('entrance ' + e.id);
      return ok;
    }
    const alongX = e.side === 'north' || e.side === 'south';
    const len = alongX ? newW : newD;
    const start = (e.start || 0) + (alongX ? off.dx : off.dy);
    const a = Math.max(0, start);
    const b = Math.min(len, start + (e.width || 1));
    if (b <= a) {
      removed.push('entrance ' + e.id);
      return false;
    }
    if (a !== start || b - a !== (e.width || 1)) clipped.push('entrance ' + e.id);
    e.start = a;
    e.width = b - a;
    return true;
  });
  s.connectors = (s.connectors || []).filter((c: Loose) => {
    c.from = { x: c.from.x + off.dx, y: c.from.y + off.dy };
    c.to = { x: c.to.x + off.dx, y: c.to.y + off.dy };
    const lanes = connectorLanes(c);
    const ok = lanes.every((l: Loose) => inside(l.from.x, l.from.y) && inside(l.to.x, l.to.y));
    if (!ok) removed.push('connector ' + c.id);
    return ok;
  });
  tidyStage(s);
  return { stage: s, report: { removed, clipped, offset: off } };
}

// ---------------------------------------------------------------------------------------------
// Element geometry
// ---------------------------------------------------------------------------------------------

export function objectCells(obj: Loose): number[][] {
  const out: number[][] = [];
  const w = Math.max(1, Math.round(obj.w || 1));
  const d = Math.max(1, Math.round(obj.d || 1));
  for (let y = obj.y; y < obj.y + d; y++) for (let x = obj.x; x < obj.x + w; x++) out.push([x, y]);
  return out;
}

/** Union of rectangles as unique cells. */
export function rectListCells(rects: Loose): number[][] {
  const seen: Loose = {};
  const out: number[][] = [];
  if (!Array.isArray(rects)) return out;
  for (const r of rects) {
    if (!r) continue;
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        const k = x + ',' + y;
        if (seen[k]) continue;
        seen[k] = true;
        out.push([x, y]);
      }
    }
  }
  return out;
}

export function rectContains(r: Loose, x: number, y: number): boolean {
  return !!r && x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
}

/** Entrance roles: `both` (default — in and out), `entry` (players arrive here), `exit` (players leave here). */
export function entranceRoles(): string[] {
  return ['both', 'entry', 'exit'];
}

export function entranceRole(e: Loose): string {
  return e && (e.role === 'entry' || e.role === 'exit') ? e.role : 'both';
}

/**
 * Checks a `when` block ({ flags: [...], notFlags: [...] } — the element only exists / is active while every
 * flag is set and none of the notFlags is) and a `trigger` block ({ eventId?, setsFlags?, note? } — what
 * happens when the player interacts with it / enters it). Returns [path-suffix, message, severity] triples.
 */
export function conditionProblems(el: Loose, refs: Loose): Loose[] {
  const out: Loose[] = [];
  const strList = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim().length > 0);
  if (el.when !== undefined) {
    const w = el.when;
    if (!w || typeof w !== 'object' || Array.isArray(w)) out.push(['.when', 'when must be { flags, notFlags }', 'error']);
    else {
      if (w.flags !== undefined && !strList(w.flags)) out.push(['.when.flags', 'when.flags must be a list of flag names', 'error']);
      if (w.notFlags !== undefined && !strList(w.notFlags)) out.push(['.when.notFlags', 'when.notFlags must be a list of flag names', 'error']);
      if (!(w.flags && w.flags.length) && !(w.notFlags && w.notFlags.length)) out.push(['.when', 'condition has no flags (remove it or add a flag)', 'warning']);
    }
  }
  if (el.trigger !== undefined) {
    const t = el.trigger;
    if (!t || typeof t !== 'object' || Array.isArray(t)) out.push(['.trigger', 'trigger must be { eventId, setsFlags, note }', 'error']);
    else {
      if (t.setsFlags !== undefined && !strList(t.setsFlags)) out.push(['.trigger.setsFlags', 'trigger.setsFlags must be a list of flag names', 'error']);
      if (t.eventId !== undefined && t.eventId !== '') {
        const ids = refIds(refs, 'events');
        if (typeof t.eventId !== 'string') out.push(['.trigger.eventId', 'trigger.eventId must be an event id', 'error']);
        else if (ids && ids.indexOf(t.eventId) < 0) out.push(['.trigger.eventId', 'unknown event "' + t.eventId + '"', 'error']);
      }
      if (t.note !== undefined && typeof t.note !== 'string') out.push(['.trigger.note', 'trigger.note must be text', 'error']);
      if (!t.eventId && !(t.setsFlags && t.setsFlags.length) && !t.note) out.push(['.trigger', 'trigger does nothing yet (add an event, a flag or a note)', 'warning']);
    }
  }
  return out;
}

/** Flags a stage sets (triggers, monument, scenarios) and flags its conditions depend on. */
export function stageFlags(stage: Loose): Loose {
  const sets: Loose = {};
  const needs: Loose = {};
  const lists = [stage.objects, stage.hotspots];
  for (const list of lists) {
    for (const el of Array.isArray(list) ? list : []) {
      if (!el) continue;
      if (el.trigger && Array.isArray(el.trigger.setsFlags)) for (const f of el.trigger.setsFlags) sets[f] = true;
      if (el.when) for (const f of [].concat(el.when.flags || [], el.when.notFlags || [])) needs[f] = true;
    }
  }
  const m = stage.monument;
  if (stage.isMonument && m) {
    for (const f of m.setsFlags || []) sets[f] = true;
    for (const sc of m.scenarios || []) for (const f of (sc && sc.setsFlags) || []) sets[f] = true;
  }
  return { sets: Object.keys(sets).sort(), needs: Object.keys(needs).sort() };
}

/** Cells an entrance occupies (edge span or the interior cell). Not clipped to the stage. */
export function entranceCells(stage: Loose, e: Loose): number[][] {
  if (!e) return [];
  if (e.side === 'interior') return e.at ? [[e.at.x, e.at.y]] : [];
  const w = stage.size.width;
  const d = stage.size.depth;
  const start = Math.round(e.start || 0);
  const n = Math.max(1, Math.round(e.width || 1));
  const out: number[][] = [];
  for (let i = start; i < start + n; i++) {
    if (e.side === 'north') out.push([i, 0]);
    else if (e.side === 'south') out.push([i, d - 1]);
    else if (e.side === 'west') out.push([0, i]);
    else if (e.side === 'east') out.push([w - 1, i]);
  }
  return out;
}

/** The side of the stage a border cell lies on (corners prefer north/south), or null for interior cells. */
export function edgeSideOf(stage: Loose, x: number, y: number): string | null {
  const w = stage.size.width;
  const d = stage.size.depth;
  if (y === 0) return 'north';
  if (y === d - 1) return 'south';
  if (x === 0) return 'west';
  if (x === w - 1) return 'east';
  return null;
}

/** Straight-line info between two cells. */
export function connectorLine(from: Loose, to: Loose): { dx: number; dy: number; dist: number; straight: boolean } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const straight = (dx === 0) !== (dy === 0);
  return { dx, dy, dist: Math.abs(dx) + Math.abs(dy), straight };
}

/** Lanes of a (possibly wide) connector: north/south runs widen towards +x, east/west runs towards +y. */
export function connectorLanes(c: Loose): Array<{ from: Loose; to: Loose }> {
  const n = Math.max(1, Math.round((c && c.width) || 1));
  const vertical = c.from.x === c.to.x;
  const out: Array<{ from: Loose; to: Loose }> = [];
  for (let i = 0; i < n; i++) {
    const ox = vertical ? i : 0;
    const oy = vertical ? 0 : i;
    out.push({ from: { x: c.from.x + ox, y: c.from.y + oy }, to: { x: c.to.x + ox, y: c.to.y + oy } });
  }
  return out;
}

/** Cells strictly between two cells on a straight line (empty when not straight). */
export function cellsBetween(from: Loose, to: Loose): number[][] {
  const line = connectorLine(from, to);
  if (!line.straight) return [];
  const sx = Math.sign(line.dx);
  const sy = Math.sign(line.dy);
  const out: number[][] = [];
  for (let i = 1; i < line.dist; i++) out.push([from.x + sx * i, from.y + sy * i]);
  return out;
}

/** Every cell a connector touches: landings plus the cells between them, for all lanes. */
export function connectorCells(c: Loose): number[][] {
  const out: number[][] = [];
  for (const lane of connectorLanes(c)) {
    out.push([lane.from.x, lane.from.y]);
    for (const b of cellsBetween(lane.from, lane.to)) out.push(b);
    out.push([lane.to.x, lane.to.y]);
  }
  return out;
}

/** Stairs / ramps: step the heights of the cells between the landings evenly from one landing to the other. */
export function autoFillConnectorHeights(stage: Loose, c: Loose, defs: Loose): number {
  const def = defById(defs && defs.connectorTypes, c.type);
  if (!def || !def.fillBetween) return 0;
  let n = 0;
  for (const lane of connectorLanes(c)) {
    if (!inBounds(stage, lane.from.x, lane.from.y) || !inBounds(stage, lane.to.x, lane.to.y)) continue;
    const between = cellsBetween(lane.from, lane.to);
    const hf = cellHeight(stage, lane.from.x, lane.from.y);
    const ht = cellHeight(stage, lane.to.x, lane.to.y);
    const dist = between.length + 1;
    between.forEach((cell, i) => {
      const h = hf + Math.round(((ht - hf) * (i + 1)) / dist);
      if (setCellValue(stage, 'height', cell[0] as number, cell[1] as number, h)) n++;
    });
  }
  return n;
}

// ---------------------------------------------------------------------------------------------
// Walkability & reachability
// ---------------------------------------------------------------------------------------------

/** Row-major walkable flags: terrain walkable, no blocking overlay item, not under a blocking object. */
export function walkGrid(stage: Loose, defs: Loose): boolean[] {
  const w = stage.size.width;
  const d = stage.size.depth;
  const walk: boolean[] = new Array(w * d).fill(false);
  const terrain = defs && Array.isArray(defs.terrain) ? defs.terrain : [];
  const overlay = defs && Array.isArray(defs.overlay) ? defs.overlay : [];
  for (let y = 0; y < d; y++) {
    for (let x = 0; x < w; x++) {
      const t = defById(terrain, cellTerrain(stage, x, y));
      if (!t || t.walkable === false) continue;
      const o = cellOverlay(stage, x, y);
      const od = o ? defById(overlay, o) : null;
      if (od && od.blocksMovement) continue;
      walk[y * w + x] = true;
    }
  }
  for (const obj of Array.isArray(stage.objects) ? stage.objects : []) {
    if (!obj || !objectBlocks(defs, obj)) continue;
    for (const c of objectCells(obj)) if (inBounds(stage, c[0] as number, c[1] as number)) walk[(c[1] as number) * w + (c[0] as number)] = false;
  }
  return walk;
}

/** Can a player walk / jump / drop from cell a to the 4-neighbour b without a connector? */
export function canStep(ha: number, hb: number, trav: Loose): boolean {
  const dh = hb - ha;
  return dh <= trav.maxJumpUp && -dh <= trav.maxDropDown;
}

/** Directed connector links as [fromIndex, toIndex, connectorIndex] (every connector works both ways). */
export function connectorLinks(stage: Loose): number[][] {
  const w = stage.size.width;
  const out: number[][] = [];
  (Array.isArray(stage.connectors) ? stage.connectors : []).forEach((c: Loose, ci: number) => {
    if (!c || !c.from || !c.to) return;
    for (const lane of connectorLanes(c)) {
      if (!inBounds(stage, lane.from.x, lane.from.y) || !inBounds(stage, lane.to.x, lane.to.y)) continue;
      const a = lane.from.y * w + lane.from.x;
      const b = lane.to.y * w + lane.to.x;
      out.push([a, b, ci]);
      out.push([b, a, ci]);
    }
  });
  return out;
}

/** Cells reachable from `starts` (row-major flags). `walk` may be passed in to avoid recomputing it. */
export function reachableFrom(stage: Loose, defs: Loose, starts: number[][], walk?: boolean[]): boolean[] {
  const w = stage.size.width;
  const d = stage.size.depth;
  const wk = walk || walkGrid(stage, defs);
  const trav = resolveTraversal(stage, defs);
  const links: Loose = {};
  for (const l of connectorLinks(stage)) (links[l[0] as number] || (links[l[0] as number] = [])).push(l[1]);
  const seen: boolean[] = new Array(w * d).fill(false);
  const queue: number[] = [];
  for (const s of starts) {
    const x = s[0] as number;
    const y = s[1] as number;
    if (!inBounds(stage, x, y)) continue;
    const i = y * w + x;
    if (!wk[i] || seen[i]) continue;
    seen[i] = true;
    queue.push(i);
  }
  for (let qi = 0; qi < queue.length; qi++) {
    const i = queue[qi] as number;
    const x = i % w;
    const y = (i - x) / w;
    const h = cellHeight(stage, x, y);
    const nbs = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
    for (const nb of nbs) {
      const nx = nb[0] as number;
      const ny = nb[1] as number;
      if (nx < 0 || ny < 0 || nx >= w || ny >= d) continue;
      const j = ny * w + nx;
      if (seen[j] || !wk[j]) continue;
      if (!canStep(h, cellHeight(stage, nx, ny), trav)) continue;
      seen[j] = true;
      queue.push(j);
    }
    for (const j of links[i] || []) {
      if (seen[j] || !wk[j]) continue;
      seen[j] = true;
      queue.push(j);
    }
  }
  return seen;
}

/** Reachability from every entrance (and their union). */
export function stageReachability(stage: Loose, defs: Loose): Loose {
  const w = stage.size.width;
  const d = stage.size.depth;
  const walk = walkGrid(stage, defs);
  const all: boolean[] = new Array(w * d).fill(false);
  const perEntrance: Loose = {};
  for (const e of Array.isArray(stage.entrances) ? stage.entrances : []) {
    if (!e || !e.id) continue;
    const r = reachableFrom(stage, defs, entranceCells(stage, e), walk);
    perEntrance[e.id] = r;
    for (let i = 0; i < r.length; i++) if (r[i]) all[i] = true;
  }
  let walkable = 0;
  let reached = 0;
  for (let i = 0; i < walk.length; i++) {
    if (walk[i]) walkable++;
    if (all[i]) reached++;
  }
  return { width: w, depth: d, walk, reachable: all, perEntrance, walkable, reached };
}

/**
 * Generator hand-off graph: walkable cells grouped into same-level regions, the links between them
 * (jump / drop / connector), and which regions each entrance lands in.
 */
export function deriveRegions(stage: Loose, defs: Loose): Loose {
  const w = stage.size.width;
  const d = stage.size.depth;
  const reach = stageReachability(stage, defs);
  const walk = reach.walk;
  const trav = resolveTraversal(stage, defs);
  const regionOf: number[] = new Array(w * d).fill(-1);
  const regions: Loose[] = [];
  for (let start = 0; start < w * d; start++) {
    if (!walk[start] || regionOf[start] !== -1) continue;
    const id = regions.length;
    const sx = start % w;
    const sy = (start - sx) / w;
    const level = cellHeight(stage, sx, sy);
    const region = { id, level, cells: 0, bounds: { x: sx, y: sy, w: 1, h: 1 }, reachable: false };
    let x0 = sx;
    let y0 = sy;
    let x1 = sx;
    let y1 = sy;
    const stack = [start];
    regionOf[start] = id;
    while (stack.length) {
      const i = stack.pop() as number;
      const x = i % w;
      const y = (i - x) / w;
      region.cells++;
      if (reach.reachable[i]) region.reachable = true;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      const nbs = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
      for (const nb of nbs) {
        const nx = nb[0] as number;
        const ny = nb[1] as number;
        if (nx < 0 || ny < 0 || nx >= w || ny >= d) continue;
        const j = ny * w + nx;
        if (!walk[j] || regionOf[j] !== -1 || cellHeight(stage, nx, ny) !== level) continue;
        regionOf[j] = id;
        stack.push(j);
      }
    }
    region.bounds = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    regions.push(region);
  }
  const linkMap: Loose = {};
  const addLink = (a: number, b: number, kind: string, connectorId: string | null) => {
    if (a === b || a < 0 || b < 0) return;
    const k = a + '>' + b + ':' + kind + ':' + (connectorId || '');
    if (!linkMap[k]) linkMap[k] = { from: a, to: b, kind, connectorId };
  };
  for (let y = 0; y < d; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!walk[i]) continue;
      const h = cellHeight(stage, x, y);
      const nbs = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
      for (const nb of nbs) {
        const nx = nb[0] as number;
        const ny = nb[1] as number;
        if (nx < 0 || ny < 0 || nx >= w || ny >= d) continue;
        const j = ny * w + nx;
        if (!walk[j] || regionOf[j] === regionOf[i]) continue;
        const hn = cellHeight(stage, nx, ny);
        if (!canStep(h, hn, trav)) continue;
        addLink(regionOf[i] as number, regionOf[j] as number, hn > h ? 'jump' : hn < h ? 'drop' : 'walk', null);
      }
    }
  }
  const conns = Array.isArray(stage.connectors) ? stage.connectors : [];
  for (const l of connectorLinks(stage)) {
    const a = l[0] as number;
    const b = l[1] as number;
    if (!walk[a] || !walk[b]) continue;
    const c = conns[l[2] as number];
    addLink(regionOf[a] as number, regionOf[b] as number, c.type, c.id);
  }
  const entrances: Loose = {};
  for (const e of Array.isArray(stage.entrances) ? stage.entrances : []) {
    const ids: number[] = [];
    for (const c of entranceCells(stage, e)) {
      if (!inBounds(stage, c[0] as number, c[1] as number)) continue;
      const r = regionOf[(c[1] as number) * w + (c[0] as number)] as number;
      if (r >= 0 && ids.indexOf(r) < 0) ids.push(r);
    }
    entrances[e.id] = ids;
  }
  const regionGrid: number[][] = [];
  for (let y = 0; y < d; y++) regionGrid.push(regionOf.slice(y * w, y * w + w));
  const links = Object.keys(linkMap).sort().map((k) => linkMap[k]);
  return { regions, links, entrances, regionGrid };
}

// ---------------------------------------------------------------------------------------------
// Connector rules
// ---------------------------------------------------------------------------------------------

/**
 * Checks a connector against its type's rules. Returns human-readable problems (empty = OK).
 * Used by validation and by the editor's live placement preview.
 */
export function connectorProblems(stage: Loose, defs: Loose, c: Loose, walk?: boolean[]): string[] {
  const out: string[] = [];
  const def = defById(defs && defs.connectorTypes, c && c.type);
  if (!def) return ['unknown connector type "' + (c && c.type) + '"'];
  if (!c.from || !c.to || !Number.isInteger(c.from.x) || !Number.isInteger(c.from.y) || !Number.isInteger(c.to.x) || !Number.isInteger(c.to.y)) {
    return ['from / to must be cells {x, y}'];
  }
  const line = connectorLine(c.from, c.to);
  if (!line.straight) return [def.label + ' must run in a straight line (same row or column) between two different cells'];
  if (def.adjacentOnly && line.dist !== 1) out.push(def.label + ' must join two neighbouring cells (distance is ' + line.dist + ')');
  if (typeof def.minRun === 'number' && line.dist < def.minRun) out.push(def.label + ' needs a run of at least ' + def.minRun + ' cells (has ' + line.dist + ')');
  if (typeof def.maxSpan === 'number' && line.dist > def.maxSpan) out.push(def.label + ' spans at most ' + def.maxSpan + ' cells (has ' + line.dist + ')');
  if (def.crossesGap && line.dist < 2) out.push(def.label + ' must cross at least one cell');
  const wk = walk || walkGrid(stage, defs);
  const w = stage.size.width;
  const lanes = connectorLanes(c);
  for (let li = 0; li < lanes.length; li++) {
    const lane = lanes[li] as Loose;
    const tag = lanes.length > 1 ? ' (lane ' + (li + 1) + ')' : '';
    if (!inBounds(stage, lane.from.x, lane.from.y) || !inBounds(stage, lane.to.x, lane.to.y)) {
      out.push('landing outside the stage' + tag);
      continue;
    }
    for (const end of [lane.from, lane.to]) {
      if (!wk[end.y * w + end.x]) out.push('landing ' + end.x + ',' + end.y + ' is not walkable' + tag);
    }
    const hf = cellHeight(stage, lane.from.x, lane.from.y);
    const ht = cellHeight(stage, lane.to.x, lane.to.y);
    const rise = Math.abs(ht - hf);
    if (def.sameLevel && rise !== 0) out.push(def.label + ' landings must be level (heights ' + hf + ' and ' + ht + ')' + tag);
    if (typeof def.minRise === 'number' && rise < def.minRise) out.push(def.label + ' must climb at least ' + def.minRise + ' brick' + (def.minRise === 1 ? '' : 's') + tag);
    if (typeof def.maxRise === 'number' && rise > def.maxRise) out.push(def.label + ' climbs at most ' + def.maxRise + ' bricks (climbs ' + rise + ')' + tag);
    if (typeof def.maxRisePerCell === 'number' && rise > line.dist * def.maxRisePerCell) {
      out.push(def.label + ' climbing ' + rise + ' bricks needs a run of ' + Math.ceil(rise / def.maxRisePerCell) + ' cells (has ' + line.dist + ')' + tag);
    }
    const between = cellsBetween(lane.from, lane.to);
    for (const b of between) {
      const bx = b[0] as number;
      const by = b[1] as number;
      if (def.needsGround && isVoid(stage, bx, by)) out.push('cell ' + bx + ',' + by + ' under the ' + def.label.toLowerCase() + ' is void' + tag);
      if (def.crossesGap && wk[by * w + bx] && cellHeight(stage, bx, by) >= hf) {
        out.push('cell ' + bx + ',' + by + ' is not a gap (walkable at deck height or above)' + tag);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

export function refIds(refs: Loose, name: string): string[] | null {
  if (!refs || !Array.isArray(refs[name])) return null;
  return refs[name].map((r: Loose) => (r && typeof r === 'object' ? r.id : r));
}

export function checkParam(spec: Loose, value: Loose, refs: Loose): string | null {
  const t = spec && spec.type;
  if (t === 'int' || t === 'number') {
    if (typeof value !== 'number' || !isFinite(value) || (t === 'int' && !Number.isInteger(value))) return 'must be ' + (t === 'int' ? 'a whole number' : 'a number');
    if (typeof spec.min === 'number' && value < spec.min) return 'must be ≥ ' + spec.min;
    if (typeof spec.max === 'number' && value > spec.max) return 'must be ≤ ' + spec.max;
    return null;
  }
  if (t === 'bool') return typeof value === 'boolean' ? null : 'must be true or false';
  if (t === 'string') return typeof value === 'string' ? null : 'must be text';
  if (t === 'enum') return Array.isArray(spec.values) && spec.values.indexOf(value) >= 0 ? null : 'must be one of ' + (spec.values || []).join(', ');
  if (t === 'ref') {
    if (typeof value !== 'string') return 'must be an id';
    const ids = refIds(refs, spec.ref);
    if (ids && ids.indexOf(value) < 0) return 'unknown ' + spec.ref + ' id "' + value + '"';
    return null;
  }
  return null;
}

/**
 * Validates a stage against the catalogue and (optionally) campaign references
 * `{ biomes, epochs, factions, events, monuments }`. Never throws.
 * Errors block `production`; warnings are worth a look; infos are FYI (e.g. unreachable cells, which
 * are often intentional).
 */
export function validateStage(stage: Loose, defs: Loose, refs?: Loose): StageValidationResult {
  const issues: StageIssue[] = [];
  const add = (severity: StageIssueSeverity, path: string, message: string, cells?: number[][]) => {
    const issue: StageIssue = { path, message, severity };
    if (cells && cells.length) issue.cells = cells;
    issues.push(issue);
  };
  const err = (p: string, m: string, cells?: number[][]) => add('error', p, m, cells);
  const warn = (p: string, m: string, cells?: number[][]) => add('warning', p, m, cells);
  const info = (p: string, m: string, cells?: number[][]) => add('info', p, m, cells);
  const finish = (): StageValidationResult => {
    const errors = issues.filter((i) => i.severity === 'error');
    const warnings = issues.filter((i) => i.severity === 'warning');
    const infos = issues.filter((i) => i.severity === 'info');
    return { valid: errors.length === 0, errors, warnings, infos, issues };
  };

  if (!stage || typeof stage !== 'object' || Array.isArray(stage)) {
    err('', 'stage must be a JSON object');
    return finish();
  }
  const grid = resolveGrid(defs);
  const production = stage.status === 'production';

  // ---- identity & metadata
  if (!isSlug(stage.id)) err('id', 'id must be lowercase letters, digits and _ (starting with a letter or digit, max 64)');
  if (stage.status !== 'draft' && stage.status !== 'production') err('status', 'status must be "draft" or "production"');
  if (stage.kind !== undefined && stageKinds().indexOf(stage.kind) < 0) err('kind', 'kind must be area, interior or cave');
  if (stage.isMonument && stage.kind && stage.kind !== 'area') err('kind', 'monuments are overworld areas (kind "area")');
  if (typeof stage.name !== 'string' || !stage.name.trim()) (production ? err : warn)('name', 'stage has no name');
  const biomes = refIds(refs, 'biomes');
  if (!stage.biomeId) {
    if ((stage.kind || 'area') === 'area') warn('biomeId', 'no biome set');
  } else if (biomes && biomes.indexOf(stage.biomeId) < 0) err('biomeId', 'unknown biome "' + stage.biomeId + '"');
  if (stage.tags !== undefined && (!Array.isArray(stage.tags) || stage.tags.some((t: Loose) => typeof t !== 'string'))) err('tags', 'tags must be a list of strings');

  // ---- lore
  const epochs = refIds(refs, 'epochs');
  if (!Array.isArray(stage.lore)) err('lore', 'lore must be a list');
  else {
    if (stage.lore.length === 0) warn('lore', 'no lore facts yet');
    const seen: Loose = {};
    stage.lore.forEach((f: Loose, i: number) => {
      const p = 'lore[' + i + ']';
      if (!f || typeof f !== 'object') return err(p, 'lore fact must be an object { id, text }');
      if (!isSlug(f.id)) err(p + '.id', 'lore id must be a slug');
      else if (seen[f.id]) err(p + '.id', 'duplicate lore id "' + f.id + '"');
      seen[f.id] = true;
      if (typeof f.text !== 'string' || !f.text.trim()) err(p + '.text', 'lore fact is empty');
      if (f.epochs !== undefined) {
        if (!Array.isArray(f.epochs)) err(p + '.epochs', 'epochs must be a list');
        else if (epochs) for (const e of f.epochs) if (epochs.indexOf(e) < 0) err(p + '.epochs', 'unknown epoch "' + e + '"');
      }
    });
  }

  // ---- monument (the stage is the source of truth for its monuments.json record)
  const monuments = refs && Array.isArray(refs.monuments) ? refs.monuments : null;
  if (stage.isMonument) {
    if (!stage.monumentId) (production ? err : warn)('monumentId', 'monument stage needs a monument id (its id in monuments.json)');
    else if (!isSlug(stage.monumentId)) err('monumentId', 'monument id must be a slug');
    else {
      const owners = refs && refs.monumentOwners;
      if (owners && owners[stage.monumentId] && owners[stage.monumentId] !== stage.id) {
        err('monumentId', 'monument "' + stage.monumentId + '" is already defined by stage "' + owners[stage.monumentId] + '"');
      }
    }
    const m = stage.monument;
    if (!m || typeof m !== 'object') err('monument', 'monument details are missing');
    else {
      const hex = (v: unknown) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
      const strList = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');
      if (m.archetype && monumentArchetypes().indexOf(m.archetype) < 0) warn('monument.archetype', 'unusual archetype "' + m.archetype + '"');
      if (m.backdropType && monumentBackdrops().indexOf(m.backdropType) < 0) warn('monument.backdropType', 'unusual backdrop "' + m.backdropType + '"');
      if (!strList(m.requiredKeyTags)) err('monument.requiredKeyTags', 'required key tags must be a list of strings');
      if (!strList(m.setsFlags)) err('monument.setsFlags', 'flags must be a list of strings');
      const vp = m.visualVariantPools || {};
      if (!Array.isArray(vp.paletteTints) || vp.paletteTints.some((c: unknown) => !hex(c))) err('monument.visualVariantPools.paletteTints', 'palette tints must be #RRGGBB colours');
      const mr = vp.mistDensityRange;
      if (!Array.isArray(mr) || mr.length !== 2 || !mr.every((v: unknown) => typeof v === 'number' && v >= 0 && v <= 1) || mr[0] > mr[1]) {
        err('monument.visualVariantPools.mistDensityRange', 'mist density range must be [min, max] between 0 and 1');
      }
      if (typeof vp.foliageJitter !== 'number' || vp.foliageJitter < 0 || vp.foliageJitter > 1) err('monument.visualVariantPools.foliageJitter', 'foliage jitter must be 0…1');
      if (!Array.isArray(m.scenarios)) err('monument.scenarios', 'scenarios must be a list');
      else {
        if (m.scenarios.length === 0) (production ? err : warn)('monument.scenarios', 'monument has no scenarios (the game rolls one per visit)');
        else if (m.scenarios.length < 3) warn('monument.scenarios', 'only ' + m.scenarios.length + ' scenario(s) — monuments usually have 3 or more');
        const seen: Loose = {};
        const cards = refIds(refs, 'cards');
        m.scenarios.forEach((sc: Loose, i: number) => {
          const p = 'monument.scenarios[' + i + ']';
          if (!sc || typeof sc !== 'object') return err(p, 'scenario must be an object');
          if (!isSlug(sc.id)) err(p + '.id', 'scenario id must be a slug');
          else if (seen[sc.id]) err(p + '.id', 'duplicate scenario id "' + sc.id + '"');
          seen[sc.id] = true;
          if (typeof sc.title !== 'string' || !sc.title.trim()) err(p + '.title', 'scenario ' + (sc.id || i) + ' needs a title');
          if (typeof sc.weight !== 'number' || !(sc.weight > 0)) err(p + '.weight', 'scenario ' + (sc.id || i) + ' weight must be > 0');
          if (typeof sc.description !== 'string' || !sc.description.trim()) err(p + '.description', 'scenario ' + (sc.id || i) + ' needs a description');
          if (sc.kind && scenarioKinds().indexOf(sc.kind) < 0) warn(p + '.kind', 'scenario ' + sc.id + ': unusual kind "' + sc.kind + '"');
          if (sc.setsFlags !== undefined && !strList(sc.setsFlags)) err(p + '.setsFlags', 'scenario ' + sc.id + ': flags must be a list of strings');
          if (sc.rewardCardId && cards && cards.indexOf(sc.rewardCardId) < 0) err(p + '.rewardCardId', 'scenario ' + sc.id + ': unknown card "' + sc.rewardCardId + '"');
        });
      }
      const skins = m.epochSkins && typeof m.epochSkins === 'object' ? m.epochSkins : {};
      const epochIds = refIds(refs, 'epochs');
      for (const ep of Object.keys(skins)) {
        const sk = skins[ep] || {};
        if (epochIds && epochIds.indexOf(ep) < 0) err('monument.epochSkins.' + ep, 'epoch skin for unknown epoch "' + ep + '"');
        for (const k of ['paletteHex', 'accentHex']) if (sk[k] !== undefined && sk[k] !== '' && !hex(sk[k])) err('monument.epochSkins.' + ep + '.' + k, ep + ' ' + k + ' must be #RRGGBB');
      }
      for (const ep of epochIds || []) {
        if (!skins[ep] || !skins[ep].loreText) warn('monument.epochSkins.' + ep, 'no ' + ep + ' epoch skin lore yet');
      }
    }
  } else if (stage.monumentId) {
    warn('monumentId', 'monumentId is set but the stage is not flagged as a monument');
  }

  // ---- size & grid shape
  const size = stage.size;
  if (!size || !Number.isInteger(size.width) || !Number.isInteger(size.depth)) {
    err('size', 'size must be { width, depth } whole numbers');
    return finish();
  }
  if (size.width < grid.minSize || size.depth < grid.minSize || size.width > grid.maxSize || size.depth > grid.maxSize) {
    err('size', 'size must be between ' + grid.minSize + ' and ' + grid.maxSize + ' bricks on each side');
  }
  if (!stage.legend || typeof stage.legend !== 'object' || !stage.legend.base || !stage.legend.overlay) err('legend', 'legend must have base and overlay maps');
  const layers = stage.layers || {};
  const W = size.width;
  const D = size.depth;
  for (const layer of ['base', 'overlay', 'locks']) {
    const rows = layers[layer];
    if (!Array.isArray(rows) || rows.length !== D) {
      err('layers.' + layer, layer + ' must have ' + D + ' rows');
      continue;
    }
    rows.forEach((r: Loose, y: number) => {
      if (typeof r !== 'string' || r.length !== W) err('layers.' + layer + '[' + y + ']', 'row ' + y + ' must be ' + W + ' characters');
    });
  }
  if (!Array.isArray(layers.height) || layers.height.length !== D) err('layers.height', 'height must have ' + D + ' rows');
  else {
    layers.height.forEach((r: Loose, y: number) => {
      if (!Array.isArray(r) || r.length !== W) return err('layers.height[' + y + ']', 'row ' + y + ' must have ' + W + ' numbers');
      for (let x = 0; x < r.length; x++) {
        const v = r[x];
        if (!Number.isInteger(v) || v < 0 || v > grid.maxHeight) {
          err('layers.height[' + y + ']', 'height at ' + x + ',' + y + ' must be a whole number 0…' + grid.maxHeight, [[x, y]]);
          break;
        }
      }
    });
  }
  if (issues.some((i) => i.severity === 'error' && (i.path.indexOf('layers') === 0 || i.path === 'legend' || i.path === 'size'))) return finish();

  // ---- legend
  const terrainDefs = defs && Array.isArray(defs.terrain) ? defs.terrain : [];
  const overlayDefs = defs && Array.isArray(defs.overlay) ? defs.overlay : [];
  for (const layer of ['base', 'overlay']) {
    const legend = stage.legend[layer];
    const empty = layer === 'base' ? '_' : '.';
    const catalogue = layer === 'base' ? terrainDefs : overlayDefs;
    const rows = layers[layer];
    const badChars: Loose = {};
    for (let y = 0; y < D; y++) {
      const row = rows[y];
      for (let x = 0; x < W; x++) {
        const ch = row.charAt(x);
        if (ch === empty) continue;
        if (!Object.prototype.hasOwnProperty.call(legend, ch)) badChars[ch] = (badChars[ch] || 0) + 1;
      }
    }
    for (const ch of Object.keys(badChars)) err('legend.' + layer, layer + ' uses "' + ch + '" which is not in the legend');
    for (const ch of Object.keys(legend)) {
      const id = legend[ch];
      if (ch === empty) continue;
      if (typeof id !== 'string' || !defById(catalogue, id)) err('legend.' + layer, 'legend "' + ch + '" → unknown ' + (layer === 'base' ? 'terrain' : 'overlay item') + ' "' + id + '"');
    }
  }
  for (let y = 0; y < D; y++) {
    const row = layers.locks[y];
    for (let x = 0; x < W; x++) {
      const ch = row.charAt(x);
      if (ch !== '#' && ch !== '.') {
        err('layers.locks[' + y + ']', 'locks may only contain "#" (locked) and "." (free)');
        break;
      }
    }
  }
  let voidOverlay = 0;
  for (let y = 0; y < D; y++) for (let x = 0; x < W; x++) if (isVoid(stage, x, y) && cellOverlay(stage, x, y)) voidOverlay++;
  if (voidOverlay) warn('layers.overlay', voidOverlay + ' overlay item(s) sit on void cells (dropped on save)');

  const walk = walkGrid(stage, defs);
  const cellOk = (x: number, y: number) => inBounds(stage, x, y) && !isVoid(stage, x, y);
  const idCheck = (list: Loose[], name: string) => {
    const seen: Loose = {};
    list.forEach((e: Loose, i: number) => {
      const p = name + '[' + i + ']';
      if (!e || typeof e !== 'object') return err(p, 'must be an object');
      if (!isSlug(e.id)) err(p + '.id', 'id must be a slug (lowercase letters, digits, _)');
      else if (seen[e.id]) err(p + '.id', 'duplicate id "' + e.id + '"');
      seen[e.id] = true;
    });
  };
  for (const k of ['objects', 'hotspots', 'entrances', 'connectors']) {
    if (!Array.isArray(stage[k])) {
      err(k, k + ' must be a list');
      stage = Object.assign({}, stage);
      stage[k] = [];
    }
  }
  idCheck(stage.objects, 'objects');
  idCheck(stage.hotspots, 'hotspots');
  idCheck(stage.entrances, 'entrances');
  idCheck(stage.connectors, 'connectors');

  // ---- reachability (computed once, used below)
  const reach = stageReachability(stage, defs);
  const reachAt = (x: number, y: number) => inBounds(stage, x, y) && reach.reachable[y * W + x];
  const touchesReach = (cells: number[][]) => {
    for (const c of cells) {
      const x = c[0] as number;
      const y = c[1] as number;
      if (reachAt(x, y) || reachAt(x + 1, y) || reachAt(x - 1, y) || reachAt(x, y + 1) || reachAt(x, y - 1)) return true;
    }
    return false;
  };

  // ---- objects
  const occupied: Loose = {};
  stage.objects.forEach((o: Loose, i: number) => {
    if (!o || typeof o !== 'object') return;
    const p = 'objects[' + i + ']';
    let def: Loose = null;
    if (o.type === 'special') {
      if (!o.key) err(p + '.key', 'special object needs a key');
      else {
        def = specialDef(defs, o.key);
        if (!def) err(p + '.key', 'special key "' + o.key + '" is not registered in stage-definitions.json');
      }
    } else {
      def = defById(defs && defs.objects, o.type);
      if (!def) err(p + '.type', 'unknown object type "' + o.type + '"');
    }
    if (![o.x, o.y, o.w, o.d].every((v) => Number.isInteger(v)) || o.w < 1 || o.d < 1) return err(p, 'object needs whole-number x, y and w, d ≥ 1');
    if (typeof o.height !== 'number' || o.height <= 0) err(p + '.height', 'object height must be > 0 bricks');
    if (o.facing !== undefined && stageSides().indexOf(o.facing) < 0) err(p + '.facing', 'facing must be north, east, south or west');
    const cells = objectCells(o);
    const outside = cells.filter((c) => !cellOk(c[0] as number, c[1] as number));
    if (outside.length) err(p, objectLabel(defs, o) + ' sits outside the stage or on void', outside);
    const overlap: number[][] = [];
    let hMin = Infinity;
    let hMax = -Infinity;
    let underOverlay = 0;
    for (const c of cells) {
      const k = c[0] + ',' + c[1];
      if (occupied[k] !== undefined) overlap.push(c);
      occupied[k] = i;
      if (inBounds(stage, c[0] as number, c[1] as number)) {
        const h = cellHeight(stage, c[0] as number, c[1] as number);
        hMin = Math.min(hMin, h);
        hMax = Math.max(hMax, h);
        if (cellOverlay(stage, c[0] as number, c[1] as number)) underOverlay++;
      }
    }
    if (overlap.length) err(p, objectLabel(defs, o) + ' overlaps another object', overlap);
    if (hMax > hMin) warn(p, objectLabel(defs, o) + ' stands on uneven ground (levels ' + hMin + '–' + hMax + ')', cells);
    if (underOverlay) warn(p, objectLabel(defs, o) + ' covers ' + underOverlay + ' overlay item(s)', cells);
    if (o.type === 'special' && def && reach.reached > 0 && !touchesReach(cells)) {
      warn(p, 'players cannot reach ' + objectLabel(defs, o) + ' from any entrance', cells);
    }
    for (const pr of conditionProblems(o, refs)) add(pr[2], p + pr[0], objectLabel(defs, o) + ': ' + pr[1]);
  });

  // ---- hotspots
  const hotspotTypes = defs && Array.isArray(defs.hotspotTypes) ? defs.hotspotTypes : [];
  const noEnemy: Loose = {};
  const spawnCells: Loose[] = [];
  stage.hotspots.forEach((h: Loose, i: number) => {
    if (!h || typeof h !== 'object') return;
    const p = 'hotspots[' + i + ']';
    const def = defById(hotspotTypes, h.type);
    if (!def) err(p + '.type', 'unknown hot-spot type "' + h.type + '"');
    if (!Array.isArray(h.rects) || h.rects.length === 0) return err(p + '.rects', 'hot spot has no area');
    for (let ri = 0; ri < h.rects.length; ri++) {
      const r = h.rects[ri];
      if (!r || ![r.x, r.y, r.w, r.h].every((v: Loose) => Number.isInteger(v)) || r.w < 1 || r.h < 1) {
        err(p + '.rects[' + ri + ']', 'rect needs whole-number x, y and w, h ≥ 1');
        continue;
      }
      if (r.x < 0 || r.y < 0 || r.x + r.w > W || r.y + r.h > D) err(p + '.rects[' + ri + ']', 'rect extends outside the stage');
    }
    const cells = rectListCells(h.rects).filter((c) => inBounds(stage, c[0] as number, c[1] as number));
    if (def) {
      const params = h.params && typeof h.params === 'object' ? h.params : {};
      const specs = def.params || {};
      for (const name of Object.keys(specs)) {
        const spec = specs[name];
        const v = params[name];
        if (v === undefined || v === null || v === '') {
          if (!spec.optional && spec.default === undefined) err(p + '.params.' + name, def.label + ' needs "' + name + '"');
          continue;
        }
        const problem = checkParam(spec, v, refs);
        if (problem) err(p + '.params.' + name, name + ' ' + problem);
      }
      for (const name of Object.keys(params)) if (!specs[name]) warn(p + '.params.' + name, def.label + ' has no parameter "' + name + '"');
      if (h.type === 'no_enemies') for (const c of cells) noEnemy[c[0] + ',' + c[1]] = true;
      if (h.type === 'enemy_spawn') spawnCells.push({ i, cells });
    }
    for (const pr of conditionProblems(h, refs)) add(pr[2], p + pr[0], 'hot spot "' + (h.label || h.id) + '": ' + pr[1]);
    if (h.type !== 'keep_clear' && h.type !== 'foliage' && reach.reached > 0 && cells.length && !cells.some((c) => reachAt(c[0] as number, c[1] as number))) {
      warn(p, 'hot spot "' + (h.label || h.id) + '" covers no cell players can reach', cells);
    }
  });
  for (const s of spawnCells) {
    const both = s.cells.filter((c: number[]) => noEnemy[c[0] + ',' + c[1]]);
    if (both.length) warn('hotspots[' + s.i + ']', 'enemy spawn overlaps a no-enemies area', both);
  }

  // ---- entrances
  if (stage.entrances.length === 0) (production ? err : warn)('entrances', 'stage has no entrances');
  stage.entrances.forEach((e: Loose, i: number) => {
    if (!e || typeof e !== 'object') return;
    const p = 'entrances[' + i + ']';
    if (e.side === 'interior') {
      if (!e.at || !Number.isInteger(e.at.x) || !Number.isInteger(e.at.y)) return err(p + '.at', 'interior entrance needs a cell { x, y }');
      if (!inBounds(stage, e.at.x, e.at.y)) return err(p + '.at', 'entrance is outside the stage');
      if (e.facing !== undefined && stageSides().indexOf(e.facing) < 0) err(p + '.facing', 'facing must be north, east, south or west');
    } else if (stageSides().indexOf(e.side) < 0) {
      return err(p + '.side', 'side must be north, east, south, west or interior');
    } else {
      const len = e.side === 'north' || e.side === 'south' ? W : D;
      if (!Number.isInteger(e.start) || !Number.isInteger(e.width) || e.width < 1) return err(p, 'edge entrance needs whole-number start and width ≥ 1');
      if (e.start < 0 || e.start + e.width > len) return err(p, 'entrance runs past the end of the ' + e.side + ' edge (length ' + len + ')');
    }
    if (e.tags !== undefined && !Array.isArray(e.tags)) err(p + '.tags', 'tags must be a list');
    if (e.role !== undefined && entranceRoles().indexOf(e.role) < 0) err(p + '.role', 'role must be both, entry or exit');
    if (e.leadsTo !== undefined && e.leadsTo !== null) {
      const lt = e.leadsTo;
      if (typeof lt !== 'object') err(p + '.leadsTo', 'leadsTo must be { stageId } or { townId, buildingId }');
      else {
        const stages = refIds(refs, 'stages');
        const towns = refIds(refs, 'townLayouts');
        if (lt.stageId && stages && stages.indexOf(lt.stageId) < 0) warn(p + '.leadsTo', 'entrance "' + e.id + '" leads to unknown stage "' + lt.stageId + '"');
        if (lt.stageId === stage.id) err(p + '.leadsTo', 'entrance "' + e.id + '" leads back into this stage');
        if (lt.townId && towns && towns.indexOf(lt.townId) < 0) warn(p + '.leadsTo', 'entrance "' + e.id + '" leads to unknown town layout "' + lt.townId + '"');
      }
    }
    const cells = entranceCells(stage, e);
    if (!cells.some((c) => walk[(c[1] as number) * W + (c[0] as number)])) err(p, 'entrance "' + e.id + '" has no walkable cell', cells);
  });
  const required = stage.entrances.filter((e: Loose) => e && e.required && reach.perEntrance[e.id]);
  for (const a of required) {
    for (const b of required) {
      if (a === b) continue;
      const r = reach.perEntrance[a.id];
      const hit = entranceCells(stage, b).some((c) => inBounds(stage, c[0] as number, c[1] as number) && r[(c[1] as number) * W + (c[0] as number)]);
      if (!hit) err('entrances[' + stage.entrances.indexOf(b) + ']', 'required entrance "' + b.id + '" cannot be reached from "' + a.id + '"', entranceCells(stage, b));
    }
  }

  // optional entrances may be removed by the world builder, so one must be required
  if (stage.entrances.length && !stage.entrances.some((e: Loose) => e && e.required)) {
    (production ? err : warn)('entrances', 'no entrance is required — the world builder may remove optional ones, so mark at least one as required');
  }

  // NPC places: alternative places of one NPC should agree on who it is
  for (const slot of npcPlan(stage)) {
    if (slot.mixedNpcs) warn('hotspots', 'NPC group "' + slot.group + '" names different NPCs in its places — a group is one NPC with alternative places');
  }

  // the way through: every entry must lead to an exit, every exit must be reachable from an entry
  const valid = stage.entrances.filter((e: Loose) => e && reach.perEntrance[e.id]);
  if (valid.some((e: Loose) => entranceRole(e) !== 'both')) {
    const entries = valid.filter((e: Loose) => entranceRole(e) !== 'exit');
    const exits = valid.filter((e: Loose) => entranceRole(e) !== 'entry');
    const reaches = (a: Loose, b: Loose) => {
      const r = reach.perEntrance[a.id];
      return entranceCells(stage, b).some((c) => inBounds(stage, c[0] as number, c[1] as number) && r[(c[1] as number) * W + (c[0] as number)]);
    };
    if (!entries.length) err('entrances', 'stage has exits but no entry');
    if (!exits.length) err('entrances', 'stage has entries but no exit');
    for (const a of entries) {
      if (exits.length && !exits.some((b: Loose) => b !== a && reaches(a, b))) {
        err('entrances[' + stage.entrances.indexOf(a) + ']', 'entry "' + a.id + '" does not lead to any exit', entranceCells(stage, a));
      }
    }
    for (const b of exits) {
      if (entries.length && !entries.some((a: Loose) => a !== b && reaches(a, b))) {
        err('entrances[' + stage.entrances.indexOf(b) + ']', 'exit "' + b.id + '" cannot be reached from any entry', entranceCells(stage, b));
      }
    }
  }

  // ---- flags: conditions that nothing in this stage sets (they must come from elsewhere in the campaign)
  const flags = stageFlags(stage);
  for (const f of flags.needs) {
    if (flags.sets.indexOf(f) < 0) info('', 'flag "' + f + '" is used in a condition but not set in this stage — it must be set elsewhere in the campaign');
  }

  // ---- connectors
  stage.connectors.forEach((c: Loose, i: number) => {
    if (!c || typeof c !== 'object') return;
    const p = 'connectors[' + i + ']';
    if (c.width !== undefined && (!Number.isInteger(c.width) || c.width < 1)) err(p + '.width', 'width must be a whole number ≥ 1');
    for (const problem of connectorProblems(stage, defs, c, walk)) err(p, problem, c.from && c.to && Number.isInteger(c.from.x) ? connectorCells(c) : undefined);
  });

  // ---- variation
  const allow = stage.variation && stage.variation.allow;
  if (!allow || typeof allow !== 'object') err('variation.allow', 'variation.allow must be an object of booleans');
  else for (const k of Object.keys(allow)) if (variationAspects().indexOf(k) < 0 || typeof allow[k] !== 'boolean') err('variation.allow.' + k, 'unknown or non-boolean variation aspect "' + k + '"');
  if (stage.canBeMirrored !== undefined && typeof stage.canBeMirrored !== 'boolean') err('canBeMirrored', 'canBeMirrored must be true or false');
  const strength = stage.variation ? stage.variation.strength : undefined;
  if (strength !== undefined && (typeof strength !== 'number' || strength < 0 || strength > 1)) err('variation.strength', 'variation strength must be a number from 0 to 1');

  // ---- reachability info
  if (reach.reached > 0 && reach.reached < reach.walkable) {
    const cells: number[][] = [];
    for (let i = 0; i < reach.walk.length; i++) if (reach.walk[i] && !reach.reachable[i]) cells.push([i % W, Math.floor(i / W)]);
    info('', cells.length + ' walkable cell(s) cannot be reached from any entrance', cells);
  }

  // ---- what saving as production will publish
  if (stage.isMonument && isSlug(stage.monumentId) && monuments && stage.monument && typeof stage.monument === 'object') {
    const published = monuments.find((m: Loose) => m && m.id === stage.monumentId);
    const prev = stage.publishedMonumentId;
    const overrides = refs && Array.isArray(refs.playgroundMonumentOverrides) ? refs.playgroundMonumentOverrides : [];
    if (overrides.indexOf(stage.monumentId) >= 0) {
      warn('monumentId', 'the narrative playground has its own copy of "' + stage.monumentId + '" — it hides this stage\'s published record in the scenario builder\'s merged view (remove it in the Monument panel)');
    }
    if (prev && prev !== stage.monumentId && monuments.some((m: Loose) => m && m.id === prev)) {
      info('monumentId', 'saving as production ready renames monument "' + prev + '" → "' + stage.monumentId + '" in monuments.json and in every campaign file that refers to it');
    } else if (!published) info('monumentId', 'monuments.json has no "' + stage.monumentId + '" yet — it is added when this stage is saved as production ready');
    else {
      const diff = monumentDiff(monumentRecord(stage, defs), published);
      if (diff.length) info('monument', 'saving as production ready updates monuments.json: ' + diff.join(', '));
    }
  }
  // ---- multi-stage internal links & alignment validation
  if (Array.isArray(stage.subStages) && stage.subStages.length > 0) {
    for (const mi of validateMultiStageLinks(stage)) {
      add(mi.severity, mi.path, mi.message);
    }
  } else {
    for (let i = 0; i < stage.entrances.length; i++) {
      const e = stage.entrances[i];
      if (e && e.kind === 'internal') {
        err('entrances[' + i + ']', 'internal entrance "' + e.id + '" requires multi-stage subStages[]');
      }
    }
  }

  return finish();
}

/** Connector draw styles the brick view knows. */
export function connectorStyles(): string[] {
  return ['steps', 'slope', 'ladder', 'planks', 'rope'];
}

/** Overlay glyphs the views know how to draw. */
export function overlayGlyphs(): string[] {
  return ['tree', 'pine', 'bush', 'rock', 'grass', 'flowers', 'fence', 'crate'];
}

/** Checks for the shared catalogue (used before saving stage-definitions.json). */
export function validateDefinitions(defs: Loose): StageValidationResult {
  const issues: StageIssue[] = [];
  const add = (severity: StageIssueSeverity, path: string, message: string) => issues.push({ path, message, severity });
  const hex = (v: unknown) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
  const posInt = (v: unknown) => Number.isInteger(v) && (v as number) >= 1;
  if (!defs || typeof defs !== 'object') add('error', '', 'definitions must be an object');
  else {
    const g = defs.grid;
    if (!g || typeof g !== 'object') add('error', 'grid', 'grid settings are required');
    else {
      if (typeof g.brickPx !== 'number' || !(g.brickPx > 0)) add('error', 'grid.brickPx', 'brick size must be > 0 px');
      for (const k of ['bricksPerStory', 'maxStories', 'minSize', 'maxSize']) if (!posInt(g[k])) add('error', 'grid.' + k, k + ' must be a whole number ≥ 1');
      if (posInt(g.minSize) && posInt(g.maxSize) && g.minSize > g.maxSize) add('error', 'grid.minSize', 'minimum size is larger than the maximum');
      if (posInt(g.bricksPerStory) && posInt(g.maxStories) && g.bricksPerStory * g.maxStories > 60) add('warning', 'grid.maxStories', 'more than 60 bricks tall is unusually high');
    }
    const t = defs.traversal;
    if (!t || typeof t !== 'object') add('error', 'traversal', 'traversal settings are required');
    else for (const k of ['maxJumpUp', 'maxDropDown']) if (!Number.isInteger(t[k]) || t[k] < 0) add('error', 'traversal.' + k, k + ' must be a whole number ≥ 0');

    if (defs.foliage !== undefined) {
      const f = defs.foliage;
      if (!f || typeof f !== 'object') add('error', 'foliage', 'foliage settings must be an object');
      else {
        const dens = f.densities || {};
        for (const k of Object.keys(dens)) if (typeof dens[k] !== 'number' || dens[k] < 0 || dens[k] > 1) add('error', 'foliage.densities.' + k, 'foliage density "' + k + '" must be a share from 0 to 1');
        if (f.defaultDensity !== undefined && dens[f.defaultDensity] === undefined) add('error', 'foliage.defaultDensity', 'default foliage level "' + f.defaultDensity + '" is not one of the densities');
        const overlayIds = Array.isArray(defs.overlay) ? defs.overlay.map((o: Loose) => o && o.id) : [];
        const terrainIds = Array.isArray(defs.terrain) ? defs.terrain.map((t: Loose) => t && t.id) : [];
        if (f.avoidTerrain !== undefined) {
          if (!Array.isArray(f.avoidTerrain)) add('error', 'foliage.avoidTerrain', 'foliage.avoidTerrain must be a list of terrain ids');
          else for (const id of f.avoidTerrain) if (terrainIds.indexOf(id) < 0) add('error', 'foliage.avoidTerrain', 'foliage avoids unknown terrain "' + id + '"');
        }
        const mixes = f.mixes || {};
        for (const k of Object.keys(mixes)) {
          if (!Array.isArray(mixes[k]) || !mixes[k].length) add('error', 'foliage.mixes.' + k, 'foliage mix "' + k + '" needs a list of overlay items');
          else for (const id of mixes[k]) if (overlayIds.indexOf(id) < 0) add('error', 'foliage.mixes.' + k, 'foliage mix "' + k + '" uses unknown overlay item "' + id + '"');
        }
      }
    }
    const lists: Array<[string, string]> = [
      ['terrain', 'id'], ['overlay', 'id'], ['objects', 'id'], ['specialObjects', 'key'], ['hotspotTypes', 'id'], ['connectorTypes', 'id'],
    ];
    for (const pair of lists) {
      const name = pair[0];
      const keyField = pair[1];
      const list = defs[name];
      if (!Array.isArray(list)) {
        add('error', name, name + ' must be a list');
        continue;
      }
      const seen: Loose = {};
      list.forEach((d: Loose, i: number) => {
        const p = name + '[' + i + ']';
        if (!d || typeof d !== 'object') return add('error', p, 'must be an object');
        const k = d[keyField];
        if (!isSlug(k)) add('error', p + '.' + keyField, name + ': ' + keyField + ' "' + (k || '') + '" must be a slug (lowercase letters, digits, _)');
        else if (seen[k]) add('error', p + '.' + keyField, name + ': duplicate ' + keyField + ' "' + k + '"');
        seen[k] = true;
        const label = (k || '#' + i) + '';
        if (typeof d.label !== 'string' || !d.label.trim()) add('error', p + '.label', name + ' ' + label + ': label is required');
        if (!hex(d.color)) add('error', p + '.color', name + ' ' + label + ': colour must be #RRGGBB');
        if ((name === 'objects' || name === 'specialObjects') && (!d.footprint || !posInt(d.footprint.w) || !posInt(d.footprint.d))) {
          add('error', p + '.footprint', name + ' ' + label + ': footprint w × d must be whole numbers ≥ 1');
        }
        if ((name === 'objects' || name === 'specialObjects' || name === 'overlay') && (typeof d.height !== 'number' || d.height < 0)) {
          add('error', p + '.height', name + ' ' + label + ': height must be ≥ 0 bricks');
        }
        if (name === 'overlay' && d.glyph !== undefined && overlayGlyphs().indexOf(d.glyph) < 0) add('warning', p + '.glyph', 'overlay ' + label + ': unknown glyph "' + d.glyph + '" (drawn as a dot)');
        if (name === 'connectorTypes') {
          if (connectorStyles().indexOf(d.style) < 0) add('error', p + '.style', 'connector ' + label + ': style must be one of ' + connectorStyles().join(', '));
          for (const f of ['minRise', 'maxRise', 'maxRisePerCell', 'minRun', 'maxSpan']) {
            if (d[f] !== undefined && (typeof d[f] !== 'number' || d[f] < 0)) add('error', p + '.' + f, 'connector ' + label + ': ' + f + ' must be a number ≥ 0');
          }
        }
        if (name === 'hotspotTypes') {
          const params = d.params;
          if (params !== undefined && (!params || typeof params !== 'object' || Array.isArray(params))) add('error', p + '.params', 'hot spot ' + label + ': params must be an object');
          else {
            for (const pn of Object.keys(params || {})) {
              const sp = params[pn];
              const pp = p + '.params.' + pn;
              if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(pn)) add('error', pp, 'hot spot ' + label + ': parameter name "' + pn + '" must be an identifier');
              if (!sp || ['int', 'number', 'string', 'bool', 'enum', 'ref'].indexOf(sp.type) < 0) {
                add('error', pp, 'hot spot ' + label + ': parameter "' + pn + '" needs a type (int, number, string, bool, enum, ref)');
                continue;
              }
              if (sp.type === 'ref' && ['factions', 'events', 'biomes', 'epochs', 'monuments', 'npcs', 'cards'].indexOf(sp.ref) < 0) add('error', pp, 'hot spot ' + label + ': parameter "' + pn + '" must reference factions, events, biomes, epochs, monuments, npcs or cards');
              if (sp.type === 'enum' && (!Array.isArray(sp.values) || !sp.values.length)) add('error', pp, 'hot spot ' + label + ': parameter "' + pn + '" needs a list of values');
            }
          }
        }
      });
      if (name === 'objects' && seen['special']) add('error', 'objects', '"special" is reserved for special objects');
    }
    // side-view sizes (2D town layouts): in-town monuments and town buildings
    (Array.isArray(defs.specialObjects) ? defs.specialObjects : []).forEach((d: Loose, i: number) => {
      if (d && d.sideView !== undefined && (!d.sideView || !posInt(d.sideView.w) || !posInt(d.sideView.h))) {
        add('error', 'specialObjects[' + i + '].sideView', 'special object ' + d.key + ': sideView w × h must be whole numbers ≥ 1');
      }
    });
    if (defs.townBuildings !== undefined) {
      if (!Array.isArray(defs.townBuildings)) add('error', 'townBuildings', 'townBuildings must be a list');
      else {
        const seenB: Loose = {};
        defs.townBuildings.forEach((d: Loose, i: number) => {
          const p = 'townBuildings[' + i + ']';
          if (!d || typeof d !== 'object') return add('error', p, 'must be an object');
          if (!isSlug(d.id)) add('error', p + '.id', 'townBuildings: id "' + (d.id || '') + '" must be a slug (lowercase letters, digits, _)');
          else if (seenB[d.id]) add('error', p + '.id', 'townBuildings: duplicate id "' + d.id + '"');
          seenB[d.id] = true;
          const label = (d.id || '#' + i) + '';
          if (typeof d.label !== 'string' || !d.label.trim()) add('error', p + '.label', 'town building ' + label + ': label is required');
          if (!hex(d.color)) add('error', p + '.color', 'town building ' + label + ': colour must be #RRGGBB');
          if (!posInt(d.w) || !posInt(d.h)) add('error', p, 'town building ' + label + ': w × h must be whole numbers ≥ 1');
          else if (d.door !== undefined && (!Number.isInteger(d.door) || d.door < 0 || d.door >= d.w)) add('error', p + '.door', 'town building ' + label + ': door must be a column inside the building (0–' + (d.w - 1) + ')');
        });
      }
    }
  }
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  return { valid: errors.length === 0, errors, warnings, infos: [], issues };
}

// ---------------------------------------------------------------------------------------------
// Monuments, summaries, export
// ---------------------------------------------------------------------------------------------

/**
 * Imports a monuments.json record into a new stage: its authored details (subtitle, scenarios, epoch skins…)
 * plus a starting layout that reproduces the derived fields (size, an entrance per entry side, no-enemy /
 * rest hot spots for havens).
 */
export function stageFromMonument(monument: Loose, defs: Loose, opts?: Loose): Loose {
  const m = monument || {};
  const o = opts || {};
  const size = m.stageSize || {};
  const stage = createStage(
    {
      id: o.id || m.id,
      name: m.displayName || m.name || m.id,
      width: size.width || 24,
      depth: size.depth || 16,
      baseTile: o.baseTile,
      biomeId: m.biomeId || '',
      isMonument: true,
      monumentId: m.id || null,
    },
    defs
  );
  const W = stage.size.width;
  const D = stage.size.depth;
  const sides = m.visualVariantPools && Array.isArray(m.visualVariantPools.entrySides) ? m.visualVariantPools.entrySides : ['south'];
  for (const side of sides) {
    if (stageSides().indexOf(side) < 0) continue;
    const len = side === 'north' || side === 'south' ? W : D;
    const width = Math.min(3, len);
    // the first entry side is the main way in (required); the others are optional
    stage.entrances.push({ id: side + '_entry', side, start: Math.floor((len - width) / 2), width, tags: ['overworld'], required: stage.entrances.length === 0, locked: false });
  }
  stage.monumentId = m.id || stage.id;
  stage.publishedMonumentId = m.id || null;
  stage.monument = monumentFromRecord(m);
  if (m.allowRoamingEnemies === false || m.isSafeHaven) {
    stage.hotspots.push({
      id: 'no_roaming_enemies', type: 'no_enemies', label: 'Whole monument', rects: [{ x: 0, y: 0, w: W, h: D }], params: {}, locked: true,
    });
  }
  if (m.isSafeHaven) {
    const cw = Math.min(4, W);
    const cd = Math.min(4, D);
    stage.hotspots.push({
      id: 'haven_rest', type: 'safe_rest', label: 'Rest point', rects: [{ x: Math.floor((W - cw) / 2), y: Math.floor((D - cd) / 2), w: cw, h: cd }], params: {}, locked: true,
    });
  }
  if (Array.isArray(m.elevationLevels) && m.elevationLevels.length) stage.tags.push('elevation:' + m.elevationLevels.join('-'));
  if (m.archetype) stage.tags.push(String(m.archetype));
  return stage;
}

/** One line of the stage library. */
export function stageSummary(stage: Loose, validation: Loose): Loose {
  const s = stage || {};
  let maxLevel = 0;
  if (s.layers && Array.isArray(s.layers.height)) for (const r of s.layers.height) if (Array.isArray(r)) for (const v of r) if (typeof v === 'number' && v > maxLevel) maxLevel = v;
  return {
    id: s.id,
    name: s.name,
    kind: s.kind || 'area',
    status: s.status,
    isMonument: !!s.isMonument,
    monumentId: s.monumentId || null,
    biomeId: s.biomeId || '',
    size: s.size || null,
    maxLevel,
    specialKeys: (Array.isArray(s.objects) ? s.objects : []).filter((o: Loose) => o && o.type === 'special').map((o: Loose) => o.key),
    errorCount: validation ? validation.errors.length : 0,
    warningCount: validation ? validation.warnings.length : 0,
  };
}

/** The world-builder bundle: production stages (+ derived region graph) and the special keys the game must implement. */
export function buildStageExport(stages: Loose[], defs: Loose): Loose {
  const out: Loose[] = [];
  const keys: Loose = {};
  for (const s of stages) {
    if (!s || s.status !== 'production') continue;
    const copy = cloneStage(s);
    copy.derived = deriveRegions(s, defs);
    if (Array.isArray(s.subStages) && s.subStages.length > 0) {
      const linkSummary = summarizeMultiStageExport(s);
      copy.internalLinks = linkSummary.internalLinks;
      copy.externalEntrances = linkSummary.externalEntrances;
    }
    if (s.isMonument || (Array.isArray(s.subStages) && s.subStages.length > 0) || s.miniMap) {
      copy.miniMap = buildStageMiniMap(s);
    }
    for (const o of Array.isArray(s.objects) ? s.objects : []) {
      if (o && o.type === 'special' && o.key) (keys[o.key] || (keys[o.key] = [])).push(s.id);
    }
    out.push(copy);
  }
  out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const specialObjects = Object.keys(keys).sort().map((k) => {
    const d = specialDef(defs, k);
    return { key: k, label: d ? d.label : k, description: d && d.description ? d.description : '', usedBy: keys[k] };
  });
  const monuments = out.filter((s) => s.isMonument && s.monumentId).map((s) => monumentRecord(s, defs));
  return { schemaVersion: 1, grid: resolveGrid(defs), traversal: resolveTraversal(null, defs), foliage: resolveFoliage(defs), stages: out, specialObjects, monuments };
}

/**
 * Which stages use each catalogue entry — `{ terrain, overlay, objects, specialObjects, hotspotTypes,
 * connectorTypes }`, each `{ id: [stageIds] }`. Used to stop catalogue edits from removing entries in use.
 */
export function catalogueUsage(stages: Loose[]): Loose {
  const out: Loose = { terrain: {}, overlay: {}, objects: {}, specialObjects: {}, hotspotTypes: {}, connectorTypes: {} };
  const add = (group: string, id: unknown, sid: string) => {
    if (typeof id !== 'string' || !id) return;
    const list = out[group][id] || (out[group][id] = []);
    if (list.indexOf(sid) < 0) list.push(sid);
  };
  for (const s of Array.isArray(stages) ? stages : []) {
    if (!s || !s.id) continue;
    for (const layer of ['base', 'overlay']) {
      const legend = s.legend && s.legend[layer];
      const rows = s.layers && s.layers[layer];
      if (!legend || !Array.isArray(rows)) continue;
      const used: Loose = {};
      for (const r of rows) if (typeof r === 'string') for (let i = 0; i < r.length; i++) used[r.charAt(i)] = true;
      for (const ch of Object.keys(legend)) if (used[ch]) add(layer === 'base' ? 'terrain' : 'overlay', legend[ch], s.id);
    }
    for (const o of Array.isArray(s.objects) ? s.objects : []) if (o) add(o.type === 'special' ? 'specialObjects' : 'objects', o.type === 'special' ? o.key : o.type, s.id);
    for (const h of Array.isArray(s.hotspots) ? s.hotspots : []) if (h) add('hotspotTypes', h.type, s.id);
    for (const c of Array.isArray(s.connectors) ? s.connectors : []) if (c) add('connectorTypes', c.type, s.id);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Selection stack (what is at a cell) and moving items
// ---------------------------------------------------------------------------------------------

/**
 * Everything at a cell, bottom → top: terrain, hot spots (areas on the ground, largest lowest), overlay item,
 * connectors, entrances, objects.
 * Each entry `{ kind, id, label, movable, … }`; the last movable entry is what a drag grabs.
 */
export function stackAt(stage: Loose, defs: Loose, x: number, y: number): Loose[] {
  if (!inBounds(stage, x, y)) return [];
  const out: Loose[] = [];
  const t = cellTerrain(stage, x, y);
  const td = defById(defs && defs.terrain, t);
  out.push({ kind: 'terrain', id: t, label: t ? (td ? td.label : t) : 'Void', level: cellHeight(stage, x, y), locked: cellLocked(stage, x, y), movable: false, x, y });
  if (!t) return out;
  // hot spots: bigger areas lie underneath smaller ones (a whole-stage zone never hides a small one)
  const zones: Loose[] = [];
  for (const h of Array.isArray(stage.hotspots) ? stage.hotspots : []) {
    if (!h || !Array.isArray(h.rects)) continue;
    const ri = h.rects.findIndex((r: Loose) => rectContains(r, x, y));
    if (ri < 0) continue;
    const hd = defById(defs && defs.hotspotTypes, h.type);
    const r = h.rects[ri];
    zones.push({ kind: 'hotspot', id: h.id, label: h.label || (hd ? hd.label : h.type), type: h.type, rectIndex: ri, locked: !!h.locked, movable: true, area: r.w * r.h, order: zones.length });
  }
  zones.sort((a, b) => b.area - a.area || a.order - b.order);
  for (const z of zones) {
    delete z.area;
    delete z.order;
    out.push(z);
  }
  const o = cellOverlay(stage, x, y);
  if (o) {
    const od = defById(defs && defs.overlay, o);
    out.push({ kind: 'overlay', id: o, label: od ? od.label : o, movable: true, x, y });
  }
  for (const c of Array.isArray(stage.connectors) ? stage.connectors : []) {
    if (!c || !c.from || !c.to) continue;
    if (!connectorCells(c).some((p) => p[0] === x && p[1] === y)) continue;
    const cd = defById(defs && defs.connectorTypes, c.type);
    out.push({ kind: 'connector', id: c.id, label: (cd ? cd.label : c.type) + ' ' + c.id, type: c.type, locked: !!c.locked, movable: true });
  }
  for (const e of Array.isArray(stage.entrances) ? stage.entrances : []) {
    if (!e || !entranceCells(stage, e).some((p) => p[0] === x && p[1] === y)) continue;
    out.push({ kind: 'entrance', id: e.id, label: 'Entrance ' + e.id, side: e.side, locked: !!e.locked, movable: true });
  }
  for (const ob of Array.isArray(stage.objects) ? stage.objects : []) {
    if (!ob || x < ob.x || y < ob.y || x >= ob.x + ob.w || y >= ob.y + ob.d) continue;
    out.push({ kind: 'object', id: ob.id, label: objectLabel(defs, ob), special: ob.type === 'special', locked: !!ob.locked, movable: true });
  }
  return out;
}

/** The element a stack entry refers to (null for terrain / overlay). */
export function stackElement(stage: Loose, item: Loose): Loose {
  const lists: Loose = { object: 'objects', hotspot: 'hotspots', entrance: 'entrances', connector: 'connectors' };
  const list = item && lists[item.kind] ? stage[lists[item.kind]] : null;
  if (!Array.isArray(list)) return null;
  for (const e of list) if (e && e.id === item.id) return e;
  return null;
}

/**
 * Places a grabbed item at its original position + (dx, dy), clamped to the stage. `orig` is a copy of
 * the element (or `{ x, y }` of an overlay item) taken when the drag started. Returns the item, updated
 * for overlay moves (whose position is part of their identity). Overlay items only move onto free,
 * non-void cells.
 */
export function moveStackItem(stage: Loose, item: Loose, orig: Loose, dx: number, dy: number): Loose {
  const W = stage.size.width;
  const D = stage.size.depth;
  const cl = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  if (item.kind === 'overlay') {
    const tx = cl(orig.x + dx, 0, W - 1);
    const ty = cl(orig.y + dy, 0, D - 1);
    if (tx === item.x && ty === item.y) return item;
    if (isVoid(stage, tx, ty) || cellOverlay(stage, tx, ty)) return item;
    const id = cellOverlay(stage, item.x, item.y);
    setCellValue(stage, 'overlay', item.x, item.y, null);
    setCellValue(stage, 'overlay', tx, ty, id);
    return { ...item, x: tx, y: ty };
  }
  const e = stackElement(stage, item);
  if (!e) return item;
  if (item.kind === 'object') {
    e.x = cl(orig.x + dx, 0, Math.max(0, W - e.w));
    e.y = cl(orig.y + dy, 0, Math.max(0, D - e.d));
  } else if (item.kind === 'hotspot') {
    const r0 = orig.rects[item.rectIndex];
    const r = e.rects[item.rectIndex];
    if (r0 && r) {
      r.x = cl(r0.x + dx, 0, Math.max(0, W - r0.w));
      r.y = cl(r0.y + dy, 0, Math.max(0, D - r0.h));
    }
  } else if (item.kind === 'entrance') {
    if (e.side === 'interior') {
      e.at = { x: cl(orig.at.x + dx, 0, W - 1), y: cl(orig.at.y + dy, 0, D - 1) };
    } else {
      const alongX = e.side === 'north' || e.side === 'south';
      const len = alongX ? W : D;
      e.start = cl(orig.start + (alongX ? dx : dy), 0, Math.max(0, len - orig.width));
    }
  } else if (item.kind === 'connector') {
    const pts: number[][] = [];
    for (const l of connectorLanes(orig)) pts.push([l.from.x, l.from.y], [l.to.x, l.to.y]);
    const minX = Math.min(...pts.map((p) => p[0] as number));
    const maxX = Math.max(...pts.map((p) => p[0] as number));
    const minY = Math.min(...pts.map((p) => p[1] as number));
    const maxY = Math.max(...pts.map((p) => p[1] as number));
    const ddx = cl(dx, -minX, W - 1 - maxX);
    const ddy = cl(dy, -minY, D - 1 - maxY);
    e.from = { x: orig.from.x + ddx, y: orig.from.y + ddy };
    e.to = { x: orig.to.x + ddx, y: orig.to.y + ddy };
  }
  return item;
}

/** Resize handles of a box: corners and edge midpoints. */
export function resizeHandles(): string[] {
  return ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
}

/**
 * The resizable box of a stack item as grid lines `{ x0, y0, x1, y1 }` (x1 / y1 exclusive), plus which
 * handles apply: hot-spot areas and objects resize both ways; edge entrances only along their edge.
 * Returns null for items that cannot be resized.
 */
export function itemBox(stage: Loose, item: Loose, source?: Loose): Loose {
  const e = source || stackElement(stage, item);
  if (!e || !item) return null;
  if (item.kind === 'hotspot') {
    const r = e.rects && e.rects[item.rectIndex || 0];
    return r ? { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h, handles: resizeHandles() } : null;
  }
  if (item.kind === 'object') return { x0: e.x, y0: e.y, x1: e.x + e.w, y1: e.y + e.d, handles: resizeHandles() };
  if (item.kind === 'entrance' && e.side !== 'interior') {
    const W = stage.size.width;
    const D = stage.size.depth;
    const s0 = e.start || 0;
    const s1 = s0 + (e.width || 1);
    if (e.side === 'north') return { x0: s0, y0: 0, x1: s1, y1: 1, handles: ['w', 'e'] };
    if (e.side === 'south') return { x0: s0, y0: D - 1, x1: s1, y1: D, handles: ['w', 'e'] };
    if (e.side === 'west') return { x0: 0, y0: s0, x1: 1, y1: s1, handles: ['n', 's'] };
    return { x0: W - 1, y0: s0, x1: W, y1: s1, handles: ['n', 's'] };
  }
  return null;
}

/**
 * Resizes a grabbed item by moving the edges named by `handle` (n / s / e / w or a corner) to the grid
 * lines gx (for e / w) and gy (for n / s). Starts from `orig` (a copy taken when the drag began), keeps
 * at least one cell and stays inside the stage. Returns the new box.
 */
export function resizeStackItem(stage: Loose, item: Loose, orig: Loose, handle: string, gx: number, gy: number): Loose {
  const box = itemBox(stage, item, orig);
  const e = stackElement(stage, item);
  if (!box || !e || box.handles.indexOf(handle) < 0) return box;
  const W = stage.size.width;
  const D = stage.size.depth;
  let x0 = box.x0;
  let y0 = box.y0;
  let x1 = box.x1;
  let y1 = box.y1;
  const gxi = Math.round(gx);
  const gyi = Math.round(gy);
  if (handle.indexOf('w') >= 0) x0 = Math.max(0, Math.min(x1 - 1, gxi));
  if (handle.indexOf('e') >= 0) x1 = Math.min(W, Math.max(x0 + 1, gxi));
  if (handle.indexOf('n') >= 0) y0 = Math.max(0, Math.min(y1 - 1, gyi));
  if (handle.indexOf('s') >= 0) y1 = Math.min(D, Math.max(y0 + 1, gyi));
  if (item.kind === 'hotspot') {
    e.rects[item.rectIndex || 0] = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  } else if (item.kind === 'object') {
    e.x = x0;
    e.y = y0;
    e.w = x1 - x0;
    e.d = y1 - y0;
  } else if (item.kind === 'entrance') {
    const alongX = e.side === 'north' || e.side === 'south';
    e.start = alongX ? x0 : y0;
    e.width = alongX ? x1 - x0 : y1 - y0;
  }
  return { x0, y0, x1, y1, handles: box.handles };
}

/** Makes a hot spot cover the whole stage with a single area (e.g. a rest zone that should be everywhere). */
export function coverWholeStage(stage: Loose, hotspotId: string): boolean {
  const h = (stage.hotspots || []).find((x: Loose) => x && x.id === hotspotId);
  if (!h) return false;
  h.rects = [{ x: 0, y: 0, w: stage.size.width, h: stage.size.depth }];
  return true;
}

// ---------------------------------------------------------------------------------------------
// Regions: copy / paste / clear, rotation, prefabs
// ---------------------------------------------------------------------------------------------

/** Strips a trailing `_<n>` so pasted copies get fresh ids like `house_2`. */
export function idStem(id: unknown): string {
  const s = String(id || 'item').replace(/_\d+$/, '');
  return isSlug(s) ? s : 'item';
}

/**
 * Copies a rectangle of a stage into a clip: a mini stage (`size`, `legend`, `layers`) plus the objects,
 * hot-spot areas, connectors and interior entrances inside it, in clip coordinates. Void cells in a clip
 * are transparent when pasted.
 */
export function extractRegion(stage: Loose, rect: Loose): Loose {
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(stage.size.width, rect.x + rect.w);
  const y1 = Math.min(stage.size.depth, rect.y + rect.h);
  const w = Math.max(0, x1 - x0);
  const d = Math.max(0, y1 - y0);
  const clip: Loose = {
    schemaVersion: 1,
    size: { width: w, depth: d },
    legend: { base: { _: null }, overlay: { '.': null } },
    layers: { base: [], overlay: [], height: [], locks: [] },
    objects: [], hotspots: [], connectors: [], entrances: [],
  };
  for (let y = 0; y < d; y++) {
    let b = '';
    let o = '';
    let l = '';
    const hr: number[] = [];
    for (let x = 0; x < w; x++) {
      b += ensureLegendChar(clip, 'base', cellTerrain(stage, x0 + x, y0 + y));
      o += ensureLegendChar(clip, 'overlay', cellOverlay(stage, x0 + x, y0 + y));
      l += cellLocked(stage, x0 + x, y0 + y) ? '#' : '.';
      hr.push(cellHeight(stage, x0 + x, y0 + y));
    }
    clip.layers.base.push(b);
    clip.layers.overlay.push(o);
    clip.layers.height.push(hr);
    clip.layers.locks.push(l);
  }
  const inside = (x: number, y: number) => x >= x0 && y >= y0 && x < x1 && y < y1;
  for (const ob of stage.objects || []) {
    if (!ob || !inside(ob.x, ob.y) || !inside(ob.x + ob.w - 1, ob.y + ob.d - 1)) continue;
    clip.objects.push({ ...cloneStage(ob), x: ob.x - x0, y: ob.y - y0 });
  }
  for (const h of stage.hotspots || []) {
    if (!h || !Array.isArray(h.rects)) continue;
    const rects: Loose[] = [];
    for (const r of h.rects) {
      const ax = Math.max(r.x, x0);
      const ay = Math.max(r.y, y0);
      const bx = Math.min(r.x + r.w, x1);
      const by = Math.min(r.y + r.h, y1);
      if (bx > ax && by > ay) rects.push({ x: ax - x0, y: ay - y0, w: bx - ax, h: by - ay });
    }
    if (rects.length) clip.hotspots.push({ ...cloneStage(h), rects });
  }
  for (const c of stage.connectors || []) {
    if (!c || !c.from || !c.to) continue;
    if (!connectorLanes(c).every((l) => inside(l.from.x, l.from.y) && inside(l.to.x, l.to.y))) continue;
    clip.connectors.push({ ...cloneStage(c), from: { x: c.from.x - x0, y: c.from.y - y0 }, to: { x: c.to.x - x0, y: c.to.y - y0 } });
  }
  for (const e of stage.entrances || []) {
    if (!e || e.side !== 'interior' || !e.at || !inside(e.at.x, e.at.y)) continue;
    clip.entrances.push({ ...cloneStage(e), at: { x: e.at.x - x0, y: e.at.y - y0 } });
  }
  return clip;
}

/** A clip rotated 90° clockwise (cells, objects, areas, connectors, entrances and facings). */
export function rotateClip(clip: Loose): Loose {
  const W = clip.size.width;
  const D = clip.size.depth;
  const out: Loose = cloneStage(clip);
  out.size = { width: D, depth: W };
  out.layers = { base: [], overlay: [], height: [], locks: [] };
  // new (nx, ny) comes from old (x, y) with nx = D-1-y, ny = x  →  x = ny, y = D-1-nx
  for (let ny = 0; ny < W; ny++) {
    let b = '';
    let o = '';
    let l = '';
    const hr: number[] = [];
    for (let nx = 0; nx < D; nx++) {
      const x = ny;
      const y = D - 1 - nx;
      b += clip.layers.base[y].charAt(x);
      o += clip.layers.overlay[y].charAt(x);
      l += (clip.layers.locks && clip.layers.locks[y] ? clip.layers.locks[y].charAt(x) : '.') || '.';
      hr.push(clip.layers.height[y][x]);
    }
    out.layers.base.push(b);
    out.layers.overlay.push(o);
    out.layers.locks.push(l);
    out.layers.height.push(hr);
  }
  const sides = stageSides();
  const turn = (f: Loose) => (sides.indexOf(f) >= 0 ? sides[(sides.indexOf(f) + 1) % 4] : f);
  const pt = (p: Loose) => ({ x: D - 1 - p.y, y: p.x });
  out.objects = (clip.objects || []).map((ob: Loose) => ({ ...cloneStage(ob), x: D - (ob.y + ob.d), y: ob.x, w: ob.d, d: ob.w, facing: turn(ob.facing || 'south') }));
  out.hotspots = (clip.hotspots || []).map((h: Loose) => ({ ...cloneStage(h), rects: h.rects.map((r: Loose) => ({ x: D - (r.y + r.h), y: r.x, w: r.h, h: r.w })) }));
  out.connectors = (clip.connectors || []).map((c: Loose) => {
    const n: Loose = { ...cloneStage(c), from: pt(c.from), to: pt(c.to) };
    // lanes of east/west runs extend +y; after turning they would extend -x, so shift the base lane
    const width = Math.max(1, Math.round(c.width || 1));
    if (width > 1 && c.from.y === c.to.y) {
      n.from = { x: n.from.x - (width - 1), y: n.from.y };
      n.to = { x: n.to.x - (width - 1), y: n.to.y };
    }
    return n;
  });
  out.entrances = (clip.entrances || []).map((e: Loose) => ({ ...cloneStage(e), at: pt(e.at), facing: turn(e.facing || 'south') }));
  return out;
}

/**
 * Pastes a clip with its top-left at (ox, oy) (heights raised by `opts.heightOffset`). Void clip cells leave
 * the stage as it is; elements get fresh ids; anything that would fall outside the stage is skipped. Returns `{ cells, objects, hotspots,
 * connectors, entrances, skipped }`.
 */
export function pasteClip(stage: Loose, clip: Loose, ox: number, oy: number, opts?: Loose): Loose {
  const rep: Loose = { cells: 0, objects: 0, hotspots: 0, connectors: 0, entrances: 0, skipped: [] };
  const lift = opts && typeof opts.heightOffset === 'number' ? opts.heightOffset : 0;
  for (let y = 0; y < clip.size.depth; y++) {
    for (let x = 0; x < clip.size.width; x++) {
      const tx = ox + x;
      const ty = oy + y;
      const t = cellTerrain(clip, x, y);
      if (!t || !inBounds(stage, tx, ty)) continue;
      setCellValue(stage, 'base', tx, ty, t);
      setCellValue(stage, 'overlay', tx, ty, cellOverlay(clip, x, y));
      setCellValue(stage, 'height', tx, ty, Math.max(0, cellHeight(clip, x, y) + lift));
      setCellValue(stage, 'locks', tx, ty, cellLocked(clip, x, y));
      rep.cells++;
    }
  }
  const W = stage.size.width;
  const D = stage.size.depth;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < D;
  for (const ob of clip.objects || []) {
    const n = { ...cloneStage(ob), x: ob.x + ox, y: ob.y + oy };
    if (!inside(n.x, n.y) || !inside(n.x + n.w - 1, n.y + n.d - 1)) {
      rep.skipped.push('object ' + ob.id);
      continue;
    }
    n.id = nextId(stage.objects, idStem(ob.id));
    stage.objects.push(n);
    rep.objects++;
  }
  for (const h of clip.hotspots || []) {
    const rects = h.rects
      .map((r: Loose) => {
        const ax = Math.max(0, r.x + ox);
        const ay = Math.max(0, r.y + oy);
        const bx = Math.min(W, r.x + ox + r.w);
        const by = Math.min(D, r.y + oy + r.h);
        return { x: ax, y: ay, w: bx - ax, h: by - ay };
      })
      .filter((r: Loose) => r.w > 0 && r.h > 0);
    if (!rects.length) {
      rep.skipped.push('hotspot ' + h.id);
      continue;
    }
    stage.hotspots.push({ ...cloneStage(h), id: nextId(stage.hotspots, idStem(h.id)), rects });
    rep.hotspots++;
  }
  for (const c of clip.connectors || []) {
    const n = { ...cloneStage(c), from: { x: c.from.x + ox, y: c.from.y + oy }, to: { x: c.to.x + ox, y: c.to.y + oy } };
    if (!connectorLanes(n).every((l) => inside(l.from.x, l.from.y) && inside(l.to.x, l.to.y))) {
      rep.skipped.push('connector ' + c.id);
      continue;
    }
    n.id = nextId(stage.connectors, idStem(c.id));
    stage.connectors.push(n);
    rep.connectors++;
  }
  for (const e of clip.entrances || []) {
    const n = { ...cloneStage(e), at: { x: e.at.x + ox, y: e.at.y + oy } };
    if (!inside(n.at.x, n.at.y)) {
      rep.skipped.push('entrance ' + e.id);
      continue;
    }
    n.id = nextId(stage.entrances, idStem(e.id));
    stage.entrances.push(n);
    rep.entrances++;
  }
  return rep;
}

/**
 * Clears a rectangle's contents (not its terrain or heights): overlay items, and objects, connectors and
 * interior entrances wholly inside; hot-spot areas inside are removed (a hot spot left with no area goes).
 */
export function clearRegion(stage: Loose, rect: Loose): Loose {
  const x0 = rect.x;
  const y0 = rect.y;
  const x1 = rect.x + rect.w;
  const y1 = rect.y + rect.h;
  const inside = (x: number, y: number) => x >= x0 && y >= y0 && x < x1 && y < y1;
  const rep: Loose = { overlay: 0, objects: 0, hotspots: 0, connectors: 0, entrances: 0 };
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (cellOverlay(stage, x, y) && setCellValue(stage, 'overlay', x, y, null)) rep.overlay++;
  const nObj = stage.objects.length;
  stage.objects = stage.objects.filter((o: Loose) => !(inside(o.x, o.y) && inside(o.x + o.w - 1, o.y + o.d - 1)));
  rep.objects = nObj - stage.objects.length;
  const nCon = stage.connectors.length;
  stage.connectors = stage.connectors.filter((c: Loose) => !(c.from && c.to && connectorLanes(c).every((l) => inside(l.from.x, l.from.y) && inside(l.to.x, l.to.y))));
  rep.connectors = nCon - stage.connectors.length;
  const nEnt = stage.entrances.length;
  stage.entrances = stage.entrances.filter((e: Loose) => !(e.side === 'interior' && e.at && inside(e.at.x, e.at.y)));
  rep.entrances = nEnt - stage.entrances.length;
  stage.hotspots = stage.hotspots.filter((h: Loose) => {
    const before = h.rects.length;
    h.rects = h.rects.filter((r: Loose) => !(inside(r.x, r.y) && inside(r.x + r.w - 1, r.y + r.h - 1)));
    if (h.rects.length !== before) rep.hotspots++;
    return h.rects.length > 0;
  });
  return rep;
}

/** Checks a prefab `{ id, name, tags?, clip }` against the catalogue. */
export function validatePrefab(prefab: Loose, defs: Loose): StageValidationResult {
  const issues: StageIssue[] = [];
  const err = (path: string, message: string) => issues.push({ path, message, severity: 'error' });
  if (!prefab || typeof prefab !== 'object') err('', 'prefab must be an object');
  else {
    if (!isSlug(prefab.id)) err('id', 'prefab id must be a slug');
    if (typeof prefab.name !== 'string' || !prefab.name.trim()) err('name', 'prefab needs a name');
    if (prefab.tags !== undefined && (!Array.isArray(prefab.tags) || prefab.tags.some((t: Loose) => typeof t !== 'string'))) err('tags', 'tags must be a list of strings');
    const c = prefab.clip;
    if (!c || !gridShapeOk(c) || !c.legend || !c.legend.base || !c.legend.overlay) err('clip', 'clip grid is malformed');
    else {
      for (const layer of ['base', 'overlay']) {
        const list = layer === 'base' ? defs && defs.terrain : defs && defs.overlay;
        for (const ch of Object.keys(c.legend[layer])) {
          const id = c.legend[layer][ch];
          if (id !== null && !defById(list, id)) err('clip.legend.' + layer, 'unknown ' + (layer === 'base' ? 'terrain' : 'overlay item') + ' "' + id + '"');
        }
      }
      for (const o of c.objects || []) if (!objectDef(defs, o)) err('clip.objects', 'unknown object "' + (o.type === 'special' ? o.key : o.type) + '"');
      for (const h of c.hotspots || []) if (!defById(defs && defs.hotspotTypes, h.type)) err('clip.hotspots', 'unknown hot-spot type "' + h.type + '"');
      for (const k of c.connectors || []) if (!defById(defs && defs.connectorTypes, k.type)) err('clip.connectors', 'unknown connector type "' + k.type + '"');
    }
  }
  const errors = issues.filter((i) => i.severity === 'error');
  return { valid: errors.length === 0, errors, warnings: [], infos: [], issues };
}

// ---------------------------------------------------------------------------------------------
// Monuments — the Stage Creator is the source of truth for monuments.json
// ---------------------------------------------------------------------------------------------

export function monumentArchetypes(): string[] {
  return ['haven', 'landmark', 'basin', 'crossing', 'haunted_valley', 'harbor'];
}

export function monumentBackdrops(): string[] {
  return ['rolling_hills', 'living_cliff', 'enclosure'];
}

export function scenarioKinds(): string[] {
  return ['dormant', 'rumor', 'ambient', 'npc_encounter', 'set_guardian'];
}

/** The authored (non-layout) part of a monument record, with defaults. */
export function monumentDefaults(): Loose {
  return {
    subtitle: '',
    kind: 'Monument',
    initialState: '',
    archetype: 'landmark',
    backdropType: 'rolling_hills',
    dayNightBehavior: '',
    hasHiddenAlcove: false,
    requiredKeyTags: [],
    setsFlags: [],
    visualVariantPools: { paletteTints: [], mistDensityRange: [0.05, 0.15], foliageJitter: 0.2, allowSlopeFlip: false },
    scenarios: [],
    epochSkins: {},
  };
}

/** Picks the authored fields out of a monuments.json record (for importing it into a stage). */
export function monumentFromRecord(record: Loose): Loose {
  const m = monumentDefaults();
  const r = record || {};
  for (const k of ['subtitle', 'kind', 'initialState', 'archetype', 'backdropType', 'dayNightBehavior']) if (typeof r[k] === 'string') m[k] = r[k];
  m.hasHiddenAlcove = !!r.hasHiddenAlcove;
  if (Array.isArray(r.requiredKeyTags)) m.requiredKeyTags = r.requiredKeyTags.slice();
  if (Array.isArray(r.setsFlags)) m.setsFlags = r.setsFlags.slice();
  const vp = r.visualVariantPools || {};
  if (Array.isArray(vp.paletteTints)) m.visualVariantPools.paletteTints = vp.paletteTints.slice();
  if (Array.isArray(vp.mistDensityRange)) m.visualVariantPools.mistDensityRange = vp.mistDensityRange.slice();
  if (typeof vp.foliageJitter === 'number') m.visualVariantPools.foliageJitter = vp.foliageJitter;
  m.visualVariantPools.allowSlopeFlip = !!vp.allowSlopeFlip;
  if (Array.isArray(r.scenarios)) m.scenarios = cloneStage(r.scenarios);
  if (r.epochSkins && typeof r.epochSkins === 'object') m.epochSkins = cloneStage(r.epochSkins);
  return m;
}

/**
 * Monument fields that come from the layout:
 *  - stageSize ← size;
 *  - elevationLevels ← the stories (level ÷ bricksPerStory, rounded down) that walkable ground stands on;
 *  - entrySides ← sides that have an edge entrance (in the order of the entrances);
 *  - hasRopeBridge ← a rope-bridge connector exists;
 *  - isSafeHaven ← a rest-point hot spot exists;
 *  - allowRoamingEnemies ← false when no-enemies hot spots cover every walkable cell.
 */
export function monumentDerived(stage: Loose, defs: Loose): Loose {
  const per = resolveGrid(defs).bricksPerStory;
  const W = stage.size.width;
  const D = stage.size.depth;
  const walk = walkGrid(stage, defs);
  const tiers: Loose = {};
  let walkable = 0;
  const noEnemy: Loose = {};
  for (const h of stage.hotspots || []) if (h && h.type === 'no_enemies') for (const c of rectListCells(h.rects)) noEnemy[c[0] + ',' + c[1]] = true;
  let covered = 0;
  for (let y = 0; y < D; y++) {
    for (let x = 0; x < W; x++) {
      if (!walk[y * W + x]) continue;
      walkable++;
      tiers[Math.floor(cellHeight(stage, x, y) / per)] = true;
      if (noEnemy[x + ',' + y]) covered++;
    }
  }
  const elevationLevels = Object.keys(tiers).map(Number).sort((a, b) => a - b);
  const entrySides: string[] = [];
  for (const e of stage.entrances || []) if (e && stageSides().indexOf(e.side) >= 0 && entrySides.indexOf(e.side) < 0) entrySides.push(e.side);
  return {
    stageSize: { width: W, depth: D },
    elevationLevels: elevationLevels.length ? elevationLevels : [0],
    entrySides,
    hasRopeBridge: (stage.connectors || []).some((c: Loose) => c && c.type === 'rope_bridge'),
    isSafeHaven: (stage.hotspots || []).some((h: Loose) => h && h.type === 'safe_rest'),
    allowRoamingEnemies: !(walkable > 0 && covered === walkable),
  };
}

/** The monuments.json record a monument stage publishes (same key order as the file). */
export function monumentRecord(stage: Loose, defs: Loose): Loose {
  const m = Object.assign(monumentDefaults(), stage.monument || {});
  const vp = Object.assign(monumentDefaults().visualVariantPools, m.visualVariantPools || {});
  const d = monumentDerived(stage, defs);
  const name = stage.name || stage.monumentId;
  return {
    id: stage.monumentId,
    displayName: name,
    name,
    subtitle: m.subtitle,
    kind: m.kind || 'Monument',
    biomeId: stage.biomeId,
    initialState: m.initialState,
    archetype: m.archetype,
    stageSize: d.stageSize,
    elevationLevels: d.elevationLevels,
    backdropType: m.backdropType,
    isSafeHaven: d.isSafeHaven,
    allowRoamingEnemies: d.allowRoamingEnemies,
    dayNightBehavior: m.dayNightBehavior,
    hasHiddenAlcove: !!m.hasHiddenAlcove,
    hasRopeBridge: d.hasRopeBridge,
    requiredKeyTags: (m.requiredKeyTags || []).slice(),
    setsFlags: (m.setsFlags || []).slice(),
    visualVariantPools: {
      entrySides: d.entrySides,
      paletteTints: (vp.paletteTints || []).slice(),
      mistDensityRange: (vp.mistDensityRange || []).slice(),
      foliageJitter: vp.foliageJitter,
      allowSlopeFlip: !!vp.allowSlopeFlip,
    },
    scenarios: cloneStage(m.scenarios || []),
    epochSkins: cloneStage(m.epochSkins || {}),
  };
}

/** Top-level fields where a monument record differs from another (e.g. the published one). */
export function monumentDiff(a: Loose, b: Loose): string[] {
  if (!a || !b) return ['(missing record)'];
  const keys: Loose = {};
  for (const k of Object.keys(a)) keys[k] = true;
  for (const k of Object.keys(b)) keys[k] = true;
  return Object.keys(keys).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

// ---------------------------------------------------------------------------------------------
// Foliage zones (random foliage density) and left ↔ right mirroring
// ---------------------------------------------------------------------------------------------

/**
 * Foliage settings from the catalogue (`defs.foliage`) with defaults:
 *  - densities: share of free cells that get random foliage for each level (none / small / medium / large);
 *  - defaultDensity: the level for cells outside every foliage zone;
 *  - avoidTerrain: terrains random foliage never grows on (roads, boardwalks…);
 *  - mixes: which overlay items each mix draws from.
 */
export function resolveFoliage(defs: Loose): Loose {
  const base: Loose = {
    densities: { none: 0, small: 0.08, medium: 0.2, large: 0.38 },
    defaultDensity: 'small',
    avoidTerrain: ['path', 'boards', 'cobble'],
    mixes: {
      any: ['tree', 'pine', 'bush', 'tall_grass', 'flowers', 'rock'],
      trees: ['tree', 'pine'],
      undergrowth: ['bush', 'tall_grass'],
      meadow: ['tall_grass', 'flowers', 'bush'],
      rocky: ['rock', 'tall_grass'],
    },
  };
  const f = defs && defs.foliage && typeof defs.foliage === 'object' ? defs.foliage : {};
  const densities = Object.assign({}, base.densities, f.densities || {});
  const mixes = Object.assign({}, base.mixes, f.mixes || {});
  const defaultDensity = typeof f.defaultDensity === 'string' && densities[f.defaultDensity] !== undefined ? f.defaultDensity : base.defaultDensity;
  const avoidTerrain = Array.isArray(f.avoidTerrain) ? f.avoidTerrain.slice() : base.avoidTerrain;
  return { densities, defaultDensity, avoidTerrain, mixes };
}

/** Foliage levels in order (none … large). */
export function foliageLevels(defs: Loose): string[] {
  const d = resolveFoliage(defs).densities;
  return Object.keys(d).sort((a, b) => d[a] - d[b]);
}

/**
 * The foliage level and mix for every cell (row-major). Foliage zones (`foliage` hot spots) are applied in
 * list order, so a later zone wins where zones overlap; cells outside every zone get the default level.
 */
export function foliageMap(stage: Loose, defs: Loose): Loose {
  const W = stage.size.width;
  const D = stage.size.depth;
  const fol = resolveFoliage(defs);
  // interiors and caves get no random foliage unless a zone asks for it
  const level: string[] = new Array(W * D).fill(stage.kind === 'interior' || stage.kind === 'cave' ? 'none' : fol.defaultDensity);
  const mix: string[] = new Array(W * D).fill('any');
  const zoned: boolean[] = new Array(W * D).fill(false);
  for (const h of Array.isArray(stage.hotspots) ? stage.hotspots : []) {
    if (!h || h.type !== 'foliage' || !Array.isArray(h.rects)) continue;
    const p = h.params || {};
    const lv = fol.densities[p.density] !== undefined ? p.density : 'medium';
    const mx = fol.mixes[p.mix] ? p.mix : 'any';
    for (const c of rectListCells(h.rects)) {
      const x = c[0] as number;
      const y = c[1] as number;
      if (!inBounds(stage, x, y)) continue;
      level[y * W + x] = lv;
      mix[y * W + x] = mx;
      zoned[y * W + x] = true;
    }
  }
  return { width: W, depth: D, level, mix, zoned };
}

/**
 * Reference foliage placement (what the world builder's foliage generator may do — a preview, never saved):
 * picks free cells by each cell's level and fills them from the cell's mix, seeded and deterministic.
 * Free = not void, liquid or an avoided terrain (roads…), no overlay item, not under an object, not on a connector, entrance (or the two
 * cells in front of it) or a keep-clear hot spot. Items that would block paths are dropped when they would
 * shrink the area players can reach. Returns `{ items: [{ x, y, id }], byLevel }`.
 */
export function foliagePreview(stage: Loose, defs: Loose, seed: unknown): Loose {
  const W = stage.size.width;
  const D = stage.size.depth;
  const fol = resolveFoliage(defs);
  const fmap = foliageMap(stage, defs);
  const rng = seededRandom('foliage|' + String(seed) + '|' + stage.id);
  const terrainDefs = defs && Array.isArray(defs.terrain) ? defs.terrain : [];
  const overlayDefs = defs && Array.isArray(defs.overlay) ? defs.overlay : [];
  const blocked: Loose = {};
  for (const o of stage.objects || []) for (const p of objectCells(o)) blocked[p[0] + ',' + p[1]] = true;
  for (const c of stage.connectors || []) if (c && c.from && c.to) for (const p of connectorCells(c)) blocked[p[0] + ',' + p[1]] = true;
  for (const e of stage.entrances || []) {
    for (const p of entranceCells(stage, e)) {
      const x = p[0] as number;
      const y = p[1] as number;
      for (let k = 0; k < 3; k++) {
        const q = e.side === 'south' ? [x, y - k] : e.side === 'north' ? [x, y + k] : e.side === 'west' ? [x + k, y] : e.side === 'east' ? [x - k, y] : [x, y];
        blocked[q[0] + ',' + q[1]] = true;
      }
    }
  }
  for (const h of stage.hotspots || []) if (h && h.type === 'keep_clear') for (const p of rectListCells(h.rects)) blocked[p[0] + ',' + p[1]] = true;
  const byLevel: Loose = {};
  const soft: Loose[] = [];
  const hard: Loose[] = [];
  for (let y = 0; y < D; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const lv = fmap.level[i];
      const share = fol.densities[lv] || 0;
      if (share <= 0 || blocked[x + ',' + y] || cellOverlay(stage, x, y)) continue;
      const t = defById(terrainDefs, cellTerrain(stage, x, y));
      if (!t || t.liquid || fol.avoidTerrain.indexOf(t.id) >= 0) continue;
      if (!rng.chance(share)) continue;
      const pool = fol.mixes[fmap.mix[i]] || fol.mixes.any;
      const id = rng.pick(pool);
      const od = defById(overlayDefs, id);
      if (!od) continue;
      const item = { x, y, id, level: lv };
      if (od.blocksMovement && t.walkable !== false) hard.push(item);
      else soft.push(item);
    }
  }
  const kept = placeWithoutCutting(stage, defs, hard);
  const items = soft.concat(kept).sort((a, b) => a.y - b.y || a.x - b.x);
  for (const it of items) byLevel[it.level] = (byLevel[it.level] || 0) + 1;
  return { items, byLevel };
}

/** A stable pseudo-random number in [0, 1) for a cell (and a salt). */
export function cellHash(x: number, y: number, salt: number): number {
  let h = (Math.imul(x + 1, 374761393) + Math.imul(y + 1, 668265263) + Math.imul(salt + 1, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Symbols for the foliage planned by foliage zones (for the editor views): one small mark per chosen cell,
 * more of them where the zone's level is higher — the same share as the generator uses. Cells random
 * foliage can't grow on (water, roads, overlay items, objects, connectors, entrances, keep-clear) get none.
 * Cheap and stable (no reachability check — that is what `foliagePreview` adds).
 */
export function foliageMarks(stage: Loose, defs: Loose): Loose[] {
  const W = stage.size.width;
  const fol = resolveFoliage(defs);
  const fmap = foliageMap(stage, defs);
  const terrainDefs = defs && Array.isArray(defs.terrain) ? defs.terrain : [];
  const blocked: Loose = {};
  for (const o of stage.objects || []) for (const p of objectCells(o)) blocked[p[0] + ',' + p[1]] = true;
  for (const c of stage.connectors || []) if (c && c.from && c.to) for (const p of connectorCells(c)) blocked[p[0] + ',' + p[1]] = true;
  for (const e of stage.entrances || []) for (const p of entranceCells(stage, e)) blocked[p[0] + ',' + p[1]] = true;
  for (const h of stage.hotspots || []) if (h && h.type === 'keep_clear') for (const p of rectListCells(h.rects)) blocked[p[0] + ',' + p[1]] = true;
  const out: Loose[] = [];
  for (let i = 0; i < fmap.level.length; i++) {
    if (!fmap.zoned[i]) continue;
    const share = fol.densities[fmap.level[i]] || 0;
    if (share <= 0) continue;
    const x = i % W;
    const y = (i - x) / W;
    if (blocked[x + ',' + y] || cellOverlay(stage, x, y)) continue;
    const t = defById(terrainDefs, cellTerrain(stage, x, y));
    if (!t || t.liquid || fol.avoidTerrain.indexOf(t.id) >= 0) continue;
    if (cellHash(x, y, 7) >= share) continue;
    const pool = fol.mixes[fmap.mix[i]] || fol.mixes.any;
    out.push({ x, y, id: pool[Math.floor(cellHash(x, y, 11) * pool.length)], level: fmap.level[i] });
  }
  return out;
}

/**
 * Keeps the overlay items (`{ x, y, id }`) that can be placed without cutting a path: every cell that was
 * reachable stays reachable, apart from the cells the items stand on. Batches are split to find the items
 * that would cut one. The stage is not modified.
 */
export function placeWithoutCutting(stage: Loose, defs: Loose, items: Loose[]): Loose[] {
  const W = stage.size.width;
  let cur = cloneStage(stage);
  const place = (batch: Loose[]): Loose[] => {
    if (!batch.length) return [];
    const before = stageReachability(cur, defs).reachable;
    const trial = cloneStage(cur);
    const placed: Loose = {};
    for (const it of batch) {
      setCellValue(trial, 'overlay', it.x, it.y, it.id);
      placed[it.y * W + it.x] = true;
    }
    const after = stageReachability(trial, defs).reachable;
    let ok = true;
    for (let i = 0; i < before.length && ok; i++) if (before[i] && !after[i] && !placed[i]) ok = false;
    if (ok) {
      cur = trial;
      return batch;
    }
    if (batch.length === 1) return [];
    const mid = Math.floor(batch.length / 2);
    return place(batch.slice(0, mid)).concat(place(batch.slice(mid)));
  };
  return place(items);
}

// ---------------------------------------------------------------------------------------------
// Caves: tunnels and the reference cave generator
// ---------------------------------------------------------------------------------------------

/**
 * A winding 4-connected path from a to b: passes through 1–3 waypoints pushed sideways (by `meander` × the
 * distance) and wanders a little between them. Stays a cell inside the stage edges (except the endpoints).
 */
export function meanderPath(a: Loose, b: Loose, rng: Loose, meander: number, W: number, D: number): number[][] {
  const clampX = (v: number) => Math.max(1, Math.min(W - 2, v));
  const clampY = (v: number) => Math.max(1, Math.min(D - 2, v));
  const dist = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
  const points = [{ x: a.x, y: a.y }];
  const n = dist > 12 ? rng.int(1, 3) : dist > 5 ? 1 : 0;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = -(b.y - a.y) / len;
  const ny = (b.x - a.x) / len;
  for (let i = 1; i <= n; i++) {
    const t = i / (n + 1);
    const push = (rng.next() * 2 - 1) * meander * len * 0.45;
    points.push({ x: clampX(Math.round(a.x + (b.x - a.x) * t + nx * push)), y: clampY(Math.round(a.y + (b.y - a.y) * t + ny * push)) });
  }
  points.push({ x: b.x, y: b.y });
  const path: number[][] = [[a.x, a.y]];
  let x = a.x;
  let y = a.y;
  for (let k = 1; k < points.length; k++) {
    const goal = points[k] as Loose;
    let guard = 0;
    while ((x !== goal.x || y !== goal.y) && guard++ < 4 * (W + D)) {
      const dx = Math.sign(goal.x - x);
      const dy = Math.sign(goal.y - y);
      let mx = 0;
      let my = 0;
      if (dx && dy) {
        if (rng.next() < Math.abs(goal.x - x) / (Math.abs(goal.x - x) + Math.abs(goal.y - y))) mx = dx;
        else my = dy;
      } else if (dx) {
        mx = dx;
        if (rng.next() < meander * 0.25) {
          mx = 0;
          my = rng.next() < 0.5 ? -1 : 1;
        }
      } else {
        my = dy;
        if (rng.next() < meander * 0.25) {
          my = 0;
          mx = rng.next() < 0.5 ? -1 : 1;
        }
      }
      const isEnd = k === points.length - 1;
      x = isEnd && (x + mx === b.x && y + my === b.y) ? x + mx : clampX(x + mx) === x + mx ? x + mx : x;
      y = isEnd && (x === b.x && y + my === b.y) ? y + my : clampY(y + my) === y + my ? y + my : y;
      const last = path[path.length - 1] as number[];
      if (last[0] !== x || last[1] !== y) path.push([x, y]);
    }
  }
  // make sure the path ends exactly at b (straight finish if the walk was cut short)
  let last = path[path.length - 1] as number[];
  while (last[0] !== b.x || last[1] !== b.y) {
    const nxp = last[0]! + Math.sign(b.x - last[0]!);
    const nyp = nxp !== last[0] ? last[1]! : last[1]! + Math.sign(b.y - last[1]!);
    path.push([nxp, nyp]);
    last = path[path.length - 1] as number[];
  }
  // drop loops: keep the first visit of each cell
  const seen: Loose = {};
  const out: number[][] = [];
  for (const c of path) {
    const k = c[0] + ',' + c[1];
    if (seen[k] !== undefined) {
      out.length = seen[k] + 1;
      for (const key of Object.keys(seen)) if (seen[key] > seen[k]) delete seen[key];
      continue;
    }
    seen[k] = out.length;
    out.push(c);
  }
  return out;
}

/**
 * Carves a winding tunnel from `from` to `to` through non-walkable cells (rock, void): floor terrain, `width`
 * cells wide, with heights stepping evenly from the start height to the end height (one brick per cell at
 * most when the tunnel is long enough) so it can be walked both ways. Cells that are already walkable (e.g.
 * chambers) keep their terrain and height, so tunnels merge into them. Returns `{ path, carved }`.
 */
export function carveTunnel(stage: Loose, from: Loose, to: Loose, opts?: Loose): Loose {
  const o = opts || {};
  const W = stage.size.width;
  const D = stage.size.depth;
  const rng = seededRandom('tunnel|' + String(o.seed || '') + '|' + from.x + ',' + from.y + '>' + to.x + ',' + to.y);
  const path = meanderPath(from, to, rng, typeof o.meander === 'number' ? o.meander : 0.5, W, D);
  const floor = o.floor || 'cave_floor';
  const width = Math.max(1, Math.round(o.width || 1));
  const hf = typeof o.hFrom === 'number' ? o.hFrom : cellHeight(stage, from.x, from.y);
  const ht = typeof o.hTo === 'number' ? o.hTo : cellHeight(stage, to.x, to.y);
  const terrainDefs = defsTerrainOf(o.defs);
  const walkableAt = (x: number, y: number) => {
    const t = defById(terrainDefs, cellTerrain(stage, x, y));
    return !!t && t.walkable !== false;
  };
  const L = Math.max(1, path.length - 1);
  const claimed: Loose = {};
  let carved = 0;
  path.forEach((c, k) => {
    const h = Math.round(hf + ((ht - hf) * k) / L);
    for (const b of brushCells(stage, c[0] as number, c[1] as number, width)) {
      const bx = b[0] as number;
      const by = b[1] as number;
      const key = bx + ',' + by;
      if (claimed[key]) continue;
      claimed[key] = true;
      if (walkableAt(bx, by) && !(bx === from.x && by === from.y && o.carveEnds)) continue;
      setCellValue(stage, 'base', bx, by, floor);
      setCellValue(stage, 'height', bx, by, h);
      setCellValue(stage, 'overlay', bx, by, null);
      carved++;
    }
  });
  return { path, carved };
}

/** The terrain list of a catalogue (helper for functions that take defs optionally). */
export function defsTerrainOf(defs: Loose): Loose[] {
  if (defs && Array.isArray(defs.terrain)) return defs.terrain;
  return [
    { id: 'cave_floor', walkable: true }, { id: 'grass', walkable: true }, { id: 'stone', walkable: true },
    { id: 'rock_wall', walkable: false }, { id: 'water', walkable: false, liquid: true },
  ];
}

/** Checks a cave scenario (cave-scenarios.json). */
export function validateCaveScenario(sc: Loose, defs: Loose): StageValidationResult {
  const issues: StageIssue[] = [];
  const err = (path: string, message: string) => issues.push({ path, message, severity: 'error' });
  const range = (v: Loose, lo: number, hi: number) => Array.isArray(v) && v.length === 2 && v.every((n: Loose) => typeof n === 'number' && n >= lo && n <= hi) && v[0] <= v[1];
  const g = resolveGrid(defs);
  if (!sc || typeof sc !== 'object') err('', 'scenario must be an object');
  else {
    if (!isSlug(sc.id)) err('id', 'scenario id must be a slug');
    if (typeof sc.name !== 'string' || !sc.name) err('name', 'scenario needs a name');
    if (['winding', 'hub'].indexOf(sc.layout) < 0) err('layout', 'layout must be winding or hub');
    if (!sc.size || !range(sc.size.width, g.minSize, g.maxSize) || !range(sc.size.depth, g.minSize, g.maxSize)) err('size', 'size.width / size.depth must be [min, max] within the stage size limits');
    if (!sc.chambers || !range(sc.chambers.count, 1, 20) || !range(sc.chambers.radius, 2, 20)) err('chambers', 'chambers need count and radius ranges');
    for (const k of ['sideChambers', 'loops', 'tunnelWidth']) if (sc[k] !== undefined && !range(sc[k], 0, 20)) err(k, k + ' must be a [min, max] range');
    if (sc.descent && (!(sc.descent.from >= 0 && sc.descent.from <= g.maxHeight) || !(sc.descent.to >= 0 && sc.descent.to <= g.maxHeight))) err('descent', 'descent levels must be 0…' + g.maxHeight);
    const ov = defs && Array.isArray(defs.overlay) ? defs.overlay.map((x: Loose) => x.id) : null;
    if (sc.clutter && Array.isArray(sc.clutter.mix) && ov) for (const id of sc.clutter.mix) if (ov.indexOf(id) < 0) err('clutter.mix', 'unknown overlay item "' + id + '"');
  }
  const errors = issues.filter((i) => i.severity === 'error');
  return { valid: errors.length === 0, errors, warnings: [], infos: [], issues };
}

/** One generation attempt (see generateCave). */
export function buildCaveOnce(sc: Loose, defs: Loose, seed: string, o: Loose): Loose {
  const rng = seededRandom('cave|' + seed + '|' + sc.id);
  const g = resolveGrid(defs);
  const W = rng.int(sc.size.width[0], sc.size.width[1]);
  const D = rng.int(sc.size.depth[0], sc.size.depth[1]);
  const T = Object.assign({ wall: 'rock_wall', floor: 'cave_floor', water: 'water' }, sc.terrain || {});
  const from = sc.descent ? sc.descent.from : 3;
  const to = sc.descent ? sc.descent.to : 0;
  const wallH = Math.min(g.maxHeight, Math.max(from, to) + 3);
  const stage = createStage({ id: o.id || 'cave_' + sc.id, name: o.name || sc.name, width: W, depth: D, baseTile: T.wall, biomeId: sc.biomeId || o.biomeId || '', kind: 'cave' }, defs);
  stage.kind = 'cave';
  stage.tags = ['cave', sc.id];
  paintCells(stage, 'height', rectCells(0, 0, W - 1, D - 1), wallH);
  const chambers: Loose[] = [];
  const pick = (r: Loose) => rng.int(r[0], r[1]);
  const rad = () => pick(sc.chambers.radius);
  const usedPrefabs: Loose = {};
  const prefabs = (Array.isArray(o.prefabs) ? o.prefabs : []).filter((p: Loose) => p && p.clip && Array.isArray(p.tags) && (sc.chamberPrefabTags || []).some((t: string) => p.tags.indexOf(t) >= 0));

  function carveChamber(ch: Loose) {
    // a hand-made chamber prefab when one fits (and the dice say so), otherwise a rough ellipse
    const fits = prefabs.filter((p: Loose) => !usedPrefabs[p.id] && p.clip.size.width <= ch.rx * 2 + 1 && p.clip.size.depth <= ch.ry * 2 + 1);
    if (ch.kind !== 'hub' && fits.length && rng.chance(typeof sc.prefabChance === 'number' ? sc.prefabChance : 0.5)) {
      const p = rng.pick(fits);
      usedPrefabs[p.id] = true;
      const ox = Math.round(ch.cx - (p.clip.size.width - 1) / 2);
      const oy = Math.round(ch.cy - (p.clip.size.depth - 1) / 2);
      pasteClip(stage, p.clip, ox, oy, { heightOffset: ch.level });
      ch.prefab = p.id;
      ch.bounds = { x: ox, y: oy, w: p.clip.size.width, h: p.clip.size.depth };
      // the centre must be floor for tunnels to meet it
      setCellValue(stage, 'base', ch.cx, ch.cy, T.floor);
      setCellValue(stage, 'height', ch.cx, ch.cy, ch.level);
      setCellValue(stage, 'overlay', ch.cx, ch.cy, null);
      return;
    }
    for (let y = Math.max(1, ch.cy - ch.ry - 1); y <= Math.min(D - 2, ch.cy + ch.ry + 1); y++) {
      for (let x = Math.max(1, ch.cx - ch.rx - 1); x <= Math.min(W - 2, ch.cx + ch.rx + 1); x++) {
        const d = ((x - ch.cx) / ch.rx) ** 2 + ((y - ch.cy) / ch.ry) ** 2;
        if (d <= 1 + (cellHash(x, y, 31) - 0.5) * 0.45) {
          setCellValue(stage, 'base', x, y, T.floor);
          setCellValue(stage, 'height', x, y, ch.level);
        }
      }
    }
    ch.bounds = { x: Math.max(1, ch.cx - ch.rx), y: Math.max(1, ch.cy - ch.ry), w: 0, h: 0 };
    ch.bounds.w = Math.min(W - 2, ch.cx + ch.rx) - ch.bounds.x + 1;
    ch.bounds.h = Math.min(D - 2, ch.cy + ch.ry) - ch.bounds.y + 1;
  }
  const tunnel = (a: Loose, b: Loose) => carveTunnel(stage, { x: a.cx, y: a.cy }, { x: b.cx, y: b.cy }, {
    seed: seed + '|' + a.id + '>' + b.id, width: pick(sc.tunnelWidth || [2, 2]), meander: typeof sc.meander === 'number' ? sc.meander : 0.5,
    floor: T.floor, hFrom: a.level, hTo: b.level, defs,
  });
  const clampC = (v: number, r: number, size: number) => Math.max(r + 1, Math.min(size - r - 2, v));

  if (sc.layout === 'hub') {
    const hub = { id: 'hub', kind: 'hub', rx: pick(sc.hub ? sc.hub.rx : [8, 10]), ry: pick(sc.hub ? sc.hub.ry : [6, 7]), cx: 0, cy: 0, level: Math.round((from + to) / 2) };
    hub.cx = Math.round(W / 2 + (rng.next() - 0.5) * 4);
    hub.cy = Math.round(D / 2 + (rng.next() - 0.5) * 4);
    chambers.push(hub);
    const K = pick(sc.chambers.count);
    const phase = rng.next() * Math.PI * 2;
    for (let k = 0; k < K; k++) {
      const ang = phase + (k * 2 * Math.PI) / K + (rng.next() - 0.5) * 0.5;
      const r = rad();
      const dist = 0.8 + rng.next() * 0.15;
      const cx = clampC(Math.round(hub.cx + Math.cos(ang) * (W / 2 - r - 2) * dist), r, W);
      const cy = clampC(Math.round(hub.cy + Math.sin(ang) * (D / 2 - r - 2) * dist), r, D);
      const lv = Math.max(0, Math.min(g.maxHeight, hub.level + (k % 2 === 0 ? -1 : 1) * rng.int(0, 2)));
      chambers.push({ id: 'grotto_' + (k + 1), kind: 'chamber', rx: r + 1, ry: r, cx, cy, level: lv });
    }
  } else {
    const N = pick(sc.chambers.count);
    const turns = 1.2 + rng.next() * 1.2;
    const phase = rng.next() * Math.PI;
    for (let i = 0; i < N; i++) {
      const t = N === 1 ? 0 : i / (N - 1);
      const r = rad();
      const cx = clampC(Math.round(W / 2 + Math.sin(phase + t * Math.PI * turns) * (W / 2 - r - 3)), r + 1, W);
      const cy = clampC(Math.round(r + 3 + t * (D - 2 * r - 6)), r, D);
      chambers.push({ id: 'chamber_' + (i + 1), kind: 'chamber', rx: r + 1, ry: r, cx, cy, level: Math.round(from + ((to - from) * t)) });
    }
  }
  for (const ch of chambers) carveChamber(ch);
  // lake in the hub
  if (sc.layout === 'hub' && sc.lake) {
    const hub = chambers[0];
    for (let y = hub.cy - hub.ry; y <= hub.cy + hub.ry; y++) {
      for (let x = hub.cx - hub.rx; x <= hub.cx + hub.rx; x++) {
        if (!inBounds(stage, x, y)) continue;
        if (((x - hub.cx) / (hub.rx * 0.5)) ** 2 + ((y - hub.cy) / (hub.ry * 0.45)) ** 2 <= 1) {
          setCellValue(stage, 'base', x, y, T.water);
          setCellValue(stage, 'height', x, y, Math.max(0, hub.level - 1));
        }
      }
    }
    // tunnels meet the hub at its shore, not its middle
    hub.cy = hub.cy + Math.round(hub.ry * 0.75);
  }
  // tunnels
  let tunnels = 0;
  if (sc.layout === 'hub') {
    for (let k = 1; k < chambers.length; k++) {
      tunnel(chambers[0], chambers[k]);
      tunnels++;
    }
    const loops = pick(sc.loops || [0, 0]);
    const spokes = chambers.length - 1;
    for (let l = 0; l < loops && spokes > 2; l++) {
      const k = 1 + ((rng.int(0, spokes - 1) + l) % spokes);
      const k2 = 1 + (k % spokes);
      tunnel(chambers[k], chambers[k2]);
      tunnels++;
    }
  } else {
    for (let k = 0; k + 1 < chambers.length; k++) {
      tunnel(chambers[k], chambers[k + 1]);
      tunnels++;
    }
  }
  // side pockets: short dead ends off random chambers
  const side = pick(sc.sideChambers || [0, 0]);
  for (let sdx = 0; sdx < side; sdx++) {
    const parent = chambers[rng.int(0, chambers.length - 1)];
    for (let tries = 0; tries < 12; tries++) {
      const r = Math.max(2, rad() - 1);
      const ang = rng.next() * Math.PI * 2;
      const dist = parent.rx + r + 3 + rng.int(0, 4);
      const cx = Math.round(parent.cx + Math.cos(ang) * dist);
      const cy = Math.round(parent.cy + Math.sin(ang) * dist * 0.8);
      if (cx - r - 1 < 1 || cy - r - 1 < 1 || cx + r + 1 > W - 2 || cy + r + 1 > D - 2) continue;
      let rock = 0;
      let total = 0;
      for (const c of rectCells(cx - r, cy - r, cx + r, cy + r)) {
        total++;
        if (cellTerrain(stage, c[0] as number, c[1] as number) === T.wall) rock++;
      }
      if (rock < total * 0.9) continue;
      const pocket = { id: 'pocket_' + (sdx + 1), kind: 'side', rx: r, ry: r, cx, cy, level: Math.max(0, parent.level + rng.int(-1, 1)) };
      carveChamber(pocket);
      tunnel(parent, pocket);
      tunnels++;
      chambers.push(pocket);
      break;
    }
  }
  // the mouth: a tunnel from the entrance edge to the first chamber
  const first = chambers[0];
  const sides = sc.entrance && sc.entrance.side && sc.entrance.side !== 'any' ? [sc.entrance.side] : stageSides();
  const side0 = sides[rng.int(0, sides.length - 1)];
  const mouthW = Math.min(3, pick(sc.tunnelWidth || [2, 2]) + 1);
  const along = side0 === 'north' || side0 === 'south';
  const pos = along ? Math.max(1, Math.min(W - mouthW - 1, first.cx - 1)) : Math.max(1, Math.min(D - mouthW - 1, first.cy - 1));
  const edge = side0 === 'north' ? { x: pos, y: 0 } : side0 === 'south' ? { x: pos, y: D - 1 } : side0 === 'west' ? { x: 0, y: pos } : { x: W - 1, y: pos };
  const mouthLevel = sc.layout === 'hub' ? first.level : Math.min(g.maxHeight, first.level);
  for (let i = 0; i < mouthW; i++) {
    const c = along ? { x: edge.x + i, y: edge.y } : { x: edge.x, y: edge.y + i };
    setCellValue(stage, 'base', c.x, c.y, T.floor);
    setCellValue(stage, 'height', c.x, c.y, mouthLevel);
  }
  carveTunnel(stage, { x: edge.x + (along ? 1 : 0), y: edge.y + (along ? 0 : 1) }, { x: first.cx, y: first.cy }, {
    seed: seed + '|mouth', width: mouthW, meander: 0.3, floor: T.floor, hFrom: mouthLevel, hTo: first.level, defs,
  });
  stage.entrances.push({ id: 'cave_mouth', side: side0, start: pos, width: mouthW, tags: ['overworld', 'cave_mouth'], required: true, locked: true });
  // features: loot (and its guardian) in the farthest chamber, enemies in others, a rest spot near the mouth
  const distTo = (ch: Loose) => Math.abs(ch.cx - edge.x) + Math.abs(ch.cy - edge.y) + (ch.kind === 'side' ? -2 : 0);
  const byFar = chambers.filter((c) => c.kind !== 'hub').slice().sort((a, b) => distTo(b) - distTo(a));
  const f = sc.features || {};
  const lootCh = sc.layout === 'winding' ? chambers[chambers.filter((c) => c.kind !== 'side').length - 1] : byFar[0];
  const inner = (ch: Loose, w: number, h: number) => {
    for (let dy = 0; dy <= ch.ry; dy++) {
      for (const sy of [1, -1]) {
        const y = ch.cy + sy * dy;
        const x = ch.cx - Math.floor(w / 2);
        let ok = true;
        for (const c of rectCells(x, y, x + w - 1, y + h - 1)) {
          if (cellTerrain(stage, c[0] as number, c[1] as number) !== T.floor && !(ch.prefab && defById(defs && defs.terrain, cellTerrain(stage, c[0] as number, c[1] as number)))) ok = false;
        }
        if (ok) return { x, y, w, h };
      }
    }
    return { x: ch.cx, y: ch.cy, w: 1, h: 1 };
  };
  if (f.loot && lootCh) {
    stage.hotspots.push({ id: 'treasure', type: 'loot', label: 'Treasure (' + lootCh.id + ')', rects: [inner(lootCh, 2, 1)], params: { tier: f.loot.tier || 2 }, locked: false });
    if (f.guardian) {
      stage.hotspots.push({ id: 'guardian', type: 'enemy_spawn', label: 'Treasure guardian', rects: [lootCh.bounds], params: Object.assign({ maxCount: 3 }, f.factionId ? { factionId: f.factionId } : {}), locked: false });
    }
  }
  if (f.secondLoot) {
    const pocket = chambers.find((c) => c.kind === 'side' && c !== lootCh);
    if (pocket) stage.hotspots.push({ id: 'hidden_cache', type: 'loot', label: 'Hidden cache (' + pocket.id + ')', rects: [inner(pocket, 1, 1)], params: { tier: f.secondLoot.tier || 1 }, locked: false });
  }
  const enemies = f.enemies || {};
  let pack = 0;
  for (const ch of chambers) {
    if (ch === lootCh || ch === first || ch.kind === 'side') continue;
    if (!rng.chance(typeof enemies.chance === 'number' ? enemies.chance : 0.5)) continue;
    pack++;
    const mc = enemies.maxCount ? rng.int(enemies.maxCount[0], enemies.maxCount[1]) : 1;
    stage.hotspots.push({ id: 'enemy_pack_' + pack, type: 'enemy_spawn', label: 'Lurkers (' + ch.id + ')', rects: [ch.bounds], params: Object.assign({ maxCount: mc }, f.factionId ? { factionId: f.factionId } : {}), locked: false });
  }
  if (f.rest) stage.hotspots.push({ id: 'cave_camp', type: 'safe_rest', label: 'Camp by the mouth', rects: [inner(first, 2, 2)], params: {}, locked: false });
  // clutter along the chamber walls (never cutting a path)
  const cl = sc.clutter || {};
  const mix = Array.isArray(cl.mix) && cl.mix.length ? cl.mix : ['stalagmite', 'rubble'];
  const density = typeof cl.density === 'number' ? cl.density : 0.06;
  const reserved: Loose = {};
  for (const h of stage.hotspots) for (const c of rectListCells(h.rects)) reserved[c[0] + ',' + c[1]] = true;
  for (const c of entranceCells(stage, stage.entrances[0])) for (let k = -3; k <= 3; k++) reserved[(c[0]! + (along ? 0 : k)) + ',' + (c[1]! + (along ? k : 0))] = true;
  const items: Loose[] = [];
  for (const ch of chambers) {
    if (ch.prefab) continue;
    const b = ch.bounds;
    for (const c of rectCells(b.x, b.y, b.x + b.w - 1, b.y + b.h - 1)) {
      const x = c[0] as number;
      const y = c[1] as number;
      if (cellTerrain(stage, x, y) !== T.floor || reserved[x + ',' + y] || cellOverlay(stage, x, y)) continue;
      const nearWall = [[1, 0], [-1, 0], [0, 1], [0, -1]].some((n) => cellTerrain(stage, x + n[0]!, y + n[1]!) === T.wall);
      if (!nearWall || !rng.chance(density * 3)) continue;
      items.push({ x, y, id: rng.pick(mix) });
    }
  }
  const overlayDefs = defs && Array.isArray(defs.overlay) ? defs.overlay : [];
  const softItems = items.filter((it) => { const od = defById(overlayDefs, it.id); return !od || !od.blocksMovement; });
  const hardItems = items.filter((it) => { const od = defById(overlayDefs, it.id); return od && od.blocksMovement; });
  for (const it of softItems.concat(placeWithoutCutting(stage, defs, hardItems))) setCellValue(stage, 'overlay', it.x, it.y, it.id);
  // no random foliage underground; variation may move clutter and hot spots only
  stage.hotspots.push({ id: 'no_random_foliage', type: 'foliage', label: 'No foliage underground', rects: [{ x: 0, y: 0, w: W, h: D }], params: { density: 'none' }, locked: true });
  stage.variation.allow = { terrain: false, overlay: true, height: false, objects: true, hotspots: true, entrances: false, connectors: false };
  stage.lore = [];
  tidyStage(stage);
  return {
    stage,
    report: {
      scenario: sc.id, seed, size: { width: W, depth: D }, tunnels,
      chambers: chambers.map((c) => ({ id: c.id, kind: c.kind, level: c.level, at: [c.cx, c.cy], prefab: c.prefab || null })),
      loot: lootCh ? lootCh.id : null,
    },
  };
}

/**
 * Reference cave generator: builds a cave stage from a cave scenario and a seed (deterministic). Chambers
 * (hand-made prefabs tagged like the scenario's `chamberPrefabTags` when they fit, rough ellipses otherwise)
 * are joined by winding tunnels that slope between chamber levels; a mouth tunnel reaches the overworld
 * edge; loot, guardians, lurkers, a camp and wall clutter follow the scenario's `features`. Retries with
 * derived seeds until the cave validates and every floor cell is reachable from the mouth.
 * Returns `{ stage, report, attempts }`.
 */
export function generateCave(sc: Loose, defs: Loose, seed: unknown, opts?: Loose): Loose {
  const o = opts || {};
  let last: Loose = null;
  for (let attempt = 0; attempt < 16; attempt++) {
    const res = buildCaveOnce(sc, defs, String(seed) + (attempt ? '#' + attempt : ''), o);
    last = res;
    const v = validateStage(res.stage, defs, o.refs);
    const r = stageReachability(res.stage, defs);
    if (v.errors.length === 0 && r.reached === r.walkable) return Object.assign(res, { attempts: attempt + 1, ok: true });
  }
  return Object.assign(last, { attempts: 16, ok: false });
}

/**
 * The stage mirrored left ↔ right (an east–west flip; north and south stay where they are). Cells, objects
 * (facing east ↔ west), hot-spot areas, entrances (east ↔ west sides) and connectors all flip. The world
 * builder may do this only for stages with `canBeMirrored` (default true) — never top ↔ bottom.
 */
export function mirrorStage(stage: Loose): Loose {
  const W = stage.size.width;
  const s = cloneStage(stage);
  const rev = (r: string) => r.split('').reverse().join('');
  s.layers.base = stage.layers.base.map(rev);
  s.layers.overlay = stage.layers.overlay.map(rev);
  s.layers.locks = (stage.layers.locks || []).map(rev);
  s.layers.height = stage.layers.height.map((r: number[]) => r.slice().reverse());
  const face = (f: Loose) => (f === 'east' ? 'west' : f === 'west' ? 'east' : f);
  for (const o of s.objects || []) {
    o.x = W - o.x - o.w;
    if (o.facing) o.facing = face(o.facing);
  }
  for (const h of s.hotspots || []) for (const r of h.rects || []) r.x = W - r.x - r.w;
  for (const e of s.entrances || []) {
    if (e.side === 'interior') {
      if (e.at) e.at = { x: W - 1 - e.at.x, y: e.at.y };
      if (e.facing) e.facing = face(e.facing);
    } else if (e.side === 'north' || e.side === 'south') {
      e.start = W - (e.start || 0) - (e.width || 1);
    } else {
      e.side = face(e.side);
    }
  }
  for (const c of s.connectors || []) {
    if (!c.from || !c.to) continue;
    c.from = { x: W - 1 - c.from.x, y: c.from.y };
    c.to = { x: W - 1 - c.to.x, y: c.to.y };
    // lanes of north–south runs extend +x; after the flip they would extend -x, so shift the base lane
    const width = Math.max(1, Math.round(c.width || 1));
    if (width > 1 && c.from.x === c.to.x) {
      c.from = { x: c.from.x - (width - 1), y: c.from.y };
      c.to = { x: c.to.x - (width - 1), y: c.to.y };
    }
  }
  if (s.cameraTrack && Array.isArray(s.cameraTrack.waypoints)) {
    for (const wp of s.cameraTrack.waypoints) wp.x = W - wp.x;
    if (s.cameraTrack.progressStart) s.cameraTrack.progressStart.x = W - s.cameraTrack.progressStart.x;
    if (s.cameraTrack.progressEnd) s.cameraTrack.progressEnd.x = W - s.cameraTrack.progressEnd.x;
  }
  return s;
}

// ---------------------------------------------------------------------------------------------
// NPC places
// ---------------------------------------------------------------------------------------------

/**
 * The NPC plan of a stage from its `npc_anchor` hot spots. Params: `npcId` (who, optional), `required`
 * (always appears), `chance` (0–100 % when not required, default 100), `group` (anchors sharing a group are
 * alternative places for one NPC — it appears at just one of them) and `weight` (the preference among a
 * group's places). A group is required when any of its places is; otherwise its chance is the highest one.
 * Returns slots `{ id, npcId, label, required, chance, places: [{ id, label, weight, share }] }`.
 */
export function npcPlan(stage: Loose): Loose[] {
  const slots: Loose[] = [];
  const byGroup: Loose = {};
  for (const h of Array.isArray(stage.hotspots) ? stage.hotspots : []) {
    if (!h || h.type !== 'npc_anchor') continue;
    const p = h.params || {};
    const place = { id: h.id, label: h.label || h.id, weight: typeof p.weight === 'number' && p.weight > 0 ? p.weight : 1, share: 0 };
    const required = p.required === true;
    const chance = required ? 100 : typeof p.chance === 'number' ? Math.max(0, Math.min(100, p.chance)) : 100;
    const group = typeof p.group === 'string' && p.group.trim() ? p.group.trim() : null;
    if (group && byGroup[group]) {
      const slot = byGroup[group];
      slot.places.push(place);
      slot.required = slot.required || required;
      slot.chance = slot.required ? 100 : Math.max(slot.chance, chance);
      if (!slot.npcId && p.npcId) slot.npcId = p.npcId;
      if (p.npcId && slot.npcId && p.npcId !== slot.npcId) slot.mixedNpcs = true;
      continue;
    }
    const slot = { id: group || h.id, group, npcId: p.npcId || null, label: group || h.label || h.id, required, chance, places: [place], mixedNpcs: false };
    if (group) byGroup[group] = slot;
    slots.push(slot);
  }
  for (const slot of slots) {
    const total = slot.places.reduce((t: number, q: Loose) => t + q.weight, 0);
    for (const q of slot.places) q.share = Math.round((q.weight / total) * 1000) / 10;
  }
  return slots;
}

/** Reference NPC roll: which slots appear this time and at which place (seeded). */
export function rollNpcs(stage: Loose, seed: unknown): Loose[] {
  const rng = seededRandom('npcs|' + String(seed) + '|' + stage.id);
  const out: Loose[] = [];
  for (const slot of npcPlan(stage)) {
    if (!slot.required && rng.next() * 100 >= slot.chance) continue;
    const total = slot.places.reduce((t: number, q: Loose) => t + q.weight, 0);
    let r = rng.next() * total;
    let place = slot.places[slot.places.length - 1];
    for (const q of slot.places) {
      r -= q.weight;
      if (r < 0) {
        place = q;
        break;
      }
    }
    out.push({ slot: slot.id, npcId: slot.npcId, placeId: place.id });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Variation — reference behaviour of the world builder
// ---------------------------------------------------------------------------------------------

/** Deterministic PRNG (FNV-1a hash of the seed → mulberry32). */
export function seededRandom(seed: unknown): Loose {
  const str = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let a = h || 1;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    chance: (p: number) => next() < p,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (arr: Loose[]) => arr[Math.floor(next() * arr.length)],
    shuffle: (arr: Loose[]) => {
      const out = arr.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const tmp = out[i];
        out[i] = out[j];
        out[j] = tmp;
      }
      return out;
    },
  };
}

/** How strongly the world builder varies a stage (0 = never, 1 = a lot). Default 0.35. */
export function variationStrength(stage: Loose): number {
  const v = stage && stage.variation && typeof stage.variation.strength === 'number' ? stage.variation.strength : 0.35;
  return Math.max(0, Math.min(1, v));
}

/**
 * Reference variation: a seeded variant of a stage, as the world builder may produce it.
 *
 * Rules (all deterministic per seed):
 *  - locked cells keep their terrain, overlay and height; locked elements are kept exactly;
 *  - aspects not ticked in `variation.allow` are never touched;
 *  - terrain:    borders between walkable, non-liquid terrains shift by a cell (walkability never changes);
 *  - height:     cliff edges between solid walkable cells shift by a cell (never on connector, entrance or
 *                object cells);
 *  - overlay:    items move up to 2 cells, thin out or cluster (same level, free cells only);
 *  - objects:    unlocked objects shift up to 2 cells onto level, free, unlocked, solid walkable ground and
 *                may turn;
 *  - hotspots:   unlocked areas shift or grow / shrink by a cell;
 *  - entrances:  optional unlocked entrances may close (one always stays) or slide along their edge;
 *  - connectors: unlocked connectors may swap to another type that is valid for the same landings;
 *  - every change must keep the stage as good as the source: no new errors, no new warnings, and the
 *    reachable area may not shrink by more than 3 % of the walkable cells — otherwise it is dropped.
 * Returns `{ stage, changes: [{ aspect, message, cells }], rejected, seed, strength }`.
 */
export function varyStage(stage: Loose, defs: Loose, seed: unknown, opts?: Loose): Loose {
  const o = opts || {};
  const strength = typeof o.strength === 'number' ? Math.max(0, Math.min(1, o.strength)) : variationStrength(stage);
  const allowSrc = o.allow || (stage.variation && stage.variation.allow) || defaultVariationAllow();
  const allow: Loose = {};
  for (const k of variationAspects()) allow[k] = !!allowSrc[k];
  const refs = o.refs;
  const rng = seededRandom(String(seed) + '|' + stage.id);
  const W = stage.size.width;
  const D = stage.size.depth;
  const maxH = resolveGrid(defs).maxHeight;
  const terrainDefs = defs && Array.isArray(defs.terrain) ? defs.terrain : [];
  let cur = cloneStage(stage);
  const changes: Loose[] = [];
  let rejected = 0;
  if (strength <= 0 || !gridShapeOk(stage)) return { stage: cur, changes, rejected, seed, strength };

  const base = validateStage(stage, defs, refs);
  const baseWarn: Loose = {};
  for (const w of base.warnings) baseWarn[w.message] = true;
  const baseReach = stageReachability(stage, defs);
  const slack = Math.max(2, Math.floor(0.03 * baseReach.walkable));
  const holds = (s: Loose): boolean => {
    const v = validateStage(s, defs, refs);
    if (v.errors.length > base.errors.length) return false;
    for (const w of v.warnings) if (!baseWarn[w.message]) return false;
    return stageReachability(s, defs).reached >= baseReach.reached - slack;
  };
  // Applies edits as one batch; if the batch breaks the stage, splits it to find the edits that are fine.
  const attempt = (edits: Loose[]): Loose[] => {
    if (!edits.length) return [];
    const trial = cloneStage(cur);
    for (const e of edits) e.apply(trial);
    if (holds(trial)) {
      cur = trial;
      return edits;
    }
    if (edits.length === 1) {
      rejected++;
      return [];
    }
    const mid = Math.floor(edits.length / 2);
    const a = attempt(edits.slice(0, mid));
    return a.concat(attempt(edits.slice(mid)));
  };
  const summarize = (aspect: string, accepted: Loose[], what: string) => {
    if (!accepted.length) return;
    const cells: number[][] = [];
    for (const e of accepted) for (const c of e.cells) cells.push(c);
    changes.push({ aspect, message: accepted.length + ' ' + what, cells });
  };
  const lockedCell = (x: number, y: number) => cellLocked(stage, x, y);
  const reservedCells = (s: Loose): Loose => {
    const r: Loose = {};
    for (const c of s.connectors || []) if (c && c.from && c.to) for (const p of connectorCells(c)) r[p[0] + ',' + p[1]] = true;
    for (const e of s.entrances || []) for (const p of entranceCells(s, e)) r[p[0] + ',' + p[1]] = true;
    for (const ob of s.objects || []) for (const p of objectCells(ob)) r[p[0] + ',' + p[1]] = true;
    return r;
  };
  const nbs4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const solidWalk = (id: Loose) => {
    const t = defById(terrainDefs, id);
    return !!t && t.walkable !== false && !t.liquid;
  };

  // ---- entrances: which are open, where along the edge
  if (allow.entrances) {
    for (const e of cur.entrances.slice()) {
      if (!e || e.locked || e.required) continue;
      if (rng.chance(0.35 * strength) && cur.entrances.length > 1) {
        const id = e.id;
        const cells = entranceCells(cur, e);
        const acc = attempt([{ apply: (s: Loose) => { s.entrances = s.entrances.filter((x: Loose) => x.id !== id); }, cells }]);
        if (acc.length) changes.push({ aspect: 'entrances', message: 'entrance ' + id + ' closed', cells });
        continue;
      }
      if (e.side !== 'interior' && rng.chance(0.3 * strength)) {
        const len = e.side === 'north' || e.side === 'south' ? W : D;
        const ns = Math.max(0, Math.min(len - e.width, e.start + (rng.chance(0.5) ? 1 : -1)));
        if (ns === e.start) continue;
        const id = e.id;
        const moved = { ...e, start: ns };
        const acc = attempt([{ apply: (s: Loose) => { const t = s.entrances.find((x: Loose) => x.id === id); if (t) t.start = ns; }, cells: entranceCells(cur, moved) }]);
        if (acc.length) changes.push({ aspect: 'entrances', message: 'entrance ' + id + ' slid to ' + ns, cells: entranceCells(cur, moved) });
      }
    }
  }

  // ---- connectors: swap to another valid type for the same landings
  if (allow.connectors) {
    const types = defs && Array.isArray(defs.connectorTypes) ? defs.connectorTypes : [];
    for (const c of cur.connectors.slice()) {
      if (!c || c.locked || !rng.chance(0.4 * strength)) continue;
      for (const t of rng.shuffle(types)) {
        if (t.id === c.type) continue;
        const probe = { ...c, type: t.id };
        if (connectorProblems(cur, defs, probe).length) continue;
        const id = c.id;
        const from = c.type;
        const acc = attempt([{ apply: (s: Loose) => { const x = s.connectors.find((k: Loose) => k.id === id); if (x) x.type = t.id; }, cells: connectorCells(c) }]);
        if (acc.length) changes.push({ aspect: 'connectors', message: id + ': ' + from + ' → ' + t.id, cells: connectorCells(c) });
        break;
      }
    }
  }

  // ---- objects: shift onto level free ground, maybe turn
  if (allow.objects) {
    for (const ob of cur.objects.slice()) {
      if (!ob || ob.locked) continue;
      const id = ob.id;
      if (rng.chance(0.6 * strength)) {
        const offsets: number[][] = [];
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (dx || dy) offsets.push([dx, dy]);
        const others = cur.objects.filter((x: Loose) => x.id !== id);
        const taken: Loose = {};
        for (const x of others) for (const p of objectCells(x)) taken[p[0] + ',' + p[1]] = true;
        const busy: Loose = {};
        for (const c of cur.connectors || []) if (c && c.from && c.to) for (const p of connectorCells(c)) busy[p[0] + ',' + p[1]] = true;
        for (const e of cur.entrances || []) for (const p of entranceCells(cur, e)) busy[p[0] + ',' + p[1]] = true;
        for (const off of rng.shuffle(offsets)) {
          const nx = ob.x + (off[0] as number);
          const ny = ob.y + (off[1] as number);
          const cells = objectCells({ x: nx, y: ny, w: ob.w, d: ob.d });
          let ok = true;
          let level = -1;
          for (const p of cells) {
            const x = p[0] as number;
            const y = p[1] as number;
            const k = x + ',' + y;
            if (!inBounds(cur, x, y) || !solidWalk(cellTerrain(cur, x, y)) || lockedCell(x, y) || taken[k] || busy[k] || cellOverlay(cur, x, y)) { ok = false; break; }
            const h = cellHeight(cur, x, y);
            if (level < 0) level = h;
            else if (h !== level) { ok = false; break; }
          }
          if (!ok) continue;
          const acc = attempt([{ apply: (s: Loose) => { const t = s.objects.find((k: Loose) => k.id === id); if (t) { t.x = nx; t.y = ny; } }, cells }]);
          if (acc.length) {
            changes.push({ aspect: 'objects', message: objectLabel(defs, ob) + ' moved to ' + nx + ',' + ny, cells });
            break;
          }
        }
      }
      if (rng.chance(0.3 * strength)) {
        const t = cur.objects.find((k: Loose) => k.id === id);
        if (!t) continue;
        const sides = stageSides();
        const i = sides.indexOf(t.facing || 'south');
        const nf = t.w === t.d ? sides[(i + rng.int(1, 3)) % 4] : sides[(i + 2) % 4];
        const acc = attempt([{ apply: (s: Loose) => { const x = s.objects.find((k: Loose) => k.id === id); if (x) x.facing = nf; }, cells: objectCells(t) }]);
        if (acc.length) changes.push({ aspect: 'objects', message: objectLabel(defs, t) + ' now faces ' + nf, cells: objectCells(t) });
      }
    }
  }

  // ---- hot spots: shift / grow / shrink by a cell
  if (allow.hotspots) {
    for (const hs of cur.hotspots.slice()) {
      if (!hs || hs.locked || !Array.isArray(hs.rects)) continue;
      const id = hs.id;
      hs.rects.forEach((r: Loose, ri: number) => {
        if (!rng.chance(0.5 * strength)) return;
        const nr = { x: r.x, y: r.y, w: r.w, h: r.h };
        const op = rng.int(0, 2);
        if (op === 0) {
          nr.x += rng.int(-1, 1);
          nr.y += rng.int(-1, 1);
        } else {
          const d = op === 1 ? 1 : -1;
          const side = rng.int(0, 3);
          if (side === 0) { nr.x -= d; nr.w += d; } else if (side === 1) nr.w += d;
          else if (side === 2) { nr.y -= d; nr.h += d; } else nr.h += d;
        }
        nr.x = Math.max(0, nr.x);
        nr.y = Math.max(0, nr.y);
        nr.w = Math.max(1, Math.min(W - nr.x, nr.w));
        nr.h = Math.max(1, Math.min(D - nr.y, nr.h));
        if (nr.x === r.x && nr.y === r.y && nr.w === r.w && nr.h === r.h) return;
        const cells = rectListCells([nr]);
        const acc = attempt([{ apply: (s: Loose) => { const t = s.hotspots.find((k: Loose) => k.id === id); if (t && t.rects[ri]) t.rects[ri] = nr; }, cells }]);
        if (acc.length) changes.push({ aspect: 'hotspots', message: 'hot spot ' + id + ' area → ' + nr.x + ',' + nr.y + ' ' + nr.w + '×' + nr.h, cells });
      });
    }
  }

  // ---- height: cliff edges shift by a cell
  if (allow.height) {
    const reserved = reservedCells(cur);
    const edits: Loose[] = [];
    for (let y = 0; y < D; y++) {
      for (let x = 0; x < W; x++) {
        if (lockedCell(x, y) || !solidWalk(cellTerrain(cur, x, y)) || reserved[x + ',' + y]) continue;
        const h = cellHeight(cur, x, y);
        const cand: number[] = [];
        for (const n of nbs4) {
          const nx = x + (n[0] as number);
          const ny = y + (n[1] as number);
          if (!inBounds(cur, nx, ny) || !solidWalk(cellTerrain(cur, nx, ny))) continue;
          const nh = cellHeight(cur, nx, ny);
          if (nh !== h) cand.push(nh);
        }
        if (!cand.length || !rng.chance(0.2 * strength)) continue;
        const v = Math.max(0, Math.min(maxH, rng.pick(cand)));
        edits.push({ apply: (s: Loose) => setCellValue(s, 'height', x, y, v), cells: [[x, y]] });
      }
    }
    summarize('height', attempt(edits), 'cliff-edge cell(s) changed height');
  }

  // ---- terrain: borders between walkable terrains shift
  if (allow.terrain) {
    const edits: Loose[] = [];
    for (let y = 0; y < D; y++) {
      for (let x = 0; x < W; x++) {
        if (lockedCell(x, y)) continue;
        const t = cellTerrain(cur, x, y);
        if (!t || !solidWalk(t)) continue;
        const cand: string[] = [];
        for (const n of nbs4) {
          const nt = cellTerrain(cur, x + (n[0] as number), y + (n[1] as number));
          if (nt && nt !== t && solidWalk(nt)) cand.push(nt);
        }
        if (!cand.length || !rng.chance(0.3 * strength)) continue;
        const v = rng.pick(cand);
        edits.push({ apply: (s: Loose) => setCellValue(s, 'base', x, y, v), cells: [[x, y]] });
      }
    }
    summarize('terrain', attempt(edits), 'border cell(s) changed terrain');
  }

  // ---- overlay: move, thin out, cluster
  if (allow.overlay) {
    const reserved = reservedCells(cur);
    const claimed: Loose = {};
    const free = (x: number, y: number, level: number) =>
      inBounds(cur, x, y) && !isVoid(cur, x, y) && !lockedCell(x, y) && !reserved[x + ',' + y] && !claimed[x + ',' + y] &&
      !cellOverlay(cur, x, y) && cellHeight(cur, x, y) === level && solidWalk(cellTerrain(cur, x, y));
    const moves: Loose[] = [];
    const removals: Loose[] = [];
    const growth: Loose[] = [];
    for (let y = 0; y < D; y++) {
      for (let x = 0; x < W; x++) {
        const item = cellOverlay(cur, x, y);
        if (!item || lockedCell(x, y) || reserved[x + ',' + y]) continue;
        claimed[x + ',' + y] = true;
        const level = cellHeight(cur, x, y);
        const r = rng.next();
        if (r < 0.12 * strength) {
          removals.push({ apply: (s: Loose) => setCellValue(s, 'overlay', x, y, null), cells: [[x, y]] });
          continue;
        }
        const near: number[][] = [];
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if ((dx || dy) && free(x + dx, y + dy, level)) near.push([x + dx, y + dy]);
        if (!near.length) continue;
        if (r < 0.47 * strength) {
          const t = rng.pick(near);
          claimed[t[0] + ',' + t[1]] = true;
          moves.push({ apply: (s: Loose) => { setCellValue(s, 'overlay', x, y, null); setCellValue(s, 'overlay', t[0], t[1], item); }, cells: [[x, y], t] });
        } else if (r < 0.57 * strength) {
          const t = rng.pick(near);
          claimed[t[0] + ',' + t[1]] = true;
          growth.push({ apply: (s: Loose) => setCellValue(s, 'overlay', t[0], t[1], item), cells: [t] });
        }
      }
    }
    summarize('overlay', attempt(moves), 'overlay item(s) moved');
    summarize('overlay', attempt(removals), 'overlay item(s) removed');
    summarize('overlay', attempt(growth), 'overlay item(s) added to clusters');
  }

  return { stage: cur, changes, rejected, seed, strength };
}

// ---------------------------------------------------------------------------------------------
// JSON formatting
// ---------------------------------------------------------------------------------------------

/**
 * JSON.stringify with 2-space indent, except number arrays always sit on one line (one grid row per
 * line) and small objects / arrays whose parts fit on one line are inlined (≤ 120 chars).
 */
export function formatStageJson(value: Loose): string {
  // Grid layers (equal-length row strings under these keys) always get one row per line.
  const gridKeys: Loose = { base: true, overlay: true, locks: true };
  const fmt = (v: Loose, indent: string, key: string): string => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    const inner = indent + '  ';
    if (Array.isArray(v)) {
      if (v.length === 0) return '[]';
      const parts = v.map((x: Loose) => fmt(x, inner, ''));
      const allNum = v.every((x: Loose) => typeof x === 'number');
      const rowStrings = !!gridKeys[key] && v.every((x: Loose) => typeof x === 'string');
      const rowArrays = v.every((x: Loose) => Array.isArray(x));
      const inline = '[' + parts.join(', ') + ']';
      if (allNum) return inline;
      if (!rowStrings && !rowArrays && parts.every((p: string) => p.indexOf('\n') < 0) && inline.length + indent.length <= 120) return inline;
      return '[\n' + parts.map((p: string) => inner + p).join(',\n') + '\n' + indent + ']';
    }
    const keys = Object.keys(v).filter((k) => v[k] !== undefined);
    if (keys.length === 0) return '{}';
    const parts = keys.map((k) => JSON.stringify(k) + ': ' + fmt(v[k], inner, k));
    const inline = '{ ' + parts.join(', ') + ' }';
    if (parts.every((p) => p.indexOf('\n') < 0) && inline.length + indent.length <= 120) return inline;
    return '{\n' + parts.map((p) => inner + p).join(',\n') + '\n' + indent + '}';
  };
  return fmt(value, '', '') + '\n';
}

// ---------------------------------------------------------------------------------------------
// Stage-Camera framing guardrails & Multi-Stage Monument composer
// ---------------------------------------------------------------------------------------------

export function stageCameraPresets(): Array<{ id: string; label: string; width: number; depth: number }> {
  return [
    { id: 'pocket', label: 'Pocket Place (18 × 12)', width: 18, depth: 12 },
    { id: 'standard', label: 'Standard Stage (28 × 12)', width: 28, depth: 12 },
    { id: 'wide_diorama', label: 'Wide Diorama (44 × 12)', width: 44, depth: 12 },
    { id: 'grand_crossing', label: 'Grand Crossing (56 × 14)', width: 56, depth: 14 },
  ];
}

export function stageCameraFraming(stage: Loose): Loose {
  const w = stage && stage.size ? Number(stage.size.width) || 0 : 0;
  const d = stage && stage.size ? Number(stage.size.depth) || 0 : 0;
  const minSafeDepth = 10;
  const maxSafeDepth = 14;
  const insetX = Math.min(w * 0.5, 8);
  const panMinX = insetX;
  const panMaxX = Math.max(insetX, w - insetX);
  const warnings: string[] = [];
  if (d > maxSafeDepth) warnings.push('Depth ' + d + ' exceeds stage-camera safe max (' + maxSafeDepth + ' bricks) — may trigger south scroll / pop-in');
  if (w <= d) warnings.push('Stage must be wider than deep (' + w + ' × ' + d + ') for fixed-Z stage camera');
  const northBackdropGaps: Array<{ id: string; start: number; width: number; clearDepth: number }> = [];
  for (const e of Array.isArray(stage && stage.entrances) ? stage.entrances : []) {
    if (e && e.side === 'north') {
      northBackdropGaps.push({ id: e.id || 'north', start: Number(e.start) || 0, width: Math.max(1, Number(e.width) || 2), clearDepth: Math.min(d, 3) });
    }
  }
  return {
    width: w,
    depth: d,
    minSafeDepth,
    maxSafeDepth,
    safeRatio: w > d && d <= maxSafeDepth,
    panMinX,
    panMaxX,
    southForegroundZ: Math.max(0, d - 1.5),
    northBackdropZ: 0,
    northBackdropGaps,
    warnings,
  };
}

export function oppositeSide(side: string): string {
  if (side === 'east') return 'west';
  if (side === 'west') return 'east';
  if (side === 'north') return 'south';
  if (side === 'south') return 'north';
  return side;
}

export function entranceElevation(stageLike: Loose, e: Loose): number {
  if (!stageLike || !e || e.side === 'interior') return 0;
  const cells = entranceCells(stageLike, e);
  if (!cells.length) return 0;
  let sum = 0;
  for (const c of cells) sum += cellHeight(stageLike, c[0] as number, c[1] as number);
  return Math.round(sum / cells.length);
}

export function ensureSubStages(stage: Loose): Loose[] {
  if (!stage) return [];
  if (Array.isArray(stage.subStages) && stage.subStages.length > 0) return stage.subStages;
  stage.subStages = [
    {
      subStageId: 'main',
      label: stage.name || 'Main Screen',
      backdropType: stage.monument && stage.monument.backdropType ? stage.monument.backdropType : undefined,
      size: { width: stage.size.width, depth: stage.size.depth },
      legend: JSON.parse(JSON.stringify(stage.legend)),
      layers: JSON.parse(JSON.stringify(stage.layers)),
      objects: JSON.parse(JSON.stringify(stage.objects || [])),
      hotspots: JSON.parse(JSON.stringify(stage.hotspots || [])),
      entrances: JSON.parse(JSON.stringify(stage.entrances || [])),
      connectors: JSON.parse(JSON.stringify(stage.connectors || [])),
      ...(stage.cameraTrack ? { cameraTrack: JSON.parse(JSON.stringify(stage.cameraTrack)) } : {}),
    },
  ];
  return stage.subStages;
}

export function createSubStage(stage: Loose, defs: Loose, opts: Loose = {}): Loose {
  const list = ensureSubStages(stage);
  const idx = list.length + 1;
  const subStageId = typeof opts.subStageId === 'string' && opts.subStageId.trim() ? opts.subStageId.trim() : 'screen_' + idx;
  const label = typeof opts.label === 'string' && opts.label.trim() ? opts.label.trim() : 'Screen ' + idx;
  const width = Number(opts.width) || Math.max(18, Math.min(32, stage.size.width || 24));
  const depth = Number(opts.depth) || Math.min(14, Math.max(10, stage.size.depth || 12));
  const blank = createStage({ id: subStageId, name: label, width, depth, biomeId: stage.biomeId, fill: opts.fill || 'grass' }, defs);
  const sub = {
    subStageId,
    label,
    ...(opts.backdropType ? { backdropType: opts.backdropType } : {}),
    size: blank.size,
    legend: blank.legend,
    layers: blank.layers,
    objects: [],
    hotspots: [],
    entrances: [],
    connectors: [],
  };
  list.push(sub);
  return sub;
}

export function syncRootToSubStage(stage: Loose, subStageId: string): boolean {
  if (!stage || !Array.isArray(stage.subStages)) return false;
  const sub = stage.subStages.find((s: Loose) => s && s.subStageId === subStageId);
  if (!sub) return false;
  sub.size = { width: stage.size.width, depth: stage.size.depth };
  sub.legend = JSON.parse(JSON.stringify(stage.legend));
  sub.layers = JSON.parse(JSON.stringify(stage.layers));
  sub.objects = JSON.parse(JSON.stringify(stage.objects || []));
  sub.hotspots = JSON.parse(JSON.stringify(stage.hotspots || []));
  sub.entrances = JSON.parse(JSON.stringify(stage.entrances || []));
  sub.connectors = JSON.parse(JSON.stringify(stage.connectors || []));
  if (stage.cameraTrack) sub.cameraTrack = JSON.parse(JSON.stringify(stage.cameraTrack));
  else delete sub.cameraTrack;
  return true;
}

export function loadSubStageIntoRoot(stage: Loose, subStageId: string): boolean {
  if (!stage || !Array.isArray(stage.subStages)) return false;
  const sub = stage.subStages.find((s: Loose) => s && s.subStageId === subStageId);
  if (!sub) return false;
  stage.size = { width: sub.size.width, depth: sub.size.depth };
  stage.legend = JSON.parse(JSON.stringify(sub.legend));
  stage.layers = JSON.parse(JSON.stringify(sub.layers));
  stage.objects = JSON.parse(JSON.stringify(sub.objects || []));
  stage.hotspots = JSON.parse(JSON.stringify(sub.hotspots || []));
  stage.entrances = JSON.parse(JSON.stringify(sub.entrances || []));
  stage.connectors = JSON.parse(JSON.stringify(sub.connectors || []));
  if (sub.cameraTrack) stage.cameraTrack = JSON.parse(JSON.stringify(sub.cameraTrack));
  else delete stage.cameraTrack;
  return true;
}

export function linkedEntranceGhosts(stage: Loose, activeSubStageId: string): Loose[] {
  if (!stage || !Array.isArray(stage.subStages) || !activeSubStageId) return [];
  const activeSub = stage.subStages.find((s: Loose) => s && s.subStageId === activeSubStageId);
  if (!activeSub) return [];
  const out: Loose[] = [];
  for (const src of stage.subStages) {
    if (!src || src.subStageId === activeSubStageId) continue;
    for (const e of Array.isArray(src.entrances) ? src.entrances : []) {
      if (!e || e.kind !== 'internal' || e.targetSubStageId !== activeSubStageId || e.side === 'interior') continue;
      const expectedSide = oppositeSide(e.side);
      const level = entranceElevation(src, e);
      const target = (activeSub.entrances || []).find((te: Loose) => te && te.id === e.targetEntranceId);
      const issues: string[] = [];
      if (!target) {
        issues.push('missing matching entrance "' + (e.targetEntranceId || '?') + '" on ' + expectedSide + ' edge');
      } else {
        if (target.side !== expectedSide) issues.push('side mismatch (expected ' + expectedSide + ', got ' + target.side + ')');
        if (Number(target.start) !== Number(e.start)) issues.push('position mismatch (expected start ' + e.start + ', got ' + target.start + ')');
        if (Number(target.width) !== Number(e.width)) issues.push('width mismatch (expected ' + e.width + ', got ' + target.width + ')');
        const tLevel = entranceElevation(activeSub, target);
        if (tLevel !== level) issues.push('elevation mismatch (expected level ' + level + ', got ' + tLevel + ')');
      }
      out.push({
        sourceSubStageId: src.subStageId,
        sourceLabel: src.label || src.subStageId,
        sourceEntranceId: e.id,
        side: expectedSide,
        start: Number(e.start) || 0,
        width: Math.max(1, Number(e.width) || 2),
        level,
        targetEntranceId: e.targetEntranceId || '',
        aligned: issues.length === 0,
        issues,
      });
    }
  }
  return out;
}

export function snapEntranceToMatch(stage: Loose, subStageId: string, entranceId: string): { ok: boolean; message: string } {
  if (!stage || !Array.isArray(stage.subStages)) return { ok: false, message: 'Stage has no sub-stages' };
  const sub = stage.subStages.find((s: Loose) => s && s.subStageId === subStageId);
  if (!sub) return { ok: false, message: 'Sub-stage not found' };
  const target = (sub.entrances || []).find((e: Loose) => e && e.id === entranceId);
  if (!target) return { ok: false, message: 'Entrance not found' };

  // Find source internal entrance pointing to this entrance, OR target's own outgoing link
  let peerSub: Loose = null;
  let peerEnt: Loose = null;
  if (target.kind === 'internal' && target.targetSubStageId && target.targetEntranceId) {
    peerSub = stage.subStages.find((s: Loose) => s && s.subStageId === target.targetSubStageId);
    peerEnt = peerSub ? (peerSub.entrances || []).find((e: Loose) => e && e.id === target.targetEntranceId) : null;
  }
  if (!peerEnt) {
    for (const src of stage.subStages) {
      if (!src || src.subStageId === subStageId) continue;
      const found = (src.entrances || []).find((e: Loose) => e && e.kind === 'internal' && e.targetSubStageId === subStageId && e.targetEntranceId === entranceId);
      if (found) { peerSub = src; peerEnt = found; break; }
    }
  }
  if (!peerSub || !peerEnt || peerEnt.side === 'interior') return { ok: false, message: 'No linked peer entrance found' };

  const expectedSide = oppositeSide(peerEnt.side);
  const maxSpan = expectedSide === 'north' || expectedSide === 'south' ? sub.size.width : sub.size.depth;
  const w = Math.max(1, Math.min(maxSpan, Number(peerEnt.width) || 2));
  const start = Math.max(0, Math.min(maxSpan - w, Number(peerEnt.start) || 0));
  const level = entranceElevation(peerSub, peerEnt);

  target.side = expectedSide;
  target.start = start;
  target.width = w;
  target.kind = 'internal';
  target.targetSubStageId = peerSub.subStageId;
  target.targetEntranceId = peerEnt.id;

  // Align Lego brick elevation along the connected edge cells
  for (const c of entranceCells(sub, target)) {
    const cx = c[0] as number;
    const cy = c[1] as number;
    if (inBounds(sub, cx, cy) && !isVoid(sub, cx, cy)) {
      sub.layers.height[cy][cx] = level;
    }
  }
  return { ok: true, message: 'Snapped ' + entranceId + ' to ' + peerSub.subStageId + '.' + peerEnt.id + ' (' + expectedSide + ' start ' + start + ', width ' + w + ', level ' + level + ')' };
}

export function validateMultiStageLinks(stage: Loose): StageIssue[] {
  const issues: StageIssue[] = [];
  if (!stage || !Array.isArray(stage.subStages) || !stage.subStages.length) return issues;
  const byId: Loose = {};
  for (const ss of stage.subStages) if (ss && ss.subStageId) byId[ss.subStageId] = ss;
  let externalCount = 0;

  for (let si = 0; si < stage.subStages.length; si++) {
    const ss = stage.subStages[si];
    const sp = 'subStages[' + si + '](' + ss.subStageId + ')';
    for (let ei = 0; ei < (ss.entrances || []).length; ei++) {
      const e = ss.entrances[ei];
      if (!e) continue;
      if (e.kind !== 'internal') { externalCount++; continue; }
      const ep = sp + '.entrances[' + ei + ']';
      const targetSub = byId[e.targetSubStageId];
      if (!targetSub) {
        issues.push({ path: ep, severity: 'error', message: 'internal link target sub-stage "' + (e.targetSubStageId || '') + '" does not exist' });
        continue;
      }
      const targetEnt = (targetSub.entrances || []).find((te: Loose) => te && te.id === e.targetEntranceId);
      if (!targetEnt) {
        issues.push({ path: ep, severity: 'error', message: 'internal link target entrance "' + (e.targetEntranceId || '') + '" missing in "' + e.targetSubStageId + '"' });
        continue;
      }
      const expSide = oppositeSide(e.side);
      if (targetEnt.side !== expSide) {
        issues.push({ path: ep, severity: 'error', message: 'entrance "' + e.id + '" (' + e.side + ') links to "' + targetEnt.id + '" on ' + targetEnt.side + ' (expected ' + expSide + ')' });
      }
      if (Number(targetEnt.start) !== Number(e.start) || Number(targetEnt.width) !== Number(e.width)) {
        issues.push({ path: ep, severity: 'warning', message: 'misaligned link "' + ss.subStageId + '.' + e.id + '" ↔ "' + targetSub.subStageId + '.' + targetEnt.id + '" (start/width mismatch)' });
      }
      const srcLvl = entranceElevation(ss, e);
      const dstLvl = entranceElevation(targetSub, targetEnt);
      if (srcLvl !== dstLvl) {
        issues.push({ path: ep, severity: 'warning', message: 'elevation mismatch "' + ss.subStageId + '.' + e.id + '" (L' + srcLvl + ') ↔ "' + targetSub.subStageId + '.' + targetEnt.id + '" (L' + dstLvl + ')' });
      }
    }
  }
  if (externalCount === 0) {
    issues.push({ path: 'subStages', severity: 'error', message: 'multi-stage area needs at least one external entrance connecting to the overworld' });
  }
  return issues;
}

export function summarizeMultiStageExport(stage: Loose): { internalLinks: Loose[]; externalEntrances: Loose[] } {
  const internalLinks: Loose[] = [];
  const externalEntrances: Loose[] = [];
  if (!stage || !Array.isArray(stage.subStages)) return { internalLinks, externalEntrances };
  const byId: Loose = {};
  for (const ss of stage.subStages) if (ss && (ss.subStageId || ss.id)) byId[ss.subStageId || ss.id] = ss;
  const seenPairs = new Set<string>();
  for (const ss of stage.subStages) {
    const ssId = ss.subStageId || ss.id;
    for (const e of Array.isArray(ss.entrances) ? ss.entrances : []) {
      if (!e) continue;
      if (e.kind === 'internal') {
        const targetId = e.targetSubStageId || '';
        const targetEntId = e.targetEntranceId || '';
        const aKey = ssId + ':' + e.id;
        const bKey = targetId + ':' + targetEntId;
        const pairKey = aKey < bKey ? aKey + '|' + bKey : bKey + '|' + aKey;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);
        const targetSub = byId[targetId];
        const targetEnt = targetSub ? (targetSub.entrances || []).find((te: Loose) => te && te.id === targetEntId) : null;
        const aligned = !!(
          targetEnt &&
          targetEnt.side === oppositeSide(e.side) &&
          Number(targetEnt.start) === Number(e.start) &&
          Number(targetEnt.width) === Number(e.width) &&
          entranceElevation(ss, e) === entranceElevation(targetSub, targetEnt)
        );
        internalLinks.push({
          fromSubStageId: ssId,
          fromEntranceId: e.id,
          fromSide: e.side,
          toSubStageId: targetId,
          toEntranceId: targetEntId,
          toSide: targetEnt ? targetEnt.side : oppositeSide(e.side),
          aligned,
        });
      } else {
        externalEntrances.push({
          subStageId: ssId,
          entranceId: e.id,
          side: e.side,
          start: e.start,
          width: e.width,
          required: !!e.required,
        });
      }
    }
  }
  return { internalLinks, externalEntrances };
}

export function buildStageMiniMap(stage: Loose): { rooms: Loose[]; edges: Loose[] } {
  const subs: Loose[] = Array.isArray(stage && stage.subStages) && stage.subStages.length > 0
    ? stage.subStages
    : [{
        id: (stage && stage.id) || 'main',
        subStageId: (stage && stage.id) || 'main',
        label: (stage && stage.name) || 'Main',
        size: (stage && stage.size) || { width: 24, depth: 12 },
        objects: (stage && stage.objects) || [],
        hotspots: (stage && stage.hotspots) || [],
        entrances: (stage && stage.entrances) || [],
      }];

  const existingRooms: Loose = {};
  if (stage && stage.miniMap && Array.isArray(stage.miniMap.rooms)) {
    for (const r of stage.miniMap.rooms) if (r && r.subStageId) existingRooms[r.subStageId] = r;
  }

  const linkSummary = Array.isArray(stage && stage.subStages) && stage.subStages.length > 0
    ? summarizeMultiStageExport(stage)
    : { internalLinks: [], externalEntrances: [] };
  const edges = linkSummary.internalLinks.map((l: Loose) => ({
    fromSubStageId: l.fromSubStageId,
    toSubStageId: l.toSubStageId,
    fromSide: l.fromSide,
    toSide: l.toSide,
  }));

  // BFS layout starting at subStages[0] -> (0, 0)
  const delta = (side: string): [number, number] =>
    side === 'north' ? [0, -1] : side === 'south' ? [0, 1] : side === 'east' ? [1, 0] : side === 'west' ? [-1, 0] : [1, 0];
  const coords: Record<string, [number, number]> = {};
  const firstId = subs[0].subStageId || subs[0].id || 'main';
  coords[firstId] = [0, 0];
  const queue: string[] = [firstId];
  while (queue.length) {
    const cur = queue.shift()!;
    const [cx, cy] = coords[cur];
    for (const ed of edges) {
      if (ed.fromSubStageId === cur && coords[ed.toSubStageId] === undefined) {
        const [dx, dy] = delta(ed.fromSide);
        coords[ed.toSubStageId] = [cx + dx, cy + dy];
        queue.push(ed.toSubStageId);
      } else if (ed.toSubStageId === cur && coords[ed.fromSubStageId] === undefined) {
        const [dx, dy] = delta(ed.toSide);
        coords[ed.fromSubStageId] = [cx + dx, cy + dy];
        queue.push(ed.fromSubStageId);
      }
    }
  }
  let nextUnplacedX = 0;
  for (const ss of subs) {
    const id = ss.subStageId || ss.id || 'main';
    if (coords[id] === undefined) {
      coords[id] = [nextUnplacedX++, 1];
    }
  }
  let minX = Infinity;
  let minY = Infinity;
  for (const id of Object.keys(coords)) {
    if (coords[id][0] < minX) minX = coords[id][0];
    if (coords[id][1] < minY) minY = coords[id][1];
  }

  const pickIcon = (ss: Loose, isEntry: boolean, hasSpecial: boolean): string => {
    const s = ((ss.subStageId || ss.id || '') + ' ' + (ss.label || '')).toLowerCase();
    if (s.includes('sanctum') || s.includes('heart') || s.includes('falls') || s.includes('rim')) return 'landmark';
    if (s.includes('bridge')) return 'bridge';
    if (s.includes('harbor') || s.includes('pier') || s.includes('quay')) return 'harbor';
    if (s.includes('orchard')) return 'orchard';
    if (hasSpecial) return 'landmark';
    return isEntry ? 'entry' : 'room';
  };

  const rooms = subs.map((ss: Loose, idx: number) => {
    const id = ss.subStageId || ss.id || 'sub_' + (idx + 1);
    const W = Math.max(1, Number(ss.size && ss.size.width) || 24);
    const D = Math.max(1, Number(ss.size && ss.size.depth) || 12);
    const pois: Loose[] = [];
    for (const o of Array.isArray(ss.objects) ? ss.objects : []) {
      if (o && o.type === 'special') {
        pois.push({
          id: o.id || o.key || 'special',
          label: o.label || o.key || 'Landmark',
          kind: 'special',
          normX: Math.round(((Number(o.x) + (Number(o.w) || 1) * 0.5) / W) * 100) / 100,
          normZ: Math.round(((Number(o.y) + (Number(o.d) || 1) * 0.5) / D) * 100) / 100,
        });
      }
    }
    for (const hs of Array.isArray(ss.hotspots) ? ss.hotspots : []) {
      if (hs && hs.type === 'npc' && Array.isArray(hs.rects) && hs.rects[0]) {
        const r = hs.rects[0];
        pois.push({
          id: hs.id || 'npc',
          label: hs.label || (hs.params && hs.params.npcId) || 'NPC',
          kind: 'npc',
          normX: Math.round(((Number(r.x) + (Number(r.w) || 1) * 0.5) / W) * 100) / 100,
          normZ: Math.round(((Number(r.y) + (Number(r.h) || 1) * 0.5) / D) * 100) / 100,
        });
      }
    }
    const exits = (Array.isArray(ss.entrances) ? ss.entrances : [])
      .filter((e: Loose) => e && e.kind !== 'internal')
      .map((e: Loose) => ({ entranceId: e.id, side: e.side }));
    const prev = existingRooms[id];
    const gx = prev && Number.isFinite(prev.gridX) ? Number(prev.gridX) : coords[id][0] - minX;
    const gy = prev && Number.isFinite(prev.gridY) ? Number(prev.gridY) : coords[id][1] - minY;
    const icon = prev && typeof prev.icon === 'string' && prev.icon ? prev.icon : pickIcon(ss, idx === 0, pois.some((p) => p.kind === 'special'));
    return {
      subStageId: id,
      label: ss.label || ss.name || id,
      gridX: gx,
      gridY: gy,
      width: W,
      depth: D,
      isEntry: idx === 0,
      icon,
      pois,
      exits,
    };
  });

  return { rooms, edges };
}

// ---------------------------------------------------------------------------------------------
// Browser shipping
// ---------------------------------------------------------------------------------------------

export const STAGE_MODEL_FUNCTIONS = [
  stageGridDefaults, resolveGrid, resolveTraversal, isSlug, stageSides, stageAnchors, variationAspects, defaultVariationAllow,
  defById, specialDef, objectDef, objectBlocks, objectLabel, nextId, cloneStage,
  inBounds, layerChar, cellTerrain, isVoid, cellOverlay, cellHeight, cellLocked, legendCharPool, ensureLegendChar, setCellValue,
  paintCells, adjustHeights, rectCells, brushCells, floodFillCells,
  clampSize, createStage, gridShapeOk, normalizeStage, tidyStage, anchorOffset, resizeStage,
  objectCells, rectListCells, rectContains, entranceCells, edgeSideOf, connectorLine, connectorLanes, cellsBetween, connectorCells,
  autoFillConnectorHeights, walkGrid, canStep, connectorLinks, reachableFrom, stageReachability, deriveRegions, connectorProblems,
  refIds, checkParam, validateStage, connectorStyles, overlayGlyphs, validateDefinitions, stageFromMonument, stageSummary, buildStageExport, formatStageJson,
  seededRandom, variationStrength, varyStage, catalogueUsage, resolveFoliage, foliageLevels, foliageMap, foliagePreview, mirrorStage,
  cellHash, foliageMarks, npcPlan, rollNpcs, stageKinds, placeWithoutCutting, meanderPath, carveTunnel, defsTerrainOf,
  validateCaveScenario, buildCaveOnce, generateCave,
  entranceRoles, entranceRole, conditionProblems, stageFlags,
  stackAt, stackElement, moveStackItem, resizeHandles, itemBox, resizeStackItem, coverWholeStage, idStem, extractRegion, rotateClip, pasteClip, clearRegion, validatePrefab,
  monumentArchetypes, monumentBackdrops, scenarioKinds, monumentDefaults, monumentFromRecord, monumentDerived, monumentRecord, monumentDiff,
  stageCameraPresets, stageCameraFraming, oppositeSide, entranceElevation, ensureSubStages, createSubStage, syncRootToSubStage, loadSubStageIntoRoot, linkedEntranceGhosts, snapEntranceToMatch, validateMultiStageLinks, summarizeMultiStageExport, buildStageMiniMap,
] as const;

/** Browser source for STAGE_MODEL_FUNCTIONS (types are already stripped at runtime). */
export function stageModelSource(): string {
  return STAGE_MODEL_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
