import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { LAYER_SLOTS, checkLayeredBase, composeViewNodes, validateGarment } from '../../packages/puppet-maker/src/engine/layers.ts';
import { decodeJpeg } from '../../packages/puppet-maker/src/spriteImport/jpeg.ts';
import { type BoneMap, autoLayerTags, cutGarment, defaultStiff, detectLayeredSheet, placeIsland } from '../../packages/puppet-maker/src/spriteImport/garments.ts';
import { createImage } from '../../packages/puppet-maker/src/spriteImport/raster.ts';
import type { BuiltPart } from '../../packages/puppet-maker/src/spriteImport/assemble.ts';
import { type ImportSettings, SpriteImportPipeline, defaultImportSettings } from '../../packages/puppet-maker/src/spriteImport/pipeline.ts';

/**
 * Layered sheets (docs/puppets/layers-and-outfits.md): a bare base body + separate garments,
 * run through the real import pipeline on the example sheets in data/master/Sprites/Examples.
 */

const cache = new Map<string, SpriteImportPipeline>();
function pipeline(file: string): SpriteImportPipeline {
  let p = cache.get(file);
  if (!p) {
    p = new SpriteImportPipeline(decodeJpeg(fs.readFileSync(path.resolve('data/master/Sprites', file))));
    cache.set(file, p);
  }
  return p;
}
const MAN = 'Examples/hero-man-full-example.jpg';
const WOMAN = 'Examples/hero-woman-full-example.jpg';
const settings = (patch: Partial<ImportSettings> = {}): ImportSettings => ({ ...defaultImportSettings(), ...patch });

describe('Layered sheets — recognition & tags', () => {
  it('recognises layered sheets, and never mistakes a finished character for one', () => {
    for (const f of [MAN, WOMAN]) assert.equal(detectLayeredSheet(pipeline(f).layout(settings())), true, f);
    for (const f of ['Characters/mortimer/mortimer_sheet.jpg', 'Enemies/bear/bear_sheet.jpg', 'Enemies/siren/siren_sheet.jpg']) {
      assert.equal(detectLayeredSheet(pipeline(f).layout(settings())), false, f);
    }
  });

  it('tags the base bodies and every garment drawing (front column vs back column)', () => {
    for (const f of [MAN, WOMAN]) {
      const { base, tags } = autoLayerTags(pipeline(f).layout(settings()));
      assert.deepEqual(base.map((b) => b.view).sort(), ['back', 'front']);
      const got = (view: string) => tags.filter((t) => t.view === view).map((t) => t.slot + (t.style ? ':' + t.style : '')).sort();
      assert.deepEqual(got('front'), ['gloves', 'gloves', 'hair', 'jacket:cloak', 'pants', 'shirt', 'shoes', 'shoes'], `${f} front`);
      const shoeSides = tags.filter((t) => t.view === 'front' && t.slot === 'shoes').map((t) => t.side).sort();
      const gloveSides = tags.filter((t) => t.view === 'front' && t.slot === 'gloves').map((t) => t.side).sort();
      assert.deepEqual(shoeSides, ['l', 'r'], `${f} front shoe sides`);
      assert.deepEqual(gloveSides, ['l', 'r'], `${f} front glove sides`);
      const back = got('back');
      for (const s of ['hair', 'jacket:cloak', 'pants', 'shirt', 'shoes']) assert.ok(back.includes(s), `${f} back ${s}`);
      assert.ok(back.filter((s) => s === 'shoes').length <= 2, 'at most one pair of shoes per view');
    }
    // the man's sheet has a spare pair of boots: it is ignored, not worn twice
    assert.ok(autoLayerTags(pipeline(MAN).layout(settings())).tags.some((t) => t.view === 'ignore'));
  });

  it('keeps garment islands out of the base body', () => {
    const p = pipeline(MAN);
    const asg = p.assignments(settings());
    assert.equal(asg.filter((a) => a.view !== 'ignore').length, 2, 'only the two bare bodies are cut');
    assert.ok(asg.every((a) => a.view === 'ignore' || a.role === 'figure'));
  });
});

describe('Layered sheets — garments cut on the body', () => {
  it('cuts each garment into pieces that ride only the bones its slot may cover', () => {
    const { garments, notes } = pipeline(MAN).garments(settings());
    const bySlot = new Map(garments.map((g) => [g.slot, g]));
    for (const slot of ['hair', 'shirt', 'jacket', 'pants', 'shoes', 'gloves'] as const) assert.ok(bySlot.has(slot), slot);
    for (const g of garments) {
      const allowed = new Set([...(LAYER_SLOTS.find((s) => s.id === g.slot)!.bones), 'arm_l', 'arm_r', 'leg_l', 'leg_r', 'torso']);
      for (const [v, gv] of Object.entries(g.views)) {
        assert.ok(gv!.pieces.length > 0, `${g.key} ${v}`);
        for (const pc of gv!.pieces) {
          assert.ok(allowed.has(pc.bone), `${g.key} ${v} on ${pc.bone}`);
          assert.ok(pc.sprite.width > 2 && pc.sprite.height > 2);
        }
      }
    }
    assert.ok(bySlot.get('hair')!.views.front!.pieces.every((pc) => pc.bone === 'head'));
    assert.ok(bySlot.get('shoes')!.views.front!.pieces.some((pc) => pc.bone.startsWith('foot')));
    assert.ok(bySlot.get('pants')!.views.front!.pieces.some((pc) => pc.bone.startsWith('shin')));
    // the man's bracers have no back drawing: mirrored from the front, and said so
    assert.equal(bySlot.get('gloves')!.views.back!.mirroredFrom, 'front');
    assert.ok(notes.some((n) => /no back drawing/.test(n)));
  });

  it('splits bands: hair around the face, a cloak’s cape behind the body on a spring', () => {
    const { garments } = pipeline(MAN).garments(settings());
    const hair = garments.find((g) => g.slot === 'hair')!;
    const bands = new Set(hair.views.front!.pieces.map((pc) => pc.band));
    assert.deepEqual([...bands].sort(), ['behind', 'body', 'under'], 'fringe over the head, the inside of the hair under it, a strip behind the neck');
    const under = hair.views.front!.pieces.find((pc) => pc.band === 'under')!;
    const over = hair.views.front!.pieces.find((pc) => pc.band === 'body')!;
    assert.ok(under.sprite.width < over.sprite.width, 'only the inside of the hair (over the face) goes under the head');
    assert.deepEqual([...new Set(hair.views.back!.pieces.map((pc) => pc.band))], ['body']);
    const cloak = garments.find((g) => g.slot === 'jacket')!;
    assert.equal(cloak.style, 'cloak');
    assert.ok(cloak.views.front!.pieces.every((pc) => pc.bone === 'torso'), 'a cloak never rides the arms');
    const cape = cloak.views.front!.pieces.find((pc) => pc.band === 'behind')!;
    assert.equal(cape.own?.motion['type'], 'spring');
  });

  it('exports garments to the wardrobe format with the bone metrics they were cut on', () => {
    const p = pipeline(WOMAN);
    const r = p.rig(settings({ output: { ...defaultImportSettings().output, id: 'pg_test_woman', name: 'Test' } }));
    assert.equal(r.puppet.composition, 'layered');
    const front = r.rig.views['front']!.nodes;
    assert.deepEqual(checkLayeredBase(front), []);
    assert.ok(front.filter((n) => n.sprite).every((n) => n.layer === 'base' && (n.width ?? 0) > 0));
    assert.deepEqual(Object.keys(r.puppet.outfit ?? {}).sort(), ['gloves', 'hair', 'jacket', 'pants', 'shirt', 'shoes']);
    for (const g of r.garments) {
      assert.deepEqual(validateGarment(g.def), [], g.def.id);
      assert.equal(g.def.spriteRoot, `Wardrobe/${g.def.id}`);
      assert.equal(g.def.reference?.puppet, 'pg_test_woman');
      const names = new Set(g.sprites.map((s) => s.name));
      for (const v of Object.values(g.def.views)) for (const pc of v!.pieces) assert.ok(names.has(pc.sprite), pc.sprite);
    }
    // worn by the body it was cut on, nothing is resized
    const { nodes, issues } = composeViewNodes(front, r.garments.map((g) => g.def), 'front');
    assert.deepEqual(issues, []);
    assert.ok(nodes.filter((n) => n.garment).every((n) => !n.fit), 'identity fit on the reference body');
  });

  it('lets the user move a garment and change its band line (placement is part of the recipe)', () => {
    const p = pipeline(MAN);
    const base = settings();
    const tag = p.layerTags(base).find((t) => t.slot === 'hair' && t.view === 'front')!;
    const auto = p.garmentFits(base)[String(tag.islandId)]!;
    const moved = settings({ layers: { fit: { [String(tag.islandId)]: { ...auto, dy: auto.dy + 12 } }, bands: { 'hair:front': { mode: 'body' } } } });
    const hair = p.garments(moved).garments.find((g) => g.slot === 'hair')!;
    assert.deepEqual([...new Set(hair.views.front!.pieces.map((pc) => pc.band))], ['body']);
    const a = p.garments(base).garments.find((g) => g.slot === 'hair')!.views.front!.pieces[0]!;
    const b = hair.views.front!.pieces[0]!;
    assert.ok(Math.abs(b.origin.y - a.origin.y - 12) <= 1, `${a.origin.y} → ${b.origin.y}`);
  });

  it('a single image stays single_image: no garments, nothing for the game to dress', () => {
    const m = pipeline('Characters/mortimer/mortimer_sheet.jpg');
    assert.equal(m.isLayered(settings()), false);
    const r = m.rig(settings());
    assert.equal(r.puppet.composition, 'single_image');
    assert.equal(r.garments.length, 0);
    assert.equal(r.puppet.outfit, undefined);
    // forcing a layered sheet to single_image drops its garments
    const forced = pipeline(MAN).rig(settings({ layers: { composition: 'single_image' } }));
    assert.equal(forced.puppet.composition, 'single_image');
    assert.equal(forced.garments.length, 0);
  });

  it('paints colour touch-ups into the cutout (part of the recipe)', () => {
    const p = pipeline('Characters/mortimer/mortimer_sheet.jpg');
    const bg = p.background(settings({ background: { edits: [{ type: 'paint', radius: 6, points: [{ x: 270, y: 300 }, { x: 290, y: 300 }], color: [255, 0, 0] }] } }));
    const i = (300 * bg.cutout.width + 280) * 4;
    assert.deepEqual([...bg.cutout.data.slice(i, i + 4)], [255, 0, 0, 255]);
  });
});

describe('Layered sheets — sizing, zones and joints', () => {
  it('a sleeveless vest stays on the torso; bracers ride the forearm and the hand (wrists are cut)', () => {
    const p = pipeline(MAN);
    const { garments } = p.garments(settings());
    const vest = garments.find((g) => g.slot === 'shirt')!;
    for (const v of ['front', 'back'] as const) {
      assert.deepEqual([...new Set(vest.views[v]!.pieces.map((pc) => pc.bone))], ['torso'], `${v}: no vest scraps on the arms`);
    }
    const gloves = garments.find((g) => g.slot === 'gloves')!;
    const bones = new Set(gloves.views.front!.pieces.map((pc) => pc.bone));
    assert.ok(bones.has('palm_l') && bones.has('palm_r') && bones.has('forearm_l') && bones.has('forearm_r'), [...bones].join(','));
    const roles = p.views(settings()).views.find((v) => v.view === 'front')!.parts.map((pt) => pt.role);
    for (const r of ['palm_l', 'palm_r', 'foot_l', 'foot_r', 'shin_l', 'shin_r']) assert.ok(roles.includes(r), r);
  });

  it('stiff gear: boots and bracers hinge instead of bending (overridable per garment)', () => {
    assert.equal(defaultStiff('shoes'), true);
    assert.equal(defaultStiff('gloves'), true);
    assert.equal(defaultStiff('pants'), false);
    const p = pipeline(WOMAN);
    const r = p.rig(settings());
    const stiff = Object.fromEntries(r.garments.map((g) => [g.def.slot, !!g.def.stiff]));
    assert.deepEqual(stiff, { gloves: true, hair: false, jacket: false, pants: false, shirt: false, shoes: true });
    assert.equal(r.rig.skin, 1, 'soft joints on by default');
    const bend = Object.fromEntries(r.rig.views['front']!.nodes.filter((n) => n.bend != null).map((n) => [n.id, n.bend]));
    assert.ok((bend['shin_l'] ?? 0) > 0 && (bend['forearm_r'] ?? 0) > 0, JSON.stringify(bend));
    const key = (g: { def: { slot: string } }) => g.def.slot;
    const off = p.rig(settings({ fill: { ...defaultImportSettings().fill, softJoints: 0 }, layers: { stiff: { pants: true, shoes: false } } }));
    assert.ok(!off.rig.skin, 'rigid');
    assert.equal(off.garments.find((g) => key(g) === 'pants')!.def.stiff, true);
    assert.ok(!off.garments.find((g) => key(g) === 'shoes')!.def.stiff);
  });

  it('sizes a garment: uniform size, width / height stretch and rotation', () => {
    const src = { image: createImage(40, 20), bounds: { x: 100, y: 50, width: 40, height: 20 } };
    src.image.data.fill(255);
    const a = placeIsland(src, { dx: 0, dy: 0, scale: 1.5 });
    assert.deepEqual([a.image.width, a.image.height], [60, 30]);
    assert.deepEqual(a.origin, { x: 90, y: 45 }, 'scaled about its centre');
    const b = placeIsland(src, { dx: 5, dy: 0, scale: 1, sx: 1.5, sy: 0.5 });
    assert.deepEqual([b.image.width, b.image.height], [60, 10]);
    assert.deepEqual(b.origin, { x: 95, y: 55 });
    const c = placeIsland(src, { dx: 0, dy: 0, scale: 1, rot: 90 });
    assert.ok(Math.abs(c.image.width - 20) <= 2 && Math.abs(c.image.height - 40) <= 2, `${c.image.width}×${c.image.height}`);
    // through the pipeline: wider hair → wider pieces
    const p = pipeline(MAN);
    const tag = p.layerTags(settings()).find((t) => t.slot === 'hair' && t.view === 'front')!;
    const auto = p.garmentFits(settings())[String(tag.islandId)]!;
    const width = (st: ImportSettings) => {
      const ps = p.garments(st).garments.find((g) => g.slot === 'hair')!.views.front!.pieces;
      return Math.max(...ps.map((pc) => pc.origin.x + pc.sprite.width)) - Math.min(...ps.map((pc) => pc.origin.x));
    };
    const w0 = width(settings());
    const w1 = width(settings({ layers: { fit: { [String(tag.islandId)]: { ...auto, sx: 1.2 } } } }));
    assert.ok(Math.abs(w1 / w0 - 1.2) < 0.05, `${w0} → ${w1}`);
  });
});

/** A tiny synthetic body: torso 30–69 × 10–69, right upper arm hanging beside it at 70–84. */
function toyBody(): BoneMap {
  const rect = { x: 0, y: 0, width: 100, height: 100 };
  const labels = new Int32Array(100 * 100);
  for (let y = 10; y < 70; y++) for (let x = 30; x < 70; x++) labels[y * 100 + x] = 1;
  for (let y = 10; y < 60; y++) for (let x = 70; x < 85; x++) labels[y * 100 + x] = 2;
  const part = (role: string, pivot: { x: number; y: number }) => ({ role, pivot, order: 0 }) as unknown as BuiltPart;
  return {
    labels,
    rect,
    bones: ['torso', 'arm_r'],
    parts: new Map([['torso', part('torso', { x: 50, y: 40 })], ['arm_r', part('arm_r', { x: 77, y: 12 })]]),
    bbox: new Map([['torso', { x: 30, y: 10, width: 40, height: 60 }], ['arm_r', { x: 70, y: 10, width: 15, height: 50 }]]),
  };
}
function blob(x0: number, y0: number, x1: number, y1: number, extra?: (x: number, y: number) => boolean) {
  const img = createImage(100, 100);
  for (let y = 0; y < 100; y++) {
    for (let x = 0; x < 100; x++) {
      if (!((x >= x0 && x < x1 && y >= y0 && y < y1) || extra?.(x, y))) continue;
      img.data.set([120, 60, 30, 255], (y * 100 + x) * 4);
    }
  }
  return [{ islandId: 1, image: img, origin: { x: 0, y: 0 } }];
}
const PARENTS = new Map([['arm_r', 'torso']]);

describe('Garment cutting — parts and zones', () => {
  it('a garment rides an arm only where it wraps it (sleeve), not where it just overlaps it (vest side)', () => {
    const vest = cutGarment('shirt', undefined, blob(28, 8, 76, 70), toyBody(), { mode: 'body' }, PARENTS);
    assert.deepEqual([...new Set(vest.map((pc) => pc.bone))], ['torso']);
    const shirt = cutGarment('shirt', undefined, blob(28, 8, 70, 70, (x, y) => x >= 68 && x < 87 && y >= 8 && y < 45), toyBody(), { mode: 'body' }, PARENTS);
    const sleeve = shirt.find((pc) => pc.bone === 'arm_r');
    assert.ok(sleeve, 'sleeve on the arm');
    assert.equal(sleeve.origin.x + sleeve.sprite.width, 87, 'the whole sleeve');
    assert.ok(sleeve.origin.x < 70, 'the sleeve reaches under the torso piece at the shoulder (joint overlap)');
    const torso = shirt.find((pc) => pc.bone === 'torso')!;
    assert.ok(torso.origin.x + torso.sprite.width <= 75, 'the torso piece stops near the shoulder seam');
  });

  it('zone strokes set the zone or the body part; the zone map shows both', () => {
    const lasso = { band: 'front' as const, polygon: [{ x: 28, y: 8 }, { x: 50, y: 8 }, { x: 50, y: 30 }, { x: 28, y: 30 }] };
    const onArm = { bone: 'arm_r', points: [{ x: 60, y: 50 }], radius: 5 };
    const out: { zones?: { bones: string[]; image: { width: number } } } = {};
    const pieces = cutGarment('shirt', undefined, blob(28, 8, 76, 70), toyBody(), { mode: 'body', strokes: [lasso, onArm] }, PARENTS, out as never);
    const keys = pieces.map((pc) => `${pc.bone}/${pc.band}`).sort();
    assert.deepEqual(keys, ['arm_r/body', 'torso/body', 'torso/front']);
    const front = pieces.find((pc) => pc.band === 'front')!;
    assert.deepEqual(front.origin, { x: 28, y: 8 });
    assert.ok(Math.abs(front.sprite.width - 22) <= 1 && Math.abs(front.sprite.height - 22) <= 1);
    assert.deepEqual(out.zones!.bones.sort(), ['arm_r', 'torso']);
  });

  it('pieces meeting on a zone cut overlap under the upper piece (no hairline seams)', () => {
    const pieces = cutGarment('shirt', undefined, blob(28, 8, 70, 70), toyBody(), { mode: 'split', line: 40, above: 'body', below: 'behind' }, PARENTS);
    const over = pieces.find((pc) => pc.band === 'body')!;
    const behind = pieces.find((pc) => pc.band === 'behind')!;
    assert.equal(over.origin.y + over.sprite.height, 40, 'the upper piece keeps its exact edge');
    assert.equal(behind.origin.y, 38, 'the lower piece reaches 2px under it');
  });
});

describe('Layered sheets — detached head on headless body suit', () => {
  function drawHeadlessSheet() {
    const img = createImage(640, 400);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = 255;
      img.data[i + 1] = 255;
      img.data[i + 2] = 255;
      img.data[i + 3] = 255;
    }
    const fillRect = (x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number]) => {
      for (let y = Math.max(0, y0); y < Math.min(img.height, y1); y++) {
        for (let x = Math.max(0, x0); x < Math.min(img.width, x1); x++) {
          const i = (y * img.width + x) * 4;
          img.data[i] = rgb[0];
          img.data[i + 1] = rgb[1];
          img.data[i + 2] = rgb[2];
          img.data[i + 3] = 255;
        }
      }
    };
    const fillEllipse = (cx: number, cy: number, rx: number, ry: number, rgb: [number, number, number]) => {
      for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
        for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
          const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
          if (d <= 1 && x >= 0 && y >= 0 && x < img.width && y < img.height) {
            const i = (y * img.width + x) * 4;
            img.data[i] = rgb[0];
            img.data[i + 1] = rgb[1];
            img.data[i + 2] = rgb[2];
            img.data[i + 3] = 255;
          }
        }
      }
    };
    const drawHeadlessBody = (cx: number, topY: number) => {
      fillRect(cx - 8, topY, cx + 8, topY + 20, [220, 175, 140]);
      fillRect(cx - 34, topY + 20, cx + 34, topY + 115, [45, 50, 62]);
      fillRect(cx - 52, topY + 22, cx - 34, topY + 42, [45, 50, 62]);
      fillRect(cx - 54, topY + 42, cx - 40, topY + 115, [220, 175, 140]);
      fillRect(cx + 34, topY + 22, cx + 52, topY + 42, [45, 50, 62]);
      fillRect(cx + 40, topY + 42, cx + 54, topY + 115, [220, 175, 140]);
      fillRect(cx - 30, topY + 115, cx - 6, topY + 225, [45, 50, 62]);
      fillRect(cx + 6, topY + 115, cx + 30, topY + 225, [45, 50, 62]);
    };

    drawHeadlessBody(90, 40);
    drawHeadlessBody(550, 40);
    fillEllipse(240, 82, 32, 36, [225, 180, 145]);
    fillEllipse(400, 82, 32, 36, [225, 180, 145]);
    fillRect(212, 145, 268, 220, [70, 110, 160]);
    fillRect(372, 145, 428, 220, [70, 110, 160]);
    fillRect(62, 285, 118, 320, [95, 75, 60]);
    fillRect(62, 320, 84, 370, [95, 75, 60]);
    fillRect(96, 320, 118, 370, [95, 75, 60]);
    fillRect(522, 285, 578, 320, [95, 75, 60]);
    fillRect(522, 320, 544, 370, [95, 75, 60]);
    fillRect(556, 320, 578, 370, [95, 75, 60]);
    return img;
  }

  it('auto-tags detached heads onto base front/back and snaps them onto the torso neck', () => {
    const p = new SpriteImportPipeline(drawHeadlessSheet());
    const st = settings();
    const layout = p.layout(st);
    const { base, tags } = autoLayerTags(layout);
    const heads = base.filter((a) => a.role === 'head');
    assert.deepEqual(heads.map((h) => h.view).sort(), ['back', 'front'], 'both detached heads assigned to base');
    assert.ok(tags.some((t) => t.slot === 'shirt' && t.view === 'front'), 'shirt still tagged');
    assert.ok(tags.some((t) => t.slot === 'pants' && t.view === 'front'), 'pants still tagged');

    const built = p.views(st);
    const front = built.views.find((v) => v.view === 'front')!;
    const torso = front.parts.find((pt) => pt.role === 'torso')!;
    const head = front.parts.find((pt) => pt.role === 'head')!;
    assert.ok(head, 'detached head part present in front view');
    assert.equal(head.cut, false, 'detached head comes from its own island, not cut from torso');
    assert.ok(Math.abs(head.pivot.x - torso.pivot.x) < 15, `head.pivot.x=${head.pivot.x} vs torso.pivot.x=${torso.pivot.x}`);
    assert.ok(head.origin.y + head.sprite.height > torso.origin.y, 'chin overlaps top of neck');
    assert.ok(head.origin.y < torso.origin.y, 'head sits above torso');
  });

  it('maps 4-piece 2x2 grids for boots and gloves deterministically', async () => {
    const { assignFourPieceGridTags } = await import('../../packages/puppet-maker/src/spriteImport/garments.ts');
    const mk = (id: number, x: number, y: number) => ({
      id,
      bounds: { x, y, width: 40, height: 40 },
      area: 1200,
      centroid: { x: x + 20, y: y + 20 },
      kind: 'major' as const,
      attachTo: null,
    });
    const grid = [mk(10, 10, 10), mk(11, 100, 10), mk(12, 10, 100), mk(13, 100, 100)];
    const boots = assignFourPieceGridTags(grid, 'shoes');
    assert.deepEqual(
      boots.map((t) => [t.islandId, t.view, t.side]),
      [
        [10, 'front', 'l'],
        [11, 'front', 'r'],
        [12, 'back', 'l'],
        [13, 'back', 'r'],
      ]
    );
    const gloves = assignFourPieceGridTags(grid, 'gloves');
    assert.deepEqual(
      gloves.map((t) => [t.islandId, t.slot, t.view, t.side]),
      [
        [10, 'gloves', 'front', 'l'],
        [11, 'gloves', 'front', 'r'],
        [12, 'gloves', 'back', 'l'],
        [13, 'gloves', 'back', 'r'],
      ]
    );
  });

  it('resolves separate neck part with kind neck and torso parent', async () => {
    const { resolveParts } = await import('../../packages/puppet-maker/src/spriteImport/parts.ts');
    const parts = resolveParts(undefined, [], ['neck'], 'humanoid');
    const neck = parts.find((p) => p.id === 'neck');
    const head = parts.find((p) => p.id === 'head');
    assert.ok(neck);
    assert.equal(neck.kind, 'neck');
    assert.equal(neck.parent, 'torso');
    assert.equal(neck.label, 'Neck');
    assert.equal(head?.parent, 'neck');
  });
});
