import type { RgbaImage } from '../slicer.ts';

/**
 * Zero-dependency baseline (sequential, Huffman) JPEG decoder.
 *
 * Supports SOF0/SOF1, any chroma subsampling, restart intervals, grayscale,
 * YCbCr and Adobe-RGB 3-channel files. Progressive and arithmetic-coded
 * files are rejected with a clear error (the browser decodes those instead).
 */

const ZIGZAG = new Int32Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
  13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52,
  45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);

/** IDCT_TABLE[x * 8 + u] = C(u) * cos((2x + 1) u pi / 16) / 2 */
const IDCT_TABLE = (() => {
  const t = new Float64Array(64);
  for (let x = 0; x < 8; x++) {
    for (let u = 0; u < 8; u++) {
      const cu = u === 0 ? Math.SQRT1_2 : 1;
      t[x * 8 + u] = (cu * Math.cos(((2 * x + 1) * u * Math.PI) / 16)) / 2;
    }
  }
  return t;
})();

interface HuffmanTable {
  maxCode: Int32Array; // index by length 1..16, -1 if none
  valPtr: Int32Array;
  minCode: Int32Array;
  values: Uint8Array;
}

interface FrameComponent {
  id: number;
  h: number;
  v: number;
  tq: number;
  blocksPerLine: number;
  blocksPerColumn: number;
  /** padded to whole MCUs */
  blocksPerLinePadded: number;
  blocksPerColumnPadded: number;
  coeffs: Int16Array;
  pred: number;
  dcTable?: HuffmanTable;
  acTable?: HuffmanTable;
}

export class JpegDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JpegDecodeError';
  }
}

function buildHuffman(counts: Uint8Array, values: Uint8Array): HuffmanTable {
  const maxCode = new Int32Array(18).fill(-1);
  const valPtr = new Int32Array(17);
  const minCode = new Int32Array(17);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    const n = counts[len - 1]!;
    if (n > 0) {
      valPtr[len] = k;
      minCode[len] = code;
      code += n;
      k += n;
      maxCode[len] = code - 1;
    }
    code <<= 1;
  }
  return { maxCode, valPtr, minCode, values };
}

export function decodeJpeg(bytes: Uint8Array): RgbaImage {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new JpegDecodeError('Not a JPEG file');
  const quant: Int32Array[] = [];
  const dcTables: HuffmanTable[] = [];
  const acTables: HuffmanTable[] = [];
  let frame: {
    width: number;
    height: number;
    maxH: number;
    maxV: number;
    mcusX: number;
    mcusY: number;
    components: FrameComponent[];
  } | null = null;
  let restartInterval = 0;
  let adobeTransform: number | null = null;
  let pos = 2;

  const u16 = (p: number) => (bytes[p]! << 8) | bytes[p + 1]!;

  while (pos < bytes.length) {
    if (bytes[pos] !== 0xff) {
      pos++;
      continue;
    }
    const marker = bytes[pos + 1]!;
    pos += 2;
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) {
      if (marker === 0xff) pos--;
      continue;
    }
    if (marker === 0xd9) break; // EOI
    const len = u16(pos);
    const seg = pos + 2;
    const segEnd = pos + len;

    if (marker === 0xdb) {
      // DQT
      let p = seg;
      while (p < segEnd) {
        const pq = bytes[p]! >> 4;
        const tq = bytes[p]! & 15;
        p++;
        const table = new Int32Array(64);
        for (let i = 0; i < 64; i++) {
          table[ZIGZAG[i]!] = pq ? u16(p + i * 2) : bytes[p + i]!;
        }
        p += pq ? 128 : 64;
        quant[tq] = table;
      }
    } else if (marker === 0xc4) {
      // DHT
      let p = seg;
      while (p < segEnd) {
        const tc = bytes[p]! >> 4;
        const th = bytes[p]! & 15;
        const counts = bytes.subarray(p + 1, p + 17);
        const total = counts.reduce((s, c) => s + c, 0);
        const values = bytes.slice(p + 17, p + 17 + total);
        const table = buildHuffman(counts, values);
        if (tc === 0) dcTables[th] = table;
        else acTables[th] = table;
        p += 17 + total;
      }
    } else if (marker === 0xc0 || marker === 0xc1) {
      const height = u16(seg + 1);
      const width = u16(seg + 3);
      const nComp = bytes[seg + 5]!;
      const comps: FrameComponent[] = [];
      for (let i = 0; i < nComp; i++) {
        const b = seg + 6 + i * 3;
        comps.push({
          id: bytes[b]!,
          h: bytes[b + 1]! >> 4,
          v: bytes[b + 1]! & 15,
          tq: bytes[b + 2]!,
          blocksPerLine: 0,
          blocksPerColumn: 0,
          blocksPerLinePadded: 0,
          blocksPerColumnPadded: 0,
          coeffs: new Int16Array(0),
          pred: 0,
        });
      }
      const maxH = Math.max(...comps.map((c) => c.h));
      const maxV = Math.max(...comps.map((c) => c.v));
      const mcusX = Math.ceil(width / (8 * maxH));
      const mcusY = Math.ceil(height / (8 * maxV));
      for (const c of comps) {
        c.blocksPerLine = Math.ceil(Math.ceil((width * c.h) / maxH) / 8);
        c.blocksPerColumn = Math.ceil(Math.ceil((height * c.v) / maxV) / 8);
        c.blocksPerLinePadded = mcusX * c.h;
        c.blocksPerColumnPadded = mcusY * c.v;
        c.coeffs = new Int16Array(c.blocksPerLinePadded * c.blocksPerColumnPadded * 64);
      }
      frame = { width, height, maxH, maxV, mcusX, mcusY, components: comps };
    } else if (marker === 0xc2 || marker === 0xc3 || (marker >= 0xc5 && marker <= 0xcf && marker !== 0xc8 && marker !== 0xcc)) {
      throw new JpegDecodeError(
        marker === 0xc2
          ? 'Progressive JPEGs are not supported by the server decoder'
          : `Unsupported JPEG coding process (SOF marker 0x${marker.toString(16)})`
      );
    } else if (marker === 0xdd) {
      restartInterval = u16(seg);
    } else if (marker === 0xee) {
      // Adobe APP14
      if (bytes[seg] === 0x41 && bytes[seg + 1] === 0x64 && bytes[seg + 2] === 0x6f) {
        adobeTransform = bytes[seg + 11] ?? null;
      }
    } else if (marker === 0xda) {
      if (!frame) throw new JpegDecodeError('SOS before SOF');
      const ns = bytes[seg]!;
      const scanComps: FrameComponent[] = [];
      for (let i = 0; i < ns; i++) {
        const cid = bytes[seg + 1 + i * 2]!;
        const tables = bytes[seg + 2 + i * 2]!;
        const comp = frame.components.find((c) => c.id === cid);
        if (!comp) throw new JpegDecodeError(`Unknown component ${cid} in scan`);
        comp.dcTable = dcTables[tables >> 4];
        comp.acTable = acTables[tables & 15];
        scanComps.push(comp);
      }
      pos = decodeScan(bytes, segEnd, frame, scanComps, restartInterval);
      continue;
    }
    pos = segEnd;
  }

  if (!frame) throw new JpegDecodeError('No frame found in JPEG');
  return toRgba(frame, quant, adobeTransform);
}

function decodeScan(
  bytes: Uint8Array,
  start: number,
  frame: { mcusX: number; mcusY: number; components: FrameComponent[] },
  comps: FrameComponent[],
  restartInterval: number
): number {
  let pos = start;
  let bitBuf = 0;
  let bitCount = 0;
  let hitMarker = false;

  const readBit = (): number => {
    if (bitCount === 0) {
      if (hitMarker || pos >= bytes.length) return 0;
      const b = bytes[pos]!;
      if (b === 0xff) {
        const next = bytes[pos + 1]!;
        if (next === 0x00) {
          pos += 2;
        } else {
          // marker encountered mid-stream: feed zeros
          hitMarker = true;
          return 0;
        }
      } else {
        pos++;
      }
      bitBuf = b;
      bitCount = 8;
    }
    bitCount--;
    return (bitBuf >> bitCount) & 1;
  };

  const receive = (n: number): number => {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | readBit();
    return v;
  };

  const extend = (v: number, n: number): number => (n === 0 ? 0 : v < 1 << (n - 1) ? v - (1 << n) + 1 : v);

  const decodeHuff = (t: HuffmanTable): number => {
    let code = 0;
    for (let len = 1; len <= 16; len++) {
      code = (code << 1) | readBit();
      if (code <= t.maxCode[len]!) return t.values[t.valPtr[len]! + code - t.minCode[len]!]!;
    }
    return 0;
  };

  const decodeBlock = (c: FrameComponent, blockRow: number, blockCol: number): void => {
    const offset = (blockRow * c.blocksPerLinePadded + blockCol) * 64;
    if (!c.dcTable || !c.acTable) throw new JpegDecodeError('Missing Huffman table');
    const t = decodeHuff(c.dcTable);
    const diff = t === 0 ? 0 : extend(receive(t), t);
    c.pred += diff;
    c.coeffs[offset] = c.pred;
    let k = 1;
    while (k < 64) {
      const rs = decodeHuff(c.acTable);
      const s = rs & 15;
      const r = rs >> 4;
      if (s === 0) {
        if (r < 15) break;
        k += 16;
        continue;
      }
      k += r;
      if (k > 63) break;
      c.coeffs[offset + ZIGZAG[k]!] = extend(receive(s), s);
      k++;
    }
  };

  const resetForRestart = (): void => {
    bitBuf = 0;
    bitCount = 0;
    hitMarker = false;
    // skip to and past RSTn marker
    while (pos < bytes.length - 1) {
      if (bytes[pos] === 0xff && bytes[pos + 1]! >= 0xd0 && bytes[pos + 1]! <= 0xd7) {
        pos += 2;
        break;
      }
      pos++;
    }
    for (const c of comps) c.pred = 0;
  };

  for (const c of comps) c.pred = 0;

  if (comps.length === 1) {
    const c = comps[0]!;
    const total = c.blocksPerLine * c.blocksPerColumn;
    for (let n = 0; n < total; n++) {
      if (restartInterval && n > 0 && n % restartInterval === 0) resetForRestart();
      decodeBlock(c, Math.floor(n / c.blocksPerLine), n % c.blocksPerLine);
    }
  } else {
    const totalMcus = frame.mcusX * frame.mcusY;
    for (let m = 0; m < totalMcus; m++) {
      if (restartInterval && m > 0 && m % restartInterval === 0) resetForRestart();
      const mcuRow = Math.floor(m / frame.mcusX);
      const mcuCol = m % frame.mcusX;
      for (const c of comps) {
        for (let v = 0; v < c.v; v++) {
          for (let h = 0; h < c.h; h++) {
            decodeBlock(c, mcuRow * c.v + v, mcuCol * c.h + h);
          }
        }
      }
    }
  }

  // Advance to next marker
  while (pos < bytes.length - 1) {
    if (bytes[pos] === 0xff && bytes[pos + 1] !== 0x00 && !(bytes[pos + 1]! >= 0xd0 && bytes[pos + 1]! <= 0xd7)) {
      break;
    }
    pos++;
  }
  return pos;
}

function toRgba(
  frame: {
    width: number;
    height: number;
    maxH: number;
    maxV: number;
    components: FrameComponent[];
  },
  quant: Int32Array[],
  adobeTransform: number | null
): RgbaImage {
  const { width, height, maxH, maxV, components } = frame;
  if (components.length !== 1 && components.length !== 3) {
    throw new JpegDecodeError(`Unsupported JPEG component count ${components.length} (CMYK?)`);
  }

  // Decode each component plane at its own resolution
  const planes = components.map((c) => {
    const q = quant[c.tq];
    if (!q) throw new JpegDecodeError('Missing quantization table');
    const pw = c.blocksPerLinePadded * 8;
    const ph = c.blocksPerColumnPadded * 8;
    const plane = new Uint8ClampedArray(pw * ph);
    const block = new Float64Array(64);
    const tmp = new Float64Array(64);
    for (let br = 0; br < c.blocksPerColumnPadded; br++) {
      for (let bc = 0; bc < c.blocksPerLinePadded; bc++) {
        const off = (br * c.blocksPerLinePadded + bc) * 64;
        for (let i = 0; i < 64; i++) block[i] = c.coeffs[off + i]! * q[i]!;
        // rows: tmp[y][x] = sum_u T[x][u] * block[y][u]
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            let s = 0;
            for (let u = 0; u < 8; u++) s += IDCT_TABLE[x * 8 + u]! * block[y * 8 + u]!;
            tmp[y * 8 + x] = s;
          }
        }
        for (let x = 0; x < 8; x++) {
          for (let y = 0; y < 8; y++) {
            let s = 0;
            for (let v = 0; v < 8; v++) s += IDCT_TABLE[y * 8 + v]! * tmp[v * 8 + x]!;
            plane[(br * 8 + y) * pw + bc * 8 + x] = Math.round(s + 128);
          }
        }
      }
    }
    return { plane, pw, ph, sx: c.h / maxH, sy: c.v / maxV };
  });

  const sample = (pi: number, x: number, y: number): number => {
    const p = planes[pi]!;
    if (p.sx === 1 && p.sy === 1) return p.plane[y * p.pw + x]!;
    // centered bilinear upsampling ("fancy" upsampling approximation)
    const fx = Math.max(0, (x + 0.5) * p.sx - 0.5);
    const fy = Math.max(0, (y + 0.5) * p.sy - 0.5);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(p.pw - 1, x0 + 1);
    const y1 = Math.min(p.ph - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const a = p.plane[y0 * p.pw + x0]!;
    const b = p.plane[y0 * p.pw + x1]!;
    const c = p.plane[y1 * p.pw + x0]!;
    const d = p.plane[y1 * p.pw + x1]!;
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  };

  const out: RgbaImage = { width, height, data: new Uint8Array(width * height * 4) };
  const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  const rgbDirect = components.length === 3 && adobeTransform === 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = (y * width + x) * 4;
      if (components.length === 1) {
        const g = sample(0, x, y);
        out.data[d] = out.data[d + 1] = out.data[d + 2] = clamp(g);
      } else if (rgbDirect) {
        out.data[d] = clamp(sample(0, x, y));
        out.data[d + 1] = clamp(sample(1, x, y));
        out.data[d + 2] = clamp(sample(2, x, y));
      } else {
        const Y = sample(0, x, y);
        const cb = sample(1, x, y) - 128;
        const cr = sample(2, x, y) - 128;
        out.data[d] = clamp(Y + 1.402 * cr);
        out.data[d + 1] = clamp(Y - 0.344136 * cb - 0.714136 * cr);
        out.data[d + 2] = clamp(Y + 1.772 * cb);
      }
      out.data[d + 3] = 255;
    }
  }
  return out;
}
