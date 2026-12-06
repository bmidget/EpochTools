import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DEFAULT_JOINT_FILL, buildViewParts } from '../../packages/puppet-maker/src/spriteImport/assemble.ts';
import { BUILTIN_PARTS } from '../../packages/puppet-maker/src/spriteImport/parts.ts';
import {
  analyzeBackground,
  onionFill,
  removeBackground,
} from '../../packages/puppet-maker/src/spriteImport/background.ts';
import { castToEdge, cutFigure, proposeSeams } from '../../packages/puppet-maker/src/spriteImport/cutter.ts';
import { decodeJpeg } from '../../packages/puppet-maker/src/spriteImport/jpeg.ts';
import { analyzeLayout, proposeAssignments } from '../../packages/puppet-maker/src/spriteImport/layout.ts';
import {
  type Mask,
  type RgbaImage,
  createImage,
  createMask,
  decodePng,
  distanceFromSeeds,
  encodePng,
  labelComponents,
  resizeImage,
  rotateImageExpand,
} from '../../packages/puppet-maker/src/spriteImport/raster.ts';

// ---------------------------------------------------------------------------
// Synthetic image helpers
// ---------------------------------------------------------------------------

type Rgba = [number, number, number, number];

function fill(img: RgbaImage, test: (x: number, y: number) => boolean, c: Rgba): void {
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (!test(x, y)) continue;
      const i = (y * img.width + x) * 4;
      img.data[i] = c[0];
      img.data[i + 1] = c[1];
      img.data[i + 2] = c[2];
      img.data[i + 3] = c[3];
    }
  }
}

/** Opaque image with a painted two-tone checkerboard (fake transparency). */
function checkerImage(w: number, h: number, cell: number, a: number, b: number): RgbaImage {
  const img = createImage(w, h);
  fill(img, (x, y) => (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0, [a, a, a, 255]);
  fill(img, (x, y) => (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 1, [b, b, b, 255]);
  return img;
}

const inCircle = (cx: number, cy: number, r: number) => (x: number, y: number) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const alphaAt = (m: Mask, x: number, y: number) => m.data[y * m.width + x]!;

// ---------------------------------------------------------------------------

describe('Sprite import — raster codecs & geometry', () => {
  it('round-trips RGBA PNGs losslessly', () => {
    const img = createImage(17, 9);
    for (let i = 0; i < img.data.length; i++) img.data[i] = (i * 37) & 255;
    const back = decodePng(encodePng(img));
    assert.equal(back.width, 17);
    assert.equal(back.height, 9);
    assert.deepEqual([...back.data], [...img.data]);
  });

  it('decodes palette (with tRNS), grayscale, gray+alpha, 16-bit and 1-bit PNGs', () => {
    const b64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
    const pal = decodePng(
      b64('iVBORw0KGgoAAAANSUhEUgAAAAQAAAACAgMAAAACxpXwAAAADFBMVEX/AAAA/wAAAP8KFB4iiCkEAAAABHRSTlP///8AQCqp9AAAAAxJREFUeJxjkGZ4AgABOQEARWSRmwAAAABJRU5ErkJggg==')
    );
    assert.deepEqual([...pal.data.slice(0, 16)], [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 10, 20, 30, 0]);
    const gray = decodePng(b64('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAAAAAC4HznGAAAAEElEQVR4nGNgaPjP4KBwAgAJywKouOMRTwAAAABJRU5ErkJggg=='));
    assert.deepEqual([...gray.data.slice(4, 8)], [128, 128, 128, 255]);
    const la = decodePng(b64('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAQAAADYv8WvAAAAEklEQVR4nGPk+s/FyCLSyOUAAArtAfl1twN9AAAAAElFTkSuQmCC'));
    assert.deepEqual([...la.data.slice(8, 12)], [30, 30, 30, 128]);
    const g16 = decodePng(b64('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABEAAAAACB2fwVAAAADUlEQVR4nGNgYPj/HwADAgH/5ncLrgAAAABJRU5ErkJggg=='));
    assert.deepEqual([...g16.data], [0, 0, 0, 255, 255, 255, 255, 255]);
    const bit = decodePng(b64('iVBORw0KGgoAAAANSUhEUgAAAAkAAAABAQAAAAAkubnQAAAAC0lEQVR4nGOM0AAAAN4Agr1HMRQAAAAASUVORK5CYII='));
    assert.deepEqual([0, 1, 2, 3, 8].map((x) => bit.data[x * 4]), [0, 255, 0, 255, 255]);
  });

  it('decodes baseline 4:2:0 JPEG sheets (checked against libjpeg reference pixels)', () => {
    const img = decodeJpeg(fs.readFileSync(path.resolve('data/master/Sprites/Characters/mortimer/mortimer_sheet.jpg')));
    assert.equal(img.width, 1024);
    assert.equal(img.height, 571);
    const px = (x: number, y: number) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];
    const ref: Array<[number, number, number[]]> = [
      // reference values from libjpeg (Pillow 12) for the current 1024×571 sheet
      [5, 5, [82, 82, 82]],
      [20, 5, [123, 123, 123]],
      [280, 150, [247, 191, 158]],
      [300, 445, [56, 53, 48]],
      [700, 300, [56, 79, 113]],
    ];
    for (const [x, y, rgb] of ref) {
      const got = px(x, y);
      for (let c = 0; c < 3; c++) assert.ok(Math.abs(got[c]! - rgb[c]!) <= 3, `pixel (${x},${y}) ${got} vs ${rgb}`);
    }
  });

  it('computes exact Euclidean distance transforms', () => {
    const w = 23;
    const h = 17;
    const seeds = new Uint8Array(w * h);
    const pts = [[3, 4], [19, 2], [11, 14]];
    for (const [x, y] of pts) seeds[y! * w + x!] = 1;
    const d = distanceFromSeeds(w, h, seeds);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const brute = Math.min(...pts.map(([px, py]) => Math.hypot(x - px!, y - py!)));
        assert.ok(Math.abs(d[y * w + x]! - brute) < 1e-4);
      }
    }
  });

  it('labels components and resizes / rotates without losing coverage', () => {
    const img = createImage(40, 20);
    fill(img, (x, y) => x >= 2 && x < 10 && y >= 2 && y < 10, [255, 0, 0, 255]);
    fill(img, (x, y) => x >= 20 && x < 35 && y >= 5 && y < 18, [0, 0, 255, 255]);
    const comps = labelComponents(40, 20, (i) => img.data[i * 4 + 3]! > 0);
    assert.equal(comps.components.length, 2);
    assert.deepEqual(comps.components.map((c) => c.area).sort((a, b) => a - b), [64, 195]);

    const big = resizeImage(img, 80, 40);
    assert.equal(big.data[(12 * 80 + 12) * 4 + 3], 255);
    // no dark halo: a half-covered edge pixel keeps the pure colour (premultiplied resampling)
    const edge = (20 * 80 + 39) * 4;
    assert.ok(big.data[edge + 3]! > 0 && big.data[edge + 3]! < 255);
    assert.equal(big.data[edge + 2], 255);
    assert.equal(big.data[edge], 0);

    const rot = rotateImageExpand(img, 90, { x: 20, y: 10 });
    assert.equal(rot.image.width, 20);
    assert.equal(rot.image.height, 40);
  });

  it('onion fill inpaints a hole from its surroundings', () => {
    const img = createImage(9, 9);
    fill(img, () => true, [200, 100, 50, 255]);
    const known = new Uint8Array(81).fill(1);
    const target = new Uint8Array(81);
    for (let y = 3; y < 6; y++) for (let x = 3; x < 6; x++) {
      known[y * 9 + x] = 0;
      target[y * 9 + x] = 1;
      img.data[(y * 9 + x) * 4] = 0;
    }
    onionFill(img, known, target);
    assert.equal(img.data[(4 * 9 + 4) * 4], 200);
  });
});

describe('Sprite import — background removal', () => {
  it('removes a painted checkerboard, punches see-through holes and keeps grey art', () => {
    const img = checkerImage(160, 120, 10, 150, 190);
    // a red disc with a black outline...
    fill(img, inCircle(80, 60, 46), [20, 20, 20, 255]);
    fill(img, inCircle(80, 60, 43), [200, 40, 40, 255]);
    // ...with a see-through hole showing the checker
    const hole = inCircle(68, 60, 14);
    for (let y = 0; y < 120; y++) for (let x = 0; x < 160; x++) {
      if (!hole(x, y)) continue;
      const v = (Math.floor(x / 10) + Math.floor(y / 10)) % 2 === 0 ? 150 : 190;
      fill(img, (xx, yy) => xx === x && yy === y, [v, v, v, 255]);
    }
    fill(img, (x, y) => inCircle(68, 60, 16)(x, y) && !hole(x, y), [20, 20, 20, 255]);
    // ...and a flat grey patch (art!) whose colour equals a checker tone
    fill(img, (x, y) => x >= 92 && x < 110 && y >= 50 && y < 70, [150, 150, 150, 255]);
    fill(img, (x, y) => (x === 91 || x === 110 || y === 49 || y === 70) && x >= 91 && x <= 110 && y >= 49 && y <= 70, [20, 20, 20, 255]);

    const analysis = analyzeBackground(img);
    assert.equal(analysis.detectedMode, 'checker');
    assert.equal(analysis.palette.length, 2);
    assert.equal(analysis.checkerCell, 10);

    const res = removeBackground(img, {}, analysis);
    assert.equal(alphaAt(res.mask, 5, 5), 0, 'corner background removed');
    assert.equal(alphaAt(res.mask, 80, 30), 255, 'red disc kept');
    assert.equal(alphaAt(res.mask, 68, 60), 0, 'see-through hole punched out');
    assert.equal(alphaAt(res.mask, 100, 60), 255, 'flat grey art kept (no checker pattern)');
    assert.ok(res.stats.holesFilled >= 1);
  });

  it('detects and rebuilds a white sticker border hidden in a light checker', () => {
    const img = checkerImage(200, 160, 8, 204, 251);
    fill(img, inCircle(100, 80, 52), [252, 252, 252, 255]); // white sticker, 8px
    fill(img, inCircle(100, 80, 44), [15, 15, 15, 255]); // ink outline
    fill(img, inCircle(100, 80, 41), [60, 130, 200, 255]); // art
    const res = removeBackground(img);
    assert.equal(res.stats.stickerDetected, true);
    assert.ok(Math.abs(res.stats.stickerWidth - 8) <= 2, `sticker width ${res.stats.stickerWidth}`);
    // the rebuilt border is white all the way round (including over light squares)
    for (const [x, y] of [[100, 31], [100, 129], [51, 80], [149, 80]] as const) {
      assert.equal(alphaAt(res.mask, x, y), 255, `sticker kept at ${x},${y}`);
      assert.ok(res.cutout.data[(y * 200 + x) * 4]! > 240);
    }
    assert.equal(alphaAt(res.mask, 100, 20), 0);

    const removed = removeBackground(img, { sticker: 'remove' });
    assert.equal(alphaAt(removed.mask, 100, 31), 0, 'sticker trimmed to the ink');
    assert.equal(alphaAt(removed.mask, 100, 37), 255);
  });

  it('keeps real alpha transparency as-is', () => {
    const img = createImage(50, 50);
    fill(img, inCircle(25, 25, 15), [10, 200, 10, 255]);
    fill(img, (x, y) => x === 25 && y === 9, [10, 200, 10, 128]);
    const res = removeBackground(img);
    assert.equal(res.stats.mode, 'alpha');
    assert.equal(alphaAt(res.mask, 25, 25), 255);
    assert.equal(alphaAt(res.mask, 2, 2), 0);
  });

  it('removes a solid background', () => {
    const img = createImage(60, 40);
    fill(img, () => true, [240, 240, 250, 255]);
    fill(img, (x, y) => x > 20 && x < 40 && y > 10 && y < 30, [120, 30, 30, 255]);
    const res = removeBackground(img);
    assert.equal(res.stats.mode, 'solid');
    assert.equal(alphaAt(res.mask, 2, 2), 0);
    assert.equal(alphaAt(res.mask, 30, 20), 255);
  });
});

/** A blocky humanoid: head, torso, hanging arms (gap under the armpit), two legs. */
function humanoid(): { img: RgbaImage; mask: Mask } {
  const img = createImage(200, 300);
  const skin: Rgba = [230, 180, 150, 255];
  const shirt: Rgba = [60, 90, 200, 255];
  const pants: Rgba = [60, 60, 70, 255];
  fill(img, inCircle(100, 45, 30), skin); // head
  fill(img, (x, y) => x >= 92 && x < 108 && y >= 70 && y < 90, skin); // neck
  fill(img, (x, y) => x >= 60 && x < 140 && y >= 85 && y < 190, shirt); // torso
  fill(img, (x, y) => x >= 38 && x < 58 && y >= 100 && y < 200, skin); // arm L (gap 58..60)
  fill(img, (x, y) => x >= 40 && x < 60 && y >= 85 && y < 105, shirt); // shoulder L joins torso
  fill(img, (x, y) => x >= 142 && x < 162 && y >= 100 && y < 200, skin); // arm R
  fill(img, (x, y) => x >= 140 && x < 160 && y >= 85 && y < 105, shirt); // shoulder R
  fill(img, (x, y) => x >= 62 && x < 97 && y >= 180 && y < 290, pants); // leg L
  fill(img, (x, y) => x >= 103 && x < 138 && y >= 180 && y < 290, pants); // leg R
  const mask = createMask(200, 300);
  for (let i = 0; i < mask.data.length; i++) mask.data[i] = img.data[i * 4 + 3]!;
  return { img, mask };
}

describe('Sprite import — layout & cutting', () => {
  it('groups islands into views, ignores captions and assigns loose parts', () => {
    const mask = createMask(400, 260);
    const rect = (x0: number, y0: number, w: number, h: number) => {
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) mask.data[y * 400 + x] = 255;
    };
    rect(40, 20, 80, 180); // front body
    rect(15, 60, 18, 70); // front loose arm L
    rect(240, 20, 80, 180); // back body
    // caption letters under the front view
    for (let k = 0; k < 6; k++) rect(40 + k * 14, 230, 9, 14);
    const layout = analyzeLayout(mask);
    const byId = new Map(layout.assignments.map((a) => [a.islandId, a]));
    const at = (x: number, y: number) => byId.get(layout.labels[y * 400 + x]!)!;
    assert.equal(at(80, 100).view, 'front');
    assert.equal(at(80, 100).role, 'figure');
    assert.equal(at(280, 100).view, 'back');
    assert.equal(at(20, 90).view, 'front');
    assert.equal(at(20, 90).role, 'arm_l');
    assert.equal(at(44, 236).view, 'ignore');
    assert.equal(layout.islands.filter((i) => i.kind === 'caption').length, 6);
  });

  it('ignores an extra reference drawing when two views sit side by side', () => {
    const notes: string[] = [];
    const isl = (id: number, x: number, y: number, w: number, h: number) => ({
      id, bounds: { x, y, width: w, height: h }, area: w * h, centroid: { x: x + w / 2, y: y + h / 2 }, kind: 'major' as const, attachTo: null,
    });
    const asg = proposeAssignments([isl(1, 0, 0, 300, 300), isl(2, 0, 320, 140, 220), isl(3, 160, 320, 140, 215)], notes);
    const get = (id: number) => asg.find((a) => a.islandId === id)!;
    assert.equal(get(1).view, 'ignore');
    assert.equal(get(2).view, 'front');
    assert.equal(get(3).view, 'back');
  });

  it('casts seam rays that enter then exit the silhouette', () => {
    const { mask } = humanoid();
    const p = castToEdge(mask, { x: 10, y: 120 }, { x: 1, y: 0 }, 200);
    assert.ok(p.x >= 56 && p.x <= 58, `exit at ${p.x}`);
  });

  it('proposes neck, shoulder and hip seams and cuts a humanoid into six parts', () => {
    const { img, mask } = humanoid();
    const fig = { mask, bounds: { x: 38, y: 15, width: 124, height: 275 }, roles: ['head', 'torso', 'arm_l', 'arm_r', 'leg_l', 'leg_r'] as const, image: img };
    const proposal = proposeSeams({ ...fig, roles: [...fig.roles] });
    const ids = proposal.seams.map((s) => s.id).sort();
    assert.deepEqual(ids, ['crotch', 'hip_l', 'hip_r', 'neck', 'shoulder_l', 'shoulder_r']);
    assert.ok(proposal.landmarks.neckY! >= 66 && proposal.landmarks.neckY! <= 92, `neck ${proposal.landmarks.neckY}`);
    assert.ok(Math.abs(proposal.landmarks.crotch!.x - 100) <= 3);

    const cut = cutFigure({ ...fig, roles: [...fig.roles] }, proposal.seams, proposal.landmarks.centerX);
    const roleAt = (x: number, y: number) => cut.roles[cut.regionOf[y * 200 + x]!];
    assert.equal(roleAt(100, 40), 'head');
    assert.equal(roleAt(100, 140), 'torso');
    assert.equal(roleAt(47, 170), 'arm_l');
    assert.equal(roleAt(152, 170), 'arm_r');
    assert.equal(roleAt(75, 260), 'leg_l');
    assert.equal(roleAt(125, 260), 'leg_r');
    assert.deepEqual(cut.warnings.filter((w) => /leak|No pixels|touch/.test(w)), []);
  });

  it('builds rig parts whose rest-pose composite reproduces the source exactly', () => {
    const { img, mask } = humanoid();
    const roles = ['head', 'torso', 'arm_l', 'arm_r', 'leg_l', 'leg_r'] as const;
    const fig = { mask, bounds: { x: 38, y: 15, width: 124, height: 275 }, roles: [...roles], image: img };
    const proposal = proposeSeams(fig);
    const cut = cutFigure(fig, proposal.seams, proposal.landmarks.centerX);
    const built = buildViewParts('front', img, cut, [], new Int32Array(200 * 300), proposal.landmarks.centerX, DEFAULT_JOINT_FILL, {}, BUILTIN_PARTS);
    assert.equal(built.parts.length, 6);
    // draw parts in layer order at their origins; compare with the source
    const comp = createImage(200, 300);
    for (const p of [...built.parts].sort((a, b) => a.order - b.order)) {
      for (let y = 0; y < p.sprite.height; y++) for (let x = 0; x < p.sprite.width; x++) {
        const s = (y * p.sprite.width + x) * 4;
        const a = p.sprite.data[s + 3]! / 255;
        if (a <= 0) continue;
        const dx = p.origin.x + x;
        const dy = p.origin.y + y;
        if (dx < 0 || dy < 0 || dx >= 200 || dy >= 300) continue;
        const d = (dy * 200 + dx) * 4;
        for (let c = 0; c < 3; c++) comp.data[d + c] = Math.round(p.sprite.data[s + c]! * a + comp.data[d + c]! * (1 - a));
        comp.data[d + 3] = Math.max(comp.data[d + 3]!, p.sprite.data[s + 3]!);
      }
    }
    let diff = 0;
    let count = 0;
    for (let i = 0; i < 200 * 300; i++) {
      if (img.data[i * 4 + 3] !== 255) continue;
      count++;
      for (let c = 0; c < 3; c++) diff += Math.abs(comp.data[i * 4 + c]! - img.data[i * 4 + c]!);
    }
    assert.ok(diff / (count * 3) < 1.5, `mean rest-pose error ${(diff / (count * 3)).toFixed(2)}`);
    // limbs got hidden underlaps, the torso got joint caps
    const torso = built.parts.find((p) => p.role === 'torso')!;
    const armL = built.parts.find((p) => p.role === 'arm_l')!;
    assert.ok(torso.fillStats.cap > 0);
    assert.ok(armL.fillStats.underlap > 0);
    assert.ok(armL.joints && armL.tip);
    assert.ok(built.hands.hand_l && built.hands.hand_l.y > 170);
  });
});
