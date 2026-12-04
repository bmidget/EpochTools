import zlib from 'node:zlib';
import type { PuppetPartKey } from '../../../shared/src/schemas.ts';

export interface RgbaImage {
  width: number;
  height: number;
  /** Row-major RGBA bytes (length = width * height * 4) */
  data: Uint8Array;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  pixelCount: number;
  centroidX: number;
  centroidY: number;
}

export interface SegmentedPart {
  partKey: PuppetPartKey;
  box: BoundingBox;
  uprightAngleDeg: number;
  image: RgbaImage;
  pngBuffer: Buffer;
}

/**
 * Connected-component pixel segmentation, bounding-box split/merge,
 * upright rotation, and zero-dependency PNG encoder using `node:zlib`.
 */
export class PuppetImageSlicer {
  public static findConnectedComponents(
    img: RgbaImage,
    alphaThreshold = 16,
    minPixels = 4
  ): BoundingBox[] {
    const { width, height, data } = img;
    const visited = new Uint8Array(width * height);
    const boxes: BoundingBox[] = [];

    const isOpaque = (px: number, py: number): boolean => {
      const idx = (py * width + px) * 4 + 3;
      return (data[idx] ?? 0) >= alphaThreshold;
    };

    const queueX = new Int32Array(width * height);
    const queueY = new Int32Array(width * height);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const flat = y * width + x;
        if (visited[flat] || !isOpaque(x, y)) continue;

        let head = 0;
        let tail = 0;
        queueX[tail] = x;
        queueY[tail] = y;
        tail += 1;
        visited[flat] = 1;

        let minX = x;
        let maxX = x;
        let minY = y;
        let maxY = y;
        let sumX = 0;
        let sumY = 0;
        let count = 0;

        while (head < tail) {
          const cx = queueX[head]!;
          const cy = queueY[head]!;
          head += 1;

          count += 1;
          sumX += cx;
          sumY += cy;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          const neighbors: Array<[number, number]> = [
            [cx + 1, cy],
            [cx - 1, cy],
            [cx, cy + 1],
            [cx, cy - 1],
          ];
          for (const [nx, ny] of neighbors) {
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
            const nFlat = ny * width + nx;
            if (visited[nFlat] || !isOpaque(nx, ny)) continue;
            visited[nFlat] = 1;
            queueX[tail] = nx;
            queueY[tail] = ny;
            tail += 1;
          }
        }

        if (count >= minPixels) {
          boxes.push({
            x: minX,
            y: minY,
            width: maxX - minX + 1,
            height: maxY - minY + 1,
            pixelCount: count,
            centroidX: sumX / count,
            centroidY: sumY / count,
          });
        }
      }
    }

    return boxes.sort((a, b) => a.y - b.y || a.x - b.x);
  }

  public static mergeBoxes(a: BoundingBox, b: BoundingBox): BoundingBox {
    const minX = Math.min(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxX = Math.max(a.x + a.width, b.x + b.width);
    const maxY = Math.max(a.y + a.height, b.y + b.height);
    const totalPixels = a.pixelCount + b.pixelCount;
    return {
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
      pixelCount: totalPixels,
      centroidX: (a.centroidX * a.pixelCount + b.centroidX * b.pixelCount) / Math.max(1, totalPixels),
      centroidY: (a.centroidY * a.pixelCount + b.centroidY * b.pixelCount) / Math.max(1, totalPixels),
    };
  }

  public static splitBoxHorizontal(box: BoundingBox, splitY: number): [BoundingBox, BoundingBox] {
    const clampedY = Math.max(box.y + 1, Math.min(box.y + box.height - 1, splitY));
    const topHeight = clampedY - box.y;
    const botHeight = box.y + box.height - clampedY;
    const topRatio = topHeight / Math.max(1, box.height);
    return [
      {
        x: box.x,
        y: box.y,
        width: box.width,
        height: topHeight,
        pixelCount: Math.max(1, Math.round(box.pixelCount * topRatio)),
        centroidX: box.centroidX,
        centroidY: box.y + topHeight / 2,
      },
      {
        x: box.x,
        y: clampedY,
        width: box.width,
        height: botHeight,
        pixelCount: Math.max(1, box.pixelCount - Math.round(box.pixelCount * topRatio)),
        centroidX: box.centroidX,
        centroidY: clampedY + botHeight / 2,
      },
    ];
  }

  public static cropImage(img: RgbaImage, box: BoundingBox): RgbaImage {
    const out = new Uint8Array(box.width * box.height * 4);
    for (let row = 0; row < box.height; row++) {
      const srcY = box.y + row;
      if (srcY < 0 || srcY >= img.height) continue;
      for (let col = 0; col < box.width; col++) {
        const srcX = box.x + col;
        if (srcX < 0 || srcX >= img.width) continue;
        const srcIdx = (srcY * img.width + srcX) * 4;
        const dstIdx = (row * box.width + col) * 4;
        out[dstIdx] = img.data[srcIdx] ?? 0;
        out[dstIdx + 1] = img.data[srcIdx + 1] ?? 0;
        out[dstIdx + 2] = img.data[srcIdx + 2] ?? 0;
        out[dstIdx + 3] = img.data[srcIdx + 3] ?? 0;
      }
    }
    return { width: box.width, height: box.height, data: out };
  }

  /**
   * Rotates a cropped RGBA part to upright orientation using nearest-neighbor sampling.
   */
  public static rotateUpright(img: RgbaImage, angleDeg: number): RgbaImage {
    if (Math.abs(angleDeg) < 0.01) {
      return { width: img.width, height: img.height, data: new Uint8Array(img.data) };
    }
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const out = new Uint8Array(img.width * img.height * 4);
    const cx = (img.width - 1) / 2;
    const cy = (img.height - 1) / 2;

    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const srcX = Math.round(dx * cos + dy * sin + cx);
        const srcY = Math.round(-dx * sin + dy * cos + cy);
        if (srcX < 0 || srcX >= img.width || srcY < 0 || srcY >= img.height) continue;
        const srcIdx = (srcY * img.width + srcX) * 4;
        const dstIdx = (y * img.width + x) * 4;
        out[dstIdx] = img.data[srcIdx] ?? 0;
        out[dstIdx + 1] = img.data[srcIdx + 1] ?? 0;
        out[dstIdx + 2] = img.data[srcIdx + 2] ?? 0;
        out[dstIdx + 3] = img.data[srcIdx + 3] ?? 0;
      }
    }
    return { width: img.width, height: img.height, data: out };
  }

  public static autoAssignPartKeys(boxes: BoundingBox[], imageWidth: number): PuppetPartKey[] {
    const midX = imageWidth / 2;
    const sorted = [...boxes].sort((a, b) => a.centroidY - b.centroidY);
    return sorted.map((b, idx) => {
      if (idx === 0) return 'head';
      if (idx === 1) return 'torso';
      if (idx >= sorted.length - 2) {
        return b.centroidX < midX ? 'left_foot' : 'right_foot';
      }
      return b.centroidX < midX ? 'left_hand' : 'right_hand';
    });
  }

  public static sliceCharacterSheet(
    img: RgbaImage,
    partOverrides?: Record<number, { partKey: PuppetPartKey; uprightAngleDeg?: number }>
  ): SegmentedPart[] {
    const boxes = this.findConnectedComponents(img);
    const assigned = this.autoAssignPartKeys(boxes, img.width);
    return boxes.map((box, idx) => {
      const ov = partOverrides?.[idx];
      const partKey = ov?.partKey ?? assigned[idx] ?? 'torso';
      const uprightAngleDeg = ov?.uprightAngleDeg ?? 0;
      const cropped = this.cropImage(img, box);
      const upright = this.rotateUpright(cropped, uprightAngleDeg);
      return {
        partKey,
        box,
        uprightAngleDeg,
        image: upright,
        pngBuffer: this.encodePng(upright),
      };
    });
  }

  /**
   * Minimal zero-dependency RGBA PNG encoder using `node:zlib`.
   */
  public static encodePng(img: RgbaImage): Buffer {
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(img.width, 0);
    ihdr.writeUInt32BE(img.height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const stride = img.width * 4;
    const raw = Buffer.alloc((stride + 1) * img.height);
    for (let y = 0; y < img.height; y++) {
      const rowStart = y * (stride + 1);
      raw[rowStart] = 0; // Filter type 0 (None)
      const srcStart = y * stride;
      raw.set(img.data.subarray(srcStart, srcStart + stride), rowStart + 1);
    }

    const compressed = zlib.deflateSync(raw);
    return Buffer.concat([
      signature,
      this.makePngChunk('IHDR', ihdr),
      this.makePngChunk('IDAT', compressed),
      this.makePngChunk('IEND', Buffer.alloc(0)),
    ]);
  }

  private static makePngChunk(type: string, data: Buffer): Buffer {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcInput = Buffer.concat([typeBuf, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(this.crc32(crcInput) >>> 0, 0);
    return Buffer.concat([len, typeBuf, data, crc]);
  }

  private static crc32(buf: Buffer): number {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc ^= buf[i]!;
      for (let bit = 0; bit < 8; bit++) {
        crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  }
}
