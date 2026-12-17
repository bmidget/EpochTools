import type { GarmentDefinition, GarmentPieceData, LayerSlot } from '../../../shared/src/schemas.ts';
import { analyzeBackground, removeBackground } from '../../puppet-maker/src/spriteImport/background.ts';
import { decodeJpeg } from '../../puppet-maker/src/spriteImport/jpeg.ts';
import {
  type RgbaImage,
  createImage,
  decodePng,
  encodePng,
  resizeImage,
} from '../../puppet-maker/src/spriteImport/raster.ts';
import { type AnalyzedSheet, analyzeSheet, extractIsland } from './cut.ts';
import { type ExportedSprite, buildGearExport, splitSpriteByStrokes } from './exportRig.ts';
import {
  type GearSlot,
  type HairZoneStroke,
  type PartTransform,
  type Point2,
  type Puppet2Project,
  type Rect2,
  type ViewName,
  autoAssign2x2,
  createDefaultProject,
  defaultViewState,
} from './model.ts';
import type { WardrobeBodyType } from './peel.ts';

function decodeImageBytes(bytes: Uint8Array): RgbaImage {
  const isJpg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
  return isJpg ? decodeJpeg(bytes) : decodePng(bytes);
}

export function parseHexRgb(hex: string): [number, number, number] {
  const clean = (hex || '#FF00FF').replace(/^#/, '');
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return [255, 0, 255];
}

function colorDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Removes a contrasting solid chroma key background (#FF00FF, #00FF00, #00FFFF, or #FFFFFF)
 * including interior hollow openings (collars, cuffs, waists, boot openings, face hole),
 * and performs 1–2 px chroma despill/fringe cleanup around boundary pixels.
 */
export function chromaKeyAndDespill(
  bytes: Uint8Array,
  chromaHex: string,
  tolerance = 58,
  despillPx = 2
): { image: RgbaImage; png: Uint8Array } {
  const src = decodeImageBytes(bytes);
  const { width: w, height: h } = src;
  const keyHex = (chromaHex || '#FF00FF').toUpperCase();

  // For white/checker fallback, delegate to existing smart background remover first
  if (keyHex === '#FFFFFF') {
    const analysis = analyzeBackground(src);
    const bg = removeBackground(src, { tolerance: 28, whiteFringe: despillPx }, analysis);
    return { image: bg.cutout, png: encodePng(bg.cutout) };
  }

  const [kr, kg, kb] = parseHexRgb(keyHex);
  const out = createImage(w, h);
  out.data.set(src.data);

  // Sample border corners to refine actual rendered chroma RGB (models sometimes shift #FF00FF -> #FE05FA)
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let sc = 0;
  const borderPts: Array<[number, number]> = [
    [1, 1], [w - 2, 1], [1, h - 2], [w - 2, h - 2],
    [Math.floor(w / 2), 1], [Math.floor(w / 2), h - 2],
    [1, Math.floor(h / 2)], [w - 2, Math.floor(h / 2)],
  ];
  for (const [bx, by] of borderPts) {
    if (bx < 0 || bx >= w || by < 0 || by >= h) continue;
    const i = (by * w + bx) * 4;
    if (src.data[i + 3]! < 128) continue;
    if (colorDist(src.data[i]!, src.data[i + 1]!, src.data[i + 2]!, kr, kg, kb) <= 95) {
      sr += src.data[i]!;
      sg += src.data[i + 1]!;
      sb += src.data[i + 2]!;
      sc++;
    }
  }
  const tr = sc > 0 ? Math.round(sr / sc) : kr;
  const tg = sc > 0 ? Math.round(sg / sc) : kg;
  const tb = sc > 0 ? Math.round(sb / sc) : kb;

  // Classify strong chroma pixels globally (handles hollow collars, cuffs, and face openings!)
  const isChroma = (r: number, g: number, b: number, tol: number): boolean => {
    if (colorDist(r, g, b, tr, tg, tb) <= tol) return true;
    // Also detect strongly saturated chroma-dominant pixels near the key hue
    if (keyHex === '#FF00FF') {
      return r > 180 && b > 180 && g < 110 && Math.min(r, b) - g > 95;
    }
    if (keyHex === '#00FF00') {
      return g > 180 && r < 110 && b < 110 && g - Math.max(r, b) > 95;
    }
    if (keyHex === '#00FFFF') {
      return g > 180 && b > 180 && r < 110 && Math.min(g, b) - r > 95;
    }
    return false;
  };

  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (out.data[o + 3]! < 16) {
      out.data[o + 3] = 0;
      continue;
    }
    const r = out.data[o]!;
    const g = out.data[o + 1]!;
    const b = out.data[o + 2]!;
    if (isChroma(r, g, b, tolerance)) {
      out.data[o + 3] = 0;
    }
  }

  // 1–2 px chroma despill & fringe cleanup around transparent edges
  const passes = Math.max(0, Math.min(3, Math.round(despillPx)));
  for (let pass = 0; pass < passes; pass++) {
    const prevAlpha = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) prevAlpha[i] = out.data[i * 4 + 3]!;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const o = idx * 4;
        if (prevAlpha[idx]! < 16) continue;
        // Check if within 1px of a transparent pixel
        let nearTrans = false;
        for (let dy = -1; dy <= 1 && !nearTrans; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || nx >= w || ny < 0 || ny >= h || prevAlpha[ny * w + nx]! < 16) {
              nearTrans = true;
              break;
            }
          }
        }
        if (!nearTrans) continue;

        let r = out.data[o]!;
        let g = out.data[o + 1]!;
        let b = out.data[o + 2]!;
        const d = colorDist(r, g, b, tr, tg, tb);
        // Strip semi-blended chroma halo fringe
        if (d <= tolerance * 1.65) {
          out.data[o + 3] = 0;
          continue;
        }
        // Despill chroma channel(s) on surviving edge pixels
        if (keyHex === '#FF00FF') {
          const spill = Math.min(r, b) - g;
          if (spill > 18) {
            r = Math.max(g, r - Math.round(spill * 0.75));
            b = Math.max(g, b - Math.round(spill * 0.75));
          }
        } else if (keyHex === '#00FF00') {
          const avg = Math.round((r + b) / 2);
          if (g > avg + 18) g = Math.round(avg + (g - avg) * 0.25);
        } else if (keyHex === '#00FFFF') {
          const spill = Math.min(g, b) - r;
          if (spill > 18) {
            g = Math.max(r, g - Math.round(spill * 0.75));
            b = Math.max(r, b - Math.round(spill * 0.75));
          }
        }
        out.data[o] = r;
        out.data[o + 1] = g;
        out.data[o + 2] = b;
      }
    }
  }

  return { image: out, png: encodePng(out) };
}

/** Computes the overall opaque bounding box of a sheet after removing its background. */
export function computeForegroundBounds(img: RgbaImage): Rect2 | null {
  const analysis = analyzeBackground(img);
  const { cutout } = removeBackground(img, { tolerance: 28, whiteFringe: 1 }, analysis);
  let x0 = cutout.width;
  let y0 = cutout.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < cutout.height; y++) {
    for (let x = 0; x < cutout.width; x++) {
      if (cutout.data[(y * cutout.width + x) * 4 + 3]! >= 128) {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0 || y1 < y0) return null;
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

export interface AnchorAlignResult {
  png: Uint8Array;
  driftPct: number;
  aligned: boolean;
  exceededThreshold: boolean;
  masterBounds: Rect2 | null;
  candidateBounds: Rect2 | null;
}

/**
 * Code-enforced Anchor Locking:
 * Compares candidate's head-to-foot bounding box against Pass 0 (master).
 * - If drift <= `pauseThreshold` (default 12%), auto-scales and translates candidate
 *   back onto master's exact head-to-foot height & foot baseline on a clean #FFFFFF canvas.
 * - If drift > `pauseThreshold`, flags `exceededThreshold = true` so the hands-free queue pauses.
 */
export function measureAndAnchorAlign(
  candidateBytes: Uint8Array,
  masterBytes: Uint8Array,
  pauseThreshold = 0.12
): AnchorAlignResult {
  const master = decodeImageBytes(masterBytes);
  const cand = decodeImageBytes(candidateBytes);
  const mBox = computeForegroundBounds(master);
  const cBox = computeForegroundBounds(cand);
  if (!mBox || !cBox || mBox.height < 8 || cBox.height < 8) {
    return {
      png: candidateBytes,
      driftPct: 0,
      aligned: false,
      exceededThreshold: false,
      masterBounds: mBox,
      candidateBounds: cBox,
    };
  }

  // Normalize coordinates into [0..1] canvas space so resolution differences are handled cleanly
  const mH = mBox.height / master.height;
  const cH = cBox.height / cand.height;
  const mCx = (mBox.x + mBox.width / 2) / master.width;
  const cCx = (cBox.x + cBox.width / 2) / cand.width;
  const mBot = (mBox.y + mBox.height) / master.height;
  const cBot = (cBox.y + cBox.height) / cand.height;

  const hDrift = Math.abs(cH - mH) / Math.max(0.01, mH);
  const xDrift = Math.abs(cCx - mCx);
  const yDrift = Math.abs(cBot - mBot);
  const driftPct = Math.round(Math.max(hDrift, xDrift, yDrift) * 1000) / 1000;

  if (driftPct > pauseThreshold) {
    return {
      png: candidateBytes,
      driftPct,
      aligned: false,
      exceededThreshold: true,
      masterBounds: mBox,
      candidateBounds: cBox,
    };
  }

  // If already tightly aligned and same dimensions, keep untouched
  if (driftPct <= 0.006 && cand.width === master.width && cand.height === master.height) {
    return {
      png: candidateBytes,
      driftPct,
      aligned: false,
      exceededThreshold: false,
      masterBounds: mBox,
      candidateBounds: cBox,
    };
  }

  // Auto-align candidate foreground onto master's exact bounding box height & foot baseline
  const scale = mBox.height / cBox.height;
  const scaledW = Math.max(1, Math.round(cand.width * scale));
  const scaledH = Math.max(1, Math.round(cand.height * scale));
  const resized = resizeImage(cand, scaledW, scaledH);

  const cCxScaled = (cBox.x + cBox.width / 2) * scale;
  const cBotScaled = (cBox.y + cBox.height) * scale;
  const mCxPx = mBox.x + mBox.width / 2;
  const mBotPx = mBox.y + mBox.height;
  const dx = Math.round(mCxPx - cCxScaled);
  const dy = Math.round(mBotPx - cBotScaled);

  const canvas = createImage(master.width, master.height);
  // Fill pure #FFFFFF background
  for (let i = 0; i < master.width * master.height; i++) {
    const o = i * 4;
    canvas.data[o] = 255;
    canvas.data[o + 1] = 255;
    canvas.data[o + 2] = 255;
    canvas.data[o + 3] = 255;
  }

  for (let y = 0; y < resized.height; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= master.height) continue;
    for (let x = 0; x < resized.width; x++) {
      const tx = x + dx;
      if (tx < 0 || tx >= master.width) continue;
      const si = (y * resized.width + x) * 4;
      const a = resized.data[si + 3]!;
      if (a < 8) continue;
      const di = (ty * master.width + tx) * 4;
      canvas.data[di] = resized.data[si]!;
      canvas.data[di + 1] = resized.data[si + 1]!;
      canvas.data[di + 2] = resized.data[si + 2]!;
      canvas.data[di + 3] = 255;
    }
  }

  return {
    png: encodePng(canvas),
    driftPct,
    aligned: true,
    exceededThreshold: false,
    masterBounds: mBox,
    candidateBounds: cBox,
  };
}

export const REF_HERO_RIG_HEIGHT = 550;

/** Canonical garment height as a fraction of the 550 px Hero rig height. */
export const SLOT_RIG_HEIGHT_RATIO: Record<GearSlot | 'hair', number> = {
  hat: 0.24,
  cloak: 0.56,
  jacket: 0.42,
  shirt: 0.28,
  pants: 0.46,
  boots: 0.22,
  gloves: 0.14,
  hair: 0.52,
};

/**
 * Groups all islands on a 2-view sheet into left-half (`x < W/2`) and right-half (`x >= W/2`)
 * unified sprites so slightly detached hair wisps/strands are never dropped.
 */
export function extractHalfUnionSprites(sheet: AnalyzedSheet): { left: RgbaImage | null; right: RgbaImage | null } {
  const midX = sheet.width / 2;
  const buildHalf = (wantLeft: boolean): RgbaImage | null => {
    const group = sheet.islands.filter((isl) => (wantLeft ? isl.centroid.x < midX : isl.centroid.x >= midX));
    if (!group.length) return null;
    const ids = new Set(group.map((g) => g.id));
    let x0 = sheet.width;
    let y0 = sheet.height;
    let x1 = -1;
    let y1 = -1;
    for (const g of group) {
      if (g.bounds.x < x0) x0 = g.bounds.x;
      if (g.bounds.y < y0) y0 = g.bounds.y;
      if (g.bounds.x + g.bounds.width - 1 > x1) x1 = g.bounds.x + g.bounds.width - 1;
      if (g.bounds.y + g.bounds.height - 1 > y1) y1 = g.bounds.y + g.bounds.height - 1;
    }
    if (x1 < x0 || y1 < y0) return null;
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const img = createImage(w, h);
    for (let y = 0; y < h; y++) {
      const sy = y0 + y;
      for (let x = 0; x < w; x++) {
        const sx = x0 + x;
        const si = sy * sheet.width + sx;
        if (!ids.has(sheet.labels[si]!)) continue;
        const di = (y * w + x) * 4;
        img.data[di] = sheet.cutout.data[si * 4]!;
        img.data[di + 1] = sheet.cutout.data[si * 4 + 1]!;
        img.data[di + 2] = sheet.cutout.data[si * 4 + 2]!;
        img.data[di + 3] = sheet.cutout.data[si * 4 + 3]!;
      }
    }
    return img;
  };
  return { left: buildHalf(true), right: buildHalf(false) };
}

export function scaleSpritesToRig(sprites: ExportedSprite[], slot: GearSlot | 'hair'): { sprites: ExportedSprite[]; factor: number } {
  if (!sprites.length) return { sprites, factor: 1 };
  const maxH = Math.max(...sprites.map((s) => s.image.height));
  if (maxH <= 0) return { sprites, factor: 1 };
  const targetH = Math.round(REF_HERO_RIG_HEIGHT * (SLOT_RIG_HEIGHT_RATIO[slot] ?? 0.35));
  const factor = Math.max(0.12, Math.min(2.0, targetH / maxH));
  if (Math.abs(factor - 1) < 0.03) return { sprites, factor: 1 };
  return {
    factor,
    sprites: sprites.map((sp) => ({
      name: sp.name,
      image: resizeImage(
        sp.image,
        Math.max(1, Math.round(sp.image.width * factor)),
        Math.max(1, Math.round(sp.image.height * factor))
      ),
    })),
  };
}

/**
 * Applies user Step 4 gear transform nudges (scale, x/y offset in body-local coords, pivot, band)
 * losslessly from `baseSprites` onto a draft `GarmentDefinition`.
 */
export function applyGearTransformToDraft(
  baseDef: GarmentDefinition,
  baseSprites: ExportedSprite[],
  transforms: Partial<Record<ViewName, PartTransform>>,
  rigScale = 1,
  strokesByView?: Partial<Record<ViewName, HairZoneStroke[]>>,
  anchorBodyPos?: Partial<Record<ViewName, Point2>>
): { def: GarmentDefinition; sprites: ExportedSprite[] } {
  const byName = new Map(baseSprites.map((s) => [s.name, s.image]));
  const outSprites: ExportedSprite[] = [];
  const nextViews: Partial<Record<ViewName, { pieces: GarmentPieceData[] }>> = {};

  for (const view of ['front', 'back'] as ViewName[]) {
    const vd = baseDef.views[view];
    if (!vd) continue;
    const t = transforms[view];
    const userScale = t && Number.isFinite(t.scale) ? Math.max(0.2, Math.min(3.0, t.scale)) : 1;
    // t.x / t.y are stored as body-local deltas (dx, dy) relative to the default bone anchor (0, 0)
    const dx = t && Number.isFinite(t.x) ? Math.round(t.x * rigScale * 10) / 10 : 0;
    const dy = t && Number.isFinite(t.y) ? Math.round(-t.y * rigScale * 10) / 10 : 0; // rig Y is up
    const vStrokes = strokesByView?.[view];
    const bodyAnchor = anchorBodyPos?.[view];

    const nextPieces: GarmentPieceData[] = [];
    for (const piece of vd.pieces) {
      const baseImg = byName.get(piece.sprite);
      const baseAt = piece.at ?? [0, 0];
      const at: [number, number] = [
        Math.round((baseAt[0] + dx) * 10) / 10,
        Math.round((baseAt[1] + dy) * 10) / 10,
      ];
      const pivX = t && Number.isFinite(t.pivotX) ? t.pivotX : piece.pivotX;
      const pivY = t && Number.isFinite(t.pivotY) ? t.pivotY : piece.pivotY;
      const pieceBand = t?.band === 'behind' ? 'behind' : t?.band === 'body' ? 'body' : piece.band;

      if (baseImg && vStrokes?.length && bodyAnchor && (baseDef.style === 'cloak' || vd.pieces.length === 1)) {
        const scaledImg = Math.abs(userScale - 1) < 0.01
          ? baseImg
          : resizeImage(
              baseImg,
              Math.max(1, Math.round(baseImg.width * userScale)),
              Math.max(1, Math.round(baseImg.height * userScale))
            );
        const bodyToRig = rigScale > 0 ? 1 / rigScale : 1;
        const split = splitSpriteByStrokes(
          scaledImg,
          {
            x: bodyAnchor.x + (t?.x || 0),
            y: bodyAnchor.y + (t?.y || 0),
            scale: bodyToRig,
            rot: t?.rot || 0,
            pivotX: pivX,
            pivotY: pivY,
            band: 'body',
          },
          vStrokes
        );
        outSprites.push({ name: piece.sprite, image: split.front });
        nextPieces.push({
          ...piece,
          pivotX: pivX,
          pivotY: pivY,
          band: 'body',
          ...(Math.abs(at[0]) > 0.1 || Math.abs(at[1]) > 0.1 ? { at } : {}),
        });
        if (split.behind) {
          const behindName = `${piece.sprite}_behind`;
          outSprites.push({ name: behindName, image: split.behind });
          nextPieces.push({
            ...piece,
            sprite: behindName,
            pivotX: pivX,
            pivotY: pivY,
            band: 'behind',
            ...(Math.abs(at[0]) > 0.1 || Math.abs(at[1]) > 0.1 ? { at } : {}),
          });
        }
        continue;
      }

      if (baseImg) {
        const img = Math.abs(userScale - 1) < 0.01
          ? baseImg
          : resizeImage(
              baseImg,
              Math.max(1, Math.round(baseImg.width * userScale)),
              Math.max(1, Math.round(baseImg.height * userScale))
            );
        outSprites.push({ name: piece.sprite, image: img });
      }
      nextPieces.push({
        ...piece,
        pivotX: pivX,
        pivotY: pivY,
        band: pieceBand,
        ...(Math.abs(at[0]) > 0.1 || Math.abs(at[1]) > 0.1 ? { at } : {}),
      });
    }
    nextViews[view] = { pieces: nextPieces };
  }

  return {
    def: { ...baseDef, views: nextViews },
    sprites: outSprites,
  };
}

export interface DraftGarmentBuild {
  def: GarmentDefinition;
  sprites: ExportedSprite[];
  cleanPng: Uint8Array;
  gearProject: Puppet2Project;
}

/**
 * Chroma-keys, despills, auto-assigns islands, scales into 550 px Hero rig space, and cuts
 * an isolated garment/hair sheet into a ready-to-preview draft `GarmentDefinition` + cut PNG sprites.
 */
export function buildDraftGarmentFromIsolated(
  rawBytes: Uint8Array,
  opts: {
    gearId: string;
    gearName: string;
    slot: GearSlot | 'hair';
    chromaHex: string;
    bodyType: WardrobeBodyType;
    sourceHeightInches: number;
    spriteRootPrefix: string;
  }
): DraftGarmentBuild {
  const { png: cleanPng } = chromaKeyAndDespill(rawBytes, opts.chromaHex, 58, 2);
  const sheet = analyzeSheet(cleanPng, { mode: 'alpha', tolerance: 24, whiteFringe: 0 });

  const gearProj = createDefaultProject(opts.gearId, opts.gearName, 'gear');
  gearProj.bodyType = opts.bodyType;
  gearProj.height = {
    feet: Math.floor(opts.sourceHeightInches / 12),
    inches: opts.sourceHeightInches % 12,
  };
  gearProj.bg = { mode: 'alpha', tolerance: 24, whiteFringe: 0 };

  if (opts.slot === 'hair') {
    const halves = extractHalfUnionSprites(sheet);
    const rawSprites: ExportedSprite[] = [];
    const views: Partial<Record<ViewName, { pieces: GarmentPieceData[] }>> = {};
    const entries: Array<[ViewName, RgbaImage | null]> = [['front', halves.left], ['back', halves.right]];
    for (const [view, img] of entries) {
      if (!img) continue;
      const spName = `${view}_hair`;
      rawSprites.push({ name: spName, image: img });
      views[view] = {
        pieces: [{
          bone: 'head',
          sprite: spName,
          pivotX: 0.5,
          pivotY: 0.5,
          band: 'body',
        }],
      };
    }
    const { sprites } = scaleSpritesToRig(rawSprites, 'hair');
    const def: GarmentDefinition = {
      id: opts.gearId,
      origin: 'playground',
      name: opts.gearName,
      slot: 'hair',
      bodyType: opts.bodyType,
      sourceHeightInches: opts.sourceHeightInches,
      spriteRoot: `${opts.spriteRootPrefix}/${opts.gearId}`,
      views,
    };
    return { def, sprites, cleanPng, gearProject: gearProj };
  }

  gearProj.gearSlot = opts.slot;
  if (opts.slot === 'boots' || opts.slot === 'gloves') {
    gearProj.assignments = autoAssign2x2(sheet.islands, opts.slot);
  } else {
    const two = [...sheet.islands].slice(0, 2).sort((a, b) => a.centroid.x - b.centroid.x);
    if (two[0]) {
      gearProj.assignments[String(two[0].id)] = `${opts.slot}_front`;
      gearProj.views.front = defaultViewState(two[0].bounds.width, two[0].bounds.height, 'front');
    }
    if (two[1]) {
      gearProj.assignments[String(two[1].id)] = `${opts.slot}_back`;
      gearProj.views.back = defaultViewState(two[1].bounds.width, two[1].bounds.height, 'back');
    }
  }

  const bundle = buildGearExport(gearProj, sheet);
  const { sprites } = scaleSpritesToRig(bundle.sprites, opts.slot);
  const def: GarmentDefinition = {
    ...bundle.def,
    bodyType: opts.bodyType,
    sourceHeightInches: opts.sourceHeightInches,
    spriteRoot: `${opts.spriteRootPrefix}/${opts.gearId}`,
  };
  return { def, sprites, cleanPng, gearProject: gearProj };
}

export interface CompositedHeroSheet {
  png: Uint8Array;
  hairFrontBounds: Rect2 | null;
  hairBackBounds: Rect2 | null;
}

/**
 * Composites the early-peeled `hair_front` + `hair_back` islands from `passes/hair_gear.png`
 * cleanly into a dedicated bottom strip of the `hero_parts` sheet on pure `#FFFFFF`,
 * so Puppet 2 Steps 3–5 can assign, position, scale, and paint behind-body hair masks on the hero.
 */
export function compositeHairOntoHeroSheet(
  heroBytes: Uint8Array,
  hairGearBytes: Uint8Array
): CompositedHeroSheet {
  const hero = decodeImageBytes(heroBytes);
  const hairSheet = analyzeSheet(hairGearBytes, { mode: 'alpha', tolerance: 24, whiteFringe: 0 });
  const halves = extractHalfUnionSprites(hairSheet);
  const extractedImgs = [halves.left, halves.right].filter((x): x is RgbaImage => x !== null);
  if (!extractedImgs.length) {
    return { png: heroBytes, hairFrontBounds: null, hairBackBounds: null };
  }

  // Scale hair islands proportionally if the hair sheet resolution differs from hero sheet
  const scale = hairSheet.height > 0 ? Math.min(1.5, Math.max(0.25, hero.height / hairSheet.height)) : 1;
  const scaledImgs = extractedImgs.map((im) =>
    Math.abs(scale - 1) < 0.02
      ? im
      : resizeImage(im, Math.max(1, Math.round(im.width * scale)), Math.max(1, Math.round(im.height * scale)))
  );

  const padTop = 44;
  const padBottom = 44;
  const gapX = 64;
  const rowH = Math.max(...scaledImgs.map((im) => im.height));
  const rowW = scaledImgs.reduce((s, im) => s + im.width, 0) + gapX * Math.max(0, scaledImgs.length - 1);

  const outW = Math.max(hero.width, rowW + 88);
  const outH = hero.height + padTop + rowH + padBottom;
  const canvas = createImage(outW, outH);

  // Fill pure #FFFFFF background
  for (let i = 0; i < outW * outH; i++) {
    const o = i * 4;
    canvas.data[o] = 255;
    canvas.data[o + 1] = 255;
    canvas.data[o + 2] = 255;
    canvas.data[o + 3] = 255;
  }

  // Blit hero sheet centered horizontally at top
  const heroOffX = Math.floor((outW - hero.width) / 2);
  for (let y = 0; y < hero.height; y++) {
    for (let x = 0; x < hero.width; x++) {
      const si = (y * hero.width + x) * 4;
      const a = hero.data[si + 3]!;
      if (a < 8) continue;
      const di = (y * outW + (heroOffX + x)) * 4;
      canvas.data[di] = hero.data[si]!;
      canvas.data[di + 1] = hero.data[si + 1]!;
      canvas.data[di + 2] = hero.data[si + 2]!;
      canvas.data[di + 3] = 255;
    }
  }

  // Blit hair_front (left) and hair_back (right) into the bottom strip
  const placed: Rect2[] = [];
  let cursorX = Math.floor((outW - rowW) / 2);
  const baseY = hero.height + padTop;
  for (const im of scaledImgs) {
    const offY = baseY + Math.floor((rowH - im.height) / 2);
    for (let y = 0; y < im.height; y++) {
      for (let x = 0; x < im.width; x++) {
        const si = (y * im.width + x) * 4;
        const a = im.data[si + 3]!;
        if (a < 16) continue;
        const di = ((offY + y) * outW + (cursorX + x)) * 4;
        const af = a / 255;
        canvas.data[di] = Math.round(im.data[si]! * af + 255 * (1 - af));
        canvas.data[di + 1] = Math.round(im.data[si + 1]! * af + 255 * (1 - af));
        canvas.data[di + 2] = Math.round(im.data[si + 2]! * af + 255 * (1 - af));
        canvas.data[di + 3] = 255;
      }
    }
    placed.push({ x: cursorX, y: offY, width: im.width, height: im.height });
    cursorX += im.width + gapX;
  }

  return {
    png: encodePng(canvas),
    hairFrontBounds: placed[0] ?? null,
    hairBackBounds: placed[1] ?? null,
  };
}
