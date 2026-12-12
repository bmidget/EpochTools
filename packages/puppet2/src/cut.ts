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
 * Arms and legs remain un-cut continuous sprites so `skin.ts` bends them smoothly at elbows/knees.
 * A small overlap margin (`overlapPx`) keeps sockets sealed when limbs rotate.
 */
export function cutBody5Parts(bodyImg: RgbaImage, cuts: SocketCuts, overlapPx = 4): Record<BodySocketPartId, CutPiece> {
  const { width: w, height: h } = bodyImg;
  const cx = w * 0.5;
  // Determine which side of each socket line points outward (away from torso center)
  const torsoCenter = { x: cx, y: h * 0.28 };
  const signOut = (line: CutLine, ref: Point2) => (signedDist(line, ref.x, ref.y) <= 0 ? 1 : -1);
  const sArmL = signOut(cuts.shoulder_l, torsoCenter);
  const sArmR = signOut(cuts.shoulder_r, torsoCenter);
  const sHipL = signOut(cuts.hip_l, torsoCenter);
  const sHipR = signOut(cuts.hip_r, torsoCenter);
  const sCrotchL = signOut(cuts.crotch, { x: w * 0.75, y: h * 0.75 });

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

  const shLMaxY = Math.max(cuts.shoulder_l.a.y, cuts.shoulder_l.b.y);
  const shRMaxY = Math.max(cuts.shoulder_r.a.y, cuts.shoulder_r.b.y);
  const armpitL = cuts.shoulder_l.b.y >= cuts.shoulder_l.a.y ? cuts.shoulder_l.b : cuts.shoulder_l.a;
  const armpitR = cuts.shoulder_r.b.y >= cuts.shoulder_r.a.y ? cuts.shoulder_r.b : cuts.shoulder_r.a;
  const hipLOuter = cuts.hip_l.a.x <= cuts.hip_l.b.x ? cuts.hip_l.a : cuts.hip_l.b;
  const hipROuter = cuts.hip_r.a.x >= cuts.hip_r.b.x ? cuts.hip_r.a : cuts.hip_r.b;
  const hipLMinY = Math.min(cuts.hip_l.a.y, cuts.hip_l.b.y);
  const hipRMinY = Math.min(cuts.hip_r.a.y, cuts.hip_r.b.y);
  const crotchMaxY = Math.max(cuts.crotch.a.y, cuts.crotch.b.y);
  const crotchBottomX = cuts.crotch.b.y >= cuts.crotch.a.y ? cuts.crotch.b.x : cuts.crotch.a.x;

  // Separating ray from armpit -> outer hip (clamped so it never slants inward below the hip)
  // cleanly separates arms/hands from torso and legs without a hardcoded Y cutoff.
  const sepLX = (y: number): number => {
    if (y <= armpitL.y) return armpitL.x;
    const dy = Math.max(1, hipLOuter.y - armpitL.y);
    if (y <= hipLOuter.y) return armpitL.x + ((hipLOuter.x - armpitL.x) * (y - armpitL.y)) / dy;
    const slope = Math.min(0, hipLOuter.x - armpitL.x) / dy;
    return hipLOuter.x + slope * (y - hipLOuter.y);
  };
  const sepRX = (y: number): number => {
    if (y <= armpitR.y) return armpitR.x;
    const dy = Math.max(1, hipROuter.y - armpitR.y);
    if (y <= hipROuter.y) return armpitR.x + ((hipROuter.x - armpitR.x) * (y - armpitR.y)) / dy;
    const slope = Math.max(0, hipROuter.x - armpitR.x) / dy;
    return hipROuter.x + slope * (y - hipROuter.y);
  };

  for (let y = 0; y < h; y++) {
    const sxL = sepLX(y);
    const sxR = sepRX(y);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (bodyImg.data[i + 3]! < 16) continue;
      // Shoulder cuts use the socket line above the armpit and the armpit->hip ray below it,
      // so diagonal shoulder lines never slice through the chest/waist and arms never steal thigh pixels.
      const dArmL = y <= shLMaxY ? signedDist(cuts.shoulder_l, x, y) * sArmL : sxL - x;
      const dArmR = y <= shRMaxY ? signedDist(cuts.shoulder_r, x, y) * sArmR : x - sxR;
      const dHipL = signedDist(cuts.hip_l, x, y) * sHipL;
      const dHipR = signedDist(cuts.hip_r, x, y) * sHipR;
      // Crotch split uses the crotch line above its bottom endpoint and vertical crotchBottomX below it.
      const dCrotch = y <= crotchMaxY ? signedDist(cuts.crotch, x, y) * sCrotchL : crotchBottomX - x; // > 0 = left leg side

      const isArmL = dArmL > -overlapPx && x < cx - 2;
      const isArmR = dArmR > -overlapPx && x > cx + 2;
      const isLegL = y >= hipLMinY - overlapPx && dHipL > -overlapPx && dCrotch >= -2 && x >= sxL - overlapPx;
      const isLegR = y >= hipRMinY - overlapPx && dHipR > -overlapPx && dCrotch <= 2 && x <= sxR + overlapPx;

      if (isArmL) copyPx(bufs.arm_l, i);
      if (isArmR) copyPx(bufs.arm_r, i);
      if (isLegL) copyPx(bufs.leg_l, i);
      if (isLegR) copyPx(bufs.leg_r, i);
      // Torso gets pixels not strictly outside any socket (with slight overlap inside sockets)
      const strictlyOutside =
        (dArmL > overlapPx && x < cx - 2) ||
        (dArmR > overlapPx && x > cx + 2) ||
        (y >= hipLMinY - overlapPx && dHipL > overlapPx && dCrotch >= 0 && x >= sxL) ||
        (y >= hipRMinY - overlapPx && dHipR > overlapPx && dCrotch < 0 && x <= sxR);
      if (!strictlyOutside) copyPx(bufs.torso, i);
    }
  }

  const pivots: Record<BodySocketPartId, Point2> = {
    torso: { x: cx, y: (lineMid(cuts.hip_l).y + lineMid(cuts.hip_r).y) / 2 },
    arm_l: lineMid(cuts.shoulder_l),
    arm_r: lineMid(cuts.shoulder_r),
    leg_l: lineMid(cuts.hip_l),
    leg_r: lineMid(cuts.hip_r),
  };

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
 *  - `cloak`: sleeveless torso-only (`front` = collar `body`, `back` = cape `behind`)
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
        band: view === 'back' ? 'behind' : 'body',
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
