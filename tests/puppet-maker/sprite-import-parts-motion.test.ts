import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ActionChoreographer } from '../../packages/puppet-maker/src/choreographer.ts';
import { NATURAL_GAIT_PRESETS, NaturalGaitSolver, PuppetRig2D } from '../../packages/puppet-maker/src/rig.ts';
import { removeBackground } from '../../packages/puppet-maker/src/spriteImport/background.ts';
import { mirrorId, mirrorPart, resolveParts } from '../../packages/puppet-maker/src/spriteImport/parts.ts';
import { type ImportSettings, SpriteImportPipeline, defaultImportSettings } from '../../packages/puppet-maker/src/spriteImport/pipeline.ts';
import { type RgbaImage, createImage } from '../../packages/puppet-maker/src/spriteImport/raster.ts';

type Rgba = [number, number, number, number];

function fill(img: RgbaImage, test: (x: number, y: number) => boolean, c: Rgba): void {
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (!test(x, y)) continue;
      img.data.set(c, (y * img.width + x) * 4);
    }
  }
}
const circle = (cx: number, cy: number, r: number) => (x: number, y: number) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const rect = (x0: number, y0: number, w: number, h: number) => (x: number, y: number) => x >= x0 && x < x0 + w && y >= y0 && y < y0 + h;

/** Blocky humanoid at (ox, oy): head, torso, hanging arms (armpit gap), two legs. */
function drawHumanoid(img: RgbaImage, ox: number, oy: number): void {
  const skin: Rgba = [230, 180, 150, 255];
  const shirt: Rgba = [60, 90, 200, 255];
  const pants: Rgba = [60, 60, 70, 255];
  fill(img, (x, y) => circle(ox + 100, oy + 45, 30)(x, y), skin);
  fill(img, (x, y) => rect(ox + 92, oy + 70, 16, 20)(x, y), skin);
  fill(img, (x, y) => rect(ox + 60, oy + 85, 80, 105)(x, y), shirt);
  fill(img, (x, y) => rect(ox + 38, oy + 100, 20, 100)(x, y), skin);
  fill(img, (x, y) => rect(ox + 40, oy + 85, 20, 20)(x, y), shirt);
  fill(img, (x, y) => rect(ox + 142, oy + 100, 20, 100)(x, y), skin);
  fill(img, (x, y) => rect(ox + 140, oy + 85, 20, 20)(x, y), shirt);
  fill(img, (x, y) => rect(ox + 62, oy + 180, 35, 110)(x, y), pants);
  fill(img, (x, y) => rect(ox + 103, oy + 180, 35, 110)(x, y), pants);
}

/** A sheet on a flat background: front + back humanoid, optionally two loose extra arms under the front. */
function sheet(extraArms = false): RgbaImage {
  const img = createImage(520, 420);
  fill(img, () => true, [240, 240, 245, 255]);
  drawHumanoid(img, 20, 10);
  drawHumanoid(img, 280, 10);
  if (extraArms) {
    fill(img, rect(30, 330, 18, 70), [200, 120, 120, 255]); // loose extra arm (left)
    fill(img, rect(190, 330, 18, 70), [200, 120, 120, 255]); // loose extra arm (right)
  }
  return img;
}

function settings(patch: Partial<ImportSettings> = {}): ImportSettings {
  return { ...defaultImportSettings(), ...patch };
}

describe('Sprite import — background touch-ups', () => {
  it('erases, restores, lassos and removes whole blobs on top of the automatic result', () => {
    const img = createImage(200, 120);
    fill(img, () => true, [245, 245, 250, 255]);
    fill(img, rect(20, 20, 60, 60), [30, 120, 200, 255]); // art
    fill(img, rect(120, 90, 30, 8), [20, 20, 20, 255]); // caption-like blob
    fill(img, rect(150, 20, 30, 30), [30, 120, 200, 255]); // second blob
    const base = removeBackground(img);
    const a = (m: { data: Uint8Array }, x: number, y: number) => m.data[y * 200 + x]!;
    assert.equal(a(base.mask, 130, 93), 255);

    const edited = removeBackground(img, {
      edits: [
        { type: 'erase', radius: 6, points: [{ x: 50, y: 50 }] },
        { type: 'eraseIsland', point: { x: 131, y: 94 } },
        { type: 'restore', radius: 4, points: [{ x: 100, y: 60 }] },
        { type: 'eraseLasso', polygon: [{ x: 145, y: 15 }, { x: 190, y: 15 }, { x: 190, y: 35 }, { x: 145, y: 35 }] },
      ],
    });
    assert.equal(a(edited.mask, 50, 50), 0, 'brush erase');
    assert.equal(a(edited.mask, 30, 30), 255, 'rest of the art kept');
    assert.equal(a(edited.mask, 130, 93), 0, 'blob removed');
    assert.equal(a(edited.core, 130, 93), 0, 'blob removed from the core too (so layout ignores it)');
    assert.equal(a(edited.mask, 100, 60), 255, 'restored');
    assert.equal(a(edited.mask, 165, 25), 0, 'lasso erase');
    assert.equal(a(edited.mask, 165, 45), 255, 'outside the lasso kept');
    assert.equal(edited.stats.editsApplied, 4);
  });
});

describe('Sprite import — flexible part model', () => {
  it('resolves built-ins, joint segments and custom parts with sensible defaults', () => {
    const parts = resolveParts(
      { custom: [{ id: 'hair_l', kind: 'hair', side: 'l', parent: 'head', label: 'Hair L' } as never] },
      ['neck', 'shoulder_l', 'elbow_l', 'wrist_l', 'hip_r', 'knee_r', 'ankle_r']
    );
    const get = (id: string) => parts.find((p) => p.id === id)!;
    assert.equal(get('forearm_l').parent, 'arm_l');
    assert.equal(get('palm_l').parent, 'forearm_l');
    assert.equal(get('foot_r').parent, 'shin_r');
    assert.equal(get('hair_l').motion.type, 'spring');
    assert.equal(get('hair_l').parent, 'head');
    assert.ok(get('forearm_l').order < get('arm_l').order, 'segments draw under their parent');
    // a wrist cut without an elbow cut hangs the hand on the upper arm
    const noElbow = resolveParts(undefined, ['wrist_r']);
    assert.equal(noElbow.find((p) => p.id === 'palm_r')!.parent, 'arm_r');
  });

  it('mirrors ids and sides', () => {
    assert.equal(mirrorId('arm_l'), 'arm_r');
    assert.equal(mirrorId('hair_r2'), 'hair_l2');
    assert.equal(mirrorId('tail'), 'tail');
    const m = mirrorPart(resolveParts(undefined, ['elbow_l']).find((p) => p.id === 'forearm_l')!);
    assert.equal(m.id, 'forearm_r');
    assert.equal(m.parent, 'arm_r');
    assert.equal(m.motion.type === 'limb' && m.motion.side, 'r');
  });

  it('lassoed custom parts become spring-driven pieces and act as walls for the cut', () => {
    const pipe = new SpriteImportPipeline(sheet());
    const hair = [{ x: 105, y: 20 }, { x: 135, y: 20 }, { x: 135, y: 45 }, { x: 105, y: 45 }];
    const st = settings({
      parts: { front: { custom: [{ id: 'hair_top', kind: 'hair', side: null, parent: 'head', label: 'Hair' } as never] } },
      cut: { front: { paint: [{ role: 'hair_top', polygon: hair }] } },
    });
    const cut = pipe.cut(st, 'front')!;
    assert.ok(cut.cut!.roles.includes('hair_top'));
    // exactly the lassoed pixels (inside the head circle)
    const k = cut.cut!.roles.indexOf('hair_top');
    let n = 0;
    for (let i = 0; i < cut.cut!.regionOf.length; i++) if (cut.cut!.regionOf[i] === k) n++;
    assert.ok(n > 300 && n <= 30 * 25, `hair area ${n}`);

    const rig = pipe.rig(st);
    const node = rig.rig.views.front!.nodes.find((x) => x.id === 'hair_top')!;
    assert.ok(node, 'hair node exported');
    assert.equal(node.parent, 'head');
    assert.equal(node.motion?.type, 'spring');
    assert.ok(!rig.rig.views.back!.nodes.some((x) => x.id === 'hair_top'), 'the back view has its own part list');
  });

  it('smart lasso: "only matching colours" takes just the sampled colours (closing small gaps)', () => {
    const img = sheet();
    // paint a "hair" stripe (dark blue) across the front torso, with a 1px ink line through it
    fill(img, (x, y) => x >= 90 && x < 110 && y >= 110 && y < 180, [30, 40, 70, 255]);
    fill(img, (x, y) => x >= 90 && x < 110 && y === 140, [5, 5, 5, 255]);
    const pipe = new SpriteImportPipeline(img);
    const loop = [{ x: 80, y: 100 }, { x: 125, y: 100 }, { x: 125, y: 190 }, { x: 80, y: 190 }];
    const st = settings({
      parts: { front: { custom: [{ id: 'lock', kind: 'hair', side: null, parent: 'head', label: 'Lock' } as never] } },
      cut: { front: { paint: [{ role: 'lock', polygon: loop, match: { colors: [[30, 40, 70]], tolerance: 30 } }] } },
    });
    const cut = pipe.cut(st, 'front')!.cut!;
    const k = cut.roles.indexOf('lock');
    const at = (x: number, y: number) => cut.regionOf[y * 520 + x];
    assert.equal(at(100, 120), k, 'hair pixel taken');
    assert.equal(at(100, 140), k, 'ink line inside the strand closed');
    assert.notEqual(at(85, 120), k, 'shirt inside the loop left alone');
    let n = 0;
    for (let i = 0; i < cut.regionOf.length; i++) if (cut.regionOf[i] === k) n++;
    assert.ok(n >= 20 * 70 - 40 && n <= 20 * 70 + 200, `lock area ${n}`);
  });

  it('soft-body parts (breasts) overlay the torso, hang from their top edge and export soft motion', () => {
    const pipe = new SpriteImportPipeline(sheet());
    const chest = [{ x: 95, y: 110 }, { x: 120, y: 110 }, { x: 120, y: 130 }, { x: 95, y: 130 }];
    const st = settings({
      parts: { front: { custom: [{ id: 'breast_l', kind: 'breast', side: 'l', parent: 'torso', label: 'Breast L' } as never] } },
      cut: { front: { paint: [{ role: 'breast_l', polygon: chest }] } },
    });
    const view = pipe.builtView(st, 'front')!;
    const breast = view.parts.find((p) => p.role === 'breast_l')!;
    const torso = view.parts.find((p) => p.role === 'torso')!;
    assert.ok(breast.spec.overlay);
    assert.ok(breast.order > torso.order, 'drawn over the torso');
    // the torso keeps the pixels underneath (no hole when it jiggles)
    const tx = 108 - torso.origin.x;
    const ty = 120 - torso.origin.y;
    assert.equal(torso.sprite.data[(ty * torso.sprite.width + tx) * 4 + 3], 255);
    assert.ok(breast.pivot.y < 115, `pivot near the top edge (${breast.pivot.y})`);
    const node = pipe.rig(st).rig.views.front!.nodes.find((n) => n.id === 'breast_l')!;
    assert.equal(node.motion?.type, 'soft');
    assert.ok(Number(node.motion?.amountPx) > 0);
  });

  it('back hair hangs from the head behind the body with a slow spring', () => {
    const parts = resolveParts({ custom: [{ id: 'hair_back', kind: 'hair_back', side: null, parent: 'head', label: 'Back hair' } as never] }, []);
    const hb = parts.find((p) => p.id === 'hair_back')!;
    const torso = parts.find((p) => p.id === 'torso')!;
    assert.ok(hb.order < torso.order);
    assert.equal(hb.parent, 'head');
    assert.equal(hb.motion.type, 'spring');
    assert.ok(hb.motion.type === 'spring' && hb.motion.stiffness < 50);
  });

  it('supports a four-armed character: loose extra arms driven by the arm animation', () => {
    const pipe = new SpriteImportPipeline(sheet(true));
    const layout = pipe.layout(settings());
    const at = (x: number, y: number) => layout.labels[y * 520 + x]!;
    const armA = at(38, 360);
    const armB = at(198, 360);
    assert.ok(armA && armB && armA !== armB);
    const auto = pipe.assignments(settings());
    const st = settings({
      assignments: [
        ...auto.filter((a) => a.islandId !== armA && a.islandId !== armB),
        { islandId: armA, view: 'front', role: 'arm2_l' },
        { islandId: armB, view: 'front', role: 'arm2_r' },
      ],
      parts: {
        front: {
          custom: [
            { id: 'arm2_l', kind: 'extra_arm', side: 'l', parent: 'torso', label: 'Lower arm L' } as never,
            { id: 'arm2_r', kind: 'extra_arm', side: 'r', parent: 'torso', label: 'Lower arm R' } as never,
          ],
        },
      },
    });
    const view = pipe.builtView(st, 'front')!;
    const extra = view.parts.find((p) => p.role === 'arm2_l')!;
    assert.ok(extra && !extra.cut, 'loose extra arm used as-is');
    assert.ok(extra.offset.x > 0, 'auto-assembled toward the body');
    const rig = pipe.rig(st);
    const node = rig.rig.views.front!.nodes.find((x) => x.id === 'arm2_l')!;
    assert.deepEqual(node.motion, { type: 'limb', chain: 'arm', side: 'l', segment: 0, gain: 0.8, mirror: false });
    assert.equal(node.parent, 'torso');
    assert.ok(Array.isArray(node.joints), 'single-sprite extra arm bends at its own elbow');
    // the regular arms are still there
    assert.ok(rig.rig.views.front!.nodes.some((x) => x.id === 'arm_l'));
  });

  it('keeps layer order and motion per view', () => {
    const pipe = new SpriteImportPipeline(sheet());
    const st = settings({
      parts: {
        back: { edits: { arm_l: { order: 4.6 }, arm_r: { order: 4.65 } } },
        front: { edits: { head: { motion: { type: 'rigid' } } } },
      },
    });
    const rig = pipe.rig(st);
    const order = (v: string, id: string) => rig.rig.views[v]!.nodes.find((n) => n.id === id)!.order!;
    assert.ok(order('back', 'arm_l') > order('back', 'torso'), 'arms in front of the body from behind');
    assert.ok(order('front', 'arm_l') < order('front', 'torso'), 'but behind it from the front');
    const motion = (v: string, id: string) => rig.rig.views[v]!.nodes.find((n) => n.id === id)!.motion!.type;
    assert.equal(motion('front', 'head'), 'rigid');
    assert.equal(motion('back', 'head'), 'head');
  });
});

describe('Natural walk & run', () => {
  it('follows human gait curves: loading bend, big swing-knee bend, opposite arm swing', () => {
    const knees = Array.from({ length: 100 }, (_, i) => NaturalGaitSolver.legAngles(i / 100, false).knee);
    const peak = Math.max(...knees);
    const peakAt = knees.indexOf(peak) / 100;
    assert.ok(peak > 55 && peak < 70, `swing knee ${peak}`);
    assert.ok(peakAt > 0.65 && peakAt < 0.8, `swing phase ${peakAt}`);
    assert.ok(NaturalGaitSolver.legAngles(0.13, false).knee > 15, 'loading response');
    assert.ok(NaturalGaitSolver.legAngles(0.4, false).knee < 10, 'nearly straight mid-stance');
    const run = Math.max(...Array.from({ length: 100 }, (_, i) => NaturalGaitSolver.legAngles(i / 100, true).knee));
    assert.ok(run > 95, `run knee ${run}`);

    // right leg forward ⇔ right arm back (arms swing with the opposite leg)
    const f = NaturalGaitSolver.solve(0.9, 'natural');
    assert.ok(f.legR.upperRotDeg < -10, 'right leg swinging forward (facing right)');
    assert.ok(f.armR.upperRotDeg > 5, 'right arm swinging back');
    assert.ok(f.armL.upperRotDeg < -5, 'left arm forward');
    assert.equal(f.grounded, true);
    // legless figures (skirts) still get a walking bob: two bumps per stride
    const bobs = Array.from({ length: 40 }, (_, i) => NaturalGaitSolver.solve(i / 40, 'natural').bob01!);
    assert.ok(Math.max(...bobs) > 0.95 && Math.min(...bobs) < 0.05);
    // facing left mirrors everything
    const l = NaturalGaitSolver.solve(0.9, 'natural', NATURAL_GAIT_PRESETS.natural, null, null, -1);
    assert.ok(Math.abs(l.legR.upperRotDeg + f.legR.upperRotDeg) < 1e-9);
    assert.ok(Math.abs(l.torsoRotDeg + f.torsoRotDeg) < 1e-9);
  });

  it('plays through the choreographer without the waddle (no hop, no squash)', () => {
    const pipe = new SpriteImportPipeline(sheet());
    const puppet = pipe.rig(settings()).puppet;
    const presets = ActionChoreographer.getPresetSequences();
    const walk = presets.find((p) => p.id === 'walk_natural')!;
    const frames = ActionChoreographer.sampleSequence(puppet, walk, 30);
    assert.ok(frames.every((fr) => fr.pose.jumpHeight === 0 && fr.pose.rootScale.y === 1));
    assert.ok(frames.every((fr) => fr.pose.gait.grounded));
    assert.ok(frames.some((fr) => fr.pose.gait.legL.midRotDeg > 45), 'knees bend');
    const waddle = ActionChoreographer.sampleSequence(puppet, presets.find((p) => p.id === 'walk_loop')!, 30);
    assert.ok(waddle.some((fr) => fr.pose.jumpHeight > 1), 'the classic waddle still hops');

    const rig = new PuppetRig2D(puppet);
    rig.gaitStyle = 'run';
    rig.setState('Walk');
    let maxKnee = 0;
    for (let i = 0; i < 30; i++) maxKnee = Math.max(maxKnee, rig.update(1 / 30).gait.legR.midRotDeg);
    assert.ok(maxKnee > 90, `run knee ${maxKnee}`);
  });
});
