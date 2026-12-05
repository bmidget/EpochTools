/**
 * Exports procedural cardboard foliage cutouts from stage-studio (`cardboardShapes.ts`)
 * as tight-trimmed RGBA PNGs directly into EpochDeckbuilder's `Assets/Resources/Foliage/`.
 *
 * Run: bun run packages/stage-studio/src/exportFoliage.ts [foliageJsonPath] [resourcesRoot]
 */
import fs from 'node:fs';
import path from 'node:path';
import { encodePng } from '../../puppet-maker/src/spriteImport/raster.ts';
import { buildCardDesign, cutoutPalette, type CardDesign, type CardPart } from './cardboardShapes.ts';
import { hexToRgb, shadeColor } from './stageEngine.ts';

type Rgba = [number, number, number, number];

function parseHexRgba(hex: string, alpha = 255): Rgba {
  const [r, g, b] = hexToRgb(hex);
  return [r, g, b, alpha];
}

function blendOver(dst: Uint8ClampedArray, idx: number, src: Rgba): void {
  const sa = src[3] / 255;
  if (sa <= 0) return;
  if (sa >= 1) {
    dst[idx] = src[0];
    dst[idx + 1] = src[1];
    dst[idx + 2] = src[2];
    dst[idx + 3] = 255;
    return;
  }
  const da = dst[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  dst[idx] = Math.round((src[0] * sa + dst[idx] * da * (1 - sa)) / outA);
  dst[idx + 1] = Math.round((src[1] * sa + dst[idx + 1] * da * (1 - sa)) / outA);
  dst[idx + 2] = Math.round((src[2] * sa + dst[idx + 2] * da * (1 - sa)) / outA);
  dst[idx + 3] = Math.round(outA * 255);
}

function fillPolygon(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  pts: Array<[number, number]>,
  color: Rgba,
  clipMask?: Uint8Array
): void {
  if (pts.length < 3) return;
  let minY = h;
  let maxY = 0;
  for (const [, py] of pts) {
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(h - 1, Math.ceil(maxY));
  const nodes: number[] = [];

  for (let y = y0; y <= y1; y++) {
    const sy = y + 0.5;
    nodes.length = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i]!;
      const [xj, yj] = pts[j]!;
      if ((yi < sy && yj >= sy) || (yj < sy && yi >= sy)) {
        nodes.push(xi + ((sy - yi) / (yj - yi)) * (xj - xi));
      }
    }
    nodes.sort((a, b) => a - b);
    for (let k = 0; k + 1 < nodes.length; k += 2) {
      const x0 = Math.max(0, Math.floor(nodes[k]!));
      const x1 = Math.min(w - 1, Math.ceil(nodes[k + 1]!));
      for (let x = x0; x <= x1; x++) {
        if (clipMask && clipMask[y * w + x] === 0) continue;
        blendOver(buf, (y * w + x) * 4, color);
      }
    }
  }
}

function strokePolyline(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  pts: Array<[number, number]>,
  radius: number,
  color: Rgba,
  closed: boolean,
  clipMask?: Uint8Array
): void {
  if (pts.length < 2) return;
  const r2 = radius * radius;
  const segCount = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segCount; i++) {
    const [x0, y0] = pts[i]!;
    const [x1, y1] = pts[(i + 1) % pts.length]!;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - radius - 1));
    const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + radius + 1));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - radius - 1));
    const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + radius + 1));
    const dx = x1 - x0;
    const dy = y1 - y0;
    const lenSq = dx * dx + dy * dy;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (clipMask && clipMask[y * w + x] === 0) continue;
        const px = x + 0.5 - x0;
        const py = y + 0.5 - y0;
        const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq)) : 0;
        const cx = px - dx * t;
        const cy = py - dy * t;
        if (cx * cx + cy * cy <= r2) {
          blendOver(buf, (y * w + x) * 4, color);
        }
      }
    }
  }
}

function rasterizeDesign(cut: Record<string, unknown>, design: CardDesign, texH = 256): { data: Uint8ClampedArray; width: number; height: number } {
  const aspect = design.aspect;
  const pad = Math.ceil(texH * 0.08);
  const W = Math.ceil(aspect * texH) + pad * 2;
  const H = texH + pad * 2;
  const toPx = (pt: [number, number]): [number, number] => [
    pad + (pt[0] + aspect / 2) * texH,
    pad + (1 - pt[1]) * texH,
  ];

  const palette = cutoutPalette(cut);
  const roleColor = (role: string): Rgba => {
    if (role === 'ink') return parseHexRgba('#2A2018');
    const base = (palette as Record<string, string>)[role] || palette.main;
    return parseHexRgba(shadeColor(base, '#FFFFFF', 0, 1, 1));
  };

  const bodies = design.parts.filter((p) => p.layer === 'body' && p.poly);
  const paints = design.parts.filter((p) => p.layer !== 'body');
  const buf = new Uint8ClampedArray(W * H * 4);
  const bodyMask = new Uint8Array(W * H);

  const inkRadius = Math.max(1.4, texH * 0.011);
  const inkCol = roleColor('ink');

  // 1. Ink silhouette outline + fill body mask
  for (const part of bodies) {
    const pxPts = part.poly!.map(toPx);
    strokePolyline(buf, W, H, pxPts, inkRadius, inkCol, true);
  }
  const maskTemp = new Uint8ClampedArray(W * H * 4);
  for (const part of bodies) {
    const pxPts = part.poly!.map(toPx);
    fillPolygon(buf, W, H, pxPts, roleColor(part.role));
    fillPolygon(maskTemp, W, H, pxPts, [255, 255, 255, 255]);
  }
  for (let i = 0; i < W * H; i++) {
    bodyMask[i] = maskTemp[i * 4 + 3] > 0 ? 1 : 0;
  }

  // 2. Paint details clipped inside body silhouette
  for (const part of paints as CardPart[]) {
    const col = roleColor(part.role);
    if (part.poly) {
      fillPolygon(buf, W, H, part.poly.map(toPx), col, bodyMask);
    } else if (part.line) {
      const r = Math.max(1, ((part.width ?? 0.01) * texH) / 2);
      strokePolyline(buf, W, H, part.line.map(toPx), r, col, false, bodyMask);
    }
  }

  // 3. Subtle corrugated cardboard grain over opaque pixels
  for (let y = 0; y < H; y++) {
    const rib = Math.sin((y / texH) * Math.PI * 2 * 26) * 0.035;
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      if (buf[idx + 3] === 0) continue;
      const speck = (((x * 73856093) ^ (y * 19349663)) & 255) / 255 - 0.5;
      const mul = 1 + rib + speck * 0.04;
      buf[idx] = Math.max(0, Math.min(255, Math.round(buf[idx]! * mul)));
      buf[idx + 1] = Math.max(0, Math.min(255, Math.round(buf[idx + 1]! * mul)));
      buf[idx + 2] = Math.max(0, Math.min(255, Math.round(buf[idx + 2]! * mul)));
    }
  }

  // 4. Tight-trim to opaque bounds (+ 2px margin)
  let minX = W;
  let maxX = -1;
  let minY = H;
  let maxY = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (buf[(y * W + x) * 4 + 3]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return { data: buf, width: W, height: H };
  }
  const margin = 2;
  minX = Math.max(0, minX - margin);
  minY = Math.max(0, minY - margin);
  maxX = Math.min(W - 1, maxX + margin);
  maxY = Math.min(H - 1, maxY + margin);
  const tw = maxX - minX + 1;
  const th = maxY - minY + 1;
  const trimmed = new Uint8ClampedArray(tw * th * 4);
  for (let y = 0; y < th; y++) {
    const srcOff = ((minY + y) * W + minX) * 4;
    trimmed.set(buf.subarray(srcOff, srcOff + tw * 4), y * tw * 4);
  }
  return { data: trimmed, width: tw, height: th };
}

function main() {
  const foliagePath = process.argv[2] ?? '/Users/bmidget/Games/EpochTools/data/master/BaseCampaign/foliage.json';
  const resourcesRoot = process.argv[3] ?? '/Users/bmidget/Games/EpochDeckbuilder/Assets/Resources';
  const config = JSON.parse(fs.readFileSync(foliagePath, 'utf8')) as { cutouts: Array<Record<string, unknown>> };

  let exported = 0;
  for (const cut of config.cutouts) {
    const sprite = String(cut.sprite ?? '');
    if (!sprite) continue;
    const design = buildCardDesign(cut);
    const { data, width, height } = rasterizeDesign(cut, design, 256);
    const outPath = path.join(resourcesRoot, `${sprite}.png`);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const png = encodePng({ width, height, data });
    fs.writeFileSync(outPath, png);
    exported++;
  }
  console.log(`Exported ${exported} tight-trimmed cardboard foliage PNGs to ${resourcesRoot}`);
}

main();
