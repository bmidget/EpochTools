import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadPuppetAssets } from '../../shared/src/puppetAssets.ts';
import { DataRepository } from '../../shared/src/repository.ts';
import type { FaceSetDefinition, PuppetDefinition } from '../../shared/src/schemas.ts';
import {
  DEFAULT_PLACEMENT,
  FACE_EXPRESSIONS,
  expressionChain,
  featureVariant,
  layoutFeatureFace,
  validateFaceSet,
  validateFeatureFace,
} from '../../packages/puppet-maker/src/engine/face.ts';
import { FEATURE_FACE_STATES, PuppetExpressionEngine, PuppetRig2D } from '../../packages/puppet-maker/src/rig.ts';
import { decodePng } from '../../packages/puppet-maker/src/spriteImport/raster.ts';

/** Feature faces (eye / nose / mouth sets) and the expression engine that drives them. */

const EYES: FaceSetDefinition = { id: 'eyes_t', feature: 'eyes', name: 'T', spriteRoot: 'FaceParts/eyes_t', variants: { idle: 'idle', blink: 'blink', sad: 'sad', angry: 'angry' }, mirror: true, size: 0.2, aspect: 1.25 };
const MOUTH: FaceSetDefinition = { id: 'mouth_t', feature: 'mouth', name: 'M', spriteRoot: 'FaceParts/mouth_t', variants: { idle: 'idle', happy: 'happy' }, size: 0.25, aspect: 0.6 };

describe('Feature faces', () => {
  it('falls back through aliases to idle; blinking only closes the eyes', () => {
    assert.deepEqual(expressionChain('worried'), ['worried', 'sad', 'idle']);
    assert.deepEqual(expressionChain('ko'), ['ko', 'dizzy', 'hurt', 'idle']);
    assert.equal(featureVariant(EYES, 'worried'), 'sad');
    assert.equal(featureVariant(EYES, 'menace'), 'angry');
    assert.equal(featureVariant(EYES, 'surprised'), 'idle');
    assert.equal(featureVariant(EYES, 'happy', { blinking: true }), 'blink');
    assert.equal(featureVariant(MOUTH, 'happy', { blinking: true }), 'happy', 'the mouth keeps its expression during a blink');
    // a puppet can remap an expression for one feature
    assert.equal(featureVariant(MOUTH, 'angry', { remap: { angry: { mouth: 'happy' } } }), 'happy');
  });

  it('lays features out in head-sprite pixels (position, size, width, spacing, tilt, mirrored eye)', () => {
    const config = {
      eyes: { set: 'eyes_t', x: 0.5, y: 0.5, size: 1, width: 1.5, spacing: 0.4, rotation: 10 },
      mouth: { set: 'mouth_t', x: 0.5, y: 0.8, size: 2, width: 1 },
    };
    const q = layoutFeatureFace(config, [EYES, MOUTH], { w: 200, h: 240 }, 'idle');
    assert.deepEqual(q.map((x) => `${x.feature}:${x.part}`), ['eyes:left', 'eyes:right', 'mouth:center']);
    const [l, r, m] = q as [typeof q[0], typeof q[0], typeof q[0]];
    assert.equal(l.cx, 60);
    assert.equal(r.cx, 140);
    assert.equal(l.cy, 120);
    assert.ok(Math.abs(l.w - 0.2 * 200 * 1.5) < 1e-9, 'width stretches horizontally');
    assert.ok(Math.abs(l.h - 0.2 * 200 * 1.25) < 1e-9, 'height keeps the set aspect (not stretched by width)');
    assert.equal(l.flipX, false);
    assert.equal(r.flipX, true);
    assert.equal(l.rotation, 10);
    assert.equal(r.rotation, -10, 'the mirrored eye tilts the other way');
    assert.equal(m.sprite, 'FaceParts/mouth_t/idle');
    assert.ok(Math.abs(m.w - 0.25 * 200 * 2) < 1e-9);
    // hidden features and unknown sets are skipped
    assert.equal(layoutFeatureFace(config, [EYES, MOUTH], { w: 200, h: 240 }, 'idle', { hidden: ['eyes'] }).length, 1);
    assert.equal(layoutFeatureFace({ nose: { set: 'nope', x: 0.5, y: 0.5, size: 1, width: 1 } }, [EYES], { w: 1, h: 1 }, 'idle').length, 0);
  });

  it('validates sets and placements', () => {
    assert.deepEqual(validateFaceSet(EYES), []);
    assert.ok(validateFaceSet({ ...EYES, id: 'Bad', variants: {}, size: 2, aspect: 0 }).length >= 4);
    assert.deepEqual(validateFeatureFace({ eyes: { set: 'eyes_t', ...DEFAULT_PLACEMENT.eyes } }, [EYES]), []);
    const errs = validateFeatureFace({ eyes: { set: 'mouth_t', x: 2, y: 0.5, size: 9, width: 1 } }, [EYES, MOUTH]);
    assert.ok(errs.some((e) => /is a mouth set/.test(e)) && errs.some((e) => /x = 2/.test(e)) && errs.some((e) => /size/.test(e)));
  });

  it('ships a built-in library of eye, nose and mouth sets whose sprites exist', () => {
    const sets = loadPuppetAssets(new DataRepository(process.cwd()), 'master').faceSets;
    const by = (f: string) => sets.filter((s) => s.feature === f);
    assert.ok(by('eyes').length >= 6 && by('mouth').length >= 4 && by('nose').length >= 5);
    for (const s of sets) {
      assert.deepEqual(validateFaceSet(s), [], s.id);
      for (const v of Object.values(s.variants)) {
        const file = path.resolve('data/master/Sprites', s.spriteRoot, `${v}.png`);
        assert.ok(fs.existsSync(file), file);
      }
      const idle = decodePng(fs.readFileSync(path.resolve('data/master/Sprites', s.spriteRoot, `${s.variants['idle']}.png`)));
      assert.ok(Math.abs(idle.height / idle.width - s.aspect) < 0.02, `${s.id} aspect`);
    }
    // eyes cover every expression but talk; mouths every expression but blink (blinks are eyes-only)
    for (const s of by('eyes')) for (const e of FACE_EXPRESSIONS.filter((x) => x !== 'talk')) assert.ok(s.variants[e], `${s.id} ${e}`);
    for (const s of by('mouth')) for (const e of FACE_EXPRESSIONS.filter((x) => x !== 'blink')) assert.ok(s.variants[e], `${s.id} ${e}`);
  });
});

describe('Expression engine (moods, reactions, ambient)', () => {
  const bear = new DataRepository(process.cwd()).loadMaster().puppets.puppets.find((p) => p.id === 'bear')!;

  it('evaluates mood conditions on context / intent / flags instead of ignoring them', () => {
    const e = new PuppetExpressionEngine(bear);
    assert.equal(e.step(0.1).activeState, 'idle', 'out of combat, nothing special: idle');
    e.subject.context = 'combat';
    e.subject.intent = 'Attack';
    assert.equal(e.step(0.1).activeState, 'menace');
    e.subject.intent = 'Defend';
    assert.equal(e.step(0.1).activeState, 'idle');
    e.subject.context = 'exploration';
    e.subject.flags = { playerNear: true };
    assert.equal(e.step(0.1).activeState, 'menace');
    e.subject.isDead = true;
    assert.equal(e.step(0.1).activeState, 'ko', 'highest-priority mood wins');
    // unknown condition keys fail closed
    assert.equal(e.evaluateCondition({ hpBelow: 50, weather: 'rain' } as never), false);
  });

  it('matches reactions on role and on the event (hp lost, percent, misses)', () => {
    const e = new PuppetExpressionEngine(bear);
    assert.equal(e.handleEvent({ eventName: 'OnAfterDamageTaken', isSource: true, hpLost: 5 }), null, 'the attacker is not hurt');
    assert.equal(e.handleEvent({ eventName: 'OnAfterDamageTaken', isTarget: true, hpLost: 0 }), null, 'no damage, no hurt');
    assert.equal(e.handleEvent({ eventName: 'OnAfterDamageTaken', isTarget: true, hpLost: 3, hpLostPercent: 0.05 }), 'hurt');
    const e2 = new PuppetExpressionEngine(bear);
    assert.equal(e2.handleEvent({ eventName: 'OnAfterDamageTaken', isTarget: true, hpLost: 30, hpLostPercent: 0.3 }), 'hurt_big', 'a big hit picks the higher-priority reaction');
    const e3 = new PuppetExpressionEngine(bear);
    assert.equal(e3.handleEvent({ eventName: 'OnAfterDamageDealt', isSource: true, hpLost: 0 }), 'angry', 'a miss makes the bear angry');
    assert.equal(new PuppetExpressionEngine(bear).handleEvent({ eventName: 'OnAfterDamageDealt', isSource: true, hpLost: 4 }), 'grin');
  });

  it('plays weighted ambient beats at random intervals, reproducibly per puppet', () => {
    const run = () => {
      const e = new PuppetExpressionEngine(bear);
      const seen: string[] = [];
      let last = 'idle';
      for (let i = 0; i < 2400; i++) {
        const s = e.step(0.05).activeState;
        if (s !== last && s !== 'idle') seen.push(s);
        last = s;
      }
      return seen;
    };
    const a = run();
    assert.deepEqual(a, run(), 'same puppet, same sequence');
    assert.ok(a.includes('grin') && a.includes('angry'), a.join(','));
    assert.ok(a.length >= 8 && a.length <= 45, `${a.length} beats in 120 s (every 3–7 s plus their duration)`);
  });

  it('drives feature faces (no legacy face table): priorities, durations and blinking', () => {
    const p: PuppetDefinition = { id: 'f', spriteRoot: '', size: { height: 2, footprint: 1 }, features: { eyes: { set: 'eyes_round', x: 0.5, y: 0.5, size: 1, width: 1 } } };
    const rig = new PuppetRig2D(p);
    rig.expressionEngine.triggerReaction('hurt');
    let pose = rig.update(0.016);
    assert.equal(pose.face.stateName, 'hurt');
    rig.expressionEngine.triggerReaction('happy');
    pose = rig.update(0.016);
    assert.equal(pose.face.stateName, 'hurt', 'a lower-priority reaction does not interrupt');
    for (let i = 0; i < 60; i++) pose = rig.update(0.02);
    assert.equal(pose.face.stateName, 'idle', `hurt lasts ${FEATURE_FACE_STATES['hurt']!.duration}s`);
    let blinked = false;
    for (let i = 0; i < 300 && !blinked; i++) blinked = rig.update(0.02).face.isBlinking;
    assert.ok(blinked, 'feature faces blink');
    rig.expressionEngine.forcedState = 'angry';
    pose = rig.update(0.016);
    assert.equal(pose.face.stateName, 'angry');
    assert.ok(pose.face.headShake > 0);
  });
});
