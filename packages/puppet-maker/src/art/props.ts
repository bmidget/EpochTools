import type { RgbaImage } from '../spriteImport/raster.ts';
import { Painter, Path, type Pt, downsample2, ellipsePath, hex, polyPath, roundRectPath } from './vector.ts';
import { glaze, inkLine, outlineOf, wash } from './paint.ts';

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

/**
 * One-handed sword pointing up; the grip centre is at (60, 400) of the 120×480 sprite. Painted in
 * the characters' style: watercolour washes with pigment pooling at the edges, a two-tone bevelled
 * blade with a fuller, a brass guard and pommel, a leather-wrapped grip and wobbly brown ink lines.
 */
export function swordSprites(): { sprites: GeneratedSprite[]; grip: [number, number]; size: [number, number] } {
  const W0 = 120;
  const H0 = 480;
  const ink = hex('#3a2418');
  const img = render(W0, H0, (p, W) => {
    const s = W / W0;
    const cx = W / 2;
    const P = (x: number, y: number): Pt => [cx + x * s, y * s];
    // blade: a slightly leaf-shaped arming sword, point up
    const bladePts: Pt[] = [P(0, 10), P(9, 34), P(15, 60), P(15.5, 200), P(14, 318), P(13, 330), P(-13, 330), P(-14, 318), P(-15.5, 200), P(-15, 60), P(-9, 34)];
    const blade = polyPath(bladePts);
    wash(p, blade, hex('#c4ced8'), {
      seed: 11,
      pool: 0.34,
      blotch: 0.2,
      band: 6 * s,
      // bevel: the left face catches the light, the right face is in shade
      shade: (x, y) => (x < cx - 0.5 * s ? 1.12 : x > cx + 0.5 * s ? 0.8 : 0.95) * (1 - 0.06 * Math.sin(y / (40 * s))),
    });
    // fuller (the groove down the middle)
    wash(p, polyPath([P(-2.6, 58), P(2.6, 58), P(2.2, 300), P(-2.2, 300)]), hex('#7f8c9b'), { seed: 12, pool: 0.2, blotch: 0.1, band: 2 * s });
    // a long soft highlight on the lit face and a glint near the point
    glaze(p, polyPath([P(-10, 64), P(-6, 64), P(-7, 300), P(-11, 300)]), hex('#ffffff'), 0.55, 13);
    glaze(p, polyPath([P(-2, 22), P(3, 30), P(-1, 48)]), hex('#ffffff'), 0.5, 14);
    // a warm reflection across the shaded face and a cool one low on the blade
    glaze(p, polyPath([P(2, 150), P(15, 140), P(15, 175), P(2, 185)]), hex('#d9b98f'), 0.22, 15);
    glaze(p, polyPath([P(-15, 250), P(15, 240), P(15, 270), P(-15, 280)]), hex('#8fa7c4'), 0.2, 16);
    inkLine(p, bladePts, ink, 5.6 * s, 21, true);
    inkLine(p, [P(0, 40), P(0, 312)], hex('#55606e'), 1.6 * s, 22);
    // crossguard: a brass bar curving a little toward the blade, with rounded ends
    const guard = new Path()
      .moveTo(cx - 50 * s, 330 * s)
      .quadTo(cx, 322 * s, cx + 50 * s, 330 * s)
      .quadTo(cx + 57 * s, 336 * s, cx + 50 * s, 344 * s)
      .quadTo(cx, 340 * s, cx - 50 * s, 344 * s)
      .quadTo(cx - 57 * s, 336 * s, cx - 50 * s, 330 * s)
      .close();
    wash(p, guard, hex('#c8923a'), { seed: 31, pool: 0.35, blotch: 0.16, band: 4 * s, shade: (_x, y) => (y < 334 * s ? 1.12 : 0.88) });
    glaze(p, polyPath([P(-44, 331), P(44, 331), P(44, 334), P(-44, 334)]), hex('#fff2c2'), 0.55, 32);
    glaze(p, polyPath([P(-48, 340), P(48, 340), P(48, 344), P(-48, 344)]), hex('#6b4210'), 0.4, 37);
    inkLine(p, outlineOf(guard), ink, 4.6 * s, 33, true);
    // a little garnet in the middle of the guard
    const gem = ellipsePath(cx, 337 * s, 6 * s, 5.5 * s);
    wash(p, gem, hex('#9e2f33'), { seed: 34, pool: 0.4, band: 2 * s });
    glaze(p, ellipsePath(cx - 2 * s, 335 * s, 2 * s, 1.6 * s), hex('#ffd9d2'), 0.8, 35);
    inkLine(p, outlineOf(gem), ink, 2.4 * s, 36, true);
    // grip: leather wrapped over wood, slightly waisted
    const gripPts: Pt[] = [P(-9, 344), P(9, 344), P(8, 394), P(9.5, 442), P(-9.5, 442), P(-8, 394)];
    const grip = polyPath(gripPts);
    wash(p, grip, hex('#7b4a2b'), { seed: 41, pool: 0.3, blotch: 0.18, band: 4 * s, shade: (x) => (x < cx ? 1.12 : 0.86) });
    for (let y = 350; y < 440; y += 11) {
      inkLine(p, [P(-8.5, y), P(8.5, y + 7)], hex('#3f2313'), 2.2 * s, 42 + y);
      glaze(p, polyPath([P(-7, y + 2), P(0, y + 4.5), P(0, y + 6.5), P(-7, y + 4)]), hex('#c98d5c'), 0.45, 43 + y);
    }
    inkLine(p, gripPts, ink, 4.4 * s, 44, true);
    // pommel: a brass disc
    const pommel = ellipsePath(cx, 456 * s, 15 * s, 13.5 * s);
    wash(p, pommel, hex('#c8923a'), { seed: 51, pool: 0.38, blotch: 0.16, band: 4 * s, shade: (x, y) => (x < cx && y < 456 * s ? 1.15 : 0.9) });
    glaze(p, ellipsePath(cx - 5 * s, 450 * s, 4.5 * s, 3.2 * s), hex('#fff2c2'), 0.7, 52);
    inkLine(p, outlineOf(pommel), ink, 4.6 * s, 53, true);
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
