import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { AnimationClip, PuppetRigNodeData } from '../../shared/src/schemas.ts';
import {
  AUTO_DEPTH,
  lerpPose,
  lerpPoseStaggered,
  reachAnchor,
  reachTargets,
  resolveDepth,
  resolveStops,
  restPose,
  sampleClip,
  screenDepths,
  validateClip,
} from '../../packages/puppet-maker/src/engine/clips.ts';
import { type LayerNode, movedDepthOf, sortForDraw } from '../../packages/puppet-maker/src/engine/layers.ts';
import { blendTarget, solveReach } from '../../packages/puppet-maker/src/engine/reach.ts';

/**
 * Limb depth (arms in front of / behind the body), reach targets (hands that land on a prop) and
 * overlapping action — docs/puppets/animation-clips.md#limb-depth, #reach-targets, #overlap.
 */

const clip = (over: Partial<AnimationClip> = {}): AnimationClip => ({
  id: 'test',
  name: 'Test',
  category: 'interact',
  loop: false,
  stops: [
    { move: 0, hold: 0.5, pose: { arm_r: [0, 0, 0] } },
    { move: 1, hold: 1, ease: 'linear', pose: { arm_r: [60, 20, 0], depth: { arm_l: 'face' }, reach: { arm_r: [0.1, 0, 1] } } },
    { move: 1, hold: 0, ease: 'linear', pose: { arm_r: [0, 0, 0], depth: { arm_l: 'auto' }, reach: { arm_r: [0.1, 0, 0] } } },
  ],
  ...over,
});

describe('Limb depth — in front of / behind the body', () => {
  it('auto: an arm raised or bent forward is in front of the chest, one swung back is behind', () => {
    const p = restPose();
    assert.deepEqual(resolveDepth(p), { arm_l: 'rig', arm_r: 'rig', leg_l: 'rig', leg_r: 'rig' });
    p.arm_r = [AUTO_DEPTH.armForward, 0, 0];
    p.arm_l = [0, AUTO_DEPTH.elbowForward, 0];
    p.leg_r = [AUTO_DEPTH.legForward, 0, 0];
    p.leg_l = [AUTO_DEPTH.legBack, 0, 0];
    assert.deepEqual(resolveDepth(p), { arm_l: 'front', arm_r: 'front', leg_l: 'back', leg_r: 'front' });
    p.arm_r = [-30, 60, 0];
    assert.equal(resolveDepth(p).arm_r, 'back', 'swung back wins over a bent elbow');
    p.depth.arm_r = 'rig';
    assert.equal(resolveDepth(p).arm_r, 'rig', 'explicit depth overrides auto');
  });

  it('the back view flips it: what is in front of the chest is hidden by the back', () => {
    const p = restPose();
    p.depth = { arm_l: 'front', arm_r: 'face', leg_l: 'back', leg_r: 'rig' };
    assert.deepEqual(screenDepths(p, 'front'), { arm_l: 'front', arm_r: 'face', leg_l: 'back', leg_r: 'rig' });
    assert.deepEqual(screenDepths(p, 'back'), { arm_l: 'back', arm_r: 'back', leg_l: 'front', leg_r: 'rig' });
  });

  it('a stop’s depth applies from the start of the move into it and carries forward (clip default first)', () => {
    const c = clip({ depth: { leg_l: 'back' } });
    const stops = resolveStops(c);
    assert.equal(stops[0]!.depth.leg_l, 'back', 'clip default');
    assert.equal(stops[2]!.depth.leg_l, 'back', 'carried');
    assert.equal(sampleClip(c, 0.4).pose.depth.arm_l, 'auto', 'holding stop 1');
    assert.equal(sampleClip(c, 0.6).pose.depth.arm_l, 'face', 'moving into stop 2');
    assert.equal(sampleClip(c, 2.0).pose.depth.arm_l, 'face', 'holding stop 2');
    assert.equal(sampleClip(c, 2.6).pose.depth.arm_l, 'auto', 'moving into stop 3');
    const bad = clip({ depth: { arm_l: 'sideways' as never } });
    bad.stops[1]!.pose.depth = { tail: 'front' } as never;
    assert.equal(validateClip(bad).filter((e) => /depth/.test(e)).length, 2);
  });
});

describe('Limb depth — draw order', () => {
  const limb = (chain: string, side: string, segment: number) => ({ type: 'limb', chain, side, segment });
  const n = (id: string, order: number, motion?: object, extra: Partial<LayerNode> = {}): LayerNode => ({ id, parent: 'torso', x: 0, y: 0, order, sprite: id, motion, ...extra }) as LayerNode;
  const BODY = [
    n('leg_l', 1.2, limb('leg', 'l', 0)),
    n('shin_l', 1.1, limb('leg', 'l', 1)),
    n('leg_r', 1.25, limb('leg', 'r', 0)),
    n('arm_l', 2.2, limb('arm', 'l', 0)),
    n('forearm_l', 2.1, limb('arm', 'l', 1)),
    n('palm_l', 2.0, limb('arm', 'l', 2)),
    n('arm_r', 2.25, limb('arm', 'r', 0)),
    n('forearm_r', 2.15, limb('arm', 'r', 1)),
    n('torso', 4, { type: 'body' }),
    n('head', 5, { type: 'head' }),
    n('sleeve_l', 2.1, undefined, { bone: 'forearm_l', garment: 'shirt', slotRank: 3 }),
  ];
  const ids = (depth: Record<string, string>) => sortForDraw(BODY, { depth: depth as never }).map((x) => x.id);

  it('in front: forearm, hand and their clothes come over the torso (under the head); the shoulder stays tucked', () => {
    const order = ids({ arm_l: 'front' });
    const at = (id: string) => order.indexOf(id);
    assert.ok(at('forearm_l') > at('torso') && at('palm_l') > at('torso') && at('sleeve_l') > at('torso'));
    assert.ok(at('forearm_l') < at('head'));
    assert.ok(at('arm_l') < at('torso'), 'upper arm keeps its rig place');
    assert.ok(at('sleeve_l') > at('forearm_l'), 'clothes still over skin');
    assert.deepEqual(ids({ arm_l: 'rig' }), sortForDraw(BODY).map((x) => x.id), 'rig = unchanged');
  });

  it('face goes over the head; back goes under everything; a leg in front stays under the torso', () => {
    const face = ids({ arm_r: 'face' });
    assert.equal(face[face.length - 1], 'forearm_r');
    const back = ids({ arm_r: 'back' });
    assert.equal(back[0], 'forearm_r');
    const leg = ids({ leg_l: 'front' });
    assert.ok(leg.indexOf('leg_l') > leg.indexOf('arm_r') && leg.indexOf('leg_l') < leg.indexOf('torso'), leg.join(','));
  });

  it('a single-sprite arm (no forearm segment) moves as a whole', () => {
    const single = [n('arm_r', 45, limb('arm', 'r', 0)), n('torso', 80, { type: 'body' }), n('head', 100, { type: 'head' })];
    assert.deepEqual(sortForDraw(single, { depth: { arm_r: 'front' } }).map((x) => x.id), ['torso', 'arm_r', 'head']);
    assert.equal(movedDepthOf(single[0]!, single, { depth: { arm_r: 'front' } }), 'front');
    assert.equal(movedDepthOf(BODY[3]!, BODY, { depth: { arm_l: 'front' } }), null, 'segmented: the upper arm stays');
    assert.equal(movedDepthOf(BODY[10]!, BODY, { depth: { arm_l: 'front' } }), 'front', 'a garment follows its bone');
  });
});

describe('Reach targets — hands that land on the prop', () => {
  /** Forward kinematics of a 2-bone chain with canvas rotations (y-up world). */
  const fk = (S: { x: number; y: number }, l1: number, l2: number, a1: number, a2: number) => {
    const r1 = (-a1 * Math.PI) / 180;
    const r2 = (-(a1 + a2) * Math.PI) / 180;
    const E = { x: S.x + l1 * Math.cos(r1), y: S.y + l1 * Math.sin(r1) };
    return { shoulder: S, elbow: E, grip: { x: E.x + l2 * Math.cos(r2), y: E.y + l2 * Math.sin(r2) } };
  };

  it('two-bone IK puts the grip on a reachable target and keeps the bend direction', () => {
    const S = { x: 0, y: 300 };
    for (const bend of [20, -35]) {
      const chain = fk(S, 80, 60, 80, bend); // hanging down-ish, elbow bent one way
      const target = { x: 70, y: 220 };
      const sol = solveReach(chain, target);
      assert.ok(sol.reached);
      const after = fk(S, 80, 60, 80 + sol.dUpper, bend + sol.dMid);
      assert.ok(Math.hypot(after.grip.x - target.x, after.grip.y - target.y) < 1e-6, JSON.stringify(after.grip));
      assert.equal(Math.sign(bend + sol.dMid), Math.sign(bend), 'the elbow keeps bending the same way');
    }
  });

  it('an unreachable target: the arm points straight at it', () => {
    const S = { x: 0, y: 0 };
    const chain = fk(S, 80, 60, 90, 30);
    const sol = solveReach(chain, { x: 400, y: 0 });
    assert.equal(sol.reached, false);
    const after = fk(S, 80, 60, 90 + sol.dUpper, 30 + sol.dMid);
    assert.ok(Math.abs(after.grip.y) < 0.5 && Math.abs(after.grip.x - 140) < 0.5, JSON.stringify(after.grip));
    assert.deepEqual(blendTarget({ x: 0, y: 0 }, { x: 10, y: 20 }, 0.5), { x: 5, y: 10 });
  });

  it('targets: from the prop handle (following it as the prop opens), the ground, or the head', () => {
    const c = { propAt: [0.1, 0] as [number, number], requires: { prop: 'chest' } };
    const ctx = { prop: { handle: [0, 0.56] as [number, number], handleOpen: [-0.02, 0.81] as [number, number] }, worldHeight: 2, rigHeight: 500, facing: 1 as const };
    // 250 rig px per unit
    assert.deepEqual(reachAnchor(c, ctx), { x: 50, y: 140 });
    const open = reachAnchor(c, ctx, 1);
    assert.ok(Math.abs(open.x - 45) < 1e-9 && Math.abs(open.y - 202.5) < 1e-9);
    assert.deepEqual(reachAnchor(c, { ...ctx, facing: -1 }), { x: -50, y: 140 }, 'left-facing art: mirrored');
    const p = restPose();
    p.reach.arm_r = [0.2, 0, 1];
    p.reach.arm_l = [0, 0, 0];
    const t = reachTargets(p, c, ctx);
    assert.deepEqual(Object.keys(t), ['arm_r'], 'weight 0 = no target');
    assert.deepEqual(t.arm_r, { x: 100, y: 140, w: 1 });
    assert.deepEqual(reachTargets(p, {}, ctx).arm_r, { x: 50, y: 0, w: 1 }, 'no prop: from the ground under the character');
    assert.deepEqual(reachTargets(p, { reachAnchor: 'head' }, ctx).arm_r, { x: 50, y: 0, w: 1, rel: 'head' });
  });

  it('reach weights and targets are tweened like any channel', () => {
    const c = clip();
    const mid = sampleClip(c, 1.0).pose; // halfway into stop 2 (linear)
    assert.ok(Math.abs(mid.reach.arm_r[2] - 0.5) < 1e-9);
    assert.ok(Math.abs(sampleClip(c, 2.0).pose.reach.arm_r[2] - 1) < 1e-9);
    assert.ok(Math.abs(sampleClip(c, 3.0).pose.reach.arm_r[2] - 0.5) < 1e-9);
    const bad = clip();
    bad.stops[1]!.pose.reach = { arm_r: [0, 0, 2] };
    assert.ok(validateClip(bad).some((e) => /reach/.test(e)));
  });
});

describe('Overlapping action', () => {
  it('the hand trails the shoulder during a move, and everything lands on the stop', () => {
    const a = restPose();
    const b = restPose();
    b.arm_r = [90, 60, 30];
    b.torso = 20;
    b.head = 20;
    const mid = lerpPoseStaggered(a, b, 0.5, 'linear', 0.2);
    assert.ok(mid.arm_r[0] / 90 > mid.arm_r[1] / 60 && mid.arm_r[1] / 60 > mid.arm_r[2] / 30, JSON.stringify(mid.arm_r));
    assert.ok(mid.torso / 20 > mid.head / 20, 'head trails the torso');
    assert.deepEqual(lerpPoseStaggered(a, b, 1, 'linear', 0.2).arm_r, [90, 60, 30]);
    assert.deepEqual(lerpPoseStaggered(a, b, 0.5, 'linear', 0), lerpPose(a, b, 0.5), 'overlap 0 = plain tween');
    const c = clip({ overlap: 0.2 });
    assert.deepEqual(sampleClip(c, 1.5).pose.arm_r, [60, 20, 0], 'stops are exact');
    assert.ok(validateClip({ ...c, overlap: 0.8 }).some((e) => /overlap/.test(e)));
  });
});

describe('Shipped interaction clips use depth & reach', () => {
  it('the chest and door clips put hands on the handle; the chest sits between the body and the hands', () => {
    const clips = JSON.parse(fs.readFileSync(path.resolve('data/master/Sprites/Animations/clips.json'), 'utf8')).clips as AnimationClip[];
    const props = JSON.parse(fs.readFileSync(path.resolve('data/master/Sprites/Props/props.json'), 'utf8')).props as Array<{ kind: string; layer: string; handle: number[]; handleOpen?: number[] }>;
    for (const id of ['open_chest', 'open_door', 'pick_up']) {
      const c = clips.find((x) => x.id === id)!;
      assert.ok(resolveStops(c).some((p) => p.reach.arm_r[2] === 1), `${id} reaches with the right hand`);
      assert.deepEqual(validateClip(c), []);
    }
    assert.ok(resolveStops(clips.find((x) => x.id === 'open_chest')!).some((p) => p.reach.arm_l[2] === 1 && p.reach.arm_r[2] === 1), 'both hands on the lid');
    assert.equal(props.find((p) => p.kind === 'chest')!.layer, 'between');
    for (const p of props) assert.equal(p.handleOpen?.length, 2, `${p.kind} handle moves as it opens`);
    assert.ok(clips.every((c) => (c.overlap ?? 0) > 0), 'every shipped clip has overlapping action');
  });
});

// keep the type import used (node data shape)
export type _Node = PuppetRigNodeData;
