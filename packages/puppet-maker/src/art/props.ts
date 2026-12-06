import type { RgbaImage } from '../spriteImport/raster.ts';
import { Painter, Path, downsample2, ellipsePath, hex, polyPath, roundRectPath } from './vector.ts';

/**
 * Built-in item & prop art used by the standard animation set (sword, treasure chest, door),
 * generated from code like the face library. Regenerate with
 * `node packages/puppet-maker/scripts/generate-puppet-art.ts`.
 */

const INK = hex('#2b1d16');

function render(w: number, h: number, draw: (p: Painter, W: number, H: number) => void): RgbaImage {
  const p = new Painter(w * 2, h * 2);
  draw(p, w * 2, h * 2);
  return downsample2(p.img);
}

export interface GeneratedSprite {
  /** Path relative to the sprite root, without extension. */
  path: string;
  image: RgbaImage;
}

/** One-handed sword pointing up; the grip centre is at (60, 400) of the 120×480 sprite. */
export function swordSprites(): { sprites: GeneratedSprite[]; grip: [number, number]; size: [number, number] } {
  const W0 = 120;
  const H0 = 480;
  const img = render(W0, H0, (p, W, H) => {
    const cx = W / 2;
    const s = W / W0;
    // blade
    const blade = polyPath([[cx, 10 * s], [cx + 17 * s, 48 * s], [cx + 15 * s, 330 * s], [cx - 15 * s, 330 * s], [cx - 17 * s, 48 * s]]);
    p.fillStroke(blade, hex('#dfe6ee'), INK, 6 * s);
    p.fill(polyPath([[cx, 24 * s], [cx + 5 * s, 50 * s], [cx + 4 * s, 322 * s], [cx, 322 * s]]), hex('#a9b6c4'));
    p.stroke(polyPath([[cx, 40 * s], [cx, 318 * s]], false), hex('#8593a3'), 3 * s);
    // crossguard
    p.fillStroke(roundRectPath(cx - 50 * s, 328 * s, 100 * s, 20 * s, 9 * s), hex('#c99a3b'), INK, 6 * s);
    p.fill(ellipsePath(cx, 338 * s, 8 * s, 8 * s), hex('#8f2d2d'));
    // grip with leather wrap
    p.fillStroke(roundRectPath(cx - 11 * s, 348 * s, 22 * s, 96 * s, 5 * s), hex('#6b3f22'), INK, 5 * s);
    for (let y = 356; y < 440; y += 12) p.stroke(polyPath([[cx - 10 * s, y * s], [cx + 10 * s, (y + 7) * s]], false), hex('#3f2413'), 3 * s);
    // pommel
    p.fillStroke(ellipsePath(cx, 456 * s, 17 * s, 15 * s), hex('#c99a3b'), INK, 6 * s);
  });
  return { sprites: [{ path: 'Items/iron_sword/front', image: img }, { path: 'Items/iron_sword/back', image: img }], grip: [60, 400], size: [W0, H0] };
}

/** Treasure chest: base, open inside and lid (hinged at its bottom edge). */
export function chestSprites(): GeneratedSprite[] {
  const wood = hex('#9a5b2e');
  const woodDark = hex('#6e3d1d');
  const iron = hex('#4a4e57');
  const gold = hex('#e9b949');
  const base = render(240, 150, (p, W, H) => {
    const s = W / 240;
    const body = roundRectPath(10 * s, 8 * s, 220 * s, 134 * s, 10 * s);
    p.fill(body, wood);
    for (let y = 40; y < 140; y += 32) p.stroke(polyPath([[14 * s, y * s], [226 * s, y * s]], false), woodDark, 4 * s);
    for (const x of [34, 206]) p.fillStroke(roundRectPath((x - 12) * s, 8 * s, 24 * s, 134 * s, 4 * s), iron, INK, 4 * s);
    p.fillStroke(roundRectPath(104 * s, 8 * s, 32 * s, 42 * s, 6 * s), gold, INK, 5 * s);
    p.fill(ellipsePath(120 * s, 26 * s, 5 * s, 7 * s), INK);
    p.stroke(body, INK, 7 * s);
  });
  const inside = render(240, 40, (p, W, H) => {
    const s = W / 240;
    p.fill(roundRectPath(16 * s, 4 * s, 208 * s, 34 * s, 6 * s), hex('#2a1609'));
    for (let i = 0; i < 9; i++) p.fillStroke(ellipsePath((48 + i * 18) * s, (22 + (i % 2) * 6) * s, 12 * s, 8 * s), gold, hex('#a8781d'), 3 * s);
    p.fill(ellipsePath(120 * s, 16 * s, 14 * s, 10 * s), hex('#7fd6ff'));
  });
  const lid = render(248, 96, (p, W, H) => {
    const s = W / 248;
    const shape = new Path().moveTo(8 * s, 90 * s).lineTo(8 * s, 44 * s).quadTo(124 * s, -10 * s, 240 * s, 44 * s).lineTo(240 * s, 90 * s).close();
    p.fill(shape, wood);
    p.stroke(new Path().moveTo(10 * s, 62 * s).quadTo(124 * s, 18 * s, 238 * s, 62 * s), woodDark, 4 * s);
    p.setClip(shape);
    for (const x of [34, 214]) p.fill(polyPath([[(x - 12) * s, 0], [(x + 12) * s, 0], [(x + 12) * s, H], [(x - 12) * s, H]]), iron);
    p.setClip(null);
    p.fillStroke(roundRectPath(106 * s, 64 * s, 36 * s, 26 * s, 5 * s), gold, INK, 4 * s);
    p.stroke(shape, INK, 7 * s);
  });
  return [
    { path: 'Props/treasure_chest/base', image: base },
    { path: 'Props/treasure_chest/inside', image: inside },
    { path: 'Props/treasure_chest/lid', image: lid },
  ];
}

/** Door seen from the room (the puppet faces it in the back view): frame, doorway light, panel. */
export function doorSprites(): GeneratedSprite[] {
  const stone = hex('#8d8a84');
  const stoneDark = hex('#66635e');
  const frame = render(320, 440, (p, W, H) => {
    const s = W / 320;
    const outer = new Path().moveTo(0, H).lineTo(0, 120 * s).quadTo(160 * s, -40 * s, W, 120 * s).lineTo(W, H).close();
    const inner = new Path().moveTo(50 * s, H).lineTo(50 * s, 140 * s).quadTo(160 * s, 30 * s, 270 * s, 140 * s).lineTo(270 * s, H).close();
    // frame = outer minus inner (draw outer, then punch the doorway by clipping the bricks to outside)
    p.fill(outer, stone);
    p.setClip(outer);
    for (let y = 60; y < 440; y += 38) p.stroke(polyPath([[0, y * s], [W, y * s]], false), stoneDark, 4 * s);
    p.setClip(null);
    p.stroke(outer, INK, 7 * s);
    // punch the doorway out
    const cov = p.fillCoverage(inner);
    for (let i = 0; i < cov.length; i++) {
      if (cov[i]! > 0) p.img.data[i * 4 + 3] = Math.round(p.img.data[i * 4 + 3]! * (1 - cov[i]!));
    }
    p.stroke(inner, INK, 7 * s);
  });
  const light = render(220, 380, (p, W, H) => {
    const s = W / 220;
    const arch = new Path().moveTo(0, H).lineTo(0, 110 * s).quadTo(110 * s, 0, W, 110 * s).lineTo(W, H).close();
    p.fill(arch, hex('#ffe7a8'));
    p.fill(polyPath([[0, H], [W, H], [W * 0.8, H * 0.72], [W * 0.2, H * 0.72]]), hex('#f1c46b'));
  });
  const panel = render(220, 380, (p, W, H) => {
    const s = W / 220;
    const arch = new Path().moveTo(2 * s, H).lineTo(2 * s, 110 * s).quadTo(110 * s, 2 * s, 218 * s, 110 * s).lineTo(218 * s, H).close();
    p.fill(arch, hex('#8a5330'));
    for (const x of [55, 110, 165]) p.stroke(polyPath([[x * s, 40 * s], [x * s, H]], false), hex('#5e3418'), 4 * s);
    for (const y of [120, 300]) p.fillStroke(roundRectPath(6 * s, y * s, 150 * s, 18 * s, 5 * s), hex('#3d3f46'), INK, 4 * s);
    // ring handle on the right (latch side)
    p.fill(ellipsePath(180 * s, 215 * s, 10 * s, 10 * s), hex('#3d3f46'));
    p.stroke(new Path().arc(180 * s, 238 * s, 16 * s, 18 * s, 0, Math.PI * 2), hex('#c99a3b'), 6 * s);
    p.stroke(arch, INK, 7 * s);
  });
  return [
    { path: 'Props/wooden_door/frame', image: frame },
    { path: 'Props/wooden_door/light', image: light },
    { path: 'Props/wooden_door/panel', image: panel },
  ];
}
