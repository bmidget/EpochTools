import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { ActionChoreographer } from '../../packages/puppet-maker/src/choreographer.ts';
import type { BuiltView } from '../../packages/puppet-maker/src/spriteImport/assemble.ts';
import { decodeJpeg } from '../../packages/puppet-maker/src/spriteImport/jpeg.ts';
import {
  type ImportSettings,
  SpriteImportPipeline,
  defaultImportSettings,
} from '../../packages/puppet-maker/src/spriteImport/pipeline.ts';
import { createImage } from '../../packages/puppet-maker/src/spriteImport/raster.ts';

/**
 * End-to-end checks of the static image → puppet pipeline on the real
 * character sheets shipped in data/master/Sprites.
 */

const SHEETS = {
  mortimer: 'data/master/Sprites/Characters/mortimer/mortimer_sheet.jpg',
  siren: 'data/master/Sprites/Enemies/siren/siren_sheet.jpg',
  bear: 'data/master/Sprites/Enemies/bear/bear_sheet.jpg',
} as const;

const cache = new Map<string, SpriteImportPipeline>();
function pipelineFor(name: keyof typeof SHEETS): SpriteImportPipeline {
  let p = cache.get(name);
  if (!p) {
    p = new SpriteImportPipeline(decodeJpeg(fs.readFileSync(path.resolve(SHEETS[name]))));
    cache.set(name, p);
  }
  return p;
}

function settings(patch: Partial<ImportSettings> = {}): ImportSettings {
  return { ...defaultImportSettings(), ...patch };
}

/** Mean per-channel difference between a view's rest-pose composite and the cutout. */
function restPoseError(view: BuiltView, cutout: { width: number; height: number; data: Uint8Array }): number {
  const { width: w, height: h } = cutout;
  const comp = createImage(w, h);
  for (const p of [...view.parts].filter((q) => q.cut).sort((a, b) => a.order - b.order)) {
    for (let y = 0; y < p.sprite.height; y++) {
      for (let x = 0; x < p.sprite.width; x++) {
        const s = (y * p.sprite.width + x) * 4;
        const a = p.sprite.data[s + 3]! / 255;
        if (a <= 0) continue;
        const dx = p.origin.x + x;
        const dy = p.origin.y + y;
        if (dx < 0 || dy < 0 || dx >= w || dy >= h) continue;
        const d = (dy * w + dx) * 4;
        for (let c = 0; c < 3; c++) comp.data[d + c] = Math.round(p.sprite.data[s + c]! * a + comp.data[d + c]! * (1 - a));
        comp.data[d + 3] = Math.max(comp.data[d + 3]!, p.sprite.data[s + 3]!);
      }
    }
  }
  let diff = 0;
  let count = 0;
  for (let i = 0; i < w * h; i++) {
    if (cutout.data[i * 4 + 3] !== 255 || comp.data[i * 4 + 3] !== 255) continue;
    count++;
    for (let c = 0; c < 3; c++) diff += Math.abs(comp.data[i * 4 + c]! - cutout.data[i * 4 + c]!);
  }
  return diff / Math.max(1, count * 3);
}

describe('Sprite import pipeline — real character sheets', () => {
  it('mortimer: removes the painted checker, keeps art, punches the arm gap', () => {
    const bg = pipelineFor('mortimer').background(settings());
    assert.equal(bg.stats.mode, 'checker');
    // the current sheet (1024×571, two figures) is about one third art
    assert.ok(bg.stats.foregroundShare > 0.3 && bg.stats.foregroundShare < 0.5, `fg ${bg.stats.foregroundShare}`);
    // the checker showing between the legs is background, not art
    assert.equal(bg.mask.data[500 * 1024 + 270], 0, 'gap between the legs is removed');
    assert.equal(bg.stats.stickerDetected, false);
    // a corner is background, the belt buckle is art
    assert.equal(bg.mask.data[5 * 1024 + 5], 0);
    assert.equal(bg.mask.data[445 * 1024 + 280], 255);
  });

  it('siren & bear: detect and rebuild the white sticker border', () => {
    for (const name of ['siren', 'bear'] as const) {
      const st = pipelineFor(name).background(settings()).stats;
      assert.equal(st.stickerDetected, true, `${name} sticker`);
      assert.ok(st.stickerWidth >= 4 && st.stickerWidth <= 14, `${name} sticker width ${st.stickerWidth}`);
    }
  });

  it('finds front/back views, captions, loose parts and ignores the bear reference pose', () => {
    const m = pipelineFor('mortimer');
    const mAsg = m.assignments(settings());
    assert.equal(mAsg.filter((a) => a.view === 'front' && a.role === 'figure').length, 1);
    assert.equal(mAsg.filter((a) => a.view === 'back' && a.role === 'figure').length, 1);
    // the current mortimer sheet has no captions: nothing may be mistaken for one
    assert.equal(m.layout(settings()).islands.filter((i) => i.kind === 'caption').length, 0);

    const bAsg = pipelineFor('bear').assignments(settings());
    const back = bAsg.filter((a) => a.view === 'back').map((a) => a.role).sort();
    assert.deepEqual(back, ['arm_l', 'arm_r', 'figure', 'leg_l', 'leg_r']);
    const front = bAsg.filter((a) => a.view === 'front').map((a) => a.role).sort();
    assert.deepEqual(front, ['figure', 'leg_l', 'leg_r']);
    assert.ok(bAsg.some((a) => a.view === 'ignore' && a.role === 'figure'), 'hero pose ignored');

    const sAsg = pipelineFor('siren').assignments(settings());
    assert.deepEqual(sAsg.filter((a) => a.view === 'back' && a.role !== 'figure').map((a) => a.role).sort(), ['leg_l', 'leg_r']);
  });

  it('mortimer: cuts both views into body parts plus elbow / knee / ankle segments', () => {
    for (const view of ['front', 'back'] as const) {
      const st = pipelineFor('mortimer').cut(settings(), view)!;
      assert.ok(st.cut);
      for (const r of ['head', 'torso', 'arm_l', 'arm_r', 'leg_l', 'leg_r'] as const) {
        assert.ok((st.cut.areas[r] ?? 0) > 2000, `${view} ${r} area ${st.cut.areas[r]}`);
      }
      for (const r of ['forearm_l', 'forearm_r', 'shin_l', 'shin_r', 'foot_l', 'foot_r']) {
        assert.ok((st.cut.areas[r] ?? 0) > 800, `${view} ${r} area ${st.cut.areas[r]}`);
      }
      // segments hang from the right parents
      const parent = (id: string) => st.parts.find((p) => p.id === id)!.parent;
      assert.equal(parent('forearm_l'), 'arm_l');
      assert.equal(parent('shin_r'), 'leg_r');
      assert.equal(parent('foot_r'), 'shin_r');
      assert.deepEqual(st.warnings.filter((w) => /leak|No pixels|split into/.test(w)), [], `${view}: ${st.warnings}`);
    }
  });

  it('joint cuts can be switched off (single-sprite limbs bend internally instead)', () => {
    const st = pipelineFor('mortimer').cut(
      settings({ cut: { front: { jointCuts: { elbows: false, knees: false, ankles: false } } } }),
      'front'
    )!;
    assert.deepEqual(st.cut!.roles.slice().sort(), ['arm_l', 'arm_r', 'head', 'leg_l', 'leg_r', 'torso']);
    const built = pipelineFor('mortimer').builtView(settings({ cut: { front: { jointCuts: { elbows: false, knees: false, ankles: false } } } }), 'front')!;
    assert.ok(built.parts.find((p) => p.role === 'leg_l')!.joints, 'unsegmented leg keeps internal knee/ankle joints');
  });

  it('siren: a skirt means no legs are cut; loose fins become back legs', () => {
    const front = pipelineFor('siren').cut(settings(), 'front')!;
    assert.ok(!front.figure.cutRoles.includes('leg_l'));
    assert.ok(!front.warnings.some((w) => /No pixels/.test(w)));
    const back = pipelineFor('siren').cut(settings(), 'back')!;
    assert.deepEqual(back.figure.separate.map((s) => s.role).sort(), ['leg_l', 'leg_r']);
  });

  it('rest pose reassembles to the original art (fills are hidden at rest)', () => {
    for (const name of ['mortimer', 'bear'] as const) {
      const p = pipelineFor(name);
      const bg = p.background(settings());
      const view = p.builtView(settings(), 'front')!;
      const err = restPoseError(view, bg.cutout);
      assert.ok(err < 2.5, `${name} rest-pose mean error ${err.toFixed(2)}`);
    }
  });

  it('builds a rig in the existing rig.json format that the choreographer can animate', () => {
    const rig = pipelineFor('mortimer').rig(settings({ output: { ...defaultImportSettings().output, id: 'pg_test_mortimer' } }));
    const ids = (v: string) => rig.rig.views[v]!.nodes.map((n) => n.id).sort();
    for (const v of ['front', 'back']) {
      assert.deepEqual(ids(v), [
        'arm_l', 'arm_r', 'body', 'fingers_l', 'fingers_r', 'foot_l', 'foot_r', 'forearm_l', 'forearm_r', 'hand_l', 'hand_r',
        'head', 'leg_l', 'leg_r', 'shin_l', 'shin_r', 'torso',
      ]);
    }
    // grips hang from the deepest arm segment; feet carry sole points for walking
    const byId = (id: string) => rig.rig.views.front!.nodes.find((n) => n.id === id)!;
    assert.equal(byId('hand_r').parent, 'forearm_r');
    // the grip knows which way the hand points, and the fingers overlay rides the same part
    assert.equal(typeof byId('hand_r').grip?.axis, 'number');
    assert.equal(byId('fingers_r').parent, 'forearm_r');
    assert.equal(byId('fingers_r').overItem, 'r');
    assert.equal(byId('fingers_r').pivotX, byId('forearm_r').pivotX);
    assert.ok(Array.isArray(byId('foot_l').sole));
    assert.deepEqual(byId('shin_l').motion, { type: 'limb', chain: 'leg', side: 'l', segment: 1, gain: 1, mirror: false });
    const nodes = rig.rig.views.front!.nodes;
    for (const n of nodes.filter((q) => q.sprite)) {
      const sp = rig.sprites.find((s) => s.name === n.sprite)!;
      assert.ok(sp, `sprite ${n.sprite}`);
      // pivots inside (or right at the edge of) their sprite
      assert.ok(n.pivotX! > -0.15 && n.pivotX! < 1.15 && n.pivotY! > -0.15 && n.pivotY! < 1.15, `${n.id} pivot ${n.pivotX},${n.pivotY}`);
      for (const j of n.joints ?? []) {
        assert.ok(j.y > 0 && j.y < sp.image.height, `${n.id} joint row inside sprite`);
      }
    }
    // layering: legs < arms < torso < head (matches the hand-made rigs); segments under their parent
    const order = (id: string) => nodes.find((q) => q.id === id)!.order!;
    assert.ok(order('leg_l') < order('arm_l') && order('arm_l') < order('torso') && order('torso') < order('head'));
    assert.ok(order('forearm_l') < order('arm_l') && order('foot_l') < order('shin_l'));
    // scaled to the requested resolution
    assert.ok(Math.abs(rig.rig.height! - 2.2 * 250) < 1);
    assert.equal(rig.puppet.origin, 'playground');
    assert.equal(rig.rig.spriteRoot, 'Imported/pg_test_mortimer/rig');

    // every choreography preset samples cleanly with the generated puppet
    for (const preset of ActionChoreographer.getPresetSequences()) {
      const frames = ActionChoreographer.sampleSequence(rig.puppet, preset, 15);
      assert.ok(frames.length > 5);
    }
  });

  it('mirrors the front view when asked (l/r swap) and assembles loose parts onto the torso', () => {
    const p = pipelineFor('bear');
    const mirrored = p.views(settings({ output: { ...defaultImportSettings().output, backView: 'mirror' } }));
    const back = mirrored.views.find((v) => v.view === 'back')!;
    assert.equal(back.mirroredFrom, 'front');
    const front = mirrored.views.find((v) => v.view === 'front')!;
    const fArmL = front.parts.find((q) => q.role === 'arm_l')!;
    const bArmR = back.parts.find((q) => q.role === 'arm_r')!;
    assert.ok(Math.abs(bArmR.pivot.x - (2 * front.originX - fArmL.pivot.x)) < 1e-6);

    // bear back view: loose arms are slid onto the torso (overlap, not a gap)
    const bv = p.builtView(settings(), 'back')!;
    const torso = bv.parts.find((q) => q.role === 'torso')!;
    const armL = bv.parts.find((q) => q.role === 'arm_l')!;
    assert.ok(!armL.cut && armL.offset.x > 0, 'left arm moved right toward the body');
    assert.ok(armL.origin.x + armL.sprite.width > torso.origin.x, 'arm overlaps the torso');
  });

  it('re-uses cached stages: changing fills does not redo the cut', () => {
    const p = pipelineFor('mortimer');
    const a = p.cut(settings(), 'front');
    p.builtView(settings({ fill: { ...defaultImportSettings().fill, capDepth: 0.5 } }), 'front');
    const b = p.cut(settings({ fill: { ...defaultImportSettings().fill, capDepth: 0.5 } }), 'front');
    assert.equal(a, b);
  });

  it('applies user seams and paint strokes', () => {
    const p = pipelineFor('mortimer');
    const base = p.cut(settings(), 'front')!;
    const neck = base.seams.find((s) => s.id === 'neck')!;
    // move the neck seam 20px lower: the head grows
    const lower = { ...neck, points: neck.points.map((q) => ({ x: q.x, y: q.y + 20 })) };
    const moved = p.cut(settings({ cut: { front: { seams: base.seams.map((s) => (s.id === 'neck' ? lower : s)) } } }), 'front')!;
    assert.ok(moved.cut!.areas.head! > base.cut!.areas.head! + 1000);
    // paint a blob of torso into the head
    const painted = p.cut(
      settings({ cut: { front: { paint: [{ role: 'torso', radius: 15, points: [{ x: 280, y: 150 }] }] } } }),
      'front'
    )!;
    assert.ok(painted.cut!.areas.head! < base.cut!.areas.head! - 300);
  });
});
