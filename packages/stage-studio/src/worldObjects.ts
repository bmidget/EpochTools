import { circlePoly, limbPoly, leafPoly, starPoly, cuteFace, type CardDesign, type CardPart } from './cardboardShapes.ts';
import { extrudeProfile, faceBasis, faceBounds, planeRect, patternLines, polygonArea, pyramidFaces, type SetFace, type SetPart } from './setPieces.ts';
import { createRng, hashSeed, isHexColor, mixColor, valueNoise1 } from './stageEngine.ts';

/**
 * World Objects maker — engine (pure, deterministic, DOM-free).
 *
 * A *world object* is the visual for a catalogue key (Stage Creator objects / overlay / special
 * objects, connectors, prefabs, epoch landmarks): crates, fences, signposts, campfires, the Elder
 * Bough, the Harbor Ship… Definitions live in `world-objects.json` (see shared/src/schemas.ts →
 * WorldObjectDefinition and packages/stage-studio/WORLD_OBJECTS_PLAN.md).
 *
 * Art comes from one of three places: a procedural generator (below), an imported image or an AI
 * image (both stored as sprites). Generators build either
 *  - **folded** cardboard: 3D faces (the same `SetPart` format as the set pieces), or
 *  - **standee** cardboard: a flat die-cut design (the same `CardDesign` format as the foliage).
 *
 * Scale: 1 Stage Creator brick = 1 world unit (Mortimer ≈ 2.4). The world is cartoony, so props
 * are chunky: a crate is a full brick, a lantern post is taller than a person.
 *
 * Shipped to the browser with the stage engine (same rules: plain function declarations, no
 * module state, only call shipped functions or built-ins).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;
type V3 = [number, number, number];
type P2 = [number, number];

export interface WorldObjectIssue {
  path: string;
  message: string;
  severity: 'error' | 'warning' | 'info';
}

export interface WorldObjectLight {
  x: number;
  y: number;
  z: number;
  color: string;
  /** World units. */
  radius: number;
  /** 0…2. */
  amount: number;
  flicker?: number;
}

export interface WorldObjectFolded {
  form: 'folded';
  parts: SetPart[];
  lights: WorldObjectLight[];
  bounds: { w: number; d: number; h: number };
  /** Animated effects (see worldObjectFxFrame), in object space. */
  fx?: Loose[];
}

export interface WorldObjectStandee {
  form: 'standee';
  design: CardDesign & { palette: Loose; tint: string; kind: string };
  /** World height of the card (1 card unit). */
  height: number;
  width: number;
  /** Wind / cursor bend (0 = rigid) and the crease height (fraction of the card). */
  flex: number;
  trunk: number;
  lights: WorldObjectLight[];
  bounds: { w: number; d: number; h: number };
  fx?: Loose[];
}

export interface WorldObjectSpriteArt {
  form: 'sprite';
  sprite: string;
  lights: WorldObjectLight[];
  bounds: { w: number; d: number; h: number };
}

export interface WorldObjectHidden {
  form: 'hidden';
  lights: WorldObjectLight[];
  bounds: { w: number; d: number; h: number };
}

export type WorldObjectBuild = WorldObjectFolded | WorldObjectStandee | WorldObjectSpriteArt | WorldObjectHidden;

// ---------------------------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------------------------

export function worldObjectCategories(): string[] {
  return ['container', 'fence', 'light', 'marker', 'clutter', 'furniture', 'structure', 'mechanism', 'landmark'];
}

export function worldObjectScopes(): string[] {
  return ['generic', 'monument', 'town_monument', 'epoch_landmark', 'puzzle'];
}

export function worldObjectLinkCatalogues(): string[] {
  return ['objects', 'overlay', 'specialObjects', 'townBuildings', 'connectorTypes', 'hotspotTypes', 'prefabs', 'landmarks'];
}

/** The epochs every production object needs art for (look or swap). */
export function worldObjectEpochs(): string[] {
  return ['stone_age', 'fantasy', 'sci_fi'];
}

/** Base paint per material: main / dark / light (+ a default accent). */
export function worldObjectMaterials(): Record<string, { main: string; dark: string; light: string; accent: string }> {
  return {
    wood: { main: '#B5835A', dark: '#7A5234', light: '#D9B38C', accent: '#6E4A2E' },
    darkwood: { main: '#7A5234', dark: '#4E331F', light: '#A77B52', accent: '#C9A24D' },
    driftwood: { main: '#B9A58C', dark: '#857360', light: '#DDD0BD', accent: '#6F7F86' },
    planks: { main: '#C08D5E', dark: '#8A5E3A', light: '#E2BC8E', accent: '#5E4030' },
    log: { main: '#8A6242', dark: '#5B3F28', light: '#C79A6B', accent: '#E8C99A' },
    stone: { main: '#A9A59C', dark: '#77736B', light: '#D2CEC5', accent: '#6F9A4A' },
    mossystone: { main: '#9AA08E', dark: '#6B725F', light: '#C5CBB5', accent: '#5E8A3C' },
    sandstone: { main: '#D2A46B', dark: '#9E7143', light: '#EDCB98', accent: '#B9774A' },
    basalt: { main: '#55545E', dark: '#34333B', light: '#7B7A86', accent: '#FF7A2A' },
    metal: { main: '#8E99A6', dark: '#5B6470', light: '#C8D0D9', accent: '#3EF2FF' },
    iron: { main: '#53535C', dark: '#2E2E35', light: '#7F808B', accent: '#B9B2A3' },
    brass: { main: '#C9A24D', dark: '#8C6A27', light: '#EBD08A', accent: '#6E4A2E' },
    bone: { main: '#E6D9BC', dark: '#B3A27F', light: '#FBF3E0', accent: '#B86A3A' },
    wicker: { main: '#CFA463', dark: '#977036', light: '#EACB92', accent: '#8A5A2E' },
    straw: { main: '#E2C165', dark: '#B38F34', light: '#F6E2A0', accent: '#8A5A2E' },
    cloth: { main: '#D8C6A0', dark: '#A6936C', light: '#F1E6CC', accent: '#B5483A' },
    hide: { main: '#B88A5E', dark: '#845E3A', light: '#DDB889', accent: '#6E4A2E' },
    canvas: { main: '#E4D9BE', dark: '#B5A886', light: '#F7F0DD', accent: '#C8553D' },
    clay: { main: '#C27C54', dark: '#8E5236', light: '#E3A37B', accent: '#F2E3C4' },
    crystal: { main: '#A98CF5', dark: '#6F55C2', light: '#DCD0FF', accent: '#FFFFFF' },
    ice: { main: '#BFE6F5', dark: '#7FB8D6', light: '#F0FBFF', accent: '#FFFFFF' },
    frostglass: { main: '#CFE8F2', dark: '#8DBBD0', light: '#F4FCFF', accent: '#7FD8FF' },
    leaf: { main: '#5E9A4A', dark: '#3E6E32', light: '#8CC46C', accent: '#F2DC88' },
    water: { main: '#6FB8E0', dark: '#3F86B3', light: '#D6F1FF', accent: '#FFFFFF' },
    earth: { main: '#946F4A', dark: '#6A4C30', light: '#B8936A', accent: '#C9A24D' },
    paint_red: { main: '#C8553D', dark: '#8E3526', light: '#E88A6E', accent: '#F2DC88' },
    paint_blue: { main: '#4F7CAC', dark: '#345778', light: '#86AEDB', accent: '#F2DC88' },
    ember: { main: '#5A3A32', dark: '#35211C', light: '#7D5349', accent: '#FF7A2A' },
  };
}

/** Default accent glow colours by style keyword (used when a palette has no `glow`). */
export function worldObjectGlow(style: string): string {
  const s = String(style || '');
  if (/holo|glow|laser|cargo|relay|beacon|pod|skiff|drone|catwalk|spire|circuit|lockbox|pump/.test(s)) return '#5FF2FF';
  if (/frost|ice|crystal|fairy/.test(s)) return '#BFF4FF';
  if (/rune|gold|shrine/.test(s)) return '#FFD873';
  return '#FFB347';
}

/**
 * The paint of one resolved object: the material's base colours, then the definition's palette,
 * then the epoch variant's palette. Missing dark / light / trim are derived from main.
 */
export function worldObjectPalette(material: string, overrides: Loose, style: string): Loose {
  const mats = worldObjectMaterials();
  const m: Loose = mats[material] || mats['wood'];
  const o: Loose = overrides && typeof overrides === 'object' ? overrides : {};
  function pick(k: string, fallback: string): string {
    return isHexColor(o[k]) ? String(o[k]) : fallback;
  }
  const main = pick('main', m.main);
  const dark = pick('dark', isHexColor(o.main) ? mixColor(main, '#000000', 0.32) : m.dark);
  const light = pick('light', isHexColor(o.main) ? mixColor(main, '#FFFFFF', 0.32) : m.light);
  const accent = pick('accent', m.accent);
  const trim = pick('trim', mixColor(dark, '#000000', 0.25));
  const glow = pick('glow', worldObjectGlow(style));
  return { main, dark, light, accent, trim, glow };
}

/** Standee paint (card roles) from a world-object palette plus a secondary material. */
export function worldObjectCardPalette(pal: Loose, secondary: string): Loose {
  const mats = worldObjectMaterials();
  const s: Loose = mats[secondary] || mats['darkwood'];
  return {
    main: pal.main, dark: pal.dark, light: pal.light,
    trunk: s.main, trunkDark: s.dark,
    accent: pal.accent, center: pal.trim, trim: pal.trim, glow: pal.glow,
    white: '#FFFFFF', blush: '#FF8FB1', accentGlow: false,
  };
}

// ---------------------------------------------------------------------------------------------
// Resolution: definition + epoch + state → what to build
// ---------------------------------------------------------------------------------------------

/** The states of an object (always at least `default`). */
export function worldObjectStates(def: Loose): Loose[] {
  const list = def && Array.isArray(def.states) ? def.states.filter((s: Loose) => s && typeof s.id === 'string' && s.id) : [];
  return list.length ? list : [{ id: 'default' }];
}

/**
 * What an object looks like in `epochId` / `stateId`:
 *  - `mode` 'swap' when the epoch has its own art, else 'look' (base art + the epoch look);
 *  - the source, merged generator params (generator defaults ← source ← state), palette, label;
 *  - `hidden` when the state says the object is not there.
 */
export function resolveWorldObject(def: Loose, epochId: string, stateId?: string): Loose {
  const d: Loose = def || {};
  const variant: Loose = d.epochs && typeof d.epochs === 'object' ? d.epochs[epochId] : undefined;
  const swap = !!(variant && variant.mode === 'swap' && variant.source && typeof variant.source === 'object');
  const states = worldObjectStates(d);
  let state: Loose = states[0];
  for (const s of states) if (s.id === stateId) state = s;
  // a state may bring its own art (a boulder that becomes a geyser); it wins over the epoch's
  const stateArt = !!(state.source && typeof state.source === 'object');
  const source: Loose = stateArt ? state.source : swap ? variant.source : d.source || {};
  const palette: Loose = Object.assign({}, d.palette || {}, (variant && variant.palette) || {});
  const params: Loose = {};
  let generator = '';
  let sprite = '';
  if (source.type === 'procedural') {
    generator = String(source.generator || '');
    Object.assign(params, worldObjectGeneratorDefaults(generator), source.params || {}, stateArt ? {} : state.params || {});
  } else if (source.type === 'sprite') {
    sprite = String((source.states && source.states[state.id]) || source.sprite || '');
  }
  const size: Loose = d.size && typeof d.size === 'object' ? d.size : {};
  return {
    id: String(d.id || ''),
    epoch: epochId,
    mode: swap || stateArt ? 'swap' : 'look',
    label: String((variant && variant.label) || d.label || d.id || ''),
    sourceType: source.type === 'sprite' ? 'sprite' : source.type === 'procedural' ? 'procedural' : 'none',
    source,
    generator,
    params,
    sprite,
    palette,
    state,
    stateId: String(state.id),
    hidden: !!state.hidden,
    seed: String(source.seed || d.id || 'object'),
    size: { w: Math.max(0.05, Number(size.w) || 1), d: Math.max(0.05, Number(size.d) || 1), h: Math.max(0.05, Number(size.h) || 1) },
    motion: Object.assign({ sway: 0, flicker: 0, bob: 0 }, d.motion || {}),
    emission: d.emission && isHexColor(d.emission.color) ? { color: String(d.emission.color), amount: Math.max(0, Number(d.emission.amount) || 0) } : null,
    anchor: Array.isArray(d.anchor) && d.anchor.length === 2 ? [Number(d.anchor[0]), Number(d.anchor[1])] : [0.5, 1],
  };
}

/**
 * Builds the art for a definition in an epoch / state. Procedural sources run their generator;
 * sprite sources return the sprite path (the renderer loads it); hidden states build nothing.
 */
export function buildWorldObject(def: Loose, epochId: string, stateId?: string): WorldObjectBuild {
  const r = resolveWorldObject(def, epochId, stateId);
  const size = r.size;
  if (r.hidden) return { form: 'hidden', lights: [], bounds: { w: 0, d: 0, h: 0 } };
  if (r.sourceType === 'sprite') {
    return { form: 'sprite', sprite: r.sprite, lights: woEmissionLights(r, size.h * 0.7), bounds: { w: size.w, d: size.d, h: size.h } };
  }
  if (r.sourceType !== 'procedural') return { form: 'hidden', lights: [], bounds: { w: 0, d: 0, h: 0 } };
  const built = runWorldObjectGenerator(r.generator, r.params, size, r.palette, r.seed + '|' + r.epoch + '|' + r.stateId);
  if (!built) return { form: 'hidden', lights: [], bounds: { w: 0, d: 0, h: 0 } };
  if (r.emission && r.emission.amount > 0 && !built.lights.length) built.lights = woEmissionLights(r, built.bounds.h * 0.7);
  return built;
}

/** A single light at `y` for definitions with an `emission` but no generator lights. */
export function woEmissionLights(r: Loose, y: number): WorldObjectLight[] {
  if (!r.emission || !(r.emission.amount > 0)) return [];
  return [{ x: 0, y, z: 0, color: r.emission.color, radius: Math.max(1.5, r.size.h * 1.2), amount: r.emission.amount, flicker: r.motion.flicker || 0 }];
}

// ---------------------------------------------------------------------------------------------
// Folded geometry helpers (world units; objects stand on y = 0, centred on x = 0, z = 0)
// ---------------------------------------------------------------------------------------------

/** Axis-aligned box from (x0, y0, z0) to (x1, y1, z1); the top gets `topMat` / `topColor`. */
export function woBox(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, mat: string, color: string, topMat?: string, topColor?: string): SetFace[] {
  return extrudeProfile([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], 'z', z0, z1, { front: mat, side: mat, top: topMat || mat, color, topColor: topColor || color });
}

/**
 * Surface of revolution around the vertical axis through (cx, cz). `profile` runs bottom → top
 * as [radius, y] pairs along the outer surface (it may turn inwards and down for rims and bowls).
 * `segs` sides; `rot` turns the first side; `sz` squashes depth (1 = round). A cap closes the top
 * when the profile ends away from the axis.
 */
export function woLathe(profile: P2[], segs: number, cx: number, cz: number, mat: string, color: string, opts?: Loose): SetFace[] {
  const o: Loose = opts || {};
  const n = Math.max(3, Math.round(segs));
  const rot = Number(o.rot) || 0;
  const sz = typeof o.sz === 'number' ? o.sz : 1;
  const faces: SetFace[] = [];
  function pt(a: number, r: number, y: number): V3 {
    return [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r * sz];
  }
  for (let k = 0; k < profile.length - 1; k++) {
    const p = profile[k] as P2;
    const q = profile[k + 1] as P2;
    const dr = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(dr, dy);
    if (len < 1e-9) continue;
    const nr = dy / len;
    const ny = -dr / len;
    if (ny < -0.95 && !o.bottoms) continue;
    for (let i = 0; i < n; i++) {
      const a0 = rot + (i / n) * Math.PI * 2;
      const a1 = rot + ((i + 1) / n) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const pts: V3[] = [pt(a0, p[0], p[1]), pt(a1, p[0], p[1]), pt(a1, q[0], q[1]), pt(a0, q[0], q[1])];
      const clean: V3[] = [];
      for (const c of pts) {
        const last = clean[clean.length - 1];
        if (!last || Math.abs(last[0] - c[0]) + Math.abs(last[1] - c[1]) + Math.abs(last[2] - c[2]) > 1e-9) clean.push(c);
      }
      if (clean.length > 3) {
        const f0 = clean[0] as V3;
        const fl = clean[clean.length - 1] as V3;
        if (Math.abs(f0[0] - fl[0]) + Math.abs(f0[1] - fl[1]) + Math.abs(f0[2] - fl[2]) < 1e-9) clean.pop();
      }
      if (clean.length < 3) continue;
      let nx = Math.cos(am) * nr;
      let nz = Math.sin(am) * nr / (sz || 1);
      let nyy = ny;
      const l = Math.hypot(nx, nyy, nz) || 1;
      nx /= l; nyy /= l; nz /= l;
      const ring = o.ringColors ? o.ringColors[k] : undefined;
      const isTop = nyy > 0.9;
      faces.push({ pts: clean, n: [nx, nyy, nz], mat: isTop && o.topMat ? o.topMat : (o.ringMats && o.ringMats[k]) || mat, color: ring || (isTop && o.topColor ? o.topColor : color) });
    }
  }
  const last = profile[profile.length - 1] as P2;
  if (last && last[0] > 1e-6 && o.cap !== false) {
    const cap: V3[] = [];
    for (let i = 0; i < n; i++) cap.push(pt(rot + (i / n) * Math.PI * 2, last[0], last[1]));
    faces.push({ pts: cap, n: [0, 1, 0], mat: o.topMat || mat, color: o.topColor || color });
  }
  return faces;
}

/**
 * Surface of revolution around a horizontal axis along x (logs, rolled canvas): `profile` runs
 * left → right as [radius, x] pairs; (cy, cz) is the axis. Both ends are capped.
 */
export function woLatheX(profile: P2[], segs: number, cy: number, cz: number, mat: string, color: string, capMat: string, capColor: string): SetFace[] {
  const n = Math.max(3, Math.round(segs));
  const faces: SetFace[] = [];
  function pt(a: number, r: number, x: number): V3 {
    return [x, cy + Math.sin(a) * r, cz - Math.cos(a) * r];
  }
  for (let k = 0; k < profile.length - 1; k++) {
    const p = profile[k] as P2;
    const q = profile[k + 1] as P2;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2;
      const a1 = ((i + 1) / n) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const dr = q[0] - p[0];
      const dx = q[1] - p[1];
      const len = Math.hypot(dr, dx) || 1;
      const radial = dx / len;
      const axial = -dr / len;
      const nrm: V3 = [axial, Math.sin(am) * radial, -Math.cos(am) * radial];
      faces.push({ pts: [pt(a0, p[0], p[1]), pt(a1, p[0], p[1]), pt(a1, q[0], q[1]), pt(a0, q[0], q[1])], n: nrm, mat, color });
    }
  }
  const first = profile[0] as P2;
  const last = profile[profile.length - 1] as P2;
  const c0: V3[] = [];
  const c1: V3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    c0.push(pt(a, first[0], first[1]));
    c1.push(pt(a, last[0], last[1]));
  }
  faces.push({ pts: c0, n: [-1, 0, 0], mat: capMat, color: capColor });
  faces.push({ pts: c1, n: [1, 0, 0], mat: capMat, color: capColor });
  return faces;
}

/** Rotates faces (points and normals) about the x axis through (y, z) by `angle` radians. */
export function woRotateX(faces: SetFace[], py: number, pz: number, angle: number): SetFace[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  function rp(p: V3): V3 {
    const y = p[1] - py;
    const z = p[2] - pz;
    return [p[0], py + y * c - z * s, pz + y * s + z * c];
  }
  function rn(n: V3): V3 {
    return [n[0], n[1] * c - n[2] * s, n[1] * s + n[2] * c];
  }
  return faces.map((f) => {
    const g: Loose = Object.assign({}, f, { pts: f.pts.map(rp), n: rn(f.n) });
    if (f.lines) g.lines = f.lines.map((l) => l.map(rp));
    if (f.decals) g.decals = f.decals.map((d) => Object.assign({}, d, { pts: d.pts.map(rp), lines: d.lines ? d.lines.map((l) => l.map(rp)) : undefined }));
    if (f.crease) g.crease = f.crease.map(rp);
    return g as SetFace;
  });
}

/** Rotates faces in the picture plane about (px, py) by `angle` radians (positive = counter-clockwise). */
export function woRotateZ(faces: SetFace[], px: number, py: number, angle: number): SetFace[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  function rp(p: V3): V3 {
    const x = p[0] - px;
    const y = p[1] - py;
    return [px + x * c - y * s, py + x * s + y * c, p[2]];
  }
  function rn(n: V3): V3 {
    return [n[0] * c - n[1] * s, n[0] * s + n[1] * c, n[2]];
  }
  return faces.map((f) => {
    const g: Loose = Object.assign({}, f, { pts: f.pts.map(rp), n: rn(f.n) });
    if (f.lines) g.lines = f.lines.map((l) => l.map(rp));
    if (f.decals) g.decals = f.decals.map((d) => Object.assign({}, d, { pts: d.pts.map(rp), lines: d.lines ? d.lines.map((l) => l.map(rp)) : undefined }));
    if (f.crease) g.crease = f.crease.map(rp);
    return g as SetFace;
  });
}

/** Rotates faces about the vertical axis through (cx, cz) by `angle` radians (positive = counter-clockwise seen from above). */
export function woRotateY(faces: SetFace[], cx: number, cz: number, angle: number): SetFace[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  function rp(p: V3): V3 {
    const x = p[0] - cx;
    const z = p[2] - cz;
    return [cx + x * c - z * s, p[1], cz + x * s + z * c];
  }
  function rn(n: V3): V3 {
    return [n[0] * c - n[2] * s, n[1], n[0] * s + n[2] * c];
  }
  return faces.map((f) => {
    const g: Loose = Object.assign({}, f, { pts: f.pts.map(rp), n: rn(f.n) });
    if (f.lines) g.lines = f.lines.map((l) => l.map(rp));
    if (f.decals) g.decals = f.decals.map((d) => Object.assign({}, d, { pts: d.pts.map(rp), lines: d.lines ? d.lines.map((l) => l.map(rp)) : undefined }));
    if (f.crease) g.crease = f.crease.map(rp);
    return g as SetFace;
  });
}

/** Moves faces by (dx, dy, dz). */
export function woTranslate(faces: SetFace[], dx: number, dy: number, dz: number): SetFace[] {
  function tp(p: V3): V3 {
    return [p[0] + dx, p[1] + dy, p[2] + dz];
  }
  return faces.map((f) => {
    const g: Loose = Object.assign({}, f, { pts: f.pts.map(tp) });
    if (f.lines) g.lines = f.lines.map((l) => l.map(tp));
    if (f.decals) g.decals = f.decals.map((d) => Object.assign({}, d, { pts: d.pts.map(tp), lines: d.lines ? d.lines.map((l) => l.map(tp)) : undefined }));
    if (f.crease) g.crease = f.crease.map(tp);
    return g as SetFace;
  });
}

/** The face of `faces` whose normal is closest to `dir` (e.g. [0, 0, -1] = the front). */
export function woFaceToward(faces: SetFace[], dir: V3): SetFace | null {
  let best: SetFace | null = null;
  let bestDot = -Infinity;
  for (const f of faces) {
    const d = f.n[0] * dir[0] + f.n[1] * dir[1] + f.n[2] * dir[2];
    if (d > bestDot) {
      bestDot = d;
      best = f;
    }
  }
  return best;
}

/** Adds a decal to a face. */
export function woDecal(face: SetFace | null, pts: V3[], mat: string, color?: string, lines?: V3[][]): void {
  if (!face) return;
  const d: Loose = { pts, mat };
  if (color) d.color = color;
  if (lines && lines.length) d.lines = lines;
  face.decals = (face.decals || []).concat([d]);
}

/** A point on a face plane: `origin` + U·u + V·v (U horizontal, V up within the plane). */
export function woOnFace(origin: V3, n: V3, u: number, v: number): V3 {
  const b = faceBasis(n);
  return [origin[0] + b.U[0] * u + b.V[0] * v, origin[1] + b.U[1] * u + b.V[1] * v, origin[2] + b.U[2] * u + b.V[2] * v];
}

/** A thin quad (a painted / carved stroke) from (u0, v0) to (u1, v1) on a face plane. */
export function woStroke(origin: V3, n: V3, u0: number, v0: number, u1: number, v1: number, width: number): V3[] {
  const du = u1 - u0;
  const dv = v1 - v0;
  const len = Math.hypot(du, dv) || 1;
  const pu = (-dv / len) * width * 0.5;
  const pv = (du / len) * width * 0.5;
  return [woOnFace(origin, n, u0 + pu, v0 + pv), woOnFace(origin, n, u1 + pu, v1 + pv), woOnFace(origin, n, u1 - pu, v1 - pv), woOnFace(origin, n, u0 - pu, v0 - pv)];
}

/** Evenly spaced lines across a face (seams, plank joints): `dir` 'h' = horizontal lines, 'v' = vertical. */
export function woFaceLines(face: SetFace, dir: string, spacing: number, inset?: number): V3[][] {
  const out: V3[][] = [];
  const b = faceBasis(face.n);
  const o = face.pts[0] as V3;
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const p of face.pts) {
    const dd: V3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    const u = dd[0] * b.U[0] + dd[1] * b.U[1] + dd[2] * b.U[2];
    const v = dd[0] * b.V[0] + dd[1] * b.V[1] + dd[2] * b.V[2];
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const ins = Number(inset) || 0;
  const sp = Math.max(0.02, spacing);
  if (dir === 'h') {
    const count = Math.max(1, Math.round((v1 - v0) / sp));
    const step = (v1 - v0) / count;
    for (let i = 1; i < count; i++) out.push([woOnFace(o, face.n, u0 + ins, v0 + step * i), woOnFace(o, face.n, u1 - ins, v0 + step * i)]);
  } else {
    const count = Math.max(1, Math.round((u1 - u0) / sp));
    const step = (u1 - u0) / count;
    for (let i = 1; i < count; i++) out.push([woOnFace(o, face.n, u0 + step * i, v0 + ins), woOnFace(o, face.n, u0 + step * i, v1 - ins)]);
  }
  return out;
}

/** The (u, v) extent of a face in its own basis, measured from its first point. */
export function woFaceExtent(face: SetFace): { o: V3; u0: number; u1: number; v0: number; v1: number } {
  const b = faceBasis(face.n);
  const o = face.pts[0] as V3;
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const p of face.pts) {
    const dd: V3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    const u = dd[0] * b.U[0] + dd[1] * b.U[1] + dd[2] * b.U[2];
    const v = dd[0] * b.V[0] + dd[1] * b.V[1] + dd[2] * b.V[2];
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  return { o, u0, u1, v0, v1 };
}

/** Wraps faces into one drawable part. */
export function woPart(id: string, faces: SetFace[], extra?: Loose): SetPart {
  const b = faceBounds(faces);
  return Object.assign({ id, pieceId: 'object', faces }, b, extra || {}) as SetPart;
}

/** Folded result with bounds measured from the parts. */
export function woFolded(parts: SetPart[], lights: WorldObjectLight[]): WorldObjectFolded {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  let y1 = 0;
  for (const p of parts) {
    x0 = Math.min(x0, p.x0); x1 = Math.max(x1, p.x1);
    z0 = Math.min(z0, p.z0); z1 = Math.max(z1, p.z1);
    y1 = Math.max(y1, p.y1);
  }
  if (!isFinite(x0)) return { form: 'folded', parts: [], lights, bounds: { w: 0, d: 0, h: 0 } };
  return { form: 'folded', parts, lights, bounds: { w: round2(x1 - x0), d: round2(z1 - z0), h: round2(y1) } };
  function round2(n: number): number {
    return Math.round(n * 100) / 100;
  }
}

// ---------------------------------------------------------------------------------------------
// Standee helpers: designs are drawn in world units (x across, y up from the base), then
// normalised to card space (height 1) by woStandee.
// ---------------------------------------------------------------------------------------------

export function woRect(x0: number, y0: number, x1: number, y1: number): P2[] {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

export function woEllipse(cx: number, cy: number, rx: number, ry: number, n: number, a0?: number, a1?: number): P2[] {
  const pts: P2[] = [];
  const s = typeof a0 === 'number' ? a0 : 0;
  const e = typeof a1 === 'number' ? a1 : Math.PI * 2;
  const full = Math.abs(e - s - Math.PI * 2) < 1e-6;
  const count = Math.max(3, Math.round(n));
  for (let i = 0; i < (full ? count : count + 1); i++) {
    const a = s + ((e - s) * i) / count;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}

/** Rounded rectangle polygon. */
export function woRoundRect(x0: number, y0: number, x1: number, y1: number, r: number): P2[] {
  const rr = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2));
  const pts: P2[] = [];
  const corners: Array<[number, number, number]> = [[x1 - rr, y0 + rr, -Math.PI / 2], [x1 - rr, y1 - rr, 0], [x0 + rr, y1 - rr, Math.PI / 2], [x0 + rr, y0 + rr, Math.PI]];
  for (const c of corners) for (let i = 0; i <= 4; i++) {
    const a = c[2] + (i / 4) * (Math.PI / 2);
    pts.push([c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr]);
  }
  return pts;
}

/** Smooth polyline through points as a thick ribbon polygon (ropes, ribbons, tongues of flame). */
export function woRibbon(pts: P2[], w0: number, w1: number): P2[] {
  const left: P2[] = [];
  const right: P2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i] as P2;
    const a = pts[Math.max(0, i - 1)] as P2;
    const b = pts[Math.min(pts.length - 1, i + 1)] as P2;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const t = pts.length > 1 ? i / (pts.length - 1) : 0;
    const w = (w0 + (w1 - w0) * t) / 2;
    left.push([p[0] - (dy / len) * w, p[1] + (dx / len) * w]);
    right.push([p[0] + (dy / len) * w, p[1] - (dx / len) * w]);
  }
  return left.concat(right.reverse());
}

/** Points of a sagging rope between two anchors (a catenary-ish parabola). */
export function woSag(x0: number, y0: number, x1: number, y1: number, sag: number, n: number): P2[] {
  const pts: P2[] = [];
  const count = Math.max(2, Math.round(n));
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    pts.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t - sag * 4 * t * (1 - t)]);
  }
  return pts;
}

/** A flame tongue polygon from a base point (world units). */
export function woFlame(cx: number, y0: number, w: number, h: number, lean: number): P2[] {
  const pts: P2[] = [];
  const n = 9;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const y = y0 + h * t;
    const r = (w / 2) * Math.sin(Math.PI * Math.pow(t, 0.6)) * (1 - t * 0.2);
    pts.push([cx + r + lean * t * t * h * 0.3, y]);
  }
  for (let i = n - 1; i > 0; i--) {
    const t = i / n;
    const y = y0 + h * t;
    const r = (w / 2) * Math.sin(Math.PI * Math.pow(t, 0.6)) * (1 - t * 0.2);
    pts.push([cx - r + lean * t * t * h * 0.3, y]);
  }
  return pts;
}

/**
 * Finishes a standee drawn in world units: normalises every part to card space (height 1,
 * x centred), fixes the polygon winding (see buildCardDesign) and works out the aspect.
 */
export function woStandee(archetype: string, parts: CardPart[], height: number, palette: Loose, opts: Loose): WorldObjectStandee {
  const o: Loose = opts || {};
  let maxY = 0.01;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const part of parts) for (const p of part.poly || part.line || []) {
    maxY = Math.max(maxY, p[1]);
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
  }
  const H = Math.max(height, maxY);
  const cx = isFinite(minX) ? (minX + maxX) / 2 : 0;
  for (const part of parts) {
    const pts = part.poly || part.line || [];
    for (const p of pts) {
      p[0] = (p[0] - cx) / H;
      p[1] = Math.max(0, p[1]) / H;
    }
    if (part.width) part.width /= H;
    if (part.poly && part.poly.length >= 3) {
      let area = 0;
      for (let i = 0; i < part.poly.length; i++) {
        const a = part.poly[i] as P2;
        const b = part.poly[(i + 1) % part.poly.length] as P2;
        area += a[0] * b[1] - b[0] * a[1];
      }
      if (area < 0) part.poly.reverse();
    }
  }
  const width = isFinite(minX) ? maxX - minX : 0.1;
  const aspect = Math.max(0.05, width / H + 0.02);
  const lights: WorldObjectLight[] = (o.lights || []).map((l: Loose) => Object.assign({}, l, { x: l.x - cx }));
  const fx: Loose[] | undefined = Array.isArray(o.fx) && o.fx.length ? o.fx.map((f: Loose) => {
    const g: Loose = Object.assign({}, f);
    for (const k of ['x', 'x0', 'x1']) if (typeof g[k] === 'number') g[k] -= cx;
    return g;
  }) : undefined;
  return {
    form: 'standee',
    design: { archetype, aspect, parts, palette, tint: o.tint || 'none', kind: o.kind || 'object' },
    height: H,
    width: Math.round(width * 100) / 100,
    flex: Math.max(0, Number(o.flex) || 0),
    trunk: Math.max(0, Math.min(0.95, Number(o.trunk) || 0)),
    lights,
    bounds: { w: Math.round(width * 100) / 100, d: Math.max(0.1, Number(o.depth) || 0.2), h: Math.round(H * 100) / 100 },
    ...(fx ? { fx } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Generator registry (pickers + tweaks)
// ---------------------------------------------------------------------------------------------

/**
 * Every procedural generator with its parameters. `group: 'picker'` params are the setting
 * pickers (style, material, wear); the rest are tweaks. `epochStyles` suggests a style per epoch
 * (used when an epoch gets its own art).
 */
export function worldObjectGenerators(): Loose[] {
  function sel(key: string, label: string, options: string[], def: string, group?: string, hint?: string): Loose {
    return { key, label, type: 'select', options, default: def, group: group || 'picker', hint: hint || '' };
  }
  function rng(key: string, label: string, min: number, max: number, step: number, def: number, hint?: string): Loose {
    return { key, label, type: 'range', min, max, step, default: def, group: 'tweak', hint: hint || '' };
  }
  function chk(key: string, label: string, def: boolean, hint?: string): Loose {
    return { key, label, type: 'check', default: def, group: 'tweak', hint: hint || '' };
  }
  const mats = Object.keys(worldObjectMaterials());
  const wear = rng('wear', 'Wear', 0, 1, 0.05, 0.2, 'new → worn → ruined');
  return [
    { id: 'crate', label: 'Crate', form: 'folded', description: 'Plank crate, slatted box, woven basket or sci-fi cargo pod.', epochStyles: { stone_age: 'basket', fantasy: 'planks', sci_fi: 'cargo' },
      params: [sel('style', 'Style', ['planks', 'slats', 'basket', 'cargo'], 'planks'), sel('material', 'Material', mats, 'wood'), wear,
        rng('planks', 'Planks', 2, 6, 1, 3), chk('braces', 'Frame & brace', true), rng('bevel', 'Bevel', 0, 0.35, 0.01, 0.14, 'cargo corners')] },
    { id: 'barrel', label: 'Barrel', form: 'folded', description: 'Hooped barrel, clay urn or fuel drum.', epochStyles: { stone_age: 'urn', fantasy: 'barrel', sci_fi: 'drum' },
      params: [sel('style', 'Style', ['barrel', 'urn', 'drum'], 'barrel'), sel('material', 'Material', mats, 'wood'), wear,
        rng('staves', 'Staves / sides', 8, 20, 1, 12), rng('bulge', 'Bulge', 0, 0.3, 0.01, 0.12), rng('hoops', 'Hoops / bands', 0, 4, 1, 2)] },
    { id: 'chest', label: 'Chest', form: 'folded', description: 'Treasure chest, log coffer or lockbox, with an open state.', epochStyles: { stone_age: 'coffer', fantasy: 'chest', sci_fi: 'lockbox' },
      params: [sel('style', 'Style', ['chest', 'coffer', 'lockbox'], 'chest'), sel('material', 'Material', mats, 'darkwood'), wear,
        rng('open', 'Lid open', 0, 1, 0.05, 0), rng('bands', 'Metal bands', 0, 3, 1, 2), chk('treasure', 'Treasure inside', true)] },
    { id: 'stone', label: 'Standing stone', form: 'folded', description: 'Menhir, runestone slab, headstone, obelisk, boulder or cairn with carvings, glow and moss.', epochStyles: { stone_age: 'menhir', fantasy: 'slab', sci_fi: 'obelisk' },
      params: [sel('shape', 'Shape', ['menhir', 'slab', 'headstone', 'obelisk', 'boulder', 'cairn'], 'menhir'), sel('material', 'Material', mats, 'stone'), wear,
        sel('carve', 'Carving', ['none', 'runes', 'spirals', 'cross', 'panel', 'circuit'], 'none', 'tweak'), rng('glow', 'Glow', 0, 1, 0.05, 0),
        rng('moss', 'Moss', 0, 1, 0.05, 0), rng('lean', 'Lean', -0.35, 0.35, 0.01, 0), rng('taper', 'Taper', 0, 0.7, 0.01, 0.25), chk('ivy', 'Ivy', false)] },
    { id: 'well', label: 'Well', form: 'folded', description: 'Stone ring well, timber well with winch roof, or pump head.', epochStyles: { stone_age: 'stone', fantasy: 'wood', sci_fi: 'pump' },
      params: [sel('style', 'Style', ['stone', 'wood', 'pump'], 'stone'), sel('material', 'Material', mats, 'stone'), wear, chk('roof', 'Roof & winch', true), chk('bucket', 'Bucket', true)] },
    { id: 'tent', label: 'Tent', form: 'folded', description: 'Hide lean-to, canvas A-frame tent or pop-up shelter pod.', epochStyles: { stone_age: 'leanto', fantasy: 'canvas', sci_fi: 'pod' },
      params: [sel('style', 'Style', ['leanto', 'canvas', 'pod', 'stall'], 'canvas'), sel('material', 'Material', mats, 'canvas'), wear, rng('open', 'Door open', 0, 1, 0.05, 0.5)] },
    { id: 'log', label: 'Log', form: 'folded', description: 'Fallen log, stump or woodpile.', epochStyles: {},
      params: [sel('style', 'Style', ['log', 'stump', 'woodpile'], 'log'), sel('material', 'Material', mats, 'log'), wear, rng('branches', 'Branch stubs', 0, 3, 1, 1), rng('moss', 'Moss', 0, 1, 0.05, 0.2)] },
    { id: 'ruin', label: 'Ruin wall', form: 'folded', description: 'Broken block wall, barrow stones or a collapsed bulkhead.', epochStyles: { stone_age: 'barrow', fantasy: 'blocks', sci_fi: 'bulkhead' },
      params: [sel('style', 'Style', ['blocks', 'barrow', 'bulkhead'], 'blocks'), sel('material', 'Material', mats, 'stone'), wear, rng('jag', 'Broken top', 0, 1, 0.05, 0.6), rng('rubble', 'Rubble', 0, 6, 1, 3), rng('moss', 'Moss', 0, 1, 0.05, 0.2)] },
    { id: 'house', label: 'House', form: 'folded', description: 'Farmhouse, longhouse or homestead with a day / night state (boarded windows, candle light, door ajar).', epochStyles: { stone_age: 'longhouse', fantasy: 'farmhouse', sci_fi: 'homestead' },
      params: [sel('style', 'Style', ['farmhouse', 'longhouse', 'homestead', 'cottage'], 'farmhouse'), sel('material', 'Material', mats, 'planks'), wear,
        rng('night', 'Night', 0, 1, 1, 0), chk('boarded', 'Boarded up (day)', true), chk('chimney', 'Chimney', true), rng('smoke', 'Chimney smoke', 0, 1, 0.05, 0.6, 'Smoke puffing from the chimney (none by day while the farmhouse is boarded up)'),
        rng('floors', 'Floors', 1, 3, 1, 1), rng('windows', 'Windows per floor', 1, 4, 1, 2), sel('doors', 'Door', ['single', 'double', 'barn'], 'single', 'tweak'),
        chk('sign', 'Hanging sign', false), chk('steeple', 'Steeple', false), chk('awning', 'Striped awning', false)] },
    { id: 'pier', label: 'Pier', form: 'folded', description: 'Driftwood jetty, stone quay or metal catwalk on posts.', epochStyles: { stone_age: 'jetty', fantasy: 'quay', sci_fi: 'catwalk' },
      params: [sel('style', 'Style', ['jetty', 'quay', 'catwalk'], 'jetty'), sel('material', 'Material', mats, 'driftwood'), wear, rng('posts', 'Posts per side', 2, 8, 1, 4), chk('bollards', 'Bollards', true)] },
    { id: 'anvil', label: 'Anvil', form: 'folded', description: 'An anvil on a stump with glowing embers (the Great Anvil).', epochStyles: { stone_age: 'stone', fantasy: 'anvil', sci_fi: 'press' },
      params: [sel('style', 'Style', ['stone', 'anvil', 'press'], 'anvil'), sel('material', 'Material', mats, 'iron'), wear, rng('embers', 'Embers', 0, 1, 0.05, 0.7), rng('strikes', 'Strikes (sparks)', 0, 1, 0.05, 0.5, 'How often an unseen hammer rings it: a shower of sparks (0 = never)')] },
    { id: 'fountain', label: 'Fountain', form: 'folded', description: 'Tiered fountain with a basin, column and water.', epochStyles: { stone_age: 'spring', fantasy: 'stone', sci_fi: 'tech' },
      params: [sel('style', 'Style', ['spring', 'stone', 'tech'], 'stone'), sel('material', 'Material', mats, 'stone'), wear, rng('tiers', 'Tiers', 1, 3, 1, 2), rng('glow', 'Water glow', 0, 1, 0.05, 0.3)] },
    { id: 'furniture', label: 'Furniture', form: 'folded', description: 'Interior furniture: table, long table, bed, bookshelf, wardrobe, counter, desk, altar, throne, fireplace, stool, kitchen range, pillar.', epochStyles: {},
      params: [sel('kind', 'Piece', ['table', 'long_table', 'bed', 'bookshelf', 'wardrobe', 'counter', 'desk', 'altar', 'throne', 'fireplace', 'stool', 'kitchen_range', 'pillar'], 'table'),
        sel('material', 'Material', mats, 'wood'), wear, sel('accentMaterial', 'Accent', mats, 'paint_red', 'tweak'), rng('glow', 'Fire / candle glow', 0, 1, 0.05, 0.6)] },
    { id: 'tower', label: 'Tower', form: 'folded', description: 'Round stone tower, striped lighthouse, timber watchtower or dock crane.', epochStyles: {},
      params: [sel('style', 'Style', ['tower', 'lighthouse', 'watchtower', 'crane'], 'tower'), sel('material', 'Material', mats, 'stone'), wear,
        rng('stripes', 'Stripes', 0, 6, 1, 3), rng('glow', 'Lamp glow', 0, 1, 0.05, 0.8), chk('roof', 'Roof', true)] },
    { id: 'mechanism', label: 'Mechanism', form: 'folded', description: 'Puzzle pieces: lever, pressure plate, wall switch, gate, doorway, mirror, beam emitter, light crystal, lift, ladder.', epochStyles: {},
      params: [sel('kind', 'Piece', ['lever', 'pressure_plate', 'wall_switch', 'gate', 'doorway', 'mirror', 'beam_emitter', 'light_crystal', 'lift', 'ladder'], 'lever'),
        sel('material', 'Material', mats, 'stone'), wear, rng('on', 'On / open / pressed', 0, 1, 1, 0), rng('angle', 'Angle', -1, 1, 0.05, 0), rng('raise', 'Raised', 0, 1, 0.05, 0), sel('accentMaterial', 'Accent', mats, 'brass', 'tweak')] },
    { id: 'vent', label: 'Vent', form: 'standee', description: 'Steam geyser, magma vent or geothermal turbine.', epochStyles: { stone_age: 'magma', fantasy: 'geyser', sci_fi: 'turbine' },
      params: [sel('style', 'Style', ['geyser', 'magma', 'turbine'], 'geyser'), sel('material', 'Material', mats, 'sandstone'), wear, rng('strength', 'Strength', 0, 1, 0.05, 0.8)] },
    { id: 'fence', label: 'Fence', form: 'standee', description: 'Stick, picket, rail, iron or laser-rail fence section.', epochStyles: { stone_age: 'stick', fantasy: 'rail', sci_fi: 'laser' },
      params: [sel('style', 'Style', ['stick', 'picket', 'rail', 'iron', 'laser'], 'rail'), sel('material', 'Material', mats, 'wood'), wear,
        rng('posts', 'Posts', 2, 6, 1, 2), rng('rails', 'Rails', 1, 3, 1, 2), rng('jitter', 'Crookedness', 0, 1, 0.05, 0.3)] },
    { id: 'signpost', label: 'Signpost', form: 'standee', description: 'Cairn with a painted arrow, wooden signpost or holo-sign.', epochStyles: { stone_age: 'cairn', fantasy: 'post', sci_fi: 'holo' },
      params: [sel('style', 'Style', ['cairn', 'post', 'holo'], 'post'), sel('material', 'Material', mats, 'wood'), wear, rng('arrows', 'Arrows', 1, 3, 1, 2)] },
    { id: 'lantern', label: 'Lantern / torch', form: 'standee', description: 'Torch, lantern post, glow-lamp or a cluster of candles.', epochStyles: { stone_age: 'torch', fantasy: 'lantern', sci_fi: 'glowlamp' },
      params: [sel('style', 'Style', ['torch', 'lantern', 'glowlamp', 'candles'], 'lantern'), sel('material', 'Material', mats, 'iron'), wear, rng('lit', 'Lit', 0, 1, 1, 1), rng('glow', 'Glow', 0, 2, 0.05, 1)] },
    { id: 'campfire', label: 'Campfire', form: 'standee', description: 'Stone fire pit, campfire with a cookpot, or heat beacon.', epochStyles: { stone_age: 'pit', fantasy: 'campfire', sci_fi: 'beacon' },
      params: [sel('style', 'Style', ['pit', 'campfire', 'beacon'], 'campfire'), sel('material', 'Material', mats, 'log'), wear, rng('lit', 'Lit', 0, 1, 1, 1), rng('logs', 'Logs', 2, 5, 1, 3), rng('flame', 'Flame height', 0.3, 1.5, 0.05, 1)] },
    { id: 'ship', label: 'Ship', form: 'standee', description: 'Great canoe, tall-masted galleon or supply hover-skiff (side view).', epochStyles: { stone_age: 'canoe', fantasy: 'galleon', sci_fi: 'skiff' },
      params: [sel('style', 'Style', ['canoe', 'galleon', 'skiff'], 'galleon'), sel('material', 'Material', mats, 'darkwood'), wear, rng('masts', 'Masts', 0, 3, 1, 2), chk('sails', 'Sails set', true)] },
    { id: 'scarecrow', label: 'Scarecrow', form: 'standee', description: 'Straw effigy, crooked cardboard scarecrow or scare-drone on a pole.', epochStyles: { stone_age: 'effigy', fantasy: 'scarecrow', sci_fi: 'drone' },
      params: [sel('style', 'Style', ['effigy', 'scarecrow', 'drone'], 'scarecrow'), sel('material', 'Material', mats, 'cloth'), wear, rng('lean', 'Lean', -0.4, 0.4, 0.01, 0.15), rng('glow', 'Eye glow', 0, 1, 0.05, 0)] },
    { id: 'bigtree', label: 'Giant tree', form: 'standee', description: 'A giant tree with a face: totem tree, talking elder tree or bio-spire archive.', epochStyles: { stone_age: 'totem', fantasy: 'elder', sci_fi: 'biospire' },
      params: [sel('style', 'Style', ['totem', 'elder', 'biospire', 'hollow'], 'elder'), sel('material', 'Material', mats, 'leaf'), wear, rng('awake', 'Awake', 0, 1, 1, 0), rng('talking', 'Talking', 0, 1, 1, 0), rng('glow', 'Glow', 0, 1, 0.05, 0)] },
    { id: 'waterfall', label: 'Waterfall', form: 'folded', description: 'Animated cardboard falls: a pleated curtain scrolling down the cliff, die-cut sheets tumbling off the lip (stop-motion), foam, droplets, ripples and mist — and a pool that is always part of it, with an optional river outlet.', epochStyles: { stone_age: 'glacial', fantasy: 'enchanted', sci_fi: 'spillway' },
      params: [sel('style', 'Style', ['glacial', 'enchanted', 'spillway'], 'enchanted'), sel('material', 'Material', mats, 'stone'), wear,
        rng('sheets', 'Falling sheets', 4, 60, 1, 26, 'die-cut cards tumbling off the lip'), rng('speed', 'Flow speed', 0.2, 2.5, 0.05, 1),
        rng('erratic', 'Erratic', 0, 1, 0.05, 0.75, 'catching on the lip, stutters, flutter and surges'), rng('stopMotion', 'Stop-motion fps', 0, 24, 1, 12, '0 = smooth; 8–12 = hand-animated'),
        rng('mist', 'Mist', 0, 1, 0.05, 0.6), rng('glow', 'Sparkle / motes', 0, 1, 0.05, 0.3),
        rng('poolSize', 'Pool size', 0.5, 1.6, 0.05, 1), sel('river', 'River outlet', ['none', 'front', 'left', 'right'], 'none', 'tweak'), rng('riverLength', 'River length', 1, 10, 0.5, 3)] },
    { id: 'bell', label: 'Bell / beacon', form: 'standee', description: 'Conch post, harbor bell, beacon mast or frostglass bell.', epochStyles: { stone_age: 'conch', fantasy: 'bell', sci_fi: 'beacon' },
      params: [sel('style', 'Style', ['conch', 'bell', 'beacon', 'frost'], 'bell'), sel('material', 'Material', mats, 'brass'), wear, rng('ringing', 'Ringing', 0, 1, 1, 0), rng('glow', 'Glow', 0, 1, 0.05, 0)] },
    { id: 'ribbons', label: 'Ribbon post', form: 'standee', description: 'Post with ribbons that whip in the wind: sinew stake, prayer-ribbon post or cable stanchion.', epochStyles: { stone_age: 'sinew', fantasy: 'prayer', sci_fi: 'cable' },
      params: [sel('style', 'Style', ['sinew', 'prayer', 'cable'], 'prayer'), sel('material', 'Material', mats, 'wood'), wear, rng('count', 'Ribbons', 1, 6, 1, 4), rng('length', 'Ribbon length', 0.3, 1.5, 0.05, 0.9)] },
    { id: 'digspot', label: 'Dig spot', form: 'standee', description: 'A mound that glints when something is buried (hidden / glinting / dug).', epochStyles: { stone_age: 'flint', fantasy: 'brass', sci_fi: 'ping' },
      params: [sel('style', 'Style', ['flint', 'brass', 'ping'], 'brass'), sel('material', 'Material', mats, 'earth'), wear, rng('glint', 'Glint', 0, 1, 0.05, 1), rng('dug', 'Dug', 0, 1, 1, 0)] },
    { id: 'alcove', label: 'Cave alcove', form: 'standee', description: 'A rock arch with a dark opening, hidden behind falling water until revealed.', epochStyles: { stone_age: 'shelf', fantasy: 'smuggler', sci_fi: 'intake' },
      params: [sel('style', 'Style', ['shelf', 'smuggler', 'intake'], 'smuggler'), sel('material', 'Material', mats, 'stone'), wear, rng('revealed', 'Revealed', 0, 1, 1, 1), rng('glow', 'Lamp inside', 0, 1, 0.05, 0.6)] },
    { id: 'statue', label: 'Statue', form: 'standee', description: 'A hero on a plinth, a carved idol or an android memorial.', epochStyles: { stone_age: 'idol', fantasy: 'hero', sci_fi: 'android' },
      params: [sel('style', 'Style', ['idol', 'hero', 'android'], 'hero'), sel('material', 'Material', mats, 'stone'), wear, rng('moss', 'Moss', 0, 1, 0.05, 0.1), rng('glow', 'Glow', 0, 1, 0.05, 0)] },
    { id: 'bridge', label: 'Rope bridge', form: 'standee', description: 'A sagging bridge span with rope rails: sinew & cedar, timber & rope or cable catwalk.', epochStyles: { stone_age: 'sinew', fantasy: 'timber', sci_fi: 'cable' },
      params: [sel('style', 'Style', ['sinew', 'timber', 'cable'], 'timber'), sel('material', 'Material', mats, 'planks'), wear, rng('planks', 'Planks', 6, 30, 1, 16), rng('sag', 'Sag', 0, 1, 0.05, 0.35)] },
    { id: 'cluster', label: 'Clutter cluster', form: 'standee', description: 'Crystals, glow mushrooms, stalagmites, rubble or reeds.', epochStyles: {},
      params: [sel('style', 'Style', ['crystals', 'mushrooms', 'stalagmites', 'rubble', 'reeds'], 'crystals'), sel('material', 'Material', mats, 'crystal'), wear, rng('count', 'Count', 2, 9, 1, 5), rng('glow', 'Glow', 0, 1, 0.05, 0.5)] },
  ];
}

/** One generator spec by id (or null). */
export function worldObjectGenerator(id: string): Loose {
  const list = worldObjectGenerators();
  for (const g of list) if (g.id === id) return g;
  return null;
}

/** Default params of a generator. */
export function worldObjectGeneratorDefaults(id: string): Loose {
  const g = worldObjectGenerator(id);
  const out: Loose = {};
  if (g) for (const p of g.params) out[p.key] = p.default;
  return out;
}

/** Runs a generator; null for an unknown id. `size` in world units, `palette` = overrides. */
export function runWorldObjectGenerator(id: string, params: Loose, size: Loose, palette: Loose, seed: string): WorldObjectBuild | null {
  const p: Loose = Object.assign(worldObjectGeneratorDefaults(id), params || {});
  const style = String(p.style || p.shape || p.kind || '');
  const pal = worldObjectPalette(String(p.material || 'wood'), palette, style);
  const s = { w: Math.max(0.1, Number(size && size.w) || 1), d: Math.max(0.1, Number(size && size.d) || 1), h: Math.max(0.1, Number(size && size.h) || 1) };
  const rng = createRng('wo|' + id + '|' + seed);
  if (id === 'crate') return woGenCrate(p, s, pal, rng);
  if (id === 'barrel') return woGenBarrel(p, s, pal, rng);
  if (id === 'chest') return woGenChest(p, s, pal, rng);
  if (id === 'stone') return woGenStone(p, s, pal, rng);
  if (id === 'well') return woGenWell(p, s, pal, rng);
  if (id === 'tent') return woGenTent(p, s, pal, rng);
  if (id === 'log') return woGenLog(p, s, pal, rng);
  if (id === 'ruin') return woGenRuin(p, s, pal, rng);
  if (id === 'house') return woGenHouse(p, s, pal, rng);
  if (id === 'pier') return woGenPier(p, s, pal, rng);
  if (id === 'anvil') return woGenAnvil(p, s, pal, rng);
  if (id === 'fountain') return woGenFountain(p, s, pal, rng);
  if (id === 'furniture') return woGenFurniture(p, s, pal, rng);
  if (id === 'tower') return woGenTower(p, s, pal, rng);
  if (id === 'mechanism') return woGenMechanism(p, s, pal, rng);
  if (id === 'vent') return woGenVent(p, s, pal, rng);
  if (id === 'fence') return woGenFence(p, s, pal, rng);
  if (id === 'signpost') return woGenSignpost(p, s, pal, rng);
  if (id === 'lantern') return woGenLantern(p, s, pal, rng);
  if (id === 'campfire') return woGenCampfire(p, s, pal, rng);
  if (id === 'ship') return woGenShip(p, s, pal, rng);
  if (id === 'scarecrow') return woGenScarecrow(p, s, pal, rng);
  if (id === 'bigtree') return woGenBigTree(p, s, pal, rng);
  if (id === 'waterfall') return woGenWaterfall(p, s, pal, rng);
  if (id === 'bell') return woGenBell(p, s, pal, rng);
  if (id === 'ribbons') return woGenRibbons(p, s, pal, rng);
  if (id === 'digspot') return woGenDigSpot(p, s, pal, rng);
  if (id === 'alcove') return woGenAlcove(p, s, pal, rng);
  if (id === 'statue') return woGenStatue(p, s, pal, rng);
  if (id === 'bridge') return woGenBridge(p, s, pal, rng);
  if (id === 'cluster') return woGenCluster(p, s, pal, rng);
  return null;
}

/** Wear chips: small dark corner nicks on a face (deterministic from `rng`). */
export function woWearChips(face: SetFace | null, amount: number, color: string, rng: Loose): void {
  if (!face || !(amount > 0)) return;
  const e = woFaceExtent(face);
  const n = Math.round(amount * 5);
  for (let i = 0; i < n; i++) {
    const cu = rng.next() < 0.5 ? e.u0 : e.u1;
    const cv = rng.next() < 0.5 ? e.v0 : e.v1;
    const s = (0.06 + rng.next() * 0.1) * (0.6 + amount);
    const du = cu === e.u0 ? s : -s;
    const dv = cv === e.v0 ? s : -s;
    woDecal(face, [woOnFace(e.o, face.n, cu, cv), woOnFace(e.o, face.n, cu + du, cv), woOnFace(e.o, face.n, cu + du * 0.3, cv + dv * 0.4), woOnFace(e.o, face.n, cu, cv + dv)], 'chip', color);
  }
}

// ---------------------------------------------------------------------------------------------
// Folded generators
// ---------------------------------------------------------------------------------------------

export function woGenCrate(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const W = s.w * 0.94;
  const D = s.d * 0.94;
  const H = s.h * 0.96;
  const style = String(p.style);
  const wear = Math.max(0, Math.min(1, Number(p.wear) || 0));
  const lights: WorldObjectLight[] = [];
  if (style === 'basket') {
    const r = Math.min(W, D) / 2;
    const prof: P2[] = [[r * 0.8, 0], [r * 0.95, H * 0.45], [r, H * 0.86], [r * 1.06, H * 0.9], [r * 1.04, H], [r * 0.92, H], [r * 0.9, H * 0.93], [0, H * 0.93]];
    const faces = woLathe(prof, 14, 0, 0, 'straw', pal.main, { topMat: 'slot', topColor: pal.trim, ringColors: [pal.main, pal.main, pal.main, pal.light, pal.light, pal.dark, pal.trim] });
    faces.forEach((f, i) => {
      if (f.n[1] > 0.9) return;
      if (f.pts.length >= 4 && Math.abs(f.n[1]) < 0.6) f.lines = patternLines('brick', f.pts, f.n, 'weave' + i);
    });
    // two twisted handles
    const parts: SetPart[] = [woPart('basket', faces)];
    for (const side of [-1, 1]) {
      const hx = side * r * 1.02;
      const handle = woBox(hx - 0.04, hx + 0.04, H * 0.7, H * 0.82, -r * 0.25, r * 0.25, 'straw', pal.dark);
      parts.push(woPart('handle' + side, handle));
    }
    return woFolded(parts, lights);
  }
  if (style === 'cargo') {
    const b = Math.min(W, H) * Math.max(0, Math.min(0.35, Number(p.bevel) || 0));
    const prof: P2[] = [[-W / 2 + b, 0], [W / 2 - b, 0], [W / 2, b], [W / 2, H - b], [W / 2 - b, H], [-W / 2 + b, H], [-W / 2, H - b], [-W / 2, b]];
    const faces = extrudeProfile(prof, 'z', -D / 2, D / 2, { front: 'metal', side: 'metal', top: 'metal', slope: 'metal', color: pal.main, topColor: pal.light });
    const front = woFaceToward(faces, [0, 0, -1]);
    if (front) {
      const o: V3 = [0, 0, -D / 2];
      woDecal(front, planeRect(o, front.n, 0, H / 2, W - b * 2 - 0.12, H - b * 2 - 0.12), 'panel', pal.dark, [
        [woOnFace(o, front.n, -W / 2 + b + 0.1, H * 0.3), woOnFace(o, front.n, W / 2 - b - 0.1, H * 0.3)],
      ]);
      woDecal(front, planeRect(o, front.n, 0, H * 0.62, W * 0.62, Math.max(0.05, H * 0.07)), 'glow', pal.glow);
      woDecal(front, planeRect(o, front.n, -W * 0.22, H * 0.3 - 0.09, W * 0.22, 0.06), 'stencil', pal.accent);
      woDecal(front, planeRect(o, front.n, W * 0.18, H * 0.3 - 0.09, W * 0.12, 0.06), 'stencil', pal.accent);
      lights.push({ x: 0, y: H * 0.62, z: -D / 2 - 0.05, color: pal.glow, radius: 1.6, amount: 0.5 });
    }
    for (const f of faces) if (f.n[1] > 0.9) f.lines = woFaceLines(f, 'v', W / 3, 0.08);
    woWearChips(front, wear, pal.dark, rng);
    return woFolded([woPart('cargo', faces)], lights);
  }
  const faces = woBox(-W / 2, W / 2, 0, H, -D / 2, D / 2, 'wood', pal.main, 'woodTop', pal.light);
  const planks = Math.max(2, Math.min(6, Math.round(Number(p.planks) || 3)));
  const frame = Math.min(W, H) * 0.12;
  for (const f of faces) {
    const up = f.n[1] > 0.9;
    const e = woFaceExtent(f);
    if (style === 'slats' && !up) {
      // open slats: dark gaps between the boards
      const gap = Math.min(0.06, (e.v1 - e.v0) / (planks * 4));
      const decals: Loose[] = [];
      for (let i = 1; i < planks; i++) {
        const v = e.v0 + ((e.v1 - e.v0) * i) / planks;
        decals.push({ pts: [woOnFace(e.o, f.n, e.u0, v - gap), woOnFace(e.o, f.n, e.u1, v - gap), woOnFace(e.o, f.n, e.u1, v + gap), woOnFace(e.o, f.n, e.u0, v + gap)], mat: 'slot' });
      }
      f.decals = decals;
    } else {
      f.lines = woFaceLines(f, up ? 'h' : 'h', (up ? e.v1 - e.v0 : e.v1 - e.v0) / planks);
    }
    f.tone = rng.signed() * 0.05;
    if (p.braces !== false && !up) {
      const d: Loose[] = f.decals || [];
      const t = frame;
      const col = pal.dark;
      d.push({ pts: [woOnFace(e.o, f.n, e.u0, e.v0), woOnFace(e.o, f.n, e.u1, e.v0), woOnFace(e.o, f.n, e.u1, e.v0 + t), woOnFace(e.o, f.n, e.u0, e.v0 + t)], mat: 'trim', color: col });
      d.push({ pts: [woOnFace(e.o, f.n, e.u0, e.v1 - t), woOnFace(e.o, f.n, e.u1, e.v1 - t), woOnFace(e.o, f.n, e.u1, e.v1), woOnFace(e.o, f.n, e.u0, e.v1)], mat: 'trim', color: col });
      d.push({ pts: [woOnFace(e.o, f.n, e.u0, e.v0), woOnFace(e.o, f.n, e.u0 + t, e.v0), woOnFace(e.o, f.n, e.u0 + t, e.v1), woOnFace(e.o, f.n, e.u0, e.v1)], mat: 'trim', color: col });
      d.push({ pts: [woOnFace(e.o, f.n, e.u1 - t, e.v0), woOnFace(e.o, f.n, e.u1, e.v0), woOnFace(e.o, f.n, e.u1, e.v1), woOnFace(e.o, f.n, e.u1 - t, e.v1)], mat: 'trim', color: col });
      d.push({ pts: woStroke(e.o, f.n, e.u0 + t * 0.8, e.v0 + t * 0.8, e.u1 - t * 0.8, e.v1 - t * 0.8, t * 0.9), mat: 'trim', color: col });
      for (const cu of [e.u0 + t / 2, e.u1 - t / 2]) for (const cv of [e.v0 + t / 2, e.v1 - t / 2]) d.push({ pts: planeRect(woOnFace(e.o, f.n, 0, 0), f.n, cu, cv, t * 0.3, t * 0.3), mat: 'nail', color: pal.trim });
      f.decals = d;
    }
  }
  woWearChips(woFaceToward(faces, [0, 0, -1]), wear, pal.trim, rng);
  return woFolded([woPart('crate', faces)], lights);
}

export function woGenBarrel(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const R = Math.min(s.w, s.d) * 0.46;
  const H = s.h * 0.96;
  const style = String(p.style);
  const segs = Math.max(8, Math.min(20, Math.round(Number(p.staves) || 12)));
  const bulge = Math.max(0, Math.min(0.3, Number(p.bulge) || 0));
  const hoops = Math.max(0, Math.min(4, Math.round(Number(p.hoops) || 0)));
  const parts: SetPart[] = [];
  const lights: WorldObjectLight[] = [];
  function radiusAt(t: number): number {
    if (style === 'urn') {
      // foot → belly → neck → lip
      const belly = Math.sin(Math.PI * Math.min(1, t / 0.82));
      return R * (0.45 + 0.55 * belly * (0.8 + bulge));
    }
    if (style === 'drum') return R * 0.9;
    return R * (0.82 + bulge * 1.2 * Math.sin(Math.PI * t));
  }
  const rings = style === 'urn' ? 8 : style === 'drum' ? 2 : 6;
  const prof: P2[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    prof.push([radiusAt(style === 'urn' ? t * 0.92 : t), H * (style === 'urn' ? t * 0.92 : t)]);
  }
  const ringColors: string[] = [];
  for (let i = 0; i < prof.length; i++) ringColors.push(pal.main);
  if (style === 'urn') {
    const neck = prof[prof.length - 1] as P2;
    prof.push([neck[0] * 1.25, H * 0.97]);
    prof.push([neck[0] * 1.25, H]);
    prof.push([neck[0] * 0.85, H]);
    prof.push([neck[0] * 0.85, H * 0.9]);
    prof.push([0, H * 0.9]);
    ringColors[3] = pal.accent;
    ringColors[4] = pal.accent;
    ringColors.push(pal.light, pal.light, pal.light, pal.trim, pal.trim);
  }
  const mat = style === 'drum' ? 'metal' : style === 'urn' ? 'clay' : 'wood';
  const faces = woLathe(prof, segs, 0, 0, mat, pal.main, { ringColors, topMat: style === 'urn' ? 'slot' : mat + 'Top', topColor: style === 'urn' ? pal.trim : pal.light, rot: Math.PI / segs });
  for (const f of faces) {
    f.tone = rng.signed() * 0.04;
    if (style === 'urn' && f.color === pal.accent && f.pts.length === 4) {
      const a = f.pts[0] as V3;
      const b = f.pts[1] as V3;
      const c = f.pts[2] as V3;
      const d = f.pts[3] as V3;
      f.lines = [[a, [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2, (c[2] + d[2]) / 2], b]];
    }
    if (f.n[1] > 0.9 && style === 'barrel') {
      f.lines = woFaceLines(f, 'h', R / 2.2);
      f.decals = [{ pts: woEllipse3(R * 0.35, H + 0.001, -R * 0.2, R * 0.09, 8), mat: 'slot' }];
    }
    if (f.n[1] > 0.9 && style === 'drum') {
      f.decals = [{ pts: woEllipse3(R * 0.45, H + 0.001, -R * 0.3, R * 0.12, 8), mat: 'metal', color: pal.light }];
    }
  }
  parts.push(woPart(style, faces));
  // hoops / ribs / hazard band
  const bands: number[] = [];
  if (style === 'barrel') {
    const spots = [0.12, 0.88, 0.36, 0.64];
    for (let i = 0; i < hoops; i++) bands.push(spots[i] as number);
  } else if (style === 'drum') {
    const spots = [0.33, 0.67, 0.1, 0.9];
    for (let i = 0; i < hoops; i++) bands.push(spots[i] as number);
  }
  bands.forEach((t, i) => {
    const h0 = H * t - H * 0.035;
    const h1 = H * t + H * 0.035;
    const r0 = radiusAt(h0 / H) * 1.035;
    const r1 = radiusAt(h1 / H) * 1.035;
    const ring = woLathe([[r0, h0], [r1, h1]], segs, 0, 0, 'metal', style === 'drum' ? pal.dark : pal.trim, { cap: false, rot: Math.PI / segs });
    parts.push(woPart('hoop' + i, ring, { shadow: false }));
  });
  if (style === 'drum') {
    const h0 = H * 0.45;
    const h1 = H * 0.55;
    const ring = woLathe([[R * 0.905, h0], [R * 0.905, h1]], segs, 0, 0, 'paint', pal.accent, { cap: false, rot: Math.PI / segs });
    for (const f of ring) if (f.pts.length === 4) f.lines = [[f.pts[0] as V3, f.pts[2] as V3]];
    parts.push(woPart('hazard', ring, { shadow: false }));
  }
  const wear = Number(p.wear) || 0;
  if (wear > 0.3) woWearChips(woFaceToward(faces, [0, 0, -1]), wear, pal.dark, rng);
  return woFolded(parts, lights);
}

/** Horizontal ellipse (top-view) polygon at height y around (0, cz): rx across, rz in depth. */
export function woEllipse3(rx: number, y: number, cz: number, rz: number, n: number): V3[] {
  const pts: V3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([Math.cos(a) * rx, y, cz + Math.sin(a) * rz]);
  }
  return pts;
}

export function woGenChest(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const W = s.w * 0.9;
  const D = s.d * 0.66;
  const H = s.h * 0.8;
  const style = String(p.style);
  const open = Math.max(0, Math.min(1, Number(p.open) || 0));
  const Hb = H * 0.58;
  const Hl = H - Hb;
  const lights: WorldObjectLight[] = [];
  const parts: SetPart[] = [];
  const bodyMat = style === 'lockbox' ? 'metal' : 'wood';
  const body = woBox(-W / 2, W / 2, 0, Hb, -D / 2, D / 2, bodyMat, pal.main, 'slot', '#2E2218');
  const front = woFaceToward(body, [0, 0, -1]);
  const bands = Math.max(0, Math.min(3, Math.round(Number(p.bands) || 0)));
  const bandXs: number[] = [];
  for (let i = 0; i < bands; i++) bandXs.push(bands === 1 ? 0 : -W * 0.32 + (W * 0.64 * i) / (bands - 1));
  const metal = style === 'coffer' ? pal.trim : style === 'lockbox' ? pal.dark : '#C9A24D';
  for (const f of body) {
    if (f.n[1] > 0.9) continue;
    f.tone = rng.signed() * 0.04;
    if (style === 'coffer') f.lines = woFaceLines(f, 'v', 0.16, 0.02);
    else if (style === 'chest') f.lines = woFaceLines(f, 'h', Hb / 3);
    if (Math.abs(f.n[2]) > 0.9) {
      const e = woFaceExtent(f);
      for (const bx of bandXs) {
        const u = f.n[2] < 0 ? bx - e.o[0] : e.o[0] - bx;
        f.decals = (f.decals || []).concat([{ pts: [woOnFace(e.o, f.n, u - 0.05, e.v0), woOnFace(e.o, f.n, u + 0.05, e.v0), woOnFace(e.o, f.n, u + 0.05, e.v1), woOnFace(e.o, f.n, u - 0.05, e.v1)], mat: style === 'coffer' ? 'rope' : 'metal', color: metal }]);
      }
    }
  }
  if (front) {
    const o: V3 = [0, 0, -D / 2];
    if (style === 'lockbox') {
      woDecal(front, planeRect(o, front.n, 0, Hb - 0.04, W * 0.9, 0.04), 'glow', pal.glow);
      woDecal(front, planeRect(o, front.n, W * 0.28, Hb * 0.5, 0.2, 0.16), 'panel', '#1F2630', [[woOnFace(o, front.n, W * 0.28 - 0.06, Hb * 0.5), woOnFace(o, front.n, W * 0.28 + 0.06, Hb * 0.5)]]);
      lights.push({ x: 0, y: Hb, z: -D / 2 - 0.05, color: pal.glow, radius: 1.2, amount: 0.4 });
    } else {
      woDecal(front, planeRect(o, front.n, 0, Hb - 0.12, 0.2, 0.2), 'metal', style === 'coffer' ? pal.accent : '#E3C878');
      woDecal(front, planeRect(o, front.n, 0, Hb - 0.14, 0.04, 0.08), 'slot');
    }
  }
  woWearChips(front, Number(p.wear) || 0, pal.dark, rng);
  parts.push(woPart('body', body));
  // lid: rounded (chest), flat plank (coffer), chamfered (lockbox); hinged at the back top edge
  let prof: P2[];
  if (style === 'chest') {
    prof = [[-D / 2, 0], [D / 2, 0]];
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * Math.PI;
      prof.push([Math.cos(a) * (D / 2), Math.sin(a) * Hl]);
    }
    prof.splice(2, 1);
  } else if (style === 'lockbox') {
    prof = [[-D / 2, 0], [D / 2, 0], [D / 2, Hl * 0.6], [D / 2 - Hl * 0.35, Hl], [-D / 2 + Hl * 0.35, Hl], [-D / 2, Hl * 0.6]];
  } else {
    prof = [[-D / 2 - 0.03, 0], [D / 2 + 0.03, 0], [D / 2 + 0.03, Hl * 0.5], [-D / 2 - 0.03, Hl * 0.5]];
  }
  prof = prof.map((q) => [q[0], q[1] + Hb] as P2);
  let lid = extrudeProfile(prof, 'x', -W / 2 - 0.02, W / 2 + 0.02, { front: bodyMat, side: bodyMat, top: bodyMat, slope: bodyMat, color: pal.main, topColor: mixColor(pal.main, '#FFFFFF', 0.12) });
  for (const f of lid) {
    if (Math.abs(f.n[0]) > 0.9) continue;
    f.tone = rng.signed() * 0.04;
    if (f.pts.length === 4) {
      const a = f.pts[0] as V3;
      const b = f.pts[1] as V3;
      for (const bx of bandXs) {
        f.decals = (f.decals || []).concat([{ pts: [[bx - 0.05, a[1], a[2]], [bx - 0.05, b[1], b[2]], [bx + 0.05, b[1], b[2]], [bx + 0.05, a[1], a[2]]], mat: 'metal', color: metal }]);
      }
      if (style === 'coffer') f.lines = [[[-W / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [W / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]]];
    }
  }
  // the underside shows once the lid swings open
  lid.push({ pts: [[-W / 2, Hb, D / 2], [W / 2, Hb, D / 2], [W / 2, Hb, -D / 2], [-W / 2, Hb, -D / 2]], n: [0, -1, 0], mat: bodyMat, color: pal.dark });
  if (open > 0) lid = woRotateX(lid, Hb, D / 2, open * 1.95);
  parts.push(woPart('lid', lid, { shadow: false }));
  if (open > 0.15 && p.treasure !== false) {
    const gold = woLathe([[W * 0.3, Hb - 0.02], [W * 0.22, Hb + 0.08], [W * 0.08, Hb + 0.13], [0, Hb + 0.14]], 9, 0, 0, 'gold', '#F2C94C', { sz: D / W });
    for (const f of gold) f.lines = f.pts.length >= 3 ? [[f.pts[0] as V3, f.pts[1] as V3]] : undefined;
    parts.push(woPart('treasure', gold, { shadow: false }));
    // a few loose coins and a gem on the pile
    for (let k = 0; k < 4; k++) {
      const cx = (rng.next() - 0.5) * W * 0.42;
      const cz = (rng.next() - 0.5) * D * 0.35 - D * 0.05;
      const coin = woTranslate(woRotateX(woLathe([[0.06, 0], [0.06, 0.018], [0, 0.018]], 8, 0, 0, 'gold', '#FFD76A'), 0, 0, 0.5 + rng.signed() * 0.3), cx, Hb + 0.1 + rng.next() * 0.03, cz);
      parts.push(woPart('coin' + k, coin, { shadow: false }));
    }
    parts.push(woPart('gem', woLathe([[0.001, Hb + 0.1], [0.06, Hb + 0.15], [0.04, Hb + 0.2], [0, Hb + 0.21]], 6, W * 0.12, -D * 0.12, 'glow', '#E8486A'), { shadow: false }));
    lights.push({ x: 0, y: Hb + 0.2, z: 0, color: '#FFD873', radius: 1.4, amount: 0.6 * open });
  }
  return woFolded(parts, lights);
}

/** Carvings on a front face plane (origin at the object centre, z = face). Adds decals to `face`. */
export function woCarve(face: SetFace | null, o: V3, kind: string, cx: number, y0: number, y1: number, width: number, glow: number, pal: Loose, rng: Loose): void {
  if (!face || kind === 'none' || !kind) return;
  const n = face.n;
  const lit = glow > 0.05;
  const mat = lit ? 'glow' : 'carve';
  const col = lit ? pal.glow : mixColor(pal.dark, '#000000', 0.25);
  const decals: Loose[] = face.decals || [];
  const sw = Math.max(0.025, width * 0.06);
  function stroke(u0: number, v0: number, u1: number, v1: number, w?: number): void {
    decals.push({ pts: woStroke(o, n, u0, v0, u1, v1, w || sw), mat, color: col });
  }
  if (kind === 'runes') {
    const rows = Math.max(2, Math.floor((y1 - y0) / (width * 0.45)));
    const g = Math.min(width * 0.32, (y1 - y0) / rows * 0.7);
    for (let r = 0; r < rows; r++) {
      const cy = y1 - ((r + 0.5) * (y1 - y0)) / rows;
      const gx = cx + rng.signed() * width * 0.05;
      const t = Math.floor(rng.next() * 6);
      stroke(gx, cy - g / 2, gx, cy + g / 2);
      if (t === 0) { stroke(gx, cy + g / 2, gx + g * 0.45, cy + g * 0.1); stroke(gx, cy, gx + g * 0.45, cy - g * 0.35); }
      else if (t === 1) { stroke(gx - g * 0.4, cy + g * 0.3, gx + g * 0.4, cy - g * 0.3); }
      else if (t === 2) { stroke(gx, cy + g * 0.2, gx - g * 0.4, cy + g / 2); stroke(gx, cy + g * 0.2, gx + g * 0.4, cy + g / 2); }
      else if (t === 3) { stroke(gx, cy + g / 2, gx + g * 0.4, cy + g * 0.2); stroke(gx + g * 0.4, cy + g * 0.2, gx, cy - g * 0.05); }
      else if (t === 4) { stroke(gx - g * 0.35, cy - g / 2, gx + g * 0.35, cy + g / 2); stroke(gx + g * 0.35, cy - g / 2, gx - g * 0.35, cy + g / 2); }
      else { stroke(gx, cy - g * 0.1, gx + g * 0.4, cy - g / 2); stroke(gx, cy - g * 0.1, gx - g * 0.4, cy - g / 2); }
    }
  } else if (kind === 'spirals') {
    const spirals: Array<[number, number, number]> = [[cx, y0 + (y1 - y0) * 0.62, width * 0.3], [cx + width * 0.12, y0 + (y1 - y0) * 0.22, width * 0.17]];
    for (const sp of spirals) {
      let last: P2 | null = null;
      for (let i = 0; i <= 30; i++) {
        const a = i * 0.42;
        const r = sp[2] * (i / 30);
        const q: P2 = [sp[0] + Math.cos(a) * r, sp[1] + Math.sin(a) * r];
        if (last) stroke(last[0], last[1], q[0], q[1], sw * 0.9);
        last = q;
      }
    }
  } else if (kind === 'cross') {
    const cyc = y0 + (y1 - y0) * 0.7;
    stroke(cx, cyc - width * 0.28, cx, cyc + width * 0.28, sw * 1.4);
    stroke(cx - width * 0.17, cyc + width * 0.1, cx + width * 0.17, cyc + width * 0.1, sw * 1.4);
    for (let i = 0; i < 3; i++) {
      const ly = y0 + (y1 - y0) * (0.38 - i * 0.11);
      stroke(cx - width * 0.25, ly, cx + width * (0.1 + rng.next() * 0.15), ly, sw * 0.6);
    }
  } else if (kind === 'panel') {
    const pw = width * 0.7;
    const ph = (y1 - y0) * 0.7;
    const pcy = (y0 + y1) / 2;
    decals.push({ pts: planeRect(o, n, cx, pcy, pw, ph), mat: 'panel', color: mixColor(pal.dark, '#1a2430', 0.5) });
    for (let i = 0; i < 3; i++) stroke(cx - pw * 0.3, pcy + ph * (0.25 - i * 0.22), cx + pw * 0.3, pcy + ph * (0.25 - i * 0.22), sw * 0.8);
    decals.push({ pts: planeRect(o, n, cx + pw * 0.32, pcy - ph * 0.38, sw * 1.6, sw * 1.6), mat: 'glow', color: '#7CFF9A' });
    for (let i = 0; i < decals.length; i++) if (decals[i].mat === 'carve') decals[i] = Object.assign({}, decals[i], { mat: 'glow', color: pal.glow });
  } else if (kind === 'circuit') {
    for (let k = 0; k < 5; k++) {
      let u = cx + rng.signed() * width * 0.3;
      let v = y0 + rng.next() * (y1 - y0);
      for (let s2 = 0; s2 < 3; s2++) {
        const horizontal = s2 % 2 === 0;
        const len = (0.1 + rng.next() * 0.25) * width;
        const nu = horizontal ? u + (rng.next() < 0.5 ? -len : len) : u;
        const nv = horizontal ? v : Math.min(y1, Math.max(y0, v + (rng.next() < 0.5 ? -len : len)));
        stroke(u, v, nu, nv, sw * 0.7);
        u = nu;
        v = nv;
      }
      decals.push({ pts: planeRect(o, n, u, v, sw * 2.4, sw * 2.4), mat, color: col });
    }
  }
  face.decals = decals;
}

/** Moss blobs along the top of a face (and a few low tufts). */
export function woMoss(face: SetFace | null, o: V3, amount: number, x0: number, x1: number, yTop: number, yBase: number, color: string, rng: Loose): void {
  if (!face || !(amount > 0.02)) return;
  const decals: Loose[] = face.decals || [];
  const n = Math.round(2 + amount * 7);
  for (let i = 0; i < n; i++) {
    const u = x0 + rng.next() * (x1 - x0);
    const top = rng.next() < 0.7;
    const v = top ? yTop - rng.next() * (yTop - yBase) * 0.25 * amount : yBase + rng.next() * 0.15;
    const r = (0.06 + rng.next() * 0.12) * (0.6 + amount);
    const blob: V3[] = [];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const rr = r * (0.7 + rng.next() * 0.5);
      blob.push(woOnFace(o, face.n, u + Math.cos(a) * rr, v + Math.sin(a) * rr * 0.7));
    }
    decals.push({ pts: blob, mat: 'leaf', color: i % 3 === 0 ? mixColor(color, '#FFFFFF', 0.2) : color });
  }
  face.decals = decals;
}

export function woGenStone(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const shape = String(p.shape);
  const W = s.w * 0.8;
  const H = s.h * 0.98;
  const D = Math.min(s.d * 0.7, Math.max(0.25, W * 0.45));
  const lean = Number(p.lean) || 0;
  const taper = Math.max(0, Math.min(0.7, Number(p.taper) || 0));
  const glow = Math.max(0, Math.min(1, Number(p.glow) || 0));
  const moss = Math.max(0, Math.min(1, Number(p.moss) || 0));
  const mossColor = '#5E8A3C';
  const lights: WorldObjectLight[] = [];
  const parts: SetPart[] = [];
  const bw = W / 2;
  const tw = bw * (1 - taper);
  let faces: SetFace[] = [];
  let carveFace: SetFace | null = null;
  let o: V3 = [0, 0, -D / 2];
  if (shape === 'obelisk') {
    const r0 = bw * Math.SQRT2;
    const r1 = tw * Math.SQRT2 * 0.85;
    faces = woLathe([[r0, 0], [r0, H * 0.06], [r0 * 0.92, H * 0.08], [r1, H * 0.86], [0, H]], 4, 0, 0, 'stone', pal.main, { rot: Math.PI / 4, topColor: pal.light });
    carveFace = null;
    let best = -Infinity;
    for (const f of faces) if (f.n[2] < -0.6 && f.pts[0]![1] > H * 0.05) {
      const y = (f.pts[0] as V3)[1];
      if (y > best && y < H * 0.5) { best = y; carveFace = f; }
    }
    o = [0, 0, -bw];
    if (carveFace) {
      // the front face leans back: carve in its own plane from its lower-left corner
      const e = woFaceExtent(carveFace);
      woCarve(carveFace, e.o, String(p.carve), (e.u0 + e.u1) / 2, e.v0 + (e.v1 - e.v0) * 0.12, e.v0 + (e.v1 - e.v0) * 0.72, (e.u1 - e.u0) * 0.7, glow, pal, rng);
      carveFace = null;
    }
  } else if (shape === 'boulder') {
    // a faceted low-poly lump (plus a smaller shoulder lump) — reads as a chunky cardboard rock
    const R = Math.max(0.2, W / 2);
    const sz = Math.max(0.45, Math.min(1.3, (s.d * 0.85) / W));
    const lump = (cx: number, cz: number, r: number, h: number, rot: number): SetFace[] => woLathe([[r * 0.86, 0], [r, h * 0.22], [r * 0.97, h * 0.5], [r * 0.74, h * 0.8], [r * 0.34, h * 0.97], [0, h]], 8, cx, cz, 'stone', pal.main, { rot, sz, topColor: pal.light });
    faces = lump(0, 0, R, H * 0.92, rng.next() * 6);
    for (const f of faces) f.tone = rng.signed() * 0.09 + (f.n[0] > 0.3 ? -0.08 : f.n[0] < -0.3 ? 0.05 : 0);
    const side = rng.next() < 0.5 ? -1 : 1;
    const shoulder = lump(side * R * 0.72, -R * 0.2 * sz, R * 0.55, H * 0.5, rng.next() * 6);
    for (const f of shoulder) f.tone = rng.signed() * 0.09 - 0.03;
    parts.push(woPart('shoulder', shoulder, { shadow: false }));
    carveFace = null;
    let best = -Infinity;
    for (const f of faces) {
      const fy = f.pts.reduce((a, q) => a + q[1], 0) / f.pts.length;
      const score = -f.n[2] - Math.abs(fy / H - 0.45);
      if (f.pts.length >= 4 && score > best) { best = score; carveFace = f; }
    }
    if (carveFace && String(p.carve) !== 'none') {
      const e = woFaceExtent(carveFace);
      woCarve(carveFace, e.o, String(p.carve), (e.u0 + e.u1) / 2, e.v0 + (e.v1 - e.v0) * 0.15, e.v0 + (e.v1 - e.v0) * 0.85, (e.u1 - e.u0) * 0.8, glow, pal, rng);
    }
    if (moss > 0) for (const f of faces.concat(shoulder)) if (f.n[1] > 0.45) f.color = mixColor(f.color || pal.light, mossColor, 0.6 * moss);
    woWearChips(carveFace, (Number(p.wear) || 0) * 0.6, pal.dark, rng);
    if (glow > 0.05) lights.push({ x: 0, y: H * 0.5, z: -R * sz - 0.15, color: pal.glow, radius: 2.2 + H * 0.3, amount: glow * 1.1 });
    parts.unshift(woPart('boulder', faces));
    return woFolded(parts, lights);
  } else if (shape === 'cairn') {
    let y = 0;
    let r = Math.min(bw, s.d * 0.45);
    let i = 0;
    while (y < H * 0.96 && i < 9) {
      const h = Math.max(0.12, r * (0.38 + rng.next() * 0.2));
      const ox = rng.signed() * r * 0.12;
      const ring = woLathe([[r * 0.85, y], [r, y + h * 0.45], [r * 0.86, y + h], [0, y + h]], 7, ox, rng.signed() * 0.03, 'stone', i % 2 ? pal.main : mixColor(pal.main, pal.light, 0.35), { rot: rng.next(), sz: 0.8, topColor: pal.light });
      parts.push(woPart('cairn' + i, ring, i === 0 ? undefined : { shadow: false }));
      y += h * 0.94;
      r *= 0.78 + rng.next() * 0.06;
      i++;
    }
    if (glow > 0) lights.push({ x: 0, y: H * 0.5, z: -0.3, color: pal.glow, radius: 2, amount: glow });
    return woFolded(parts, lights);
  } else {
    let prof: P2[] = [];
    if (shape === 'slab') {
      const c = W * 0.12;
      prof = [[-bw, 0], [bw, 0], [bw * 0.98, H - c * 1.3], [tw - c, H], [-tw + c * 0.5, H * 0.985], [-bw * 0.99, H - c]];
    } else if (shape === 'headstone') {
      prof = [[-bw, 0], [bw, 0], [bw, H - bw]];
      for (let i = 1; i < 10; i++) {
        const a = (i / 10) * Math.PI;
        prof.push([Math.cos(a) * bw, H - bw + Math.sin(a) * bw]);
      }
      prof.push([-bw, H - bw]);
    } else {
      // menhir: tapered with a rounded, slightly irregular top
      prof = [[-bw, 0], [bw, 0], [bw * 0.96 - (bw - tw) * 0.3, H * 0.45], [tw, H * 0.8]];
      for (let i = 1; i < 6; i++) {
        const a = (i / 6) * Math.PI;
        prof.push([Math.cos(a) * tw * (0.95 + rng.signed() * 0.06), H * 0.8 + Math.sin(a) * H * 0.2 * (0.9 + rng.next() * 0.1)]);
      }
      prof.push([-tw, H * 0.78], [-bw * 0.97 + (bw - tw) * 0.25, H * 0.42]);
    }
    prof = prof.map((q) => [q[0] + lean * q[1], q[1]] as P2);
    faces = extrudeProfile(prof, 'z', -D / 2, D / 2, { front: 'stone', side: 'stone', top: 'stoneTop', slope: 'stoneTop', color: pal.main, topColor: pal.light });
    carveFace = woFaceToward(faces, [0, 0, -1]);
    for (const f of faces) f.tone = rng.signed() * 0.05;
    if (carveFace) {
      const cy0 = H * 0.16;
      const cy1 = shape === 'headstone' ? H - bw * 0.9 : H * 0.76;
      woCarve(carveFace, o, String(p.carve), lean * H * 0.45, cy0, cy1, Math.min(W, tw * 2 + 0.1) * 0.85, glow, pal, rng);
      // a printed darker side half for volume
      woDecal(carveFace, [[bw * 0.35 + lean * 0, 0, -D / 2], [bw, 0, -D / 2], [tw + lean * H * 0.8, H * 0.8, -D / 2], [tw * 0.4 + lean * H, H, -D / 2]], 'shade', mixColor(pal.main, '#000000', 0.12));
      const d = carveFace.decals || [];
      const shade = d.pop();
      if (shade) d.unshift(shade);
      carveFace.decals = d;
    }
  }
  if (moss > 0) {
    woMoss(carveFace, o, moss, -bw * 0.9 + lean * H * 0.5, bw * 0.9 + lean * H * 0.5, H * 0.95, 0.02, mossColor, rng);
    for (const f of faces) if (f.n[1] > 0.5) f.color = mixColor(f.color || pal.light, mossColor, 0.55 * moss);
  }
  if (p.ivy && carveFace) {
    const decals: Loose[] = carveFace.decals || [];
    let u = bw * 0.7;
    let v = 0;
    const vineCol = '#3E6E32';
    while (v < H * 0.85) {
      const nu = u + rng.signed() * 0.12 - 0.03;
      const nv = v + 0.14 + rng.next() * 0.08;
      decals.push({ pts: woStroke(o, carveFace.n, u + lean * v, v, nu + lean * nv, nv, 0.03), mat: 'leaf', color: vineCol });
      const side = rng.next() < 0.5 ? -1 : 1;
      const lu = nu + lean * nv + side * 0.07;
      decals.push({ pts: [woOnFace(o, carveFace.n, lu - 0.06, nv), woOnFace(o, carveFace.n, lu, nv + 0.05), woOnFace(o, carveFace.n, lu + 0.06, nv), woOnFace(o, carveFace.n, lu, nv - 0.05)], mat: 'leaf', color: '#5E9A4A' });
      u = nu;
      v = nv;
    }
    carveFace.decals = decals;
  }
  woWearChips(carveFace, (Number(p.wear) || 0) * 0.6, pal.dark, rng);
  if (glow > 0.05) lights.push({ x: lean * H * 0.5, y: H * 0.5, z: -D / 2 - 0.15, color: pal.glow, radius: 2.2 + H * 0.3, amount: glow * 1.1 });
  parts.push(woPart(shape, faces));
  return woFolded(parts, lights);
}

/** Two roof panels over a ridge along x: from eaves height y0 to ridge y1, depth half-width hd, overhang o. */
export function woGableRoof(x0: number, x1: number, y0: number, y1: number, hd: number, o: number, color: string, lines: boolean): SetFace[] {
  const slope = Math.hypot(hd, y1 - y0) || 1;
  const ny = hd / slope;
  const nz = (y1 - y0) / slope;
  const ey = (o * (y1 - y0)) / slope;
  const ez = (o * hd) / slope;
  const front: V3[] = [[x0 - o, y0 - ey, -hd - ez], [x1 + o, y0 - ey, -hd - ez], [x1 + o, y1 + 0.02, 0], [x0 - o, y1 + 0.02, 0]];
  const back: V3[] = [[x1 + o, y0 - ey, hd + ez], [x0 - o, y0 - ey, hd + ez], [x0 - o, y1 + 0.02, 0], [x1 + o, y1 + 0.02, 0]];
  const f: SetFace = { pts: front, n: [0, ny, -nz], mat: 'roof', color, twoSided: true };
  const b: SetFace = { pts: back, n: [0, ny, nz], mat: 'roof', color, twoSided: true };
  if (lines) {
    f.lines = patternLines('shingle', front, f.n, 'roofF');
    b.lines = patternLines('shingle', back, b.n, 'roofB');
  }
  return [f, b];
}

export function woGenWell(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const style = String(p.style);
  const R = Math.min(s.w, s.d) * 0.46;
  const H = s.h;
  const parts: SetPart[] = [];
  const lights: WorldObjectLight[] = [];
  if (style === 'pump') {
    const base = woLathe([[R * 0.8, 0], [R * 0.8, 0.18], [R * 0.6, 0.24], [0, 0.24]], 10, 0, 0, 'metal', pal.dark, { topColor: pal.main });
    parts.push(woPart('base', base));
    const col = woBox(-0.14, 0.14, 0.2, H * 0.72, -0.14, 0.14, 'metal', pal.main, 'metal', pal.light);
    const front = woFaceToward(col, [0, 0, -1]);
    woDecal(front, planeRect([0, 0, -0.14], [0, 0, -1], 0, H * 0.5, 0.16, 0.16), 'glow', pal.glow);
    parts.push(woPart('column', col, { shadow: false }));
    const spout = woBox(-0.42, -0.1, H * 0.56, H * 0.64, -0.06, 0.06, 'metal', pal.dark);
    parts.push(woPart('spout', spout, { shadow: false }));
    const handle = woRotateX(woBox(0.12, 0.2, H * 0.7, H * 0.74, -0.05, 0.5, 'metal', pal.trim), H * 0.72, 0, -0.5);
    parts.push(woPart('handle', handle, { shadow: false }));
    lights.push({ x: 0, y: H * 0.5, z: -0.2, color: pal.glow, radius: 1.3, amount: 0.5 });
    return woFolded(parts, lights);
  }
  const Hr = Math.min(H * 0.36, 0.85);
  const Ri = R * 0.74;
  const water = '#3F86B3';
  const ringMat = style === 'wood' ? 'wood' : 'stone';
  const ring = woLathe([[R, 0], [R, Hr], [Ri, Hr], [Ri, Hr * 0.55], [0, Hr * 0.55]], style === 'wood' ? 12 : 10, 0, 0, ringMat, pal.main, {
    ringColors: [pal.main, pal.light, mixColor(pal.dark, '#000000', 0.3), water], ringMats: [ringMat, ringMat + 'Top', ringMat, 'water'], cap: false,
  });
  for (const f of ring) {
    if (f.mat === ringMat && Math.abs(f.n[1]) < 0.5) {
      if (style === 'wood') f.lines = undefined;
      else f.lines = patternLines('brick', f.pts, f.n, 'well' + hashSeed(JSON.stringify(f.pts[0])));
    }
    if (f.mat === 'water') f.lines = [[[-Ri * 0.5, Hr * 0.55, -Ri * 0.1], [Ri * 0.2, Hr * 0.55, -Ri * 0.1]]];
  }
  parts.push(woPart('ring', ring));
  if (style === 'wood') {
    for (const t of [0.25, 0.8]) parts.push(woPart('hoop' + t, woLathe([[R * 1.02, Hr * t - 0.04], [R * 1.02, Hr * t + 0.04]], 12, 0, 0, 'metal', pal.trim, { cap: false }), { shadow: false }));
  }
  if (p.roof !== false) {
    const postMat = 'wood';
    const postCol = '#7A5234';
    for (const side of [-1, 1]) {
      const px = side * R * 0.9;
      parts.push(woPart('post' + side, woBox(px - 0.07, px + 0.07, Hr * 0.6, H * 0.8, -0.07, 0.07, postMat, postCol), { shadow: false }));
    }
    const winch = woLatheX([[0.07, -R * 0.9], [0.07, R * 0.9]], 8, H * 0.62, 0, 'wood', '#8A6242', 'wood', '#C79A6B');
    parts.push(woPart('winch', winch, { shadow: false }));
    const crank = woBox(R * 0.9, R * 0.9 + 0.04, H * 0.55, H * 0.66, -0.02, 0.02, 'metal', pal.trim);
    parts.push(woPart('crank', crank, { shadow: false }));
    parts.push(woPart('roof', woGableRoof(-R * 1.05, R * 1.05, H * 0.76, H, R * 0.75, 0.08, style === 'wood' ? '#8A5A44' : '#C8553D', true), { shadow: false }));
    if (p.bucket !== false) {
      const by = H * 0.42;
      parts.push(woPart('rope', woBox(-0.012, 0.012, by + 0.22, H * 0.62, -0.012, 0.012, 'rope', '#C9A065'), { shadow: false }));
      const bucket = woLathe([[0.1, by], [0.13, by + 0.22], [0.11, by + 0.22], [0, by + 0.22]], 8, 0, 0, 'wood', '#9C6B43', { topMat: 'slot', topColor: '#2E2218' });
      parts.push(woPart('bucket', bucket, { shadow: false }));
    }
  }
  void rng;
  return woFolded(parts, lights);
}

export function woGenTent(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const style = String(p.style);
  const W = s.w * 0.95;
  const D = s.d * 0.95;
  const H = s.h * 0.95;
  const open = Math.max(0, Math.min(1, Number(p.open) || 0));
  const parts: SetPart[] = [];
  const lights: WorldObjectLight[] = [];
  if (style === 'pod') {
    const R = Math.min(W, D) / 2;
    const prof: P2[] = [];
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * (Math.PI / 2);
      prof.push([Math.cos(a) * R, Math.sin(a) * Math.min(H, R * 1.1)]);
    }
    const dome = woLathe(prof, 12, 0, 0, 'cloth', pal.main, { topColor: pal.light });
    for (const f of dome) if (f.pts.length === 4) f.lines = [[f.pts[0] as V3, f.pts[3] as V3]];
    parts.push(woPart('dome', dome));
    const dh = Math.min(H, R) * 0.62;
    const door = woBox(-R * 0.28, R * 0.28, 0, dh, -R - 0.06, -R + 0.25, 'metal', pal.dark, 'metal', pal.main);
    const df = woFaceToward(door, [0, 0, -1]);
    woDecal(df, planeRect([0, 0, -R - 0.06], [0, 0, -1], 0, dh * 0.48, R * 0.38, dh * 0.8), open > 0.5 ? 'glow' : 'panel', open > 0.5 ? pal.glow : mixColor(pal.dark, '#000000', 0.3));
    parts.push(woPart('door', door, { shadow: false }));
    const ant = woBox(R * 0.3 - 0.015, R * 0.3 + 0.015, Math.min(H, R) * 0.8, Math.min(H, R) * 1.25, -0.015, 0.015, 'metal', pal.trim);
    parts.push(woPart('antenna', ant, { shadow: false }));
    lights.push({ x: 0, y: dh * 0.5, z: -R - 0.1, color: pal.glow, radius: 1.6, amount: open > 0.5 ? 0.7 : 0.2 });
    return woFolded(parts, lights);
  }
  if (style === 'stall') {
    // market stall: a counter under a striped awning on four posts, with goods on top
    const ch = Math.min(1, H * 0.38);
    const counter = woBox(-W / 2, W / 2, 0, ch, -D / 2, -D / 2 + Math.min(0.8, D * 0.5), 'wood', '#A77B52', 'woodTop', '#D9B38C');
    const cf = woFaceToward(counter, [0, 0, -1]);
    if (cf) cf.lines = woFaceLines(cf, 'v', 0.3);
    parts.push(woPart('counter', counter));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(woPart('post' + sx + sz, woBox(sx * (W / 2 - 0.06) - 0.05, sx * (W / 2 - 0.06) + 0.05, 0, H * (sz < 0 ? 0.82 : 0.95), sz * (D / 2 - 0.06) - 0.05, sz * (D / 2 - 0.06) + 0.05, 'wood', '#6E4A2E'), { shadow: false }));
    const stripes = Math.max(4, Math.round(W / 0.35));
    const rise = H * 0.2;
    const run = D + 0.25;
    const rl = Math.hypot(rise, run);
    const n: V3 = [0, run / rl, -rise / rl];
    const roof: SetFace[] = [];
    for (let k = 0; k < stripes; k++) {
      const xa = -W / 2 - 0.1 + ((W + 0.2) * k) / stripes;
      const xb = -W / 2 - 0.1 + ((W + 0.2) * (k + 1)) / stripes;
      roof.push({ pts: [[xa, H * 0.8, -D / 2 - 0.25], [xb, H * 0.8, -D / 2 - 0.25], [xb, H, D / 2], [xa, H, D / 2]], n, mat: 'cloth', color: k % 2 ? '#F4EFE6' : pal.accent, twoSided: true });
    }
    parts.push(woPart('awning', roof, { shadow: false }));
    const goods = ['#E0533D', '#F2C94C', '#7CBF4A', '#E9873A'];
    for (let k = 0; k < Math.max(3, Math.round(W / 0.3)); k++) {
      const gx = -W / 2 + 0.2 + rng.next() * (W - 0.4);
      const gz = -D / 2 + 0.15 + rng.next() * Math.min(0.5, D * 0.3);
      parts.push(woPart('good' + k, woLathe([[0.09, ch], [0.11, ch + 0.08], [0.07, ch + 0.16], [0, ch + 0.17]], 7, gx, gz, 'paint', goods[k % goods.length] as string), { shadow: false }));
    }
    return woFolded(parts, lights);
  }
  if (style === 'leanto') {
    // a hide lean-to seen from the side: the hide slopes from a pole frame on the left down to the ground on
    // the right; its open end faces the camera (a dark triangle with a bedroll inside)
    const sheet = extrudeProfile([[-W / 2, 0], [W / 2, 0], [-W / 2, H]], 'z', -D / 2, D / 2, { front: 'cloth', side: 'cloth', slope: 'cloth', top: 'cloth', color: pal.main, topColor: pal.main });
    for (const f of sheet) {
      if (f.n[1] > 0.3) {
        f.lines = woFaceLines(f, 'h', D / 3);
        f.decals = [{ pts: woEllipse3Face(f, 0.3, 0.5, 0.16, 0.18), mat: 'cloth', color: pal.light }];
      }
    }
    const opening = woFaceToward(sheet, [0, 0, -1]);
    if (opening) {
      const z = -D / 2 - 0.005;
      const t = 0.1;
      woDecal(opening, [[-W / 2 + t, 0, z], [W / 2 - t * 2.4, 0, z], [-W / 2 + t, H - t * 2.4, z]], 'slot', '#2E2218');
      woDecal(opening, [[-W / 2 + 0.15, 0, z], [-W / 2 + 0.15 + W * 0.4, 0, z], [-W / 2 + 0.15 + W * 0.34, 0.2, z], [-W / 2 + 0.15, 0.22, z]], 'cloth', '#B08A5E', [[[-W / 2 + 0.22, 0.11, z], [-W / 2 + 0.1 + W * 0.36, 0.11, z]]]);
    }
    parts.push(woPart('sheet', sheet));
    for (const zz of [-D / 2, D / 2]) {
      parts.push(woPart('pole' + zz, woBox(-W / 2 - 0.1, -W / 2, 0, H * 1.12, zz - 0.05, zz + 0.05, 'wood', '#7A5234'), { shadow: false }));
      parts.push(woPart('tip' + zz, woTranslate(woRotateZ(woBox(-0.03, 0.03, -0.16, 0.16, -0.03, 0.03, 'wood', '#7A5234'), 0, 0, 0.7), -W / 2 - 0.05, H * 1.06, zz), { shadow: false }));
    }
    parts.push(woPart('ridge', woBox(-W / 2 - 0.09, -W / 2 - 0.01, H * 0.98, H * 1.06, -D / 2 - 0.15, D / 2 + 0.15, 'wood', '#6A462C'), { shadow: false }));
    // stones holding the hide down along its low edge
    for (let k = 0; k < 3; k++) {
      const sz = -D * 0.35 + k * D * 0.35 + rng.signed() * 0.05;
      parts.push(woPart('stone' + k, woLathe([[0.14, 0], [0.12, 0.1], [0, 0.14]], 6, W / 2 + 0.06, sz, 'stone', '#8C8578', { rot: rng.next(), topColor: '#A8A194' }), { shadow: false }));
    }
    void rng;
    return woFolded(parts, lights);
  }
  const prism = extrudeProfile([[-W / 2, 0], [W / 2, 0], [0, H]], 'z', -D / 2, D / 2, { front: 'cloth', side: 'cloth', slope: 'cloth', top: 'cloth', color: pal.main, topColor: pal.main });
  const front = woFaceToward(prism, [0, 0, -1]);
  for (const f of prism) if (f !== front && f.n[2] < 0.9) f.lines = woFaceLines(f, 'v', D / 3);
  if (front) {
    const z = -D / 2;
    const dw = W * 0.3;
    const dh = H * 0.72;
    woDecal(front, [[-dw, 0, z], [dw, 0, z], [0, dh, z]], 'slot', '#2E2218');
    const flap = open * dw;
    woDecal(front, [[dw - flap, 0, z], [dw + 0.02, 0, z], [0, dh, z]], 'cloth', pal.light, [[[0, dh, z], [dw * 0.6, 0, z]]]);
    woDecal(front, [[-dw, 0, z], [-dw + (dw - flap) * 0.2, 0, z], [0, dh, z]], 'cloth', pal.dark);
    woDecal(front, [[-W * 0.48, 0.02, z], [W * 0.48, 0.02, z], [W * 0.44, 0.12, z], [-W * 0.44, 0.12, z]], 'cloth', pal.accent);
  }
  parts.push(woPart('tent', prism));
  for (const zz of [-D / 2 - 0.02, D / 2 + 0.02]) {
    parts.push(woPart('pole' + zz, woBox(-0.035, 0.035, H * 0.92, H + 0.16, zz - 0.035, zz + 0.035, 'wood', '#7A5234'), { shadow: false }));
  }
  return woFolded(parts, lights);
}

/** A small ellipse on a face plane: centre (fu, fv) as fractions of the face extent, radii (ru, rv). */
export function woEllipse3Face(face: SetFace, fu: number, fv: number, ru: number, rv: number): V3[] {
  const e = woFaceExtent(face);
  const cu = e.u0 + (e.u1 - e.u0) * fu;
  const cv = e.v0 + (e.v1 - e.v0) * fv;
  const pts: V3[] = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    pts.push(woOnFace(e.o, face.n, cu + Math.cos(a) * ru, cv + Math.sin(a) * rv));
  }
  return pts;
}

export function woGenLog(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const style = String(p.style);
  const parts: SetPart[] = [];
  const moss = Math.max(0, Math.min(1, Number(p.moss) || 0));
  const mossColor = '#5E8A3C';
  function rings(face: SetFace | null, r: number): void {
    if (!face) return;
    const c: V3 = [0, 0, 0];
    face.pts.forEach((q) => { c[0] += q[0] / face.pts.length; c[1] += q[1] / face.pts.length; c[2] += q[2] / face.pts.length; });
    const lines: V3[][] = [];
    for (const k of [0.35, 0.65]) {
      const ring: V3[] = [];
      for (let i = 0; i <= 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ring.push(woOnFace(c, face.n, Math.cos(a) * r * k, Math.sin(a) * r * k));
      }
      lines.push(ring);
    }
    face.lines = lines;
  }
  if (style === 'stump') {
    const R = Math.min(s.w, s.d) * 0.4;
    const H = s.h * 0.6;
    const stump = woLathe([[R * 1.25, 0], [R, H * 0.3], [R * 0.96, H], [0, H]], 10, 0, 0, 'wood', pal.main, { topMat: 'woodTop', topColor: pal.accent });
    for (const f of stump) if (f.n[1] < 0.9 && f.pts.length === 4) f.lines = [[f.pts[0] as V3, f.pts[3] as V3]];
    rings(stump[stump.length - 1] as SetFace, R);
    if (moss > 0) for (const f of stump) if (f.n[1] > 0.9) f.color = mixColor(pal.accent, mossColor, 0.4 * moss);
    parts.push(woPart('stump', stump));
    return woFolded(parts, []);
  }
  if (style === 'woodpile') {
    const L = s.d * 0.8;
    const r = Math.min(0.16, s.h / 5);
    const rows = Math.max(1, Math.min(4, Math.floor(s.h / (r * 1.8))));
    let i = 0;
    for (let row = 0; row < rows; row++) {
      const count = Math.max(1, Math.floor((s.w * 0.9) / (r * 2)) - row);
      for (let k = 0; k < count; k++) {
        const x = (k - (count - 1) / 2) * r * 2.02;
        const y = r + row * r * 1.75;
        let log = woLatheX([[r * (0.92 + rng.next() * 0.1), -L / 2], [r, L / 2]], 7, y, 0, 'wood', i % 2 ? pal.main : pal.dark, 'woodTop', pal.accent);
        log = woRotateY(log, 0, 0, Math.PI / 2);
        log = woTranslate(log, x, 0, rng.signed() * 0.05);
        const cap = woFaceToward(log, [0, 0, -1]);
        rings(cap, r);
        parts.push(woPart('log' + i, log, i === 0 ? undefined : { shadow: false }));
        i++;
      }
    }
    return woFolded(parts, []);
  }
  const L = s.w * 0.92;
  const r = Math.min(s.h, s.d) * 0.42;
  let log = woLatheX([[r * 0.92, -L / 2], [r, -L * 0.1], [r * 0.95, L / 2]], 10, r, 0, 'wood', pal.main, 'woodTop', pal.accent);
  for (const f of log) {
    if (Math.abs(f.n[0]) > 0.9) continue;
    f.tone = rng.signed() * 0.05;
    if (moss > 0 && f.n[1] > 0.5) f.color = mixColor(pal.main, mossColor, 0.55 * moss);
  }
  rings(woFaceToward(log, [-1, 0, 0]), r);
  rings(woFaceToward(log, [1, 0, 0]), r);
  // turned a little so one cut end (with its rings) faces the camera
  log = woRotateY(log, 0, 0, 0.42);
  parts.push(woPart('log', log));
  const branches = Math.max(0, Math.min(3, Math.round(Number(p.branches) || 0)));
  for (let i = 0; i < branches; i++) {
    const bx = -L * 0.3 + (L * 0.6 * (i + 0.5)) / branches + rng.signed() * 0.1;
    const br = r * 0.3;
    const stub = woRotateY(woLathe([[br, r * 1.5], [br * 0.8, r * 2.2], [0, r * 2.2]], 6, bx, 0, 'wood', pal.dark, { topColor: pal.accent }), 0, 0, 0.42);
    parts.push(woPart('branch' + i, stub, { shadow: false }));
  }
  return woFolded(parts, []);
}

export function woGenRuin(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const style = String(p.style);
  const W = s.w * 0.96;
  const H = s.h;
  const D = Math.min(s.d * 0.6, 0.7);
  const jag = Math.max(0, Math.min(1, Number(p.jag) || 0));
  const moss = Math.max(0, Math.min(1, Number(p.moss) || 0));
  const parts: SetPart[] = [];
  const lights: WorldObjectLight[] = [];
  if (style === 'barrow') {
    const n = Math.max(2, Math.round(W / 0.9));
    const heights: number[] = [];
    for (let i = 0; i < n; i++) {
      const x = -W / 2 + (W * (i + 0.5)) / n;
      const h = H * (0.55 + rng.next() * 0.35) * (i === 0 || i === n - 1 ? 0.85 : 1);
      heights.push(h);
      const sw = (W / n) * 0.36;
      const prof: P2[] = [[x - sw, 0], [x + sw, 0], [x + sw * 0.8, h * 0.85], [x + sw * 0.2, h], [x - sw * 0.6, h * 0.95], [x - sw * 0.9, h * 0.7]];
      const st = extrudeProfile(prof, 'z', -D / 2, D / 2, { front: 'stone', side: 'stone', top: 'stoneTop', slope: 'stoneTop', color: i % 2 ? pal.main : mixColor(pal.main, pal.light, 0.3), topColor: pal.light });
      woMoss(woFaceToward(st, [0, 0, -1]), [0, 0, -D / 2], moss, x - sw, x + sw, h, 0.02, '#5E8A3C', rng);
      parts.push(woPart('stone' + i, st, i === 0 ? undefined : { shadow: false }));
    }
    if (n >= 2) {
      const top = Math.min(heights[0] as number, heights[1] as number);
      const x0 = -W / 2 + (W * 0.5) / n - 0.15;
      const x1 = -W / 2 + (W * 1.5) / n + 0.15;
      const cap = woBox(x0, x1, top, top + H * 0.16, -D / 2 - 0.05, D / 2 + 0.05, 'stone', pal.dark, 'stoneTop', pal.light);
      parts.push(woPart('capstone', cap, { shadow: false }));
    }
    return woFolded(parts, lights);
  }
  const steps = Math.max(4, Math.round(W / 0.35));
  const prof: P2[] = [[-W / 2, 0], [W / 2, 0]];
  for (let i = steps; i >= 0; i--) {
    const x = -W / 2 + (W * i) / steps;
    const t = i / steps;
    const broken = H * (1 - jag * (0.25 + 0.55 * Math.abs(Math.sin(t * 2.7 + rng.next() * 0.6)) * rng.next()));
    prof.push([x, Math.max(H * 0.25, Math.round(broken / 0.18) * 0.18)]);
    if (i > 0 && style === 'blocks') prof.push([x - (W / steps) * 0.5, Math.max(H * 0.25, Math.round(broken / 0.18) * 0.18)]);
  }
  const isMetal = style === 'bulkhead';
  const wall = extrudeProfile(prof, 'z', -D / 2, D / 2, { front: isMetal ? 'metal' : 'stone', side: isMetal ? 'metal' : 'stone', top: isMetal ? 'metal' : 'stoneTop', slope: isMetal ? 'metal' : 'stoneTop', color: pal.main, topColor: pal.light });
  for (const f of wall) {
    if (Math.abs(f.n[1]) > 0.5) continue;
    if (isMetal) {
      f.lines = woFaceLines(f, 'v', 0.6);
    } else f.lines = patternLines('brick', f.pts, f.n, 'ruin' + f.n.join());
  }
  const front = woFaceToward(wall, [0, 0, -1]);
  if (isMetal && front) {
    const o: V3 = [0, 0, -D / 2];
    for (let x = -W / 2 + 0.12; x < W / 2; x += 0.3) for (const y of [0.12, H * 0.5]) woDecal(front, planeRect(o, front.n, x, y, 0.05, 0.05), 'nail', pal.light);
    woDecal(front, planeRect(o, front.n, 0, 0.3, W * 0.9, 0.14), 'paint', pal.accent, woFaceLines({ pts: planeRect(o, front.n, 0, 0.3, W * 0.9, 0.14), n: front.n, mat: 'x' }, 'v', 0.12));
  }
  woMoss(front, [0, 0, -D / 2], moss, -W / 2, W / 2, H * 0.9, 0.02, '#5E8A3C', rng);
  woWearChips(front, Number(p.wear) || 0, pal.dark, rng);
  parts.push(woPart('wall', wall));
  const rubble = Math.max(0, Math.min(6, Math.round(Number(p.rubble) || 0)));
  for (let i = 0; i < rubble; i++) {
    const rs = 0.1 + rng.next() * 0.14;
    const rx = -W / 2 + rng.next() * W;
    const rz = -D / 2 - 0.15 - rng.next() * 0.35;
    let b = woBox(rx - rs, rx + rs, 0, rs * 1.2, rz - rs, rz + rs, isMetal ? 'metal' : 'stone', isMetal ? pal.dark : mixColor(pal.main, pal.dark, rng.next()), isMetal ? 'metal' : 'stoneTop', pal.light);
    b = woRotateY(b, rx, rz, rng.next() * 1.2);
    parts.push(woPart('rubble' + i, b, { shadow: false }));
  }
  return woFolded(parts, lights);
}

export function woGenHouse(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const style = String(p.style);
  const night = (Number(p.night) || 0) > 0.5;
  const W = s.w * 0.92;
  const D = s.d * 0.85;
  const H = s.h;
  const wear = Math.max(0, Math.min(1, Number(p.wear) || 0));
  const parts: SetPart[] = [];
  const lights: WorldObjectLight[] = [];
  const chimneyFx: Loose[] = [];
  const warm = '#FFC86B';
  if (style === 'homestead') {
    const Hw = H * 0.62;
    const prof: P2[] = [[-W / 2, 0], [W / 2, 0], [W / 2, Hw * 0.85], [W / 2 - 0.25, Hw], [-W / 2 + 0.25, Hw], [-W / 2, Hw * 0.85]];
    const body = extrudeProfile(prof, 'z', -D / 2, D / 2, { front: 'metal', side: 'metal', top: 'metal', slope: 'metal', color: pal.main, topColor: pal.light });
    for (const f of body) if (Math.abs(f.n[1]) < 0.5) f.lines = woFaceLines(f, 'v', 0.5);
    const front = woFaceToward(body, [0, 0, -1]);
    const o: V3 = [0, 0, -D / 2];
    if (front) {
      woDecal(front, planeRect(o, front.n, -W * 0.22, Hw * 0.36, W * 0.18, Hw * 0.72), 'door', night ? '#3A3040' : pal.dark);
      for (const wx of [W * 0.12, W * 0.32]) woDecal(front, planeRect(o, front.n, wx, Hw * 0.55, W * 0.14, Hw * 0.24), night ? 'glow' : 'window', night ? pal.glow : '#2E3A48');
    }
    woWearChips(front, wear, pal.dark, rng);
    parts.push(woPart('body', body));
    const panel = woRotateX(woBox(-W * 0.35, W * 0.35, Hw + 0.02, Hw + 0.06, -D * 0.3, D * 0.3, 'panel', '#24344A', 'panel', '#2E4A6A'), Hw, 0, -0.35);
    for (const f of panel) if (f.n[1] > 0.5) f.lines = woFaceLines(f, 'v', W * 0.14);
    parts.push(woPart('solar', panel, { shadow: false }));
    parts.push(woPart('mast', woBox(W * 0.4 - 0.03, W * 0.4 + 0.03, Hw, H, D * 0.2 - 0.03, D * 0.2 + 0.03, 'metal', pal.trim), { shadow: false }));
    if (night) lights.push({ x: W * 0.2, y: Hw * 0.55, z: -D / 2 - 0.2, color: pal.glow, radius: 3, amount: 0.8, flicker: 0.6 });
    return woFolded(parts, lights);
  }
  const longhouse = style === 'longhouse';
  const floors = longhouse ? 1 : Math.max(1, Math.min(3, Math.round(Number(p.floors) || 1)));
  const Hw = longhouse ? H * 0.32 : H * (floors > 1 ? 0.62 : 0.5);
  const roofH = H - Hw;
  const wallMat = longhouse ? 'wood' : p.material === 'stone' || p.material === 'sandstone' || p.material === 'mossystone' ? 'stone' : 'wall';
  const walls = extrudeProfile([[-W / 2, 0], [W / 2, 0], [W / 2, Hw], [-W / 2, Hw]], 'z', -D / 2, D / 2, { front: wallMat, side: wallMat, top: wallMat, color: pal.main, topColor: pal.main });
  for (const f of walls) {
    if (Math.abs(f.n[1]) > 0.5) continue;
    f.lines = wallMat === 'stone' ? patternLines('brick', f.pts, f.n, 'house' + f.n.join()) : woFaceLines(f, 'h', longhouse ? 0.18 : 0.22);
    f.tone = rng.signed() * 0.04;
  }
  const front = woFaceToward(walls, [0, 0, -1]);
  const o: V3 = [0, 0, -D / 2];
  const roofColor = longhouse ? '#C9A24D' : style === 'farmhouse' ? '#7B6570' : pal.accent;
  // the ridge runs along x (parallel to the front), so the front shows the long roof slope
  const roof = woGableRoof(-W / 2, W / 2, Hw, H, D / 2, longhouse ? 0.3 : 0.18, roofColor, !longhouse);
  if (longhouse) for (const f of roof) f.lines = woFaceLines(f, 'v', 0.1);
  const sideGables: SetFace[] = [
    { pts: [[-W / 2, Hw, D / 2], [-W / 2, Hw, -D / 2], [-W / 2, H, 0]], n: [-1, 0, 0], mat: wallMat, color: pal.main },
    { pts: [[W / 2, Hw, -D / 2], [W / 2, Hw, D / 2], [W / 2, H, 0]], n: [1, 0, 0], mat: wallMat, color: pal.main },
  ];
  for (const g of sideGables) g.lines = woFaceLines(g, 'h', 0.22);
  const doors = String(p.doors || 'single');
  const floorH = Hw / floors;
  const dw = doors === 'barn' ? Math.min(W * 0.42, 2.2) : doors === 'double' ? Math.min(1.1, W * 0.28) : Math.min(0.62, W * 0.16);
  const dh = Math.min(floorH * (doors === 'barn' ? 0.86 : 0.78), doors === 'barn' ? 2.6 : 1.4);
  const doorX = doors === 'single' && !longhouse ? -W * 0.18 : 0;
  if (front) {
    const door = planeRect(o, front.n, doorX, dh / 2, dw, dh);
    const doorLines = doors === 'barn'
      ? [[woOnFace(o, front.n, doorX - dw / 2, 0), woOnFace(o, front.n, doorX + dw / 2, dh)], [woOnFace(o, front.n, doorX + dw / 2, 0), woOnFace(o, front.n, doorX - dw / 2, dh)], [woOnFace(o, front.n, doorX, 0), woOnFace(o, front.n, doorX, dh)]]
      : doors === 'double' ? [[woOnFace(o, front.n, doorX, 0), woOnFace(o, front.n, doorX, dh)]].concat(patternLines('planks', door, front.n, 'door')) : patternLines('planks', door, front.n, 'door');
    woDecal(front, door, 'door', night ? '#3A2418' : '#6B4A33', doorLines);
    if (night) {
      // door ajar: a sliver of candle light
      woDecal(front, planeRect(o, front.n, doorX + dw * 0.42, dh / 2, dw * 0.16, dh * 0.96), 'glow', warm);
      lights.push({ x: doorX, y: dh * 0.5, z: -D / 2 - 0.2, color: warm, radius: 2.2, amount: 0.6, flicker: 0.5 });
    }
    const ws = Math.min(0.55, floorH * 0.34);
    const perFloor = Math.max(1, Math.min(4, Math.round(Number(p.windows) || 2)));
    for (let fl = 0; fl < floors; fl++) {
      const wy = floorH * fl + floorH * 0.56;
      const xs: number[] = [];
      for (let k = 0; k < perFloor; k++) xs.push(-W / 2 + (W * (k + 0.5)) / perFloor);
      for (const wx of xs) {
        if (fl === 0 && Math.abs(wx - doorX) < dw / 2 + ws * 0.7) continue;
        if (longhouse && Math.abs(wx) > W * 0.3) continue;
        const win = planeRect(o, front.n, wx, wy, ws, ws * (fl > 0 ? 1.15 : 1));
        const lit = night && (fl > 0 || wx === xs[xs.length - 1]);
        woDecal(front, win, lit ? 'glow' : 'window', lit ? warm : '#2E3A48', [[woOnFace(o, front.n, wx, wy - ws / 2), woOnFace(o, front.n, wx, wy + ws / 2)]]);
        woDecal(front, planeRect(o, front.n, wx, wy - ws * 0.56, ws * 1.25, ws * 0.12), 'wood', pal.dark);
        if (!night && p.boarded !== false && style === 'farmhouse') {
          const decals: Loose[] = front.decals || [];
          for (const k of [-0.22, 0.18]) decals.push({ pts: woStroke(o, front.n, wx - ws * 0.62, wy + k * ws - 0.08, wx + ws * 0.62, wy + k * ws + 0.08, 0.1), mat: 'wood', color: '#8A6242' });
          front.decals = decals;
        }
        if (lit) lights.push({ x: wx, y: wy, z: -D / 2 - 0.2, color: warm, radius: 2.6, amount: 0.8, flicker: 0.5 });
      }
      if (fl > 0) woDecal(front, planeRect(o, front.n, 0, floorH * fl, W, 0.1), 'wood', pal.dark);
    }
    woWearChips(front, wear, pal.dark, rng);
  }
  parts.push(woPart('walls', walls.concat(sideGables)));
  if (wear > 0.3) {
    for (const f of roof) {
      const e = woFaceExtent(f);
      const decals: Loose[] = [];
      for (let i = 0; i < Math.round(wear * 5); i++) {
        const cu = e.u0 + rng.next() * (e.u1 - e.u0);
        const cv = e.v0 + rng.next() * (e.v1 - e.v0);
        decals.push({ pts: planeRect(e.o, f.n, cu, cv, 0.25, 0.18), mat: 'slot' });
      }
      f.decals = decals;
    }
  }
  parts.push(woPart('roof', roof, { shadow: false }));
  if (p.chimney !== false && longhouse) {
    // a longhouse has no chimney: smoke seeps out of a hole in the ridge
    const smoke = Math.max(0, Math.min(1, p.smoke === undefined ? 0.6 : Number(p.smoke) || 0));
    if (smoke > 0.02) chimneyFx.push({ type: 'smoke', x: W * 0.1, y: H - 0.05, z: 0, w: 0.3, height: 1 + smoke * 1.4, count: Math.round(3 + smoke * 4), size0: 0.14, size1: 0.34 + smoke * 0.25, drift: 0.35, life: 3.8, stepFps: 8, seed: hashSeed('smokehole' + W), colors: { smoke: '#E7E2DA', shade: '#B8AFA5' } });
  }
  if (p.chimney !== false && !longhouse) {
    const cx = W * 0.3;
    const ch = woBox(cx - 0.16, cx + 0.16, Hw + roofH * 0.3, H + 0.3, 0.05, 0.37, 'brick', '#9C6B5A', 'brickTop', '#B98A78');
    for (const f of ch) if (Math.abs(f.n[1]) < 0.5) f.lines = patternLines('brick', f.pts, f.n, 'chim');
    parts.push(woPart('chimney', ch, { shadow: false }));
    const smoke = Math.max(0, Math.min(1, p.smoke === undefined ? 0.6 : Number(p.smoke) || 0));
    const abandoned = !night && p.boarded !== false && style === 'farmhouse';
    if (smoke > 0.02 && !abandoned) chimneyFx.push({ type: 'smoke', x: cx, y: H + 0.32, z: 0.21, w: 0.12, height: 1.2 + smoke * 1.6, count: Math.round(3 + smoke * 4), size0: 0.1, size1: 0.3 + smoke * 0.25, drift: 0.35, life: 3.6, stepFps: 8, seed: hashSeed('chimney' + style + W), colors: { smoke: '#E7E2DA', shade: '#B8AFA5' } });
  }
  if (p.steeple) {
    const sw = Math.min(0.8, W * 0.18);
    const st = woBox(-sw / 2, sw / 2, H - roofH * 0.35, H + sw * 1.2, -sw / 2, sw / 2, wallMat, pal.light, wallMat, pal.light);
    const sf = woFaceToward(st, [0, 0, -1]);
    if (sf) woDecal(sf, woEllipse3Face(sf, 0.5, 0.7, sw * 0.22, sw * 0.28), 'slot');
    parts.push(woPart('steeple', st, { shadow: false }));
    parts.push(woPart('spire', pyramidFaces(0, 0, H + sw * 1.2, sw * 0.62, sw * 1.6, 'roof', roofColor), { shadow: false }));
  }
  if (p.sign) {
    const sy = Math.min(Hw - 0.25, dh + 0.45);
    const sx = doorX + dw / 2 + 0.45;
    parts.push(woPart('bracket', woBox(sx - 0.04, sx + 0.04, sy + 0.25, sy + 0.31, -D / 2 - 0.5, -D / 2, 'metal', '#3A3A42'), { shadow: false }));
    const board = woBox(sx - 0.34, sx + 0.34, sy - 0.2, sy + 0.22, -D / 2 - 0.48, -D / 2 - 0.42, 'wood', pal.dark, 'wood', pal.dark);
    const bf = woFaceToward(board, [0, 0, -1]);
    if (bf) woDecal(bf, woEllipse3Face(bf, 0.5, 0.5, 0.16, 0.12), 'paint', pal.accent);
    parts.push(woPart('sign', board, { shadow: false }));
  }
  if (p.awning) {
    const aw = Math.min(W * 0.8, W - 0.3);
    const y1 = Math.min(floorH * 0.9, dh + 0.35);
    const y0 = y1 - 0.35;
    const z1 = -D / 2;
    const z0 = -D / 2 - 0.7;
    const ax = W * 0.08;
    const nl = Math.hypot(z1 - z0, y1 - y0);
    const n: V3 = [0, (z1 - z0) / nl, -(y1 - y0) / nl];
    const stripes = Math.max(3, Math.round(aw / 0.35));
    const faces: SetFace[] = [];
    for (let k = 0; k < stripes; k++) {
      const xa = ax - aw / 2 + (aw * k) / stripes;
      const xb = ax - aw / 2 + (aw * (k + 1)) / stripes;
      faces.push({ pts: [[xa, y0, z0], [xb, y0, z0], [xb, y1, z1], [xa, y1, z1]], n, mat: 'cloth', color: k % 2 ? '#F4EFE6' : pal.accent, twoSided: true });
    }
    parts.push(woPart('awning', faces, { shadow: false }));
  }
  const built = woFolded(parts, lights);
  if (chimneyFx.length) built.fx = chimneyFx;
  return built;
}

export function woGenPier(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const style = String(p.style);
  const W = s.w * 0.95;
  const L = s.d * 0.98;
  const Hd = Math.min(0.55, s.h * 0.5);
  const parts: SetPart[] = [];
  const metal = style === 'catwalk';
  const stone = style === 'quay';
  const deckMat = metal ? 'metal' : stone ? 'stone' : 'wood';
  const deck = woBox(-W / 2, W / 2, Hd - (stone ? Hd : 0.12), Hd, -L / 2, L / 2, deckMat, stone ? pal.main : pal.dark, deckMat + 'Top', pal.main);
  for (const f of deck) {
    if (f.n[1] > 0.9) f.lines = metal ? woFaceLines(f, 'h', 0.18).concat(woFaceLines(f, 'v', 0.18)) : woFaceLines(f, 'h', stone ? 0.6 : 0.22);
    else if (stone) f.lines = patternLines('brick', f.pts, f.n, 'quay' + f.n.join());
    f.tone = rng.signed() * 0.04;
  }
  parts.push(woPart('deck', deck));
  if (!stone) {
    const posts = Math.max(2, Math.min(8, Math.round(Number(p.posts) || 4)));
    for (let i = 0; i < posts; i++) {
      const z = -L / 2 + 0.12 + ((L - 0.24) * i) / (posts - 1);
      for (const side of [-1, 1]) {
        const x = side * (W / 2 - 0.08);
        const top = p.bollards !== false && (i === 0 || i === posts - 1) ? Hd + 0.35 : Hd - 0.02;
        const post = metal ? woBox(x - 0.05, x + 0.05, 0, top, z - 0.05, z + 0.05, 'metal', pal.trim) : woLathe([[0.09, 0], [0.085, top], [0, top]], 7, x, z, 'wood', pal.dark, { topColor: pal.light });
        parts.push(woPart('post' + i + side, post, { shadow: false }));
      }
    }
    if (metal) {
      for (const side of [-1, 1]) parts.push(woPart('rail' + side, woBox(side * (W / 2 - 0.08) - 0.025, side * (W / 2 - 0.08) + 0.025, Hd + 0.5, Hd + 0.55, -L / 2, L / 2, 'metal', pal.light), { shadow: false }));
    }
  } else if (p.bollards !== false) {
    for (const z of [-L / 2 + 0.4, L / 2 - 0.4]) parts.push(woPart('bollard' + z, woLathe([[0.14, Hd], [0.11, Hd + 0.22], [0.15, Hd + 0.3], [0, Hd + 0.32]], 8, W / 2 - 0.3, z, 'metal', '#3A3A42'), { shadow: false }));
  }
  return woFolded(parts, []);
}

export function woGenAnvil(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const style = String(p.style);
  const W = s.w * 0.85;
  const D = s.d * 0.5;
  const H = s.h;
  const embers = Math.max(0, Math.min(1, Number(p.embers) || 0));
  const parts: SetPart[] = [];
  const lights: WorldObjectLight[] = [];
  const baseH = H * 0.5;
  if (style === 'press') {
    parts.push(woPart('base', woBox(-W / 2, W / 2, 0, baseH * 0.6, -D, D, 'metal', pal.dark, 'metal', pal.main)));
    for (const side of [-1, 1]) parts.push(woPart('col' + side, woBox(side * W * 0.42 - 0.08, side * W * 0.42 + 0.08, baseH * 0.6, H, -0.08, 0.08, 'metal', pal.main), { shadow: false }));
    parts.push(woPart('head', woBox(-W / 2, W / 2, H * 0.82, H, -D * 0.6, D * 0.6, 'metal', pal.dark, 'metal', pal.main), { shadow: false }));
    const plate = woBox(-W * 0.3, W * 0.3, baseH * 0.6, baseH * 0.68, -D * 0.6, D * 0.6, 'glow', pal.glow);
    parts.push(woPart('plate', plate, { shadow: false }));
    lights.push({ x: 0, y: baseH * 0.7, z: 0, color: pal.glow, radius: 2.2, amount: 0.6 + embers * 0.6 });
    const built = woFolded(parts, lights);
    const fx = woAnvilFx(p, 0, baseH * 0.7, -D * 0.7, W * 0.4, pal.glow, '#FFFFFF');
    if (fx.length) built.fx = fx;
    return built;
  }
  if (style === 'stone') {
    parts.push(woPart('base', woLathe([[W * 0.45, 0], [W * 0.42, baseH], [0, baseH]], 9, 0, 0, 'wood', '#8A6242', { topColor: '#C79A6B' })));
    const slab = extrudeProfile([[-W * 0.45, baseH], [W * 0.45, baseH], [W * 0.4, H * 0.85], [-W * 0.38, H * 0.8]], 'z', -D * 0.8, D * 0.8, { front: 'stone', side: 'stone', top: 'stoneTop', slope: 'stoneTop', color: pal.main, topColor: pal.light });
    parts.push(woPart('slab', slab, { shadow: false }));
  } else {
    parts.push(woPart('base', woLathe([[W * 0.34, 0], [W * 0.3, baseH * 0.3], [W * 0.28, baseH], [0, baseH]], 9, 0, 0, 'wood', '#7A5234', { topColor: '#C79A6B' })));
    const prof: P2[] = [[-W * 0.22, baseH], [W * 0.22, baseH], [W * 0.16, baseH + H * 0.1], [W * 0.2, baseH + H * 0.22], [W * 0.5, baseH + H * 0.3], [W * 0.5, H * 0.96], [-W * 0.3, H * 0.96], [-W * 0.5, H * 0.88], [-W * 0.36, H * 0.84], [-W * 0.2, baseH + H * 0.22], [-W * 0.16, baseH + H * 0.1]];
    const body = extrudeProfile(prof, 'z', -D * 0.55, D * 0.55, { front: 'metal', side: 'metal', top: 'metal', slope: 'metal', color: pal.main, topColor: pal.light });
    parts.push(woPart('anvil', body, { shadow: false }));
  }
  if (embers > 0.02) {
    const top = style === 'stone' ? H * 0.85 : H * 0.96;
    const glowParts: SetFace[] = [];
    for (let i = 0; i < Math.round(3 + embers * 6); i++) {
      const x = rng.signed() * W * 0.3;
      const z = rng.signed() * D * 0.4;
      const r = 0.03 + rng.next() * 0.04;
      glowParts.push({ pts: [[x - r, top + 0.01, z], [x, top + 0.01, z - r], [x + r, top + 0.01, z], [x, top + 0.01, z + r]], n: [0, 1, 0], mat: 'glow', color: i % 2 ? '#FFB347' : '#FF7A2A' });
    }
    parts.push(woPart('embers', glowParts, { shadow: false }));
    lights.push({ x: 0, y: top + 0.2, z: 0, color: '#FF9A3A', radius: 2.2, amount: embers, flicker: 0.5 });
  }
  const built = woFolded(parts, lights);
  const fx = woAnvilFx(p, style === 'stone' ? 0 : -W * 0.1, style === 'stone' ? H * 0.85 : H * 0.96, -D * 0.2, W * 0.3, '#FFB347', '#FF5A1F');
  if (fx.length) built.fx = fx;
  return built;
}

/** Anvil effects: a shower of sparks on every strike (`strikes`) and embers rising off it (`embers`). */
export function woAnvilFx(p: Loose, x: number, y: number, z: number, w: number, hot: string, cool: string): Loose[] {
  const embers = Math.max(0, Math.min(1, Number(p.embers) || 0));
  const strikes = Math.max(0, Math.min(1, p.strikes === undefined ? 0.5 : Number(p.strikes) || 0));
  const fx: Loose[] = [];
  const seed = hashSeed('anvil' + String(p.style));
  if (strikes > 0.02) fx.push({ type: 'sparks', mode: 'burst', x, y: y + 0.02, z, w: w * 0.3, period: 3.4 - strikes * 2.2, count: Math.round(10 + strikes * 10), speed: 3, gravity: 7, stepFps: 15, seed, colors: { hot, cool } });
  if (embers > 0.02) fx.push({ type: 'sparks', mode: 'embers', x, y, z, w, height: 1, count: Math.round(2 + embers * 4), stepFps: 12, seed: seed + 7, colors: { hot, cool } });
  return fx;
}

export function woGenFountain(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const style = String(p.style);
  const R = Math.min(s.w, s.d) * 0.48;
  const H = s.h;
  const tiers = Math.max(1, Math.min(3, Math.round(Number(p.tiers) || 1)));
  const glow = Math.max(0, Math.min(1, Number(p.glow) || 0));
  const water = style === 'tech' ? '#5FE3F2' : '#6FB8E0';
  const parts: SetPart[] = [];
  const lights: WorldObjectLight[] = [];
  const waterMat = glow > 0.5 ? 'glow' : 'water';
  const bh = Math.min(0.55, H * 0.3);
  if (style === 'spring') {
    const rocks = 9;
    for (let i = 0; i < rocks; i++) {
      const a = (i / rocks) * Math.PI * 2;
      const rs = 0.16 + rng.next() * 0.12;
      let rock = woLathe([[rs, 0], [rs * 0.9, rs * 0.8], [0, rs]], 6, Math.cos(a) * R * 0.85, Math.sin(a) * R * 0.6, 'stone', mixColor(pal.main, pal.dark, rng.next() * 0.5), { rot: rng.next(), topColor: pal.light });
      rock = woTranslate(rock, 0, 0, 0);
      parts.push(woPart('rock' + i, rock, { shadow: false }));
    }
    parts.push(woPart('pool', [{ pts: woEllipse3(R * 0.8, 0.05, 0, R * 0.55, 14), n: [0, 1, 0], mat: waterMat, color: water }]));
    lights.push({ x: 0, y: 0.3, z: 0, color: water, radius: 2, amount: 0.3 + glow * 0.6 });
    const spring = woFolded(parts, lights);
    // a bubbling spring: low burbles from the middle and rings spreading over the pool
    spring.fx = [
      { type: 'jets', x: 0, z: 0, y0: 0.06, y1: 0.06, r0: 0.02, r1: R * 0.22, rise: 0.22, n: 5, width: 0.05, drops: 2, speed: 0.9, stepFps: 12, seed: hashSeed('spring'), colors: woFountainCols(water) },
      { type: 'pool', cx: 0, cz: 0, rx: R * 0.78, rz: R * 0.54, y: 0.055, x0: -0.15, x1: 0.15, zImpact: 0, count: 4, stepFps: 12, sortZ: -0.001, seed: hashSeed('springpool'), colors: woFountainCols(water) },
    ];
    return spring;
  }
  const mat = style === 'tech' ? 'metal' : 'stone';
  const basin = woLathe([[R, 0], [R, bh], [R * 0.9, bh], [R * 0.9, bh * 0.7], [0, bh * 0.7]], 14, 0, 0, mat, pal.main, { ringColors: [pal.main, pal.light, pal.dark, water], ringMats: [mat, mat + 'Top', mat, waterMat], cap: false });
  for (const f of basin) if (f.mat === mat && Math.abs(f.n[1]) < 0.5 && style !== 'tech') f.lines = patternLines('brick', f.pts, f.n, 'basin' + hashSeed(String(f.pts[0])));
  parts.push(woPart('basin', basin));
  let y = bh * 0.7;
  let r = R * 0.42;
  const bowls: Array<{ r: number; rim: number; water: number }> = [];
  for (let t = 1; t < tiers + 1; t++) {
    const colH = (H - bh) / (tiers + 0.4) * 0.8;
    const col = woLathe([[r * 0.32, y], [r * 0.24, y + colH * 0.5], [r * 0.3, y + colH]], 8, 0, 0, mat, pal.light, { cap: false });
    parts.push(woPart('col' + t, col, { shadow: false }));
    y += colH;
    if (t < tiers) {
      const bowl = woLathe([[r * 0.3, y], [r, y + 0.1], [r, y + 0.2], [r * 0.88, y + 0.2], [r * 0.88, y + 0.14], [0, y + 0.14]], 12, 0, 0, mat, pal.main, { ringColors: [pal.main, pal.main, pal.light, pal.dark, water], ringMats: [mat, mat, mat + 'Top', mat, waterMat], cap: false });
      parts.push(woPart('bowl' + t, bowl, { shadow: false }));
      bowls.push({ r, rim: y + 0.2, water: y + 0.14 });
      y += 0.2;
      r *= 0.7;
    }
  }
  const finial = woLathe([[0.1, y], [0.14, y + 0.12], [0.06, y + 0.24], [0, y + 0.3]], 8, 0, 0, style === 'tech' ? 'glow' : mat, style === 'tech' ? pal.glow : pal.light);
  parts.push(woPart('finial', finial, { shadow: false }));
  lights.push({ x: 0, y: bh, z: 0, color: water, radius: 2.4, amount: 0.25 + glow * 0.8 });
  const built = woFolded(parts, lights);
  // the water is animated: jets arcing from the top, every bowl spilling over its rim, ripples in the basin
  const cols = woFountainCols(water);
  const glowing = glow > 0.5;
  const top = bowls.length ? bowls[bowls.length - 1] as { r: number; rim: number; water: number } : null;
  const fx: Loose[] = [
    { type: 'jets', x: 0, z: 0, y0: y + 0.26, y1: top ? top.water : bh * 0.7, r0: 0.04, r1: top ? top.r * 0.75 : R * 0.7, rise: 0.3, n: 6, width: 0.06, drops: 2, speed: 1, stepFps: 12, glow: glowing, seed: hashSeed('jets' + style), colors: cols },
  ];
  bowls.forEach((b, i) => {
    const below = i === 0 ? bh * 0.7 : (bowls[i - 1] as { water: number }).water;
    fx.push({ type: 'jets', x: 0, z: 0, y0: b.rim, y1: below, r0: b.r, r1: b.r + 0.14 + 0.05 * (b.rim - below), rise: 0.02, n: 10, yaw: 0.3 * i, width: 0.07, drops: 1, speed: 1.2, stepFps: 12, glow: glowing, seed: hashSeed('spill' + i + style), colors: cols });
  });
  fx.push({ type: 'pool', cx: 0, cz: 0, rx: R * 0.86, rz: R * 0.86, y: bh * 0.7 + 0.005, x0: -R * 0.5, x1: R * 0.5, zImpact: 0, count: 4, stepFps: 12, sortZ: -0.001, seed: hashSeed('basin' + style), colors: cols });
  built.fx = fx;
  return built;
}

/** Paper colours of fountain water (sheet, highlight, foam) from the water colour. */
export function woFountainCols(water: string): Loose {
  return { water: mixColor(water, '#FFFFFF', 0.25), light: mixColor(water, '#FFFFFF', 0.6), foam: '#F4FBFF' };
}

export function woGenFurniture(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const kind = String(p.kind);
  const W = s.w * 0.92;
  const D = s.d * 0.85;
  const H = s.h;
  const mats = worldObjectMaterials();
  const acc: Loose = mats[String(p.accentMaterial)] || mats['paint_red'];
  const glow = Math.max(0, Math.min(1, Number(p.glow) || 0));
  const parts: SetPart[] = [];
  const lights: WorldObjectLight[] = [];
  const wood = 'wood';
  function legs(x: number, z: number, top: number, t: number): void {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(woPart('leg' + sx + sz, woBox(sx * x - t, sx * x + t, 0, top, sz * z - t, sz * z + t, wood, pal.dark), { shadow: false }));
  }
  if (kind === 'table' || kind === 'long_table' || kind === 'desk') {
    const top = H * 0.72;
    const slab = woBox(-W / 2, W / 2, top, top + 0.1, -D / 2, D / 2, wood, pal.main, 'woodTop', pal.light);
    for (const f of slab) if (f.n[1] > 0.9) f.lines = woFaceLines(f, 'h', 0.22);
    parts.push(woPart('top', slab));
    if (kind === 'desk') {
      const body = woBox(W * 0.1, W / 2 - 0.04, 0, top, -D / 2 + 0.04, D / 2 - 0.04, wood, pal.main);
      const fr = woFaceToward(body, [0, 0, -1]);
      if (fr) fr.lines = woFaceLines(fr, 'h', top / 3);
      parts.push(woPart('drawers', body, { shadow: false }));
      parts.push(woPart('leg', woBox(-W / 2 + 0.04, -W / 2 + 0.12, 0, top, -D / 2 + 0.04, -D / 2 + 0.12, wood, pal.dark), { shadow: false }));
    } else legs(W / 2 - 0.1, D / 2 - 0.1, top, 0.05);
    if (glow > 0.05) {
      const candle = woLathe([[0.04, top + 0.1], [0.04, top + 0.3], [0, top + 0.3]], 6, W * 0.25, 0, 'wax', '#F6EBD0');
      parts.push(woPart('candle', candle, { shadow: false }));
      parts.push(woPart('flame', [{ pts: [[W * 0.25 - 0.03, top + 0.3, 0], [W * 0.25 + 0.03, top + 0.3, 0], [W * 0.25, top + 0.42, 0]], n: [0, 0, -1], mat: 'glow', color: '#FFB347', twoSided: true }], { shadow: false }));
      lights.push({ x: W * 0.25, y: top + 0.4, z: 0, color: '#FFB347', radius: 1.6, amount: glow * 0.7, flicker: 0.6 });
      const built = woFolded(parts, lights) as Loose;
      built.fx = [woFlamesFx(W * 0.25, top + 0.3, -0.02, 0.05, 0.14, '#FFB347', '#FFE9A0', hashSeed('tcandle' + rng.next()), 1)];
      return built as WorldObjectFolded;
    }
    return woFolded(parts, lights);
  }
  if (kind === 'stool') {
    const top = H * 0.9;
    const sr = Math.min(W, D) * 0.3;
    parts.push(woPart('seat', woLathe([[sr, top - 0.08], [sr, top], [0, top]], 10, 0, 0, wood, pal.main, { topColor: pal.light })));
    legs(sr * 0.62, sr * 0.62, top - 0.08, 0.035);
    return woFolded(parts, lights);
  }
  if (kind === 'bed') {
    const fr = woBox(-W / 2, W / 2, 0.1, H * 0.4, -D / 2, D / 2, wood, pal.main, 'woodTop', pal.light);
    parts.push(woPart('frame', fr));
    const mattress = woBox(-W / 2 + 0.05, W / 2 - 0.05, H * 0.4, H * 0.55, -D / 2 + 0.05, D / 2 - 0.05, 'cloth', '#F1E6CC', 'cloth', '#F7F0DD');
    parts.push(woPart('mattress', mattress, { shadow: false }));
    const blanket = woBox(-W / 2 + 0.03, W / 2 - 0.03, H * 0.42, H * 0.6, -D / 2 + 0.03, D * 0.15, 'cloth', acc.main, 'cloth', acc.light);
    for (const f of blanket) if (f.n[1] > 0.9) f.lines = woFaceLines(f, 'h', 0.18);
    parts.push(woPart('blanket', blanket, { shadow: false }));
    parts.push(woPart('pillow', woBox(-W * 0.32, W * 0.32, H * 0.55, H * 0.68, D * 0.22, D * 0.45, 'cloth', '#FFFFFF', 'cloth', '#FFFFFF'), { shadow: false }));
    parts.push(woPart('head', woBox(-W / 2, W / 2, 0, H, D / 2 - 0.08, D / 2, wood, pal.dark, 'woodTop', pal.main), { shadow: false }));
    return woFolded(parts, lights);
  }
  if (kind === 'bookshelf' || kind === 'wardrobe') {
    const body = woBox(-W / 2, W / 2, 0, H, -D / 2, D / 2, wood, pal.main, 'woodTop', pal.light);
    const fr = woFaceToward(body, [0, 0, -1]);
    const o: V3 = [0, 0, -D / 2];
    if (fr && kind === 'bookshelf') {
      const shelves = Math.max(2, Math.round(H / 0.7));
      const decals: Loose[] = [];
      const cols = ['#8E3526', '#345778', '#3E6E32', '#C9A24D', '#6F55C2', '#B5483A'];
      for (let i = 0; i < shelves; i++) {
        const y0 = 0.08 + ((H - 0.16) * i) / shelves;
        const y1 = 0.08 + ((H - 0.16) * (i + 1)) / shelves - 0.06;
        decals.push({ pts: planeRect(o, fr.n, 0, (y0 + y1) / 2, W - 0.16, y1 - y0), mat: 'slot' });
        let x = -W / 2 + 0.1;
        while (x < W / 2 - 0.16) {
          const bw = 0.05 + rng.next() * 0.05;
          const bh = (y1 - y0) * (0.6 + rng.next() * 0.35);
          decals.push({ pts: planeRect(o, fr.n, x + bw / 2, y0 + bh / 2, bw, bh), mat: 'paint', color: cols[Math.floor(rng.next() * cols.length)] });
          x += bw + 0.01;
        }
      }
      fr.decals = decals;
    } else if (fr) {
      fr.lines = [[[0, 0.05, -D / 2], [0, H - 0.05, -D / 2]]];
      fr.decals = [{ pts: planeRect(o, fr.n, -0.08, H * 0.55, 0.04, 0.18), mat: 'metal', color: '#C9A24D' }, { pts: planeRect(o, fr.n, 0.08, H * 0.55, 0.04, 0.18), mat: 'metal', color: '#C9A24D' }];
    }
    parts.push(woPart(kind, body));
    return woFolded(parts, lights);
  }
  if (kind === 'counter') {
    const body = woBox(-W / 2, W / 2, 0, H * 0.9, -D / 2 + 0.06, D / 2, wood, pal.main);
    const fr = woFaceToward(body, [0, 0, -1]);
    if (fr) fr.lines = woFaceLines(fr, 'v', 0.5);
    parts.push(woPart('body', body));
    const top = woBox(-W / 2 - 0.05, W / 2 + 0.05, H * 0.9, H, -D / 2, D / 2 + 0.03, wood, pal.dark, 'woodTop', pal.light);
    parts.push(woPart('top', top, { shadow: false }));
    return woFolded(parts, lights);
  }
  if (kind === 'altar') {
    const body = woBox(-W / 2, W / 2, 0, H * 0.85, -D / 2, D / 2, 'stone', pal.main, 'stoneTop', pal.light);
    for (const f of body) if (Math.abs(f.n[1]) < 0.5) f.lines = patternLines('brick', f.pts, f.n, 'altar');
    parts.push(woPart('altar', body));
    parts.push(woPart('runner', woBox(-W * 0.16, W * 0.16, H * 0.2, H * 0.86, -D / 2 - 0.01, D / 2 + 0.01, 'cloth', acc.main, 'cloth', acc.light), { shadow: false }));
    const altarFx: Loose[] = [];
    for (const cx of [-W * 0.35, W * 0.35]) {
      parts.push(woPart('candle' + cx, woLathe([[0.05, H * 0.85], [0.05, H * 1.05], [0, H * 1.05]], 6, cx, 0, 'wax', '#F6EBD0'), { shadow: false }));
      parts.push(woPart('flame' + cx, [{ pts: [[cx - 0.03, H * 1.05, 0], [cx + 0.03, H * 1.05, 0], [cx, H * 1.16, 0]], n: [0, 0, -1], mat: 'glow', color: '#FFB347', twoSided: true }], { shadow: false }));
      lights.push({ x: cx, y: H * 1.1, z: 0, color: '#FFB347', radius: 1.5, amount: glow * 0.6, flicker: 0.6 });
      if (glow > 0.05) altarFx.push(woFlamesFx(cx, H * 1.05, -0.06, 0.06, 0.16, '#FFB347', '#FFE9A0', hashSeed('altar' + cx), 1));
    }
    const altarBuilt = woFolded(parts, lights) as Loose;
    if (altarFx.length) altarBuilt.fx = altarFx;
    return altarBuilt as WorldObjectFolded;
  }
  if (kind === 'throne') {
    const seat = H * 0.4;
    parts.push(woPart('seat', woBox(-W / 2, W / 2, 0, seat, -D / 2, D / 2, wood, pal.main, 'cloth', acc.main)));
    const back = extrudeProfile([[-W / 2, 0], [W / 2, 0], [W / 2, H * 0.85], [W * 0.25, H * 0.92], [0, H], [-W * 0.25, H * 0.92], [-W / 2, H * 0.85]], 'z', D / 2 - 0.15, D / 2, { front: wood, side: wood, top: wood, slope: wood, color: pal.main });
    const bf = woFaceToward(back, [0, 0, -1]);
    woDecal(bf, planeRect([0, 0, D / 2 - 0.15], [0, 0, -1], 0, H * 0.62, W * 0.55, H * 0.5), 'cloth', acc.main);
    parts.push(woPart('back', back, { shadow: false }));
    for (const sx of [-1, 1]) parts.push(woPart('arm' + sx, woBox(sx * W / 2 - 0.08 * sx - 0.04, sx * W / 2 - 0.08 * sx + 0.04, seat, seat + H * 0.2, -D / 2, D / 2 - 0.15, 'metal', '#C9A24D'), { shadow: false }));
    return woFolded(parts, lights);
  }
  if (kind === 'fireplace' || kind === 'kitchen_range') {
    const isRange = kind === 'kitchen_range';
    let hearthFx: Loose[] = [];
    const body = woBox(-W / 2, W / 2, 0, H * (isRange ? 0.7 : 1), -D / 2, D / 2, isRange ? 'metal' : 'stone', isRange ? '#3F3A36' : pal.main, isRange ? 'metal' : 'stoneTop', isRange ? '#55504A' : pal.light);
    const fr = woFaceToward(body, [0, 0, -1]);
    const o: V3 = [0, 0, -D / 2];
    if (!isRange) for (const f of body) if (Math.abs(f.n[1]) < 0.5) f.lines = patternLines('brick', f.pts, f.n, 'fire' + f.n.join());
    if (fr) {
      const oh = isRange ? H * 0.35 : H * 0.5;
      const opening = planeRect(o, fr.n, 0, oh / 2 + 0.08, W * 0.55, oh);
      woDecal(fr, opening, 'slot');
      if (glow > 0.05) {
        woDecal(fr, [woOnFace(o, fr.n, -W * 0.2, 0.1), woOnFace(o, fr.n, W * 0.2, 0.1), woOnFace(o, fr.n, W * 0.08, oh * 0.8), woOnFace(o, fr.n, 0, oh * 0.5), woOnFace(o, fr.n, -W * 0.1, oh * 0.85)], 'glow', '#FF9A3A');
        lights.push({ x: 0, y: oh * 0.5, z: -D / 2 - 0.2, color: '#FF9A3A', radius: 2.6, amount: glow, flicker: 0.7 });
        hearthFx = [woFlamesFx(0, 0.1, -D / 2 - 0.03, W * 0.38, oh * 0.72, '#FF9A3A', '#FFE27A', hashSeed(kind + rng.next()), 3)];
      }
    }
    parts.push(woPart(kind, body));
    if (!isRange) parts.push(woPart('mantle', woBox(-W / 2 - 0.08, W / 2 + 0.08, H * 0.72, H * 0.8, -D / 2 - 0.1, D / 2, wood, pal.dark, 'woodTop', pal.main), { shadow: false }));
    else for (const rx of [-W * 0.25, W * 0.25]) parts.push(woPart('ring' + rx, [{ pts: woEllipse3(0.15, H * 0.7 + 0.01, 0, 0.12, 10).map((q) => [q[0] + rx, q[1], q[2]] as V3), n: [0, 1, 0], mat: 'metal', color: '#222226' }], { shadow: false }));
    const hearth = woFolded(parts, lights) as Loose;
    if (hearthFx.length) hearth.fx = hearthFx;
    return hearth as WorldObjectFolded;
  }
  // pillar
  const R = Math.min(W, D) * 0.42;
  const col = woLathe([[R * 1.25, 0], [R * 1.25, 0.15], [R, 0.2], [R * 0.92, H - 0.2], [R * 1.25, H - 0.12], [R * 1.25, H], [0, H]], 10, 0, 0, 'stone', pal.main, { topColor: pal.light });
  for (const f of col) if (f.pts.length === 4 && Math.abs(f.n[1]) < 0.3) f.lines = [[f.pts[0] as V3, f.pts[3] as V3]];
  parts.push(woPart('pillar', col));
  return woFolded(parts, lights);
}

export function woGenTower(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const style = String(p.style);
  const H = s.h;
  const R = Math.min(s.w, s.d) * 0.45;
  const glow = Math.max(0, Math.min(1, Number(p.glow) || 0));
  const parts: SetPart[] = [];
  const lights: WorldObjectLight[] = [];
  if (style === 'crane') {
    const postH = H * 0.85;
    parts.push(woPart('base', woBox(-R, R, 0, 0.3, -R, R, 'stone', pal.dark, 'stoneTop', pal.main)));
    parts.push(woPart('post', woBox(-0.14, 0.14, 0.3, postH, -0.14, 0.14, 'wood', pal.main, 'woodTop', pal.light), { shadow: false }));
    const jib = woBox(-0.5, H * 0.55, postH - 0.16, postH, -0.09, 0.09, 'wood', pal.main, 'woodTop', pal.light);
    parts.push(woPart('jib', jib, { shadow: false }));
    parts.push(woPart('brace', woRotateX(woBox(-0.05, 0.05, postH * 0.55, postH, -0.05, 0.05, 'wood', pal.dark), postH * 0.55, 0, 0), { shadow: false }));
    parts.push(woPart('weight', woBox(-0.7, -0.4, postH - 0.4, postH - 0.05, -0.18, 0.18, 'stone', '#77736B', 'stoneTop', '#A9A59C'), { shadow: false }));
    const hx = H * 0.5;
    parts.push(woPart('rope', woBox(hx - 0.015, hx + 0.015, H * 0.35, postH - 0.16, -0.015, 0.015, 'rope', '#C9A065'), { shadow: false }));
    parts.push(woPart('hook', woBox(hx - 0.06, hx + 0.06, H * 0.28, H * 0.36, -0.03, 0.03, 'metal', '#53535C'), { shadow: false }));
    parts.push(woPart('load', woBox(hx - 0.25, hx + 0.25, H * 0.06, H * 0.28, -0.25, 0.25, 'wood', '#B5835A', 'woodTop', '#D9B38C'), { shadow: false }));
    return woFolded(parts, lights);
  }
  if (style === 'watchtower') {
    const deckY = H * 0.62;
    const leg = R * 0.85;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(woPart('leg' + sx + sz, woBox(sx * leg - 0.07, sx * leg + 0.07, 0, deckY, sz * leg - 0.07, sz * leg + 0.07, 'wood', pal.dark), { shadow: sx < 0 && sz < 0 }));
    for (const sx of [-1, 1]) parts.push(woPart('x' + sx, woRotateX(woBox(sx * leg - 0.03, sx * leg + 0.03, 0.2, deckY * 0.9, -0.03, 0.03, 'wood', pal.dark), deckY * 0.5, 0, 0.6), { shadow: false }));
    const deck = woBox(-R * 1.05, R * 1.05, deckY, deckY + 0.12, -R * 1.05, R * 1.05, 'wood', pal.main, 'woodTop', pal.light);
    for (const f of deck) if (f.n[1] > 0.9) f.lines = woFaceLines(f, 'h', 0.2);
    parts.push(woPart('deck', deck, { shadow: false }));
    const hut = woBox(-R * 0.8, R * 0.8, deckY + 0.12, H * 0.86, -R * 0.8, R * 0.8, 'wood', pal.main);
    const fr = woFaceToward(hut, [0, 0, -1]);
    if (fr) { fr.lines = woFaceLines(fr, 'h', 0.2); woDecal(fr, planeRect([0, 0, -R * 0.8], fr.n, 0, deckY + (H * 0.86 - deckY) * 0.6, R * 1.1, (H * 0.86 - deckY) * 0.35), 'slot'); }
    parts.push(woPart('hut', hut, { shadow: false }));
    parts.push(woPart('roof', pyramidFaces(0, 0, H * 0.86, R * 1.1, H * 0.14, 'roof', pal.accent), { shadow: false }));
    return woFolded(parts, lights);
  }
  if (style === 'lighthouse') {
    const stripes = Math.max(0, Math.min(6, Math.round(Number(p.stripes) || 0)));
    const bodyH = H * 0.74;
    const prof: P2[] = [];
    const ringColors: string[] = [];
    const bands = Math.max(1, stripes * 2);
    for (let i = 0; i <= bands; i++) {
      const t = i / bands;
      prof.push([R * (1 - t * 0.32), bodyH * t]);
      ringColors.push(stripes && i % 2 === 1 ? pal.accent : pal.light);
    }
    parts.push(woPart('body', woLathe(prof, 12, 0, 0, 'stone', pal.light, { ringColors, topColor: pal.main })));
    const top = R * 0.68;
    parts.push(woPart('gallery', woLathe([[top * 1.3, bodyH], [top * 1.3, bodyH + 0.12], [0, bodyH + 0.12]], 12, 0, 0, 'metal', '#53535C', { topColor: '#7F808B' }), { shadow: false }));
    const lampY0 = bodyH + 0.12;
    const lampY1 = lampY0 + H * 0.12;
    parts.push(woPart('lamp', woLathe([[top * 0.8, lampY0], [top * 0.8, lampY1]], 10, 0, 0, 'glow', mixColor('#FFE9A0', pal.glow, 0.3), { cap: false }), { shadow: false }));
    parts.push(woPart('cap', woLathe([[top * 1.05, lampY1], [0, H]], 10, 0, 0, 'roof', pal.accent), { shadow: false }));
    const body = parts[0] as SetPart;
    const fr = woFaceToward(body.faces, [0, 0, -1]);
    if (fr) woDecal(fr, woEllipse3Face(fr, 0.5, 0.08, 0.12, 0.2), 'door', '#5E4030');
    lights.push({ x: 0, y: (lampY0 + lampY1) / 2, z: 0, color: mixColor('#FFE9A0', pal.glow, 0.3), radius: 6, amount: 0.6 + glow });
    return woFolded(parts, lights);
  }
  // round stone tower with crenellations and an optional cone roof
  const bodyH = H * (p.roof !== false ? 0.78 : 0.92);
  const body = woLathe([[R * 1.05, 0], [R, 0.3], [R, bodyH]], 12, 0, 0, 'stone', pal.main, { topColor: pal.light });
  for (const f of body) if (Math.abs(f.n[1]) < 0.5) f.lines = patternLines('brick', f.pts, f.n, 'tower' + hashSeed(String(f.pts[0])));
  const fr = woFaceToward(body, [0, 0, -1]);
  if (fr) for (const t of [0.35, 0.65]) woDecal(fr, woEllipse3Face(fr, 0.5, t, 0.05, 0.16), 'slot');
  parts.push(woPart('body', body));
  const merlons = 8;
  for (let i = 0; i < merlons; i++) {
    const a = (i / merlons) * Math.PI * 2;
    const mx = Math.cos(a) * R * 0.92;
    const mz = Math.sin(a) * R * 0.92;
    parts.push(woPart('m' + i, woRotateY(woBox(mx - 0.12, mx + 0.12, bodyH, bodyH + 0.3, mz - 0.1, mz + 0.1, 'stone', pal.main, 'stoneTop', pal.light), mx, mz, -a), { shadow: false }));
  }
  if (p.roof !== false) parts.push(woPart('roof', woLathe([[R * 1.12, bodyH + 0.2], [0, H]], 12, 0, 0, 'roof', pal.accent), { shadow: false }));
  void rng;
  return woFolded(parts, lights);
}

export function woGenMechanism(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const kind = String(p.kind);
  const on = (Number(p.on) || 0) > 0.5;
  const angle = Math.max(-1, Math.min(1, Number(p.angle) || 0));
  const raise = Math.max(0, Math.min(1, Number(p.raise) || 0));
  const W = s.w * 0.9;
  const D = s.d * 0.9;
  const H = s.h;
  const mats = worldObjectMaterials();
  const acc: Loose = mats[String(p.accentMaterial)] || mats['brass'];
  const parts: SetPart[] = [];
  const lights: WorldObjectLight[] = [];
  const mat = ['metal', 'iron', 'brass'].indexOf(String(p.material)) >= 0 ? 'metal' : String(p.material).indexOf('wood') >= 0 || p.material === 'planks' ? 'wood' : 'stone';
  const glowCol = pal.glow;
  if (kind === 'lever') {
    parts.push(woPart('base', woBox(-W * 0.3, W * 0.3, 0, H * 0.25, -D * 0.2, D * 0.2, mat, pal.main, mat + 'Top', pal.light)));
    const tilt = (on ? 0.6 : -0.6);
    const handle = woRotateX(woBox(-0.05, 0.05, H * 0.2, H * 0.85, -0.05, 0.05, 'metal', '#53535C'), H * 0.22, 0, tilt);
    parts.push(woPart('handle', handle, { shadow: false }));
    const knobY = H * 0.22 + (H * 0.63) * Math.cos(tilt);
    const knobZ = (H * 0.63) * Math.sin(tilt);
    parts.push(woPart('knob', woLathe([[0.06, knobY - 0.08], [0.1, knobY], [0.06, knobY + 0.08], [0, knobY + 0.09]], 8, 0, knobZ, 'paint', acc.main), { shadow: false }));
    return woFolded(parts, lights);
  }
  if (kind === 'pressure_plate') {
    parts.push(woPart('frame', woBox(-W / 2, W / 2, 0, 0.06, -D / 2, D / 2, mat, pal.dark, mat + 'Top', pal.main)));
    const h = on ? 0.08 : 0.16;
    const plate = woBox(-W * 0.4, W * 0.4, 0.04, h, -D * 0.4, D * 0.4, mat, pal.main, mat + 'Top', pal.light);
    for (const f of plate) if (f.n[1] > 0.9) {
      f.decals = [{ pts: woEllipse3(W * 0.16, h + 0.002, 0, D * 0.16, 10), mat: on ? 'glow' : 'carve', color: on ? glowCol : pal.dark }];
    }
    parts.push(woPart('plate', plate, { shadow: false }));
    if (on) lights.push({ x: 0, y: 0.2, z: 0, color: glowCol, radius: 1.2, amount: 0.5 });
    return woFolded(parts, lights);
  }
  if (kind === 'wall_switch') {
    parts.push(woPart('wall', woBox(-W * 0.45, W * 0.45, 0, H, -0.15, 0.15, mat, pal.main, mat + 'Top', pal.light)));
    const plate = woBox(-0.18, 0.18, H * 0.6, H * 0.85, -0.22, -0.15, 'metal', acc.main);
    parts.push(woPart('plate', plate, { shadow: false }));
    parts.push(woPart('button', woBox(-0.07, 0.07, H * 0.66, H * 0.79, on ? -0.25 : -0.3, -0.22, on ? 'glow' : 'paint', on ? glowCol : '#C8553D'), { shadow: false }));
    return woFolded(parts, lights);
  }
  if (kind === 'gate' || kind === 'doorway') {
    const postW = Math.min(0.35, W * 0.14);
    for (const sx of [-1, 1]) {
      const post = woBox(sx * (W / 2 - postW / 2) - postW / 2, sx * (W / 2 - postW / 2) + postW / 2, 0, H, -D * 0.3, D * 0.3, mat, pal.main, mat + 'Top', pal.light);
      if (mat === 'stone') for (const f of post) if (Math.abs(f.n[1]) < 0.5) f.lines = patternLines('brick', f.pts, f.n, 'gate' + sx);
      parts.push(woPart('post' + sx, post, sx < 0 ? undefined : { shadow: false }));
    }
    parts.push(woPart('lintel', woBox(-W / 2, W / 2, H * 0.86, H, -D * 0.3, D * 0.3, mat, pal.dark, mat + 'Top', pal.light), { shadow: false }));
    const inner = W - postW * 2;
    if (kind === 'gate') {
      const y0 = on ? H * 0.62 : 0;
      // bars thicken and thin out on big gates (a portcullis reads as chunky iron, not a comb)
      const t = Math.max(0.03, Math.min(0.12, inner * 0.014));
      const bars = Math.max(3, Math.round(inner / Math.max(0.18, t * 6)));
      const gateFaces: SetFace[] = [];
      for (let i = 0; i < bars; i++) {
        const bx = -inner / 2 + (inner * (i + 0.5)) / bars;
        gateFaces.push(...woBox(bx - t, bx + t, y0, y0 + H * 0.86 - 0.02, -t, t, 'metal', '#3A3A42'));
      }
      for (const yy of [0.25, 0.6]) gateFaces.push(...woBox(-inner / 2, inner / 2, y0 + H * yy, y0 + H * yy + t * 2, -t * 1.3, t * 1.3, 'metal', '#3A3A42'));
      parts.push(woPart('gate', gateFaces, { shadow: false }));
    } else {
      const door = woBox(-inner / 2, inner / 2, 0, H * 0.86, -0.05, 0.05, 'wood', '#8A5A3A', 'wood', '#A77B52');
      const df = woFaceToward(door, [0, 0, -1]);
      if (df) df.lines = woFaceLines(df, 'v', 0.16);
      const swung = on ? woRotateY(door, -inner / 2, 0, -1.25) : door;
      parts.push(woPart('door', swung, { shadow: false }));
      parts.push(woPart('dark', [{ pts: [[-inner / 2, 0, 0.06], [inner / 2, 0, 0.06], [inner / 2, H * 0.86, 0.06], [-inner / 2, H * 0.86, 0.06]], n: [0, 0, -1], mat: 'slot' }], { shadow: false }));
    }
    return woFolded(parts, lights);
  }
  if (kind === 'mirror') {
    parts.push(woPart('foot', woLathe([[W * 0.3, 0], [W * 0.25, 0.1], [0.06, 0.14], [0.05, H * 0.35], [0, H * 0.35]], 10, 0, 0, 'metal', acc.main)));
    let frame = woBox(-W * 0.35, W * 0.35, H * 0.3, H, -0.05, 0.05, 'metal', acc.main);
    const ff = woFaceToward(frame, [0, 0, -1]);
    if (ff) woDecal(ff, planeRect([0, 0, -0.05], [0, 0, -1], 0, H * 0.65, W * 0.56, H * 0.6), 'glow', '#CFEFFF');
    frame = woRotateY(frame, 0, 0, angle * 1.05);
    parts.push(woPart('frame', frame, { shadow: false }));
    return woFolded(parts, lights);
  }
  if (kind === 'beam_emitter') {
    parts.push(woPart('base', woLathe([[W * 0.35, 0], [W * 0.3, H * 0.4], [0, H * 0.4]], 8, 0, 0, mat, pal.main, { topColor: pal.light })));
    let head = woBox(-W * 0.25, W * 0.25, H * 0.4, H * 0.8, -D * 0.3, D * 0.3, 'metal', acc.main, 'metal', acc.light);
    const hf = woFaceToward(head, [0, 0, -1]);
    if (hf) woDecal(hf, woEllipse3Face(hf, 0.5, 0.5, W * 0.12, H * 0.1), on ? 'glow' : 'slot', on ? glowCol : undefined);
    head = woRotateY(head, 0, 0, angle * 1.57);
    parts.push(woPart('head', head, { shadow: false }));
    if (on) lights.push({ x: 0, y: H * 0.6, z: -D * 0.35, color: glowCol, radius: 1.6, amount: 0.8 });
    return woFolded(parts, lights);
  }
  if (kind === 'light_crystal') {
    parts.push(woPart('pedestal', woLathe([[W * 0.35, 0], [W * 0.3, 0.1], [W * 0.18, 0.15], [W * 0.18, H * 0.45], [W * 0.3, H * 0.5], [0, H * 0.5]], 8, 0, 0, mat, pal.main, { topColor: pal.light })));
    const crystalCol = on ? glowCol : '#A98CF5';
    parts.push(woPart('crystal', woLathe([[0.02, H * 0.5], [W * 0.18, H * 0.62], [W * 0.12, H * 0.95], [0, H]], 6, 0, 0, on ? 'glow' : 'crystal', crystalCol, { rot: rng.next() }), { shadow: false }));
    if (on) lights.push({ x: 0, y: H * 0.75, z: 0, color: glowCol, radius: 2.4, amount: 1 });
    const crystal = woFolded(parts, lights);
    // lit: glints sparkle around the crystal and motes of light drift off it
    if (on) crystal.fx = [
      { type: 'glints', x0: -W * 0.25, x1: W * 0.25, y0: H * 0.55, y1: H * 1.02, z: -W * 0.2, count: 3, size: 0.1, period: 1.1, color: '#FFFFFF', stepFps: 12, seed: hashSeed('crystal') },
      { type: 'motes', x0: -W * 0.3, x1: W * 0.3, y0: H * 0.6, y1: H * 1.2, z: -0.05, count: 4, amount: 0.8, seed: hashSeed('crystalmotes'), colors: { glow: glowCol } },
    ];
    return crystal;
  }
  if (kind === 'lift') {
    const py = raise * H * 0.75;
    for (const sx of [-1, 1]) parts.push(woPart('rail' + sx, woBox(sx * W / 2 - 0.08, sx * W / 2 + 0.08, 0, H, D * 0.2, D * 0.4, 'wood', pal.dark), sx < 0 ? undefined : { shadow: false }));
    const plat = woBox(-W / 2 + 0.1, W / 2 - 0.1, py, py + 0.14, -D / 2, D / 2, 'wood', pal.main, 'woodTop', pal.light);
    for (const f of plat) if (f.n[1] > 0.9) f.lines = woFaceLines(f, 'v', 0.2);
    parts.push(woPart('platform', plat, { shadow: false }));
    const cog = woRotateY(woLatheX([[0.28, -0.06], [0.28, 0.06]], 12, H * 0.9, D * 0.3, 'metal', acc.main, 'metal', acc.light), 0, D * 0.3, Math.PI / 2);
    parts.push(woPart('cog', woTranslate(cog, W / 2 + 0.1, 0, 0), { shadow: false }));
    parts.push(woPart('beam', woBox(-W / 2 - 0.1, W / 2 + 0.1, H * 0.95, H, D * 0.2, D * 0.4, 'wood', pal.dark), { shadow: false }));
    return woFolded(parts, lights);
  }
  // ladder
  const lean = 0.25;
  const rails: SetFace[] = [];
  for (const sx of [-1, 1]) rails.push(...woBox(sx * W * 0.3 - 0.04, sx * W * 0.3 + 0.04, 0, H, -0.04, 0.04, 'wood', pal.main, 'woodTop', pal.light));
  const rungs = Math.max(3, Math.round(H / 0.32));
  for (let i = 1; i < rungs; i++) rails.push(...woBox(-W * 0.3, W * 0.3, (H * i) / rungs - 0.03, (H * i) / rungs + 0.03, -0.03, 0.03, 'wood', pal.dark));
  parts.push(woPart('ladder', woRotateX(rails, 0, 0, lean)));
  return woFolded(parts, lights);
}

// ---------------------------------------------------------------------------------------------
// Standee generators (designs drawn in world units; woStandee normalises them)
// ---------------------------------------------------------------------------------------------

/** A small design builder: body parts form the die-cut silhouette, paint parts are printed on it. */
export function woCard(): Loose {
  const parts: CardPart[] = [];
  return {
    parts,
    body(role: string, poly: P2[]): void {
      parts.push({ layer: 'body', role: role as CardPart['role'], poly });
    },
    paint(role: string, poly: P2[]): void {
      parts.push({ layer: 'paint', role: role as CardPart['role'], poly });
    },
    line(role: string, pts: P2[], width: number): void {
      parts.push({ layer: 'paint', role: role as CardPart['role'], line: pts, width });
    },
  };
}

/** Marks parts[from..] as bake-only: thumbnails and bakes print them, the live preview animates them (fx) instead. */
export function woBakeOnly(parts: CardPart[], from: number): void {
  for (let i = from; i < parts.length; i++) (parts[i] as Loose).bakeOnly = true;
}

/** A stop-motion flames effect (cut-paper tongues flickering), centred at (x, y, z), w wide and h tall. */
export function woFlamesFx(x: number, y: number, z: number, w: number, h: number, outer: string, inner: string, seed: number, count?: number): Loose {
  return { type: 'flames', x, y, z, w, h, count: count || Math.max(1, Math.min(5, Math.round(w / 0.14))), stepFps: 12, seed, colors: { outer, inner } };
}

/** Shears every point of a design around the base: x += lean · y (a leaning standee). */
export function woLean(parts: CardPart[], lean: number): void {
  if (!lean) return;
  for (const part of parts) for (const p of part.poly || part.line || []) p[0] += lean * p[1];
}

/** Rotates the points of parts[from..] about (cx, cy) by `angle` radians. */
export function woRotateParts(parts: CardPart[], from: number, cx: number, cy: number, angle: number): void {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  for (let i = from; i < parts.length; i++) {
    const part = parts[i] as CardPart;
    for (const p of part.poly || part.line || []) {
      const x = p[0] - cx;
      const y = p[1] - cy;
      p[0] = cx + x * c - y * s;
      p[1] = cy + x * s + y * c;
    }
  }
}

export function woGenFence(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const W = s.w * 0.98;
  const H = s.h;
  const posts = Math.max(2, Math.min(6, Math.round(Number(p.posts) || 2)));
  const rails = Math.max(1, Math.min(3, Math.round(Number(p.rails) || 2)));
  const jit = Math.max(0, Math.min(1, Number(p.jitter) || 0));
  const wear = Math.max(0, Math.min(1, Number(p.wear) || 0));
  const c = woCard();
  const cp = worldObjectCardPalette(pal, style === 'laser' || style === 'iron' ? 'iron' : 'darkwood');
  const xs: number[] = [];
  for (let i = 0; i < posts; i++) xs.push(-W / 2 + 0.06 + ((W - 0.12) * i) / (posts - 1));
  const railY: number[] = [];
  for (let i = 0; i < rails; i++) railY.push(H * (rails === 1 ? 0.6 : 0.3 + (0.5 * i) / (rails - 1)));
  if (style === 'stick') {
    for (const ry of railY) {
      const y0 = ry + rng.signed() * 0.05 * (1 + jit);
      const y1 = ry + rng.signed() * 0.05 * (1 + jit);
      c.body('main', limbPoly(-W / 2 - 0.05, y0, W / 2 + 0.05, y1, 0.06, 0.05));
      c.line('dark', [[-W / 2, y0], [W / 2, y1]], 0.012);
    }
    for (const x of xs) {
      const lean = rng.signed() * 0.08 * (0.4 + jit);
      const top = H * (0.92 + rng.next() * 0.12);
      c.body('trunk', limbPoly(x, 0, x + lean, top, 0.085, 0.06));
      for (const ry of railY) {
        c.line('accent', [[x - 0.05, ry - 0.05], [x + 0.05, ry + 0.05]], 0.018);
        c.line('accent', [[x - 0.05, ry + 0.05], [x + 0.05, ry - 0.05]], 0.018);
      }
    }
  } else if (style === 'picket') {
    for (const ry of railY) c.body('dark', woRect(-W / 2, ry - 0.04, W / 2, ry + 0.04));
    const count = Math.max(3, Math.round(W / 0.17));
    for (let i = 0; i < count; i++) {
      const x = -W / 2 + 0.07 + ((W - 0.14) * i) / (count - 1);
      if (wear > 0.5 && rng.next() < (wear - 0.5) * 0.6) continue;
      const lean = rng.signed() * 0.03 * jit + (wear > 0.3 ? rng.signed() * 0.04 * wear : 0);
      const top = H * (0.92 + (i % 2) * 0.06);
      const w = 0.055;
      c.body('light', [[x - w, 0], [x + w, 0], [x + w + lean, top - 0.08], [x + lean, top], [x - w + lean, top - 0.08]]);
      c.line('main', [[x + w * 0.4, 0.04], [x + w * 0.4 + lean, top - 0.12]], 0.01);
    }
  } else if (style === 'iron') {
    c.body('main', woRect(-W / 2, H * 0.08, W / 2, H * 0.14));
    c.body('main', woRect(-W / 2, H * 0.78, W / 2, H * 0.83));
    const count = Math.max(3, Math.round(W / 0.12));
    for (let i = 0; i < count; i++) {
      const x = -W / 2 + 0.06 + ((W - 0.12) * i) / (count - 1);
      const lean = wear > 0.4 ? rng.signed() * 0.05 * wear : 0;
      c.body('main', woRect(x - 0.017, 0, x + 0.017, H * 0.92));
      c.body('main', [[x - 0.04 + lean, H * 0.9], [x + 0.04 + lean, H * 0.9], [x + lean, H * 1.0]]);
    }
    for (const x of [xs[0] as number, xs[xs.length - 1] as number]) {
      c.body('dark', woRect(x - 0.06, 0, x + 0.06, H * 0.95));
      c.body('dark', circlePoly(x, H * 1.0, 0.065, 10, null, 0));
      c.line('light', [[x - 0.03, 0.05], [x - 0.03, H * 0.9]], 0.01);
    }
    for (let i = 0; i < count - 1; i += 2) {
      const x = -W / 2 + 0.06 + ((W - 0.12) * (i + 0.5)) / (count - 1);
      c.line('main', woEllipse(x, H * 0.7, 0.045, 0.05, 8, 0, Math.PI * 1.6), 0.012);
    }
  } else if (style === 'laser') {
    for (const ry of railY) c.body('glow', woRect(-W / 2 + 0.05, ry - 0.02, W / 2 - 0.05, ry + 0.02));
    for (const x of xs) {
      c.body('main', woRect(x - 0.05, 0, x + 0.05, H * 0.95));
      c.body('light', woRect(x - 0.07, H * 0.95, x + 0.07, H * 1.0));
      c.body('dark', woRect(x - 0.08, 0, x + 0.08, 0.06));
      for (const ry of railY) c.paint('glow', circlePoly(x, ry, 0.03, 8, null, 0));
      c.line('dark', [[x + 0.02, 0.08], [x + 0.02, H * 0.9]], 0.01);
    }
  } else {
    // rail
    const broken = wear > 0.5 ? Math.floor(rng.next() * rails) : -1;
    railY.forEach((ry, i) => {
      const dy = rng.signed() * 0.03 * jit;
      if (i === broken) {
        c.body('main', limbPoly(-W / 2, ry, -W * 0.05, ry - 0.12, 0.09, 0.08));
        c.body('main', limbPoly(W * 0.15, ry + dy, W / 2, ry, 0.09, 0.09));
      } else c.body('main', limbPoly(-W / 2 - 0.04, ry, W / 2 + 0.04, ry + dy, 0.09, 0.09));
      c.line('dark', [[-W / 2 + 0.1, ry], [W / 2 - 0.1, ry + dy]], 0.01);
    });
    for (const x of xs) {
      const lean = rng.signed() * 0.04 * jit;
      c.body('trunk', [[x - 0.06, 0], [x + 0.06, 0], [x + 0.06 + lean, H * 0.96], [x + lean, H * 1.02], [x - 0.06 + lean, H * 0.96]]);
      c.line('trunkDark', [[x - 0.01, 0.05], [x - 0.01 + lean, H * 0.8]], 0.012);
      for (const ry of railY) c.paint('ink', circlePoly(x + lean * ry / H, ry, 0.014, 6, null, 0));
    }
  }
  return woStandee('fence_' + style, c.parts, H, cp, { kind: style === 'iron' || style === 'laser' ? 'rock' : 'object', depth: 0.15, lights: style === 'laser' ? [{ x: 0, y: H * 0.5, z: 0, color: pal.glow, radius: 1.2 + W * 0.4, amount: 0.5 }] : [] });
}

export function woGenSignpost(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const H = s.h;
  const arrows = Math.max(1, Math.min(3, Math.round(Number(p.arrows) || 1)));
  const c = woCard();
  const cp = worldObjectCardPalette(pal, style === 'holo' ? 'iron' : 'darkwood');
  const lights: WorldObjectLight[] = [];
  if (style === 'cairn') {
    const stone = worldObjectMaterials()['stone'] as Loose;
    cp.main = stone.main; cp.dark = stone.dark; cp.light = stone.light;
    let y = 0;
    let r = 0.46;
    let i = 0;
    const stickTop = H * 0.92;
    c.body('trunk', limbPoly(0.05, H * 0.3, 0.02, stickTop, 0.08, 0.055));
    c.body('accent', [[0.03, stickTop - 0.04], [0.42, stickTop - 0.14], [0.03, stickTop - 0.4]]);
    c.line('trunkDark', [[0.03, stickTop - 0.2], [0.3, stickTop - 0.15]], 0.02);
    while (y < H * 0.45 && i < 6) {
      const h = r * (0.55 + rng.next() * 0.15);
      const ox = rng.signed() * 0.04;
      c.body(i % 2 ? 'main' : 'light', woEllipse(ox, y + h / 2, r, h / 2, 14));
      if (i % 2 === 0) c.paint('dark', woEllipse(ox + r * 0.2, y + h * 0.3, r * 0.6, h * 0.2, 10));
      y += h * 0.86;
      r *= 0.78;
      i++;
    }
    // ochre arrow painted on the biggest stone
    const ay = 0.18;
    c.paint('accent', [[-0.26, ay - 0.05], [0.08, ay - 0.05], [0.08, ay - 0.12], [0.28, ay], [0.08, ay + 0.12], [0.08, ay + 0.05], [-0.26, ay + 0.05]]);
    return woStandee('signpost_cairn', c.parts, H, Object.assign(cp, { accent: '#D4863A' }), { kind: 'rock', depth: 0.6 });
  }
  if (style === 'holo') {
    c.body('dark', woRect(-0.22, 0, 0.22, 0.06));
    c.body('main', woRect(-0.045, 0, 0.045, H * 0.78));
    c.line('light', [[-0.015, 0.08], [-0.015, H * 0.74]], 0.012);
    const pw = 0.75;
    const ph = 0.34 * arrows;
    const py = H * 0.78;
    c.body('glow', woRoundRect(-pw / 2 - 0.03, py - 0.03, pw / 2 + 0.03, py + ph + 0.03, 0.06));
    c.body('trim', woRoundRect(-pw / 2, py, pw / 2, py + ph, 0.05));
    for (let i = 0; i < arrows; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      const ay = py + ph - 0.17 - i * 0.34;
      c.paint('glow', [[-0.2 * dir, ay - 0.035], [0.1 * dir, ay - 0.035], [0.1 * dir, ay - 0.08], [0.25 * dir, ay], [0.1 * dir, ay + 0.08], [0.1 * dir, ay + 0.035], [-0.2 * dir, ay + 0.035]]);
    }
    c.line('main', [[0.28, py + ph], [0.34, py + ph + 0.3]], 0.015);
    c.body('glow', circlePoly(0.34, py + ph + 0.3, 0.03, 8, null, 0));
    lights.push({ x: 0, y: py + ph / 2, z: 0, color: pal.glow, radius: 2, amount: 0.8 });
    return woStandee('signpost_holo', c.parts, H + 0.35, cp, { kind: 'object', depth: 0.2, lights });
  }
  c.body('trunk', [[-0.1, 0], [0.1, 0], [0.1, H * 0.97], [0, H * 1.03], [-0.1, H * 0.97]]);
  c.line('trunkDark', [[-0.03, 0.05], [-0.03, H * 0.9]], 0.016);
  for (let i = 0; i < arrows; i++) {
    const dir = i % 2 === 0 ? 1 : -1;
    const y = H * (0.83 - i * 0.2);
    const L = 0.98 - i * 0.08;
    const bh = 0.3;
    const tilt = rng.signed() * 0.05;
    const x0 = -0.16 * dir;
    const x1 = x0 + L * dir;
    const start = c.parts.length;
    c.body(i % 2 ? 'light' : 'main', [[x0, y - bh / 2], [x1 - 0.14 * dir, y - bh / 2], [x1, y], [x1 - 0.14 * dir, y + bh / 2], [x0, y + bh / 2], [x0 + 0.06 * dir, y]]);
    for (let k = 0; k < 2; k++) {
      const lx = x0 + (0.2 + k * 0.32) * dir;
      c.line('ink', [[lx, y + 0.03], [lx + 0.06 * dir, y - 0.03], [lx + 0.13 * dir, y + 0.04], [lx + 0.2 * dir, y - 0.02]], 0.02);
    }
    c.paint('ink', circlePoly(0, y, 0.024, 6, null, 0));
    woRotateParts(c.parts, start, 0, y, tilt);
  }
  return woStandee('signpost_post', c.parts, H, cp, { kind: 'object', depth: 0.2 });
}

export function woGenLantern(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const H = s.h;
  const lit = (Number(p.lit) || 0) > 0.5;
  const glow = Math.max(0, Number(p.glow) || 0);
  const c = woCard();
  const cp = worldObjectCardPalette(pal, 'darkwood');
  cp.center = '#FFE9A0';
  const lights: WorldObjectLight[] = [];
  const flameCol = style === 'glowlamp' ? pal.glow : '#FFB347';
  cp.glow = flameCol;
  if (style === 'torch') {
    c.body('trunk', limbPoly(0, 0, 0.02, H * 0.8, 0.12, 0.16));
    c.body('dark', woRect(-0.12, H * 0.68, 0.14, H * 0.82));
    c.line('trunkDark', [[-0.11, H * 0.72], [0.13, H * 0.74]], 0.018);
    c.line('trunkDark', [[-0.11, H * 0.77], [0.13, H * 0.79]], 0.018);
    const fx: Loose[] = [];
    if (lit) {
      const from = c.parts.length;
      c.body('glow', woFlame(0.01, H * 0.8, 0.42, 0.65, rng.signed()));
      c.paint('center', woFlame(0.01, H * 0.8, 0.2, 0.38, 0));
      woBakeOnly(c.parts, from);
      fx.push(woFlamesFx(0.01, H * 0.79, 0.02, 0.3, 0.62, flameCol, cp.center, hashSeed('torch' + rng.next()), 2));
      lights.push({ x: 0, y: H * 0.85, z: 0, color: flameCol, radius: 2.6, amount: glow, flicker: 1 });
    }
    return woStandee('torch', c.parts, H + 0.6, cp, { kind: 'object', depth: 0.15, lights, flex: 0.05, trunk: 0.8, fx });
  }
  if (style === 'candles') {
    const wax = '#F3E6C8';
    cp.light = wax;
    const spec: Array<[number, number, number]> = [[-0.14, 0.55, 0.085], [0.03, 0.8, 0.1], [0.17, 0.42, 0.075]];
    const candleFx: Loose[] = [];
    for (const sp of spec) {
      const x = sp[0];
      const h = H * sp[1];
      c.body('light', woRect(x - sp[2] / 2, 0, x + sp[2] / 2, h));
      c.paint('main', [[x - sp[2] / 2, h], [x - sp[2] / 2 + 0.02, h - 0.06], [x - sp[2] / 2 + 0.03, h]]);
      c.line('ink', [[x, h], [x, h + 0.03]], 0.01);
      if (lit) {
        const from = c.parts.length;
        c.body('glow', woFlame(x, h + 0.02, 0.06, 0.13, 0));
        c.paint('center', woFlame(x, h + 0.02, 0.03, 0.07, 0));
        woBakeOnly(c.parts, from);
        candleFx.push(woFlamesFx(x, h + 0.02, 0.02, 0.05, 0.14, flameCol, cp.center, hashSeed('candle' + x), 1));
      }
    }
    c.body('dark', woEllipse(0, 0.02, 0.3, 0.04, 14));
    if (lit) lights.push({ x: 0, y: H * 0.7, z: 0, color: flameCol, radius: 1.6, amount: glow * 0.7, flicker: 1 });
    return woStandee('candles', c.parts, H + 0.15, Object.assign(cp, { main: '#E9D6A9' }), { kind: 'object', depth: 0.3, lights, fx: candleFx });
  }
  if (style === 'glowlamp') {
    const path: P2[] = [[0, 0], [0, H * 0.55], [0.03, H * 0.78], [0.16, H * 0.9], [0.36, H * 0.93]];
    c.body('dark', woRect(-0.2, 0, 0.2, 0.08));
    c.body('main', woRibbon(path, 0.12, 0.09));
    c.body('light', woRoundRect(0.18, H * 0.86, 0.62, H * 0.95, 0.05));
    c.body(lit ? 'glow' : 'dark', woEllipse(0.4, H * 0.84, 0.18, 0.08, 14));
    c.line('light', [[-0.025, 0.1], [-0.025, H * 0.55]], 0.014);
    if (lit) lights.push({ x: 0.4, y: H * 0.82, z: 0, color: pal.glow, radius: 3, amount: glow, flicker: 0.05 });
    return woStandee('glowlamp', c.parts, H, cp, { kind: 'object', depth: 0.15, lights });
  }
  // lantern post: post, arm, hanging lantern
  c.body('trunk', woRect(-0.09, 0, 0.09, H * 0.9));
  c.body('trunkDark', woRect(-0.14, 0, 0.14, 0.16));
  c.body('trunk', woRect(-0.09, H * 0.85, 0.58, H * 0.9));
  c.body('trunk', limbPoly(0.06, H * 0.7, 0.34, H * 0.86, 0.05, 0.04));
  c.body('trunkDark', circlePoly(0, H * 0.91, 0.1, 10, null, 0));
  c.line('trunkDark', [[-0.03, 0.2], [-0.03, H * 0.84]], 0.016);
  const lx = 0.46;
  const top = H * 0.85;
  c.line('main', [[lx, top], [lx, top - 0.1]], 0.03);
  const ly1 = top - 0.1;
  const ly0 = ly1 - 0.62;
  c.body('main', [[lx - 0.22, ly1 - 0.08], [lx + 0.22, ly1 - 0.08], [lx + 0.1, ly1], [lx - 0.1, ly1]]);
  c.body('main', circlePoly(lx, ly1 + 0.03, 0.05, 8, null, 0));
  c.body('main', woRect(lx - 0.19, ly0, lx + 0.19, ly0 + 0.07));
  c.body(lit ? 'glow' : 'dark', woRect(lx - 0.16, ly0 + 0.07, lx + 0.16, ly1 - 0.08));
  if (lit) c.paint('center', woFlame(lx, ly0 + 0.12, 0.12, 0.26, 0));
  c.line('main', [[lx - 0.16, ly0 + 0.07], [lx - 0.16, ly1 - 0.08]], 0.035);
  c.line('main', [[lx + 0.16, ly0 + 0.07], [lx + 0.16, ly1 - 0.08]], 0.035);
  c.line('main', [[lx, ly0 + 0.07], [lx, ly1 - 0.08]], 0.02);
  if (lit) lights.push({ x: lx, y: (ly0 + ly1) / 2, z: 0, color: flameCol, radius: 3, amount: glow, flicker: 0.4 });
  return woStandee('lantern_post', c.parts, H, cp, { kind: 'object', depth: 0.15, lights });
}

export function woGenCampfire(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const W = s.w * 0.95;
  const lit = (Number(p.lit) || 0) > 0.5;
  const logs = Math.max(2, Math.min(5, Math.round(Number(p.logs) || 3)));
  const fh = Math.max(0.3, Math.min(1.5, Number(p.flame) || 1)) * 0.7;
  const c = woCard();
  const cp = worldObjectCardPalette(pal, 'log');
  const stone = worldObjectMaterials()['stone'] as Loose;
  cp.light = stone.light;
  cp.dark = stone.dark;
  cp.center = '#FFE27A';
  const glowCol = style === 'beacon' ? pal.glow : '#FF9A3A';
  cp.glow = glowCol;
  const lights: WorldObjectLight[] = [];
  const fireFx: Loose[] = [];
  const flames = (x: number, y: number, w: number, h: number): void => {
    const from = c.parts.length;
    c.body('glow', woFlame(x - w * 0.22, y, w * 0.55, h * 0.75, -0.6));
    c.body('glow', woFlame(x + w * 0.22, y, w * 0.55, h * 0.8, 0.6));
    c.body('glow', woFlame(x, y, w * 0.75, h, rng.signed() * 0.3));
    c.paint('center', woFlame(x, y, w * 0.38, h * 0.55, 0));
    woBakeOnly(c.parts, from);
    fireFx.push(woFlamesFx(x, y, 0.02, w * 0.8, h, glowCol, cp.center, hashSeed('fire' + rng.next()), 3));
  };
  if (style === 'beacon') {
    for (const lx of [-0.28, 0, 0.28]) c.body('trunkDark', limbPoly(lx * 0.6, 0.42, lx, 0, 0.05, 0.04));
    c.body('main', [[-W * 0.36, 0.62], [W * 0.36, 0.62], [W * 0.26, 0.38], [-W * 0.26, 0.38]]);
    c.body('dark', woRect(-W * 0.38, 0.6, W * 0.38, 0.66));
    for (let i = 0; i < 4; i++) c.line('dark', [[-W * 0.26 + i * W * 0.17, 0.4], [-W * 0.32 + i * W * 0.2, 0.6]], 0.012);
    if (lit) {
      flames(0, 0.62, W * 0.5, fh * 0.9);
      lights.push({ x: 0, y: 0.9, z: 0, color: glowCol, radius: 3.2, amount: 1.1, flicker: 0.8 });
    }
    return woStandee('beacon', c.parts, Math.max(s.h, 0.66 + (lit ? fh * 0.9 : 0)), cp, { kind: 'object', depth: W * 0.6, lights, fx: fireFx });
  }
  // logs
  if (style === 'campfire') {
    for (let i = 0; i < logs; i++) {
      const t = logs === 1 ? 0.5 : i / (logs - 1);
      const bx = -W * 0.32 + W * 0.64 * t;
      c.body('main', limbPoly(bx, 0.02, bx * 0.15, 0.5, 0.09, 0.06));
      c.line('dark', [[bx, 0.04], [bx * 0.2, 0.45]], 0.012);
    }
  } else {
    c.body('main', limbPoly(-W * 0.34, 0.05, W * 0.3, 0.2, 0.1, 0.09));
    c.body('main', limbPoly(W * 0.34, 0.05, -W * 0.3, 0.22, 0.1, 0.09));
    c.paint('trunkDark', circlePoly(-W * 0.34, 0.05, 0.04, 8, null, 0));
  }
  const smokeCols = { smoke: '#E9E4DA', shade: '#BDB4A8' };
  if (lit) {
    flames(0, 0.12, W * 0.5, fh);
    lights.push({ x: 0, y: 0.45, z: 0, color: glowCol, radius: 3.4, amount: 1.2, flicker: 1 });
    fireFx.push({ type: 'smoke', x: 0, y: fh * 0.85, z: 0.03, w: 0.15, height: 2, count: 8, size0: 0.12, size1: 0.42, drift: 0.25, life: 3.6, stepFps: 8, seed: hashSeed('campsmoke' + style), colors: smokeCols });
  } else {
    const from = c.parts.length;
    c.line('light', [[0, 0.3], [0.05, 0.5], [-0.03, 0.7], [0.04, 0.9]], 0.02);
    woBakeOnly(c.parts, from);
    fireFx.push({ type: 'smoke', x: 0, y: 0.2, z: 0.02, w: 0.08, height: 0.9, count: 3, size0: 0.04, size1: 0.14, drift: 0.15, life: 3.5, stepFps: 8, seed: hashSeed('campwisp' + style), colors: smokeCols });
    c.paint('dark', woEllipse(0, 0.08, W * 0.22, 0.05, 10));
  }
  if (style === 'campfire') {
    // tripod + cookpot
    c.line('trunkDark', [[-W * 0.42, 0], [0, fh + 0.25]], 0.03);
    c.line('trunkDark', [[W * 0.42, 0], [0, fh + 0.25]], 0.03);
    c.line('ink', [[0, fh + 0.25], [0, fh * 0.72]], 0.012);
    c.body('dark', [[-0.17, fh * 0.72], [0.17, fh * 0.72], [0.14, fh * 0.52], [0.08, fh * 0.46], [-0.08, fh * 0.46], [-0.14, fh * 0.52]]);
    c.paint('light', woRect(-0.16, fh * 0.68, 0.16, fh * 0.72));
  }
  // front ring of stones
  const stones = Math.max(4, Math.round(W / 0.18));
  for (let i = 0; i < stones; i++) {
    const x = -W / 2 + 0.09 + ((W - 0.18) * i) / (stones - 1);
    const r = 0.08 + rng.next() * 0.03;
    c.body(i % 2 ? 'light' : 'dark', woEllipse(x, r * 0.8, r, r * 0.85, 10));
  }
  return woStandee(style, c.parts, Math.max(s.h, lit ? fh + 0.2 : 0.6), cp, { kind: 'object', depth: W * 0.8, lights, fx: fireFx });
}

export function woGenShip(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const L = Math.max(s.w, s.d) * 0.98;
  const H = s.h;
  const masts = Math.max(0, Math.min(3, Math.round(Number(p.masts) || 0)));
  const sails = p.sails !== false;
  const c = woCard();
  const cp = worldObjectCardPalette(pal, 'darkwood');
  cp.white = '#F4EBD6';
  cp.center = pal.accent;
  const lights: WorldObjectLight[] = [];
  if (style === 'skiff') {
    const hh = H * 0.32;
    const y0 = H * 0.12;
    c.body('main', [[-L / 2, y0 + hh * 0.3], [L * 0.3, y0], [L / 2, y0 + hh * 0.55], [L * 0.38, y0 + hh], [-L * 0.42, y0 + hh]]);
    c.paint('dark', [[-L / 2, y0 + hh * 0.3], [L * 0.3, y0], [L / 2, y0 + hh * 0.55], [L * 0.3, y0 + hh * 0.3]]);
    c.paint('accent', woRect(-L * 0.4, y0 + hh * 0.62, L * 0.32, y0 + hh * 0.72));
    for (let x = -L * 0.35; x < L * 0.3; x += 0.7) c.line('dark', [[x, y0 + hh * 0.35], [x, y0 + hh * 0.95]], 0.012);
    c.body('glow', [[L * 0.05, y0 + hh], [L * 0.3, y0 + hh], [L * 0.2, y0 + hh * 1.55], [L * 0.08, y0 + hh * 1.55]]);
    c.body('main', [[-L * 0.46, y0 + hh], [-L * 0.3, y0 + hh], [-L * 0.4, y0 + hh * 1.9], [-L * 0.48, y0 + hh * 1.9]]);
    for (const tx of [-L * 0.3, L * 0.15]) {
      c.body('dark', woRect(tx - 0.35, y0 - 0.12, tx + 0.35, y0 + 0.05));
      c.body('glow', woEllipse(tx, y0 - 0.14, 0.3, 0.08, 10));
    }
    lights.push({ x: -L * 0.08, y: y0 - 0.1, z: 0, color: pal.glow, radius: 3, amount: 0.9 });
    lights.push({ x: L * 0.18, y: y0 + hh * 1.3, z: 0, color: pal.glow, radius: 2, amount: 0.5 });
    return woStandee('skiff', c.parts, H, cp, { kind: 'object', depth: Math.min(s.w, s.d), lights });
  }
  if (style === 'canoe') {
    const hh = H * 0.2;
    const y0 = 0.05;
    const hull: P2[] = [[-L / 2, y0 + hh * 1.6], [-L * 0.44, y0 + hh * 0.5], [-L * 0.3, y0], [L * 0.3, y0], [L * 0.44, y0 + hh * 0.5], [L / 2, y0 + hh * 1.7], [L * 0.45, y0 + hh * 1.2], [L * 0.38, y0 + hh], [-L * 0.38, y0 + hh], [-L * 0.45, y0 + hh * 1.1]];
    c.body('main', hull);
    for (let x = -L * 0.36; x < L * 0.36; x += 0.3) {
      c.line('accent', [[x, y0 + hh * 0.45], [x + 0.15, y0 + hh * 0.75], [x + 0.3, y0 + hh * 0.45]], 0.03);
    }
    c.paint('dark', woRect(-L * 0.36, y0 + hh * 0.85, L * 0.36, y0 + hh));
    c.line('accent', woEllipse(L * 0.47, y0 + hh * 1.35, 0.1, 0.1, 10, 0, Math.PI * 3), 0.02);
    c.body('trunk', limbPoly(-L * 0.2, y0 - 0.05, L * 0.25, y0 - 0.05, 0.1, 0.1));
    if (masts > 0) {
      c.body('trunk', woRect(-0.04, y0 + hh, 0.04, H * 0.85));
      if (sails) {
        c.body('white', [[0.02, H * 0.83], [L * 0.28, H * 0.35], [0.02, y0 + hh * 1.3]]);
        c.body('white', [[0.02, H * 0.83], [-L * 0.18, H * 0.6], [-L * 0.1, y0 + hh * 1.5]]);
        for (let k = 1; k < 4; k++) c.line('accent', [[0.02, y0 + hh * 1.3 + (H * 0.83 - y0 - hh * 1.3) * (k / 4)], [L * 0.28 * (1 - k / 4), H * 0.35 + (H * 0.83 - H * 0.35) * (k / 4)]], 0.02);
      }
    }
    for (let i = 0; i < 3; i++) c.line('trunkDark', [[-L * 0.25 + i * L * 0.22, y0 + hh * 1.2], [-L * 0.3 + i * L * 0.22, y0 - 0.15]], 0.03);
    return woStandee('canoe', c.parts, H, cp, { kind: 'object', depth: Math.min(s.w, s.d) });
  }
  // galleon
  const hh = H * 0.3;
  const y0 = 0.08;
  const hull: P2[] = [
    [-L * 0.5, y0 + hh * 1.55], [-L * 0.47, y0 + hh * 0.6], [-L * 0.36, y0 + hh * 0.1], [-L * 0.1, y0], [L * 0.25, y0], [L * 0.42, y0 + hh * 0.35],
    [L * 0.5, y0 + hh * 1.1], [L * 0.45, y0 + hh * 1.05], [L * 0.4, y0 + hh], [-L * 0.22, y0 + hh], [-L * 0.26, y0 + hh * 1.5],
  ];
  c.body('main', hull);
  c.body('main', woRect(-L * 0.5, y0 + hh * 1.45, -L * 0.24, y0 + hh * 1.6));
  c.paint('dark', [[-L * 0.47, y0 + hh * 0.6], [-L * 0.36, y0 + hh * 0.1], [-L * 0.1, y0], [L * 0.25, y0], [L * 0.42, y0 + hh * 0.35], [L * 0.44, y0 + hh * 0.5], [-L * 0.47, y0 + hh * 0.62]]);
  c.paint('center', woRect(-L * 0.46, y0 + hh * 0.78, L * 0.43, y0 + hh * 0.86));
  for (let k = 1; k < 4; k++) c.line('trunkDark', [[-L * 0.42, y0 + hh * (0.2 + k * 0.15)], [L * 0.38, y0 + hh * (0.2 + k * 0.15)]], 0.012);
  for (let x = -L * 0.3; x < L * 0.3; x += L * 0.09) c.paint('ink', circlePoly(x, y0 + hh * 0.68, 0.07, 10, null, 0));
  for (const wx of [-L * 0.44, -L * 0.37, -L * 0.3]) c.paint('center', woRect(wx - 0.06, y0 + hh * 1.1, wx + 0.06, y0 + hh * 1.3));
  c.body('trunk', limbPoly(L * 0.44, y0 + hh * 1.05, L * 0.5 + 0.9, y0 + hh * 1.45, 0.08, 0.05));
  const mastXs = masts === 0 ? [] : masts === 1 ? [0] : masts === 2 ? [-L * 0.12, L * 0.2] : [-L * 0.2, L * 0.05, L * 0.28];
  const top = H * 0.98;
  mastXs.forEach((mx, i) => {
    const mh = top - (i === mastXs.length - 1 && masts > 1 ? H * 0.08 : 0) - (i === 0 && masts === 3 ? H * 0.1 : 0);
    c.body('trunk', woRect(mx - 0.06, y0 + hh, mx + 0.06, mh));
    c.body('center', [[mx, mh], [mx + 0.5, mh - 0.12], [mx, mh - 0.24]]);
    c.body('trunk', woRect(mx - 0.14, mh - 0.55, mx + 0.14, mh - 0.45));
    if (sails) {
      const sw = Math.min(L * 0.13, 1.3);
      const tiers = 3;
      for (let k = 0; k < tiers; k++) {
        const sy1 = mh - 0.6 - k * (mh - y0 - hh - 0.8) / tiers;
        const sy0 = sy1 - (mh - y0 - hh - 0.8) / tiers + 0.12;
        const w = sw * (1 - k * 0.12) * (1 - (tiers - 1 - k) * 0.1);
        const bil = 0.12;
        c.body('white', [[mx - w, sy1], [mx + w, sy1], [mx + w + bil, (sy0 + sy1) / 2], [mx + w * 0.95, sy0], [mx - w * 0.95, sy0], [mx - w - bil * 0.5, (sy0 + sy1) / 2]]);
        c.line('trunkDark', [[mx - w, sy1], [mx + w, sy1]], 0.04);
        c.line('accent', [[mx - w * 0.9, (sy0 + sy1) / 2], [mx + w * 0.9, (sy0 + sy1) / 2 + 0.03]], 0.012);
      }
    } else {
      for (let k = 0; k < 3; k++) c.body('white', woRect(mx - 0.9, mh - 0.7 - k * 0.9, mx + 0.9, mh - 0.58 - k * 0.9));
    }
    c.line('ink', [[mx, mh - 0.3], [i === 0 ? -L * 0.48 : L * 0.5 + 0.85, i === 0 ? y0 + hh * 1.6 : y0 + hh * 1.42]], 0.01);
  });
  lights.push({ x: -L * 0.37, y: y0 + hh * 1.2, z: 0, color: '#FFC86B', radius: 2.2, amount: 0.6, flicker: 0.3 });
  void rng;
  return woStandee('galleon', c.parts, H, cp, { kind: 'object', depth: Math.min(s.w, s.d), lights });
}

export function woGenScarecrow(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const H = s.h;
  const lean = Math.max(-0.4, Math.min(0.4, Number(p.lean) || 0)) * 0.25;
  const glow = Math.max(0, Math.min(1, Number(p.glow) || 0));
  const c = woCard();
  const cp = worldObjectCardPalette(pal, 'darkwood');
  const straw = worldObjectMaterials()['straw'] as Loose;
  cp.accent = straw.main;
  cp.center = straw.dark;
  const lights: WorldObjectLight[] = [];
  const armY = H * 0.62;
  const armW = Math.max(1.25, s.w * 1.25);
  if (style === 'drone') {
    c.body('trunk', woRect(-0.05, 0, 0.05, H * 0.78));
    c.body('trunk', woRect(-armW / 2, armY - 0.04, armW / 2, armY + 0.04));
    for (let i = 0; i < 5; i++) {
      const x = -armW / 2 + 0.1 + i * ((armW - 0.2) / 4);
      c.body('dark', woRibbon([[x, armY], [x + 0.04, armY - 0.25], [x - 0.02, armY - 0.45 - rng.next() * 0.2]], 0.12, 0.05));
    }
    const hy = H * 0.82;
    c.body('main', woRoundRect(-0.3, hy - 0.16, 0.3, hy + 0.16, 0.12));
    c.body('light', woRect(-0.45, hy + 0.12, 0.45, hy + 0.16));
    for (const rx of [-0.45, 0.45]) c.body('light', woEllipse(rx, hy + 0.2, 0.16, 0.03, 10));
    c.body('glow', circlePoly(0, hy, 0.08, 12, null, 0));
    c.paint('white', circlePoly(-0.025, hy + 0.025, 0.02, 6, null, 0));
    if (glow > 0) lights.push({ x: 0, y: hy, z: 0, color: pal.glow, radius: 1.8, amount: glow });
    woLean(c.parts, lean);
    return woStandee('scare_drone', c.parts, H, cp, { kind: 'object', depth: 0.3, lights, flex: 0.12, trunk: 0.5 });
  }
  if (style === 'effigy') {
    c.body('trunk', limbPoly(-armW / 2, armY + 0.05, armW / 2, armY - 0.03, 0.06, 0.05));
    for (const sx of [-1, 1]) for (let k = 0; k < 3; k++) c.body('trunk', limbPoly(sx * armW / 2, armY, sx * (armW / 2 + 0.12), armY + (k - 1) * 0.1, 0.025, 0.01));
    c.body('accent', [[-0.22, 0], [0.22, 0], [0.18, H * 0.4], [0.24, H * 0.62], [0.12, H * 0.72], [-0.12, H * 0.72], [-0.24, H * 0.62], [-0.18, H * 0.4]]);
    for (let k = 1; k < 8; k++) c.line('center', [[-0.2 + k * 0.05, 0.02], [-0.2 + k * 0.05 + rng.signed() * 0.03, H * 0.7]], 0.012);
    for (const by of [H * 0.15, H * 0.45, H * 0.66]) c.line('trunkDark', [[-0.23, by], [0.23, by + 0.02]], 0.03);
    const hy = H * 0.82;
    c.body('blush', woEllipse(0, hy, 0.22, 0.2, 14));
    c.line('trunkDark', [[0, hy + 0.18], [0.05, hy + 0.3]], 0.03);
    c.line('trim', [[-0.12, hy + 0.04], [-0.04, hy + 0.02]], 0.025);
    c.line('trim', [[0.04, hy + 0.02], [0.12, hy + 0.04]], 0.025);
    c.line('trim', woEllipse(0, hy - 0.06, 0.08, 0.05, 8, Math.PI * 1.1, Math.PI * 1.9), 0.02);
    for (let k = 0; k < 3; k++) c.body('main', leafPoly(0.18, hy + 0.05, 0.5 + k * 0.3, 0.3, 0.07, 6));
    woLean(c.parts, lean);
    return woStandee('effigy', c.parts, H, Object.assign(cp, { blush: '#D9853B', trim: '#8E3526', center: straw.dark }), { kind: 'object', depth: 0.3, flex: 0.1, trunk: 0.5 });
  }
  c.body('trunk', woRect(-0.05, 0, 0.05, H * 0.78));
  c.body('trunk', woRect(-armW / 2, armY - 0.035, armW / 2, armY + 0.035));
  // straw tufts out of the sleeves
  for (const sx of [-1, 1]) for (let k = 0; k < 4; k++) c.body('accent', [[sx * armW * 0.44, armY - 0.06], [sx * (armW * 0.5 + 0.08 + rng.next() * 0.06), armY - 0.1 + k * 0.06], [sx * armW * 0.44, armY + 0.06]]);
  // shirt
  c.body('main', [[-armW * 0.45, armY + 0.14], [armW * 0.45, armY + 0.14], [armW * 0.45, armY - 0.13], [0.3, armY - 0.16], [0.32, H * 0.3], [-0.32, H * 0.32], [-0.3, armY - 0.16], [-armW * 0.45, armY - 0.13]]);
  c.paint('light', woRect(0.06, H * 0.4, 0.24, H * 0.52));
  c.line('ink', [[0.06, H * 0.4], [0.24, H * 0.52]], 0.014);
  c.line('ink', [[0.06, H * 0.52], [0.24, H * 0.4]], 0.014);
  c.paint('dark', woRect(-0.3, H * 0.36, 0.3, H * 0.4));
  c.line('dark', [[-armW * 0.3, armY], [armW * 0.3, armY]], 0.012);
  for (let k = 0; k < 6; k++) c.body('accent', [[-0.28 + k * 0.11, H * 0.33], [-0.3 + k * 0.11 + rng.signed() * 0.03, H * 0.24], [-0.23 + k * 0.11, H * 0.32]]);
  // head (big and round: it is a cartoon)
  const hy = H * 0.79;
  const hr = 0.34;
  c.body('light', woEllipse(0, hy, hr, hr * 0.95, 18));
  c.line('dark', [[-hr * 0.9, hy - hr * 0.45], [hr * 0.9, hy - hr * 0.45]], 0.02);
  c.paint('ink', circlePoly(-hr * 0.38, hy + hr * 0.16, hr * 0.15, 8, null, 0));
  c.paint('ink', circlePoly(hr * 0.38, hy + hr * 0.16, hr * 0.15, 8, null, 0));
  c.paint('white', circlePoly(-hr * 0.42, hy + hr * 0.22, hr * 0.05, 6, null, 0));
  c.paint('white', circlePoly(hr * 0.34, hy + hr * 0.22, hr * 0.05, 6, null, 0));
  const smile: P2[] = [];
  for (let i = 0; i <= 8; i++) smile.push([-hr * 0.5 + i * hr * 0.125, hy - hr * 0.3 - Math.sin((i / 8) * Math.PI) * hr * 0.18]);
  c.line('ink', smile, 0.018);
  for (let i = 1; i < 8; i += 2) c.line('ink', [[smile[i]![0], smile[i]![1] + 0.03], [smile[i]![0], smile[i]![1] - 0.03]], 0.012);
  c.paint('blush', woEllipse(-hr * 0.62, hy - hr * 0.18, hr * 0.16, hr * 0.1, 8));
  c.paint('blush', woEllipse(hr * 0.62, hy - hr * 0.18, hr * 0.16, hr * 0.1, 8));
  // straw hat
  c.body('center', woEllipse(0, hy + hr * 0.72, hr * 1.55, hr * 0.24, 18));
  c.body('accent', [[-hr * 0.72, hy + hr * 0.75], [hr * 0.72, hy + hr * 0.75], [hr * 0.45, hy + hr * 1.65], [-hr * 0.35, hy + hr * 1.72]]);
  c.paint('main', woRect(-hr * 0.68, hy + hr * 0.82, hr * 0.68, hy + hr * 1.02));
  if (glow > 0) {
    c.paint('glow', circlePoly(-hr * 0.38, hy + hr * 0.16, hr * 0.1, 8, null, 0));
    c.paint('glow', circlePoly(hr * 0.38, hy + hr * 0.16, hr * 0.1, 8, null, 0));
    lights.push({ x: 0, y: hy, z: 0, color: pal.glow, radius: 1.6, amount: glow });
  }
  woLean(c.parts, lean);
  return woStandee('scarecrow', c.parts, H, cp, { kind: 'object', depth: 0.3, lights, flex: 0.12, trunk: 0.55 });
}

export function woGenBigTree(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const H = s.h;
  const awake = (Number(p.awake) || 0) > 0.5;
  const talking = (Number(p.talking) || 0) > 0.5;
  const glow = Math.max(0, Math.min(1, Number(p.glow) || 0));
  const c = woCard();
  const cp = worldObjectCardPalette(pal, 'log');
  const lights: WorldObjectLight[] = [];
  const TW = Math.max(0.9, s.w * 0.45);
  const crownW = Math.max(s.w * 1.7, H * 0.62);
  const trunkTop = H * 0.58;
  // roots + trunk
  const trunk: P2[] = [[-TW * 1.2, 0], [-TW * 0.7, 0.12], [-TW * 0.55, H * 0.1], [-TW * 0.5, trunkTop], [TW * 0.5, trunkTop], [TW * 0.55, H * 0.1], [TW * 0.7, 0.12], [TW * 1.25, 0], [TW * 0.35, 0.05], [0, 0.12], [-TW * 0.4, 0.05]];
  c.body('trunk', trunk);
  c.body('trunk', limbPoly(-TW * 0.3, trunkTop - 0.4, -crownW * 0.3, H * 0.75, TW * 0.45, TW * 0.2));
  c.body('trunk', limbPoly(TW * 0.3, trunkTop - 0.5, crownW * 0.28, H * 0.72, TW * 0.45, TW * 0.2));
  c.body('trunk', limbPoly(0, trunkTop - 0.2, 0.1, H * 0.85, TW * 0.5, TW * 0.25));
  // bark lines
  for (let i = 0; i < 5; i++) {
    const x = -TW * 0.4 + i * TW * 0.2;
    c.line('trunkDark', [[x, 0.2], [x + rng.signed() * 0.06, H * 0.12], [x + rng.signed() * 0.08, H * 0.2]], 0.025);
  }
  // crown
  const lumps = 11;
  for (let i = 0; i < lumps; i++) {
    const t = i / (lumps - 1);
    const cx = (t - 0.5) * crownW * 0.85;
    const cy = H * 0.68 + Math.sin(t * Math.PI) * H * 0.2 + rng.signed() * 0.15;
    c.body('main', circlePoly(cx, cy, H * (0.1 + 0.04 * rng.next()), 16, rng, 0.05));
  }
  c.body('main', circlePoly(0, H * 0.88, H * 0.12, 16, rng, 0.05));
  for (let i = 0; i < 6; i++) c.paint('dark', circlePoly(rng.signed() * crownW * 0.38, H * 0.62 + rng.next() * H * 0.06, H * 0.07, 12, rng, 0.08));
  for (let i = 0; i < 5; i++) c.paint('light', circlePoly(-crownW * 0.1 + rng.signed() * crownW * 0.25, H * 0.85 + rng.next() * H * 0.08, H * 0.035, 10, rng, 0.1));
  // hanging moss
  for (let i = 0; i < 6; i++) {
    const mx = rng.signed() * crownW * 0.38;
    c.line('dark', [[mx, H * 0.6], [mx + 0.05, H * 0.52], [mx - 0.03, H * 0.46]], 0.04);
  }
  // face on the trunk (the hollow tree has a dark hollow instead)
  const fy = H * 0.3;
  const ex = TW * 0.28;
  const treeFx: Loose[] = [];
  if (style === 'hollow') {
    c.paint('ink', woEllipse(0, H * 0.16, TW * 0.3, H * 0.12, 16));
    c.paint('trunkDark', woEllipse(0, H * 0.16, TW * 0.36, H * 0.14, 16, Math.PI * 0.1, Math.PI * 0.9));
    for (let k = 0; k < 3; k++) c.paint('dark', circlePoly(TW * (0.2 - k * 0.2), H * (0.34 + k * 0.05), 0.09, 8, rng, 0.2));
  } else if (awake) {
    for (const sx of [-1, 1]) {
      const eye = c.parts.length;
      c.paint('white', woEllipse(sx * ex, fy, TW * 0.16, TW * 0.2, 14));
      c.paint('ink', circlePoly(sx * ex + 0.02, fy - 0.02, TW * 0.09, 10, null, 0));
      c.paint('white', circlePoly(sx * ex - 0.01, fy + 0.03, TW * 0.03, 6, null, 0));
      // the eyes blink now and then (both at once: same period and phase)
      treeFx.push(woRigFx(c.parts, eye, c.parts.length, sx * ex, fy, -0.01, 'blink', { period: 3.7, phase: 0.3, stepFps: 12 }, Object.assign({}, cp, { white: '#FFFFFF' })));
      // raised, hinged brows
      c.paint('trunkDark', woRibbon([[sx * ex - TW * 0.2, fy + TW * 0.28], [sx * ex, fy + TW * 0.38], [sx * ex + TW * 0.2, fy + TW * 0.3]], TW * 0.1, TW * 0.08));
    }
  } else {
    for (const sx of [-1, 1]) {
      c.line('ink', woEllipse(sx * ex, fy + 0.02, TW * 0.15, TW * 0.08, 8, Math.PI * 1.05, Math.PI * 1.95), 0.05);
      c.paint('trunkDark', woRibbon([[sx * ex - TW * 0.22, fy + TW * 0.17], [sx * ex, fy + TW * 0.15], [sx * ex + TW * 0.22, fy + TW * 0.12]], TW * 0.12, TW * 0.1));
    }
    // floating Z's (live: they drift up and fade, one after another)
    for (let k = 0; k < 3; k++) {
      const zx = TW * 0.55 + k * 0.3;
      const zy = fy + TW * 0.45 + k * 0.35;
      const zs = 0.12 + k * 0.04;
      const zi = c.parts.length;
      c.line('white', [[zx, zy + zs], [zx + zs, zy + zs], [zx, zy], [zx + zs, zy]], 0.03);
      treeFx.push(woRigFx(c.parts, zi, zi + 1, TW * 0.55, fy + TW * 0.45, -0.01, 'rise', { amp: 0.9, period: 3.6, phase: k / 3, stepFps: 8 }, Object.assign({}, cp, { white: '#FFFFFF' })));
      const f = treeFx[treeFx.length - 1];
      // each Z starts from the first Z's spot and floats up along the same path
      f.parts[0].line = f.parts[0].line.map((q: P2) => [q[0] - k * 0.3, q[1] - k * 0.35]);
    }
  }
  if (style !== 'hollow') c.paint('trunkDark', woEllipse(0, fy - TW * 0.16, TW * 0.09, TW * 0.12, 10));
  if (style === 'hollow') {
    // no mouth
  } else if (talking) {
    const mouth = c.parts.length;
    c.paint('ink', [[-TW * 0.24, fy - TW * 0.36], [TW * 0.24, fy - TW * 0.36], [TW * 0.2, fy - TW * 0.6], [0, fy - TW * 0.66], [-TW * 0.2, fy - TW * 0.6]]);
    c.paint('blush', woEllipse(0, fy - TW * 0.56, TW * 0.12, TW * 0.05, 10));
    // live: the mouth chatters open and shut (stop-motion, a new shape every step)
    treeFx.push(woRigFx(c.parts, mouth, c.parts.length, 0, fy - TW * 0.36, -0.01, 'talk', { amp: 0.85, stepFps: 8, seed: hashSeed('talk' + style) }, Object.assign({}, cp, { blush: '#FF8FB1' })));
  } else {
    const m: P2[] = [];
    for (let i = 0; i <= 8; i++) m.push([-TW * 0.22 + i * TW * 0.055, fy - TW * 0.38 - (awake ? Math.sin((i / 8) * Math.PI) * TW * 0.06 : Math.sin((i / 8) * Math.PI * 2) * TW * 0.02)]);
    c.line('ink', m, 0.04);
  }
  if (style === 'totem') {
    for (let k = 0; k < 3; k++) {
      const sy = H * (0.09 + k * 0.13);
      const sx = (k % 2 ? 1 : -1) * TW * 0.25;
      const spiral: P2[] = [];
      for (let i = 0; i <= 20; i++) spiral.push([sx + Math.cos(i * 0.55) * (0.02 + i * 0.008), sy + Math.sin(i * 0.55) * (0.02 + i * 0.008)]);
      if (k !== 1) c.line('accent', spiral, 0.035);
    }
    for (const bx of [-crownW * 0.25, crownW * 0.1, crownW * 0.3]) {
      c.line('trunkDark', [[bx, H * 0.6], [bx, H * 0.5]], 0.015);
      c.body('accent', leafPoly(bx, H * 0.5, Math.PI, 0.22, 0.07, 6));
    }
  }
  if (style === 'biospire') {
    for (let k = 0; k < 4; k++) {
      const x = -TW * 0.35 + k * TW * 0.23;
      c.line('glow', [[x, 0.15], [x + rng.signed() * 0.1, H * 0.25], [x * 0.6 + rng.signed() * 0.1, H * 0.45], [x * 0.3, trunkTop]], 0.03);
    }
    for (const by of [H * 0.06, H * 0.5]) c.paint('trim', woRect(-TW * 0.56, by, TW * 0.56, by + 0.14));
    for (let i = 0; i < 9; i++) c.paint('glow', circlePoly(rng.signed() * crownW * 0.4, H * 0.65 + rng.next() * H * 0.25, 0.06, 8, null, 0));
    lights.push({ x: 0, y: H * 0.35, z: -0.2, color: pal.glow, radius: 4, amount: 0.5 + glow * 0.7 });
  } else if (glow > 0) {
    lights.push({ x: 0, y: H * 0.3, z: -0.2, color: pal.glow, radius: 3, amount: glow });
  }
  // leaves drifting down from the crown (the bio-spire sheds glowing data flakes)
  const bio = style === 'biospire';
  treeFx.push({ type: 'leaves', shape: bio ? 'flake' : 'leaf', x0: -crownW * 0.4, x1: crownW * 0.4, yTop: H * 0.62, yBottom: 0.05, z: 0, count: bio ? 8 : 7, size: H * (bio ? 0.012 : 0.03), drift: 0.3, stepFps: 12, seed: hashSeed('leaves' + style),
    colors: bio ? { front: pal.glow } : { front: cp.main, alt: style === 'totem' ? cp.accent : cp.light, back: mixColor(cp.main, '#C8A062', 0.55) } });
  return woStandee('bigtree_' + style, c.parts, H, cp, { kind: 'tree', tint: 'plant', depth: s.d, lights, flex: 0.12, trunk: 0.55, fx: treeFx });
}

/**
 * The Great Falls: folded cardboard cliff with a notch, a lip the water pours over, a pool that is
 * always part of it (with a bank and a rock rim) and an optional river outlet. The water itself is
 * animated (`fx`, see worldObjectFxFrame): a pleated curtain scrolling down the cliff, die-cut sheets
 * tumbling off the lip, foam, droplets, ripples, mist and — in the enchanted falls — fairy motes.
 */
export function woGenWaterfall(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectFolded {
  const style = String(p.style);
  const W = s.w;
  const H = s.h;
  const D = s.d;
  const spill = style === 'spillway';
  const glacial = style === 'glacial';
  const mist = Math.max(0, Math.min(1, Number(p.mist) || 0));
  const glow = Math.max(0, Math.min(1, Number(p.glow) || 0));
  const poolSize = Math.max(0.5, Math.min(1.6, Number(p.poolSize) || 1));
  const river = String(p.river || 'none');
  const riverLen = Math.max(1, Math.min(10, Number(p.riverLength) || 3));
  const parts: SetPart[] = [];
  const lights: WorldObjectLight[] = [];
  const mats = worldObjectMaterials();
  const water: Loose = spill ? { main: '#2FA8BD', dark: '#1D7A8C', light: '#9BF3FF', foam: '#E8FEFF' } : glacial ? { main: '#8FCBE6', dark: '#5C9FC4', light: '#E4F6FF', foam: '#FFFFFF' } : { main: '#5FAEDC', dark: '#3A84B8', light: '#CDEFFF', foam: '#FFFFFF' };
  const rock: Loose = spill ? { main: '#A4A7A3', dark: '#6F726E', light: '#CFD2CD' } : glacial ? (mats['ice'] as Loose) : { main: pal.main, dark: pal.dark, light: pal.light };
  const fallW = Math.max(1, W * 0.42);
  const zf = -D / 2 + Math.min(0.4, D * 0.25);
  const lipY = H * 0.9;
  // --- cliff: a jagged slab with a notch where the water pours
  const steps = 9;
  const prof: P2[] = [[-W / 2, 0], [W / 2, 0]];
  for (let i = steps; i >= 0; i--) {
    const x = -W / 2 + (W * i) / steps;
    const inNotch = Math.abs(x) < fallW / 2 + 0.05;
    const y = inNotch ? lipY : H * (0.93 + rng.next() * 0.07) - (Math.abs(x) > W * 0.4 ? H * 0.12 * rng.next() : 0);
    prof.push([x, spill ? (inNotch ? lipY : H) : y]);
  }
  const cliffMat = spill ? 'stone' : 'stone';
  const cliff = extrudeProfile(prof, 'z', zf, D / 2, { front: cliffMat, side: cliffMat, top: 'stoneTop', slope: 'stoneTop', color: rock.main, topColor: rock.light });
  const face = woFaceToward(cliff, [0, 0, -1]);
  for (const f of cliff) if (Math.abs(f.n[1]) < 0.5) f.lines = spill ? woFaceLines(f, 'v', 1.2).concat(woFaceLines(f, 'h', 1.6)) : patternLines('strata', f.pts, f.n, 'falls' + f.n.join());
  if (face) {
    const o: V3 = [0, 0, zf];
    if (spill) {
      for (const sx of [-1, 1]) for (let k = 0; k < 2; k++) {
        const gx = sx * (fallW / 2 + (W / 2 - fallW / 2) * 0.5);
        const gy = H * (0.25 + k * 0.35);
        const grate = planeRect(o, face.n, gx, gy, 0.7, 0.6);
        woDecal(face, grate, 'slot', undefined, woFaceLines({ pts: grate, n: face.n, mat: 'slot' }, 'v', 0.14));
        woDecal(face, planeRect(o, face.n, gx, gy + 0.45, 0.12, 0.12), 'glow', '#FFB347');
      }
      woDecal(face, planeRect(o, face.n, 0, 0.25, W * 0.96, 0.16), 'paint', '#F2C94C', woFaceLines({ pts: planeRect(o, face.n, 0, 0.25, W * 0.96, 0.16), n: face.n, mat: 'x' }, 'v', 0.2));
    } else {
      // darker wet streaks down the face either side of the falls, and moss / frost on the ledges
      for (const sx of [-1, 1]) woDecal(face, [woOnFace(o, face.n, sx * fallW * 0.5, lipY), woOnFace(o, face.n, sx * fallW * 0.78, lipY * 0.8), woOnFace(o, face.n, sx * fallW * 0.7, 0), woOnFace(o, face.n, sx * fallW * 0.5, 0)], 'shade', mixColor(rock.main, '#1a3350', 0.22));
      woMoss(face, o, glacial ? 0 : 0.5, -W / 2 + 0.2, W / 2 - 0.2, H * 0.9, 0.05, '#5E8A3C', rng);
    }
  }
  parts.push(woPart('cliff', cliff));
  // the river on top of the cliff that feeds the falls (seen over the lip)
  parts.push(woPart('headwater', [{ pts: [[-fallW / 2 + 0.02, lipY + 0.005, zf], [fallW / 2 - 0.02, lipY + 0.005, zf], [fallW / 2 - 0.02, lipY + 0.005, D / 2], [-fallW / 2 + 0.02, lipY + 0.005, D / 2]], n: [0, 1, 0], mat: 'water', color: water.main, lines: [[[-fallW * 0.3, lipY + 0.006, D * 0.2], [fallW * 0.1, lipY + 0.006, D * 0.2]], [[-fallW * 0.1, lipY + 0.006, D * 0.35], [fallW * 0.3, lipY + 0.006, D * 0.35]]] }], { shadow: false }));
  // rock ledges jutting out of the cliff face either side of the falls
  if (!spill) {
    for (const sx of [-1, 1]) for (let k = 0; k < 2; k++) {
      const lx0 = sx * (fallW / 2 + 0.2 + rng.next() * 0.4);
      const lx1 = lx0 + sx * (0.8 + rng.next() * 0.9);
      const ly = H * (0.28 + k * 0.3 + rng.next() * 0.08);
      const ledge = woBox(Math.min(lx0, lx1), Math.max(lx0, lx1), ly - 0.22, ly, zf - 0.35 - rng.next() * 0.2, zf + 0.02, 'stone', rock.main, 'stoneTop', glacial ? '#F4FBFF' : rock.light);
      parts.push(woPart('ledge' + sx + k, ledge, { shadow: false, sortZ: zf - 0.05 }));
    }
  }
  // static water curtain (the pleats and sheets animate in front of it)
  parts.push(woPart('curtain', [{ pts: [[-fallW / 2, lipY, zf - 0.02], [fallW / 2, lipY, zf - 0.02], [fallW / 2, 0.02, zf - 0.02], [-fallW / 2, 0.02, zf - 0.02]], n: [0, 0, -1], mat: 'water', color: water.dark }], { shadow: false, sortZ: zf - 0.015 }));
  // the lip: a ledge the water pours over (drawn after the sheets so they appear from behind it)
  const lip = woBox(-fallW / 2 - 0.15, fallW / 2 + 0.15, lipY - 0.18, lipY + 0.02, zf - 0.32, zf + 0.05, spill ? 'metal' : 'stone', spill ? '#7F8A8E' : rock.light, spill ? 'metal' : 'stoneTop', spill ? '#B5C0C4' : mixColor(rock.light, '#FFFFFF', 0.2));
  parts.push(woPart('lip', lip, { shadow: false, sortZ: zf - 0.36 }));
  // --- pool: always there, in front of the falls
  const prx = Math.max(fallW * 0.85, W * 0.42) * poolSize;
  const prz = Math.max(1.4, Math.min(2.8, W * 0.32)) * poolSize;
  const pcz = zf - prz * 0.92;
  const py = 0.035;
  const ring = (rx: number, rz: number, y: number, n: number): V3[] => {
    const pts: V3[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      if (spill) {
        // a squarer basin
        const c = Math.cos(a);
        const sn = Math.sin(a);
        const k = 1 / Math.pow(Math.pow(Math.abs(c), 4) + Math.pow(Math.abs(sn), 4), 0.25);
        pts.push([c * k * rx, y, pcz + sn * k * rz]);
      } else pts.push([Math.cos(a) * rx * (1 + (rng.next() - 0.5) * 0.06), y, pcz + Math.sin(a) * rz * (1 + (rng.next() - 0.5) * 0.06)]);
    }
    return pts;
  };
  const bank = ring(prx + 0.22, prz + 0.18, 0.012, 28);
  const surface = ring(prx, prz, py, 28);
  const poolFaces: SetFace[] = [
    { pts: bank, n: [0, 1, 0], mat: spill ? 'metal' : 'stoneTop', color: spill ? '#8E99A6' : mixColor(rock.main, '#3a2a1a', 0.25) },
    { pts: surface, n: [0, 1, 0], mat: 'water', color: water.main, lines: [ring(prx * 0.55, prz * 0.5, py + 0.002, 20).concat([ring(prx * 0.55, prz * 0.5, py + 0.002, 20)[0] as V3])] },
  ];
  parts.push(woPart('pool', poolFaces, { shadow: false, sortZ: zf + 0.6 }));
  // --- river outlet
  let riverPath: P2[] | null = null;
  const rw = Math.max(0.7, fallW * 0.55);
  if (river === 'front') riverPath = [[0, pcz - prz * 0.85], [0.25, pcz - prz - riverLen * 0.5], [-0.1, pcz - prz - riverLen]];
  else if (river === 'left' || river === 'right') {
    const sx = river === 'left' ? -1 : 1;
    riverPath = [[sx * prx * 0.85, pcz], [sx * (prx + riverLen * 0.5), pcz - 0.25], [sx * (prx + riverLen), pcz + 0.1]];
  }
  if (riverPath) {
    const left: V3[] = [];
    const right: V3[] = [];
    const n = 12;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const seg = t * (riverPath.length - 1);
      const k = Math.min(riverPath.length - 2, Math.floor(seg));
      const f = seg - k;
      const a = riverPath[k] as P2;
      const b = riverPath[k + 1] as P2;
      const x = a[0] + (b[0] - a[0]) * f;
      const z = a[1] + (b[1] - a[1]) * f;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const l = Math.hypot(dx, dz) || 1;
      const wob = 1 + Math.sin(t * 9 + rng.next()) * 0.08;
      left.push([x - (dz / l) * (rw / 2) * wob, py, z + (dx / l) * (rw / 2) * wob]);
      right.push([x + (dz / l) * (rw / 2) * wob, py, z - (dx / l) * (rw / 2) * wob]);
    }
    const bankL = left.map((q, i) => [q[0] + (q[0] - (right[i] as V3)[0]) * 0.12, 0.012, q[2] + (q[2] - (right[i] as V3)[2]) * 0.12] as V3);
    const bankR = right.map((q, i) => [q[0] + (q[0] - (left[i] as V3)[0]) * 0.12, 0.012, q[2] + (q[2] - (left[i] as V3)[2]) * 0.12] as V3);
    parts.push(woPart('river', [
      { pts: bankL.concat(bankR.slice().reverse()), n: [0, 1, 0], mat: 'stoneTop', color: mixColor(rock.main, '#3a2a1a', 0.25) },
      { pts: left.concat(right.slice().reverse()), n: [0, 1, 0], mat: 'water', color: water.main },
    ], { shadow: false, sortZ: zf + 0.55 }));
  }
  // --- rim rocks around the front of the pool (a gap where the river leaves)
  const rimN = Math.max(7, Math.round((prx * 2.6) / 0.4));
  for (let i = 0; i < rimN; i++) {
    const a = Math.PI * 1.05 + (Math.PI * 0.9 * (i + (spill ? 0 : (rng.next() - 0.5) * 0.6))) / (rimN - 1);
    const out = spill ? 0.1 : 0.06 + rng.next() * 0.12;
    const x = Math.cos(a) * (prx + out);
    const z = pcz + Math.sin(a) * (prz + out);
    if (riverPath) {
      const exit = riverPath[0] as P2;
      if (Math.hypot(x - exit[0], z - exit[1]) < rw * 0.9) continue;
    }
    if (!spill && rng.next() < 0.18) continue;
    const r = 0.07 + rng.next() * (rng.next() < 0.25 ? 0.2 : 0.09);
    const rockFaces = spill
      ? woBox(x - r, x + r, 0, r * 0.9, z - r * 0.5, z + r * 0.5, 'metal', '#8E99A6', 'metal', '#B5C0C4')
      : woLathe([[r, 0], [r * 0.95, r * 0.5], [r * 0.55, r * 0.95], [0, r]], 6, x, z, 'stone', i % 2 ? rock.main : mixColor(rock.main, rock.light, 0.4), { rot: rng.next() * 3, sz: 0.8, topColor: rock.light });
    parts.push(woPart('rim' + i, rockFaces, { shadow: false }));
  }
  // flanking boulders at the foot of the cliff
  for (const sx of [-1, 1]) {
    const bx = sx * (fallW / 2 + 0.55 + rng.next() * 0.3);
    const br = 0.45 + rng.next() * 0.25;
    const bz = zf - br * 0.6;
    const boulder = spill
      ? woBox(bx - br, bx + br, 0, br * 1.3, bz - br * 0.6, bz + br * 0.6, 'stone', rock.dark, 'stoneTop', rock.main)
      : woLathe([[br, 0], [br * 1.02, br * 0.55], [br * 0.7, br * 1.1], [br * 0.3, br * 1.35], [0, br * 1.4]], 7, bx, bz, 'stone', rock.dark, { rot: rng.next() * 3, sz: 0.75, topColor: rock.main });
    for (const f of boulder) f.tone = rng.signed() * 0.08;
    parts.push(woPart('boulder' + sx, boulder, { shadow: false }));
  }
  // floating ice floes (glacial)
  if (glacial) {
    for (let i = 0; i < 4; i++) {
      const fx0 = (rng.next() - 0.5) * prx * 1.3;
      const fz0 = pcz + (rng.next() - 0.5) * prz * 1.1;
      const fr = 0.18 + rng.next() * 0.15;
      parts.push(woPart('floe' + i, [{ pts: [[fx0 - fr, py + 0.03, fz0], [fx0 - fr * 0.3, py + 0.03, fz0 - fr * 0.7], [fx0 + fr, py + 0.03, fz0 - fr * 0.2], [fx0 + fr * 0.5, py + 0.03, fz0 + fr * 0.6]], n: [0, 1, 0], mat: 'ice', color: '#F4FBFF' }], { shadow: false, sortZ: zf + 0.5 }));
    }
  }
  const fxColors = { water: water.main, deep: water.dark, mid: mixColor(water.main, water.light, 0.5), light: water.light, foam: water.foam, back: '#C89F70', glow: spill ? '#7FFBFF' : pal.glow };
  const speed = Math.max(0.2, Math.min(2.5, Number(p.speed) || 1));
  const erratic = Math.max(0, Math.min(1, Number(p.erratic) || 0));
  const stepFps = Math.max(0, Math.min(30, Math.round(Number(p.stopMotion) || 0)));
  const seed = hashSeed(String(rng.next()));
  const fx: Loose[] = [
    { type: 'cascade', shape: spill ? 'flap' : glacial ? 'shard' : 'ribbon', x0: -fallW / 2 + 0.06, x1: fallW / 2 - 0.06, yTop: lipY - 0.05, yBottom: py + 0.02, z: zf - 0.05, depth: 0.22, count: Math.max(4, Math.min(60, Math.round(Number(p.sheets) || 24))), speed, erratic, stepFps, seed, colors: fxColors },
    { type: 'splash', x0: -fallW / 2, x1: fallW / 2, y: py, z: zf - 0.18, count: Math.round(6 + fallW * 2), erratic, stepFps, seed: seed + 1, colors: fxColors },
    { type: 'pool', cx: 0, cz: pcz, y: py + 0.004, rx: prx, rz: prz, x0: -fallW / 2, x1: fallW / 2, zImpact: zf - 0.25, count: 6, stepFps, seed: seed + 2, colors: fxColors, sortZ: zf + 0.59 },
  ];
  if (mist > 0.02) fx.push({ type: 'mist', x0: -fallW / 2 - 0.4, x1: fallW / 2 + 0.4, y: py, z: zf - 0.45, height: H * 0.4, count: Math.round(3 + mist * 7), amount: mist, stepFps, seed: seed + 3, colors: fxColors });
  if (riverPath) fx.push({ type: 'river', path: riverPath, y: py + 0.005, width: rw, speed, count: Math.round(4 + riverLen * 1.5), stepFps, seed: seed + 4, colors: fxColors });
  if (glow > 0.05 && !spill) fx.push({ type: 'motes', x0: -W / 2, x1: W / 2, y0: H * 0.1, y1: H * 0.85, z: zf - 0.6, count: Math.round(4 + glow * 10), amount: glow, stepFps, seed: seed + 5, colors: fxColors });
  if (spill) lights.push({ x: 0, y: H * 0.35, z: zf - 0.3, color: '#5FE3F2', radius: 4, amount: 0.6 + glow * 0.5 });
  else if (glow > 0.05) lights.push({ x: 0, y: H * 0.5, z: zf - 0.4, color: pal.glow, radius: 3.5, amount: glow * 0.7 });
  lights.push({ x: 0, y: 0.2, z: pcz, color: water.light, radius: Math.max(2, prx * 1.5), amount: spill ? 0.5 : 0.18 });
  const built = woFolded(parts, lights) as Loose;
  built.fx = fx;
  return built as WorldObjectFolded;
}

// ---------------------------------------------------------------------------------------------
// Animated effects (fx): deterministic frames of living cardboard (the renderer and Unity port this)
// ---------------------------------------------------------------------------------------------

/** Integer hash → [0, 1) (no strings, cheap enough to call many times a frame). */
export function woRand(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul((b | 0) + 0x9e37, 0x165667b1) ^ Math.imul((c | 0) + 0x7f4a, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/**
 * A card of an effect in world space: local shape (u across, v up), centre (x, y, z), yaw about the
 * vertical axis, roll in the card plane, scale (sx, sy) and a per-step "boil" (hand-animated jitter).
 * Returns the points and whether the printed side faces the camera (else the kraft back shows).
 */
export function woFxCard(shape: P2[], x: number, y: number, z: number, yaw: number, roll: number, sx: number, sy: number, boil: number, boilSeed: number): { pts: V3[]; front: boolean } {
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const cy = Math.cos(yaw);
  const sy2 = Math.sin(yaw);
  const pts: V3[] = [];
  for (let i = 0; i < shape.length; i++) {
    const q = shape[i] as P2;
    const j = boil > 0 ? (woRand(boilSeed, i, 11) - 0.5) * boil : 0;
    const k = boil > 0 ? (woRand(boilSeed, i, 12) - 0.5) * boil : 0;
    const u = q[0] * sx + j;
    const v = q[1] * sy + k;
    const ru = u * cr - v * sr;
    const rv = u * sr + v * cr;
    pts.push([x + ru * cy, y + rv, z + ru * sy2]);
  }
  return { pts, front: cy >= 0 };
}

/** Shapes of falling sheets (unit-ish, centred): a pleated ribbon, an ice shard, a split-flap panel. */
export function woFxShape(kind: string, variant: number): P2[] {
  if (kind === 'shard') {
    const n = 5 + (variant % 2);
    const pts: P2[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + variant * 0.7;
      const r = 0.5 * (0.55 + 0.45 * woRand(variant, i, 3));
      pts.push([Math.cos(a) * r * 0.8, Math.sin(a) * r * 1.2]);
    }
    return pts;
  }
  if (kind === 'flap') return [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
  if (kind === 'ball') {
    // a crumpled paper ball: a lumpy polygon
    const pts: P2[] = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const r = 0.5 * (0.72 + 0.28 * woRand(variant + 40, i, 5));
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    return pts;
  }
  // ribbon: a strip whose long edges are cut in a zigzag (pleats), with a rounded lead
  const pleats = 3 + (variant % 3);
  const left: P2[] = [];
  const right: P2[] = [];
  for (let i = 0; i <= pleats; i++) {
    const v = 0.5 - i / pleats;
    const o = i % 2 ? 0.09 : -0.03;
    left.push([-0.5 + o, v]);
    right.push([0.5 + o, v]);
  }
  return [[-0.2, 0.56], [0.2, 0.56]].concat(right, left.reverse()) as P2[];
}

/** Every animated card of `fxList` at time `t` (seconds), back to front by `sortZ`. Pure and deterministic. */
export function worldObjectFxFrame(fxList: Loose[], t: number): Loose[] {
  const out: Loose[] = [];
  for (const fx of Array.isArray(fxList) ? fxList : []) {
    if (!fx) continue;
    if (fx.type === 'cascade') woFxCascade(fx, t, out);
    else if (fx.type === 'splash') woFxSplash(fx, t, out);
    else if (fx.type === 'pool') woFxPool(fx, t, out);
    else if (fx.type === 'mist') woFxMist(fx, t, out);
    else if (fx.type === 'river') woFxRiver(fx, t, out);
    else if (fx.type === 'motes') woFxMotes(fx, t, out);
    else if (fx.type === 'flames') woFxFlames(fx, t, out);
    else if (fx.type === 'rig') woFxRig(fx, t, out);
    else if (fx.type === 'rings') woFxRings(fx, t, out);
    else if (fx.type === 'smoke') woFxSmoke(fx, t, out);
    else if (fx.type === 'sparks') woFxSparks(fx, t, out);
    else if (fx.type === 'jets') woFxJets(fx, t, out);
    else if (fx.type === 'glints') woFxGlints(fx, t, out);
    else if (fx.type === 'leaves') woFxLeaves(fx, t, out);
    else if (fx.type === 'ribbons') woFxRibbons(fx, t, out);
  }
  out.sort((a, b) => b.sortZ - a.sortZ);
  return out;
}

/**
 * Whether a still picture (thumbnail, baked PNG) prints this effect frozen: the water of falls and
 * fountains yes; passing things (smoke, sparks, glints, falling leaves) no. `still` on the entry wins.
 */
export function worldObjectFxInStill(fx: Loose): boolean {
  if (fx && typeof fx.still === 'boolean') return fx.still;
  return ['smoke', 'sparks', 'glints', 'leaves'].indexOf(String(fx && fx.type)) < 0;
}

/** Stop-motion time: held on whole frames of `fps` (0 = smooth). Returns [time, frame index]. */
export function woFxStep(t: number, fps: number): [number, number] {
  if (fps > 0) {
    const f = Math.floor(t * fps);
    return [f / fps, f];
  }
  return [t, Math.floor(t * 60)];
}

/**
 * The falling water: a pleated paper curtain scrolling down (its flow surges and slackens) and
 * die-cut sheets tumbling off the lip — some catch on the lip first, they accelerate and stretch,
 * wobble, flutter (showing their kraft backs) and crumple into the pool.
 */
export function woFxCascade(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 0);
  const seed = Number(fx.seed) | 0;
  const er = Math.max(0, Math.min(1, Number(fx.erratic) || 0));
  const speed = Math.max(0.05, Number(fx.speed) || 1);
  const x0 = Number(fx.x0);
  const x1 = Number(fx.x1);
  const span = x1 - x0;
  const yTop = Number(fx.yTop);
  const yBottom = Number(fx.yBottom);
  const fallH = Math.max(0.3, yTop - yBottom);
  const z = Number(fx.z);
  const cols: Loose = fx.colors || {};
  const boil = (Number(fx.stepFps) || 0) > 0 ? 0.035 : 0;
  // surging flow: time runs a little faster and slower (a smooth noise, always forwards)
  const surge = er * 0.9 * (valueNoise1(st[0] * 0.45 + (seed % 97)) - 0.5);
  const ft = st[0] * speed + surge;
  // --- pleated curtain
  const bandH = Math.max(0.16, fallH / 13);
  const flow = ft * (1.2 + fallH * 0.16);
  const gMin = Math.floor((flow - fallH) / bandH) - 1;
  const gMax = Math.floor(flow / bandH) + 1;
  for (let g = gMin; g <= gMax; g++) {
    const top = yTop - (flow - (g + 1) * bandH);
    const bot = yTop - (flow - g * bandH);
    const a = Math.min(yTop, Math.max(top, bot));
    const b = Math.max(yBottom, Math.min(top, bot));
    if (a - b < 0.01) continue;
    const pts: V3[] = [];
    const n = 6;
    const wob = (k: number, side: number) => (woRand(seed + g * 17, k, side) - 0.5) * bandH * 0.35;
    for (let k = 0; k <= n; k++) pts.push([x0 + (span * k) / n + (k === 0 || k === n ? (woRand(seed, st[1], g) - 0.5) * 0.04 : 0), Math.min(yTop, a + (a < yTop ? wob(k, 1) : 0)), z + 0.012]);
    for (let k = n; k >= 0; k--) pts.push([x0 + (span * k) / n, Math.max(yBottom, b + (b > yBottom ? wob(k, 2) : 0)), z + 0.012]);
    const even = ((g % 2) + 2) % 2 === 0;
    out.push({ kind: 'card', pts, color: even ? cols.water : cols.deep, alpha: 1, ink: false, edge: false, sortZ: z + 0.012 });
    // a light fold line catching the light at the top of every other pleat
    if (even && a < yTop - 0.02) out.push({ kind: 'line', pts: [[x0 + 0.02, a - 0.015, z + 0.01], [x1 - 0.02, a - 0.015, z + 0.01]], color: cols.light, width: 0.025, alpha: 0.8, sortZ: z + 0.011 });
  }
  // --- falling sheets
  const count = Math.max(1, Math.round(Number(fx.count) || 20));
  // one fall takes about a second for a 4-brick drop (ft already runs at `speed`)
  const baseT = 0.55 + fallH * 0.16;
  const shapeKind = String(fx.shape || 'ribbon');
  for (let i = 0; i < count; i++) {
    const T = baseT * (0.75 + 0.5 * woRand(seed, i, 1));
    const u = ft / T + woRand(seed, i, 2);
    const c = Math.floor(u);
    const p = u - c;
    const r = (k: number) => woRand(seed + c * 131, i, k);
    const catches = r(4) < 0.4 * er;
    const hold = catches ? 0.1 + 0.25 * r(3) : 0;
    const q = p < hold ? 0 : (p - hold) / (1 - hold);
    // jerky fall: gravity plus a stutter
    let f = Math.pow(q, 1.65) + er * 0.035 * Math.sin(q * 19 + r(5) * 6) * q * (1 - q);
    f = Math.max(0, Math.min(1, f));
    // what falls: mostly long pleated streams, sometimes a big slab, sometimes a crumpled paper ball
    const ball = shapeKind !== 'flap' && r(21) < 0.12 * er;
    const slab = !ball && r(20) < 0.08;
    let sw = slab ? span * (0.35 + 0.25 * r(12)) : (0.15 + 0.22 * r(12)) * (shapeKind === 'flap' ? 1.3 : 1);
    sw = Math.min(span * 0.6, sw);
    let sh = ball ? sw : (slab ? 0.35 + 0.2 * r(13) : 0.45 + 0.4 * r(13)) * (1 + 0.8 * f);
    if (ball) sw = sh = 0.16 + 0.14 * r(12);
    const lane = x0 + sw / 2 + r(6) * Math.max(0.01, span - sw);
    const x = lane + (r(7) - 0.5) * 0.5 * er * f + er * 0.1 * Math.sin(q * 9 + r(8) * 6);
    let roll = ball ? q * (6 + 8 * r(9)) * (r(10) < 0.5 ? -1 : 1) : er * (r(9) - 0.5) * 0.7 + er * 0.28 * Math.sin(q * 7 + r(10) * 6);
    const yaw = ball ? 0 : er * (0.25 + r(11) * 1.5) * Math.sin(q * (2.5 + r(14) * 4) * Math.PI + r(15) * 6);
    // shapes reach 0.56 of their height above their centre (the ribbon's lead): start just under the lip
    let y = yTop - f * fallH - sh * 0.56;
    if (q === 0 && hold > 0) {
      // caught on the lip: the sheet unspools over the edge, pinned at the top, twitching to break free
      const h = p / hold;
      sh *= 0.2 + 0.8 * h;
      y = yTop + 0.07 - sh * 0.56;
      roll = er * 0.22 * Math.sin(p * 70 + i) * h;
    }
    let alpha = 1;
    if (q > 0.86) {
      // crumpling into the pool
      const k = (q - 0.86) / 0.14;
      sh *= 1 - 0.65 * k;
      roll += (r(16) - 0.5) * 1.2 * k;
      alpha = 1 - k * 0.6;
      y = Math.max(yBottom + sh * 0.3, y);
    }
    const zz = z - 0.02 - r(17) * Number(fx.depth || 0.2);
    const card = woFxCard(woFxShape(ball ? 'ball' : shapeKind, Math.floor(r(18) * 6)), x, y, zz, yaw, roll, sw, sh, boil, seed + st[1] * 7 + i);
    const pick = r(19);
    const color = pick < 0.22 ? cols.foam : pick < 0.7 ? cols.light : cols.mid || cols.light;
    const item: Loose = { kind: 'card', pts: card.pts, color: card.front ? color : cols.back, alpha, ink: true, edge: true, sortZ: zz };
    if (shapeKind === 'flap' && card.front) item.stripe = cols.glow;
    out.push(item);
  }
}

/** Foam puffs popping up at the foot of the falls, and droplets flung out in arcs. */
export function woFxSplash(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 0);
  const seed = Number(fx.seed) | 0;
  const cols: Loose = fx.colors || {};
  const er = Math.max(0, Math.min(1, Number(fx.erratic) || 0));
  const x0 = Number(fx.x0);
  const x1 = Number(fx.x1);
  const y = Number(fx.y);
  const z = Number(fx.z);
  const n = Math.max(1, Math.round(Number(fx.count) || 8));
  const boil = (Number(fx.stepFps) || 0) > 0 ? 0.03 : 0;
  for (let i = 0; i < n; i++) {
    const T = 0.7 + 0.6 * woRand(seed, i, 1);
    const u = st[0] / T + woRand(seed, i, 2);
    const c = Math.floor(u);
    const p = u - c;
    const r = (k: number) => woRand(seed + c * 71, i, k);
    const x = x0 - 0.2 + r(3) * (x1 - x0 + 0.4);
    const size = (0.18 + 0.2 * r(4)) * Math.pow(Math.sin(p * Math.PI), 0.6) * (1 + 0.25 * Math.sin(p * 14) * er);
    if (size < 0.03) continue;
    const shape: P2[] = [];
    const lumps = 7;
    for (let k = 0; k < lumps * 2; k++) {
      const a = (k / (lumps * 2)) * Math.PI;
      const rr = k % 2 ? 0.42 : 0.5 + 0.12 * woRand(seed + c, i, k + 20);
      shape.push([Math.cos(a) * rr * 1.3, Math.sin(a) * rr]);
    }
    const zz = z - r(5) * 0.3;
    const card = woFxCard(shape, x, y + size * 0.1, zz, 0, (r(6) - 0.5) * 0.3, size * 2, size * 2, boil, seed + st[1] * 5 + i);
    out.push({ kind: 'card', pts: card.pts, color: r(7) < 0.5 ? cols.foam : cols.light, alpha: 1, ink: true, edge: false, sortZ: zz });
    // two droplets flung from every burst
    for (let d = 0; d < 2; d++) {
      const vx = (r(8 + d) - 0.5) * 2.4;
      const vy = 1.8 + 1.6 * r(10 + d);
      const tau = p * T * 0.9;
      const dy = vy * tau - 4.9 * tau * tau;
      if (dy < -0.05) continue;
      const ds = 0.05 + 0.04 * r(12 + d);
      const dcard = woFxCard([[0, 0.6], [0.35, 0], [0, -0.6], [-0.35, 0]], x + vx * tau, y + 0.1 + dy, zz - 0.15 - r(14 + d) * 0.4, 0, Math.atan2(vx, vy - 9.8 * tau), ds, ds * 1.6, 0, 0);
      out.push({ kind: 'card', pts: dcard.pts, color: cols.light, alpha: 1, ink: true, edge: false, sortZ: zz - 0.2 });
    }
  }
}

/** Paper ripple rings spreading over the pool from where the water lands, and drifting foam flecks. */
export function woFxPool(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 0);
  const seed = Number(fx.seed) | 0;
  const cols: Loose = fx.colors || {};
  const n = Math.max(1, Math.round(Number(fx.count) || 5));
  const rx = Number(fx.rx);
  const rz = Number(fx.rz);
  const y = Number(fx.y);
  const sortZ = Number(fx.sortZ);
  for (let i = 0; i < n; i++) {
    const T = 1.6 + 1.2 * woRand(seed, i, 1);
    const u = st[0] / T + woRand(seed, i, 2);
    const c = Math.floor(u);
    const p = u - c;
    const r = (k: number) => woRand(seed + c * 37, i, k);
    const cx = Number(fx.x0) + r(3) * (Number(fx.x1) - Number(fx.x0));
    const cz = Number(fx.zImpact) - r(4) * rz * 0.3;
    const R = 0.12 + p * (0.5 + 0.7 * r(5)) * Math.min(rx, 2);
    const pts: V3[] = [];
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * Math.PI * 2;
      const px = cx + Math.cos(a) * R;
      const pz = cz + Math.sin(a) * R * 0.8;
      // keep the ring on the pool
      const ex = (px - Number(fx.cx)) / rx;
      const ez = (pz - Number(fx.cz)) / rz;
      const e = Math.sqrt(ex * ex + ez * ez);
      pts.push(e > 0.97 ? [Number(fx.cx) + (ex / e) * rx * 0.97, y, Number(fx.cz) + (ez / e) * rz * 0.97] : [px, y, pz]);
    }
    pts.push(pts[0] as V3);
    out.push({ kind: 'line', pts, color: cols.light, width: 0.06 * (1 - p * 0.6), alpha: 1 - p, sortZ });
  }
  // foam flecks drifting outwards
  for (let i = 0; i < 6; i++) {
    const T = 3 + 2 * woRand(seed, i + 50, 1);
    const u = st[0] / T + woRand(seed, i + 50, 2);
    const c = Math.floor(u);
    const p = u - c;
    const r = (k: number) => woRand(seed + c * 53, i + 50, k);
    const a = Math.PI * (1.1 + 0.8 * r(3));
    const d = 0.15 + p * 0.8;
    const x = Number(fx.cx) + Math.cos(a) * rx * d;
    const zz = Number(fx.cz) + rz * 0.5 + Math.sin(a) * rz * d;
    const s2 = 0.06 + 0.05 * r(4);
    out.push({ kind: 'card', pts: [[x - s2, y + 0.003, zz], [x, y + 0.003, zz - s2 * 0.7], [x + s2, y + 0.003, zz], [x, y + 0.003, zz + s2 * 0.7]], color: cols.foam, alpha: Math.sin(p * Math.PI), ink: false, edge: false, sortZ: sortZ - 0.0005 });
  }
}

/** Soft mist puffs rising from the pool and fading. */
export function woFxMist(fx: Loose, t0: number, out: Loose[]): void {
  const t = woFxStep(t0, Number(fx.stepFps) || 0)[0];
  const seed = Number(fx.seed) | 0;
  const cols: Loose = fx.colors || {};
  const n = Math.max(1, Math.round(Number(fx.count) || 5));
  for (let i = 0; i < n; i++) {
    const T = 4 + 3 * woRand(seed, i, 1);
    const u = t / T + woRand(seed, i, 2);
    const c = Math.floor(u);
    const p = u - c;
    const r = (k: number) => woRand(seed + c * 29, i, k);
    const x = Number(fx.x0) + r(3) * (Number(fx.x1) - Number(fx.x0)) + Math.sin(p * 3 + r(4) * 6) * 0.3;
    const y = Number(fx.y) + 0.2 + p * Number(fx.height);
    const rad = (0.35 + 0.4 * r(5)) * (0.6 + p);
    const pts: V3[] = [];
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const rr = rad * (1 + 0.12 * Math.sin(a * 3 + r(6) * 6));
      pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.7, Number(fx.z) - r(7) * 0.4]);
    }
    out.push({ kind: 'card', pts, color: cols.foam, alpha: Number(fx.amount) * 0.55 * Math.sin(p * Math.PI), ink: false, edge: false, soft: true, sortZ: Number(fx.z) - 0.5 - r(7) * 0.4 });
  }
}

/** The river outlet: stripes sliding along the water and little cardboard wave crests riding it. */
export function woFxRiver(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 0);
  const seed = Number(fx.seed) | 0;
  const cols: Loose = fx.colors || {};
  const path: P2[] = Array.isArray(fx.path) ? fx.path : [];
  if (path.length < 2) return;
  const lens: number[] = [0];
  for (let i = 1; i < path.length; i++) lens.push((lens[i - 1] as number) + Math.hypot((path[i] as P2)[0] - (path[i - 1] as P2)[0], (path[i] as P2)[1] - (path[i - 1] as P2)[1]));
  const total = lens[lens.length - 1] as number;
  function at(d: number): [number, number, number, number] {
    const dd = Math.max(0, Math.min(total, d));
    let k = 0;
    while (k < path.length - 2 && (lens[k + 1] as number) < dd) k++;
    const a = path[k] as P2;
    const b = path[k + 1] as P2;
    const seg = ((lens[k + 1] as number) - (lens[k] as number)) || 1;
    const f = (dd - (lens[k] as number)) / seg;
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, (b[0] - a[0]) / seg, (b[1] - a[1]) / seg];
  }
  const y = Number(fx.y);
  const w = Number(fx.width);
  const flow = st[0] * Number(fx.speed || 1) * 1.4;
  // sliding stripes
  const sp = 0.6;
  for (let d = (flow % sp) - sp; d < total; d += sp) {
    if (d < 0.05) continue;
    const a = at(d);
    const b = at(Math.min(total, d + sp * 0.35));
    const nx = -a[3];
    const nz = a[2];
    const hw = w * 0.36;
    out.push({ kind: 'card', pts: [[a[0] + nx * hw, y + 0.002, a[1] + nz * hw], [b[0] + nx * hw, y + 0.002, b[1] + nz * hw], [b[0] - nx * hw, y + 0.002, b[1] - nz * hw], [a[0] - nx * hw, y + 0.002, a[1] - nz * hw]], color: cols.light, alpha: 0.55, ink: false, edge: false, sortZ: Math.max(a[1], b[1]) + 0.3 });
  }
  // wave crests (little standees) riding downstream, bobbing
  const n = Math.max(1, Math.round(Number(fx.count) || 5));
  for (let i = 0; i < n; i++) {
    const T = (2.5 + 2 * woRand(seed, i, 1)) * (total / 3);
    const u = st[0] * Number(fx.speed || 1) / T + woRand(seed, i, 2);
    const p = u - Math.floor(u);
    const pos = at(p * total);
    const side = (woRand(seed + Math.floor(u), i, 3) - 0.5) * w * 0.6;
    const x = pos[0] - pos[3] * side;
    const zz = pos[1] + pos[2] * side;
    const bob = 0.03 * Math.sin(st[0] * 5 + i);
    const s2 = 0.16 + 0.1 * woRand(seed, i, 4);
    const crest: P2[] = [[-0.5, 0], [-0.3, 0.3], [0, 0.55], [0.25, 0.42], [0.45, 0.2], [0.5, 0]];
    const card = woFxCard(crest, x, y + bob, zz, 0, 0, s2 * 2, s2, 0, 0);
    out.push({ kind: 'card', pts: card.pts, color: woRand(seed, i, 5) < 0.5 ? cols.foam : cols.light, alpha: Math.min(1, Math.sin(p * Math.PI) * 3), ink: true, edge: true, sortZ: zz });
  }
}

/** Flickering cut-paper flames: tongues that jump in height and lean every stop-motion step, plus rising sparks. */
export function woFxFlames(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 12);
  const seed = Number(fx.seed) | 0;
  const cols: Loose = fx.colors || {};
  const n = Math.max(1, Math.round(Number(fx.count) || 3));
  const x = Number(fx.x);
  const y = Number(fx.y);
  const z = Number(fx.z);
  const w = Number(fx.w);
  const h = Number(fx.h);
  const mid = (n - 1) / 2;
  for (let k = 0; k < n; k++) {
    const r = (j: number) => woRand(seed + st[1] * 3, k, j);
    const centre = n === 1 ? 1 : 1 - 0.45 * (Math.abs(k - mid) / Math.max(1, mid));
    const hk = h * centre * (0.62 + 0.38 * r(1));
    const wk = (w / n) * (1.35 + 0.3 * r(2));
    const xk = x - w / 2 + (w * (k + 0.5)) / n + (r(3) - 0.5) * w * 0.08;
    const lean = (r(4) - 0.5) * 1.1;
    const zk = z - k * 0.004;
    out.push({ kind: 'card', pts: woFlame(xk, y, wk, hk, lean).map((q) => [q[0], q[1], zk] as V3), color: cols.outer, alpha: 1, ink: true, edge: false, glow: true, sortZ: zk });
    out.push({ kind: 'card', pts: woFlame(xk, y, wk * 0.5, hk * 0.58, lean * 0.6).map((q) => [q[0], q[1], zk - 0.002] as V3), color: cols.inner, alpha: 1, ink: false, edge: false, glow: true, sortZ: zk - 0.002 });
  }
  // sparks
  for (let i = 0; i < 3; i++) {
    const T = 0.6 + 0.5 * woRand(seed, i + 30, 1);
    const u = st[0] / T + woRand(seed, i + 30, 2);
    const p = u - Math.floor(u);
    const sx = x + (woRand(seed + Math.floor(u), i, 3) - 0.5) * w + Math.sin(p * 9 + i) * 0.05;
    const sy = y + h * (0.6 + p * 0.9);
    const ss = 0.018 * (1 - p);
    if (ss <= 0.002) continue;
    out.push({ kind: 'card', pts: [[sx - ss, sy, z - 0.01], [sx, sy + ss, z - 0.01], [sx + ss, sy, z - 0.01], [sx, sy - ss, z - 0.01]], color: cols.inner, alpha: 1 - p, ink: false, edge: false, glow: true, sortZ: z - 0.01 });
  }
}

/** Fairy motes: glowing paper stars drifting around the falls (light up at night). */
export function woFxMotes(fx: Loose, t0: number, out: Loose[]): void {
  const t = woFxStep(t0, Number(fx.stepFps) || 0)[0];
  const seed = Number(fx.seed) | 0;
  const cols: Loose = fx.colors || {};
  const n = Math.max(1, Math.round(Number(fx.count) || 6));
  for (let i = 0; i < n; i++) {
    const r = (k: number) => woRand(seed, i, k);
    const x = Number(fx.x0) + r(1) * (Number(fx.x1) - Number(fx.x0)) + Math.sin(t * (0.4 + r(2)) + r(3) * 6) * 0.6;
    const y = Number(fx.y0) + r(4) * (Number(fx.y1) - Number(fx.y0)) + Math.sin(t * (0.6 + r(5)) + r(6) * 6) * 0.4;
    const zz = Number(fx.z) - r(7) * 0.8;
    const s2 = 0.05 + 0.04 * r(8);
    const tw = 0.6 + 0.4 * Math.sin(t * (3 + r(9) * 3) + r(10) * 6);
    const star: P2[] = [];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + t * 0.8;
      const rr = k % 2 ? 0.35 : 1;
      star.push([Math.cos(a) * rr, Math.sin(a) * rr]);
    }
    const card = woFxCard(star, x, y, zz, 0, 0, s2 * tw, s2 * tw, 0, 0);
    out.push({ kind: 'card', pts: card.pts, color: cols.glow, alpha: Number(fx.amount), ink: false, edge: false, glow: true, sortZ: zz, light: { x, y, z: zz, color: cols.glow, radius: 0.8, amount: 0.35 * Number(fx.amount) * tw } });
  }
}

// --- more living cardboard: rigs, rings, smoke, sparks, jets, glints, leaves, ribbons ---------

/**
 * Lifts parts[from..to) of a standee design into a `rig` effect (moved about a pivot) and marks them
 * bake-only, so thumbnails and bakes print them still and the live preview animates them. Colours
 * are resolved from the card palette now (the rig is drawn as free cards). Call before woStandee.
 */
export function woRigFx(parts: CardPart[], from: number, to: number, px: number, py: number, z: number, mode: string, opts: Loose, cp: Loose): Loose {
  const o: Loose = opts || {};
  const rigParts: Loose[] = [];
  for (let i = from; i < Math.min(to, parts.length); i++) {
    const part = parts[i] as CardPart;
    const pts = (part.poly || part.line || []).map((q) => [q[0] - px, q[1] - py] as P2);
    const color = part.role === 'ink' ? '#2a2018' : cp[part.role] || cp.main;
    rigParts.push(part.line ? { line: pts, width: part.width || 0.02, color, glow: part.role === 'glow' } : { poly: pts, layer: part.layer, color, glow: part.role === 'glow' });
    (part as Loose).bakeOnly = true;
  }
  return Object.assign({ type: 'rig', x: px, y: py, z, mode, amp: 0.3, period: 1.2, phase: 0, stepFps: 12, seed: 1 }, o, { parts: rigParts });
}

/**
 * Cut-out parts moved about a pivot: `swing` (a bell on its hanger), `spin` (a fan), `talk` (a
 * mouth chattering open and shut), `blink` (eyes closing now and then), `rise` (a Z floating up and
 * fading), `bob` (up and down). Stop-motion like the rest.
 */
export function woFxRig(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 0);
  const seed = Number(fx.seed) | 0;
  const amp = Number(fx.amp) || 0;
  const period = Math.max(0.05, Number(fx.period) || 1);
  const ph = (st[0] / period + (Number(fx.phase) || 0)) * Math.PI * 2;
  const mode = String(fx.mode || 'swing');
  let ang = 0;
  let sx = 1;
  let sy = 1;
  let dx = 0;
  let dy = 0;
  let alpha = 1;
  if (mode === 'swing') {
    // a swing that rings out: a strong stroke, decaying, struck again every `period * 3`
    const cyc = st[0] / (period * 3) + (Number(fx.phase) || 0);
    const k = cyc - Math.floor(cyc);
    ang = amp * Math.sin(ph) * (0.45 + 0.55 * Math.exp(-k * 2.2));
  } else if (mode === 'spin') ang = -ph;
  else if (mode === 'talk') {
    const open = woRand(seed, st[1], 1);
    sy = 1 - amp + amp * (0.15 + 0.85 * open);
  } else if (mode === 'blink') {
    const k = st[0] / period + (Number(fx.phase) || 0);
    const f = k - Math.floor(k);
    sy = f < 0.06 ? 0.12 : 1;
  } else if (mode === 'rise') {
    const k = st[0] / period + (Number(fx.phase) || 0);
    const f = k - Math.floor(k);
    dy = amp * f;
    dx = amp * 0.25 * Math.sin(f * Math.PI * 2);
    alpha = Math.sin(f * Math.PI);
    sx = sy = 0.7 + 0.5 * f;
  } else if (mode === 'bob') dy = amp * Math.sin(ph);
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const x = Number(fx.x) + dx;
  const y = Number(fx.y) + dy;
  const z = Number(fx.z);
  const parts: Loose[] = Array.isArray(fx.parts) ? fx.parts : [];
  const tp = (q: P2): V3 => {
    const u = q[0] * sx;
    const v = q[1] * sy;
    return [x + u * ca - v * sa, y + u * sa + v * ca, z];
  };
  parts.forEach((part, i) => {
    const zz = z - i * 0.0004;
    const pts = (part.poly || part.line || []).map((q: P2) => { const p = tp(q); p[2] = zz; return p; });
    if (pts.length < 2) return;
    if (part.line) out.push({ kind: 'line', pts, color: part.color, width: part.width, alpha, glow: !!part.glow, sortZ: zz });
    else out.push({ kind: 'card', pts, color: part.color, alpha, ink: part.layer === 'body', edge: part.layer === 'body', glow: !!part.glow, mat: fx.mat, sortZ: zz });
  });
}

/** Sound rings: paper arcs spreading out from a ringing bell (or full ellipses for a sonar ping). */
export function woFxRings(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 0);
  const seed = Number(fx.seed) | 0;
  const n = Math.max(1, Math.round(Number(fx.count) || 3));
  const period = Math.max(0.1, Number(fx.period) || 1.2);
  const r0 = Number(fx.r0) || 0.3;
  const spread = Number(fx.spread) || 1;
  const w = Number(fx.width) || 0.05;
  const arc = Number(fx.arc) || 0.6;
  const squash = Number(fx.squash) || 1;
  const full = !!fx.full;
  const x = Number(fx.x);
  const y = Number(fx.y);
  const z = Number(fx.z);
  for (let k = 0; k < n; k++) {
    const u = st[0] / period + k / n;
    const p = u - Math.floor(u);
    const r = r0 + p * spread;
    const ww = w * (1 - p * 0.6);
    const alpha = Math.pow(1 - p, 1.1);
    const spans: Array<[number, number]> = full ? [[0, Math.PI * 2]] : [[-arc, arc], [Math.PI - arc, Math.PI + arc]];
    spans.forEach((sp, j) => {
      const pts: P2[] = [];
      const m = full ? 24 : 8;
      for (let i = 0; i <= m; i++) {
        const a = sp[0] + ((sp[1] - sp[0]) * i) / m;
        const jit = (woRand(seed + st[1], k * 7 + j, i) - 0.5) * 0.025;
        pts.push([x + Math.cos(a) * (r + jit), y + Math.sin(a) * (r + jit) * squash]);
      }
      if (full) {
        out.push({ kind: 'line', pts: pts.map((q) => [q[0], q[1], z] as V3), color: fx.color, width: ww, alpha, glow: !!fx.glow, sortZ: z });
        return;
      }
      out.push({ kind: 'card', pts: woRibbon(pts, ww, ww * 0.5).map((q) => [q[0], q[1], z] as V3), color: fx.color, alpha, ink: !fx.glow, edge: !fx.glow, glow: !!fx.glow, sortZ: z });
    });
  }
}

/** A lumpy cut-paper cloud (unit radius), `bumps` scallops around the edge. */
export function woFxCloud(bumps: number, phase: number): P2[] {
  const pts: P2[] = [];
  const n = bumps * 4;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const rr = 0.78 + 0.22 * Math.abs(Math.sin(a * bumps * 0.5 + phase));
    pts.push([Math.cos(a) * rr, Math.sin(a) * rr * 0.85]);
  }
  return pts;
}

/**
 * Smoke or steam: cut-paper cloud puffs rising, swelling, drifting and fading, each with a printed
 * shadow crescent. `burst` (seconds) makes it a geyser: puffs born in an eruption fly high and big,
 * the ones between eruptions are low wisps.
 */
export function woFxSmoke(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 0);
  const seed = Number(fx.seed) | 0;
  const cols: Loose = fx.colors || {};
  const n = Math.max(1, Math.round(Number(fx.count) || 6));
  const x0 = Number(fx.x);
  const y0 = Number(fx.y);
  const z = Number(fx.z);
  const w = Number(fx.w) || 0.2;
  const height = Number(fx.height) || 2;
  const s0 = Number(fx.size0) || 0.15;
  const s1 = Number(fx.size1) || 0.5;
  const drift = Number(fx.drift) || 0;
  const life = Math.max(0.4, Number(fx.life) || 3);
  const burst = Number(fx.burst) || 0;
  const boil = (Number(fx.stepFps) || 0) > 0 ? 0.06 : 0;
  const env = (tb: number): number => {
    if (!burst) return 1;
    const k = tb / burst - Math.floor(tb / burst);
    // erupts for the first 35% of every cycle (a quick rise, a long roar, a quick drop)
    return k < 0.35 ? 0.25 + 0.75 * Math.min(1, k / 0.05, (0.35 - k) / 0.06) : 0.22;
  };
  for (let i = 0; i < n; i++) {
    const T = life * (0.8 + 0.4 * woRand(seed, i, 1));
    const off = woRand(seed, i, 2);
    const u = st[0] / T + off;
    const c = Math.floor(u);
    const p = u - c;
    const tb = (c - off) * T;
    const e = env(tb);
    const r = (k: number) => woRand(seed + c * 43, i, k);
    const hh = height * e;
    const rise = 1 - Math.pow(1 - p, burst ? 2.2 : 1.5);
    const x = x0 + (r(3) - 0.5) * w + drift * rise * hh + Math.sin(p * 4 + r(4) * 6) * 0.08 * (1 + p * 2);
    const y = y0 + hh * rise;
    // swell, then break up: shrink away at the end of its life (paper does not turn see-through)
    const shrink = p > 0.7 ? 1 - 0.55 * ((p - 0.7) / 0.3) : 1;
    const size = (s0 + (s1 - s0) * Math.pow(p, 0.7)) * (0.75 + 0.5 * r(5)) * (burst ? 0.6 + 0.4 * e : 1) * shrink;
    const alpha = Math.min(1, p / 0.08) * (p > 0.82 ? 1 - (p - 0.82) / 0.18 : 1);
    if (alpha < 0.02) continue;
    const zz = z - r(6) * 0.15 - i * 0.001;
    const bumps = 4 + Math.floor(r(7) * 3);
    const phase = r(8) * 6;
    const card = woFxCard(woFxCloud(bumps, phase), x, y, zz, 0, r(9) * 6 + p * (r(10) - 0.5) * 2, size, size, boil * size, seed + st[1] * 3 + i);
    out.push({ kind: 'card', pts: card.pts, color: cols.smoke, alpha, ink: true, edge: true, sortZ: zz });
    // printed shading: a shadow low on the puff, a highlight up top
    if (cols.shade) {
      const sh = woFxCard(woFxCloud(bumps, phase + 1), x + size * 0.1, y - size * 0.3, zz - 0.0005, 0, 0, size * 0.6, size * 0.32, 0, 0);
      out.push({ kind: 'card', pts: sh.pts, color: cols.shade, alpha, ink: false, edge: false, sortZ: zz - 0.0005 });
    }
    if (cols.light) {
      const hl = woFxCard(woFxCloud(bumps, phase + 2), x - size * 0.18, y + size * 0.3, zz - 0.0006, 0, 0, size * 0.38, size * 0.22, 0, 0);
      out.push({ kind: 'card', pts: hl.pts, color: cols.light, alpha, ink: false, edge: false, sortZ: zz - 0.0006 });
    }
  }
}

/**
 * Sparks: `burst` — a shower flung up and out every `period` (an anvil strike), with a white flash;
 * `embers` — glowing flecks rising and winking out. Each spark is a stretched paper diamond.
 */
export function woFxSparks(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 0);
  const seed = Number(fx.seed) | 0;
  const cols: Loose = fx.colors || {};
  const n = Math.max(1, Math.round(Number(fx.count) || 10));
  const x0 = Number(fx.x);
  const y0 = Number(fx.y);
  const z = Number(fx.z);
  const w = Number(fx.w) || 0.2;
  const speed = Number(fx.speed) || 2.5;
  const g = Number(fx.gravity) || 6;
  const diamond: P2[] = [[0, 0.5], [0.5, 0], [0, -0.5], [-0.5, 0]];
  if (fx.mode === 'embers') {
    for (let i = 0; i < n; i++) {
      const T = 1.2 + 1.3 * woRand(seed, i, 1);
      const u = st[0] / T + woRand(seed, i, 2);
      const c = Math.floor(u);
      const p = u - c;
      const r = (k: number) => woRand(seed + c * 61, i, k);
      const x = x0 + (r(3) - 0.5) * w + Math.sin(p * 7 + r(4) * 6) * 0.12 * p;
      const y = y0 + p * (Number(fx.height) || 1.2);
      const s = 0.035 * (1 - p * 0.7) * (0.7 + 0.6 * r(5));
      const card = woFxCard(diamond, x, y, z - r(6) * 0.1, 0, p * 4, s, s * 1.6, 0, 0);
      out.push({ kind: 'card', pts: card.pts, color: r(7) < 0.5 ? cols.hot : cols.cool || cols.hot, alpha: 1 - p, ink: false, edge: false, glow: true, sortZ: z - 0.05 });
    }
    return;
  }
  const period = Math.max(0.3, Number(fx.period) || 1.8);
  const life = Math.min(period * 0.9, 0.9);
  const u = st[0] / period + (Number(fx.phase) || 0);
  const c = Math.floor(u);
  const tau = (u - c) * period;
  if (tau > life) return;
  // the flash of the strike
  if (tau < 0.09) {
    const fs = 0.18 * (1 - tau / 0.09) + 0.06;
    const star: P2[] = [];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const rr = k % 2 ? 0.3 : 1;
      star.push([Math.cos(a) * rr, Math.sin(a) * rr]);
    }
    const card = woFxCard(star, x0, y0 + 0.05, z - 0.06, 0, woRand(seed, c, 9), fs, fs, 0, 0);
    out.push({ kind: 'card', pts: card.pts, color: '#FFFFFF', alpha: 1, ink: false, edge: false, glow: true, sortZ: z - 0.06, light: { x: x0, y: y0 + 0.1, z: z - 0.1, color: cols.hot, radius: 2.2, amount: 1.2 * (1 - tau / 0.09) } });
  }
  for (let i = 0; i < n; i++) {
    const r = (k: number) => woRand(seed + c * 97, i, k);
    const a = (r(1) - 0.5) * 2.4;
    const v = speed * (0.5 + 0.7 * r(2));
    const vx = Math.sin(a) * v;
    const vy = Math.cos(a) * v;
    const lt = life * (0.5 + 0.5 * r(3));
    if (tau > lt) continue;
    const x = x0 + (r(4) - 0.5) * w + vx * tau;
    const y = y0 + vy * tau - 0.5 * g * tau * tau;
    const dirA = Math.atan2(vy - g * tau, vx);
    const s = 0.04 + 0.025 * r(5);
    const card = woFxCard(diamond, x, y, z - 0.04 - r(6) * 0.3, 0, dirA - Math.PI / 2, s, s * 3.4, 0, 0);
    out.push({ kind: 'card', pts: card.pts, color: r(7) < 0.35 ? '#FFFFFF' : r(7) < 0.7 ? cols.hot : cols.cool || cols.hot, alpha: 1 - tau / lt, ink: false, edge: false, glow: true, sortZ: z - 0.05 });
  }
}

/**
 * Fountain water: `n` streams arcing from a ring of radius r0 at height y0 out to radius r1 at y1
 * (rising `rise` first), each a paper ribbon with teardrop droplets riding it and a little foam
 * crown where it lands. Streams behind the centre sort behind it.
 */
export function woFxJets(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 0);
  const seed = Number(fx.seed) | 0;
  const cols: Loose = fx.colors || {};
  const n = Math.max(1, Math.round(Number(fx.n) || 6));
  const cx = Number(fx.x);
  const cz = Number(fx.z);
  const y0 = Number(fx.y0);
  const y1 = Number(fx.y1);
  const r0 = Number(fx.r0) || 0;
  const r1 = Number(fx.r1) || 0.5;
  const rise = Number(fx.rise) || 0;
  const dz = Number(fx.dz) || 1;
  const w = Number(fx.width) || 0.06;
  const drops = Math.max(0, Math.round(Number(fx.drops) || 3));
  const speed = Number(fx.speed) || 1;
  const boil = (Number(fx.stepFps) || 0) > 0 ? 0.02 : 0;
  for (let s = 0; s < n; s++) {
    const a = (Number(fx.yaw) || 0) + (s / n) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const at = (p: number): V3 => {
      const rr = r0 + (r1 - r0) * p;
      return [cx + ca * rr, y0 + rise * 4 * p * (1 - p) + (y1 - y0) * p * p, cz + sa * rr * dz];
    };
    const sortZ = cz + sa * (r0 + r1) * 0.5 * dz;
    // the stream: a ribbon seen from the front (widened sideways), wobbling a little per step
    const pts: P2[] = [];
    const zs: number[] = [];
    for (let k = 0; k <= 8; k++) {
      const q = at(k / 8);
      pts.push([q[0] + (woRand(seed + st[1], s, k) - 0.5) * boil, q[1]]);
      zs.push(q[2]);
    }
    const rib = woRibbon(pts, w, w * 0.55);
    const half = rib.length / 2;
    out.push({ kind: 'card', pts: rib.map((q, k) => [q[0], q[1], zs[k < half ? k : rib.length - 1 - k] ?? cz] as V3), color: cols.water, alpha: 0.92, ink: true, edge: false, glow: !!fx.glow, sortZ });
    for (let d = 0; d < drops; d++) {
      const p = (st[0] * speed * 1.3 + d / drops + woRand(seed, s, d)) % 1;
      const q = at(p);
      const q2 = at(Math.min(1, p + 0.02));
      const ang = Math.atan2(q2[1] - q[1], q2[0] - q[0]) - Math.PI / 2;
      const ds = w * 0.9;
      const card = woFxCard([[0, 0.7], [0.4, 0], [0.25, -0.45], [0, -0.55], [-0.25, -0.45], [-0.4, 0]], q[0], q[1], q[2] - 0.01, 0, ang, ds * 1.4, ds * 2.2, 0, 0);
      out.push({ kind: 'card', pts: card.pts, color: cols.light, alpha: 1, ink: true, edge: false, glow: !!fx.glow, sortZ: sortZ - 0.01 });
    }
    // landing crown
    const land = at(1);
    const cs = w * (1.6 + 0.8 * woRand(seed + st[1], s, 30));
    const crown: P2[] = [[-0.5, 0], [-0.35, 0.6], [-0.15, 0.25], [0, 0.8], [0.15, 0.25], [0.35, 0.6], [0.5, 0]];
    const cc = woFxCard(crown, land[0], land[1], land[2] - 0.01, 0, 0, cs * 2, cs, 0, 0);
    out.push({ kind: 'card', pts: cc.pts, color: cols.foam, alpha: 1, ink: true, edge: false, sortZ: sortZ - 0.02 });
  }
}

/** Glints: paper stars popping up, turning and shrinking away at random spots (treasure, crystals). */
export function woFxGlints(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 0);
  const seed = Number(fx.seed) | 0;
  const n = Math.max(1, Math.round(Number(fx.count) || 3));
  const period = Math.max(0.2, Number(fx.period) || 1.4);
  for (let i = 0; i < n; i++) {
    const u = st[0] / (period * (0.8 + 0.4 * woRand(seed, i, 1))) + woRand(seed, i, 2);
    const c = Math.floor(u);
    const p = u - c;
    if (p > 0.4) continue;
    const r = (k: number) => woRand(seed + c * 19, i, k);
    const k = Math.sin((p / 0.4) * Math.PI);
    const s = (Number(fx.size) || 0.12) * (0.6 + 0.6 * r(3)) * k;
    const x = Number(fx.x0) + r(4) * (Number(fx.x1) - Number(fx.x0));
    const y = Number(fx.y0) + r(5) * (Number(fx.y1) - Number(fx.y0));
    const zz = Number(fx.z) - 0.02;
    const star: P2[] = [];
    for (let j = 0; j < 8; j++) {
      const a = (j / 8) * Math.PI * 2;
      const rr = j % 2 ? 0.18 : 1;
      star.push([Math.cos(a) * rr, Math.sin(a) * rr]);
    }
    const card = woFxCard(star, x, y, zz, 0, p * 3, s, s, 0, 0);
    out.push({ kind: 'card', pts: card.pts, color: fx.color || '#FFF6C8', alpha: 1, ink: true, edge: false, glow: true, sortZ: zz, light: { x, y, z: zz, color: fx.color || '#FFF6C8', radius: 0.9, amount: 0.6 * k } });
  }
}

/** Falling leaves (or petals, or glowing data flakes): fluttering down, flipping to show their backs. */
export function woFxLeaves(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 0);
  const seed = Number(fx.seed) | 0;
  const cols: Loose = fx.colors || {};
  const n = Math.max(1, Math.round(Number(fx.count) || 5));
  const x0 = Number(fx.x0);
  const x1 = Number(fx.x1);
  const yTop = Number(fx.yTop);
  const yBot = Number(fx.yBottom) || 0;
  const z = Number(fx.z);
  const flake = fx.shape === 'flake';
  const leaf: P2[] = flake ? [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] : [[0, 0.5], [0.22, 0.3], [0.28, 0], [0.18, -0.28], [0, -0.5], [-0.18, -0.28], [-0.28, 0], [-0.22, 0.3]];
  for (let i = 0; i < n; i++) {
    const T = 4 + 3 * woRand(seed, i, 1);
    const u = st[0] / T + woRand(seed, i, 2);
    const c = Math.floor(u);
    const p = u - c;
    const r = (k: number) => woRand(seed + c * 23, i, k);
    const y = yTop - p * (yTop - yBot);
    const x = x0 + r(3) * (x1 - x0) + Math.sin(p * (5 + r(4) * 4) + r(5) * 6) * 0.35 + (Number(fx.drift) || 0) * p;
    const yaw = flake ? 0 : Math.sin(st[0] * (2 + r(6) * 2) + r(7) * 6) * Math.PI * 0.9;
    const roll = Math.sin(st[0] * (1.5 + r(8)) + r(9) * 6) * 0.9;
    const s = (Number(fx.size) || 0.14) * (0.7 + 0.6 * r(10));
    const zz = z - 0.05 - r(11) * 0.4;
    const card = woFxCard(leaf, x, y, zz, yaw, roll, s, s * (flake ? 1 : 1.5), 0, 0);
    const alpha = Math.min(1, p / 0.06) * (p > 0.9 ? (1 - p) / 0.1 : 1);
    out.push({ kind: 'card', pts: card.pts, color: card.front ? (r(12) < 0.3 && cols.alt ? cols.alt : cols.front) : cols.back || cols.front, alpha, ink: !flake, edge: !flake, glow: flake, mat: flake ? undefined : 'leaf', sortZ: zz });
  }
}

/** Ribbons whipping in the wind from a post: waves run down each ribbon, gusts lift them. */
export function woFxRibbons(fx: Loose, t: number, out: Loose[]): void {
  const st = woFxStep(t, Number(fx.stepFps) || 0);
  const seed = Number(fx.seed) | 0;
  const x = Number(fx.x);
  const z = Number(fx.z);
  const list: Loose[] = Array.isArray(fx.ribbons) ? fx.ribbons : [];
  const gust = 0.5 + 0.5 * valueNoise1(st[0] * 0.6 + (seed % 53));
  list.forEach((rb, i) => {
    const len = Number(rb.len) || 0.8;
    const w = Number(rb.w) || 0.1;
    const n = 8;
    const pts: P2[] = [];
    const lift = -0.55 + 0.45 * gust + (woRand(seed + st[1], i, 1) - 0.5) * 0.08;
    for (let k = 0; k <= n; k++) {
      const f = k / n;
      const d = f * len;
      const wave = Math.sin(f * 7 - st[0] * (7 + i) + (Number(rb.phase) || 0)) * 0.12 * f * (0.6 + gust);
      pts.push([x + 0.05 + d * Math.cos(lift), Number(rb.y) + d * Math.sin(lift) + wave]);
    }
    const zz = z - 0.01 - i * 0.002;
    out.push({ kind: 'card', pts: woRibbon(pts, w, w * 0.55).map((q) => [q[0], q[1], zz] as V3), color: rb.color, alpha: 1, ink: true, edge: true, sortZ: zz });
  });
}

export function woGenBell(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const H = s.h;
  const ringing = (Number(p.ringing) || 0) > 0.5;
  const glow = Math.max(0, Math.min(1, Number(p.glow) || 0));
  const c = woCard();
  const cp = worldObjectCardPalette(pal, 'darkwood');
  const lights: WorldObjectLight[] = [];
  const motion = (cx: number, cy: number, r: number): void => {
    for (const sx of [-1, 1]) for (let k = 0; k < 2; k++) c.line('ink', woEllipse(cx, cy, r + k * 0.12, r + k * 0.12, 6, sx > 0 ? -0.5 : Math.PI - 0.5, sx > 0 ? 0.5 : Math.PI + 0.5), 0.025);
  };
  if (style === 'beacon') {
    c.body('trunk', woRect(-0.3, 0, 0.3, 0.08));
    c.body('main', limbPoly(-0.22, 0, -0.05, H * 0.8, 0.06, 0.04));
    c.body('main', limbPoly(0.22, 0, 0.05, H * 0.8, 0.06, 0.04));
    for (let k = 0; k < 4; k++) {
      const y0 = H * 0.8 * (k / 4);
      const y1 = H * 0.8 * ((k + 1) / 4);
      const w0 = 0.22 - (0.17 * k) / 4;
      const w1 = 0.22 - (0.17 * (k + 1)) / 4;
      c.body('main', limbPoly(-w0, y0, w1, y1, 0.02, 0.02));
      c.body('main', limbPoly(w0, y0, -w1, y1, 0.02, 0.02));
    }
    c.body('light', woRect(-0.14, H * 0.8, 0.14, H * 0.84));
    c.body(ringing || glow > 0.3 ? 'glow' : 'dark', woRoundRect(-0.11, H * 0.84, 0.11, H * 0.96, 0.04));
    c.body('light', woRect(-0.14, H * 0.96, 0.14, H));
    c.line('main', [[0.1, H], [0.16, H + 0.3]], 0.015);
    const beaconFx: Loose[] = [];
    if (ringing) {
      const from = c.parts.length;
      for (let k = 0; k < 3; k++) c.line('glow', woEllipse(0, H * 0.9, 0.25 + k * 0.15, 0.25 + k * 0.15, 8, -0.6, 0.6), 0.02);
      woBakeOnly(c.parts, from);
      beaconFx.push({ type: 'rings', x: 0, y: H * 0.9, z: -0.02, r0: 0.2, spread: 0.7, count: 3, period: 0.9, width: 0.035, arc: 0.6, color: pal.glow, glow: true, stepFps: 12, seed: hashSeed('beaconrings') });
    }
    lights.push({ x: 0, y: H * 0.9, z: 0, color: pal.glow, radius: 3, amount: ringing ? 1.2 : 0.3 + glow * 0.5, flicker: ringing ? 0.2 : 0 });
    return woStandee('beacon_mast', c.parts, H + 0.3, cp, { kind: 'object', depth: 0.4, lights, fx: beaconFx });
  }
  if (style === 'conch') {
    c.body('trunk', woRect(-0.1, 0, 0.1, H * 0.9));
    c.body('trunk', woRect(-0.1, H * 0.81, 0.46, H * 0.88));
    c.line('trunkDark', [[-0.03, 0.05], [-0.03, H * 0.8]], 0.016);
    c.line('ink', [[0.36, H * 0.81], [0.36, H * 0.62]], 0.018);
    const cy = H * 0.52;
    const start = c.parts.length;
    const k2 = 1.7;
    const sh = (x: number, y: number): P2 => [0.36 + (x - 0.24) * k2, cy + y * k2];
    c.body('light', [sh(0.06, 0.06), sh(0.24, 0.14), sh(0.44, 0.06), sh(0.4, -0.06), sh(0.2, -0.12), sh(0.08, -0.04)]);
    c.paint('blush', woEllipse(0.36 + (0.16 - 0.24) * k2, cy, 0.08 * k2, 0.05 * k2, 10));
    const spiral: P2[] = [];
    for (let i = 0; i <= 14; i++) spiral.push(sh(0.38 - i * 0.008 + Math.cos(i * 0.8) * (0.05 - i * 0.003), Math.sin(i * 0.8) * (0.05 - i * 0.003)));
    c.line('dark', spiral, 0.02);
    Object.assign(cp, { light: '#F3E3CC', blush: '#F2A6A0' });
    const conchFx: Loose[] = [];
    if (ringing) {
      conchFx.push(woRigFx(c.parts, start, c.parts.length, 0.36, H * 0.62, -0.02, 'swing', { amp: 0.3, period: 0.8, seed: hashSeed('conch') }, cp));
      woRotateParts(c.parts, start, 0.36, H * 0.62, 0.25);
      const from = c.parts.length;
      motion(0.36, cy, 0.45);
      woBakeOnly(c.parts, from);
      conchFx.push({ type: 'rings', x: 0.36, y: cy, z: -0.03, r0: 0.35, spread: 0.8, count: 3, period: 1.1, width: 0.05, arc: 0.55, color: '#FFF3D6', stepFps: 12, seed: hashSeed('conchrings') });
    }
    return woStandee('conch_post', c.parts, H, cp, { kind: 'object', depth: 0.3, fx: conchFx });
  }
  const frost = style === 'frost';
  if (frost) {
    const ice = worldObjectMaterials()['frostglass'] as Loose;
    cp.main = ice.main; cp.dark = ice.dark; cp.light = ice.light;
    cp.trunk = '#8E99A6'; cp.trunkDark = '#5B6470';
    cp.glow = '#BFF4FF';
  }
  // frame: two posts and a beam (with a little roof on the harbor bell)
  const fw = Math.max(1.05, s.w * 0.95);
  c.body('trunk', woRect(-fw / 2, 0, -fw / 2 + 0.18, H * 0.88));
  c.body('trunk', woRect(fw / 2 - 0.18, 0, fw / 2, H * 0.88));
  c.body('trunk', woRect(-fw / 2 - 0.1, H * 0.83, fw / 2 + 0.1, H * 0.92));
  c.line('trunkDark', [[-fw / 2 + 0.06, 0.05], [-fw / 2 + 0.06, H * 0.8]], 0.016);
  c.line('trunkDark', [[fw / 2 - 0.12, 0.05], [fw / 2 - 0.12, H * 0.8]], 0.016);
  if (!frost) c.body('accent', [[-fw / 2 - 0.18, H * 0.92], [fw / 2 + 0.18, H * 0.92], [0, H]]);
  else {
    c.body('white', [[-fw / 2 - 0.1, H * 0.92], [fw / 2 + 0.1, H * 0.92], [fw / 2, H * 0.96], [-fw / 2, H * 0.96]]);
    for (let k = 0; k < 5; k++) c.body('white', [[-fw / 2 + k * fw / 4 - 0.04, H * 0.84], [-fw / 2 + k * fw / 4 + 0.04, H * 0.84], [-fw / 2 + k * fw / 4, H * 0.76]]);
  }
  const bw = fw * 0.34;
  const bt = H * 0.82;
  const bb = H * (frost ? 0.32 : 0.45);
  c.line('ink', [[0, H * 0.84], [0, bt]], 0.03);
  const start = c.parts.length;
  const bell: P2[] = [[-bw * 0.35, bt], [bw * 0.35, bt], [bw * 0.55, bt - (bt - bb) * 0.3], [bw * 0.62, bb + (bt - bb) * 0.2], [bw, bb], [-bw, bb], [-bw * 0.62, bb + (bt - bb) * 0.2], [-bw * 0.55, bt - (bt - bb) * 0.3]];
  c.body('main', bell);
  c.paint('light', [[-bw * 0.45, bt - 0.05], [-bw * 0.25, bt - 0.05], [-bw * 0.4, bb + 0.06], [-bw * 0.7, bb + 0.06]]);
  c.paint('dark', woRect(-bw * 0.95, bb + (bt - bb) * 0.08, bw * 0.95, bb + (bt - bb) * 0.14));
  c.body('trunkDark', circlePoly(0, bb - 0.06, 0.07, 10, null, 0));
  if (!frost) c.line('accent', [[0, bb - 0.06], [0.05, bb - 0.5], [0.02, H * 0.12]], 0.025);
  if (frost) c.paint('glow', woEllipse(0, bb + (bt - bb) * 0.45, bw * 0.3, (bt - bb) * 0.25, 12));
  const bellFx: Loose[] = [];
  if (ringing) {
    // live: the bell swings on its hanger and rings out in paper arcs (bakes keep the still tilt + lines)
    bellFx.push(woRigFx(c.parts, start, c.parts.length, 0, bt, -0.02, 'swing', { amp: 0.42, period: 0.95, seed: hashSeed(style + 'bell'), mat: frost ? 'stone' : 'metal' }, cp));
    woRotateParts(c.parts, start, 0, bt, 0.3);
    const from = c.parts.length;
    motion(0, (bt + bb) / 2, bw * 1.3);
    woBakeOnly(c.parts, from);
    bellFx.push({ type: 'rings', x: 0, y: (bt + bb) / 2, z: -0.03, r0: bw * 1.15, spread: bw * 1.8, count: 3, period: 0.95, width: 0.06, arc: 0.55, color: frost ? cp.glow : '#FFF3D6', glow: frost, stepFps: 12, seed: hashSeed(style + 'rings') });
  }
  if (frost || glow > 0) lights.push({ x: 0, y: (bt + bb) / 2, z: 0, color: cp.glow, radius: 2.4, amount: (frost ? 0.6 : 0) + glow });
  void rng;
  return woStandee(frost ? 'frost_bell' : 'harbor_bell', c.parts, H, cp, { kind: frost ? 'rock' : 'object', depth: 0.5, lights, fx: bellFx });
}

export function woGenRibbons(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const H = s.h;
  const count = Math.max(1, Math.min(6, Math.round(Number(p.count) || 3)));
  const len = Math.max(0.3, Math.min(1.5, Number(p.length) || 0.9));
  const c = woCard();
  const cp = worldObjectCardPalette(pal, style === 'cable' ? 'iron' : 'darkwood');
  const cols = style === 'prayer' ? ['accent', 'center', 'glow', 'white', 'blush'] : style === 'cable' ? ['center', 'accent'] : ['light', 'main'];
  if (style === 'prayer') Object.assign(cp, { accent: '#D9483B', center: '#F2C94C', glow: '#4F8FD8', white: '#F4F0E6', blush: '#4FA36A' });
  if (style === 'cable') Object.assign(cp, { center: '#F2C94C', accent: '#222226' });
  if (style === 'sinew') Object.assign(cp, { light: '#C9A06B', main: '#8A6242' });
  c.body('trunk', style === 'cable' ? woRect(-0.05, 0, 0.05, H) : [[-0.08, 0], [0.08, 0], [0.07, H * 0.96], [0, H], [-0.07, H * 0.96]]);
  c.line('trunkDark', [[-0.02, 0.05], [-0.02, H * 0.9]], 0.014);
  if (style === 'cable') c.body('light', woRect(-0.08, H * 0.9, 0.08, H * 0.94));
  const ribbons: Loose[] = [];
  const firstRibbon = c.parts.length;
  for (let i = 0; i < count; i++) {
    const y = H * 0.92 - i * 0.1;
    const pts: P2[] = [];
    const n = 7;
    const phase = rng.next() * 3;
    ribbons.push({ y, len: len * 1.3, w: style === 'cable' ? 0.09 : 0.12, color: cp[cols[i % cols.length] as string], phase: phase * 2 });
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      pts.push([0.05 + t * len * 1.3, y - t * len * 0.35 + Math.sin(t * 7 + phase) * 0.09 * t]);
    }
    const w = style === 'cable' ? 0.09 : 0.12;
    c.body(cols[i % cols.length] as string, woRibbon(pts, w, w * 0.6));
    if (style === 'cable') for (let k = 1; k < n; k += 2) c.line('accent', [[pts[k]![0] - 0.02, pts[k]![1] - 0.03], [pts[k]![0] + 0.02, pts[k]![1] + 0.03]], 0.02);
  }
  // live: the ribbons whip in the wind (waves running down them, lifted by gusts)
  woBakeOnly(c.parts, firstRibbon);
  const ribbonFx: Loose[] = [{ type: 'ribbons', x: 0, z: -0.01, ribbons, stepFps: 12, seed: hashSeed('ribbons' + style) }];
  if (style === 'sinew') for (let k = 0; k < 2; k++) c.body('white', leafPoly(0.02, H * 0.8 - k * 0.1, Math.PI * 0.85, 0.25, 0.07, 6));
  return woStandee('ribbon_post_' + style, c.parts, H, cp, { kind: 'object', depth: 0.2, flex: 0.5, trunk: 0.82, fx: ribbonFx });
}

export function woGenDigSpot(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const W = Math.max(0.6, s.w * 0.9);
  const glint = Math.max(0, Math.min(1, Number(p.glint) || 0));
  const dug = (Number(p.dug) || 0) > 0.5;
  const c = woCard();
  const cp = worldObjectCardPalette(pal, 'leaf');
  cp.glow = style === 'ping' ? pal.glow : style === 'flint' ? '#FFFFFF' : '#FFD873';
  const lights: WorldObjectLight[] = [];
  if (dug) {
    c.body('main', [[-W / 2, 0], [W * 0.1, 0], [W * 0.02, 0.16], [-W * 0.2, 0.24], [-W * 0.4, 0.15]]);
    c.paint('ink', woEllipse(W * 0.28, 0.05, W * 0.2, 0.05, 12));
    c.body('trunk', woRect(W * 0.02, 0.15, W * 0.06, 0.65));
    c.body('light', [[W * 0.0, 0.0], [W * 0.08, 0.0], [W * 0.1, 0.18], [W * -0.02, 0.18]]);
    return woStandee('digspot_dug', c.parts, 0.7, cp, { kind: 'object', depth: 0.6 });
  }
  c.body('main', [[-W / 2, 0], [W / 2, 0], [W * 0.3, 0.1], [W * 0.05, 0.16], [-W * 0.25, 0.12]]);
  c.paint('dark', [[-W * 0.3, 0.02], [W * 0.35, 0.02], [W * 0.2, 0.07], [-W * 0.2, 0.06]]);
  for (let i = 0; i < 4; i++) {
    const gx = -W * 0.4 + i * W * 0.26 + rng.signed() * 0.03;
    c.body('trunk', [[gx - 0.03, 0.05], [gx + rng.signed() * 0.03, 0.2 + rng.next() * 0.08], [gx + 0.03, 0.05]]);
  }
  const digFx: Loose[] = [];
  if (glint > 0.02) {
    const gy = 0.2;
    const from = c.parts.length;
    if (style === 'ping') {
      for (let k = 0; k < 3; k++) c.line('glow', woEllipse(0, gy, 0.12 + k * 0.1 * glint, 0.04 + k * 0.03 * glint, 12), 0.015);
      woBakeOnly(c.parts, from);
      c.body('glow', circlePoly(0, gy, 0.04, 8, null, 0));
      digFx.push({ type: 'rings', full: true, x: 0, y: gy, z: -0.02, r0: 0.06, spread: 0.45 * glint, squash: 0.32, count: 3, period: 1.6, width: 0.02, color: cp.glow, glow: true, stepFps: 12, seed: hashSeed('ping') });
    } else {
      c.body('glow', starPoly(W * 0.05, gy + 0.05, 0.16 * (0.5 + glint), 0.03, 4, null, 0));
      c.paint('white', circlePoly(W * 0.05, gy + 0.05, 0.025, 6, null, 0));
      for (let k = 0; k < 3; k++) c.body('glow', starPoly(W * (-0.2 + k * 0.25), gy + 0.15 + rng.next() * 0.15, 0.05 * glint, 0.012, 4, null, 0.4));
      woBakeOnly(c.parts, from);
      digFx.push({ type: 'glints', x0: -W * 0.25, x1: W * 0.25, y0: gy - 0.02, y1: gy + 0.3, z: -0.02, count: 2 + Math.round(glint * 2), size: 0.1 * (0.5 + glint), period: 1.3, color: cp.glow, stepFps: 12, seed: hashSeed('glint' + style) });
    }
    lights.push({ x: 0, y: gy, z: 0, color: cp.glow, radius: 1, amount: 0.5 * glint, flicker: 0.8 });
  }
  return woStandee('digspot', c.parts, 0.45, cp, { kind: 'object', depth: 0.6, lights, fx: digFx });
}

export function woGenAlcove(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const W = s.w;
  const H = s.h;
  const revealed = (Number(p.revealed) || 0) > 0.5;
  const glow = Math.max(0, Math.min(1, Number(p.glow) || 0));
  const c = woCard();
  const cp = worldObjectCardPalette(pal, 'darkwood');
  cp.center = '#6FB8E0';
  cp.trim = '#D6F1FF';
  cp.glow = '#FFC86B';
  const lights: WorldObjectLight[] = [];
  const metal = style === 'intake';
  const outer: P2[] = [[-W / 2, 0], [W / 2, 0]];
  for (let i = 1; i < 10; i++) {
    const a = (i / 10) * Math.PI;
    outer.push([Math.cos(a) * W / 2 * (0.95 + rng.next() * 0.06), Math.sin(a) * H * (0.92 + rng.next() * 0.08)]);
  }
  c.body('main', metal ? woRect(-W / 2, 0, W / 2, H) : outer);
  const ow = W * 0.3;
  const oh = H * 0.62;
  const opening: P2[] = [[-ow, 0], [ow, 0], [ow, oh * 0.6]];
  for (let i = 1; i < 8; i++) {
    const a = (i / 8) * Math.PI;
    opening.push([Math.cos(a) * ow, oh * 0.6 + Math.sin(a) * oh * 0.4]);
  }
  opening.push([-ow, oh * 0.6]);
  c.paint('ink', opening);
  if (!metal) {
    for (let k = 0; k < 6; k++) c.line('dark', [[rng.signed() * W * 0.45, H * (0.1 + rng.next() * 0.7)], [rng.signed() * W * 0.45, H * (0.1 + rng.next() * 0.7)]], 0.03);
    c.paint('light', [[-W * 0.45, H * 0.3], [-W * 0.3, H * 0.75], [-W * 0.2, H * 0.7], [-W * 0.38, H * 0.25]]);
  } else {
    c.paint('dark', woRect(-W / 2, H * 0.85, W / 2, H));
    for (let b = 1; b < 6; b++) c.line('light', [[-ow + (2 * ow * b) / 6, 0], [-ow + (2 * ow * b) / 6, oh]], 0.05);
    c.paint('accent', woRect(-W / 2, 0, W / 2, 0.12));
  }
  if (revealed) {
    if (glow > 0.02) {
      c.paint('glow', circlePoly(ow * 0.4, oh * 0.35, 0.1, 10, null, 0));
      c.line('trunkDark', [[ow * 0.4, oh * 0.35 + 0.1], [ow * 0.4, oh * 0.6]], 0.02);
      lights.push({ x: ow * 0.4, y: oh * 0.35, z: 0, color: cp.glow, radius: 2.2, amount: glow, flicker: 0.4 });
    }
    c.paint('trunk', woRect(-ow * 0.7, 0, -ow * 0.2, oh * 0.25));
    c.line('trunkDark', [[-ow * 0.7, oh * 0.12], [-ow * 0.2, oh * 0.12]], 0.015);
  } else {
    // painted water over the opening (what bakes show); the live curtain animates in front of it
    for (let i = 0; i < 6; i++) {
      const x0 = -ow * 1.05 + (2.1 * ow * i) / 6;
      const x1 = -ow * 1.05 + (2.1 * ow * (i + 1)) / 6;
      c.paint(i % 2 ? 'center' : 'trim', [[x0, oh + 0.1], [x1, oh + 0.1], [x1 + 0.03, 0], [x0 + 0.03, 0]]);
    }
  }
  const built = woStandee('alcove_' + style, c.parts, H, cp, { kind: 'rock', tint: 'rock', depth: s.d, lights }) as Loose;
  if (!revealed) {
    const cols = { water: '#5FAEDC', deep: '#3A84B8', mid: '#96CFEE', light: '#CDEFFF', foam: '#FFFFFF', back: '#C89F70', glow: pal.glow };
    const seed = hashSeed(String(rng.next()));
    built.fx = [
      { type: 'cascade', shape: style === 'intake' ? 'flap' : style === 'shelf' ? 'shard' : 'ribbon', x0: -ow * 1.02, x1: ow * 1.02, yTop: oh + 0.08, yBottom: 0.02, z: -0.06, depth: 0.1, count: 12, speed: 1, erratic: 0.7, stepFps: 12, seed, colors: cols, tilt: true },
      { type: 'splash', x0: -ow, x1: ow, y: 0.02, z: -0.15, count: 4, erratic: 0.6, stepFps: 12, seed: seed + 1, colors: cols, tilt: true },
    ];
  }
  return built as WorldObjectStandee;
}

export function woGenStatue(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const H = s.h;
  const W = Math.max(0.8, s.w * 0.7);
  const moss = Math.max(0, Math.min(1, Number(p.moss) || 0));
  const glow = Math.max(0, Math.min(1, Number(p.glow) || 0));
  const c = woCard();
  const cp = worldObjectCardPalette(pal, 'stone');
  cp.trunk = mixColor(pal.main, '#000000', 0.18);
  cp.trunkDark = mixColor(pal.main, '#000000', 0.35);
  const lights: WorldObjectLight[] = [];
  const ph = H * 0.28;
  c.body('trunk', woRect(-W / 2, 0, W / 2, ph * 0.82));
  c.body('trunk', woRect(-W / 2 - 0.08, ph * 0.82, W / 2 + 0.08, ph));
  c.body('trunk', woRect(-W / 2 - 0.08, 0, W / 2 + 0.08, 0.1));
  c.paint('accent', woRect(-W * 0.25, ph * 0.35, W * 0.25, ph * 0.6));
  c.line('trunkDark', [[-W * 0.18, ph * 0.48], [W * 0.18, ph * 0.48]], 0.02);
  const fy = ph;
  const fh = H - ph;
  if (style === 'idol') {
    c.body('light', woRoundRect(-W * 0.4, fy, W * 0.4, fy + fh * 0.55, 0.1));
    c.body('light', woEllipse(0, fy + fh * 0.72, W * 0.42, fh * 0.26, 16));
    for (const sx of [-1, 1]) {
      const sp: P2[] = [];
      for (let i = 0; i <= 14; i++) sp.push([sx * W * 0.16 + Math.cos(i * 0.7) * (0.01 + i * 0.006), fy + fh * 0.75 + Math.sin(i * 0.7) * (0.01 + i * 0.006)]);
      c.line(glow > 0 ? 'glow' : 'dark', sp, 0.03);
    }
    c.line('dark', woEllipse(0, fy + fh * 0.6, W * 0.14, fh * 0.05, 8, Math.PI * 1.1, Math.PI * 1.9), 0.03);
    c.line('dark', [[-W * 0.3, fy + fh * 0.3], [W * 0.3, fy + fh * 0.3]], 0.02);
  } else if (style === 'android') {
    c.body('light', woRoundRect(-W * 0.22, fy, -W * 0.06, fy + fh * 0.42, 0.04));
    c.body('light', woRoundRect(W * 0.06, fy, W * 0.22, fy + fh * 0.42, 0.04));
    c.body('light', woRoundRect(-W * 0.3, fy + fh * 0.4, W * 0.3, fy + fh * 0.78, 0.08));
    c.body('light', limbPoly(-W * 0.3, fy + fh * 0.74, -W * 0.5, fy + fh * 0.45, 0.12, 0.1));
    c.body('light', limbPoly(W * 0.3, fy + fh * 0.74, W * 0.55, fy + fh * 0.98, 0.12, 0.1));
    c.body('light', woRoundRect(-W * 0.18, fy + fh * 0.8, W * 0.18, fy + fh * 0.98, 0.06));
    c.paint(glow > 0 ? 'glow' : 'dark', woRoundRect(-W * 0.13, fy + fh * 0.87, W * 0.13, fy + fh * 0.92, 0.02));
    c.line('main', [[-W * 0.25, fy + fh * 0.6], [W * 0.25, fy + fh * 0.6]], 0.015);
  } else {
    // hero with a raised sword and a cape
    c.body('main', [[-W * 0.3, fy + fh * 0.72], [W * 0.12, fy + fh * 0.72], [W * 0.02, fy + fh * 0.05], [-W * 0.42, fy + fh * 0.02]]);
    c.body('light', limbPoly(-W * 0.1, fy, -W * 0.08, fy + fh * 0.42, 0.14, 0.13));
    c.body('light', limbPoly(W * 0.12, fy, W * 0.08, fy + fh * 0.42, 0.14, 0.13));
    c.body('light', woRoundRect(-W * 0.2, fy + fh * 0.4, W * 0.2, fy + fh * 0.74, 0.06));
    c.body('light', limbPoly(-W * 0.18, fy + fh * 0.7, -W * 0.3, fy + fh * 0.48, 0.1, 0.09));
    c.body('light', limbPoly(W * 0.18, fy + fh * 0.7, W * 0.34, fy + fh * 0.9, 0.1, 0.09));
    c.body('light', woRect(W * 0.31, fy + fh * 0.88, W * 0.37, fy + fh * 1.0));
    c.body('light', woRect(W * 0.24, fy + fh * 0.88, W * 0.44, fy + fh * 0.9));
    c.body('light', circlePoly(0, fy + fh * 0.83, W * 0.12, 14, null, 0));
    c.line('dark', [[-W * 0.18, fy + fh * 0.56], [W * 0.18, fy + fh * 0.56]], 0.015);
    c.line('dark', [[-W * 0.02, fy + fh * 0.05], [0, fy + fh * 0.38]], 0.012);
  }
  if (moss > 0) {
    for (let i = 0; i < Math.round(moss * 8); i++) c.paint('blush', circlePoly(rng.signed() * W * 0.45, rng.next() * H * 0.6, 0.05 + rng.next() * 0.05, 8, rng, 0.2));
    cp.blush = '#5E8A3C';
  }
  if (glow > 0) lights.push({ x: 0, y: H * 0.8, z: 0, color: pal.glow, radius: 2, amount: glow });
  return woStandee('statue_' + style, c.parts, H, cp, { kind: 'rock', tint: 'rock', depth: s.d * 0.6, lights });
}

export function woGenBridge(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const W = s.w;
  const H = s.h;
  const planks = Math.max(6, Math.min(30, Math.round(Number(p.planks) || 12)));
  const sag = Math.max(0, Math.min(1, Number(p.sag) || 0)) * Math.min(1.2, W * 0.12);
  const c = woCard();
  const cable = style === 'cable';
  const cp = worldObjectCardPalette(pal, cable ? 'iron' : 'darkwood');
  cp.accent = cable ? '#3A3A42' : style === 'sinew' ? '#A67B4E' : '#C9A065';
  const deckY = H * 0.3;
  const railY = H * 0.95;
  for (const sx of [-1, 1]) {
    c.body('trunk', cable ? woRect(sx * W / 2 - 0.06, 0, sx * W / 2 + 0.06, H * 1.1) : [[sx * W / 2 - 0.08, 0], [sx * W / 2 + 0.08, 0], [sx * W / 2 + 0.07, H * 1.08], [sx * W / 2, H * 1.14], [sx * W / 2 - 0.07, H * 1.08]]);
    if (style === 'sinew') c.body('white', leafPoly(sx * W / 2, H * 1.05, sx * 0.8, 0.22, 0.06, 6));
  }
  const deck = woSag(-W / 2, deckY, W / 2, deckY, sag, planks);
  if (cable) {
    c.body('main', woRibbon(deck, 0.1, 0.1));
    for (let i = 1; i < deck.length - 1; i++) c.line('dark', [[deck[i]![0], deck[i]![1] - 0.05], [deck[i]![0], deck[i]![1] + 0.05]], 0.01);
  } else {
    for (let i = 0; i < planks; i++) {
      const a = deck[i] as P2;
      const b = deck[i + 1] as P2;
      const mx = (a[0] + b[0]) / 2;
      const my = (a[1] + b[1]) / 2;
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const hw = (W / planks) * 0.42;
      const start = c.parts.length;
      c.body(i % 3 === 0 ? 'light' : 'main', woRect(mx - hw, my - 0.05, mx + hw, my + 0.05 + rng.signed() * 0.01));
      woRotateParts(c.parts, start, mx, my, ang + rng.signed() * 0.04);
    }
  }
  for (const off of [0, cable ? -0.25 : 0]) {
    const rail = woSag(-W / 2, railY + off, W / 2, railY + off, sag * 0.8, 16);
    c.body('accent', woRibbon(rail, cable ? 0.04 : 0.05, cable ? 0.04 : 0.05));
    if (off === 0) {
      const step = Math.max(1, Math.round(planks / 8));
      for (let i = step; i < deck.length - 1; i += step) {
        const t = i / (deck.length - 1);
        const rp = rail[Math.round(t * (rail.length - 1))] as P2;
        c.body('accent', limbPoly(rp[0], rp[1], deck[i]![0], deck[i]![1], 0.025, 0.025));
      }
    }
  }
  return woStandee('bridge_' + style, c.parts, H * 1.15, cp, { kind: 'object', depth: 1, flex: 0.2, trunk: 0.1 });
}

export function woGenCluster(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const W = s.w * 0.9;
  const H = s.h;
  const count = Math.max(2, Math.min(9, Math.round(Number(p.count) || 5)));
  const glow = Math.max(0, Math.min(1, Number(p.glow) || 0));
  const c = woCard();
  const cp = worldObjectCardPalette(pal, style === 'reeds' ? 'log' : 'stone');
  const lights: WorldObjectLight[] = [];
  if (style === 'mushrooms') {
    cp.light = '#F3E6C8';
    for (let i = 0; i < count; i++) {
      const x = -W / 2 + 0.1 + ((W - 0.2) * (i + rng.next() * 0.5)) / count;
      const h = H * (0.35 + rng.next() * 0.65);
      const r = 0.08 + h * 0.18;
      c.body('light', limbPoly(x, 0, x + rng.signed() * 0.03, h, 0.05 + r * 0.2, 0.04 + r * 0.15));
      c.body('main', woEllipse(x, h, r, r * 0.65, 14, 0, Math.PI));
      c.body('main', woRect(x - r, h - 0.02, x + r, h + 0.01));
      c.paint(glow > 0.4 ? 'glow' : 'dark', woRect(x - r * 0.92, h - 0.02, x + r * 0.92, h + 0.02));
      for (let k = 0; k < 3; k++) c.paint(glow > 0.4 ? 'glow' : 'white', circlePoly(x + rng.signed() * r * 0.6, h + r * (0.15 + rng.next() * 0.3), r * 0.12, 6, null, 0));
    }
    if (glow > 0) lights.push({ x: 0, y: H * 0.5, z: 0, color: pal.glow, radius: 1.5 + W, amount: glow * 0.8 });
    return woStandee('mushrooms', c.parts, H, cp, { kind: 'bush', tint: 'plant', depth: s.d, lights, flex: 0.2, trunk: 0.2 });
  }
  if (style === 'stalagmites') {
    for (let i = 0; i < count; i++) {
      const x = -W / 2 + ((W) * (i + 0.5)) / count + rng.signed() * 0.05;
      const h = H * (0.35 + rng.next() * 0.65);
      const w = 0.1 + h * 0.18;
      c.body(i % 2 ? 'main' : 'light', [[x - w, 0], [x + w, 0], [x + w * 0.4, h * 0.6], [x + 0.02, h], [x - w * 0.35, h * 0.65]]);
      for (let k = 1; k < 4; k++) c.line('dark', [[x - w * (1 - k * 0.22), h * k * 0.2], [x + w * (1 - k * 0.22), h * k * 0.2 + 0.02]], 0.012);
    }
    return woStandee('stalagmites', c.parts, H, cp, { kind: 'rock', tint: 'rock', depth: s.d });
  }
  if (style === 'rubble') {
    for (let i = 0; i < count; i++) {
      const x = -W / 2 + ((W) * (i + 0.5)) / count + rng.signed() * 0.06;
      const r = 0.08 + rng.next() * H * 0.4;
      const pts: P2[] = [[x - r, 0], [x + r, 0]];
      for (let k = 1; k < 6; k++) {
        const a = (k / 6) * Math.PI;
        pts.push([x + Math.cos(a) * r * (0.8 + rng.next() * 0.3), Math.sin(a) * r * (0.6 + rng.next() * 0.5)]);
      }
      c.body(['main', 'light', 'dark'][i % 3] as string, pts);
    }
    return woStandee('rubble', c.parts, H, cp, { kind: 'rock', tint: 'rock', depth: s.d });
  }
  if (style === 'reeds') {
    const leaf = worldObjectMaterials()['leaf'] as Loose;
    cp.main = leaf.main; cp.dark = leaf.dark; cp.light = leaf.light;
    for (let i = 0; i < count * 2; i++) {
      const x = -W / 2 + (W * (i + 0.5)) / (count * 2);
      const h = H * (0.5 + rng.next() * 0.5);
      const lean = rng.signed() * 0.12;
      c.body(i % 3 ? 'main' : 'dark', [[x - 0.025, 0], [x + lean, h], [x + 0.025, 0]]);
      if (i % 3 === 0) c.body('trunk', woRoundRect(x + lean * 0.8 - 0.03, h * 0.72, x + lean * 0.8 + 0.03, h * 0.88, 0.03));
    }
    return woStandee('reeds', c.parts, H, cp, { kind: 'grass', tint: 'plant', depth: s.d, flex: 0.9 });
  }
  // crystals
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const ang = (t - 0.5) * 1.2 + rng.signed() * 0.1;
    const h = H * (0.45 + 0.55 * Math.cos((t - 0.5) * 2.2)) * (0.85 + rng.next() * 0.15);
    const w = 0.06 + h * 0.1;
    const bx = (t - 0.5) * W * 0.6;
    const ux = Math.sin(ang);
    const uy = Math.cos(ang);
    c.body('main', [[bx - w * uy, 0], [bx + w * uy, 0], [bx + ux * h * 0.85 + w * uy * 0.7, uy * h * 0.82], [bx + ux * h, uy * h], [bx + ux * h * 0.85 - w * uy * 0.7, uy * h * 0.8]]);
    c.paint('light', [[bx - w * 0.3 * uy, 0.02], [bx, 0.02], [bx + ux * h * 0.95, uy * h * 0.95], [bx + ux * h * 0.8 - w * 0.3 * uy, uy * h * 0.8]]);
    if (glow > 0.2) c.paint('glow', [[bx + ux * h * 0.7, uy * h * 0.7], [bx + ux * h, uy * h], [bx + ux * h * 0.75 + w * 0.3, uy * h * 0.72]]);
  }
  c.body('dark', woRoundRect(-W * 0.42, 0, W * 0.42, H * 0.08, 0.04));
  if (glow > 0) lights.push({ x: 0, y: H * 0.5, z: 0, color: pal.glow, radius: 1.5 + W, amount: glow });
  return woStandee('crystals', c.parts, H, cp, { kind: 'rock', tint: 'rock', depth: s.d, lights });
}


export function woGenVent(p: Loose, s: Loose, pal: Loose, rng: Loose): WorldObjectStandee {
  const style = String(p.style);
  const W = s.w * 0.95;
  const H = s.h;
  const strength = Math.max(0, Math.min(1, Number(p.strength) || 0));
  const c = woCard();
  const cp = worldObjectCardPalette(pal, style === 'turbine' ? 'iron' : 'basalt');
  const lights: WorldObjectLight[] = [];
  if (style === 'turbine') {
    c.body('trunk', woRect(-W * 0.45, 0, W * 0.45, H * 0.18));
    c.body('main', woRoundRect(-W * 0.38, H * 0.15, W * 0.38, H * 0.75, 0.12));
    c.paint('dark', woRect(-W * 0.38, H * 0.6, W * 0.38, H * 0.64));
    const cy = H * 0.42;
    const r = Math.min(W * 0.3, H * 0.24);
    c.paint('ink', circlePoly(0, cy, r, 20, null, 0));
    const fan = c.parts.length;
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + strength;
      c.paint('light', [[0, cy], [Math.cos(a) * r * 0.92, cy + Math.sin(a) * r * 0.92], [Math.cos(a + 0.5) * r * 0.85, cy + Math.sin(a + 0.5) * r * 0.85]]);
    }
    c.paint('glow', circlePoly(0, cy, r * 0.2, 10, null, 0));
    const ventFx: Loose[] = [woRigFx(c.parts, fan, c.parts.length, 0, cy, -0.01, 'spin', { period: 1.4 - strength, stepFps: 12, seed: hashSeed('fan') }, cp)];
    c.body('trunkDark', woRect(W * 0.3, H * 0.6, W * 0.4, H));
    c.body('trunkDark', woRect(-W * 0.4, H * 0.7, -W * 0.3, H * 0.95));
    const puffs = c.parts.length;
    for (let k = 0; k < 3; k++) c.body('white', circlePoly(W * 0.35 + k * 0.05, H + 0.1 + k * 0.18, 0.08 + k * 0.04, 8, rng, 0.2));
    woBakeOnly(c.parts, puffs);
    ventFx.push({ type: 'smoke', x: W * 0.35, y: H + 0.05, z: 0.01, w: 0.08, height: 1.6, count: 5, size0: 0.12, size1: 0.36, drift: 0.3, life: 2.6, stepFps: 10, seed: hashSeed('turbinesteam'), colors: { smoke: '#F4F8FB', shade: '#CFDCE6' } });
    lights.push({ x: 0, y: cy, z: 0, color: pal.glow, radius: 2.2, amount: 0.6 + strength * 0.4 });
    return woStandee('turbine', c.parts, H + 0.5, cp, { kind: 'object', depth: s.d, lights, fx: ventFx });
  }
  const magma = style === 'magma';
  const moundH = magma ? H * 0.45 : H * 0.22;
  const mound: P2[] = [[-W / 2, 0], [W / 2, 0]];
  for (let i = 1; i < 8; i++) {
    const t = i / 8;
    const x = W / 2 - W * t;
    const y = moundH * Math.sin(t * Math.PI) * (0.85 + rng.next() * 0.2);
    mound.push([x, Math.abs(x) < W * 0.16 ? y * 0.8 : y]);
  }
  c.body('main', mound);
  c.paint('dark', [[-W * 0.3, 0], [W * 0.45, 0], [W * 0.2, moundH * 0.6]]);
  if (magma) {
    cp.glow = '#FF7A2A';
    cp.center = '#FFD36A';
    c.body('glow', woEllipse(0, moundH * 0.85, W * 0.14, moundH * 0.12, 12));
    for (let k = 0; k < 4; k++) c.line('glow', [[rng.signed() * W * 0.1, moundH * 0.8], [rng.signed() * W * 0.35, moundH * 0.3], [rng.signed() * W * 0.4, 0.04]], 0.04);
    const from = c.parts.length;
    for (let k = 0; k < Math.round(3 + strength * 4); k++) c.body('dark', circlePoly(rng.signed() * W * 0.1, moundH + 0.2 + k * H * 0.12, 0.12 + k * 0.05, 9, rng, 0.2));
    const fh = H * 0.3 * strength + 0.1;
    c.body('glow', woFlame(0, moundH * 0.8, W * 0.2, fh, 0));
    woBakeOnly(c.parts, from);
    const magmaFx: Loose[] = [
      { type: 'smoke', x: 0, y: moundH + fh * 0.6, z: 0.02, w: W * 0.12, height: (H - moundH) * (0.8 + strength * 0.6), count: Math.round(5 + strength * 4), size0: 0.14, size1: 0.6, drift: 0.2, life: 3.4, stepFps: 8, seed: hashSeed('magmasmoke'), colors: { smoke: '#4D4747', light: '#6E6664' } },
      woFlamesFx(0, moundH * 0.78, 0.01, W * 0.24, fh * 1.1, '#FF7A2A', '#FFD36A', hashSeed('magmaflame'), 3),
      { type: 'sparks', mode: 'embers', x: 0, y: moundH * 0.9, z: -0.02, w: W * 0.2, height: H * 0.7, count: Math.round(3 + strength * 5), stepFps: 12, seed: hashSeed('magmaembers'), colors: { hot: '#FFB347', cool: '#FF5A1F' } },
    ];
    lights.push({ x: 0, y: moundH, z: 0, color: '#FF7A2A', radius: 3, amount: 0.8 + strength * 0.6, flicker: 0.6 });
    return woStandee('magma_vent', c.parts, H, cp, { kind: 'rock', tint: 'rock', depth: s.d, lights, fx: magmaFx });
  }
  // steam geyser: stacked steam puffs over a water ring
  cp.white = '#F4F8FB';
  cp.center = '#6FB8E0';
  c.body('center', woEllipse(0, moundH * 0.85, W * 0.16, moundH * 0.14, 12));
  const colH = (H - moundH) * (0.3 + strength * 0.7);
  const from = c.parts.length;
  for (let k = 0; k < 7; k++) {
    const t = k / 6;
    c.body('white', circlePoly(rng.signed() * W * 0.05 * (1 + t * 2), moundH + t * colH, W * (0.1 + t * 0.12), 12, rng, 0.12));
  }
  cp.blush = '#DDE8F0';
  for (let k = 0; k < 5; k++) c.paint('blush', circlePoly(rng.signed() * W * 0.1, moundH + rng.next() * colH, W * 0.05, 8, rng, 0.2));
  woBakeOnly(c.parts, from);
  // live: it erupts every few seconds (a tall roaring column), and only breathes wisps in between
  const geyserFx: Loose[] = [{ type: 'smoke', x: 0, y: moundH * 0.85, z: 0.01, w: W * 0.14, height: colH * 1.15, count: Math.round(10 + strength * 8), size0: W * 0.1, size1: W * 0.26, drift: 0.08, life: 1.6, burst: 6 - strength * 2, stepFps: 10, seed: hashSeed('geyser'), colors: { smoke: '#F4F8FB', shade: '#D5E2EC' } }];
  return woStandee('geyser', c.parts, H, cp, { kind: 'rock', tint: 'rock', depth: s.d, flex: 0.25 * strength, trunk: 0.3, fx: geyserFx });
}

// ---------------------------------------------------------------------------------------------
// Helpers for new objects, art paths and baking
// ---------------------------------------------------------------------------------------------

/** A plausible generator / category for a catalogue key (used when creating an object for it). */
export function worldObjectGuess(key: string): Loose {
  const k = String(key || '').toLowerCase();
  function g(category: string, generator: string, params?: Loose, extra?: Loose): Loose {
    return Object.assign({ category, generator, params: params || {} }, extra || {});
  }
  if (/crate|box/.test(k)) return g('container', 'crate');
  if (/barrel|urn|drum/.test(k)) return g('container', 'barrel');
  if (/chest|loot|coffer/.test(k)) return g('container', 'chest', {}, { states: [{ id: 'closed', label: 'Closed' }, { id: 'open', label: 'Open', params: { open: 1 } }] });
  if (/fence|railing/.test(k)) return g('fence', 'fence');
  if (/sign/.test(k)) return g('marker', 'signpost');
  if (/campfire|fire_pit|rest/.test(k)) return g('light', 'campfire', {}, { states: [{ id: 'lit', label: 'Lit' }, { id: 'out', label: 'Out', params: { lit: 0 } }], motion: { flicker: 1 } });
  if (/lantern|lamp|torch/.test(k)) return g('light', 'lantern', {}, { motion: { flicker: 0.3 } });
  if (/candle/.test(k)) return g('light', 'lantern', { style: 'candles' }, { motion: { flicker: 0.6 } });
  if (/gravestone|headstone|tomb/.test(k)) return g('marker', 'stone', { shape: 'headstone', carve: 'cross' });
  if (/runestone|menhir|monolith|megalith|obelisk/.test(k)) return g('landmark', 'stone', { carve: 'runes' });
  if (/boulder|big_rock|rock/.test(k)) return g('clutter', 'stone', { shape: 'boulder' });
  if (/log|stump|wood/.test(k)) return g('clutter', 'log');
  if (/ruin|wall/.test(k)) return g('structure', 'ruin');
  if (/well/.test(k)) return g('structure', 'well');
  if (/tent|shelter/.test(k)) return g('structure', 'tent');
  if (/lighthouse/.test(k)) return g('structure', 'tower', { style: 'lighthouse' });
  if (/watchtower/.test(k)) return g('structure', 'tower', { style: 'watchtower', material: 'wood' });
  if (/tower/.test(k)) return g('structure', 'tower', { style: 'tower' });
  if (/crane/.test(k)) return g('structure', 'tower', { style: 'crane', material: 'wood' });
  if (/house|hut|home|farm|warehouse|shop|inn|tavern|chapel|smithy|workshop|stable/.test(k)) return g('structure', 'house', { style: 'cottage', boarded: false });
  if (/pier|dock|jetty|quay/.test(k)) return g('structure', 'pier');
  if (/anvil/.test(k)) return g('landmark', 'anvil');
  if (/fountain|spring/.test(k)) return g('landmark', 'fountain');
  if (/statue|idol/.test(k)) return g('landmark', 'statue');
  if (/ship|boat|canoe|skiff/.test(k)) return g('landmark', 'ship', {}, { motion: { bob: 0.6 } });
  if (/scarecrow/.test(k)) return g('landmark', 'scarecrow', {}, { motion: { sway: 0.4 } });
  if (/tree/.test(k)) return g('landmark', 'bigtree', {}, { motion: { sway: 0.3 } });
  if (/fall|cascade/.test(k)) return g('landmark', 'waterfall');
  if (/bell|beacon|conch/.test(k)) return g('landmark', 'bell');
  if (/ribbon|flag|banner/.test(k)) return g('marker', 'ribbons', {}, { motion: { sway: 1 } });
  if (/dig/.test(k)) return g('marker', 'digspot');
  if (/alcove|cave/.test(k)) return g('landmark', 'alcove');
  if (/bridge/.test(k)) return g('structure', 'bridge', {}, { motion: { sway: 0.4 } });
  if (/crystal/.test(k)) return g('clutter', 'cluster', { style: 'crystals' });
  if (/mushroom/.test(k)) return g('clutter', 'cluster', { style: 'mushrooms', material: 'paint_red' });
  if (/stalagmite/.test(k)) return g('clutter', 'cluster', { style: 'stalagmites', material: 'stone', glow: 0 });
  if (/rubble/.test(k)) return g('clutter', 'cluster', { style: 'rubble', material: 'stone', glow: 0 });
  if (/reed/.test(k)) return g('clutter', 'cluster', { style: 'reeds', glow: 0 });
  for (const f of ['table', 'long_table', 'bed', 'bookshelf', 'wardrobe', 'desk', 'altar', 'throne', 'fireplace', 'stool', 'kitchen_range', 'pillar']) {
    if (k === f) return g('furniture', 'furniture', { kind: f });
  }
  if (/counter/.test(k)) return g('furniture', 'furniture', { kind: 'counter' });
  for (const m of ['lever', 'pressure_plate', 'wall_switch', 'gate', 'doorway', 'mirror', 'beam_emitter', 'light_crystal', 'lift', 'ladder']) {
    if (k === m) return g('mechanism', 'mechanism', { kind: m }, { states: [{ id: 'off', label: 'Off' }, { id: 'on', label: 'On', params: { on: 1 } }] });
  }
  if (/geyser|vent|magma/.test(k)) return g('landmark', 'vent', { style: /magma/.test(k) ? 'magma' : 'geyser' });
  return g('clutter', 'crate', { style: 'planks' });
}

/**
 * A new draft definition for a catalogue entry (`entry` = the catalogue record: label, footprint,
 * height, sideView…). Sizes come from the catalogue; art starts procedural.
 */
export function newWorldObjectFor(catalogue: string, key: string, entry: Loose, id?: string): Loose {
  const e: Loose = entry || {};
  const guess = worldObjectGuess(key);
  const fp = e.footprint || (typeof e.w === 'number' ? { w: e.w, d: e.h } : null);
  const h = typeof e.height === 'number' ? e.height : e.sideView && typeof e.sideView.h === 'number' ? e.sideView.h : 1;
  const scope = catalogue === 'specialObjects' ? 'monument' : catalogue === 'landmarks' ? 'epoch_landmark' : catalogue === 'prefabs' ? 'puzzle' : 'generic';
  const def: Loose = {
    id: String(id || key).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'object',
    label: String(e.label || e.name || key),
    category: guess.category,
    scope,
    status: 'draft',
    links: [{ catalogue, key, default: true }],
    size: { w: fp && fp.w > 0 ? fp.w : 1, d: fp && fp.d > 0 ? fp.d : 1, h: h > 0 ? Math.min(40, h) : 1 },
    biomes: ['*'],
    source: { type: 'procedural', generator: guess.generator, params: guess.params || {} },
  };
  if (e.description) def.description = String(e.description);
  if (guess.states) def.states = guess.states;
  if (guess.motion) def.motion = guess.motion;
  return def;
}

/** Sprite path for art of `id` (variant = 'base' or an epoch id): `WorldObjects/<id>/<variant>__<state>__<hash>`. */
export function worldObjectArtPath(id: string, variant: string, stateId: string, hash: string): string {
  function slug(s: string): string {
    return String(s || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 48) || 'x';
  }
  return 'WorldObjects/' + slug(id) + '/' + slug(variant) + '__' + slug(stateId) + '__' + slug(hash).slice(0, 12);
}

/** Every (epoch, state) pair an object needs art for. */
export function worldObjectArtMatrix(def: Loose, epochs?: string[]): Array<{ epoch: string; state: string; mode: string; sourceType: string; sprite: string; hidden: boolean }> {
  const out: Array<{ epoch: string; state: string; mode: string; sourceType: string; sprite: string; hidden: boolean }> = [];
  const eps = Array.isArray(epochs) && epochs.length ? epochs : worldObjectEpochs();
  for (const ep of eps) {
    for (const st of worldObjectStates(def)) {
      const r = resolveWorldObject(def, ep, st.id);
      out.push({ epoch: ep, state: st.id, mode: r.mode, sourceType: r.sourceType, sprite: r.sprite, hidden: r.hidden });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

/**
 * Validates `world-objects.json`. `refs` (all optional) cross-checks links and art:
 *  { catalogues: { <group>: string[] }, monuments: { <id>: string[] (scenario ids) },
 *    epochs: string[], biomes: string[], sprites: { <path>: true } }
 */
export function validateWorldObjects(file: Loose, refs?: Loose): { valid: boolean; errors: string[]; warnings: string[]; issues: WorldObjectIssue[] } {
  const issues: WorldObjectIssue[] = [];
  const r: Loose = refs || {};
  function add(severity: 'error' | 'warning' | 'info', path: string, message: string): void {
    issues.push({ path, message, severity });
  }
  function isObj(v: unknown): boolean {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }
  function num(v: unknown, min: number, max: number): boolean {
    return typeof v === 'number' && isFinite(v) && v >= min && v <= max;
  }
  const KEY_RE = /AIza[0-9A-Za-z\-_]{30,}/;
  const epochList: string[] = Array.isArray(r.epochs) && r.epochs.length ? r.epochs : worldObjectEpochs();
  const gens: Record<string, Loose> = {};
  for (const g of worldObjectGenerators()) gens[g.id] = g;

  function checkParams(gen: Loose, params: Loose, p: string, production: boolean): void {
    if (params === undefined) return;
    if (!isObj(params)) {
      add('error', p, 'must be an object');
      return;
    }
    const specs: Record<string, Loose> = {};
    for (const s of gen.params) specs[s.key] = s;
    for (const k of Object.keys(params)) {
      const spec = specs[k];
      const v = params[k];
      if (!spec) {
        add('warning', p + '.' + k, 'unknown parameter "' + k + '" for generator ' + gen.id);
        continue;
      }
      if (spec.type === 'select' && spec.options.indexOf(v) < 0) add('error', p + '.' + k, 'must be one of ' + spec.options.join(', ') + ' (got ' + JSON.stringify(v) + ')');
      if (spec.type === 'range' && !num(v, spec.min, spec.max)) add('error', p + '.' + k, 'must be a number from ' + spec.min + ' to ' + spec.max);
      if (spec.type === 'check' && typeof v !== 'boolean') add('error', p + '.' + k, 'must be true or false');
    }
    void production;
  }

  function checkSource(src: Loose, p: string, production: boolean, stateIds: Record<string, boolean>): void {
    if (!isObj(src)) {
      add('error', p, 'must be an object with a type');
      return;
    }
    if (src.type === 'procedural') {
      const gen = gens[src.generator];
      if (!gen) add('error', p + '.generator', 'unknown generator "' + String(src.generator) + '" (expected ' + Object.keys(gens).join(', ') + ')');
      else checkParams(gen, src.params, p + '.params', production);
      if (src.seed !== undefined && typeof src.seed !== 'string') add('error', p + '.seed', 'must be a string');
    } else if (src.type === 'sprite') {
      if (typeof src.sprite !== 'string' || !src.sprite.trim()) add('error', p + '.sprite', 'must be a sprite path');
      else if (/\.\.|^[/\\]/.test(src.sprite)) add('error', p + '.sprite', 'must be a relative path inside the sprite roots');
      else if (isObj(r.sprites) && !r.sprites[src.sprite]) add(production ? 'error' : 'warning', p + '.sprite', 'sprite "' + src.sprite + '.png" not found');
      if (src.states !== undefined) {
        if (!isObj(src.states)) add('error', p + '.states', 'must map state ids to sprite paths');
        else for (const sid of Object.keys(src.states)) {
          if (!stateIds[sid]) add('warning', p + '.states.' + sid, 'no state "' + sid + '"');
          const sp = src.states[sid];
          if (typeof sp !== 'string' || !sp.trim()) add('error', p + '.states.' + sid, 'must be a sprite path');
          else if (isObj(r.sprites) && !r.sprites[sp]) add(production ? 'error' : 'warning', p + '.states.' + sid, 'sprite "' + sp + '.png" not found');
        }
      }
      if (src.provenance !== undefined) {
        if (!isObj(src.provenance)) add('error', p + '.provenance', 'must be an object');
        else if (['import', 'ai', 'bake'].indexOf(src.provenance.origin) < 0) add('error', p + '.provenance.origin', 'must be import, ai or bake');
      }
    } else add('error', p + '.type', 'must be "procedural" or "sprite"');
  }

  function checkPalette(pal: Loose, p: string): void {
    if (pal === undefined) return;
    if (!isObj(pal)) {
      add('error', p, 'must be an object of hex colours');
      return;
    }
    for (const k of Object.keys(pal)) {
      if (['main', 'dark', 'light', 'accent', 'trim', 'glow'].indexOf(k) < 0) add('warning', p + '.' + k, 'unknown palette role "' + k + '"');
      else if (!isHexColor(pal[k])) add('error', p + '.' + k, 'must be a hex colour like #A1B2C3');
    }
  }

  if (!isObj(file)) {
    add('error', '', 'world-objects.json must be an object with an objects array');
    return finish();
  }
  if (file.schemaVersion !== 1) add('warning', 'schemaVersion', 'should be 1');
  if (!Array.isArray(file.objects)) {
    add('error', 'objects', 'must be an array');
    return finish();
  }
  const ids: Record<string, boolean> = {};
  const defaults: Record<string, string> = {};
  const cats = worldObjectCategories();
  const scopes = worldObjectScopes();
  const linkCats = worldObjectLinkCatalogues();
  file.objects.forEach((def: Loose, i: number) => {
    const p = 'objects[' + i + ']';
    if (!isObj(def)) {
      add('error', p, 'must be an object');
      return;
    }
    const production = def.status === 'production';
    if (typeof def.id !== 'string' || !/^[a-z0-9][a-z0-9_]*$/.test(def.id)) add('error', p + '.id', 'must be a lowercase slug (a-z, 0-9, _)');
    else if (ids[def.id]) add('error', p + '.id', 'duplicate object id "' + def.id + '"');
    else ids[def.id] = true;
    if (typeof def.label !== 'string' || !def.label.trim()) add('error', p + '.label', 'must be a non-empty string');
    if (cats.indexOf(def.category) < 0) add('error', p + '.category', 'must be one of ' + cats.join(', '));
    if (scopes.indexOf(def.scope) < 0) add('error', p + '.scope', 'must be one of ' + scopes.join(', '));
    if (def.status !== 'draft' && def.status !== 'production') add('error', p + '.status', 'must be "draft" or "production"');
    if (def.description !== undefined && typeof def.description !== 'string') add('error', p + '.description', 'must be a string');
    if (def.tags !== undefined && (!Array.isArray(def.tags) || def.tags.some((t: unknown) => typeof t !== 'string'))) add('error', p + '.tags', 'must be an array of strings');
    // links
    if (!Array.isArray(def.links)) add('error', p + '.links', 'must be an array (may be empty)');
    else {
      if (!def.links.length) add('warning', p + '.links', 'not linked to any catalogue key — nothing in the game uses it yet');
      def.links.forEach((l: Loose, k: number) => {
        const lp = p + '.links[' + k + ']';
        if (!isObj(l)) {
          add('error', lp, 'must be an object with catalogue and key');
          return;
        }
        if (linkCats.indexOf(l.catalogue) < 0) add('error', lp + '.catalogue', 'must be one of ' + linkCats.join(', '));
        if (typeof l.key !== 'string' || !l.key) add('error', lp + '.key', 'must be a catalogue key');
        else if (isObj(r.catalogues) && Array.isArray(r.catalogues[l.catalogue]) && r.catalogues[l.catalogue].indexOf(l.key) < 0) add('error', lp + '.key', l.catalogue + ' has no "' + l.key + '"');
        if (l.default !== undefined && typeof l.default !== 'boolean') add('error', lp + '.default', 'must be true or false');
        if (l.default === true && typeof l.key === 'string') {
          const dk = l.catalogue + ':' + l.key;
          if (defaults[dk] && defaults[dk] !== def.id) add('warning', lp + '.default', dk + ' already has a default object ("' + defaults[dk] + '")');
          else defaults[dk] = def.id;
        }
      });
    }
    // monument
    if (def.monument !== undefined && def.monument !== null) {
      const m = def.monument;
      if (!isObj(m)) add('error', p + '.monument', 'must be an object or null');
      else {
        if (typeof m.monumentId !== 'string' || !m.monumentId) add('error', p + '.monument.monumentId', 'must be a monument id');
        else if (isObj(r.monuments) && !r.monuments[m.monumentId]) add('error', p + '.monument.monumentId', 'unknown monument "' + m.monumentId + '"');
        if (m.role !== 'hero' && m.role !== 'support') add('error', p + '.monument.role', 'must be "hero" or "support"');
        if (m.scenarioIds !== undefined) {
          if (!Array.isArray(m.scenarioIds)) add('error', p + '.monument.scenarioIds', 'must be an array');
          else m.scenarioIds.forEach((sid: unknown, k: number) => {
            if (typeof sid !== 'string') add('error', p + '.monument.scenarioIds[' + k + ']', 'must be a scenario id');
            else if (isObj(r.monuments) && Array.isArray(r.monuments[m.monumentId]) && r.monuments[m.monumentId].indexOf(sid) < 0) add('error', p + '.monument.scenarioIds[' + k + ']', 'monument "' + m.monumentId + '" has no scenario "' + sid + '"');
          });
        }
      }
    } else if (def.scope === 'monument') add('warning', p + '.monument', 'monument objects should link to their monument (monuments.json)');
    // size
    if (!isObj(def.size)) add('error', p + '.size', 'must be { w, d, h } in bricks');
    else for (const k of ['w', 'd', 'h']) if (!num(def.size[k], 0.05, 40)) add('error', p + '.size.' + k, 'must be a number from 0.05 to 40 (bricks)');
    if (def.biomes !== undefined) {
      if (!Array.isArray(def.biomes)) add('error', p + '.biomes', 'must be an array of biome ids');
      else def.biomes.forEach((b: unknown, k: number) => {
        if (typeof b !== 'string') add('error', p + '.biomes[' + k + ']', 'must be a biome id');
        else if (b !== '*' && Array.isArray(r.biomes) && r.biomes.indexOf(b) < 0) add('warning', p + '.biomes[' + k + ']', 'unknown biome "' + b + '"');
      });
    }
    if (def.form !== undefined && def.form !== 'standee' && def.form !== 'folded') add('error', p + '.form', 'must be "standee" or "folded"');
    // states
    const stateIds: Record<string, boolean> = {};
    if (def.states !== undefined) {
      if (!Array.isArray(def.states)) add('error', p + '.states', 'must be an array');
      else def.states.forEach((st: Loose, k: number) => {
        const sp = p + '.states[' + k + ']';
        if (!isObj(st)) {
          add('error', sp, 'must be an object with an id');
          return;
        }
        if (typeof st.id !== 'string' || !/^[a-z0-9][a-z0-9_]*$/.test(st.id)) add('error', sp + '.id', 'must be a lowercase slug');
        else if (stateIds[st.id]) add('error', sp + '.id', 'duplicate state "' + st.id + '"');
        else stateIds[st.id] = true;
        if (st.when !== undefined && st.when !== null) {
          if (!isObj(st.when)) add('error', sp + '.when', 'must be { flags?, notFlags? }');
          else for (const key of ['flags', 'notFlags']) {
            const v = st.when[key];
            if (v !== undefined && (!Array.isArray(v) || v.some((x: unknown) => typeof x !== 'string' || !x))) add('error', sp + '.when.' + key, 'must be an array of flag names');
          }
        }
        if (st.hidden !== undefined && typeof st.hidden !== 'boolean') add('error', sp + '.hidden', 'must be true or false');
        if (st.source !== undefined) checkSource(st.source, sp + '.source', production, { [String(st.id)]: true });
        if (st.params !== undefined) {
          const src = def.source;
          const gen = src && src.type === 'procedural' ? gens[src.generator] : null;
          if (!isObj(st.params)) add('error', sp + '.params', 'must be an object');
          else if (gen) checkParams(gen, st.params, sp + '.params', production);
        }
      });
    }
    if (!Object.keys(stateIds).length) stateIds['default'] = true;
    checkSource(def.source, p + '.source', production, stateIds);
    checkPalette(def.palette, p + '.palette');
    // epochs
    if (def.epochs !== undefined) {
      if (!isObj(def.epochs)) add('error', p + '.epochs', 'must be an object keyed by epoch id');
      else for (const ep of Object.keys(def.epochs)) {
        const ep2 = p + '.epochs.' + ep;
        const v = def.epochs[ep];
        if (epochList.indexOf(ep) < 0) add('warning', ep2, 'unknown epoch "' + ep + '"');
        if (!isObj(v)) {
          add('error', ep2, 'must be an object with a mode');
          continue;
        }
        if (v.mode !== 'look' && v.mode !== 'swap') add('error', ep2 + '.mode', 'must be "look" or "swap"');
        if (v.mode === 'swap') {
          if (!v.source) add('error', ep2 + '.source', 'a swapped epoch needs its own art');
          else checkSource(v.source, ep2 + '.source', production, stateIds);
        }
        if (v.label !== undefined && typeof v.label !== 'string') add('error', ep2 + '.label', 'must be a string');
        checkPalette(v.palette, ep2 + '.palette');
      }
    }
    if (def.motion !== undefined) {
      if (!isObj(def.motion)) add('error', p + '.motion', 'must be { sway?, flicker?, bob? }');
      else for (const k of Object.keys(def.motion)) {
        if (['sway', 'flicker', 'bob'].indexOf(k) < 0) add('warning', p + '.motion.' + k, 'unknown motion "' + k + '"');
        else if (!num(def.motion[k], 0, 1)) add('error', p + '.motion.' + k, 'must be a number from 0 to 1');
      }
    }
    if (def.emission !== undefined && def.emission !== null) {
      if (!isObj(def.emission)) add('error', p + '.emission', 'must be { color, amount } or null');
      else {
        if (!isHexColor(def.emission.color)) add('error', p + '.emission.color', 'must be a hex colour');
        if (!num(def.emission.amount, 0, 2)) add('error', p + '.emission.amount', 'must be a number from 0 to 2');
      }
    }
    if (def.anchor !== undefined && (!Array.isArray(def.anchor) || def.anchor.length !== 2 || !num(def.anchor[0], 0, 1) || !num(def.anchor[1], 0, 1))) add('error', p + '.anchor', 'must be an [x, y] pair of fractions');
    try {
      if (KEY_RE.test(JSON.stringify(def))) add('error', p, 'contains something that looks like an API key — keys must never be saved in data/');
    } catch (err) {
      void err;
    }
    // built size vs catalogue size, art per epoch (production)
    if (isObj(def.size) && isObj(def.source) && def.source.type === 'procedural' && gens[def.source.generator] && num(def.size.w, 0.05, 40) && num(def.size.h, 0.05, 40)) {
      try {
        const b = buildWorldObject(def, epochList.indexOf('fantasy') >= 0 ? 'fantasy' : epochList[0] as string, undefined);
        if (b.form === 'folded' || b.form === 'standee') {
          const across = b.form === 'standee' ? Math.max(def.size.w, def.size.d || 0) : def.size.w;
          const off = (a: number, t: number) => Math.abs(a - t) > t * 0.45 + 0.35;
          if (off(b.bounds.w, across) || off(b.bounds.h, def.size.h)) add('info', p + '.size', 'the art is ' + b.bounds.w + ' × ' + b.bounds.h + ' but the size is ' + across + ' × ' + def.size.h + ' (bricks)');
        }
      } catch (err) {
        add('error', p + '.source', 'generator failed: ' + String((err as Error).message || err));
      }
    }
    if (production) {
      for (const cell of worldObjectArtMatrix(def, epochList)) {
        if (cell.hidden) continue;
        if (cell.sourceType === 'none') add('error', p + '.epochs.' + cell.epoch, 'no art for ' + cell.epoch + ' / ' + cell.state);
      }
    }
  });
  return finish();

  function finish(): { valid: boolean; errors: string[]; warnings: string[]; issues: WorldObjectIssue[] } {
    function fmt(i: WorldObjectIssue): string {
      return (i.path ? i.path + ': ' : '') + i.message;
    }
    const errors = issues.filter((i) => i.severity === 'error').map(fmt);
    const warnings = issues.filter((i) => i.severity === 'warning').map(fmt);
    return { valid: errors.length === 0, errors, warnings, issues };
  }
}

// ---------------------------------------------------------------------------------------------
// AI prompts (Gemini, the attached key) — results are drafts that go through import
// ---------------------------------------------------------------------------------------------

/** Art direction per epoch (what the props are made of). */
export function worldObjectEpochGuide(epochId: string): string {
  if (epochId === 'stone_age') return 'Dawn of Obsidian (stone age): primal and hand-made — rough wood, hide, bone, flint, woven reeds, rope lashings, ochre paint, chunky stones.';
  if (epochId === 'sci_fi') return 'Singularity Horizon (retro-future): painted metal panels, rivets, cables, worn hazard paint and soft cyan glow strips — friendly, chunky, toy-like tech.';
  return 'Age of Aether (storybook fantasy): carved timber, iron bands, brass fittings, stonework, warm lanterns and glowing runes.';
}

export const WORLD_OBJECT_PROMPT_VERSION = 1;

/**
 * The image prompt for one object in one epoch / state. `ctx`: { epoch, epochName?, biome?,
 * state?, notes?, monument? (monuments.json record), reference? (a mock-up image is attached) }.
 */
export function worldObjectPrompt(def: Loose, ctx: Loose): string {
  const c: Loose = ctx || {};
  const d: Loose = def || {};
  const epoch = String(c.epoch || 'fantasy');
  const r = resolveWorldObject(d, epoch, c.state);
  const size = r.size;
  const lines: string[] = [];
  lines.push('Create ONE game prop illustration: "' + r.label + '" (' + String(d.category || 'object') + ') for a cozy 2.5D papercraft adventure game in a die-cut cardboard papercraft style.');
  if (d.description) lines.push('What it is: ' + String(d.description));
  lines.push(
    'Style: a die-cut, hand-painted CARDBOARD standee — chunky, cute and a little cartoony; 2–3 flat paint tones per material with soft print shading; a bold dark ink outline around the whole silhouette and a few ink detail lines; subtle paper grain. ' +
      'Front view (straight on, no perspective), with the base of the object resting on the bottom edge of the picture. One object only, centred, with a generous empty margin.'
  );
  lines.push('Background: a plain, flat, solid pure WHITE (#FFFFFF) background only — never a checkerboard, gradient, floor, scenery or shadow. No text, no labels, no frame.');
  lines.push('Proportions: about ' + size.w + ' wide × ' + size.h + ' tall (and ' + size.d + ' deep) in game units, where a person is 2.4 tall.');
  lines.push('Epoch: ' + worldObjectEpochGuide(epoch));
  if (c.biome) lines.push('Biome: ' + String(c.biomeName || c.biome) + '.');
  const pal = r.palette || {};
  const colours = Object.keys(pal).filter((k) => isHexColor(pal[k])).map((k) => k + ' ' + pal[k]);
  if (colours.length) lines.push('Palette: ' + colours.join(', ') + '.');
  const states = worldObjectStates(d);
  if (states.length > 1 || r.stateId !== 'default') lines.push('State: ' + String(r.state.label || r.stateId) + (r.state.when && r.state.when.flags ? ' (shown while ' + r.state.when.flags.join(', ') + ')' : '') + '.');
  const m: Loose = c.monument;
  if (m && typeof m === 'object') {
    const skin = m.epochSkins && m.epochSkins[epoch];
    lines.push('This is ' + (d.monument && d.monument.role === 'support' ? 'a detail of' : 'the centrepiece of') + ' the monument "' + String(m.displayName || m.name || m.id) + '"' + (m.subtitle ? ' — ' + String(m.subtitle) : '') + '.');
    if (skin) {
      lines.push('Theme in this epoch: ' + String(skin.propTheme || '').replace(/_/g, ' ') + '. ' + String(skin.loreText || ''));
      if (skin.paletteHex || skin.accentHex) lines.push('Monument colours: main ' + String(skin.paletteHex || '') + ', accent ' + String(skin.accentHex || '') + '.');
    }
    const want: string[] = d.monument && Array.isArray(d.monument.scenarioIds) ? d.monument.scenarioIds : [];
    const scenes = (Array.isArray(m.scenarios) ? m.scenarios : []).filter((s: Loose) => !want.length || want.indexOf(s.id) >= 0).slice(0, 3);
    if (scenes.length) lines.push('Scenes it appears in: ' + scenes.map((s: Loose) => String(s.title) + ' — ' + String(s.description)).join(' | '));
  }
  if (c.reference) lines.push('Image 1 is a rough 3D mock-up of the layout and proportions: keep its silhouette, parts and proportions, but paint it properly in the style above.');
  if (c.notes) lines.push('Notes from the designer: ' + String(c.notes));
  return lines.join('\n');
}

/** Text prompt: describe a monument object as JSON (label, category, size, states, epoch labels). */
export function worldObjectDescribePrompt(monument: Loose, key: string, hint: string): string {
  const m: Loose = monument || {};
  return [
    'You help design props for a 2.5D papercraft adventure game. Describe the monument object "' + String(key) + '"' + (hint ? ' (' + hint + ')' : '') + ' of the monument below as JSON.',
    'Return ONLY a JSON object: { "label": string, "category": one of ' + worldObjectCategories().join('|') + ', "description": string (one sentence), ' +
      '"size": { "w": number, "d": number, "h": number } in bricks where a person is 2.4 tall, ' +
      '"states": [ { "id": snake_case, "label": string } ] (the visual states the scenarios need; at least one), ' +
      '"epochs": { "stone_age": { "label": string }, "fantasy": { "label": string }, "sci_fi": { "label": string } } }.',
    'Monument: ' + JSON.stringify({ id: m.id, displayName: m.displayName, subtitle: m.subtitle, biomeId: m.biomeId, epochSkins: m.epochSkins, scenarios: (m.scenarios || []).map((s: Loose) => ({ id: s.id, title: s.title, description: s.description })) }),
  ].join('\n');
}

/** Applies a describe-prompt JSON answer to a draft definition (only known, well-formed fields). */
export function applyWorldObjectDescription(def: Loose, answer: Loose): Loose {
  const out: Loose = JSON.parse(JSON.stringify(def || {}));
  const a: Loose = answer || {};
  if (typeof a.label === 'string' && a.label.trim()) out.label = a.label.trim().slice(0, 80);
  if (worldObjectCategories().indexOf(a.category) >= 0) out.category = a.category;
  if (typeof a.description === 'string') out.description = a.description.trim().slice(0, 400);
  if (a.size && typeof a.size === 'object') {
    const sz: Loose = Object.assign({}, out.size || {});
    for (const k of ['w', 'd', 'h']) if (typeof a.size[k] === 'number' && a.size[k] > 0 && a.size[k] <= 40) sz[k] = Math.round(a.size[k] * 10) / 10;
    out.size = sz;
  }
  if (Array.isArray(a.states)) {
    const seen: Record<string, boolean> = {};
    const states: Loose[] = [];
    for (const s of a.states) {
      if (!s || typeof s.id !== 'string') continue;
      const id = s.id.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
      if (!id || seen[id]) continue;
      seen[id] = true;
      states.push({ id, label: typeof s.label === 'string' ? s.label.slice(0, 60) : id });
    }
    if (states.length) out.states = states;
  }
  if (a.epochs && typeof a.epochs === 'object') {
    const eps: Loose = Object.assign({}, out.epochs || {});
    for (const ep of worldObjectEpochs()) {
      const v = a.epochs[ep];
      if (v && typeof v.label === 'string') eps[ep] = Object.assign({ mode: 'look' }, eps[ep] || {}, { label: v.label.slice(0, 60) });
    }
    out.epochs = eps;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Browser shipping
// ---------------------------------------------------------------------------------------------

export const WORLD_OBJECT_FUNCTIONS = [
  worldObjectCategories, worldObjectScopes, worldObjectLinkCatalogues, worldObjectEpochs, worldObjectMaterials, worldObjectGlow,
  worldObjectPalette, worldObjectCardPalette, worldObjectStates, resolveWorldObject, buildWorldObject, woEmissionLights,
  woBox, woLathe, woLatheX, woRotateX, woRotateZ, woRotateY, woTranslate, woFaceToward, woDecal, woOnFace, woStroke, woFaceLines, woFaceExtent,
  woPart, woFolded, woRect, woEllipse, woRoundRect, woRibbon, woSag, woFlame, woStandee,
  worldObjectGenerators, worldObjectGenerator, worldObjectGeneratorDefaults, runWorldObjectGenerator, woWearChips,
  woGenCrate, woGenBarrel, woEllipse3, woGenChest, woCarve, woMoss, woGenStone, woGableRoof, woGenWell, woGenTent, woEllipse3Face,
  woGenLog, woGenRuin, woGenHouse, woGenPier, woGenAnvil, woGenFountain, woGenFurniture, woGenTower, woGenMechanism, woGenVent,
  woCard, woBakeOnly, woFlamesFx, woLean, woRotateParts, woGenFence, woGenSignpost, woGenLantern, woGenCampfire, woGenShip, woGenScarecrow, woGenBigTree,
  woGenWaterfall, woRand, woFxCard, woFxShape, worldObjectFxFrame, worldObjectFxInStill, woFxStep, woFxCascade, woFxSplash, woFxPool, woFxMist, woFxRiver, woFxMotes, woFxFlames, woRigFx, woFxRig, woFxRings, woFxCloud, woFxSmoke, woFxSparks, woFxJets, woFxGlints, woFxLeaves, woFxRibbons, woAnvilFx, woFountainCols, woGenBell, woGenRibbons, woGenDigSpot, woGenAlcove, woGenStatue, woGenBridge, woGenCluster,
  worldObjectGuess, newWorldObjectFor, worldObjectArtPath, worldObjectArtMatrix, validateWorldObjects,
  worldObjectEpochGuide, worldObjectPrompt, worldObjectDescribePrompt, applyWorldObjectDescription,
] as const;

export function worldObjectsSource(): string {
  return WORLD_OBJECT_FUNCTIONS.map((f) => f.toString()).join('\n\n') + '\n\nvar WORLD_OBJECT_PROMPT_VERSION = ' + WORLD_OBJECT_PROMPT_VERSION + ';';
}
