import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadPuppetAssets } from '../../shared/src/puppetAssets.ts';
import { DataRepository } from '../../shared/src/repository.ts';
import type { AnimationClip } from '../../shared/src/schemas.ts';
import { ActionChoreographer } from '../../packages/puppet-maker/src/choreographer.ts';
import { coverageReport, resolveSlot, validateAnimationSet } from '../../packages/puppet-maker/src/engine/animationSet.ts';
import {
  applyClipToPose,
  clipTiming,
  ease,
  legacyActionToClip,
  markersBetween,
  poseToScreen,
  resolveStops,
  sampleClip,
  solveTwoBone,
  validateClip,
} from '../../packages/puppet-maker/src/engine/clips.ts';
import { PuppetRig2D } from '../../packages/puppet-maker/src/rig.ts';

/** Pose-to-pose clips (stops & holds), the shipped clip library and the ideal animation set. */

const clip = (over: Partial<AnimationClip> = {}): AnimationClip => ({
  id: 'test',
  name: 'Test',
  category: 'emote',
  loop: false,
  stops: [
    { move: 0, hold: 0.5, pose: { arm_r: [0, 0, 0] } },
    { move: 1, hold: 1, ease: 'linear', pose: { arm_r: [90, 20, 0], face: 'happy' } },
    { move: 0.5, hold: 0, ease: 'linear', pose: { torso: 10 } },
  ],
  ...over,
});

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

describe('Clips — stops & holds', () => {
  it('lays out move + hold per stop; loops wrap back with stop 1’s move', () => {
    const t = clipTiming(clip());
    assert.deepEqual(t.arrive, [0, 1.5, 3]);
    assert.deepEqual(t.leave, [0.5, 2.5, 3]);
    assert.equal(t.duration, 3);
    const looped = clipTiming(clip({ loop: true, stops: [{ move: 0.4, hold: 1, pose: {} }, { move: 1, hold: 1, pose: {} }] }));
    assert.deepEqual(looped.arrive, [0, 2]);
    assert.ok(near(looped.duration, 3.4));
  });

  it('holds the pose, eases between stops and carries channels forward', () => {
    const c = clip();
    assert.equal(sampleClip(c, 0.25).phase, 'hold');
    assert.deepEqual(sampleClip(c, 0.25).pose.arm_r, [0, 0, 0]);
    const mid = sampleClip(c, 1.0); // halfway through the linear move into stop 2
    assert.equal(mid.phase, 'move');
    assert.equal(mid.stop, 1);
    assert.ok(near(mid.pose.arm_r[0], 45) && near(mid.pose.arm_r[1], 10));
    // stop 3 only sets the torso: the arm is carried over
    const end = resolveStops(c)[2]!;
    assert.deepEqual(end.arm_r, [90, 20, 0]);
    assert.equal(end.torso, 10);
    // the face applies from the move into its stop onwards
    assert.equal(sampleClip(c, 0.2).face, null);
    assert.equal(sampleClip(c, 1.2).face, 'happy');
    assert.equal(sampleClip(c, 2.9).face, 'happy');
  });

  it('moving holds drift toward the next pose; snap pops at the end of the move', () => {
    const c = clip({ stops: [{ move: 0, hold: 1, drift: 0.2, pose: { head: 0 } }, { move: 1, hold: 0, ease: 'snap', pose: { head: 50 } }] });
    assert.ok(near(sampleClip(c, 1).pose.head, 10), 'end of the hold has drifted 20 %');
    assert.ok(near(sampleClip(c, 1.5).pose.head, 10), 'snap keeps the old pose while "moving"');
    assert.ok(near(sampleClip(c, 2).pose.head, 50));
    assert.equal(ease('easeIn', 0.5), 0.25);
    assert.equal(ease('easeOut', 0.5), 0.75);
    assert.ok(ease('overshoot', 0.7) > 1, 'overshoot goes past the target');
  });

  it('fires markers once per pass, also across loop wrap-around', () => {
    const c = clip({ markers: [{ stop: 1, type: 'contact' }, { stop: 0, offset: 0.25, type: 'sfx', value: 'tap' }] });
    assert.deepEqual(markersBetween(c, 0, 1).map((m) => m.type), ['sfx']);
    assert.deepEqual(markersBetween(c, 1, 1.5).map((m) => m.type), ['contact']);
    const loop = { ...c, loop: true };
    const d = clipTiming(loop).duration;
    assert.deepEqual(markersBetween(loop, d - 0.1, d + 0.3).map((m) => m.type), ['sfx'], 'the next cycle’s sfx fires after the wrap');
  });

  it('converts anatomical angles to screen rotations for either facing', () => {
    const pose = resolveStops(clip({ stops: [{ move: 0, hold: 1, pose: { arm_r: [90, 30, 0], leg_l: [40, 80, 0], torso: 10, item: 20 } }] }))[0]!;
    const right = poseToScreen(pose, 1);
    // raising the arm forward turns it counter-clockwise on screen (negative) when the art faces right
    assert.equal(right.armR.upperRotDeg, -90);
    assert.equal(right.armR.midRotDeg, -30);
    // knee flex bends the shin back (positive); the ankle keeps the foot flat on the ground
    assert.equal(right.legL.upperRotDeg, -40);
    assert.equal(right.legL.midRotDeg, 80);
    assert.equal(right.legL.upperRotDeg + right.legL.midRotDeg + right.legL.endRotDeg, 0);
    assert.equal(right.torsoRotDeg, 10);
    assert.equal(right.itemRotDeg, 20);
    const left = poseToScreen(pose, -1);
    assert.equal(left.armR.upperRotDeg, 90);
    assert.equal(left.torsoRotDeg, -10);
    // body offsets are authored at 550 px and scale with the rig
    const hop = resolveStops(clip({ stops: [{ move: 0, hold: 1, pose: { body: { x: 10, y: 55 } } }] }))[0]!;
    assert.equal(poseToScreen(hop, 1, 1100).air, 110);
    assert.equal(poseToScreen(hop, -1, 550).bodyOffsetX, -10);
  });

  it('drives the renderer pose (gait channels, clip block) on top of a live rig pose', () => {
    const bear = new DataRepository(process.cwd()).loadMaster().puppets.puppets.find((p) => p.id === 'bear')!;
    const rig = new PuppetRig2D(bear);
    const rigPose = rig.update(0.016);
    const c = clip({ grounded: false });
    const out = applyClipToPose(rigPose as never, sampleClip(c, 2), c, 1, 550, 2) as never as { gait: { armR: { upperRotDeg: number }; grounded: boolean }; clip: { id: string; stop: number } };
    assert.equal(out.clip.id, 'test');
    assert.equal(out.clip.stop, 1);
    assert.equal(out.gait.grounded, false);
    assert.ok(out.gait.armR.upperRotDeg < -80);
  });

  it('solves two-bone reaches (pose handles / hand targets)', () => {
    const [root, flex] = solveTwoBone(100, 100, { x: 200, y: 0 });
    assert.ok(near(root, 90, 0.2) && near(flex, 0, 0.5), `${root} ${flex}`);
    const [r2, f2] = solveTwoBone(100, 100, { x: 100, y: -100 });
    assert.ok(f2 > 80 && f2 < 100, `${r2} ${f2}`);
  });

  it('validates clips and converts legacy keyframed actions', () => {
    assert.deepEqual(validateClip(clip()), []);
    const bad = validateClip({ id: 'X y', name: '', category: 'x', loop: false, stops: [{ move: -1, hold: 0, ease: 'bounce' as never, pose: { arm_l: [1, 2] as never, prop: 3 } }], markers: [{ stop: 5, type: 'sfx' }] });
    assert.ok(bad.length >= 6, bad.join(' | '));
    const bear = new DataRepository(process.cwd()).loadMaster().puppets.puppets.find((p) => p.id === 'bear')!;
    const legacy = legacyActionToClip('bear_attack', 'Bear attack', bear.actions!['attack'] as never);
    assert.deepEqual(validateClip(legacy), []);
    assert.ok(near(clipTiming(legacy).duration, (bear.actions!['attack'] as { duration: number }).duration, 1e-3));
    assert.equal(legacy.markers?.[0]?.type, 'contact');
  });
});

describe('Clip library & the ideal animation set', () => {
  const assets = loadPuppetAssets(new DataRepository(process.cwd()), 'master');

  it('ships valid clips and a set whose defaults all exist', () => {
    assert.ok(assets.clips.length >= 25);
    for (const c of assets.clips) assert.deepEqual(validateClip(c), [], c.id);
    const presets = ActionChoreographer.getPresetSequences().map((p) => p.id);
    assert.deepEqual(validateAnimationSet(assets.animationSet, assets.clips, presets), []);
    const ids = assets.animationSet.slots.map((s) => s.id);
    for (const needed of ['idle', 'walk', 'open_door', 'open_chest', 'item_get', 'sword_idle', 'sword_slash', 'draw_sword', 'talk', 'hurt', 'knocked_out']) {
      assert.ok(ids.includes(needed), needed);
    }
  });

  it('authors interactions with their prop / item and the markers the game syncs on', () => {
    const byId = new Map(assets.clips.map((c) => [c.id, c]));
    const door = byId.get('open_door')!;
    assert.equal(door.view, 'back', 'doors are walked into: authored from behind');
    assert.equal(door.requires?.prop, 'door');
    assert.ok(door.markers!.some((m) => m.type === 'prop') && door.markers!.some((m) => m.type === 'event'));
    assert.equal(resolveStops(door).at(-1)!.prop, 1, 'the door ends open');
    const chest = byId.get('open_chest')!;
    assert.equal(chest.requires?.prop, 'chest');
    const lidOpenAt = clipTiming(chest).arrive[chest.markers!.find((m) => m.type === 'prop')!.stop]!;
    assert.ok(near(sampleClip(chest, lidOpenAt).pose.prop, 1), 'the prop marker fires when the lid is open');
    const draw = byId.get('draw_sword')!;
    assert.equal(draw.itemStart, 'hidden');
    assert.ok(draw.markers!.some((m) => m.type === 'grab'));
    assert.ok(byId.get('sheathe_sword')!.markers!.some((m) => m.type === 'release'));
    for (const id of ['sword_slash', 'sword_thrust', 'unarmed_strike', 'hurt']) assert.ok(byId.get(id)!.markers!.some((m) => m.type === 'contact'), id);
    // every slot documents what it is and why it exists
    for (const s of assets.animationSet.slots) assert.ok(s.description.length > 10 && s.why.length > 10, s.id);
    // the props the clips need exist
    for (const kind of ['door', 'chest']) assert.ok(assets.props.some((p) => p.kind === kind), kind);
    assert.ok(assets.heldItems.some((i) => i.grip === 'one_hand_blade'));
  });

  it('reports coverage: puppet picks, library defaults, procedural gait and fallbacks', () => {
    const set = assets.animationSet;
    const puppet = { id: 'p', spriteRoot: '', size: { height: 2, footprint: 1 }, animations: { wave: 'victory' } };
    assert.deepEqual(resolveSlot(puppet, set, assets.clips, 'wave'), { slot: set.slots.find((s) => s.id === 'wave')!, plays: 'victory', source: 'clip', via: 'puppet' });
    assert.equal(resolveSlot(puppet, set, assets.clips, 'walk').source, 'procedural');
    // without the sword clips the sword slots fall back to their fallbacks
    const noSword = assets.clips.filter((c) => !c.id.startsWith('sword_'));
    const fb = resolveSlot(puppet, set, noSword, 'sword_slash');
    assert.equal(fb.plays, 'unarmed_strike');
    assert.equal(fb.via, 'fallback');
    const report = coverageReport(puppet, set, assets.clips);
    assert.equal(report.summary.missing, 0);
    assert.equal(report.summary.total, set.slots.length);
  });

  it('keeps the JSON files in sync with the schema (no stray fields)', () => {
    const raw = JSON.parse(fs.readFileSync(path.resolve('data/master/Sprites/Animations/clips.json'), 'utf8')) as { clips: Array<Record<string, unknown>> };
    const allowed = new Set(['id', 'name', 'category', 'loop', 'view', 'idle', 'grounded', 'requires', 'hand', 'itemStart', 'offhandStart', 'itemFrame', 'propAt', 'overlap', 'reachAnchor', 'depth', 'stops', 'markers']);
    const poseKeys = new Set(['body', 'torso', 'head', 'arm_l', 'arm_r', 'leg_l', 'leg_r', 'item', 'offItem', 'hands', 'prop', 'face', 'depth', 'reach']);
    for (const c of raw.clips) {
      for (const k of Object.keys(c)) assert.ok(allowed.has(k), `${c['id']}: ${k}`);
      for (const st of c['stops'] as Array<{ pose: Record<string, unknown> }>) for (const k of Object.keys(st.pose)) assert.ok(poseKeys.has(k), `${c['id']} pose: ${k}`);
    }
  });
});
