/**
 * A tiny software Canvas2D for Node — just enough of the API for the studio renderer
 * (`ui/renderer.js`, `ui/props.js`): transforms, save / restore, clip paths (polygons),
 * `drawImage` (all three forms, bilinear sampling, source-over with globalAlpha) and solid
 * `fillRect`. Strokes, shadows and text are ignored.
 *
 * It lets scripts and tests render puppets exactly as the studio does, without a browser:
 * `scripts/render-puppet.ts` builds contact sheets of clips / poses with it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { type RgbaImage, createImage, decodePng } from '../../src/spriteImport/raster.ts';

type M = [number, number, number, number, number, number];
type Pt = { x: number; y: number };

const mul = (A: M, B: M): M => [
  A[0] * B[0] + A[2] * B[1],
  A[1] * B[0] + A[3] * B[1],
  A[0] * B[2] + A[2] * B[3],
  A[1] * B[2] + A[3] * B[3],
  A[0] * B[4] + A[2] * B[5] + A[4],
  A[1] * B[4] + A[3] * B[5] + A[5],
];
const apply = (m: M, x: number, y: number): Pt => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
function invert(m: M): M | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return null;
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

function parseColor(s: unknown): [number, number, number, number] | null {
  if (typeof s !== 'string') return null;
  let m = s.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (m) {
    const v = parseInt(m[1]!, 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255, m[2] ? parseInt(m[2], 16) / 255 : 1];
  }
  m = s.match(/^#([0-9a-f]{3})$/i);
  if (m) {
    const h = m[1]!;
    return [parseInt(h[0]! + h[0], 16), parseInt(h[1]! + h[1], 16), parseInt(h[2]! + h[2], 16), 1];
  }
  m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1]!.split(',').map((x) => parseFloat(x));
    return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
  }
  return null;
}

/** Image stand-in: decoded synchronously from disk, `complete` at once. */
export class SoftImage {
  public complete = false;
  public naturalWidth = 0;
  public naturalHeight = 0;
  public data: RgbaImage | null = null;
  private _src = '';
  static resolve: (src: string) => string | null = () => null;
  get width(): number {
    return this.naturalWidth;
  }
  get height(): number {
    return this.naturalHeight;
  }
  set src(v: string) {
    this._src = v;
    const file = SoftImage.resolve(v);
    if (file && fs.existsSync(file)) {
      try {
        this.data = decodePng(new Uint8Array(fs.readFileSync(file)));
        this.naturalWidth = this.data.width;
        this.naturalHeight = this.data.height;
      } catch {
        this.data = null;
      }
    }
    this.complete = true;
  }
  get src(): string {
    return this._src;
  }
  addEventListener(_t: string, cb: () => void): void {
    cb();
  }
  set onload(cb: (() => void) | null) {
    cb?.();
  }
}

/** Resolves `/api/sprite?path=…` like the studio server: master sprites first, then playground. */
export function spriteResolver(repoRoot: string, extraRoots: string[] = []): (src: string) => string | null {
  const roots = [path.join(repoRoot, 'data/master/Sprites'), path.join(repoRoot, 'data/playground/sprites'), ...extraRoots];
  return (src: string) => {
    const m = src.match(/path=([^&]+)/);
    const rel = m ? decodeURIComponent(m[1]!) : src;
    for (const r of roots) {
      const f = path.join(r, rel);
      if (fs.existsSync(f)) return f;
    }
    return null;
  };
}

interface State {
  m: M;
  alpha: number;
  clips: Pt[][];
  fillStyle: unknown;
}

export class SoftContext {
  public readonly canvas: SoftCanvas;
  private st: State = { m: [1, 0, 0, 1, 0, 0], alpha: 1, clips: [], fillStyle: '#000' };
  private stack: State[] = [];
  private pathPts: Pt[][] = [];
  public strokeStyle: unknown = '#000';
  public lineWidth = 1;
  public lineCap = 'butt';
  public lineJoin = 'miter';
  public font = '';
  public shadowColor = '';
  public shadowBlur = 0;
  public filter = 'none';
  public textAlign = 'left';
  public globalCompositeOperation = 'source-over';
  public imageSmoothingEnabled = true;

  constructor(canvas: SoftCanvas) {
    this.canvas = canvas;
  }
  get globalAlpha(): number {
    return this.st.alpha;
  }
  set globalAlpha(v: number) {
    this.st.alpha = v;
  }
  get fillStyle(): unknown {
    return this.st.fillStyle;
  }
  set fillStyle(v: unknown) {
    this.st.fillStyle = v;
  }
  save(): void {
    this.stack.push({ m: [...this.st.m] as M, alpha: this.st.alpha, clips: [...this.st.clips], fillStyle: this.st.fillStyle });
  }
  restore(): void {
    const s = this.stack.pop();
    if (s) this.st = s;
  }
  setTransform(a: number | { a: number; b: number; c: number; d: number; e: number; f: number }, b = 0, c = 0, d = 1, e = 0, f = 0): void {
    if (typeof a === 'object') this.st.m = [a.a, a.b, a.c, a.d, a.e, a.f];
    else this.st.m = [a, b, c, d, e, f];
  }
  resetTransform(): void {
    this.st.m = [1, 0, 0, 1, 0, 0];
  }
  getTransform(): { a: number; b: number; c: number; d: number; e: number; f: number; inverse(): unknown } {
    const [a, b, c, d, e, f] = this.st.m;
    const inv = invert(this.st.m) ?? ([1, 0, 0, 1, 0, 0] as M);
    return { a, b, c, d, e, f, inverse: () => ({ a: inv[0], b: inv[1], c: inv[2], d: inv[3], e: inv[4], f: inv[5] }) };
  }
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.st.m = mul(this.st.m, [a, b, c, d, e, f]);
  }
  translate(x: number, y: number): void {
    this.transform(1, 0, 0, 1, x, y);
  }
  scale(x: number, y: number): void {
    this.transform(x, 0, 0, y, 0, 0);
  }
  rotate(r: number): void {
    const c = Math.cos(r);
    const s = Math.sin(r);
    this.transform(c, s, -s, c, 0, 0);
  }
  // ----- paths (device space) -----
  beginPath(): void {
    this.pathPts = [];
  }
  moveTo(x: number, y: number): void {
    this.pathPts.push([apply(this.st.m, x, y)]);
  }
  lineTo(x: number, y: number): void {
    if (!this.pathPts.length) this.pathPts.push([]);
    this.pathPts[this.pathPts.length - 1]!.push(apply(this.st.m, x, y));
  }
  closePath(): void {}
  rect(x: number, y: number, w: number, h: number): void {
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
  }
  arc(cx: number, cy: number, r: number, a0: number, a1: number): void {
    const n = 24;
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      if (i === 0 && !this.pathPts.length) this.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      else this.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, rot: number, a0: number, a1: number): void {
    const n = 24;
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      const x = Math.cos(a) * rx;
      const y = Math.sin(a) * ry;
      const px = cx + x * Math.cos(rot) - y * Math.sin(rot);
      const py = cy + x * Math.sin(rot) + y * Math.cos(rot);
      if (i === 0) this.moveTo(px, py);
      else this.lineTo(px, py);
    }
  }
  quadraticCurveTo(_cx: number, _cy: number, x: number, y: number): void {
    this.lineTo(x, y);
  }
  bezierCurveTo(_a: number, _b: number, _c: number, _d: number, x: number, y: number): void {
    this.lineTo(x, y);
  }
  clip(): void {
    for (const poly of this.pathPts) if (poly.length >= 3) this.st.clips = [...this.st.clips, poly];
  }
  fill(): void {
    const col = parseColor(this.st.fillStyle);
    if (!col) return;
    for (const poly of this.pathPts) if (poly.length >= 3) this.canvas.fillPolygon(poly, col, this.st.alpha, this.st.clips);
  }
  stroke(): void {}
  strokeRect(): void {}
  fillText(): void {}
  strokeText(): void {}
  measureText(t: string): { width: number } {
    return { width: t.length * 6 };
  }
  setLineDash(): void {}
  clearRect(x: number, y: number, w: number, h: number): void {
    this.canvas.clear(x, y, w, h);
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    const col = parseColor(this.st.fillStyle);
    if (!col) return;
    const poly = [apply(this.st.m, x, y), apply(this.st.m, x + w, y), apply(this.st.m, x + w, y + h), apply(this.st.m, x, y + h)];
    this.canvas.fillPolygon(poly, col, this.st.alpha, this.st.clips);
  }
  createLinearGradient(): { addColorStop(): void } {
    return { addColorStop() {} };
  }
  createRadialGradient(): { addColorStop(): void } {
    return { addColorStop() {} };
  }
  drawImage(img: SoftImage | SoftCanvas, ...a: number[]): void {
    const src = img instanceof SoftCanvas ? img.image : img.data;
    if (!src) return;
    let sx = 0;
    let sy = 0;
    let sw = src.width;
    let sh = src.height;
    let dx: number;
    let dy: number;
    let dw: number;
    let dh: number;
    if (a.length === 2) [dx, dy, dw, dh] = [a[0]!, a[1]!, src.width, src.height];
    else if (a.length === 4) [dx, dy, dw, dh] = [a[0]!, a[1]!, a[2]!, a[3]!];
    else [sx, sy, sw, sh, dx, dy, dw, dh] = a as [number, number, number, number, number, number, number, number];
    if (sw <= 0 || sh <= 0 || dw === 0 || dh === 0) return;
    // device ← source: m · translate(dx,dy) · scale(dw/sw, dh/sh) · translate(-sx,-sy)
    const T = mul(this.st.m, [dw / sw, 0, 0, dh / sh, dx - (sx * dw) / sw, dy - (sy * dh) / sh]);
    this.canvas.blit(src, T, { x0: sx, y0: sy, x1: sx + sw, y1: sy + sh }, this.st.alpha, this.st.clips);
  }
}

function inPoly(poly: Pt[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export class SoftCanvas {
  public width: number;
  public height: number;
  public readonly image: RgbaImage;
  /** Premultiplied float accumulation buffer. */
  private buf: Float32Array;
  private ctx: SoftContext;
  public style: Record<string, string> = {};

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.image = createImage(width, height);
    this.buf = new Float32Array(width * height * 4);
    this.ctx = new SoftContext(this);
  }
  getContext(): SoftContext {
    return this.ctx;
  }
  clear(x: number, y: number, w: number, h: number): void {
    for (let yy = Math.max(0, Math.floor(y)); yy < Math.min(this.height, Math.ceil(y + h)); yy++) {
      for (let xx = Math.max(0, Math.floor(x)); xx < Math.min(this.width, Math.ceil(x + w)); xx++) this.buf.fill(0, (yy * this.width + xx) * 4, (yy * this.width + xx) * 4 + 4);
    }
  }
  private clipBox(clips: Pt[][], box: { x0: number; y0: number; x1: number; y1: number }): void {
    for (const poly of clips) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of poly) {
        x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
      }
      box.x0 = Math.max(box.x0, x0); box.y0 = Math.max(box.y0, y0); box.x1 = Math.min(box.x1, x1); box.y1 = Math.min(box.y1, y1);
    }
  }
  fillPolygon(poly: Pt[], col: [number, number, number, number], alpha: number, clips: Pt[][]): void {
    const box = { x0: 0, y0: 0, x1: this.width, y1: this.height };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of poly) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    box.x0 = Math.max(box.x0, x0); box.y0 = Math.max(box.y0, y0); box.x1 = Math.min(box.x1, x1); box.y1 = Math.min(box.y1, y1);
    this.clipBox(clips, box);
    const a = col[3] * alpha;
    for (let y = Math.floor(box.y0); y < Math.ceil(box.y1); y++) {
      for (let x = Math.floor(box.x0); x < Math.ceil(box.x1); x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        if (!inPoly(poly, px, py)) continue;
        if (clips.some((c) => !inPoly(c, px, py))) continue;
        this.over(x, y, (col[0] / 255) * a, (col[1] / 255) * a, (col[2] / 255) * a, a);
      }
    }
  }
  private over(x: number, y: number, r: number, g: number, b: number, a: number): void {
    const i = (y * this.width + x) * 4;
    const k = 1 - a;
    this.buf[i] = r + this.buf[i]! * k;
    this.buf[i + 1] = g + this.buf[i + 1]! * k;
    this.buf[i + 2] = b + this.buf[i + 2]! * k;
    this.buf[i + 3] = a + this.buf[i + 3]! * k;
  }
  blit(src: RgbaImage, T: M, rect: { x0: number; y0: number; x1: number; y1: number }, alpha: number, clips: Pt[][]): void {
    const inv = invert(T);
    if (!inv) return;
    const corners = [apply(T, rect.x0, rect.y0), apply(T, rect.x1, rect.y0), apply(T, rect.x1, rect.y1), apply(T, rect.x0, rect.y1)];
    const box = { x0: 0, y0: 0, x1: this.width, y1: this.height };
    box.x0 = Math.max(box.x0, Math.min(...corners.map((c) => c.x)));
    box.y0 = Math.max(box.y0, Math.min(...corners.map((c) => c.y)));
    box.x1 = Math.min(box.x1, Math.max(...corners.map((c) => c.x)));
    box.y1 = Math.min(box.y1, Math.max(...corners.map((c) => c.y)));
    this.clipBox(clips, box);
    if (box.x1 <= box.x0 || box.y1 <= box.y0) return;
    const sd = src.data;
    const W = src.width;
    const H = src.height;
    // bilinear, premultiplied, clamped to the source rectangle
    const sample = (u: number, v: number, out: number[]): void => {
      const fx = u - 0.5;
      const fy = v - 0.5;
      const xa = Math.floor(fx);
      const ya = Math.floor(fy);
      const tx = fx - xa;
      const ty = fy - ya;
      out[0] = out[1] = out[2] = out[3] = 0;
      for (let k = 0; k < 4; k++) {
        const xx = xa + (k & 1);
        const yy = ya + (k >> 1);
        if (xx < rect.x0 || yy < rect.y0 || xx >= rect.x1 || yy >= rect.y1 || xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const w = (k & 1 ? tx : 1 - tx) * (k >> 1 ? ty : 1 - ty);
        const j = (yy * W + xx) * 4;
        const al = (sd[j + 3]! / 255) * w;
        out[0]! += (sd[j]! / 255) * al;
        out[1]! += (sd[j + 1]! / 255) * al;
        out[2]! += (sd[j + 2]! / 255) * al;
        out[3]! += al;
      }
    };
    const px: number[] = [0, 0, 0, 0];
    for (let y = Math.floor(box.y0); y < Math.ceil(box.y1); y++) {
      for (let x = Math.floor(box.x0); x < Math.ceil(box.x1); x++) {
        const cx = x + 0.5;
        const cy = y + 0.5;
        const u = inv[0] * cx + inv[2] * cy + inv[4];
        const v = inv[1] * cx + inv[3] * cy + inv[5];
        if (u < rect.x0 - 0.5 || v < rect.y0 - 0.5 || u > rect.x1 + 0.5 || v > rect.y1 + 0.5) continue;
        if (clips.length && clips.some((c) => !inPoly(c, cx, cy))) continue;
        sample(u, v, px);
        if (px[3]! <= 1e-4) continue;
        this.over(x, y, px[0]! * alpha, px[1]! * alpha, px[2]! * alpha, px[3]! * alpha);
      }
    }
  }
  /** Flattens the buffer into `image` (straight alpha) and returns it. */
  toImage(): RgbaImage {
    const d = this.image.data;
    for (let i = 0; i < this.width * this.height; i++) {
      const a = this.buf[i * 4 + 3]!;
      d[i * 4 + 3] = Math.round(Math.min(1, a) * 255);
      for (let c = 0; c < 3; c++) d[i * 4 + c] = a > 1e-5 ? Math.round(Math.min(1, this.buf[i * 4 + c]! / a) * 255) : 0;
    }
    return this.image;
  }
}

/** Installs `Image` / `document.createElement('canvas')` globals for the studio's UI modules. */
export function installSoftCanvasGlobals(resolve: (src: string) => string | null): void {
  SoftImage.resolve = resolve;
  const g = globalThis as Record<string, unknown>;
  g['Image'] = SoftImage;
  if (!g['document']) g['document'] = { createElement: (t: string) => (t === 'canvas' ? new SoftCanvas(1, 1) : {}) };
}
