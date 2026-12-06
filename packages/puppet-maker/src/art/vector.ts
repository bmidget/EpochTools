import { type RgbaImage, createImage } from '../spriteImport/raster.ts';

/**
 * Tiny dependency-free vector rasteriser used to generate the built-in art (face feature sets,
 * props, the sword) reproducibly from code. Shapes are flattened to polylines; coverage is
 * analytic (signed distance to the outline, 1 px anti-aliasing), composited source-over.
 *
 * Coordinates are canvas pixels (origin top-left, y down).
 */

export type Pt = [number, number];
export type Rgba = [number, number, number, number];

export function hex(h: string, a = 1): Rgba {
  const s = h.replace('#', '');
  const v = s.length === 3 ? s.split('').map((c) => c + c).join('') : s;
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16), Math.round(a * 255)];
}

/** Path builder: subpaths of points; curves are flattened. */
export class Path {
  public subpaths: Pt[][] = [];
  public closed: boolean[] = [];
  private cur: Pt[] | null = null;

  moveTo(x: number, y: number): this {
    this.cur = [[x, y]];
    this.subpaths.push(this.cur);
    this.closed.push(false);
    return this;
  }

  lineTo(x: number, y: number): this {
    if (!this.cur) return this.moveTo(x, y);
    this.cur.push([x, y]);
    return this;
  }

  quadTo(cx: number, cy: number, x: number, y: number, steps = 16): this {
    const p0 = this.last();
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const a = (1 - t) * (1 - t);
      const b = 2 * (1 - t) * t;
      const c = t * t;
      this.lineTo(a * p0[0] + b * cx + c * x, a * p0[1] + b * cy + c * y);
    }
    return this;
  }

  cubicTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number, steps = 20): this {
    const p0 = this.last();
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const a = mt * mt * mt;
      const b = 3 * mt * mt * t;
      const c = 3 * mt * t * t;
      const d = t * t * t;
      this.lineTo(a * p0[0] + b * c1x + c * c2x + d * x, a * p0[1] + b * c1y + c * c2y + d * y);
    }
    return this;
  }

  /** Elliptical arc around (cx, cy) from angle a0 to a1 (radians, canvas convention). */
  arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, rot = 0, steps = 0): this {
    const n = steps || Math.max(8, Math.ceil((Math.abs(a1 - a0) * Math.max(rx, ry)) / 2));
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      const x = Math.cos(a) * rx;
      const y = Math.sin(a) * ry;
      const px = cx + x * cr - y * sr;
      const py = cy + x * sr + y * cr;
      if (i === 0 && !this.cur) this.moveTo(px, py);
      else this.lineTo(px, py);
    }
    return this;
  }

  close(): this {
    if (this.cur) this.closed[this.closed.length - 1] = true;
    this.cur = null;
    return this;
  }

  private last(): Pt {
    const c = this.cur;
    if (!c || !c.length) return [0, 0];
    return c[c.length - 1]!;
  }
}

export function ellipsePath(cx: number, cy: number, rx: number, ry: number, rot = 0): Path {
  return new Path().arc(cx, cy, rx, ry, 0, Math.PI * 2, rot).close();
}

export function polyPath(pts: Pt[], closed = true): Path {
  const p = new Path();
  pts.forEach(([x, y], i) => (i === 0 ? p.moveTo(x, y) : p.lineTo(x, y)));
  if (closed) p.close();
  return p;
}

export function roundRectPath(x: number, y: number, w: number, h: number, r: number): Path {
  const rr = Math.min(r, w / 2, h / 2);
  const p = new Path();
  p.moveTo(x + rr, y);
  p.lineTo(x + w - rr, y);
  p.arc(x + w - rr, y + rr, rr, rr, -Math.PI / 2, 0);
  p.lineTo(x + w, y + h - rr);
  p.arc(x + w - rr, y + h - rr, rr, rr, 0, Math.PI / 2);
  p.lineTo(x + rr, y + h);
  p.arc(x + rr, y + h - rr, rr, rr, Math.PI / 2, Math.PI);
  p.lineTo(x, y + rr);
  p.arc(x + rr, y + rr, rr, rr, Math.PI, Math.PI * 1.5);
  return p.close();
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + dx * t - px;
  const qy = ay + dy * t - py;
  return Math.sqrt(qx * qx + qy * qy);
}

interface Seg {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

function segmentsOf(path: Path, forceClosed: boolean): Seg[] {
  const segs: Seg[] = [];
  path.subpaths.forEach((sp, k) => {
    for (let i = 0; i + 1 < sp.length; i++) segs.push({ ax: sp[i]![0], ay: sp[i]![1], bx: sp[i + 1]![0], by: sp[i + 1]![1] });
    if ((forceClosed || path.closed[k]) && sp.length > 2) {
      const a = sp[sp.length - 1]!;
      const b = sp[0]!;
      segs.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1] });
    }
  });
  return segs;
}

function bounds(segs: Seg[], pad: number, w: number, h: number): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of segs) {
    x0 = Math.min(x0, s.ax, s.bx);
    y0 = Math.min(y0, s.ay, s.by);
    x1 = Math.max(x1, s.ax, s.bx);
    y1 = Math.max(y1, s.ay, s.by);
  }
  return [Math.max(0, Math.floor(x0 - pad)), Math.max(0, Math.floor(y0 - pad)), Math.min(w - 1, Math.ceil(x1 + pad)), Math.min(h - 1, Math.ceil(y1 + pad))];
}

/** Non-zero winding test. */
function inside(segs: Seg[], px: number, py: number): boolean {
  let wn = 0;
  for (const s of segs) {
    if (s.ay <= py) {
      if (s.by > py && (s.bx - s.ax) * (py - s.ay) - (px - s.ax) * (s.by - s.ay) > 0) wn++;
    } else if (s.by <= py && (s.bx - s.ax) * (py - s.ay) - (px - s.ax) * (s.by - s.ay) < 0) wn--;
  }
  return wn !== 0;
}

export class Painter {
  public readonly img: RgbaImage;
  /** Optional clip (coverage 0..1 per pixel) applied to every draw. */
  public clip: Float32Array | null = null;

  public readonly width: number;
  public readonly height: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.img = createImage(width, height);
  }

  private blend(i: number, c: Rgba, cov: number): void {
    if (this.clip) cov *= this.clip[i]!;
    if (cov <= 0) return;
    const d = this.img.data;
    const sa = (c[3] / 255) * Math.min(1, cov);
    const da = d[i * 4 + 3]! / 255;
    const oa = sa + da * (1 - sa);
    if (oa <= 0) return;
    for (let k = 0; k < 3; k++) d[i * 4 + k] = Math.round((c[k]! * sa + d[i * 4 + k]! * da * (1 - sa)) / oa);
    d[i * 4 + 3] = Math.round(oa * 255);
  }

  /** Coverage of a filled path per pixel (for fills and clip masks). */
  fillCoverage(path: Path): Float32Array {
    const cov = new Float32Array(this.width * this.height);
    const segs = segmentsOf(path, true);
    if (!segs.length) return cov;
    const [x0, y0, x1, y1] = bounds(segs, 1, this.width, this.height);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        let dmin = Infinity;
        for (const s of segs) {
          const d = segDist(px, py, s.ax, s.ay, s.bx, s.by);
          if (d < dmin) dmin = d;
        }
        const sd = inside(segs, px, py) ? -dmin : dmin;
        const c = Math.max(0, Math.min(1, 0.5 - sd));
        if (c > 0) cov[y * this.width + x] = c;
      }
    }
    return cov;
  }

  fill(path: Path, color: Rgba): this {
    const cov = this.fillCoverage(path);
    for (let i = 0; i < cov.length; i++) if (cov[i]! > 0) this.blend(i, color, cov[i]!);
    return this;
  }

  stroke(path: Path, color: Rgba, width: number): this {
    const segs = segmentsOf(path, false);
    if (!segs.length) return this;
    const r = width / 2;
    const [x0, y0, x1, y1] = bounds(segs, r + 1, this.width, this.height);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        let dmin = Infinity;
        for (const s of segs) {
          const d = segDist(px, py, s.ax, s.ay, s.bx, s.by);
          if (d < dmin) dmin = d;
        }
        const c = Math.max(0, Math.min(1, r + 0.5 - dmin));
        if (c > 0) this.blend(y * this.width + x, color, c);
      }
    }
    return this;
  }

  fillStroke(path: Path, fill: Rgba, ink: Rgba, width: number): this {
    this.fill(path, fill);
    const closed = new Path();
    closed.subpaths = path.subpaths.map((sp, k) => (path.closed[k] && sp.length > 2 ? [...sp, sp[0]!] : sp));
    closed.closed = path.closed.map(() => false);
    return this.stroke(closed, ink, width);
  }

  /** Restricts following draws to a shape (null = no clip). */
  setClip(path: Path | null): this {
    this.clip = path ? this.fillCoverage(path) : null;
    return this;
  }
}

/** Premultiplied-safe 2× box downsample (used to render at 2× and shrink for extra smoothness). */
export function downsample2(img: RgbaImage): RgbaImage {
  const w = Math.floor(img.width / 2);
  const h = Math.floor(img.height / 2);
  const out = createImage(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let a = 0;
      const c = [0, 0, 0];
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const i = ((y * 2 + dy) * img.width + x * 2 + dx) * 4;
          const al = img.data[i + 3]!;
          a += al;
          for (let k = 0; k < 3; k++) c[k] = c[k]! + img.data[i + k]! * al;
        }
      }
      const o = (y * w + x) * 4;
      out.data[o + 3] = Math.round(a / 4);
      for (let k = 0; k < 3; k++) out.data[o + k] = a > 0 ? Math.round(c[k]! / a) : 0;
    }
  }
  return out;
}
