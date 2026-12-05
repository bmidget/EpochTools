import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GAIT_TABLE_SIZE, NATURAL_GAIT_PRESETS, NaturalGaitSolver } from '../../packages/puppet-maker/src/rig.ts';
import { type PartSpec, mirrorPart, resolveParts } from '../../packages/puppet-maker/src/spriteImport/parts.ts';
import { type ImportSettings, SpriteImportPipeline, defaultImportSettings } from '../../packages/puppet-maker/src/spriteImport/pipeline.ts';
import { type RgbaImage, createImage } from '../../packages/puppet-maker/src/spriteImport/raster.ts';

// The UI modules are plain browser ES modules (no DOM access at load time), loaded untyped.
const ui = (f: string): Promise<any> => import(new URL(`../../packages/puppet-maker/ui/${f}`, import.meta.url).href);
const { GAIT_PATTERNS, PLAN_RECIPES, ADDON_RECIPES, CUT_HINTS, creatureDiagram, gaitPhases } = await ui('bodyplans.js');
const { flapAngle, limbCutAxes, limbPoseFor, phaseSign, sampleGaitTable } = await ui('renderer.js');
const { ART_GUIDES, exampleLayout, idealSheetSvg, sheetCheck, templateSvg } = await ui('artguide.js');

type Rgba = [number, number, number, number];
const INK: Rgba = [25, 20, 15, 255];

function fillRect(img: RgbaImage, x0: number, y0: number, w: number, h: number, c: Rgba): void {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) img.data.set(c, (y * img.width + x) * 4);
}
/** A flat-coloured box with a 3 px dark outline, like cartoon art. */
function box(img: RgbaImage, x0: number, y0: number, w: number, h: number, c: Rgba): void {
  fillRect(img, x0, y0, w, h, INK);
  fillRect(img, x0 + 3, y0 + 3, w - 6, h - 6, c);
}

/**
 * Side view of a blocky four-legged animal: far legs (darker) behind the body,
 * body, head touching the body's front, near legs drawn over the body's belly.
 */
function quadrupedSheet(): RgbaImage {
  const img = createImage(520, 360);
  fillRect(img, 0, 0, 520, 360, [244, 244, 248, 255]);
  const fur: Rgba = [190, 135, 85, 255];
  const far: Rgba = [140, 95, 55, 255];
  box(img, 160, 175, 26, 125, far); // hind far
  box(img, 300, 175, 26, 125, far); // front far
  box(img, 100, 100, 281, 81, fur); // body
  box(img, 380, 50, 70, 71, fur); // head
  box(img, 118, 170, 34, 135, fur); // hind near
  box(img, 334, 170, 34, 135, fur); // front near
  return img;
}

const limb = (side: 'l' | 'r', phase: number, bendDir: 1 | -1) => ({
  type: 'limb' as const, chain: 'leg' as const, side, segment: 0 as const, gain: 0.7, mirror: false, phase, bendDir, footLock: 0.3,
});

function quadSettings(withFarLassos = true, overlapLasso = false): ImportSettings {
  const custom: PartSpec[] = [
    { id: 'front_leg_r', kind: 'leg', side: 'r', parent: 'torso', label: 'Front leg (near)', order: 4.2, motion: limb('r', 0.25, 1), builtin: false },
    { id: 'hind_leg_r', kind: 'leg', side: 'r', parent: 'torso', label: 'Hind leg (near)', order: 4.15, motion: limb('r', 0, -1), builtin: false },
    { id: 'front_leg_l', kind: 'leg', side: 'l', parent: 'torso', label: 'Front leg (far)', order: 1.25, motion: limb('l', 0.75, 1), builtin: false },
    { id: 'hind_leg_l', kind: 'leg', side: 'l', parent: 'torso', label: 'Hind leg (far)', order: 1.2, motion: limb('l', 0.5, -1), builtin: false },
  ];
  const cut = (id: string, a: [number, number], b: [number, number], hint: [number, number]) => ({
    id, points: [{ x: a[0], y: a[1] }, { x: b[0], y: b[1] }], extendStart: true, extendEnd: true, snapEnds: true,
    parent: 'torso', child: id === 'cut_head' ? 'head' : id.slice(4), childHint: { x: hint[0], y: hint[1] },
  });
  const lasso = (role: string, x0: number, x1: number) => ({
    role, polygon: [{ x: x0, y: 183 }, { x: x1, y: 183 }, { x: x1, y: 302 }, { x: x0, y: 302 }],
  });
  return {
    ...defaultImportSettings(),
    plan: 'quadruped',
    parts: { front: { custom } },
    cut: {
      front: {
        seams: [
          cut('cut_head', [381, 97], [381, 123], [420, 80]),
          cut('cut_front_leg_r', [328, 186], [374, 186], [350, 260]),
          cut('cut_hind_leg_r', [112, 186], [158, 186], [135, 260]),
        ],
        paint: withFarLassos
          ? [lasso('front_leg_l', 302, 328), lasso('hind_leg_l', overlapLasso ? 140 : 156, 190)]
          : [],
      },
    },
    output: { ...defaultImportSettings().output, backView: 'mirror' },
  };
}

describe('Sprite import — body plans (animals, spiders, insects, birds)', () => {
  it('non-humanoid plans start from a body and a head, humanoids keep the six built-ins', () => {
    const human = resolveParts(undefined, [], []).map((p) => p.id).sort();
    assert.deepEqual(human, ['arm_l', 'arm_r', 'head', 'leg_l', 'leg_r', 'torso']);
    const quad = resolveParts({ custom: [{ id: 'tail', kind: 'tail', side: null, parent: 'torso' } as PartSpec] }, [], [], 'quadruped');
    assert.deepEqual(quad.map((p) => p.id).sort(), ['head', 'tail', 'torso']);
    // an island explicitly assigned as an arm still works (built-in spec, not an accessory)
    const withArm = resolveParts(undefined, [], ['arm_l'], 'spider');
    assert.equal(withArm.find((p) => p.id === 'arm_l')?.motion.type, 'limb');
  });

  it('wings flap and mirror, limbs carry their gait phase through mirroring', () => {
    const wing = resolveParts({ custom: [{ id: 'wing_l', kind: 'wing', side: 'l', parent: 'torso' } as PartSpec] }, [], []).find((p) => p.id === 'wing_l')!;
    assert.equal(wing.motion.type, 'flap');
    assert.equal(wing.order < 4, true, 'wings are drawn behind the body');
    assert.equal(wing.motion.type === 'flap' && wing.motion.mirror, true, 'the left wing beats the mirrored way');
    const right = mirrorPart(wing);
    assert.equal(right.id, 'wing_r');
    assert.equal(right.motion.type === 'flap' && right.motion.mirror, false);
    const leg: PartSpec = { id: 'hind_leg_l', kind: 'leg', side: 'l', parent: 'torso', label: 'Hind leg L', order: 1.2, motion: limb('l', 0.5, -1), builtin: false };
    const m = mirrorPart(leg).motion;
    assert.equal(m.type === 'limb' && m.phase, 0.5);
    assert.equal(m.type === 'limb' && m.bendDir, -1);
  });

  it('cuts a four-legged animal with custom cuts and lassos — no humanoid guessing', () => {
    const p = new SpriteImportPipeline(quadrupedSheet());
    const st = p.cut(quadSettings(), 'front')!;
    assert.ok(st.cut);
    const a = st.cut.areas;
    for (const r of ['torso', 'head', 'front_leg_r', 'hind_leg_r', 'front_leg_l', 'hind_leg_l']) assert.ok((a[r] ?? 0) > 500, `${r} has pixels (${a[r]})`);
    assert.ok(!st.parts.some((x) => x.id === 'arm_l' || x.id === 'leg_l'), 'no humanoid limbs');
    assert.ok(!st.warnings.some((w) => /armpit|between the legs|shoulder/i.test(w)), st.warnings.join(' | '));
    // the near legs are their own pieces below the cut (a 34 × 120 px leg minus its outline)
    assert.ok(a.front_leg_r! > 3000 && a.front_leg_r! < 4600, `front leg ${a.front_leg_r}`);
    // the head is the piece beyond the neck cut
    assert.ok(a.head! > 3500, `head ${a.head}`);

    // without any cuts the whole animal is one body (no automatic humanoid seams)
    const bare = p.cut({ ...quadSettings(false), cut: {} }, 'front')!;
    assert.deepEqual(bare.seams, []);
    assert.deepEqual(Object.keys(bare.cut!.areas), ['torso']);
  });

  it('a lasso that overlaps a neighbour does not swallow it', () => {
    const p = new SpriteImportPipeline(quadrupedSheet());
    const clean = p.cut(quadSettings(true, false), 'front')!.cut!.areas;
    const sloppy = p.cut(quadSettings(true, true), 'front')!.cut!.areas;
    // the hind-far loop now reaches 12 columns into the near hind leg: exactly what the loop
    // covers changes hands, the rest of the near leg (its own flood) is kept
    const looped = 12 * 119;
    assert.ok(sloppy.hind_leg_r! >= clean.hind_leg_r! - looped - 150, `near leg kept ${sloppy.hind_leg_r} of ${clean.hind_leg_r}`);
    assert.ok(sloppy.hind_leg_r! > 2000);
  });

  it('builds an animal rig: soles and bending joints on every leg, gait phases exported', () => {
    const p = new SpriteImportPipeline(quadrupedSheet());
    const s = quadSettings();
    const front = p.builtView(s, 'front')!;
    for (const id of ['front_leg_r', 'hind_leg_r', 'front_leg_l', 'hind_leg_l']) {
      const part = front.parts.find((x) => x.role === id)!;
      assert.ok(part, id);
      assert.ok(part.sole, `${id} stands on the ground`);
      assert.ok(part.joints, `${id} bends at its knee`);
    }
    const torso = front.parts.find((x) => x.role === 'torso')!;
    assert.equal(torso.sole, null);
    const { rig, puppet } = p.rig(s);
    const nodes = rig.views.front!.nodes as unknown as Array<Record<string, unknown> & { id: string; motion?: Record<string, unknown> }>;
    const hind = nodes.find((n) => n.id === 'hind_leg_r')!;
    assert.equal(hind.parent, 'torso');
    assert.equal(hind.motion?.phase, 0);
    assert.equal(hind.motion?.bendDir, -1);
    assert.equal(hind.motion?.footLock, 0.3);
    assert.ok(Array.isArray(hind.sole));
    assert.equal(nodes.find((n) => n.id === 'front_leg_l')!.motion?.phase, 0.75);
    // a long animal's footprint is wider than it is tall
    assert.ok(puppet.size.footprint > puppet.size.height, `${puppet.size.footprint} vs ${puppet.size.height}`);
  });

  it('the walk carries a gait table so any number of legs can step in turn', () => {
    const f = NaturalGaitSolver.solve(0.3, 'natural', NATURAL_GAIT_PRESETS.natural);
    assert.equal(f.legTable!.length, GAIT_TABLE_SIZE);
    assert.equal(f.armTable!.length, GAIT_TABLE_SIZE);
    const close = (a: number, b: number) => Math.abs(a - b) < 0.02;
    assert.ok(close(f.legTable![0]!.upperRotDeg, f.legR.upperRotDeg), 'entry 0 = right leg');
    assert.ok(close(f.legTable![GAIT_TABLE_SIZE / 2]!.midRotDeg, f.legL.midRotDeg), 'entry N/2 = left leg');
    // the renderer interpolates between entries
    const mid = sampleGaitTable(f.legTable, 1 / 32);
    const lo = f.legTable![0]!.upperRotDeg;
    const hi = f.legTable![1]!.upperRotDeg;
    assert.ok(close(mid.upperRotDeg, (lo + hi) / 2));
  });

  it('limb drivers: phase picks the stride position, bend direction flips the knee, foot lock', () => {
    const f = NaturalGaitSolver.solve(0.1, 'natural', NATURAL_GAIT_PRESETS.natural);
    const frame = { t: 0.5, pose: { state: 'Walk', gait: f, parts: {} } };
    const node = (motion: Record<string, unknown>) => ({ id: 'x', motion: { type: 'limb', chain: 'leg', side: 'r', segment: 0, gain: 1, ...motion } });
    const right = limbPoseFor(node({}), frame);
    assert.ok(Math.abs(right.upperRotDeg - f.legR.upperRotDeg) < 1e-9, 'no phase = classic right leg');
    const half = limbPoseFor(node({ phase: 0.5 }), frame);
    assert.ok(Math.abs(half.midRotDeg - f.legL.midRotDeg) < 0.02, 'phase 0.5 = the left leg');
    const back = limbPoseFor(node({ bendDir: -1 }), frame);
    assert.ok(Math.abs(back.midRotDeg + right.midRotDeg) < 1e-9, 'reversed knee');
    // the end segment keeps the same ground angle with a reversed knee
    const world = (p: { upperRotDeg: number; midRotDeg: number; endRotDeg: number }) => p.upperRotDeg + p.midRotDeg + p.endRotDeg;
    assert.ok(Math.abs(world(back) - world(right)) < 1e-9);
    const loose = limbPoseFor(node({ footLock: 0 }), frame);
    assert.ok(Object.is(loose.endRotDeg + 0, 0), 'a hoof simply follows the shin');
    // outside the walk: phase near 0 swings with the right leg, near 0.5 with the left
    assert.equal(phaseSign(0.1), 1);
    assert.equal(phaseSign(0.55), -1);
  });

  it('wings beat harder when jumping, mirrored wings beat the other way', () => {
    const m = { type: 'flap', amplitude: 30, speed: 2, restAngle: 0, phase: 0, mirror: false };
    const t = 0.125; // quarter beat: full swing
    assert.ok(Math.abs(flapAngle(m, t, 1) + 30) < 1e-9);
    assert.ok(Math.abs(flapAngle({ ...m, mirror: true }, t, 1) - 30) < 1e-9);
    assert.ok(Math.abs(flapAngle(m, t, 0.35)) < Math.abs(flapAngle(m, t, 1)));
  });

  it('bent single-sprite limbs are cut along the joint bisector, straight ones along rows', () => {
    assert.equal(limbCutAxes({ x: 10, y: 0 }, { x: 10, y: 50 }, { x: 11, y: 90 }), null, 'hanging leg: row cuts');
    const spider = limbCutAxes({ x: 100, y: 60 }, { x: 50, y: 20 }, { x: 40, y: 110 });
    assert.ok(spider);
    // the lower segment (knee → foot) lies past the knee cut, the upper segment before it
    const past = (p: { x: number; y: number }) => (p.x - 50) * spider.n0.x + (p.y - 20) * spider.n0.y;
    assert.ok(past({ x: 45, y: 65 }) > 0);
    assert.ok(past({ x: 75, y: 40 }) < 0);
  });

  it('gait patterns: a 4-beat walk, trot pairs and insect tripods', () => {
    // side view facing right: front legs have the larger x
    const quad = [
      { id: 'hind_r', side: 'r', x: 130, y: 180 }, { id: 'front_r', side: 'r', x: 350, y: 180 },
      { id: 'hind_l', side: 'l', x: 170, y: 178 }, { id: 'front_l', side: 'l', x: 310, y: 178 },
    ];
    assert.deepEqual(gaitPhases(quad, 'wave'), { hind_r: 0, front_r: 0.25, hind_l: 0.5, front_l: 0.75 });
    const trot = gaitPhases(quad, 'alternate');
    assert.equal(trot.front_r, trot.hind_l);
    assert.equal(trot.hind_r, trot.front_l);
    assert.notEqual(trot.front_r, trot.hind_r);
    // front view insect (legs above one another): tripods L1 R2 L3 / R1 L2 R3
    const bug = [1, 2, 3].flatMap((i) => [
      { id: `l${i}`, side: 'l', x: 40, y: 100 + i * 20 }, { id: `r${i}`, side: 'r', x: 160, y: 100 + i * 20 },
    ]);
    const tri = gaitPhases(bug, 'alternate');
    assert.equal(tri.l1, tri.r2);
    assert.equal(tri.r2, tri.l3);
    assert.equal(tri.r1, tri.l2);
    assert.notEqual(tri.l1, tri.r1);
    assert.ok(Object.keys(GAIT_PATTERNS).length >= 4);
  });

  it('recipes and diagrams exist for every plan and add-on', () => {
    for (const [id, r] of Object.entries({ ...PLAN_RECIPES, ...ADDON_RECIPES }) as Array<[string, { parts: Array<{ id: string }>; steps: Array<{ type: string; part?: string }>; kind: string }]>) {
      assert.ok(r.steps.length >= 2, id);
      assert.match(creatureDiagram(r.kind, () => [200, 100, 50]), /^<svg/, id);
      for (const st of r.steps) {
        if (st.type !== 'cut') continue;
        const known = r.parts.some((p) => p.id === st.part) || st.part === 'head';
        assert.ok(known, `${id}: step part ${st.part} is created by the recipe`);
        assert.ok(CUT_HINTS[r.kind]?.[st.part!], `${id}: diagram shows where to cut ${st.part}`);
      }
    }
    const spiderLegs = PLAN_RECIPES.spider.parts.filter((p: { kind: string }) => p.kind === 'leg');
    assert.equal(spiderLegs.length, 8);
    assert.equal(PLAN_RECIPES.insect.parts.filter((p: { kind: string }) => p.kind === 'leg').length, 6);
  });
});

describe('Artist guide', () => {
  it('has an annotated ideal sheet, a template and an example for every plan', () => {
    for (const plan of Object.keys(ART_GUIDES)) {
      const svg = idealSheetSvg(plan);
      assert.match(svg, /^<svg/);
      const g = ART_GUIDES[plan];
      for (const c of g.callouts) assert.ok(svg.includes(`>${c.n}</text>`), `${plan}: callout ${c.n} drawn`);
      const t = templateSvg(plan);
      assert.ok(t.width >= 1600 && t.height >= 1000);
      assert.match(t.svg, /GUIDE LAYER/);
      assert.match(t.svg, /ground line/);
      // the example puts every figure fully inside the sheet
      const lay = exampleLayout(plan);
      for (const f of lay.figs) {
        assert.ok(f.x >= 0 && f.y >= 0 && f.x + f.w <= lay.W && f.y + f.h <= lay.H, `${plan}: figure inside`);
      }
    }
  });

  it('checks a loaded sheet against the ideal', () => {
    const good = sheetCheck({ plan: 'humanoid', bgMode: 'alpha', figureHeight: 900, views: { front: true, back: true }, captions: 0, warnings: [] });
    assert.ok(good.every((c: { level: string }) => c.level === 'ok'));
    const poor = sheetCheck({ plan: 'humanoid', bgMode: 'checker', figureHeight: 300, views: { front: true, back: false }, touchesEdge: true, warnings: ['No gap between the legs'] });
    assert.ok(poor.some((c: { level: string }) => c.level === 'bad'), 'tiny figure');
    assert.ok(poor.filter((c: { level: string }) => c.level === 'warn').length >= 3);
    // one view is fine for an animal (the other side is mirrored)
    const animal = sheetCheck({ plan: 'quadruped', bgMode: 'solid', figureHeight: 700, views: { front: true, back: false } });
    assert.ok(animal.every((c: { level: string }) => c.level === 'ok'));
  });
});
