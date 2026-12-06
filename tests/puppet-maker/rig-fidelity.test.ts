import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PuppetGaitSolver, PuppetHoldHelper, PuppetRig2D } from '../../packages/puppet-maker/src/rig.ts';
import { ActionChoreographer } from '../../packages/puppet-maker/src/choreographer.ts';
import { DataRepository } from '../../shared/src/repository.ts';

describe('Unity Rig Fidelity — rig.json, PuppetHold & Face Slots', () => {
  it('auto-attaches rig.json with front/back views and hand_l/hand_r grip nodes for mortimer and bear', () => {
    const repo = new DataRepository(process.cwd());
    const master = repo.loadMaster();

    for (const id of ['mortimer', 'bear']) {
      const puppet = master.puppets.puppets.find((p) => p.id === id);
      assert.ok(puppet !== undefined, `Missing puppet ${id}`);
      assert.ok(puppet.rig !== undefined, `Expected rig.json attached to ${id}`);
      assert.ok(puppet.rig.views['front'] !== undefined);
      assert.ok(puppet.rig.views['back'] !== undefined);

      const frontNodes = puppet.rig.views['front']!.nodes;
      assert.ok(frontNodes.some((n) => n.id === 'hand_l'));
      assert.ok(frontNodes.some((n) => n.id === 'hand_r'));
    }
  });

  it('matches Unity PuppetHold.cs hold styles (hang, raise, brace)', () => {
    const hangFront = PuppetHoldHelper.resolveHoldPose('hang', 'front');
    assert.equal(hangFront.layer, 'body');
    assert.equal(hangFront.coverHand, true);
    assert.equal(hangFront.elbow, 10);

    const raiseFront = PuppetHoldHelper.resolveHoldPose('raise', 'front');
    const raiseBack = PuppetHoldHelper.resolveHoldPose('raise', 'back');
    assert.equal(raiseFront.layer, 'front');
    assert.equal(raiseBack.layer, 'behind');
    assert.equal(raiseFront.elbow, 80);

    const braceFront = PuppetHoldHelper.resolveHoldPose('brace', 'front');
    assert.equal(braceFront.coverHand, false);
    assert.equal(braceFront.layer, 'front');
  });

  it('verifies wind_bellows and clockwork_spinner held.views.front.grip pixel anchors', () => {
    const repo = new DataRepository(process.cwd());
    const master = repo.loadMaster();
    const bellows = master.items.items.find((i) => i.id === 'wind_bellows')!;
    const spinner = master.items.items.find((i) => i.id === 'clockwork_spinner')!;

    assert.equal(bellows.held?.hold, 'hang');
    assert.deepEqual(bellows.held?.views?.['front']?.grip, [232, 82]);
    assert.equal(spinner.held?.hold, 'raise');
    assert.deepEqual(spinner.held?.views?.['front']?.grip, [228, 440]);
  });

  it('animates Idle, Walk, and Jump (Crouch -> Rise -> Fall -> Land) matching Unity PuppetAnimator', () => {
    const repo = new DataRepository(process.cwd());
    const master = repo.loadMaster();
    const mortimer = master.puppets.puppets.find((p) => p.id === 'mortimer')!;
    const presets = ActionChoreographer.getPresetSequences();

    const idleSeq = presets.find((p) => p.id === 'idle_loop')!;
    const walkSeq = presets.find((p) => p.id === 'walk_loop')!;
    const jumpSeq = presets.find((p) => p.id === 'jump_cycle')!;

    const idleFrames = ActionChoreographer.sampleSequence(mortimer, idleSeq, 30);
    assert.ok(idleFrames.some((f) => Math.abs(f.pose.parts.torso.scaleY - 1) > 0.005));

    const walkFrames = ActionChoreographer.sampleSequence(mortimer, walkSeq, 30);
    assert.ok(walkFrames.some((f) => Math.abs(f.pose.parts.legs.rotationDeg) > 15));

    const jumpFrames = ActionChoreographer.sampleSequence(mortimer, jumpSeq, 30);
    assert.ok(jumpFrames.some((f) => f.pose.rootScale.y < 0.92)); // crouch/land squash
    assert.ok(jumpFrames.some((f) => f.pose.jumpHeight > 60)); // airborne rise/fall
  });

  it('preserves inherited facial layers and headShake when blinking or triggering expressions', () => {
    const repo = new DataRepository(process.cwd());
    const master = repo.loadMaster();
    const bear = master.puppets.puppets.find((p) => p.id === 'bear')!;
    const rig = new PuppetRig2D(bear);

    rig.triggerFace('angry', 4.0);
    let sawBlinkWhileAngry = false;
    for (let i = 0; i < 120; i++) {
      const pose = rig.update(1 / 30);
      if (pose.face.isBlinking) {
        sawBlinkWhileAngry = true;
        // Blink replaces eyes with closed, while keeping angry mouth_roar
        assert.equal(pose.face.layers['left_eye']?.sprite, 'face/left_eye_closed');
        assert.equal(pose.face.layers['mouth']?.sprite, 'face/mouth_roar');
      }
    }
    assert.equal(sawBlinkWhileAngry, true);
  });

  it('solves 2-segment PuppetGait walk with knee bend, elbow bend, and pelvis sway', () => {
    const gait = PuppetGaitSolver.solveWalk(0.72, 1.0, 35, 1, 620);
    // At phase 0.72, left leg is in swing phase so kneeFlex peaks strongly
    assert.ok(Math.abs(gait.legL.midRotDeg) > 20, `Expected knee bend, got ${gait.legL.midRotDeg}`);
    assert.ok(Math.abs(gait.armL.midRotDeg) > 5, `Expected elbow bend, got ${gait.armL.midRotDeg}`);
    assert.ok(Math.abs(gait.bodyOffsetX) > 1);
    assert.ok(gait.bouncePx >= 0);
  });

  it('runs full PuppetExpressionEngine priority (forced > reaction >= mood > default) on bear; mortimer uses a faceless head + face slots', () => {
    const repo = new DataRepository(process.cwd());
    const master = repo.loadMaster();
    const mortimer = master.puppets.puppets.find((p) => p.id === 'mortimer')!;
    const bear = master.puppets.puppets.find((p) => p.id === 'bear')!;

    // Mortimer got a face block: the blank head is drawn and the face slots go on top of it
    const mortHead = mortimer.rig!.views['front']!.nodes.find((n) => n.id === 'head')!;
    assert.equal(mortHead.facelessSprite, 'front_head_faceless');
    assert.ok(mortimer.face && mortimer.face.slots.length > 0);
    assert.equal(mortimer.face.defaultState, 'idle');

    // Bear has facelessSprite + full face slots/states
    const bearHead = bear.rig!.views['front']!.nodes.find((n) => n.id === 'head')!;
    assert.equal(bearHead.facelessSprite, 'front_head_faceless');
    assert.ok(bear.face !== undefined);

    const rig = new PuppetRig2D(bear);
    // Reaction angry (priority 10) overrides idle
    rig.expressionEngine.triggerReaction('angry', 2.0);
    let pose = rig.update(0.016);
    assert.equal(pose.face.stateName, 'angry');
    assert.equal(pose.face.layers['mouth']?.sprite, 'face/mouth_roar');

    // Higher priority hurt_big (35) overrides angry (10)
    rig.expressionEngine.triggerReaction('hurt_big', 2.0);
    pose = rig.update(0.016);
    assert.equal(pose.face.stateName, 'hurt_big');

    // Forced state overrides everything
    rig.expressionEngine.forcedState = 'menace';
    pose = rig.update(0.016);
    assert.equal(pose.face.stateName, 'menace');
  });
});
