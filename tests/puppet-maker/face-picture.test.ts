import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadPuppetAssets } from '../../shared/src/puppetAssets.ts';
import { DataRepository } from '../../shared/src/repository.ts';
import type { FaceSetDefinition } from '../../shared/src/schemas.ts';
import { BROW_MOTION, FACE_EXPRESSIONS, layoutFeatureFace, validateFaceSet } from '../../packages/puppet-maker/src/engine/face.ts';
import { deriveEyeVariants, deriveMouthVariants, faceSetFromPicture, keyFeature } from '../../packages/puppet-maker/src/faceExtract.ts';
import { createImage, decodePng, type RgbaImage } from '../../packages/puppet-maker/src/spriteImport/raster.ts';
import { createPuppetMakerServer } from '../../packages/puppet-maker/src/server.ts';

/** Brows, eye sets without baked brows, ¾ eye pairs, and face features cut from a picture. */

const GIRL = 'pg_ai_layers_mxc53jt6';
const SKIN: [number, number, number] = [246, 214, 196];

function picture(w: number, h: number): RgbaImage {
  const img = createImage(w, h);
  for (let i = 0; i < w * h; i++) img.data.set([...SKIN, 255], i * 4);
  return img;
}
function paint(img: RgbaImage, inside: (x: number, y: number) => boolean, c: [number, number, number]): void {
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (inside(x + 0.5, y + 0.5)) img.data.set([...c, 255], (y * img.width + x) * 4);
}
const alphaAt = (img: RgbaImage, x: number, y: number) => img.data[(y * img.width + x) * 4 + 3]!;
const solid = (img: RgbaImage) => {
  let n = 0;
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i]! > 128) n++;
  return n;
};

/** A cartoon eye (dark lid + tall iris with a white highlight) at (cx, cy), and a hair strand crossing the top-left. */
function eyePicture(): RgbaImage {
  const img = picture(200, 140);
  const INK: [number, number, number] = [45, 25, 22];
  // upper lid: a thick arch
  paint(img, (x, y) => Math.abs(Math.hypot((x - 100) / 34, (y - 80) / 26) - 1) < 0.12 && y < 78, INK);
  // iris + highlight
  paint(img, (x, y) => ((x - 104) / 11) ** 2 + ((y - 78) / 17) ** 2 < 1, INK);
  paint(img, (x, y) => ((x - 100) / 3.5) ** 2 + ((y - 71) / 4.5) ** 2 < 1, [255, 255, 255]);
  // hair strand entering from the top-left
  paint(img, (x, y) => Math.abs(y - (x * 0.6 + 10)) < 3 && x < 72, [60, 40, 20]);
  return img;
}

describe('Brows, brow-less eyes and eye pairs (layout)', () => {
  const BROWS: FaceSetDefinition = { id: 'brows_t', feature: 'brows', name: 'B', spriteRoot: 'FaceParts/brows_t', variants: { idle: 'idle', surprised: 'surprised' }, mirror: true, size: 0.25, aspect: 0.4 };
  const EYES: FaceSetDefinition = { id: 'eyes_t', feature: 'eyes', name: 'E', spriteRoot: 'FaceParts/eyes_t', variants: { idle: 'idle', angry: 'angry' }, browless: { angry: 'angry_nobrow' }, mirror: true, size: 0.2, aspect: 1 };
  const PAIR: FaceSetDefinition = { id: 'eyes_p', feature: 'eyes', name: 'P', spriteRoot: 'FaceParts/eyes_p', variants: { idle: 'idle', blink: 'blink' }, right: { variants: { idle: 'idle_r' }, aspect: 1.4, scale: 0.7 }, mirror: true, size: 0.2, aspect: 0.9 };
  const head = { w: 200, h: 160 };
  const place = { x: 0.5, y: 0.4, size: 1, width: 1, spacing: 0.3, rotation: 0 };

  it('draws a pair of brows that move with the mood when they have no sprite for it', () => {
    const idle = layoutFeatureFace({ brows: { set: 'brows_t', ...place } }, [BROWS], head, 'idle');
    assert.deepEqual(idle.map((q) => `${q.part}:${q.flipX}`), ['left:false', 'right:true']);
    assert.equal(idle[0]!.cx, 70);
    assert.equal(idle[1]!.cx, 130);
    const angry = layoutFeatureFace({ brows: { set: 'brows_t', ...place } }, [BROWS], head, 'angry');
    assert.equal(angry[0]!.rotation, BROW_MOTION['angry']!.rot, 'inner end down');
    assert.equal(angry[1]!.rotation, -BROW_MOTION['angry']!.rot, 'the mirrored brow tilts the other way');
    assert.ok(angry[0]!.cy > idle[0]!.cy, 'angry brows come down');
    // aliases move too (menace → angry), and a set's own sprite wins over motion
    assert.equal(layoutFeatureFace({ brows: { set: 'brows_t', ...place } }, [BROWS], head, 'menace')[0]!.rotation, BROW_MOTION['angry']!.rot);
    const surprised = layoutFeatureFace({ brows: { set: 'brows_t', ...place } }, [BROWS], head, 'surprised');
    assert.equal(surprised[0]!.sprite, 'FaceParts/brows_t/surprised');
    assert.equal(surprised[0]!.cy, idle[0]!.cy, 'own sprite: no extra motion');
    assert.equal(layoutFeatureFace({ brows: { set: 'brows_t', ...place } }, [{ ...BROWS, motion: false }], head, 'angry')[0]!.rotation, 0);
  });

  it('switches eyes to their brow-less art when brows are worn', () => {
    const cfg = { eyes: { set: 'eyes_t', ...place } };
    assert.equal(layoutFeatureFace(cfg, [EYES, BROWS], head, 'angry')[0]!.sprite, 'FaceParts/eyes_t/angry');
    const both = layoutFeatureFace({ ...cfg, brows: { set: 'brows_t', ...place } }, [EYES, BROWS], head, 'angry');
    assert.deepEqual(both.map((q) => q.feature), ['eyes', 'eyes', 'brows', 'brows'], 'brows are drawn after the eyes');
    assert.equal(both[0]!.sprite, 'FaceParts/eyes_t/angry_nobrow');
    assert.equal(layoutFeatureFace({ ...cfg, brows: { set: 'brows_t', ...place } }, [EYES, BROWS], head, 'angry', { hidden: ['brows'] })[0]!.sprite, 'FaceParts/eyes_t/angry', 'hidden brows: the eye art keeps its own');
  });

  it('draws the screen-right eye of a pair as drawn (narrower far eye), mirrored only as a fallback', () => {
    const q = layoutFeatureFace({ eyes: { set: 'eyes_p', ...place, rotation: 6 } }, [PAIR], head, 'idle');
    assert.equal(q[1]!.sprite, 'FaceParts/eyes_p/idle_r');
    assert.equal(q[1]!.flipX, false);
    assert.ok(Math.abs(q[1]!.w - q[0]!.w * 0.7) < 1e-9 && Math.abs(q[1]!.h - q[0]!.w * 0.7 * 1.4) < 1e-9, 'right width = scale × left, height from its own aspect');
    assert.equal(q[1]!.rotation, -6, 'tilts mirrored');
    const blink = layoutFeatureFace({ eyes: { set: 'eyes_p', ...place } }, [PAIR], head, 'blink');
    assert.equal(blink[1]!.sprite, 'FaceParts/eyes_p/blink');
    assert.equal(blink[1]!.flipX, true, 'no right-hand blink: the left one, mirrored');
  });

  it('validates the new set fields', () => {
    assert.deepEqual(validateFaceSet(BROWS), []);
    assert.deepEqual(validateFaceSet(PAIR), []);
    const errs = validateFaceSet({ ...BROWS, feature: 'mouth', right: { variants: {}, aspect: 0 }, browless: {} });
    assert.ok(errs.some((e) => /right-hand/.test(e)) && errs.some((e) => /right\.aspect/.test(e)) && errs.some((e) => /brow-less/.test(e)), errs.join(' | '));
  });

  it('ships brow styles, soft pink lips, and brow-less copies of eye art with baked brows', () => {
    const sets = loadPuppetAssets(new DataRepository(process.cwd()), 'master').faceSets;
    const brows = sets.filter((s) => s.feature === 'brows');
    assert.ok(brows.length >= 5, brows.map((b) => b.id).join());
    assert.ok(sets.some((s) => s.id === 'mouth_soft_lips'));
    const round = sets.find((s) => s.id === 'eyes_round')!;
    assert.ok(round.browless?.['angry'] && round.browless['sad'] && !round.browless['idle'], 'only expressions with a brow get a brow-less copy');
    for (const s of sets) {
      for (const v of [...Object.values(s.variants), ...Object.values(s.browless ?? {})]) assert.ok(fs.existsSync(path.resolve('data/master/Sprites', s.spriteRoot, `${v}.png`)), `${s.id}/${v}`);
    }
    const soft = sets.find((s) => s.id === 'mouth_soft_lips')!;
    for (const e of FACE_EXPRESSIONS.filter((x) => x !== 'blink')) assert.ok(soft.variants[e], e);
  });
});

describe('Face features cut from a picture', () => {
  it('keys the skin out, drops hair entering the box, keeps highlights inside the drawing', () => {
    const pic = eyePicture();
    const k = keyFeature(pic, { x: 55, y: 40, width: 95, height: 70 });
    assert.deepEqual(k.skin, SKIN, 'skin = the common colour on the box border');
    assert.ok(k.notes.some((n) => /Dropped 1 drawing/.test(n)), k.notes.join());
    // trimmed to the eye (+2 px): the hair strand is gone
    assert.ok(k.image.width <= 84 && k.image.width >= 74, `width ${k.image.width}`);
    assert.ok(k.center.y - k.image.height / 2 > 46, 'nothing of the strand above the lid');
    assert.ok(Math.abs(k.center.x - 102) <= 3, `centre ${k.center.x}`);
    // the white highlight is enclosed by the iris: kept opaque
    const hx = Math.round(100 - (k.center.x - k.image.width / 2));
    const hy = Math.round(71 - (k.center.y - k.image.height / 2));
    assert.equal(alphaAt(k.image, hx, hy), 255);
    assert.ok(k.image.data[(hy * k.image.width + hx) * 4]! > 240, 'highlight stays white');
    // skin between lid and iris is transparent
    assert.equal(alphaAt(k.image, 4, k.image.height - 4), 0);
    // ink colour found
    assert.ok(k.ink[0] < 70 && k.ink[1] < 50, String(k.ink));
    // with a lasso nothing is dropped as "from the edge", and only what is inside counts
    const lassoed = keyFeature(pic, { x: 55, y: 40, width: 95, height: 70, lasso: [[80, 45], [145, 45], [145, 108], [80, 108]] });
    assert.ok(lassoed.image.width < k.image.width, 'the lasso cut the left of the lid off');
  });

  it('derives expressions from one eye and one mouth drawing', () => {
    const pic = eyePicture();
    const k = keyFeature(pic, { x: 55, y: 40, width: 95, height: 70 });
    const eyes = deriveEyeVariants(k.image, k.ink);
    for (const e of ['idle', 'blink', 'happy', 'angry', 'sad', 'surprised', 'hurt', 'dizzy']) {
      assert.ok(eyes[e], e);
      assert.equal(eyes[e]!.width, eyes['idle']!.width, `${e}: one canvas for every expression`);
      assert.ok(solid(eyes[e]!) > 20, `${e} has ink`);
    }
    assert.ok(solid(eyes['blink']!) < solid(eyes['idle']!) * 0.6, 'closed eye = just the lid');
    assert.ok(solid(eyes['angry']!) < solid(eyes['idle']!), 'the lid comes down over the eye');
    // a mouth: lip line over pink lips
    const m = picture(120, 80);
    paint(m, (x, y) => ((x - 60) / 30) ** 2 + ((y - 40) / 12) ** 2 < 1, [226, 120, 128]);
    paint(m, (x, y) => Math.abs(y - 40) < 2.2 && Math.abs(x - 60) < 34, [50, 24, 24]);
    const km = keyFeature(m, { x: 15, y: 15, width: 90, height: 50 });
    const mouths = deriveMouthVariants(km.image, km.ink);
    for (const e of ['idle', 'happy', 'sad', 'angry', 'talk', 'surprised', 'hurt', 'dizzy']) assert.ok(mouths[e], e);
    const rows = (img: RgbaImage) => {
      let y0 = img.height;
      let y1 = 0;
      for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (alphaAt(img, x, y) > 128) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      return y1 - y0;
    };
    assert.ok(rows(mouths['talk']!) > rows(mouths['idle']!) + 3, 'talking opens the mouth');
  });

  it('builds a ¾ eye pair with sizes relative to the face', () => {
    const pic = picture(400, 160);
    const INK: [number, number, number] = [40, 22, 20];
    paint(pic, (x, y) => ((x - 120) / 20) ** 2 + ((y - 80) / 24) ** 2 < 1, INK);
    paint(pic, (x, y) => ((x - 260) / 13) ** 2 + ((y - 80) / 24) ** 2 < 1, INK);
    const out = faceSetFromPicture(pic, {
      id: 'eyes_pic', name: 'Pic', feature: 'eyes',
      box: { x: 90, y: 45, width: 60, height: 70 },
      right: { x: 235, y: 45, width: 50, height: 70 },
      faceWidth: 300,
    });
    assert.deepEqual(validateFaceSet(out.def), []);
    assert.ok(out.def.right && Math.abs(out.def.right.scale! - 0.65) < 0.08, JSON.stringify(out.def.right));
    assert.ok(out.def.size > 0.1 && out.def.size < 0.25, `size ${out.def.size}`);
    assert.ok(Math.abs(out.anchors.left.x - 120) < 2 && Math.abs(out.anchors.right!.x - 260) < 2);
    assert.ok(out.sprites.some((s) => s.name === 'idle_r') && out.sprites.some((s) => s.name === 'blink'));
  });

  it('Girl start wears the eyes, brows, nose and lips of her example image', (t) => {
    const repo = new DataRepository(process.cwd());
    const sets = loadPuppetAssets(repo, 'merged').faceSets;
    const girl = repo.loadScope('merged').puppets.puppets.find((p) => p.id === GIRL);
    if (!girl) { t.skip('no legacy Girl start puppet in data/playground'); return; }
    const ids = { eyes: 'girl_start_eyes', brows: 'girl_start_brows', nose: 'girl_start_nose', mouth: 'girl_start_mouth' } as const;
    for (const [feature, id] of Object.entries(ids)) {
      assert.equal(girl.features?.[feature as keyof typeof ids]?.set, id, feature);
      const set = sets.find((s) => s.id === id)!;
      assert.ok(set && set.feature === feature, id);
      assert.match(set.source ?? '', /pg_ai_layers_mxc53jt6\/example\.png/);
      for (const v of [...Object.values(set.variants), ...Object.values(set.right?.variants ?? {})]) {
        const img = decodePng(fs.readFileSync(path.resolve('data/playground/sprites', set.spriteRoot, `${v}.png`)));
        assert.ok(solid(img) > 10, `${id}/${v}`);
      }
    }
    const eyes = sets.find((s) => s.id === 'girl_start_eyes')!;
    assert.ok(eyes.right && eyes.right.scale! < 0.85, 'the far eye of her ¾ face is narrower');
    assert.ok(Object.keys(eyes.variants).length >= 8, 'every expression derived');
  });
});

describe('Face sets from a picture — studio API', () => {
  it('previews and saves a set cut from the example image', async (t) => {
    if (!fs.existsSync(path.resolve('data/playground/sprites/Imported', GIRL, 'example.png'))) {
      t.skip('no legacy Girl start puppet in data/playground');
      return;
    }
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'face-pic-'));
    fs.cpSync(path.resolve('data'), path.join(root, 'data'), { recursive: true });
    const server = createPuppetMakerServer(root);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const post = (body: unknown) => fetch(`${base}/api/face-sets/from-picture`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const picture = { sprite: `Imported/${GIRL}/example.png` };
    try {
      const dry = await post({ picture, feature: 'mouth', id: 'lips_test', box: { x: 760, y: 380, width: 62, height: 38 } });
      assert.equal(dry.status, 200);
      const d = await dry.json();
      assert.equal(d.saved, false);
      assert.ok(d.cells.length >= 8 && d.cells[0].png.startsWith('data:image/png;base64,'));
      assert.ok(!fs.existsSync(path.join(root, 'data/playground/sprites/FaceParts/lips_test')), 'a dry run writes nothing');
      assert.equal((await post({ picture, feature: 'ears', box: { x: 1, y: 1, width: 9, height: 9 } })).status, 400);
      assert.equal((await post({ picture, feature: 'mouth', box: { x: 1, y: 1, width: 2, height: 2 } })).status, 400);
      assert.equal((await post({ picture: { sprite: '../secret.png' }, feature: 'mouth', box: { x: 1, y: 1, width: 9, height: 9 } })).status, 404);
      assert.equal((await post({ picture, feature: 'mouth', id: 'mouth_line', save: true, box: { x: 760, y: 380, width: 62, height: 38 } })).status, 409, 'built-in ids are protected');
      const saved = await (await post({ picture, feature: 'brows', id: 'brow_test', name: 'Brow test', save: true, box: { x: 820, y: 268, width: 50, height: 26, flip: true } })).json();
      assert.equal(saved.saved, true);
      const assets = await (await fetch(`${base}/api/assets`)).json();
      const set = assets.faceSets.find((s: FaceSetDefinition) => s.id === 'brow_test');
      assert.equal(set.feature, 'brows');
      assert.ok(fs.existsSync(path.join(root, 'data/playground/sprites/FaceParts/brow_test/idle.png')));
      // and a playground puppet can wear it
      const meta = await fetch(`${base}/api/puppets/pg_hero_man/meta`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ features: { brows: { set: 'brow_test', x: 0.5, y: 0.4, size: 1, width: 1, spacing: 0.3 } } }) });
      assert.equal(meta.status, 200, await meta.text());
    } finally {
      server.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
