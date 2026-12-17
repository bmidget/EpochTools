import {
  analyzeBackground,
  removeBackground,
} from '../../puppet-maker/src/spriteImport/background.ts';
import {
  type RgbaImage,
  createImage,
  decodePng,
  labelComponents,
  pointInPolygon,
} from '../../puppet-maker/src/spriteImport/raster.ts';
import { decodeJpeg } from '../../puppet-maker/src/spriteImport/jpeg.ts';
import type { BackgroundOpts, BgMaskStroke, CutLine, GearSlot, Point2, Rect2, SocketCuts, ViewName } from './model.ts';

export interface SheetIsland {
  id: number;
  bounds: Rect2;
  area: number;
  centroid: Point2;
}

export interface AnalyzedSheet {
  width: number;
  height: number;
  cutout: RgbaImage;
  labels: Int32Array;
  islands: SheetIsland[];
}

function applyBgStroke(cutout: RgbaImage, source: RgbaImage, st: BgMaskStroke): void {
  const { width: w, height: h } = cutout;
  const pts = st.points;
  if (!pts.length) return;
  let x0 = w;
  let y0 = h;
  let x1 = 0;
  let y1 = 0;
  const r = st.kind === 'brush' ? Math.max(1, st.radius ?? 16) : 0;
  for (const p of pts) {
    if (p.x - r < x0) x0 = Math.floor(p.x - r);
    if (p.y - r < y0) y0 = Math.floor(p.y - r);
    if (p.x + r > x1) x1 = Math.ceil(p.x + r);
    if (p.y + r > y1) y1 = Math.ceil(p.y + r);
  }
  x0 = Math.max(0, x0);
  y0 = Math.max(0, y0);
  x1 = Math.min(w - 1, x1);
  y1 = Math.min(h - 1, y1);
  const r2 = r * r;

  const hitBrush = (x: number, y: number): boolean => {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[i + 1] ?? a;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2)) : 0;
      const px = a.x + dx * t - x;
      const py = a.y + dy * t - y;
      if (px * px + py * py <= r2) return true;
    }
    return false;
  };

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const hit = st.kind === 'lasso' ? pts.length >= 3 && pointInPolygon({ x, y }, pts) : hitBrush(x, y);
      if (!hit) continue;
      const i = (y * w + x) * 4;
      if (st.op === 'clear') {
        cutout.data[i + 3] = 0;
      } else {
        cutout.data[i] = source.data[i]!;
        cutout.data[i + 1] = source.data[i + 1]!;
        cutout.data[i + 2] = source.data[i + 2]!;
        cutout.data[i + 3] = 255;
      }
    }
  }
}

/** Decodes PNG or JPEG, removes the background (with optional white-fringe peel and manual strokes), and finds islands. */
export function analyzeSheet(bytes: Uint8Array, bgOpts: number | Partial<BackgroundOpts> = 2): AnalyzedSheet {
  const opts: Partial<BackgroundOpts> = typeof bgOpts === 'number' ? { whiteFringe: bgOpts } : bgOpts;
  const isJpg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
  const source = isJpg ? decodeJpeg(bytes) : decodePng(bytes);
  const analysis = analyzeBackground(source);
  const bg = removeBackground(
    source,
    {
      ...(opts.mode && opts.mode !== 'auto' ? { mode: opts.mode } : {}),
      ...(typeof opts.tolerance === 'number' ? { tolerance: opts.tolerance } : {}),
      whiteFringe: opts.whiteFringe ?? 2,
    },
    analysis
  );
  for (const st of opts.strokes ?? []) applyBgStroke(bg.cutout, source, st);
  const { width, height } = bg.cutout;
  const on = new Uint8Array(width * height);
  for (let i = 0; i < on.length; i++) on[i] = bg.cutout.data[i * 4 + 3]! >= 128 ? 1 : 0;
  const comps = labelComponents(width, height, on, 8);
  const minArea = Math.max(24, Math.round(width * height * 0.00015));
  const islands: SheetIsland[] = comps.components
    .filter((c) => c.area >= minArea)
    .map((c) => ({
      id: c.label,
      bounds: c.bounds,
      area: c.area,
      centroid: c.centroid,
    }))
    .sort((a, b) => b.area - a.area);
  return { width, height, cutout: bg.cutout, labels: comps.labels, islands };
}

/** Extracts a single island into a tight RGBA image (transparent outside its label). */
export function extractIsland(sheet: AnalyzedSheet, islandId: number): { image: RgbaImage; bounds: Rect2 } | null {
  const isl = sheet.islands.find((i) => i.id === islandId);
  if (!isl) return null;
  const b = isl.bounds;
  const img = createImage(b.width, b.height);
  for (let y = 0; y < b.height; y++) {
    const sy = b.y + y;
    for (let x = 0; x < b.width; x++) {
      const sx = b.x + x;
      const si = sy * sheet.width + sx;
      if (sheet.labels[si] !== islandId) continue;
      const di = (y * b.width + x) * 4;
      img.data[di] = sheet.cutout.data[si * 4]!;
      img.data[di + 1] = sheet.cutout.data[si * 4 + 1]!;
      img.data[di + 2] = sheet.cutout.data[si * 4 + 2]!;
      img.data[di + 3] = sheet.cutout.data[si * 4 + 3]!;
    }
  }
  return { image: img, bounds: b };
}

/** Signed distance of point (x,y) to directed line a->b (positive = left of a->b in screen coords). */
function signedDist(line: CutLine, x: number, y: number): number {
  const dx = line.b.x - line.a.x;
  const dy = line.b.y - line.a.y;
  const len = Math.hypot(dx, dy) || 1;
  return ((x - line.a.x) * dy - (y - line.a.y) * dx) / len;
}

function lineMid(line: CutLine): Point2 {
  return { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 };
}

/** Crops an RGBA image to its non-transparent bounding box, returning sprite + local origin. */
function cropTight(img: RgbaImage): { sprite: RgbaImage; origin: Point2 } {
  let x0 = img.width;
  let y0 = img.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.data[(y * img.width + x) * 4 + 3]! >= 16) {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0 || y1 < y0) return { sprite: createImage(1, 1), origin: { x: 0, y: 0 } };
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const out = createImage(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = ((y0 + y) * img.width + (x0 + x)) * 4;
      const di = (y * w + x) * 4;
      out.data[di] = img.data[si]!;
      out.data[di + 1] = img.data[si + 1]!;
      out.data[di + 2] = img.data[si + 2]!;
      out.data[di + 3] = img.data[si + 3]!;
    }
  }
  return { sprite: out, origin: { x: x0, y: y0 } };
}

export type BodySocketPartId = 'torso' | 'arm_l' | 'arm_r' | 'leg_l' | 'leg_r';

export interface CutPiece {
  id: BodySocketPartId;
  sprite: RgbaImage;
  /** Top-left in body-local coordinates. */
  origin: Point2;
  /** Pivot in body-local coordinates. */
  pivot: Point2;
}

/**
 * Cuts a headless Hero body image into 5 socket parts ONLY:
 *   `torso`, `arm_l`, `arm_r`, `leg_l`, `leg_r`.
 * Uses bounded socket-segment barriers (extended only until transparent air) + connected-component
 * flood fill so limbs NEVER jump across empty space to steal chest/breast, hip, or opposite-leg slivers.
 * A small overlap margin (`overlapPx`) along each socket seam keeps joints sealed when limbs rotate.
 */
export function cutBody5Parts(bodyImg: RgbaImage, cuts: SocketCuts, overlapPx = 4): Record<BodySocketPartId, CutPiece> {
  const { width: w, height: h } = bodyImg;
  const cx = w * 0.5;
  const torsoCenter = { x: cx, y: h * 0.28 };
  // Guarantee outward normal direction anatomically:
  // arm_l -> left (-x), arm_r -> right (+x), leg_l/leg_r -> down (+y), crotch -> left (-x)
  const signDir = (line: CutLine, wantX: number, wantY: number) => {
    const dx = line.b.x - line.a.x;
    const dy = line.b.y - line.a.y;
    // Normal of signedDist is (dy, -dx)
    return dy * wantX + -dx * wantY >= 0 ? 1 : -1;
  };
  const usePelvisTrace = Array.isArray(cuts.pelvisTrace) && cuts.pelvisTrace.length >= 3;
  const tracePts: Point2[] = usePelvisTrace
    ? (cuts.pelvisTrace![0]!.x <= cuts.pelvisTrace![cuts.pelvisTrace!.length - 1]!.x
        ? cuts.pelvisTrace!
        : [...cuts.pelvisTrace!].reverse())
    : [];
  let apexIdx = Math.floor(tracePts.length / 2);
  if (usePelvisTrace) {
    let maxY = -Infinity;
    for (let i = 1; i < tracePts.length - 1; i++) {
      if (tracePts[i]!.y > maxY) {
        maxY = tracePts[i]!.y;
        apexIdx = i;
      }
    }
  }
  const effHipL: CutLine = usePelvisTrace ? { a: tracePts[0]!, b: tracePts[apexIdx]! } : cuts.hip_l;
  const effHipR: CutLine = usePelvisTrace ? { a: tracePts[tracePts.length - 1]!, b: tracePts[apexIdx]! } : cuts.hip_r;
  const effCrotch: CutLine = usePelvisTrace
    ? { a: tracePts[apexIdx]!, b: { x: tracePts[apexIdx]!.x, y: Math.max(h - 2, tracePts[apexIdx]!.y + 20) } }
    : cuts.crotch;

  const sArmL = signDir(cuts.shoulder_l, -1, 0);
  const sArmR = signDir(cuts.shoulder_r, 1, 0);
  const sHipL = signDir(effHipL, 0, 1);
  const sHipR = signDir(effHipR, 0, 1);
  const sCrotchL = signDir(effCrotch, -1, 0);

  const isOpaque = (x: number, y: number): boolean =>
    x >= 0 && x < w && y >= 0 && y < h && bodyImg.data[(y * w + x) * 4 + 3]! >= 16;

  // Barrier IDs: 1=shoulder_l, 2=shoulder_r, 3=hip_l, 4=hip_r, 5=crotch
  const barrier = new Uint8Array(w * h);

  const stampSeg = (ax: number, ay: number, bx: number, by: number, id: number) => {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const steps = Math.max(1, Math.ceil(len * 2));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = ax + dx * t;
      const py = ay + dy * t;
      for (let off = -1.5; off <= 1.5; off += 0.5) {
        const ix = Math.round(px + nx * off);
        const iy = Math.round(py + ny * off);
        if (ix >= 0 && ix < w && iy >= 0 && iy < h) barrier[iy * w + ix] = id;
      }
    }
  };

  // Identify exterior air (transparent pixels connected to the image boundary) so bridges
  // never stop at a 1px interior pinhole and always seal cleanly to the outside silhouette.
  const extAir = new Uint8Array(w * h);
  const airQ = new Int32Array(w * h);
  let aqH = 0;
  let aqT = 0;
  const pushAir = (x: number, y: number) => {
    const idx = y * w + x;
    if (extAir[idx] || bodyImg.data[idx * 4 + 3]! >= 16) return;
    extAir[idx] = 1;
    airQ[aqT++] = idx;
  };
  for (let x = 0; x < w; x++) { pushAir(x, 0); pushAir(x, h - 1); }
  for (let y = 0; y < h; y++) { pushAir(0, y); pushAir(w - 1, y); }
  while (aqH < aqT) {
    const cur = airQ[aqH++]!;
    const cx0 = cur % w;
    const cy0 = (cur - cx0) / w;
    if (cx0 > 0) pushAir(cx0 - 1, cy0);
    if (cx0 + 1 < w) pushAir(cx0 + 1, cy0);
    if (cy0 > 0) pushAir(cx0, cy0 - 1);
    if (cy0 + 1 < h) pushAir(cx0, cy0 + 1);
  }
  const isExtAir = (x: number, y: number): boolean =>
    x < 0 || x >= w || y < 0 || y >= h || extAir[y * w + x] === 1;

  /** True when (x,y) is exterior air nestled in a notch (opaque pixels on BOTH left and right, like an armpit or crotch). */
  const isNotchAir = (x: number, y: number): boolean => {
    if (!isExtAir(x, y) || y < 0 || y >= h) return false;
    let hasLeft = false;
    let hasRight = false;
    for (let dx = 1; dx <= 64 && x - dx >= 0; dx++) {
      if (isOpaque(x - dx, y)) { hasLeft = true; break; }
    }
    if (!hasLeft) return false;
    for (let dx = 1; dx <= 64 && x + dx < w; dx++) {
      if (isOpaque(x + dx, y)) { hasRight = true; break; }
    }
    return hasRight;
  };

  /** Connects an endpoint to the nearest exterior air pixel (optionally requiring a notch like an armpit/crotch). */
  const bridgeToAir = (pt: Point2, id: number, yDir: -1 | 0 | 1 = 0, maxRadius = 60, requireNotch = false) => {
    const sx = Math.round(pt.x);
    const sy = Math.round(pt.y);
    if (!requireNotch && isExtAir(sx, sy)) return;
    if (requireNotch && isNotchAir(sx, sy)) return;
    let bestX = sx;
    let bestY = sy;
    let bestD2 = Infinity;
    for (let r = 1; r <= maxRadius; r++) {
      if (r * r >= bestD2) break;
      for (let dy = -r; dy <= r; dy++) {
        if (yDir < 0 && dy > 0) continue;
        if (yDir > 0 && dy < 0) continue;
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const nx = sx + dx;
          const ny = sy + dy;
          if (requireNotch ? isNotchAir(nx, ny) : isExtAir(nx, ny)) {
            const d2 = dx * dx + dy * dy;
            if (d2 < bestD2) { bestD2 = d2; bestX = nx; bestY = ny; }
          }
        }
      }
    }
    if (bestD2 < Infinity) stampSeg(sx, sy, bestX, bestY, id);
    else if (requireNotch) bridgeToAir(pt, id, yDir, maxRadius, false);
  };

  const shLTop = cuts.shoulder_l.a.y <= cuts.shoulder_l.b.y ? cuts.shoulder_l.a : cuts.shoulder_l.b;
  const shLBot = cuts.shoulder_l.a.y <= cuts.shoulder_l.b.y ? cuts.shoulder_l.b : cuts.shoulder_l.a;
  const shRTop = cuts.shoulder_r.a.y <= cuts.shoulder_r.b.y ? cuts.shoulder_r.a : cuts.shoulder_r.b;
  const shRBot = cuts.shoulder_r.a.y <= cuts.shoulder_r.b.y ? cuts.shoulder_r.b : cuts.shoulder_r.a;
  const hipLOuter = cuts.hip_l.a.x <= cuts.hip_l.b.x ? cuts.hip_l.a : cuts.hip_l.b;
  const hipLInner = cuts.hip_l.a.x <= cuts.hip_l.b.x ? cuts.hip_l.b : cuts.hip_l.a;
  const hipROuter = cuts.hip_r.a.x >= cuts.hip_r.b.x ? cuts.hip_r.a : cuts.hip_r.b;
  const hipRInner = cuts.hip_r.a.x >= cuts.hip_r.b.x ? cuts.hip_r.b : cuts.hip_r.a;
  const crotchTop = cuts.crotch.a.y <= cuts.crotch.b.y ? cuts.crotch.a : cuts.crotch.b;
  const crotchBot = cuts.crotch.a.y <= cuts.crotch.b.y ? cuts.crotch.b : cuts.crotch.a;

  // Stamp all 5 socket segments and bridge outer endpoints to directional exterior air (armpit/crotch notches!)
  stampSeg(cuts.shoulder_l.a.x, cuts.shoulder_l.a.y, cuts.shoulder_l.b.x, cuts.shoulder_l.b.y, 1);
  bridgeToAir(shLTop, 1, -1, 48, false);
  bridgeToAir(shLBot, 1, 1, 90, true);

  stampSeg(cuts.shoulder_r.a.x, cuts.shoulder_r.a.y, cuts.shoulder_r.b.x, cuts.shoulder_r.b.y, 2);
  bridgeToAir(shRTop, 2, -1, 48, false);
  bridgeToAir(shRBot, 2, 1, 90, true);

  if (usePelvisTrace) {
    // Stamp continuous curved pelvis/crotch trace from Left Outer Hip -> Crotch Apex -> Right Outer Hip
    for (let i = 0; i < tracePts.length - 1; i++) {
      const a = tracePts[i]!;
      const b = tracePts[i + 1]!;
      stampSeg(a.x, a.y, b.x, b.y, i < apexIdx ? 3 : 4);
    }
    bridgeToAir(tracePts[0]!, 3, 0, 48, false);
    bridgeToAir(tracePts[tracePts.length - 1]!, 4, 0, 48, false);
    const apex = tracePts[apexIdx]!;
    stampSeg(apex.x, apex.y, apex.x, Math.max(h - 1, apex.y + 4), 5);
    bridgeToAir(apex, 5, 1, 90, true);
  } else {
    stampSeg(cuts.hip_l.a.x, cuts.hip_l.a.y, cuts.hip_l.b.x, cuts.hip_l.b.y, 3);
    bridgeToAir(hipLOuter, 3, 0, 48, false);
    stampSeg(hipLInner.x, hipLInner.y, crotchTop.x, crotchTop.y, 3);

    stampSeg(cuts.hip_r.a.x, cuts.hip_r.a.y, cuts.hip_r.b.x, cuts.hip_r.b.y, 4);
    bridgeToAir(hipROuter, 4, 0, 48, false);
    stampSeg(hipRInner.x, hipRInner.y, crotchTop.x, crotchTop.y, 4);

    stampSeg(cuts.crotch.a.x, cuts.crotch.a.y, cuts.crotch.b.x, cuts.crotch.b.y, 5);
    bridgeToAir(crotchBot, 5, 1, 90, true);
  }

  // Connected-component labeling of all non-barrier opaque pixels
  const comp = new Int32Array(w * h);
  const compSize: number[] = [0];
  const compSumX: number[] = [0];
  const compSumY: number[] = [0];
  const queue = new Int32Array(w * h);
  let nextComp = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (comp[idx] !== 0 || barrier[idx] !== 0 || bodyImg.data[idx * 4 + 3]! < 16) continue;
      nextComp++;
      let head = 0;
      let tail = 0;
      comp[idx] = nextComp;
      queue[tail++] = idx;
      let count = 0;
      let sx = 0;
      let sy = 0;
      while (head < tail) {
        const cur = queue[head++]!;
        const cx0 = cur % w;
        const cy0 = (cur - cx0) / w;
        count++;
        sx += cx0;
        sy += cy0;
        if (cx0 > 0) {
          const n = cur - 1;
          if (comp[n] === 0 && barrier[n] === 0 && bodyImg.data[n * 4 + 3]! >= 16) { comp[n] = nextComp; queue[tail++] = n; }
        }
        if (cx0 + 1 < w) {
          const n = cur + 1;
          if (comp[n] === 0 && barrier[n] === 0 && bodyImg.data[n * 4 + 3]! >= 16) { comp[n] = nextComp; queue[tail++] = n; }
        }
        if (cy0 > 0) {
          const n = cur - w;
          if (comp[n] === 0 && barrier[n] === 0 && bodyImg.data[n * 4 + 3]! >= 16) { comp[n] = nextComp; queue[tail++] = n; }
        }
        if (cy0 + 1 < h) {
          const n = cur + w;
          if (comp[n] === 0 && barrier[n] === 0 && bodyImg.data[n * 4 + 3]! >= 16) { comp[n] = nextComp; queue[tail++] = n; }
        }
      }
      compSize.push(count);
      compSumX.push(sx);
      compSumY.push(sy);
    }
  }

  // Helper: find the component on the outward side of a socket cut line
  const findOutwardComp = (line: CutLine, sOut: number, extraFilter?: (x: number, y: number) => boolean): number => {
    const dx = line.b.x - line.a.x;
    const dy = line.b.y - line.a.y;
    const len = Math.hypot(dx, dy) || 1;
    // Unit normal pointing in the direction where signedDist(line, x, y) * sOut > 0
    const nx = (dy / len) * sOut;
    const ny = (-dx / len) * sOut;
    const mid = lineMid(line);
    const votes = new Map<number, number>();
    for (const frac of [0.25, 0.5, 0.75]) {
      const bx = line.a.x + dx * frac;
      const by = line.a.y + dy * frac;
      for (let dist = 3; dist <= 28; dist += 2) {
        const ix = Math.round(bx + nx * dist);
        const iy = Math.round(by + ny * dist);
        if (ix < 0 || ix >= w || iy < 0 || iy >= h) continue;
        if (extraFilter && !extraFilter(ix, iy)) continue;
        const c = comp[iy * w + ix]!;
        if (c > 0) {
          votes.set(c, (votes.get(c) || 0) + compSize[c]!);
          break;
        }
      }
    }
    let best = 0;
    let bestScore = -1;
    for (const [c, sc] of votes) {
      if (sc > bestScore) { bestScore = sc; best = c; }
    }
    if (best > 0) return best;
    // Fallback: sample near mid
    for (let dist = 3; dist <= 40; dist += 2) {
      const ix = Math.round(mid.x + nx * dist);
      const iy = Math.round(mid.y + ny * dist);
      if (ix >= 0 && ix < w && iy >= 0 && iy < h && comp[iy * w + ix]! > 0) return comp[iy * w + ix]!;
    }
    return 0;
  };

  // Find torso component (nearest to torsoCenter)
  let torsoComp = 0;
  let bestTorsoDist = Infinity;
  for (let c = 1; c <= nextComp; c++) {
    if (compSize[c]! < 20) continue;
    const mx = compSumX[c]! / compSize[c]!;
    const my = compSumY[c]! / compSize[c]!;
    const d = Math.hypot(mx - torsoCenter.x, my - torsoCenter.y);
    if (d < bestTorsoDist) { bestTorsoDist = d; torsoComp = c; }
  }

  const armLComp = findOutwardComp(cuts.shoulder_l, sArmL);
  const armRComp = findOutwardComp(cuts.shoulder_r, sArmR);
  const legLComp = findOutwardComp(cuts.hip_l, sHipL, (x, y) => signedDist(cuts.crotch, x, y) * sCrotchL >= 0);
  const legRComp = findOutwardComp(cuts.hip_r, sHipR, (x, y) => signedDist(cuts.crotch, x, y) * sCrotchL <= 0);

  const compToPart = new Map<number, BodySocketPartId>();
  if (torsoComp > 0) compToPart.set(torsoComp, 'torso');
  if (armLComp > 0 && armLComp !== torsoComp) compToPart.set(armLComp, 'arm_l');
  if (armRComp > 0 && armRComp !== torsoComp) compToPart.set(armRComp, 'arm_r');
  if (legLComp > 0 && legLComp !== torsoComp) compToPart.set(legLComp, 'leg_l');
  if (legRComp > 0 && legRComp !== torsoComp) compToPart.set(legRComp, 'leg_r');

  // Assign any small secondary/disconnected components (e.g. an isolated hair/finger/outline speck) to the closest primary part
  const partCentroids: Array<{ id: BodySocketPartId; x: number; y: number }> = [];
  for (const [c, pid] of compToPart) {
    partCentroids.push({ id: pid, x: compSumX[c]! / compSize[c]!, y: compSumY[c]! / compSize[c]! });
  }
  for (let c = 1; c <= nextComp; c++) {
    if (compToPart.has(c)) continue;
    const mx = compSumX[c]! / compSize[c]!;
    const my = compSumY[c]! / compSize[c]!;
    let bestPart: BodySocketPartId = 'torso';
    let bestD = Infinity;
    for (const pc of partCentroids) {
      const d = Math.hypot(mx - pc.x, my - pc.y);
      if (d < bestD) { bestD = d; bestPart = pc.id; }
    }
    compToPart.set(c, bestPart);
  }

  const bufs: Record<BodySocketPartId, RgbaImage> = {
    torso: createImage(w, h),
    arm_l: createImage(w, h),
    arm_r: createImage(w, h),
    leg_l: createImage(w, h),
    leg_r: createImage(w, h),
  };

  const copyPx = (dst: RgbaImage, i: number) => {
    dst.data[i] = bodyImg.data[i]!;
    dst.data[i + 1] = bodyImg.data[i + 1]!;
    dst.data[i + 2] = bodyImg.data[i + 2]!;
    dst.data[i + 3] = bodyImg.data[i + 3]!;
  };

  // Copy every connected-component pixel into its owning part
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const i = idx * 4;
      if (bodyImg.data[i + 3]! < 16) continue;
      const c = comp[idx]!;
      if (c > 0) {
        const part = compToPart.get(c) || 'torso';
        copyPx(bufs[part], i);
      } else {
        // Barrier pixel: copy to both parts meeting at that socket seam
        const bId = barrier[idx]!;
        if (bId === 1) { copyPx(bufs.torso, i); copyPx(bufs.arm_l, i); }
        else if (bId === 2) { copyPx(bufs.torso, i); copyPx(bufs.arm_r, i); }
        else if (bId === 3) { copyPx(bufs.torso, i); copyPx(bufs.leg_l, i); }
        else if (bId === 4) { copyPx(bufs.torso, i); copyPx(bufs.leg_r, i); }
        else if (bId === 5) {
          const isLeft = signedDist(cuts.crotch, x, y) * sCrotchL >= 0;
          copyPx(isLeft ? bufs.leg_l : bufs.leg_r, i);
        }
      }
    }
  }

  // Add localized socket overlap (`overlapPx`) ONLY around the actual socket barrier pixels
  // so rotating shoulders/hips stay sealed without stealing distant chest/hip pixels.
  if (overlapPx > 0) {
    const r = Math.ceil(overlapPx);
    const r2 = overlapPx * overlapPx;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const bId = barrier[y * w + x]!;
        if (bId < 1 || bId > 4) continue;
        const limbPart: BodySocketPartId = bId === 1 ? 'arm_l' : bId === 2 ? 'arm_r' : bId === 3 ? 'leg_l' : 'leg_r';
        const y0 = Math.max(0, y - r);
        const y1 = Math.min(h - 1, y + r);
        const x0 = Math.max(0, x - r);
        const x1 = Math.min(w - 1, x + r);
        for (let ny = y0; ny <= y1; ny++) {
          const dy = ny - y;
          for (let nx = x0; nx <= x1; nx++) {
            const dx = nx - x;
            if (dx * dx + dy * dy > r2) continue;
            const nIdx = ny * w + nx;
            const ni = nIdx * 4;
            if (bodyImg.data[ni + 3]! < 16) continue;
            const owner = compToPart.get(comp[nIdx]!);
            if (owner === 'torso') copyPx(bufs[limbPart], ni);
            else if (owner === limbPart) copyPx(bufs.torso, ni);
          }
        }
      }
    }
  }

  const pivots: Record<BodySocketPartId, Point2> = {
    torso: { x: cx, y: (lineMid(cuts.hip_l).y + lineMid(cuts.hip_r).y) / 2 },
    arm_l: lineMid(cuts.shoulder_l),
    arm_r: lineMid(cuts.shoulder_r),
    leg_l: lineMid(effHipL),
    leg_r: lineMid(effHipR),
  };

  // Rounded ball-and-socket caps centered on each shoulder/hip pivot so extreme rotations
  // (Jump, Run, Attack) stay smoothly rounded and never expose triangular wedge gaps.
  const paintSocketCap = (limbId: BodySocketPartId, line: CutLine, sOut: number) => {
    const piv = pivots[limbId];
    const cutLen = Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y);
    const rad = Math.min(26, Math.max(10, Math.round(cutLen * 0.42)));
    const rad2 = rad * rad;
    // Sample interior fill color near the pivot (skipping dark outline pixels)
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let nCol = 0;
    const sampleR = Math.max(6, Math.round(rad * 0.5));
    for (let dy = -sampleR; dy <= sampleR; dy += 2) {
      for (let dx = -sampleR; dx <= sampleR; dx += 2) {
        const sx = Math.round(piv.x + dx);
        const sy = Math.round(piv.y + dy);
        if (!isOpaque(sx, sy)) continue;
        const si = (sy * w + sx) * 4;
        const lum = bodyImg.data[si]! * 0.3 + bodyImg.data[si + 1]! * 0.59 + bodyImg.data[si + 2]! * 0.11;
        if (lum < 55) continue; // ignore dark ink outlines
        rSum += bodyImg.data[si]!;
        gSum += bodyImg.data[si + 1]!;
        bSum += bodyImg.data[si + 2]!;
        nCol++;
      }
    }
    if (nCol === 0) return;
    const cr = Math.round(rSum / nCol);
    const cg = Math.round(gSum / nCol);
    const cb = Math.round(bSum / nCol);

    const limbBuf = bufs[limbId];
    const torsoBuf = bufs.torso;
    const y0 = Math.max(0, Math.floor(piv.y - rad));
    const y1 = Math.min(h - 1, Math.ceil(piv.y + rad));
    const x0 = Math.max(0, Math.floor(piv.x - rad));
    const x1 = Math.min(w - 1, Math.ceil(piv.x + rad));

    for (let y = y0; y <= y1; y++) {
      const dy = y - piv.y;
      for (let x = x0; x <= x1; x++) {
        const dx = x - piv.x;
        const d2 = dx * dx + dy * dy;
        if (d2 > rad2) continue;
        const idx = y * w + x;
        const i = idx * 4;
        const sd = signedDist(line, x, y) * sOut;
        // Limb gets a rounded ball cap on its inward (torso) side (only inside original silhouette)
        if (sd <= 2 && limbBuf.data[i + 3]! < 16 && bodyImg.data[i + 3]! >= 16) {
          limbBuf.data[i] = bodyImg.data[i]!;
          limbBuf.data[i + 1] = bodyImg.data[i + 1]!;
          limbBuf.data[i + 2] = bodyImg.data[i + 2]!;
          limbBuf.data[i + 3] = bodyImg.data[i + 3]!;
        } else if (sd <= 0 && limbBuf.data[i + 3]! < 16 && d2 <= (rad * 0.82) * (rad * 0.82)) {
          // Soft rounded fill just inside the ball radius if silhouette narrowed near the socket
          limbBuf.data[i] = cr;
          limbBuf.data[i + 1] = cg;
          limbBuf.data[i + 2] = cb;
          limbBuf.data[i + 3] = 255;
        }
        // Torso gets a matching rounded under-cap extending slightly into the limb socket
        if (sd >= -2 && torsoBuf.data[i + 3]! < 16 && bodyImg.data[i + 3]! >= 16 && d2 <= (rad * 0.85) * (rad * 0.85)) {
          torsoBuf.data[i] = bodyImg.data[i]!;
          torsoBuf.data[i + 1] = bodyImg.data[i + 1]!;
          torsoBuf.data[i + 2] = bodyImg.data[i + 2]!;
          torsoBuf.data[i + 3] = bodyImg.data[i + 3]!;
        }
      }
    }
  };

  paintSocketCap('arm_l', cuts.shoulder_l, sArmL);
  paintSocketCap('arm_r', cuts.shoulder_r, sArmR);
  paintSocketCap('leg_l', effHipL, sHipL);
  paintSocketCap('leg_r', effHipR, sHipR);

  const result = {} as Record<BodySocketPartId, CutPiece>;
  for (const id of ['torso', 'arm_l', 'arm_r', 'leg_l', 'leg_r'] as BodySocketPartId[]) {
    const cropped = cropTight(bufs[id]);
    result[id] = { id, sprite: cropped.sprite, origin: cropped.origin, pivot: pivots[id] };
  }
  return result;
}

export interface GearCutPiece {
  bone: string;
  band: 'behind' | 'under' | 'body' | 'front';
  sprite: RgbaImage;
  origin: Point2;
  pivot: Point2;
  stiff?: boolean;
}

/**
 * Splits a gear sprite according to its slot's socket rules:
 *  - `cloak`: sleeveless torso-only (`front` = collar/drape `body`, `back` = cape `body` drawn OVER hero's back)
 *  - `jacket` / `shirt`: split at Shoulder L/R into `torso`, `arm_l`, `arm_r`
 *  - `pants`: split at Hip L/R + Crotch into `torso`, `leg_l`, `leg_r`
 *  - `hat`: `head`
 */
export function cutGearBySockets(
  gearImg: RgbaImage,
  slot: GearSlot,
  view: ViewName,
  cuts: SocketCuts
): GearCutPiece[] {
  if (slot === 'cloak') {
    const cropped = cropTight(gearImg);
    return [
      {
        bone: 'torso',
        // In Back view, cloak cape defaults to `body` so it renders OVER the hero's back (not hidden behind bodysuit).
        band: 'body',
        sprite: cropped.sprite,
        origin: cropped.origin,
        pivot: { x: cropped.origin.x + cropped.sprite.width / 2, y: cropped.origin.y + cropped.sprite.height * 0.1 },
      },
    ];
  }
  if (slot === 'hat') {
    const cropped = cropTight(gearImg);
    return [
      {
        bone: 'head',
        band: 'body',
        sprite: cropped.sprite,
        origin: cropped.origin,
        pivot: { x: cropped.origin.x + cropped.sprite.width / 2, y: cropped.origin.y + cropped.sprite.height * 0.8 },
      },
    ];
  }
  // Resize/place gear into body-local socket space (cuts are in body-local space; gear is aligned to same bounds)
  const parts = cutBody5Parts(gearImg, cuts, 4);
  if (slot === 'shirt' || slot === 'jacket') {
    return (['torso', 'arm_l', 'arm_r'] as BodySocketPartId[])
      .map((id) => parts[id])
      .filter((p) => p.sprite.width > 2 && p.sprite.height > 2)
      .map((p) => ({ bone: p.id, band: 'body' as const, sprite: p.sprite, origin: p.origin, pivot: p.pivot }));
  }
  if (slot === 'pants') {
    return (['torso', 'leg_l', 'leg_r'] as BodySocketPartId[])
      .map((id) => parts[id])
      .filter((p) => p.sprite.width > 2 && p.sprite.height > 2)
      .map((p) => ({ bone: p.id, band: 'body' as const, sprite: p.sprite, origin: p.origin, pivot: p.pivot }));
  }
  return [];
}

/**
 * Renders a color-tinted RGBA overlay of the 5 cut regions (`torso`, `arm_l`, `arm_r`, `leg_l`, `leg_r`)
 * so Step 4 can show the exact Pelvis/Crotch & Shoulder cut split live before animating.
 */
export function renderCutPreviewRgba(bodyImg: RgbaImage, cuts: SocketCuts, gearSlot?: GearSlot): RgbaImage {
  const parts = cutBody5Parts(bodyImg, cuts, 0);
  const out = createImage(bodyImg.width, bodyImg.height);
  const palette: Record<BodySocketPartId, [number, number, number]> = {
    torso: [56, 189, 248],  // sky blue
    arm_l: [52, 211, 153],  // emerald
    arm_r: [45, 212, 191],  // teal
    leg_l: [251, 191, 36],  // amber
    leg_r: [244, 114, 182], // pink
  };
  const activeIds: BodySocketPartId[] =
    gearSlot === 'pants'
      ? ['torso', 'leg_l', 'leg_r']
      : gearSlot === 'shirt' || gearSlot === 'jacket'
        ? ['torso', 'arm_l', 'arm_r']
        : ['torso', 'arm_l', 'arm_r', 'leg_l', 'leg_r'];

  for (const id of activeIds) {
    const p = parts[id];
    const [r, g, b] = palette[id];
    for (let y = 0; y < p.sprite.height; y++) {
      const ty = p.origin.y + y;
      if (ty < 0 || ty >= out.height) continue;
      for (let x = 0; x < p.sprite.width; x++) {
        const tx = p.origin.x + x;
        if (tx < 0 || tx >= out.width) continue;
        if (p.sprite.data[(y * p.sprite.width + x) * 4 + 3]! < 16) continue;
        const o = (ty * out.width + tx) * 4;
        out.data[o] = r;
        out.data[o + 1] = g;
        out.data[o + 2] = b;
        out.data[o + 3] = 115;
      }
    }
  }
  return out;
}
