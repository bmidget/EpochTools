import {
  type Mask,
  type Point,
  type RgbaImage,
  createImage,
  createMask,
  distanceFromSeeds,
  forEachCovered,
  labelComponents,
  resizeImage,
} from './raster.ts';

/**
 * Background removal for "static" character art.
 *
 * Handles three kinds of backgrounds:
 *  - real alpha transparency (PNG/WebP exports)
 *  - a flat solid colour
 *  - a *painted* two-tone checkerboard (AI-generated sheets fake transparency
 *    by baking the checker pattern into a JPEG)
 *
 * and an optional white "sticker" border around the art, which is
 * indistinguishable from the light checker squares by colour alone and is
 * therefore measured and rebuilt geometrically.
 */

export type Rgb = [number, number, number];

export type BackgroundMode = 'auto' | 'alpha' | 'solid' | 'checker';
export type HoleFillMode = 'auto' | 'all' | 'off';
export type StickerMode = 'auto' | 'rebuild' | 'remove' | 'off';

/**
 * Manual touch-ups applied on top of the automatic result:
 *  - `erase` / `restore`: brush strokes (polyline + radius)
 *  - `eraseLasso` / `restoreLasso`: polygons
 *  - `eraseIsland`: removes the whole connected blob under `point` (captions, residue)
 *  - `paint`: brush strokes in a colour (fixes small art defects; painted pixels become opaque).
 *    Edits belong to the import recipe, so painting survives every re-cut and can be undone.
 */
export type BackgroundEdit =
  | { type: 'erase' | 'restore'; radius: number; points: Point[] }
  | { type: 'paint'; radius: number; points: Point[]; color: Rgb }
  | { type: 'eraseLasso' | 'restoreLasso'; polygon: Point[] }
  | { type: 'eraseIsland'; point: Point };

export interface BackgroundSettings {
  mode: BackgroundMode;
  /** Colour distance (RGB euclidean) treated as background. null = auto from border noise. */
  tolerance: number | null;
  fillHoles: HoleFillMode;
  /** Minimum enclosed-hole area (px) considered background. null = auto (≈ half a checker cell). */
  minHoleArea: number | null;
  /** Remove foreground islands smaller than this many px. null = auto. */
  despeckle: number | null;
  /** Remove hairline artifacts (e.g. JPEG checker seams) no thicker than this (px). */
  removeHairlines: number;
  sticker: StickerMode;
  /** Sticker border width in px when rebuilding. null = measured. */
  stickerWidth: number | null;
  /** Grow (+) or shrink (-) the silhouette before feathering (px). */
  edgeShift: number;
  /** Edge softness in px (1 = hard, 2 = smooth anti-aliased). */
  feather: number;
  /** Replace edge colours with nearby interior colours to kill background halos. */
  decontaminate: boolean;
  /**
   * Peel leftover near-white pixels (paper / mannequin / generator white) off the edges of the art,
   * this many px deep, including white specks lining holes (e.g. the face opening of a hair drawing).
   * 0 = off. Interior whites (eyes, highlights) that don't touch the outside are kept.
   */
  whiteFringe: number;
  /** Optional explicit background colours (eyedropper). */
  palette: Rgb[] | null;
  /** Manual erase / restore touch-ups (applied last). */
  edits: BackgroundEdit[];
}

export const DEFAULT_BACKGROUND_SETTINGS: BackgroundSettings = {
  mode: 'auto',
  tolerance: null,
  fillHoles: 'auto',
  minHoleArea: null,
  despeckle: null,
  removeHairlines: 1.5,
  sticker: 'auto',
  stickerWidth: null,
  edgeShift: 0,
  feather: 1.5,
  decontaminate: true,
  whiteFringe: 0,
  palette: null,
  edits: [],
};

export interface BackgroundAnalysis {
  width: number;
  height: number;
  detectedMode: 'alpha' | 'solid' | 'checker';
  /** Background colour(s) sampled from the border. */
  palette: Rgb[];
  /** Share of border pixels that match the palette (low = art touches edges / busy bg). */
  borderMatch: number;
  /** Estimated checker cell size in px (checker mode). */
  checkerCell: number | null;
  /** Border noise based tolerance suggestion. */
  suggestedTolerance: number;
  transparentShare: number;
}

export interface BackgroundStats {
  mode: 'alpha' | 'solid' | 'checker';
  tolerance: number;
  foregroundShare: number;
  holesFilled: number;
  holesKept: number;
  specksRemoved: number;
  hairlinesRemoved: number;
  whiteRemoved?: number;
  stickerDetected: boolean;
  stickerWidth: number;
  stickerColor: Rgb | null;
  /** Share of sticker-coloured pixels at distance 1..N from the ink core (debug/UI). */
  stickerProfile: number[];
  editsApplied: number;
  warnings: string[];
}

export interface BackgroundResult {
  /** Final soft alpha (0..255) */
  mask: Mask;
  /**
   * Binary art core before sticker growth / edge shift (255 = art). Islands are
   * found on the core so touching sticker borders never merge separate parts.
   */
  core: Mask;
  /** Source colours (decontaminated) with `mask` as alpha */
  cutout: RgbaImage;
  analysis: BackgroundAnalysis;
  settings: BackgroundSettings;
  stats: BackgroundStats;
}

// ---------------------------------------------------------------------------

function colorDist(r: number, g: number, b: number, c: Rgb): number {
  const dr = r - c[0];
  const dg = g - c[1];
  const db = b - c[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/** Distance from colour to the RGB segment a→b (covers blended pixels at checker seams). */
function segmentDist(r: number, g: number, b: number, a: Rgb, c: Rgb): number {
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const len2 = vx * vx + vy * vy + vz * vz;
  let t = len2 > 0 ? ((r - a[0]) * vx + (g - a[1]) * vy + (b - a[2]) * vz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = a[0] + vx * t;
  const py = a[1] + vy * t;
  const pz = a[2] + vz * t;
  return Math.sqrt((r - px) ** 2 + (g - py) ** 2 + (b - pz) ** 2);
}

function borderIndices(w: number, h: number, band: number): number[] {
  const out: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < band || y < band || x >= w - band || y >= h - band) out.push(y * w + x);
    }
  }
  return out;
}

/**
 * Per-pixel checker tone: 0 = matches palette[0], 1 = matches palette[1], -1 = neither.
 */
export function buildToneMap(img: RgbaImage, palette: Rgb[], tight: number): Int8Array {
  const n = img.width * img.height;
  const tones = new Int8Array(n).fill(-1);
  if (palette.length < 2) return tones;
  const [a, b] = palette as [Rgb, Rgb];
  const t2 = tight * tight;
  const d = img.data;
  for (let i = 0; i < n; i++) {
    const r = d[i * 4]!;
    const g = d[i * 4 + 1]!;
    const bl = d[i * 4 + 2]!;
    const da = (r - a[0]) ** 2 + (g - a[1]) ** 2 + (bl - a[2]) ** 2;
    const db = (r - b[0]) ** 2 + (g - b[1]) ** 2 + (bl - b[2]) ** 2;
    if (da <= db && da <= t2) tones[i] = 0;
    else if (db < da && db <= t2) tones[i] = 1;
  }
  return tones;
}

/**
 * Estimates the checker cell size with a tone autocorrelation over the border
 * band: at the true period p, tones at +p are opposite and at +2p identical.
 */
function estimateCheckerCell(img: RgbaImage, palette: Rgb[]): number | null {
  if (palette.length < 2) return null;
  const tight = Math.max(10, colorDist(palette[0]![0], palette[0]![1], palette[0]![2], palette[1]!) * 0.4);
  const tones = buildToneMap(img, palette, tight);
  const w = img.width;
  const h = img.height;
  const band = Math.max(3, Math.round(Math.min(w, h) * 0.015));
  const rows: number[] = [];
  for (let y = 0; y < band; y++) rows.push(y, h - 1 - y);
  const cols: number[] = [];
  for (let x = 0; x < band; x++) cols.push(x, w - 1 - x);
  let best = 0;
  const scores: number[] = [];
  for (let p = 3; p <= 64; p++) {
    let same1 = 0;
    let tot1 = 0;
    let same2 = 0;
    let tot2 = 0;
    const acc = (i: number, j1: number, j2: number) => {
      const t = tones[i]!;
      if (t < 0) return;
      const t1 = tones[j1]!;
      if (t1 >= 0) {
        tot1++;
        if (t1 === t) same1++;
      }
      const t2 = tones[j2]!;
      if (t2 >= 0) {
        tot2++;
        if (t2 === t) same2++;
      }
    };
    for (const y of rows) for (let x = 0; x + 2 * p < w; x++) acc(y * w + x, y * w + x + p, y * w + x + 2 * p);
    for (const x of cols) for (let y = 0; y + 2 * p < h; y++) acc(y * w + x, (y + p) * w + x, (y + 2 * p) * w + x);
    const score = tot1 > 50 && tot2 > 50 ? same2 / tot2 - same1 / tot1 : 0;
    scores[p] = score;
    if (score > best) best = score;
  }
  if (best < 0.3) return null;
  for (let p = 3; p <= 64; p++) if ((scores[p] ?? 0) >= best * 0.85) return p;
  return null;
}

/** Inspects the image border to figure out what kind of background we have. */
export function analyzeBackground(img: RgbaImage): BackgroundAnalysis {
  const { width: w, height: h, data } = img;
  let transparent = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i]! < 250) transparent++;
  const transparentShare = transparent / (w * h);

  const band = Math.max(3, Math.round(Math.min(w, h) * 0.015));
  const idx = borderIndices(w, h, band);

  if (transparentShare > 0.01) {
    return {
      width: w,
      height: h,
      detectedMode: 'alpha',
      palette: [],
      borderMatch: 1,
      checkerCell: null,
      suggestedTolerance: 0,
      transparentShare,
    };
  }

  // 2-means clustering of border colours, seeded by luminance extremes
  const lumOf = (i: number) => (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!) / 3;
  const sorted = [...idx].sort((a, b) => lumOf(a) - lumOf(b));
  const pick = (q: number): Rgb => {
    const i = sorted[Math.floor(q * (sorted.length - 1))]!;
    return [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!];
  };
  let c1: Rgb = pick(0.15);
  let c2: Rgb = pick(0.85);
  let n1 = 0;
  let n2 = 0;
  for (let iter = 0; iter < 10; iter++) {
    let s1r = 0, s1g = 0, s1b = 0, s2r = 0, s2g = 0, s2b = 0;
    n1 = 0;
    n2 = 0;
    for (const i of idx) {
      const r = data[i * 4]!;
      const g = data[i * 4 + 1]!;
      const b = data[i * 4 + 2]!;
      const d1 = colorDist(r, g, b, c1);
      const d2 = colorDist(r, g, b, c2);
      // outlier rejection (art touching the border)
      if (Math.min(d1, d2) > 60 && iter > 1) continue;
      if (d1 <= d2) {
        s1r += r; s1g += g; s1b += b; n1++;
      } else {
        s2r += r; s2g += g; s2b += b; n2++;
      }
    }
    if (n1) c1 = [s1r / n1, s1g / n1, s1b / n1];
    if (n2) c2 = [s2r / n2, s2g / n2, s2b / n2];
  }
  const total = Math.max(1, n1 + n2);
  const separation = colorDist(c1[0], c1[1], c1[2], c2);
  const isChecker = separation > 14 && Math.min(n1, n2) / total > 0.15;

  let palette: Rgb[];
  if (isChecker) {
    palette = [c1, c2].map((c) => c.map((v) => Math.round(v)) as Rgb);
  } else {
    // solid: use the dominant cluster (or the merged mean when they are close)
    const merged: Rgb =
      separation <= 14
        ? [
            (c1[0] * n1 + c2[0] * n2) / total,
            (c1[1] * n1 + c2[1] * n2) / total,
            (c1[2] * n1 + c2[2] * n2) / total,
          ]
        : n1 >= n2
          ? c1
          : c2;
    palette = [merged.map((v) => Math.round(v)) as Rgb];
  }

  // Border noise → tolerance suggestion & match share
  const dists: number[] = [];
  for (const i of idx) {
    const r = data[i * 4]!;
    const g = data[i * 4 + 1]!;
    const b = data[i * 4 + 2]!;
    dists.push(
      palette.length === 2 ? segmentDist(r, g, b, palette[0]!, palette[1]!) : colorDist(r, g, b, palette[0]!)
    );
  }
  dists.sort((a, b) => a - b);
  const p90 = dists[Math.floor(dists.length * 0.9)] ?? 0;
  const suggestedTolerance = Math.round(Math.max(16, Math.min(60, p90 * 2.2 + 10)));
  const borderMatch = dists.filter((d) => d <= suggestedTolerance).length / Math.max(1, dists.length);

  return {
    width: w,
    height: h,
    detectedMode: isChecker ? 'checker' : 'solid',
    palette,
    borderMatch,
    checkerCell: isChecker ? estimateCheckerCell(img, palette) : null,
    suggestedTolerance,
    transparentShare,
  };
}

// ---------------------------------------------------------------------------

/**
 * Fills `target` pixels by peeling inward from `known` pixels, each new pixel
 * taking the average colour of its already-known 8-neighbours (onion-peel
 * diffusion inpainting). Mutates `img` RGB; alpha untouched.
 */
export function onionFill(
  img: RgbaImage,
  known: Uint8Array,
  target: Uint8Array,
  maxRings = Infinity
): void {
  const { width: w, height: h, data } = img;
  const state = new Uint8Array(known); // 1 = known
  let frontier: number[] = [];
  for (let i = 0; i < target.length; i++) {
    if (!target[i] || state[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    let touching = false;
    for (let dy = -1; dy <= 1 && !touching; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        if (state[ny * w + nx]) {
          touching = true;
          break;
        }
      }
    }
    if (touching) frontier.push(i);
  }
  let ring = 0;
  const queued = new Uint8Array(target.length);
  for (const i of frontier) queued[i] = 1;
  while (frontier.length > 0 && ring < maxRings) {
    const colors: number[] = [];
    for (const i of frontier) {
      const x = i % w;
      const y = (i - x) / w;
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (!state[j]) continue;
          const wt = dx === 0 || dy === 0 ? 2 : 1;
          r += data[j * 4]! * wt;
          g += data[j * 4 + 1]! * wt;
          b += data[j * 4 + 2]! * wt;
          n += wt;
        }
      }
      colors.push(n ? r / n : 0, n ? g / n : 0, n ? b / n : 0);
    }
    const next: number[] = [];
    frontier.forEach((i, k) => {
      data[i * 4] = Math.round(colors[k * 3]!);
      data[i * 4 + 1] = Math.round(colors[k * 3 + 1]!);
      data[i * 4 + 2] = Math.round(colors[k * 3 + 2]!);
      state[i] = 1;
    });
    for (const i of frontier) {
      const x = i % w;
      const y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (target[j] && !state[j] && !queued[j]) {
            queued[j] = 1;
            next.push(j);
          }
        }
      }
    }
    frontier = next;
    ring++;
  }
}

// ---------------------------------------------------------------------------

/**
 * True if any pixel of the component (label `lab` within `bounds`) has every
 * pixel within `radius` also set, i.e. the component is thicker than `radius`.
 * Exits on the first interior pixel, so large blobs are cheap.
 */
function componentThickerThan(
  labels: Int32Array,
  w: number,
  h: number,
  lab: number,
  bounds: { x: number; y: number; width: number; height: number },
  radius: number
): boolean {
  const r = Math.ceil(radius);
  const offsets: number[] = [];
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy <= radius * radius) offsets.push(dy * w + dx);
    }
  }
  const x0 = Math.max(r, bounds.x);
  const y0 = Math.max(r, bounds.y);
  const x1 = Math.min(w - 1 - r, bounds.x + bounds.width - 1);
  const y1 = Math.min(h - 1 - r, bounds.y + bounds.height - 1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      if (labels[i] !== lab) continue;
      let all = true;
      for (const o of offsets) {
        if (labels[i + o] !== lab) {
          all = false;
          break;
        }
      }
      if (all) return true;
    }
  }
  return false;
}

/**
 * Removes connected components of `on` (in place) that are smaller than
 * `minArea` px or never thicker than `maxThinDepth` px. Returns counts.
 */
export function dropComponents(
  on: Uint8Array,
  w: number,
  h: number,
  minArea: number,
  maxThinDepth: number
): { small: number; thin: number } {
  const n = w * h;
  const comps = labelComponents(w, h, on, 8);
  const remove = new Uint8Array(comps.components.length + 1);
  let small = 0;
  let thin = 0;
  for (const c of comps.components) {
    if (c.area < minArea) {
      remove[c.label] = 1;
      small++;
    } else if (
      maxThinDepth > 0 &&
      !componentThickerThan(comps.labels, w, h, c.label, c.bounds, maxThinDepth)
    ) {
      remove[c.label] = 1;
      thin++;
    }
  }
  if (small + thin > 0) for (let i = 0; i < n; i++) if (remove[comps.labels[i]!]) on[i] = 0;
  return { small, thin };
}

/** 4-connected flood from the image border through `passable` pixels. */
function floodFromBorder(w: number, h: number, passable: Uint8Array): Uint8Array {
  const n = w * h;
  const out = new Uint8Array(n);
  const q = new Int32Array(n);
  let tail = 0;
  const seed = (i: number) => {
    if (!out[i] && passable[i]) {
      out[i] = 1;
      q[tail++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  let head = 0;
  while (head < tail) {
    const i = q[head++]!;
    const x = i % w;
    let j: number;
    if (x > 0 && !out[(j = i - 1)] && passable[j]) { out[j] = 1; q[tail++] = j; }
    if (x < w - 1 && !out[(j = i + 1)] && passable[j]) { out[j] = 1; q[tail++] = j; }
    if (i >= w && !out[(j = i - w)] && passable[j]) { out[j] = 1; q[tail++] = j; }
    if (i < n - w && !out[(j = i + w)] && passable[j]) { out[j] = 1; q[tail++] = j; }
  }
  return out;
}

function resolveSettings(partial?: Partial<BackgroundSettings>): BackgroundSettings {
  return { ...DEFAULT_BACKGROUND_SETTINGS, ...(partial ?? {}) };
}

// --- Stage A: classify, flood, holes -----------------------------------------

interface StageA {
  key: string;
  mode: 'alpha' | 'solid' | 'checker';
  palette: Rgb[];
  tolerance: number;
  tones: Int8Array;
  isBg: Uint8Array;
  holesFilled: number;
  holesKept: number;
  warnings: string[];
}

function stageAKey(s: BackgroundSettings): string {
  return JSON.stringify([s.mode, s.palette, s.tolerance, s.fillHoles, s.minHoleArea]);
}

function runStageA(img: RgbaImage, analysis: BackgroundAnalysis, settings: BackgroundSettings): StageA {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const warnings: string[] = [];
  let mode: 'alpha' | 'solid' | 'checker' = settings.mode === 'auto' ? analysis.detectedMode : settings.mode;
  let palette: Rgb[] = settings.palette && settings.palette.length > 0 ? settings.palette : analysis.palette;
  if (mode === 'checker' && palette.length < 2) {
    warnings.push('Checker mode needs two background colours; only one was found, so solid mode was used.');
    mode = 'solid';
  }
  if (mode === 'solid' && palette.length > 1) palette = [palette[0]!];
  if (mode !== 'alpha' && palette.length === 0) palette = [[255, 255, 255]];
  const tolerance = settings.tolerance ?? analysis.suggestedTolerance;
  const tones =
    mode === 'checker' ? buildToneMap(img, palette, Math.max(8, tolerance * 0.7)) : new Int8Array(n).fill(-1);

  // Background-like pixels
  const bgLike = new Uint8Array(n);
  if (mode === 'alpha') {
    for (let i = 0; i < n; i++) bgLike[i] = data[i * 4 + 3]! < 128 ? 1 : 0;
  } else if (palette.length >= 2) {
    const a = palette[0]!;
    const c = palette[1]!;
    for (let i = 0; i < n; i++) {
      bgLike[i] = segmentDist(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!, a, c) <= tolerance ? 1 : 0;
    }
  } else {
    const c = palette[0]!;
    const t2 = tolerance * tolerance;
    for (let i = 0; i < n; i++) {
      const dr = data[i * 4]! - c[0];
      const dg = data[i * 4 + 1]! - c[1];
      const db = data[i * 4 + 2]! - c[2];
      bgLike[i] = dr * dr + dg * dg + db * db <= t2 ? 1 : 0;
    }
  }

  const bgConnected = floodFromBorder(w, h, bgLike);
  const isBg = new Uint8Array(bgConnected);

  // Enclosed holes
  const cell = analysis.checkerCell ?? 12;
  const minHoleArea = settings.minHoleArea ?? Math.max(24, Math.round(cell * cell * 0.6));
  let holesFilled = 0;
  let holesKept = 0;
  if (settings.fillHoles !== 'off') {
    const holeOn = new Uint8Array(n);
    for (let i = 0; i < n; i++) holeOn[i] = bgLike[i] && !bgConnected[i] ? 1 : 0;
    const holes = labelComponents(w, h, holeOn, 4);

    // Checker structure evidence: at the checker period p, tones one period
    // apart flip and two periods apart match. Painted checkers are not uniform
    // across an image (cell size drifts), so the period is searched per hole.
    const checkerScore = (lab: number, b: { x: number; y: number; width: number; height: number }): number => {
      let best = 0;
      const maxP = Math.min(48, Math.floor(Math.max(b.width, b.height) / 2));
      for (let p = 3; p <= maxP; p++) {
        let same1 = 0;
        let tot1 = 0;
        let same2 = 0;
        let tot2 = 0;
        for (let y = b.y; y < b.y + b.height; y++) {
          for (let x = b.x; x < b.x + b.width; x++) {
            const i = y * w + x;
            if (holes.labels[i] !== lab) continue;
            const t = tones[i]!;
            if (t < 0) continue;
            // horizontal
            if (x + p < w) {
              const j = i + p;
              if (holes.labels[j] === lab && tones[j]! >= 0) { tot1++; if (tones[j] === t) same1++; }
            }
            if (x + 2 * p < w) {
              const j = i + 2 * p;
              if (holes.labels[j] === lab && tones[j]! >= 0) { tot2++; if (tones[j] === t) same2++; }
            }
            // vertical
            if (y + p < h) {
              const j = i + p * w;
              if (holes.labels[j] === lab && tones[j]! >= 0) { tot1++; if (tones[j] === t) same1++; }
            }
            if (y + 2 * p < h) {
              const j = i + 2 * p * w;
              if (holes.labels[j] === lab && tones[j]! >= 0) { tot2++; if (tones[j] === t) same2++; }
            }
          }
        }
        if (tot1 < 24 || tot2 < 24) continue;
        const score = same2 / tot2 - same1 / tot1;
        if (score > best) best = score;
      }
      return best;
    };

    for (const comp of holes.components) {
      let accept = comp.area >= minHoleArea;
      if (accept && settings.fillHoles === 'auto') {
        if (mode === 'checker') {
          // A genuine see-through hole shows the checker *pattern* (tones flip every
          // cell); shaded grey/white art (a white shell, a steel plate) does not.
          accept = checkerScore(comp.label, comp.bounds) >= 0.3;
        } else if (mode === 'solid') {
          accept = comp.area >= minHoleArea * 2;
        }
      }
      if (accept) {
        holesFilled++;
        const b = comp.bounds;
        for (let y = b.y; y < b.y + b.height; y++) {
          for (let x = b.x; x < b.x + b.width; x++) {
            const i = y * w + x;
            if (holes.labels[i] === comp.label) isBg[i] = 1;
          }
        }
      } else if (comp.area >= minHoleArea) {
        holesKept++;
      }
    }
  }
  return { key: '', mode, palette, tolerance, tones, isBg, holesFilled, holesKept, warnings };
}

// --- Stage B: sticker + cleanup -------------------------------------------------

/** Painted colour, premultiplied by its coverage. */
interface PaintLayer {
  cov: Float32Array;
  rgb: Float32Array;
}

interface StageB {
  key: string;
  core: Uint8Array;
  force: Uint8Array | null;
  coverage: Float32Array | null;
  paint: PaintLayer | null;
  editsApplied: number;
  stickerDetected: boolean;
  stickerWidth: number;
  stickerColor: Rgb | null;
  stickerLike: Uint8Array | null;
  stickerProfile: number[];
  specksRemoved: number;
  hairlinesRemoved: number;
  whiteRemoved: number;
}

function stageBKey(s: BackgroundSettings): string {
  return JSON.stringify([s.sticker, s.stickerWidth, s.despeckle, s.removeHairlines, s.whiteFringe ?? 0, s.edits ?? []]);
}

/** Near-white: light and unsaturated (paper, a white mannequin, generator background). */
export function isNearWhite(r: number, g: number, b: number): boolean {
  const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
  const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
  return mn >= 200 && mx - mn <= 36;
}

/**
 * Peels a white die-cut ("sticker") border off finished RGBA art (an item sprite): near-white
 * pixels touching transparency are made transparent, up to `depth` rings. Returns pixels removed.
 */
export function peelWhiteBorder(img: RgbaImage, depth = 8): number {
  const n = img.width * img.height;
  const core = new Uint8Array(n);
  for (let i = 0; i < n; i++) core[i] = img.data[i * 4 + 3]! >= 16 ? 1 : 0;
  // faint, light fringe pixels of the border's own anti-aliasing go first
  for (let i = 0; i < n; i++) {
    const a = img.data[i * 4 + 3]!;
    if (core[i] && a < 200 && Math.min(img.data[i * 4]!, img.data[i * 4 + 1]!, img.data[i * 4 + 2]!) >= 170) core[i] = 0;
  }
  const removed = peelWhiteFringe(core, img, depth);
  let cleared = 0;
  for (let i = 0; i < n; i++) {
    if (!core[i] && img.data[i * 4 + 3]! > 0) {
      img.data[i * 4 + 3] = 0;
      cleared++;
    }
  }
  return Math.max(removed, cleared);
}

/**
 * Removes near-white pixels of the art core that touch the outside (or a hole), `depth` passes
 * deep (each pass peels one ring). Returns the number of pixels removed.
 */
export function peelWhiteFringe(core: Uint8Array, img: RgbaImage, depth: number): number {
  const { width: w, height: h, data } = img;
  let removed = 0;
  const passes = Math.max(0, Math.min(12, Math.round(depth)));
  for (let pass = 0; pass < passes; pass++) {
    const kill: number[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!core[i] || !isNearWhite(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!)) continue;
        let edge = false;
        for (let dy = -1; dy <= 1 && !edge; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h || !core[yy * w + xx]) {
              edge = true;
              break;
            }
          }
        }
        if (edge) kill.push(i);
      }
    }
    if (!kill.length) break;
    for (const i of kill) core[i] = 0;
    removed += kill.length;
  }
  return removed;
}

/**
 * Applies manual edits to the art core. Returns the per-pixel hard overrides
 * for the final mask (0 = none, 1 = force transparent, 2 = force opaque) and a
 * soft coverage used to anti-alias brushed edges.
 */
function applyEdits(
  core: Uint8Array,
  w: number,
  h: number,
  edits: BackgroundEdit[]
): { force: Uint8Array; coverage: Float32Array; applied: number; paint: PaintLayer | null } {
  const n = w * h;
  const force = new Uint8Array(n);
  const coverage = new Float32Array(n);
  let paint: PaintLayer | null = null;
  let applied = 0;
  for (const e of edits) {
    if (e.type === 'paint') {
      const pt = (paint ||= { cov: new Float32Array(n), rgb: new Float32Array(n * 3) });
      forEachCovered(w, h, { points: e.points, radius: e.radius }, (i, cov) => {
        if (cov >= 0.5) core[i] = 1;
        force[i] = 2;
        coverage[i] = Math.max(coverage[i]!, cov);
        // premultiplied "over": later strokes paint over earlier ones
        for (let c = 0; c < 3; c++) pt.rgb[i * 3 + c] = pt.rgb[i * 3 + c]! * (1 - cov) + e.color[c]! * cov;
        pt.cov[i] = pt.cov[i]! * (1 - cov) + cov;
      });
      applied++;
      continue;
    }
    if (e.type === 'eraseIsland') {
      const x = Math.round(e.point.x);
      const y = Math.round(e.point.y);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      // nearest core pixel within a few px of the click
      let start = -1;
      for (let r = 0; r <= 8 && start < 0; r++) {
        for (let dy = -r; dy <= r && start < 0; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            if (core[yy * w + xx]) {
              start = yy * w + xx;
              break;
            }
          }
        }
      }
      if (start < 0) continue;
      const q = [start];
      core[start] = 0;
      force[start] = 1;
      coverage[start] = 1;
      while (q.length) {
        const i = q.pop()!;
        const ix = i % w;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = ix + dx;
            const j = i + dy * w + dx;
            if (xx < 0 || xx >= w || j < 0 || j >= n || !core[j]) continue;
            core[j] = 0;
            force[j] = 1;
            coverage[j] = 1;
            q.push(j);
          }
        }
      }
      applied++;
      continue;
    }
    const erase = e.type === 'erase' || e.type === 'eraseLasso';
    const shape = 'polygon' in e ? { polygon: e.polygon } : { points: e.points, radius: e.radius };
    forEachCovered(w, h, shape, (i, cov) => {
      if (cov >= 0.5) core[i] = erase ? 0 : 1;
      force[i] = erase ? 1 : 2;
      coverage[i] = Math.max(coverage[i]!, cov);
    });
    applied++;
  }
  return { force, coverage, applied, paint };
}

function runStageB(img: RgbaImage, settings: BackgroundSettings, a: StageA): StageB {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const { mode, palette, tones, isBg } = a;
  const despeckle = settings.despeckle ?? Math.max(12, Math.round(n * 0.00003));

  let stickerDetected = false;
  let stickerWidth = 0;
  let stickerProfile: number[] = [];
  let stickerColor: Rgb | null = null;
  let stickerLike: Uint8Array | null = null;
  let core = new Uint8Array(n);
  for (let i = 0; i < n; i++) core[i] = isBg[i] ? 0 : 1;

  if (mode !== 'alpha' && settings.sticker !== 'off') {
    // The sticker is assumed near-white (the only colour that can hide in a light checker).
    stickerColor = [250, 250, 250];
    stickerLike = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const r = data[i * 4]!;
      const g = data[i * 4 + 1]!;
      const b = data[i * 4 + 2]!;
      const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
      const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
      stickerLike[i] = mn >= 228 && mx - mn <= 22 ? 1 : 0;
    }

    // "Extended background" = background reachable through background OR sticker pixels.
    const passable = new Uint8Array(n);
    for (let i = 0; i < n; i++) passable[i] = isBg[i] || stickerLike[i] ? 1 : 0;
    const extBg = floodFromBorder(w, h, passable);
    const stickerCore = new Uint8Array(n);
    for (let i = 0; i < n; i++) stickerCore[i] = extBg[i] || isBg[i] ? 0 : 1;

    // The sticker's outer edge is often a faint grey line; its fragments (and the
    // checker pockets they enclose) survive as small blobs hugging the sticker.
    // Measure against the *big* components only, then drop small grey blobs that
    // sit inside the sticker zone. Far-away or dark blobs (captions) are kept.
    const coreComps = labelComponents(w, h, stickerCore, 8);
    const largest = coreComps.components.reduce((m, c) => Math.max(m, c.area), 0);
    const isBig = new Uint8Array(coreComps.components.length + 1);
    for (const c of coreComps.components) if (c.area >= largest * 0.015) isBig[c.label] = 1;
    const bigOnly = new Uint8Array(n);
    for (let i = 0; i < n; i++) bigOnly[i] = isBig[coreComps.labels[i]!]!;

    // Which pixels are *definitely not* sticker? With a light checker the white
    // squares are ambiguous, so only the dark squares count as evidence.
    const lum = (c: Rgb) => (c[0] + c[1] + c[2]) / 3;
    let lightIdx = -1;
    if (mode === 'checker' && palette.length >= 2) lightIdx = lum(palette[0]!) >= lum(palette[1]!) ? 0 : 1;
    const lp = lightIdx >= 0 ? palette[lightIdx]! : null;
    const lightIsWhite = !!lp && Math.min(...lp) >= 228 && Math.max(...lp) - Math.min(...lp) <= 22;
    const solidIsWhite = mode === 'solid' && palette[0] !== undefined && Math.min(...palette[0]) >= 228;
    const darkIdx = lightIdx === 0 ? 1 : 0;

    const dist = distanceFromSeeds(w, h, bigOnly);
    const maxD = 40;
    const hit = new Float64Array(maxD + 1);
    const tot = new Float64Array(maxD + 1);
    for (let i = 0; i < n; i++) {
      const d = dist[i]!;
      if (d <= 0 || d > maxD) continue;
      const k = Math.round(d);
      tot[k]!++;
      const notSticker = lightIsWhite ? tones[i] === darkIdx : isBg[i] === 1 && stickerLike[i] === 0;
      if (notSticker) hit[k]!++;
    }
    const share = (k: number) => (tot[k]! > 0 ? hit[k]! / tot[k]! : 0);
    let baseline = 0;
    let bn = 0;
    for (let k = 30; k <= maxD; k++) {
      baseline += hit[k]!;
      bn += tot[k]!;
    }
    baseline = bn > 0 ? baseline / bn : 0;
    let measured = 0;
    for (let k = 2; k <= 28; k++) {
      if (share(k) > baseline * 0.5) {
        measured = k - 1;
        break;
      }
    }
    stickerProfile = Array.from({ length: 30 }, (_, k) => Math.round(share(k + 1) * 100) / 100);
    stickerProfile.push(Math.round(baseline * 100) / 100);
    const canDetect = !solidIsWhite && baseline >= 0.2;
    const autoDetected = canDetect && measured >= 2 && (share(2) + share(3)) / 2 < baseline * 0.25;

    // Drop small grey blobs inside the sticker zone (width + outline allowance).
    const zone = Math.max(6, (settings.stickerWidth ?? measured) * 1.6 + 6);
    const compCount = coreComps.components.length + 1;
    const minDist = new Float32Array(compCount).fill(Infinity);
    const lumSum = new Float64Array(compCount);
    for (let i = 0; i < n; i++) {
      const lab = coreComps.labels[i]!;
      if (!lab || isBig[lab]) continue;
      if (dist[i]! < minDist[lab]!) minDist[lab] = dist[i]!;
      lumSum[lab]! += (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!) / 3;
    }
    const drop = new Uint8Array(compCount);
    for (const c of coreComps.components) {
      if (isBig[c.label]) continue;
      if (minDist[c.label]! <= zone && lumSum[c.label]! / c.area >= 110) drop[c.label] = 1;
    }
    for (let i = 0; i < n; i++) if (drop[coreComps.labels[i]!]) stickerCore[i] = 0;

    if (settings.sticker === 'rebuild' || (settings.sticker === 'auto' && autoDetected)) {
      stickerDetected = autoDetected;
      stickerWidth = settings.stickerWidth ?? (autoDetected ? measured : 4);
      core = stickerCore;
    } else if (settings.sticker === 'remove') {
      stickerDetected = autoDetected;
      stickerWidth = 0;
      core = stickerCore;
    }
  }

  const dropped = dropComponents(core, w, h, despeckle, settings.removeHairlines);
  const whiteRemoved = settings.whiteFringe > 0 ? peelWhiteFringe(core, img, settings.whiteFringe) : 0;
  const edits = settings.edits ?? [];
  const ed = edits.length ? applyEdits(core, w, h, edits) : null;
  return {
    key: '',
    core,
    force: ed?.force ?? null,
    coverage: ed?.coverage ?? null,
    paint: ed?.paint ?? null,
    editsApplied: ed?.applied ?? 0,
    stickerDetected,
    stickerWidth,
    stickerColor: stickerWidth > 0 ? stickerColor : null,
    stickerLike,
    stickerProfile,
    specksRemoved: dropped.small,
    hairlinesRemoved: dropped.thin,
    whiteRemoved,
  };
}

// --- Stage C: edges & colours --------------------------------------------------------

function runStageC(
  img: RgbaImage,
  settings: BackgroundSettings,
  a: StageA,
  b: StageB
): { mask: Mask; cutout: RgbaImage; foreground: number } {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const { core, stickerWidth, stickerColor, stickerLike } = b;
  const growBy = settings.edgeShift + stickerWidth;

  // signed distance: positive inside (depth), negative outside
  const notCore = new Uint8Array(n);
  for (let i = 0; i < n; i++) notCore[i] = core[i] ? 0 : 1;
  const inside = distanceFromSeeds(w, h, notCore);
  const outside = distanceFromSeeds(w, h, core);
  const signed = new Float32Array(n);
  for (let i = 0; i < n; i++) signed[i] = core[i] ? inside[i]! - 0.5 : -(outside[i]! - 0.5);

  const feather = Math.max(0.01, settings.feather);
  const mask = createMask(w, h);
  for (let i = 0; i < n; i++) {
    const s = signed[i]! + growBy;
    const al = 0.5 + s / feather;
    mask.data[i] = al <= 0 ? 0 : al >= 1 ? 255 : Math.round(al * 255);
  }
  if (a.mode === 'alpha' && growBy === 0) {
    // Real transparency: keep the artist's own anti-aliasing, minus removed specks.
    for (let i = 0; i < n; i++) mask.data[i] = signed[i]! > -1.5 ? data[i * 4 + 3]! : 0;
  }

  // Manual edits win over everything (a rebuilt sticker can't grow back into an erased spot).
  if (b.force && b.coverage) {
    for (let i = 0; i < n; i++) {
      const f = b.force[i]!;
      if (!f) continue;
      const c = b.coverage[i]!;
      if (f === 1) mask.data[i] = Math.round(mask.data[i]! * (1 - c));
      else mask.data[i] = Math.max(mask.data[i]!, Math.round(255 * c));
    }
  }

  const cutout = createImage(w, h);
  cutout.data.set(data);
  if (a.mode !== 'alpha') {
    const known = new Uint8Array(n);
    const target = new Uint8Array(n);
    const edgeBand = settings.decontaminate ? 1.5 : 0;
    for (let i = 0; i < n; i++) {
      if (mask.data[i] === 0) continue;
      if (signed[i]! >= edgeBand) known[i] = 1;
      else target[i] = 1;
    }
    if (stickerWidth > 0 && stickerColor) {
      // Sticker band: outside the ink core but inside the grown silhouette
      for (let i = 0; i < n; i++) {
        if (!target[i] || signed[i]! >= 0) continue;
        if (stickerLike?.[i] !== 1) {
          const p = i * 4;
          cutout.data[p] = stickerColor[0];
          cutout.data[p + 1] = stickerColor[1];
          cutout.data[p + 2] = stickerColor[2];
        }
        target[i] = 0;
        known[i] = 1;
      }
    }
    if (settings.decontaminate) onionFill(cutout, known, target, 3);
  }
  // painted colour goes on last (over decontaminated edges too)
  if (b.paint) {
    const { cov, rgb } = b.paint;
    for (let i = 0; i < n; i++) {
      const k = cov[i]!;
      if (k <= 0) continue;
      for (let c = 0; c < 3; c++) cutout.data[i * 4 + c] = Math.round(cutout.data[i * 4 + c]! * (1 - k) + rgb[i * 3 + c]!);
    }
  }
  let foreground = 0;
  for (let i = 0; i < n; i++) {
    cutout.data[i * 4 + 3] = mask.data[i]!;
    if (mask.data[i]! >= 128) foreground++;
  }
  return { mask, cutout, foreground };
}

/** Optional memo for interactive use: re-runs only the stages whose settings changed. */
export interface BackgroundCache {
  a?: StageA;
  b?: StageB;
}

/**
 * Full background removal pipeline. Pure function of (image, settings); pass a
 * `cache` object across calls to skip unchanged stages.
 */
export function removeBackground(
  img: RgbaImage,
  partialSettings?: Partial<BackgroundSettings>,
  precomputedAnalysis?: BackgroundAnalysis,
  cache?: BackgroundCache
): BackgroundResult {
  const settings = resolveSettings(partialSettings);
  const analysis = precomputedAnalysis ?? analyzeBackground(img);
  const n = img.width * img.height;

  const aKey = stageAKey(settings);
  let a = cache?.a;
  if (!a || a.key !== aKey) {
    a = { ...runStageA(img, analysis, settings), key: aKey };
    if (cache) {
      cache.a = a;
      cache.b = undefined;
    }
  }
  const bKey = stageBKey(settings);
  let b = cache?.b;
  if (!b || b.key !== bKey) {
    b = { ...runStageB(img, settings, a), key: bKey };
    if (cache) cache.b = b;
  }
  const c = runStageC(img, settings, a, b);

  const warnings = [...a.warnings];
  if (analysis.borderMatch < 0.7 && a.mode !== 'alpha') {
    warnings.push('The image border is not a clean background (art may touch the edges).');
  }
  const share = c.foreground / n;
  if (share > 0.85) warnings.push('Almost everything was kept — try a higher tolerance or pick the background colour.');
  if (share < 0.01) warnings.push('Almost everything was removed — try a lower tolerance.');

  const core = createMask(img.width, img.height);
  for (let i = 0; i < n; i++) core.data[i] = b.core[i] ? 255 : 0;
  return {
    mask: c.mask,
    core,
    cutout: c.cutout,
    analysis,
    settings,
    stats: {
      mode: a.mode,
      tolerance: a.tolerance,
      foregroundShare: share,
      holesFilled: a.holesFilled,
      holesKept: a.holesKept,
      specksRemoved: b.specksRemoved,
      whiteRemoved: b.whiteRemoved,
      hairlinesRemoved: b.hairlinesRemoved,
      stickerDetected: b.stickerDetected,
      stickerWidth: b.stickerWidth,
      stickerColor: b.stickerColor,
      stickerProfile: b.stickerProfile,
      editsApplied: b.editsApplied,
      warnings,
    },
  };
}

// ---------------------------------------------------------------------------
// "Preview all the options": a contact sheet of alternative settings
// ---------------------------------------------------------------------------

export interface BackgroundVariant {
  id: string;
  label: string;
  description: string;
  settings: Partial<BackgroundSettings>;
}

export function backgroundVariantPresets(analysis: BackgroundAnalysis): BackgroundVariant[] {
  const t = analysis.suggestedTolerance;
  const variants: BackgroundVariant[] = [
    { id: 'auto', label: 'Auto', description: 'Detected settings', settings: {} },
    {
      id: 'gentle',
      label: 'Gentle',
      description: `Lower tolerance (${Math.round(t * 0.6)}) keeps more soft/grey art`,
      settings: { tolerance: Math.round(t * 0.6) },
    },
    {
      id: 'strong',
      label: 'Strong',
      description: `Higher tolerance (${Math.round(t * 1.6)}) removes stubborn background`,
      settings: { tolerance: Math.round(t * 1.6) },
    },
    {
      id: 'no-holes',
      label: 'Keep Holes',
      description: 'Do not punch out enclosed background gaps',
      settings: { fillHoles: 'off' },
    },
    {
      id: 'all-holes',
      label: 'All Holes',
      description: 'Punch out every enclosed background-coloured gap',
      settings: { fillHoles: 'all' },
    },
    {
      id: 'no-sticker',
      label: 'No Sticker',
      description: 'Trim the white sticker border down to the ink line',
      settings: { sticker: 'remove' },
    },
    {
      id: 'sticker',
      label: 'Sticker Border',
      description: 'Rebuild a clean white sticker border',
      settings: { sticker: 'rebuild' },
    },
    {
      id: 'tight',
      label: 'Tight Edge',
      description: 'Shrink the edge 1px and keep it crisp',
      settings: { edgeShift: -1, feather: 1 },
    },
  ];
  if (analysis.detectedMode === 'alpha') {
    return variants.filter((v) => ['auto', 'tight', 'sticker'].includes(v.id));
  }
  return variants;
}

/** Runs removal at reduced resolution for quick side-by-side thumbnails. */
export function renderBackgroundVariants(
  img: RgbaImage,
  base: Partial<BackgroundSettings>,
  maxSize = 360
): Array<BackgroundVariant & { cutout: RgbaImage; stats: BackgroundStats }> {
  const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
  const small = scale < 1 ? resizeImage(img, Math.round(img.width * scale), Math.round(img.height * scale)) : img;
  const analysis = analyzeBackground(small);
  return backgroundVariantPresets(analysis).map((v) => {
    const merged: Partial<BackgroundSettings> = { ...base, ...v.settings };
    if (merged.stickerWidth != null) merged.stickerWidth = Math.max(1, Math.round(merged.stickerWidth * scale));
    if (merged.minHoleArea != null) merged.minHoleArea = Math.round(merged.minHoleArea * scale * scale);
    if (merged.despeckle != null) merged.despeckle = Math.round(merged.despeckle * scale * scale);
    if (merged.edits && scale < 1) {
      const sp = (p: Point) => ({ x: p.x * scale, y: p.y * scale });
      merged.edits = merged.edits.map((e) =>
        e.type === 'eraseIsland'
          ? { ...e, point: sp(e.point) }
          : 'polygon' in e
            ? { ...e, polygon: e.polygon.map(sp) }
            : { ...e, points: e.points.map(sp), radius: Math.max(0.5, e.radius * scale) }
      );
    }
    const res = removeBackground(small, merged, analysis);
    return { ...v, cutout: res.cutout, stats: res.stats };
  });
}
