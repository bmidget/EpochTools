import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadCampaign, resolveDefaultCampaignDir } from '../../shared/src/loader.ts';
import type { PuppetStateName, SpringDamperParams } from '../../shared/src/schemas.ts';
import { ActionChoreographer } from '../../packages/puppet-maker/src/choreographer.ts';
import { PuppetRig2D, SpringDamperSolver } from '../../packages/puppet-maker/src/rig.ts';
import { createPuppetMakerServer } from '../../packages/puppet-maker/src/server.ts';

describe('SpringDamperSolver', () => {
  it('converges toward target angle over time with damping', () => {
    const params: SpringDamperParams = {
      stiffness: 160,
      damping: 14,
      mass: 1.0,
      maxAngleDeg: 45,
    };
    let state = { angleDeg: 25, velocityDegPerSec: 0, targetAngleDeg: 0 };
    for (let i = 0; i < 120; i++) {
      state = SpringDamperSolver.step(state, params, 1 / 60);
    }
    assert.ok(Math.abs(state.angleDeg) < 0.5, `Expected convergence, got ${state.angleDeg}`);
    assert.ok(Math.abs(state.velocityDegPerSec) < 2.0);
  });

  it('clamps angle within [-maxAngleDeg, +maxAngleDeg] on large impulses', () => {
    const params: SpringDamperParams = {
      stiffness: 100,
      damping: 5,
      mass: 1.0,
      maxAngleDeg: 30,
    };
    let state = SpringDamperSolver.applyImpulse(
      { angleDeg: 0, velocityDegPerSec: 0, targetAngleDeg: 0 },
      5000
    );
    for (let i = 0; i < 30; i++) {
      state = SpringDamperSolver.step(state, params, 1 / 60);
      assert.ok(
        state.angleDeg <= 30 && state.angleDeg >= -30,
        `Angle exceeded maxAngleDeg: ${state.angleDeg}`
      );
    }
  });
});

describe('PuppetRig2D — State Machine, Paper Flip & Face Resolver', () => {
  it('transitions cleanly through all 8 PuppetStateName states', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const bear = bundle.puppets.puppets.find((p) => p.id === 'bear')!;
    const rig = new PuppetRig2D(bear);

    const states: PuppetStateName[] = [
      'Idle',
      'Walk',
      'Attack',
      'Defend',
      'Hit',
      'Staggered',
      'InteractChest',
      'CutsceneEmote',
    ];

    for (const s of states) {
      rig.setState(s);
      const pose = rig.update(0.05);
      assert.equal(pose.state, s);
      assert.ok(Number.isFinite(pose.parts.torso.rotationDeg));
      assert.ok(Number.isFinite(pose.parts.cape.rotationDeg));
      assert.ok(Number.isFinite(pose.parts.hat.rotationDeg));
    }
  });

  it('executes 3D paper-flip rotation with midpoint back-view flag', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const mortimer = bundle.puppets.puppets.find((p) => p.id === 'mortimer')!;
    const rig = new PuppetRig2D(mortimer);

    assert.equal(rig.facing, 1);
    rig.triggerPaperFlip(-1);

    let sawBackAtMidpoint = false;
    let finalPose = rig.update(0.01);
    for (let i = 0; i < 20; i++) {
      finalPose = rig.update(0.02);
      if (finalPose.paperFlip.showingBack) {
        sawBackAtMidpoint = true;
      }
    }
    assert.equal(sawBackAtMidpoint, true);
    assert.equal(rig.facing, -1);
    assert.equal(finalPose.paperFlip.active, false);
  });

  it('resolves inherited facial expression states and priority overrides', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const bear = bundle.puppets.puppets.find((p) => p.id === 'bear')!;
    const rig = new PuppetRig2D(bear);

    // Trigger 'angry' (inherits 'menace', priority 10)
    rig.triggerFace('angry', 1.0);
    let pose = rig.update(0.016);
    assert.equal(pose.face.stateName, 'angry');
    // Inherited left_brow from menace + overridden mouth from angry
    assert.equal(pose.face.layers['left_brow']?.sprite, 'face/left_brow_angry');
    assert.equal(pose.face.layers['mouth']?.sprite, 'face/mouth_roar');

    // Lower priority 'menace' (8) should not preempt active 'angry' (10)
    rig.triggerFace('menace', 0.5);
    pose = rig.update(0.016);
    assert.equal(pose.face.stateName, 'angry');

    // Higher priority 'hurt_big' (35) should preempt 'angry'
    rig.triggerFace('hurt_big', 1.0);
    pose = rig.update(0.016);
    assert.equal(pose.face.stateName, 'hurt_big');
    assert.equal(pose.face.headTilt, -6);
  });
});

describe('ActionChoreographer & PuppetMaker Server', () => {
  it('samples all 5 choreography presets and exports them to PuppetDefinition', () => {
    const bundle = loadCampaign(resolveDefaultCampaignDir());
    const mortimer = bundle.puppets.puppets.find((p) => p.id === 'mortimer')!;
    const presets = ActionChoreographer.getPresetSequences();
    assert.equal(presets.length, 10); // 8 classic + natural walk + run

    for (const seq of presets) {
      const frames = ActionChoreographer.sampleSequence(mortimer, seq, 30);
      assert.ok(frames.length >= 10);
      const totalTriggered = frames.reduce((acc, f) => acc + f.triggeredEvents.length, 0);
      assert.equal(totalTriggered, seq.events.length);
    }

    const exported = ActionChoreographer.exportToPuppetActions(mortimer, presets);
    assert.ok(exported.actions?.['open_treasure_chest'] !== undefined);
    assert.ok(exported.actions?.['bellows_gust'] !== undefined);
    assert.ok(exported.actions?.['shield_throw'] !== undefined);
  });

  it('interpolates action keyframes smoothly', () => {
    const key = ActionChoreographer.interpolateActionKeys(
      [
        { t: 0.0, swing: 0, lean: 0 },
        { t: 1.0, swing: 100, lean: 20 },
      ],
      0.5
    );
    assert.equal(key.swing, 50);
    assert.equal(key.lean, 10);
  });

  it('serves Puppet Maker HTML and sampling API over node:http', async () => {
    const server = createPuppetMakerServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const htmlRes = await fetch(`${baseUrl}/`);
      assert.equal(htmlRes.status, 200);
      assert.match(await htmlRes.text(), /Puppet Maker/);

      const sampleRes = await fetch(`${baseUrl}/api/sample`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ puppetId: 'bear', presetId: 'bellows_gust', fps: 24 }),
      });
      assert.equal(sampleRes.status, 200);
      const frames = (await sampleRes.json()) as unknown[];
      assert.ok(frames.length >= 15);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });
});
