import type { Painter, Path, Pt, Rgba } from './vector.ts';
import { polyPath } from './vector.ts';

/**
 * Watercolour & ink helpers for code-drawn art that has to sit next to the painted characters
 * (soft washes with pigment pooling at the edges, blotchy paper texture, wobbly brown ink lines).
 * Deterministic: every helper takes a seed.
 */

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  h ^= h >>> 16;
  return ((h >>> 0) % 10000) / 10000;
}

/** Smooth value noise in 0..1 at a given cell size (px). */
export function valueNoise(x: number, y: number, cell: number, seed: number): number {
  const gx = x / cell;
  const gy = y / cell;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const tx = gx - x0;
  const ty = gy - y0;
  const s = (t: number) => t * t * (3 - 2 * t);
  const a = hash(x0, y0, seed);
  const b = hash(x0 + 1, y0, seed);
  const c = hash(x0, y0 + 1, seed);
  const d = hash(x0 + 1, y0 + 1, seed);
  const u = s(tx);
  const v = s(ty);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Two-octave paper / pigment texture around 0.5. */
export function paperNoise(x: number, y: number, seed: number, scale = 1): number {
  return valueNoise(x, y, 22 * scale, seed) * 0.65 + valueNoise(x, y, 6 * scale, seed + 7) * 0.35;
}

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(w - 1, Math.max(0, x))]!;
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / (2 * r + 1);
      acc += src[y * w + Math.min(w - 1, x + r + 1)]! - src[y * w + Math.max(0, x - r)]!;
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]!;
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x]! - tmp[Math.max(0, y - r) * w + x]!;
    }
  }
  return out;
}

export interface WashOptions {
  seed: number;
  /** Darkening where the wash pools along its edges (0..1). */
  pool?: number;
  /** Blotchy variation of the pigment (0..1). */
  blotch?: number;
  /** Edge band width (px) for pooling. */
  band?: number;
  /** Per-pixel tint: returns a multiplier (1 = base) or a colour to mix in. */
  shade?: (x: number, y: number) => number;
  /** Opacity of the wash (0..1). */
  alpha?: number;
}

/** A watercolour wash of `base` inside `path`. */
export function wash(p: Painter, path: Path, base: Rgba, o: WashOptions): void {
  const cov = p.fillCoverage(path);
  const band = Math.max(2, Math.round(o.band ?? 7));
  const blur = boxBlur(cov, p.width, p.height, band);
  const pool = o.pool ?? 0.28;
  const blotch = o.blotch ?? 0.14;
  const d = p.img.data;
  for (let i = 0; i < cov.length; i++) {
    const c = cov[i]!;
    if (c <= 0) continue;
    const x = i % p.width;
    const y = (i - x) / p.width;
    const edge = Math.max(0, Math.min(1, (1 - blur[i]!) * 2));
    const n = paperNoise(x, y, o.seed);
    let k = 1 - pool * edge * edge + blotch * (n - 0.5);
    if (o.shade) k *= o.shade(x, y);
    const col: Rgba = [Math.max(0, Math.min(255, base[0] * k)), Math.max(0, Math.min(255, base[1] * k)), Math.max(0, Math.min(255, base[2] * k)), base[3]];
    const sa = (col[3] / 255) * Math.min(1, c) * (o.alpha ?? 1) * (p.clip ? p.clip[i]! : 1);
    if (sa <= 0) continue;
    const da = d[i * 4 + 3]! / 255;
    const oa = sa + da * (1 - sa);
    for (let q = 0; q < 3; q++) d[i * 4 + q] = Math.round((col[q]! * sa + d[i * 4 + q]! * da * (1 - sa)) / oa);
    d[i * 4 + 3] = Math.round(oa * 255);
  }
}

/** A soft highlight / shadow glaze (mixes `color` in with a smooth falloff inside `path`). */
export function glaze(p: Painter, path: Path, color: Rgba, alpha: number, seed: number): void {
  const cov = p.fillCoverage(path);
  const soft = boxBlur(cov, p.width, p.height, 3);
  const d = p.img.data;
  for (let i = 0; i < cov.length; i++) {
    const c = soft[i]! * (d[i * 4 + 3]! > 0 ? 1 : 0);
    if (c <= 0.01) continue;
    const x = i % p.width;
    const y = (i - x) / p.width;
    const a = Math.min(1, c * alpha * (0.8 + 0.4 * paperNoise(x, y, seed, 0.6)));
    for (let q = 0; q < 3; q++) d[i * 4 + q] = Math.round(d[i * 4 + q]! * (1 - a) + color[q]! * a);
  }
}

/** A hand-inked line along a polyline: width swells and thins along the stroke. */
export function inkLine(p: Painter, pts: Pt[], ink: Rgba, width: number, seed: number, closed = false): void {
  const path = closed ? [...pts, pts[0]!] : pts;
  let along = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(len / 3));
    for (let k = 0; k < steps; k++) {
      const t0 = k / steps;
      const t1 = (k + 1) / steps;
      const q0: Pt = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0];
      const q1: Pt = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
      const w = width * (0.78 + 0.44 * valueNoise(along + (len * t0), 0, 26, seed));
      p.stroke(polyPath([q0, q1], false), ink, w);
    }
    along += len;
  }
}

/** Points of a closed path's first subpath (for inking). */
export function outlineOf(path: Path): Pt[] {
  return (path.subpaths[0] ?? []).map((q) => [q[0], q[1]] as Pt);
}
