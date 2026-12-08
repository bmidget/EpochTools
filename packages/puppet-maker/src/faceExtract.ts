import type { FaceFeature, FaceSetDefinition } from '../../../shared/src/schemas.ts';
import { Painter, Path, type Rgba, polyPath } from './art/vector.ts';
import { type RgbaImage, type Rect, compositeOver, createImage, cropImage, labelComponents, pointInPolygon, resizeImage } from './spriteImport/raster.ts';

/**
 * Face features taken from a picture (docs/puppets/face.md#taking-features-from-a-picture).
 *
 * The artist boxes an eye / brow / nose / mouth on a finished drawing of the character (the
 * import's example image). The box is keyed against the skin around it — soft alpha plus colour
 * un-mixing, so anti-aliased ink edges sit cleanly on any head — cleaned (stray bits of hair or face
 * outline entering the box are dropped, holes like iris highlights kept), and turned into a face set:
 * the picture is `idle`, the other expressions are *derived* from it (closed / happy eyes from the
 * upper lid, lids clipped for angry / sad, mouths bent, opened or wobbled), so a set taken from a
 * single drawing still reacts to the expression engine.
 */

export interface FeatureBox extends Rect {
  /** Mirror the crop (e.g. a screen-right brow used as the screen-left art). */
  flip?: boolean;
  /**
   * Optional freehand outline (picture pixels): only what is inside counts — for features that
   * touch hair or the face outline. Nothing inside a lasso is dropped as "entering from the edge".
   */
  lasso?: Array<[number, number]>;
}

export interface KeyOptions {
  /** Skin colour to key out (default: the most common light colour on the box border). */
  skin?: [number, number, number];
  /** Colour distance from the skin where alpha starts / reaches 1 (default 20 / 70). */
  soft?: [number, number];
  /** Drop drawings touching the box edge (hair, face outline) — default true. */
  dropEdge?: boolean;
}

export interface KeyedFeature {
  image: RgbaImage;
  skin: [number, number, number];
  /** Typical ink colour (darkest strokes). */
  ink: Rgba;
  /** Centre of the drawing in picture pixels (= the centre of `image`). */
  center: { x: number; y: number };
  notes: string[];
}

const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Most common light colour along the border of a box (the skin around a feature). */
export function borderSkin(img: RgbaImage, r: Rect): [number, number, number] {
  const buckets = new Map<number, { n: number; s: [number, number, number] }>();
  const add = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
    const i = (y * img.width + x) * 4;
    const c = [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!] as [number, number, number];
    if (img.data[i + 3]! < 200 || lum(...c) < 110) return;
    const k = ((c[0] >> 4) << 8) | ((c[1] >> 4) << 4) | (c[2] >> 4);
    const b = buckets.get(k) ?? { n: 0, s: [0, 0, 0] };
    b.n++;
    b.s[0] += c[0];
    b.s[1] += c[1];
    b.s[2] += c[2];
    buckets.set(k, b);
  };
  for (let x = r.x; x < r.x + r.width; x++) {
    add(x, r.y);
    add(x, r.y + r.height - 1);
  }
  for (let y = r.y; y < r.y + r.height; y++) {
    add(r.x, y);
    add(r.x + r.width - 1, y);
  }
  let best: { n: number; s: [number, number, number] } | null = null;
  for (const b of buckets.values()) if (!best || b.n > best.n) best = b;
  if (!best) return [240, 205, 185];
  return [Math.round(best.s[0] / best.n), Math.round(best.s[1] / best.n), Math.round(best.s[2] / best.n)];
}

function flipX(img: RgbaImage): RgbaImage {
  const out = createImage(img.width, img.height);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const s = (y * img.width + x) * 4;
      const d = (y * img.width + (img.width - 1 - x)) * 4;
      for (let k = 0; k < 4; k++) out.data[d + k] = img.data[s + k]!;
    }
  }
  return out;
}

function alphaBounds(img: RgbaImage, threshold = 8): Rect | null {
  let x0 = img.width;
  let y0 = img.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.data[(y * img.width + x) * 4 + 3]! < threshold) continue;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/**
 * Cuts a feature out of a picture: soft key against the skin, colour un-mixing, edge-touching
 * strays dropped, enclosed holes (highlights) kept, faint specks away from the drawing removed,
 * trimmed to its drawing (+2 px).
 */
export function keyFeature(src: RgbaImage, box: FeatureBox, opts: KeyOptions = {}): KeyedFeature {
  const notes: string[] = [];
  const r = {
    x: Math.max(0, Math.round(box.x)),
    y: Math.max(0, Math.round(box.y)),
    width: 0,
    height: 0,
  };
  r.width = Math.max(1, Math.min(src.width - r.x, Math.round(box.width)));
  r.height = Math.max(1, Math.min(src.height - r.y, Math.round(box.height)));
  const skin = opts.skin ?? borderSkin(src, r);
  const [t0, t1] = opts.soft ?? [20, 70];
  const crop = cropImage(src, r);
  const W = crop.width;
  const H = crop.height;
  const n = W * H;
  const lasso = box.lasso && box.lasso.length >= 3 ? box.lasso.map(([x, y]) => ({ x: x - r.x, y: y - r.y })) : null;
  const alpha = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (lasso && !pointInPolygon({ x: (i % W) + 0.5, y: Math.floor(i / W) + 0.5 }, lasso)) continue;
    const d = Math.hypot(crop.data[i * 4]! - skin[0], crop.data[i * 4 + 1]! - skin[1], crop.data[i * 4 + 2]! - skin[2]);
    alpha[i] = crop.data[i * 4 + 3]! < 128 ? 0 : Math.max(0, Math.min(1, (d - t0) / (t1 - t0)));
  }
  // strong drawing: components, optionally without the ones entering from the box edge
  const strong = new Uint8Array(n);
  for (let i = 0; i < n; i++) strong[i] = alpha[i]! >= 0.5 ? 1 : 0;
  const lab = labelComponents(W, H, strong, 8);
  const touches = new Set<number>();
  for (let x = 0; x < W; x++) {
    touches.add(lab.labels[x]!);
    touches.add(lab.labels[(H - 1) * W + x]!);
  }
  for (let y = 0; y < H; y++) {
    touches.add(lab.labels[y * W]!);
    touches.add(lab.labels[y * W + W - 1]!);
  }
  touches.delete(0);
  let total = 0;
  let inner = 0;
  for (const c of lab.components) {
    total += c.area;
    if (!touches.has(c.label)) inner += c.area;
  }
  let drop = new Set<number>();
  if (opts.dropEdge !== false && !lasso && touches.size) {
    if (inner >= total * 0.35) {
      drop = touches;
      notes.push(`Dropped ${touches.size} drawing(s) entering from the box edge (hair, face outline).`);
    } else notes.push('The drawing touches the edge of the box — kept everything; give it a little margin.');
  }
  // tiny specks (noise) go too
  for (const c of lab.components) if (c.area < Math.max(3, total * 0.004)) drop.add(c.label);
  const keep = new Uint8Array(n);
  for (let i = 0; i < n; i++) keep[i] = strong[i] && !drop.has(lab.labels[i]!) ? 1 : 0;
  // holes enclosed by the drawing (iris highlights, eye whites) are part of it
  const outside = new Uint8Array(n);
  for (let i = 0; i < n; i++) outside[i] = keep[i] ? 0 : 1;
  const holes = labelComponents(W, H, outside, 4);
  const open = new Set<number>();
  for (let x = 0; x < W; x++) {
    open.add(holes.labels[x]!);
    open.add(holes.labels[(H - 1) * W + x]!);
  }
  for (let y = 0; y < H; y++) {
    open.add(holes.labels[y * W]!);
    open.add(holes.labels[y * W + W - 1]!);
  }
  const isHole = (i: number) => !keep[i] && holes.labels[i]! > 0 && !open.has(holes.labels[i]!);
  // soft pixels survive only next to kept drawing (no blush patches / box-shaped haze)
  const near = new Uint8Array(n);
  const R = 2;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!keep[y * W + x]) continue;
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < W && yy < H) near[yy * W + xx] = 1;
        }
      }
    }
  }
  const out = createImage(W, H);
  for (let i = 0; i < n; i++) {
    let a = alpha[i]!;
    if (isHole(i)) a = 1;
    else if (strong[i] && !keep[i]) a = 0;
    else if (!keep[i] && !near[i]) a = 0;
    if (a <= 0.02) continue;
    for (let k = 0; k < 3; k++) {
      const c = crop.data[i * 4 + k]!;
      // un-mix: the pixel is a·ink + (1−a)·skin
      out.data[i * 4 + k] = isHole(i) || a >= 0.999 ? c : Math.max(0, Math.min(255, Math.round((c - (1 - a) * skin[k]!) / a)));
    }
    out.data[i * 4 + 3] = Math.round(a * 255);
  }
  const b = alphaBounds(out);
  if (!b) return { image: createImage(4, 4), skin, ink: [40, 25, 20, 255], center: { x: r.x + W / 2, y: r.y + H / 2 }, notes: [...notes, 'Nothing but skin in the box.'] };
  const pad = 2;
  const trimmed = createImage(b.width + pad * 2, b.height + pad * 2);
  compositeOver(trimmed, cropImage(out, b), pad, pad);
  // ink: mean of the darkest quarter of the solid pixels
  const dark: number[] = [];
  for (let i = 0; i < trimmed.width * trimmed.height; i++) if (trimmed.data[i * 4 + 3]! > 230) dark.push(i);
  dark.sort((p, q) => lum(trimmed.data[p * 4]!, trimmed.data[p * 4 + 1]!, trimmed.data[p * 4 + 2]!) - lum(trimmed.data[q * 4]!, trimmed.data[q * 4 + 1]!, trimmed.data[q * 4 + 2]!));
  const ink: Rgba = [40, 25, 20, 255];
  const m = dark.slice(0, Math.max(1, Math.ceil(dark.length / 4)));
  if (dark.length) for (let k = 0; k < 3; k++) ink[k] = Math.round(m.reduce((s, i) => s + trimmed.data[i * 4 + k]!, 0) / m.length);
  return { image: box.flip ? flipX(trimmed) : trimmed, skin, ink, center: { x: r.x + b.x + b.width / 2, y: r.y + b.y + b.height / 2 }, notes };
}

// ---------------------------------------------------------------------------
// Deriving expressions from one drawing
// ---------------------------------------------------------------------------

function sample(img: RgbaImage, fx: number, fy: number, acc: Float64Array): void {
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  acc[0] = acc[1] = acc[2] = acc[3] = 0;
  for (let j = 0; j < 2; j++) {
    const yy = y0 + j;
    if (yy < 0 || yy >= img.height) continue;
    for (let i = 0; i < 2; i++) {
      const xx = x0 + i;
      if (xx < 0 || xx >= img.width) continue;
      const w = (j ? ty : 1 - ty) * (i ? tx : 1 - tx);
      const p = (yy * img.width + xx) * 4;
      const a = (img.data[p + 3]! / 255) * w;
      acc[0] += img.data[p]! * a;
      acc[1] += img.data[p + 1]! * a;
      acc[2] += img.data[p + 2]! * a;
      acc[3] += a;
    }
  }
}

/** Inverse-mapped warp: `map(x, y)` gives the source point of each output pixel (pixel centres). */
function warp(img: RgbaImage, W: number, H: number, map: (x: number, y: number) => [number, number]): RgbaImage {
  const out = createImage(W, H);
  const acc = new Float64Array(4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [sx, sy] = map(x + 0.5, y + 0.5);
      sample(img, sx - 0.5, sy - 0.5, acc);
      if (acc[3]! <= 1e-4) continue;
      const d = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) out.data[d + k] = Math.max(0, Math.min(255, Math.round(acc[k]! / acc[3]!)));
      out.data[d + 3] = Math.round(Math.min(1, acc[3]!) * 255);
    }
  }
  return out;
}

/** Draws vector strokes on top of an image (same size). */
function paintOver(img: RgbaImage, draw: (p: Painter) => void): RgbaImage {
  const p = new Painter(img.width, img.height);
  p.img.data.set(img.data);
  draw(p);
  return p.img;
}

interface Geometry {
  /** Drawing bounds in the (padded) canvas. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Typical stroke thickness (px). */
  stroke: number;
}

/** Solid, dark pixel (ink — not a pale lid crease, eye white or lip colour). */
function inkAt(img: RgbaImage, x: number, y: number): boolean {
  const i = (y * img.width + x) * 4;
  return img.data[i + 3]! >= 128 && lum(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!) < 110;
}

function measure(img: RgbaImage): Geometry {
  const b = alphaBounds(img, 96) ?? { x: 0, y: 0, width: img.width, height: img.height };
  // stroke: median vertical run of ink from the top of the ink in each column
  const runs: number[] = [];
  for (let x = b.x; x < b.x + b.width; x++) {
    let y = b.y;
    while (y < b.y + b.height && !inkAt(img, x, y)) y++;
    let run = 0;
    while (y + run < b.y + b.height && inkAt(img, x, y + run)) run++;
    if (run > 0 && run < b.height * 0.45) runs.push(run);
  }
  runs.sort((a, c) => a - c);
  const stroke = runs.length ? runs[Math.floor(runs.length / 2)]! : Math.max(2, b.height * 0.1);
  return { x0: b.x, y0: b.y, x1: b.x + b.width, y1: b.y + b.height, stroke };
}

/** Pads an image so derived expressions (bent, opened, raised) fit on one shared canvas. */
function padded(img: RgbaImage, px: number, py: number): RgbaImage {
  const out = createImage(img.width + px * 2, img.height + py * 2);
  compositeOver(out, img, px, py);
  return out;
}

/** The upper lid of an eye drawing as a smooth centre line + thickness per column. */
interface LidProfile {
  xs: number[];
  ys: number[];
  th: number[];
}

/**
 * Traces the upper lid: for every column, the ink run from the top of the drawing, capped at the
 * typical lid thickness (the iris below it is not part of the lid); gaps are bridged, the line and
 * its thickness smoothed, and both ends tapered like a brush stroke.
 */
function lidProfile(img: RgbaImage, g: Geometry): LidProfile | null {
  const cap = Math.max(2, Math.round(g.stroke * 1.25));
  const xs: number[] = [];
  const ys: number[] = [];
  const th: number[] = [];
  for (let x = g.x0; x < g.x1; x++) {
    let y = g.y0;
    while (y < g.y1 && !inkAt(img, x, y)) y++;
    if (y >= g.y1 || y > g.y0 + (g.y1 - g.y0) * 0.6) continue;
    let run = 0;
    while (y + run < g.y1 && run < cap && inkAt(img, x, y + run)) run++;
    xs.push(x + 0.5);
    ys.push(y + run / 2);
    th.push(run);
  }
  if (xs.length < 4) return null;
  const win = Math.max(1, Math.round(xs.length / 14));
  const smooth = (v: number[]) =>
    v.map((_, i) => {
      let s = 0;
      let n = 0;
      for (let k = Math.max(0, i - win); k <= Math.min(v.length - 1, i + win); k++) {
        s += v[k]!;
        n++;
      }
      return s / n;
    });
  const sy = smooth(ys);
  const st = smooth(th);
  // taper the last ~12 % at both ends
  const n = xs.length;
  const tip = Math.max(2, Math.round(n * 0.12));
  for (let i = 0; i < n; i++) {
    const e = Math.min(i, n - 1 - i);
    if (e < tip) st[i] = st[i]! * (0.35 + 0.65 * (e / tip));
  }
  return { xs, ys: sy, th: st };
}

function lidPath(l: LidProfile, yOf: (i: number) => number): Path {
  const top: Array<[number, number]> = [];
  const bot: Array<[number, number]> = [];
  for (let i = 0; i < l.xs.length; i++) {
    const y = yOf(i);
    top.push([l.xs[i]!, y - l.th[i]! / 2]);
    bot.push([l.xs[i]!, y + l.th[i]! / 2]);
  }
  return polyPath([...top, ...bot.reverse()]);
}

/** Clears the pixels above a line given per column (soft, 1 px). */
function clipAboveCurve(img: RgbaImage, lineAt: (x: number) => number): RgbaImage {
  const out = createImage(img.width, img.height);
  out.data.set(img.data);
  for (let x = 0; x < img.width; x++) {
    const ly = lineAt(x + 0.5);
    for (let y = 0; y < img.height; y++) {
      const cov = Math.max(0, Math.min(1, y + 0.5 - ly + 0.5));
      const i = (y * img.width + x) * 4 + 3;
      out.data[i] = Math.round(out.data[i]! * cov);
    }
  }
  return out;
}

function over(...layers: RgbaImage[]): RgbaImage {
  const out = createImage(layers[0]!.width, layers[0]!.height);
  for (const l of layers) compositeOver(out, l, 0, 0);
  return out;
}

function spiralPath(cx: number, cy: number, r: number): Path {
  const path = new Path();
  const n = 90;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = t * 2.4 * Math.PI * 2;
    const x = cx + Math.cos(a) * r * t;
    const y = cy + Math.sin(a) * r * t;
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
  return path;
}

/**
 * Expressions for an eye drawing (`inner` = the side of the nose: right for the screen-left eye).
 * blink = the upper lid turned upside down (a closed eye, lashes down), happy = the lid as an arch,
 * angry / sad = the eye under a slanted lid, surprised = a little bigger, hurt = a chevron toward
 * the nose, dizzy = a spiral — all in the drawing's own ink and stroke weight.
 */
export function deriveEyeVariants(idle0: RgbaImage, ink: Rgba, inner: 'left' | 'right' = 'right'): Record<string, RgbaImage> {
  const idle = padded(idle0, Math.round(idle0.width * 0.08), Math.round(idle0.height * 0.14));
  const g = measure(idle);
  const w = g.x1 - g.x0;
  const h = g.y1 - g.y0;
  const cx = (g.x0 + g.x1) / 2;
  const cy = (g.y0 + g.y1) / 2;
  const lw = Math.max(2, g.stroke);
  const dir = inner === 'right' ? 1 : -1;
  const blank = () => createImage(idle.width, idle.height);
  const lid = lidProfile(idle, g);
  const out: Record<string, RgbaImage> = { idle };
  if (lid) {
    const mean = lid.ys.reduce((s2, v) => s2 + v, 0) / lid.ys.length;
    // closed: the lid turned upside down (∪), a little below the eye's middle; happy: the lid (∩)
    out['blink'] = paintOver(blank(), (p) => p.fill(lidPath(lid, (i) => cy + h * 0.1 + (mean - lid.ys[i]!)), ink));
    out['happy'] = paintOver(blank(), (p) => p.fill(lidPath(lid, (i) => cy + h * 0.12 + (lid.ys[i]! - mean) * 1.1), ink));
    // angry / sad: the lid comes down over the eye, slanted (angry: lower toward the nose)
    const lowered = (drop: number, innerDrop: number): RgbaImage => {
      const at = (x: number, y0: number) => y0 + h * drop + h * innerDrop * (((x - cx) / (w / 2)) * dir);
      const yOf = (i: number) => at(lid.xs[i]!, lid.ys[i]!);
      const lineAt = (x: number) => {
        // lid centre line at any column (clamped to the traced range)
        let k = 0;
        while (k < lid.xs.length - 1 && lid.xs[k]! < x) k++;
        return yOf(k);
      };
      const cut = clipAboveCurve(idle, lineAt);
      return paintOver(cut, (p) => p.fill(lidPath(lid, yOf), ink));
    };
    out['angry'] = lowered(0.2, 0.12);
    out['sad'] = lowered(0.16, -0.12);
  }
  const grow = 1.1;
  out['surprised'] = warp(idle, idle.width, idle.height, (x, y) => [cx + (x - cx) / grow, cy + (y - cy) / grow]);
  out['hurt'] = paintOver(blank(), (p) =>
    p.stroke(polyPath([[cx - dir * w * 0.3, cy - h * 0.25], [cx + dir * w * 0.25, cy], [cx - dir * w * 0.3, cy + h * 0.25]], false), ink, Math.max(2, lw * 0.55))
  );
  out['dizzy'] = paintOver(blank(), (p) => p.stroke(spiralPath(cx, cy, Math.min(w, h) * 0.42), ink, Math.max(2, lw * 0.35)));
  return out;
}

/**
 * Expressions for a mouth drawing: happy / sad bend the corners up / down, talk and surprised open
 * it (the lower half moves down over a dark opening), angry = a tight frown, hurt = clenched teeth,
 * dizzy = a wobble.
 */
export function deriveMouthVariants(idle0: RgbaImage, ink: Rgba): Record<string, RgbaImage> {
  const idle = padded(idle0, Math.round(idle0.width * 0.1), Math.round(idle0.height * 0.5));
  const g = measure(idle);
  const w = g.x1 - g.x0;
  const h = g.y1 - g.y0;
  const cx = (g.x0 + g.x1) / 2;
  const hw = w / 2;
  // the lip line: the row with the most dark ink through the middle of the mouth
  let split = (g.y0 + g.y1) / 2;
  let best = -1;
  for (let y = g.y0; y < g.y1; y++) {
    let s = 0;
    for (let x = Math.round(cx - hw * 0.6); x < cx + hw * 0.6; x++) {
      const i = (y * idle.width + x) * 4;
      if (idle.data[i + 3]! > 128 && lum(idle.data[i]!, idle.data[i + 1]!, idle.data[i + 2]!) < 90) s++;
    }
    if (s > best) {
      best = s;
      split = y;
    }
  }
  const bend = (amount: number) =>
    warp(idle, idle.width, idle.height, (x, y) => {
      const t = Math.max(-1.2, Math.min(1.2, (x - cx) / hw));
      return [x, y + amount * h * t * t];
    });
  // where the mouth opens, per column: just under the lip line (it curves), else the split row
  const reach = Math.max(2, Math.round(g.stroke * 1.5));
  const cutAt = new Float32Array(idle.width);
  for (let x = 0; x < idle.width; x++) {
    let y = Math.round(split) - reach;
    while (y < split + reach && !inkAt(idle, x, Math.max(0, y))) y++;
    if (y >= split + reach) {
      cutAt[x] = split + Math.max(1, g.stroke * 0.6);
      continue;
    }
    while (y < idle.height - 1 && inkAt(idle, x, y)) y++;
    // and past the stroke's soft lower edge
    const soft = (yy: number) => {
      const i = (yy * idle.width + x) * 4;
      return idle.data[i + 3]! > 40 && lum(idle.data[i]!, idle.data[i + 1]!, idle.data[i + 2]!) < 150;
    };
    while (y < idle.height - 1 && soft(y)) y++;
    cutAt[x] = y + 0.5;
  }
  // smooth it a little so the opening's edge is a clean curve
  const cutS = cutAt.map((_, x) => {
    let s2 = 0;
    let n = 0;
    for (let k = Math.max(0, x - 3); k <= Math.min(idle.width - 1, x + 3); k++) {
      s2 += cutAt[k]!;
      n++;
    }
    return s2 / n;
  });
  const cutOf = (x: number) => cutS[Math.max(0, Math.min(idle.width - 1, Math.floor(x)))]!;
  const opened = (gap: number, squeeze: number, teeth: boolean): RgbaImage => {
    const cut = cutOf(cx);
    const top = warp(idle, idle.width, idle.height, (x, y) => {
      const sx = cx + (x - cx) / squeeze;
      return y < cutOf(sx) ? [sx, y] : [-99, -99];
    });
    const bottom = warp(idle, idle.width, idle.height, (x, y) => {
      const sx = cx + (x - cx) / squeeze;
      return y - gap >= cutOf(sx) ? [sx, y - gap] : [-99, -99];
    });
    const hole = paintOver(createImage(idle.width, idle.height), (p) => {
      const rx = hw * squeeze * 0.8;
      const shape = new Path().moveTo(cx - rx, cut - 1).quadTo(cx, cut - gap * 0.1, cx + rx, cut - 1).quadTo(cx, cut + gap * 2.1, cx - rx, cut - 1).close();
      p.fill(shape, [91, 33, 33, 255]);
      if (teeth) {
        p.setClip(shape);
        p.fill(polyPath([[0, 0], [idle.width, 0], [idle.width, cut + gap * 0.55], [0, cut + gap * 0.55]]), [255, 253, 248, 255]);
        p.setClip(null);
      }
    });
    return over(hole, bottom, top);
  };
  const gap = Math.max(3, h * 0.32);
  return {
    idle,
    happy: bend(-0.32),
    sad: bend(0.26),
    angry: opened(Math.max(2, h * 0.14), 0.9, true),
    talk: opened(gap, 1, false),
    surprised: opened(gap * 1.5, 0.72, false),
    hurt: opened(Math.max(2, h * 0.2), 1, true),
    dizzy: warp(idle, idle.width, idle.height, (x, y) => [x, y + Math.sin(((x - cx) / hw) * Math.PI * 1.5) * h * 0.12]),
  };
}

// ---------------------------------------------------------------------------
// Face set from a picture
// ---------------------------------------------------------------------------

export interface PictureFaceSetRequest {
  id: string;
  name: string;
  feature: FaceFeature;
  /** The screen-left eye / brow (or the nose / mouth). */
  box: FeatureBox;
  /** Eyes / brows: the screen-right one as drawn (a pair set); omitted = mirror the left one. */
  right?: FeatureBox;
  /** Width of the face (cheek to cheek) in the picture: sets `size` relative to the head. */
  faceWidth?: number;
  key?: KeyOptions;
  /** Derive the other expressions (default true). */
  derive?: boolean;
  /** Where the art came from (stored on the set). */
  source?: string;
}

export interface PictureFaceSet {
  def: FaceSetDefinition;
  sprites: Array<{ name: string; image: RgbaImage }>;
  /** Centres of the drawings in picture pixels (for placing the set on the head). */
  anchors: { left: { x: number; y: number }; right?: { x: number; y: number } };
  notes: string[];
}

const DEFAULT_SIZE: Record<FaceFeature, number> = { eyes: 0.2, brows: 0.24, nose: 0.08, mouth: 0.22 };

/** Upscales small crops so derived strokes stay smooth when the studio zooms in on the head. */
function upscale(img: RgbaImage, target = 128): RgbaImage {
  const k = Math.max(1, Math.min(4, target / Math.max(1, img.width)));
  return k <= 1.05 ? img : resizeImage(img, Math.round(img.width * k), Math.round(img.height * k));
}

export function faceSetFromPicture(src: RgbaImage, req: PictureFaceSetRequest): PictureFaceSet {
  const notes: string[] = [];
  const left = keyFeature(src, req.box, req.key);
  const anchors: PictureFaceSet['anchors'] = { left: left.center };
  notes.push(...left.notes);
  const derive = req.derive !== false;
  const build = (k: KeyedFeature, inner: 'left' | 'right'): Record<string, RgbaImage> => {
    const img = upscale(k.image);
    if (!derive) return { idle: img };
    if (req.feature === 'eyes') return deriveEyeVariants(img, k.ink, inner);
    if (req.feature === 'mouth') return deriveMouthVariants(img, k.ink);
    return { idle: img };
  };
  const leftV = build(left, 'right');
  const sprites: Array<{ name: string; image: RgbaImage }> = [];
  const variants: Record<string, string> = {};
  for (const [e, img] of Object.entries(leftV)) {
    sprites.push({ name: e, image: img });
    variants[e] = e;
  }
  const idle = leftV['idle']!;
  const scale0 = idle.width / Math.max(1, left.image.width);
  const def: FaceSetDefinition = {
    id: req.id,
    feature: req.feature,
    name: req.name,
    spriteRoot: `FaceParts/${req.id}`,
    variants,
    ...(req.feature === 'eyes' || req.feature === 'brows' ? { mirror: true } : {}),
    size: DEFAULT_SIZE[req.feature],
    aspect: Math.round((idle.height / idle.width) * 1000) / 1000,
    tags: ['picture'],
    ...(req.source ? { source: req.source } : {}),
  };
  if (req.faceWidth && req.faceWidth > 0) {
    // drawn width of the sprite (its canvas, incl. padding) relative to the face
    def.size = Math.max(0.02, Math.min(1, Math.round((idle.width / scale0 / req.faceWidth) * 1000) / 1000));
  }
  if (req.right && (req.feature === 'eyes' || req.feature === 'brows')) {
    const right = keyFeature(src, req.right, { ...req.key, skin: req.key?.skin ?? left.skin });
    anchors.right = right.center;
    notes.push(...right.notes.map((s) => `Right: ${s}`));
    const rightV = build(right, 'left');
    const rv: Record<string, string> = {};
    for (const [e, img] of Object.entries(rightV)) {
      sprites.push({ name: `${e}_r`, image: img });
      rv[e] = `${e}_r`;
    }
    const ridle = rightV['idle']!;
    const rscale0 = ridle.width / Math.max(1, right.image.width);
    // same source scale on both sides: the right sprite's width relative to the left one's
    def.right = {
      variants: rv,
      aspect: Math.round((ridle.height / ridle.width) * 1000) / 1000,
      scale: Math.round((ridle.width / rscale0 / (idle.width / scale0)) * 1000) / 1000,
    };
  }
  return { def, sprites, anchors, notes };
}
