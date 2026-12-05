import zlib from 'node:zlib';
import type { RgbaImage } from '../slicer.ts';

export type { RgbaImage };

/**
 * Single-channel 8-bit mask (row-major, length = width * height).
 * 0 = empty, 255 = fully covered; intermediate values are soft coverage.
 */
export interface Mask {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export function createImage(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

export function createMask(width: number, height: number, fill = 0): Mask {
  const data = new Uint8Array(width * height);
  if (fill !== 0) data.fill(fill);
  return { width, height, data };
}

export function cloneImage(img: RgbaImage): RgbaImage {
  return { width: img.width, height: img.height, data: new Uint8Array(img.data) };
}

export function cloneMask(mask: Mask): Mask {
  return { width: mask.width, height: mask.height, data: new Uint8Array(mask.data) };
}

/** Returns the alpha channel of an image as a mask. */
export function alphaOf(img: RgbaImage): Mask {
  const out = createMask(img.width, img.height);
  for (let i = 0, j = 3; i < out.data.length; i++, j += 4) out.data[i] = img.data[j]!;
  return out;
}

/** Returns a copy of `img` whose alpha channel is replaced by `mask`. */
export function withAlpha(img: RgbaImage, mask: Mask): RgbaImage {
  const out = cloneImage(img);
  for (let i = 0, j = 3; i < mask.data.length; i++, j += 4) out.data[j] = mask.data[i]!;
  return out;
}

export function countMask(mask: Mask, threshold = 128): number {
  let n = 0;
  for (let i = 0; i < mask.data.length; i++) if (mask.data[i]! >= threshold) n++;
  return n;
}

export function maskBounds(mask: Mask, threshold = 1): Rect | null {
  let minX = mask.width;
  let minY = mask.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < mask.height; y++) {
    const row = y * mask.width;
    for (let x = 0; x < mask.width; x++) {
      if (mask.data[row + x]! >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export function cropImage(img: RgbaImage, r: Rect): RgbaImage {
  const out = createImage(r.width, r.height);
  for (let y = 0; y < r.height; y++) {
    const sy = r.y + y;
    if (sy < 0 || sy >= img.height) continue;
    for (let x = 0; x < r.width; x++) {
      const sx = r.x + x;
      if (sx < 0 || sx >= img.width) continue;
      const s = (sy * img.width + sx) * 4;
      const d = (y * r.width + x) * 4;
      out.data[d] = img.data[s]!;
      out.data[d + 1] = img.data[s + 1]!;
      out.data[d + 2] = img.data[s + 2]!;
      out.data[d + 3] = img.data[s + 3]!;
    }
  }
  return out;
}

export function cropMask(mask: Mask, r: Rect): Mask {
  const out = createMask(r.width, r.height);
  for (let y = 0; y < r.height; y++) {
    const sy = r.y + y;
    if (sy < 0 || sy >= mask.height) continue;
    for (let x = 0; x < r.width; x++) {
      const sx = r.x + x;
      if (sx < 0 || sx >= mask.width) continue;
      out.data[y * r.width + x] = mask.data[sy * mask.width + sx]!;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Distance transforms & morphology
// ---------------------------------------------------------------------------

const INF = 1e20;

/** 1D squared-distance lower envelope (Felzenszwalb & Huttenlocher). */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    const dq = q - v[k]!;
    d[q] = dq * dq + f[v[k]!]!;
  }
}

/**
 * Exact Euclidean distance (in pixels) from every pixel to the nearest seed
 * pixel (`seeds[i] !== 0`). Seeds have distance 0. Meijster-style: a
 * cache-friendly vertical scan followed by a lower-envelope pass along rows.
 */
export function distanceFromSeeds(width: number, height: number, seeds: Uint8Array): Float32Array {
  const n = width * height;
  const BIG = width + height + 1;
  const g = new Float64Array(n);
  for (let x = 0; x < width; x++) g[x] = seeds[x] ? 0 : BIG;
  for (let y = 1; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      g[i] = seeds[i] ? 0 : g[i - width]! + 1;
    }
  }
  for (let y = height - 2; y >= 0; y--) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const below = g[i + width]! + 1;
      if (below < g[i]!) g[i] = below;
    }
  }
  const f = new Float64Array(width);
  const d = new Float64Array(width);
  const v = new Int32Array(width);
  const z = new Float64Array(width + 1);
  const out = new Float32Array(n);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const gv = g[row + x]!;
      f[x] = gv >= BIG ? INF : gv * gv;
    }
    edt1d(f, width, d, v, z);
    for (let x = 0; x < width; x++) out[row + x] = Math.sqrt(d[x]!);
  }
  return out;
}

/** Closure-based convenience wrapper around {@link distanceFromSeeds}. */
export function distanceTransform(
  width: number,
  height: number,
  isSeed: (index: number) => boolean
): Float32Array {
  const seeds = new Uint8Array(width * height);
  for (let i = 0; i < seeds.length; i++) seeds[i] = isSeed(i) ? 1 : 0;
  return distanceFromSeeds(width, height, seeds);
}

/** Distance from each pixel to the nearest "on" pixel (mask >= threshold). */
export function distanceToMask(mask: Mask, threshold = 128): Float32Array {
  const seeds = new Uint8Array(mask.data.length);
  for (let i = 0; i < seeds.length; i++) seeds[i] = mask.data[i]! >= threshold ? 1 : 0;
  return distanceFromSeeds(mask.width, mask.height, seeds);
}

/** Distance from each "on" pixel to the nearest "off" pixel (inside depth). */
export function distanceInsideMask(mask: Mask, threshold = 128): Float32Array {
  const seeds = new Uint8Array(mask.data.length);
  for (let i = 0; i < seeds.length; i++) seeds[i] = mask.data[i]! < threshold ? 1 : 0;
  return distanceFromSeeds(mask.width, mask.height, seeds);
}

/** Disk dilation by `radius` pixels (binary output). */
export function dilate(mask: Mask, radius: number): Mask {
  const out = createMask(mask.width, mask.height);
  if (radius <= 0) {
    for (let i = 0; i < out.data.length; i++) out.data[i] = mask.data[i]! >= 128 ? 255 : 0;
    return out;
  }
  const dist = distanceToMask(mask);
  for (let i = 0; i < out.data.length; i++) out.data[i] = dist[i]! <= radius ? 255 : 0;
  return out;
}

/** Disk erosion by `radius` pixels (binary output). */
export function erode(mask: Mask, radius: number): Mask {
  const out = createMask(mask.width, mask.height);
  if (radius <= 0) {
    for (let i = 0; i < out.data.length; i++) out.data[i] = mask.data[i]! >= 128 ? 255 : 0;
    return out;
  }
  const dist = distanceInsideMask(mask);
  for (let i = 0; i < out.data.length; i++) out.data[i] = dist[i]! > radius ? 255 : 0;
  return out;
}

// ---------------------------------------------------------------------------
// Connected components
// ---------------------------------------------------------------------------

export interface ComponentInfo {
  label: number;
  area: number;
  bounds: Rect;
  centroid: Point;
}

export interface ComponentLabels {
  width: number;
  height: number;
  /** 0 = background, 1..n = component labels */
  labels: Int32Array;
  components: ComponentInfo[];
}

/**
 * Labels connected regions of pixels where `isOn(index)` is true.
 * Uses 8-connectivity by default (better for thin anti-aliased strokes).
 */
export function labelComponents(
  width: number,
  height: number,
  isOnInput: Uint8Array | ((index: number) => boolean),
  connectivity: 4 | 8 = 8
): ComponentLabels {
  let on: Uint8Array;
  if (typeof isOnInput === 'function') {
    on = new Uint8Array(width * height);
    for (let i = 0; i < on.length; i++) on[i] = isOnInput(i) ? 1 : 0;
  } else {
    on = isOnInput;
  }
  const labels = new Int32Array(width * height);
  const components: ComponentInfo[] = [];
  const queue = new Int32Array(width * height);
  let next = 1;
  for (let start = 0; start < labels.length; start++) {
    if (labels[start] !== 0 || on[start] === 0) continue;
    const label = next++;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    labels[start] = label;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let sumX = 0;
    let sumY = 0;
    while (head < tail) {
      const idx = queue[head++]!;
      const x = idx % width;
      const y = (idx - x) / width;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (connectivity === 4 && dx !== 0 && dy !== 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const n = ny * width + nx;
          if (labels[n] !== 0 || on[n] === 0) continue;
          labels[n] = label;
          queue[tail++] = n;
        }
      }
    }
    components.push({
      label,
      area: tail,
      bounds: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
      centroid: { x: sumX / tail, y: sumY / tail },
    });
  }
  return { width, height, labels, components };
}

// ---------------------------------------------------------------------------
// Resampling (premultiplied alpha, so transparent edges never bleed grey halos)
// ---------------------------------------------------------------------------

function sampleBilinearPremul(img: RgbaImage, fx: number, fy: number, out: Float64Array): void {
  const { width: w, height: h, data } = img;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  out[0] = out[1] = out[2] = out[3] = 0;
  for (let j = 0; j < 2; j++) {
    const yy = y0 + j;
    if (yy < 0 || yy >= h) continue;
    const wy = j === 0 ? 1 - ty : ty;
    for (let i = 0; i < 2; i++) {
      const xx = x0 + i;
      if (xx < 0 || xx >= w) continue;
      const wgt = wy * (i === 0 ? 1 - tx : tx);
      if (wgt === 0) continue;
      const p = (yy * w + xx) * 4;
      const a = data[p + 3]! / 255;
      out[0] += data[p]! * a * wgt;
      out[1] += data[p + 1]! * a * wgt;
      out[2] += data[p + 2]! * a * wgt;
      out[3] += a * wgt;
    }
  }
}

function writeUnpremul(dst: Uint8Array, d: number, acc: Float64Array): void {
  const a = acc[3]!;
  if (a <= 1e-6) {
    dst[d] = dst[d + 1] = dst[d + 2] = dst[d + 3] = 0;
    return;
  }
  dst[d] = Math.max(0, Math.min(255, Math.round(acc[0]! / a)));
  dst[d + 1] = Math.max(0, Math.min(255, Math.round(acc[1]! / a)));
  dst[d + 2] = Math.max(0, Math.min(255, Math.round(acc[2]! / a)));
  dst[d + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
}

/**
 * Resizes an image. Uses bilinear sampling when enlarging and area averaging
 * (box filter) when shrinking, both in premultiplied-alpha space.
 */
export function resizeImage(img: RgbaImage, newW: number, newH: number): RgbaImage {
  const out = createImage(Math.max(1, newW), Math.max(1, newH));
  const sx = img.width / out.width;
  const sy = img.height / out.height;
  const acc = new Float64Array(4);
  if (sx <= 1 && sy <= 1) {
    for (let y = 0; y < out.height; y++) {
      for (let x = 0; x < out.width; x++) {
        sampleBilinearPremul(img, (x + 0.5) * sx - 0.5, (y + 0.5) * sy - 0.5, acc);
        writeUnpremul(out.data, (y * out.width + x) * 4, acc);
      }
    }
    return out;
  }
  for (let y = 0; y < out.height; y++) {
    const y0 = y * sy;
    const y1 = Math.min(img.height, (y + 1) * sy);
    for (let x = 0; x < out.width; x++) {
      const x0 = x * sx;
      const x1 = Math.min(img.width, (x + 1) * sx);
      acc[0] = acc[1] = acc[2] = acc[3] = 0;
      let total = 0;
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
        const wy = Math.min(yy + 1, y1) - Math.max(yy, y0);
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
          const wx = Math.min(xx + 1, x1) - Math.max(xx, x0);
          const wgt = wx * wy;
          const p = (yy * img.width + xx) * 4;
          const a = img.data[p + 3]! / 255;
          acc[0] += img.data[p]! * a * wgt;
          acc[1] += img.data[p + 1]! * a * wgt;
          acc[2] += img.data[p + 2]! * a * wgt;
          acc[3] += a * wgt;
          total += wgt;
        }
      }
      if (total > 0) {
        acc[0] /= total;
        acc[1] /= total;
        acc[2] /= total;
        acc[3] /= total;
      }
      writeUnpremul(out.data, (y * out.width + x) * 4, acc);
    }
  }
  return out;
}

/**
 * Rotates an image by `angleDeg` (clockwise on screen) around `pivot`,
 * expanding the canvas so nothing is clipped. Returns the new image and where
 * the pivot landed in it.
 */
export function rotateImageExpand(
  img: RgbaImage,
  angleDeg: number,
  pivot: Point
): { image: RgbaImage; pivot: Point } {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const corners = [
    { x: 0, y: 0 },
    { x: img.width, y: 0 },
    { x: 0, y: img.height },
    { x: img.width, y: img.height },
  ].map((c) => {
    const dx = c.x - pivot.x;
    const dy = c.y - pivot.y;
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
  });
  // snap away float noise (cos 90° ≠ 0 exactly) before taking bounds
  const eps = 1e-6;
  const minX = Math.floor(Math.min(...corners.map((c) => c.x)) + eps);
  const minY = Math.floor(Math.min(...corners.map((c) => c.y)) + eps);
  const maxX = Math.ceil(Math.max(...corners.map((c) => c.x)) - eps);
  const maxY = Math.ceil(Math.max(...corners.map((c) => c.y)) - eps);
  const out = createImage(maxX - minX, maxY - minY);
  const acc = new Float64Array(4);
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const rx = x + 0.5 + minX;
      const ry = y + 0.5 + minY;
      // inverse rotation
      const sx = rx * cos + ry * sin + pivot.x - 0.5;
      const sy = -rx * sin + ry * cos + pivot.y - 0.5;
      sampleBilinearPremul(img, sx, sy, acc);
      writeUnpremul(out.data, (y * out.width + x) * 4, acc);
    }
  }
  return { image: out, pivot: { x: -minX, y: -minY } };
}

/** Flips an image horizontally. */
export function flipImageX(img: RgbaImage): RgbaImage {
  const out = createImage(img.width, img.height);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const s = (y * img.width + x) * 4;
      const d = (y * img.width + (img.width - 1 - x)) * 4;
      out.data[d] = img.data[s]!;
      out.data[d + 1] = img.data[s + 1]!;
      out.data[d + 2] = img.data[s + 2]!;
      out.data[d + 3] = img.data[s + 3]!;
    }
  }
  return out;
}

/** Alpha-composites `src` over `dst` at integer offset (in place). */
export function compositeOver(dst: RgbaImage, src: RgbaImage, ox: number, oy: number): void {
  for (let y = 0; y < src.height; y++) {
    const dy = oy + y;
    if (dy < 0 || dy >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const dx = ox + x;
      if (dx < 0 || dx >= dst.width) continue;
      const s = (y * src.width + x) * 4;
      const sa = src.data[s + 3]! / 255;
      if (sa <= 0) continue;
      const d = (dy * dst.width + dx) * 4;
      const da = dst.data[d + 3]! / 255;
      const oa = sa + da * (1 - sa);
      for (let c = 0; c < 3; c++) {
        const v = (src.data[s + c]! * sa + dst.data[d + c]! * da * (1 - sa)) / Math.max(1e-6, oa);
        dst.data[d + c] = Math.round(v);
      }
      dst.data[d + 3] = Math.round(oa * 255);
    }
  }
}

// ---------------------------------------------------------------------------
// PNG encode / decode (zero dependency, node:zlib)
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * Encodes RGBA to PNG using adaptive per-row filtering (much smaller files
 * than filter-0 for painted art). `fast` trades size for speed for previews.
 */
export function encodePng(img: RgbaImage, fast = false): Uint8Array {
  const { width, height, data } = img;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  const candidates = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride));
  for (let y = 0; y < height; y++) {
    const cur = data.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? data.subarray((y - 1) * stride, y * stride) : null;
    let bestType = 0;
    let bestScore = Infinity;
    for (let type = 0; type < 5; type++) {
      if (fast && type !== 2 && !(type === 1 && y === 0)) continue;
      const row = candidates[type]!;
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= 4 ? cur[i - 4]! : 0;
        const b = prev ? prev[i]! : 0;
        const c = prev && i >= 4 ? prev[i - 4]! : 0;
        let pred = 0;
        if (type === 1) pred = a;
        else if (type === 2) pred = b;
        else if (type === 3) pred = (a + b) >> 1;
        else if (type === 4) {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        const v = (cur[i]! - pred) & 0xff;
        row[i] = v;
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) {
        bestScore = score;
        bestType = type;
      }
    }
    raw[y * (stride + 1)] = bestType;
    raw.set(candidates[bestType]!, y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw, { level: fast ? 1 : 6 });
  const parts = [
    new Uint8Array(PNG_SIGNATURE),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

export function isJpeg(bytes: Uint8Array): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8;
}

/** Decodes a non-interlaced PNG of any standard color type / bit depth to RGBA8. */
export function decodePng(bytes: Uint8Array): RgbaImage {
  if (!isPng(bytes)) throw new Error('Not a PNG file');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (off + 8 <= bytes.length) {
    const len = view.getUint32(off);
    const type = String.fromCharCode(bytes[off + 4]!, bytes[off + 5]!, bytes[off + 6]!, bytes[off + 7]!);
    const body = bytes.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = view.getUint32(off + 8);
      height = view.getUint32(off + 12);
      bitDepth = body[8]!;
      colorType = body[9]!;
      interlace = body[12]!;
    } else if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') trns = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (interlace !== 0) throw new Error('Interlaced PNGs are not supported');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType as 0 | 2 | 3 | 4 | 6];
  if (!channels) throw new Error(`Unsupported PNG color type ${colorType}`);
  const total = idat.reduce((s, c) => s + c.length, 0);
  const compressed = new Uint8Array(total);
  let p = 0;
  for (const c of idat) {
    compressed.set(c, p);
    p += c.length;
  }
  const raw = zlib.inflateSync(compressed);
  const bitsPerPixel = channels * bitDepth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const type = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i]!;
      const a = i >= bpp ? pixels[dst + i - bpp]! : 0;
      const b = y > 0 ? pixels[dst - stride + i]! : 0;
      const c = y > 0 && i >= bpp ? pixels[dst - stride + i - bpp]! : 0;
      let v = x;
      if (type === 1) v = x + a;
      else if (type === 2) v = x + b;
      else if (type === 3) v = x + ((a + b) >> 1);
      else if (type === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a);
        const pb = Math.abs(pp - b);
        const pc = Math.abs(pp - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      pixels[dst + i] = v & 0xff;
    }
  }
  const out = createImage(width, height);
  const sample = (row: number, index: number): number => {
    if (bitDepth === 8) return pixels[row * stride + index]!;
    if (bitDepth === 16) return pixels[row * stride + index * 2]!;
    const perByte = 8 / bitDepth;
    const byte = pixels[row * stride + Math.floor(index / perByte)]!;
    const shift = 8 - bitDepth * ((index % perByte) + 1);
    return (byte >> shift) & ((1 << bitDepth) - 1);
  };
  const scale = bitDepth < 8 ? 255 / ((1 << bitDepth) - 1) : 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = (y * width + x) * 4;
      if (colorType === 3) {
        const idx = sample(y, x);
        out.data[d] = palette?.[idx * 3] ?? 0;
        out.data[d + 1] = palette?.[idx * 3 + 1] ?? 0;
        out.data[d + 2] = palette?.[idx * 3 + 2] ?? 0;
        out.data[d + 3] = trns && idx < trns.length ? trns[idx]! : 255;
      } else if (colorType === 0 || colorType === 4) {
        const g = Math.round(sample(y, x * channels) * scale);
        out.data[d] = out.data[d + 1] = out.data[d + 2] = g;
        out.data[d + 3] = colorType === 4 ? sample(y, x * channels + 1) : 255;
      } else {
        out.data[d] = sample(y, x * channels);
        out.data[d + 1] = sample(y, x * channels + 1);
        out.data[d + 2] = sample(y, x * channels + 2);
        out.data[d + 3] = colorType === 6 ? sample(y, x * channels + 3) : 255;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Brush / lasso geometry (shared by background edits and part painting)
// ---------------------------------------------------------------------------

export function distToSegment(p: Point, a: Point, b: Point): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  let t = len2 > 0 ? ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(a.x + vx * t - p.x, a.y + vy * t - p.y);
}

export function pointInPolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y || 1e-9) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Visits every pixel covered by a brush stroke (polyline + radius) or a lasso
 * polygon, with a soft coverage value in (0, 1] (1px anti-aliased brush rim).
 */
export function forEachCovered(
  width: number,
  height: number,
  shape: { points?: Point[]; radius?: number; polygon?: Point[] },
  visit: (index: number, coverage: number) => void
): void {
  const pts = shape.polygon ?? shape.points ?? [];
  if (pts.length === 0) return;
  const r = shape.polygon ? 0 : Math.max(0.5, shape.radius ?? 1);
  const minX = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.x)) - r - 1));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(...pts.map((p) => p.x)) + r + 1));
  const minY = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.y)) - r - 1));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(...pts.map((p) => p.y)) + r + 1));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const p = { x, y };
      let cov = 0;
      if (shape.polygon) {
        if (shape.polygon.length >= 3 && pointInPolygon(p, shape.polygon)) cov = 1;
      } else {
        let d = Infinity;
        if (pts.length === 1) d = Math.hypot(pts[0]!.x - x, pts[0]!.y - y);
        for (let k = 1; k < pts.length; k++) d = Math.min(d, distToSegment(p, pts[k - 1]!, pts[k]!));
        cov = Math.max(0, Math.min(1, r + 0.5 - d));
      }
      if (cov > 0) visit(y * width + x, cov);
    }
  }
}
