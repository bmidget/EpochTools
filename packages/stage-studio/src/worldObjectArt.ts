import { removeBackground, type BackgroundSettings } from '../../puppet-maker/src/spriteImport/background.ts';
import { decodeJpeg } from '../../puppet-maker/src/spriteImport/jpeg.ts';
import { cropImage, decodePng, encodePng, isJpeg, isPng, resizeImage, type RgbaImage } from '../../puppet-maker/src/spriteImport/raster.ts';

/**
 * Image → world-object sprite: decode (PNG / JPEG), optional background removal (Puppet Maker's
 * tested pipeline: real alpha, flat colour or a painted checkerboard), trim to the art with a small
 * margin, limit the size and encode as PNG. Used for imports and AI results alike.
 */

export type ArtBackgroundMode = 'auto' | 'off' | 'solid' | 'checker' | 'alpha';

export interface ArtProcessOptions {
  background?: ArtBackgroundMode;
  /** Colour distance treated as background (null / undefined = auto). */
  tolerance?: number | null;
  /** Longest side of the result in px (default 1024). */
  maxSize?: number;
  /** Transparent margin kept around the art (px, default 2). */
  margin?: number;
}

export interface ArtProcessResult {
  png: Uint8Array;
  width: number;
  height: number;
  /** Share of the picture that is art (0…1), and background-removal notes. */
  foregroundShare: number;
  mode: string;
  warnings: string[];
  /** The kept box, as fractions of the source picture (after trimming, before resizing). */
  crop: { x0: number; y0: number; x1: number; y1: number };
}

export function decodeArtBytes(bytes: Uint8Array): RgbaImage {
  if (isPng(bytes)) return decodePng(bytes);
  if (isJpeg(bytes)) return decodeJpeg(bytes);
  throw new Error('Unsupported image format — use PNG or JPEG.');
}

/** Decodes a base64 string with or without a `data:` prefix. */
export function base64Bytes(b64: string): Uint8Array {
  const clean = String(b64 || '').replace(/^data:[^;,]+;base64,/, '').replace(/\s+/g, '');
  if (!clean) throw new Error('Empty image data');
  return new Uint8Array(Buffer.from(clean, 'base64'));
}

/** Bounds of pixels with alpha above `threshold`, or null when nothing is opaque. */
export function alphaBounds(img: RgbaImage, threshold = 8): { x: number; y: number; width: number; height: number } | null {
  let minX = img.width;
  let minY = img.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if ((img.data[(y * img.width + x) * 4 + 3] as number) > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export function processArtImage(bytes: Uint8Array, opts: ArtProcessOptions = {}): ArtProcessResult {
  let img = decodeArtBytes(bytes);
  const maxSize = Math.max(64, Math.min(2048, Math.round(opts.maxSize ?? 1024)));
  // work at a sane size: background removal is O(pixels)
  const pre = Math.max(img.width, img.height);
  if (pre > 2048) {
    const k = 2048 / pre;
    img = resizeImage(img, Math.round(img.width * k), Math.round(img.height * k));
  }
  const warnings: string[] = [];
  let mode = 'off';
  let share = 1;
  const bg = opts.background ?? 'auto';
  if (bg !== 'off') {
    const settings: Partial<BackgroundSettings> = { mode: bg, sticker: 'off' };
    if (typeof opts.tolerance === 'number') settings.tolerance = opts.tolerance;
    const res = removeBackground(img, settings);
    img = res.cutout;
    mode = res.stats.mode;
    share = res.stats.foregroundShare;
    warnings.push(...res.stats.warnings);
  }
  const box = alphaBounds(img);
  if (!box) throw new Error('Nothing left after background removal — try "off" or a lower tolerance.');
  const m = Math.max(0, Math.round(opts.margin ?? 2));
  const x0 = Math.max(0, box.x - m);
  const y0 = Math.max(0, box.y - m);
  const x1 = Math.min(img.width, box.x + box.width + m);
  const y1 = Math.min(img.height, box.y + box.height + m);
  const crop = { x0: x0 / img.width, y0: y0 / img.height, x1: x1 / img.width, y1: y1 / img.height };
  img = cropImage(img, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  const longest = Math.max(img.width, img.height);
  if (longest > maxSize) {
    const k = maxSize / longest;
    img = resizeImage(img, Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
  }
  return { png: encodePng(img), width: img.width, height: img.height, foregroundShare: share, mode, warnings, crop };
}
