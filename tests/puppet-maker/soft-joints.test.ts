import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PuppetRigNodeData } from '../../shared/src/schemas.ts';
import { type LayerNode, sortForDraw } from '../../packages/puppet-maker/src/engine/layers.ts';
import {
  DEFAULT_BEND,
  MAX_SOFT_DEG,
  type SkinJoint,
  deformPoint,
  jointRadius,
  jointTwist,
  skinJointsFor,
  splitAngle,
} from '../../packages/puppet-maker/src/engine/skin.ts';

/**
 * Soft joints (docs/puppets/layers-and-outfits.md#soft-joints): the parent's and the child's art
 * must land on the same place around a joint at any angle, so limbs — and the clothes riding
 * them — stay connected.
 */

type P = { x: number; y: number };
const rot = (p: P, c: P, deg: number): P => {
  const r = (deg * Math.PI) / 180;
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * Math.cos(r) - dy * Math.sin(r), y: c.y + dx * Math.sin(r) + dy * Math.cos(r) };
};
const close = (a: P, b: P, eps = 1e-6) => Math.hypot(a.x - b.x, a.y - b.y) < eps;

/** A vertical limb (bone space = rest space), joint 100px below the parent's pivot. */
const J: P = { x: 0, y: 100 };
const joint = (angle: number, side: 'child' | 'parent', mode: 'both' | 'pin' = 'both'): SkinJoint => ({ at: J, dir: { x: 0, y: 1 }, angle, radius: 20, mode, side });

/** Where a rest point lands when drawn by the parent (not rotated) or by the child (rotated about J). */
const byParent = (p: P, angle: number, mode: 'both' | 'pin' = 'both') => deformPoint(p, [joint(angle, 'parent', mode)]);
const byChild = (p: P, angle: number, mode: 'both' | 'pin' = 'both') => rot(deformPoint(p, [joint(angle, 'child', mode)]), J, angle);

describe('Soft joints — math', () => {
  it('bends only the first 60° softly; the rest is a rigid hinge', () => {
    assert.equal(MAX_SOFT_DEG, 60);
    assert.deepEqual(splitAngle(30), { soft: 30, hard: 0 });
    assert.deepEqual(splitAngle(100), { soft: 60, hard: 40 });
    assert.deepEqual(splitAngle(-80), { soft: -60, hard: -20 });
  });

  it('both sides of a joint draw every nearby pixel at the same place (soft range)', () => {
    for (const angle of [-60, -35, 0, 12, 45, 60]) {
      for (let s = -30; s <= 30; s += 2.5) {
        for (const x of [-14, 0, 9]) {
          const p = { x, y: J.y + s };
          assert.ok(close(byParent(p, angle), byChild(p, angle)), `angle ${angle} s ${s} x ${x}`);
        }
      }
    }
  });

  it('outside the blend band each side is rigid; at the joint line both turn halfway', () => {
    const angle = 40;
    assert.equal(jointTwist(joint(angle, 'parent'), -25), 0, 'parent art above the band: untouched');
    assert.equal(jointTwist(joint(angle, 'child'), 25) + 0, 0, 'child art below the band: plain child rotation');
    assert.equal(jointTwist(joint(angle, 'parent'), 0), angle / 2);
    assert.equal(jointTwist(joint(angle, 'child'), 0), -angle / 2);
  });

  it('beyond 60° the two sides differ by exactly the hinged remainder', () => {
    const angle = 100;
    const { hard } = splitAngle(angle);
    for (let s = -30; s <= 30; s += 5) {
      const p = { x: 7, y: J.y + s };
      assert.ok(close(byChild(p, angle), rot(byParent(p, angle), J, hard)), `s ${s}`);
    }
  });

  it('pin joints (hip, shoulder) keep the child root flush with the parent, which never bends', () => {
    for (const angle of [-50, 20, 60]) {
      const root = { x: 10, y: J.y };
      assert.ok(close(byChild(root, angle, 'pin'), root), `root stays put at ${angle}°`);
      assert.ok(close(byParent({ x: 3, y: J.y - 5 }, angle, 'pin'), { x: 3, y: J.y - 5 }));
      const far = { x: 0, y: J.y + 40 };
      assert.ok(close(byChild(far, angle, 'pin'), rot(far, J, angle)), 'past the band: rigid child');
    }
  });

  it('blend radius: bend × thickness, widened with the angle, capped by the bones', () => {
    const parent: PuppetRigNodeData = { id: 'leg_l', parent: 'body', x: 0, y: 0, length: 120, width: 60 };
    const child: PuppetRigNodeData = { id: 'shin_l', parent: 'leg_l', x: 0, y: -120, length: 110, width: 50, bend: 0.45 };
    assert.equal(jointRadius({ ...child, bend: 0 }, parent), 0, 'no bend: rigid');
    assert.equal(jointRadius(child, parent, 0), 0, 'softness 0: rigid');
    const r0 = jointRadius(child, parent, 1, 0);
    assert.ok(Math.abs(r0 - 0.45 * 50) < 1e-9, `${r0}`);
    assert.ok(jointRadius({ ...child, bend: 0.05 }, parent, 1, 60) > 0.05 * 50, 'big angles widen the band so the inside never folds');
    assert.ok(jointRadius({ ...child, bend: 5 }, parent, 1, 0) <= 0.45 * 110 + 1e-9, 'kept short of the bones');
    assert.equal(DEFAULT_BEND['arm'], 0, 'shoulders stay rigid by default');
    assert.ok(DEFAULT_BEND['shin']! > 0 && DEFAULT_BEND['forearm']! > 0);
  });

  it('finds the joints acting on a part (and on garment clones riding it)', () => {
    const limb = (chain: string, side: string, segment: number) => ({ type: 'limb', chain, side, segment });
    const nodes: Array<PuppetRigNodeData & { bone?: string; garment?: string }> = [
      { id: 'body', parent: '', x: 0, y: 200 },
      { id: 'torso', parent: 'body', x: 0, y: 200, length: 150, width: 110 },
      { id: 'leg_l', parent: 'body', x: -25, y: 190, axis: -90, length: 100, width: 50, bend: 0.35, motion: limb('leg', 'l', 0) },
      { id: 'shin_l', parent: 'leg_l', x: -25, y: 90, axis: -90, length: 90, width: 44, bend: 0.45, motion: limb('leg', 'l', 1) },
      { id: 'g_pants_shin_l', parent: 'shin_l', x: -25, y: 90, bone: 'shin_l', garment: 'pants' },
    ];
    const world = new Map([
      ['body', { x: 0, y: 0, rotDeg: 0 }],
      ['torso', { x: 0, y: 0, rotDeg: 0 }],
      ['leg_l', { x: 0, y: 0, rotDeg: 20 }],
      ['shin_l', { x: 0, y: 0, rotDeg: 65 }],
    ]);
    const leg = skinJointsFor(nodes[2]!, nodes, world);
    assert.deepEqual(leg.map((j) => [j.mode, j.side, j.angle]), [
      ['pin', 'child', 20],
      ['both', 'parent', 45],
    ]);
    assert.deepEqual(leg[1]!.at, { x: 0, y: 100 }, 'knee 100px down the thigh (bone space)');
    const shin = skinJointsFor(nodes[3]!, nodes, world);
    assert.deepEqual(shin.map((j) => [j.mode, j.side, j.angle]), [['both', 'child', 45]]);
    assert.deepEqual(skinJointsFor(nodes[4]!, nodes, world), shin, 'a garment piece bends exactly like its bone');
    assert.deepEqual(skinJointsFor(nodes[2]!, nodes, world, { softness: 0 }), []);
  });
});

describe('Draw order by limb chain', () => {
  const limb = (chain: string, side: string, segment: number) => ({ type: 'limb', chain, side, segment });
  const base = (id: string, order: number, motion?: object): LayerNode => ({ id, parent: 'torso', x: 0, y: 0, order, slotRank: 0, motion } as LayerNode);
  const piece = (id: string, bone: string, order: number, slotRank: number, band: LayerNode['band'] = 'body'): LayerNode =>
    ({ id, parent: bone, x: 0, y: 0, order, slotRank, band, bone, garment: id.split(':')[0] } as LayerNode);

  it('a whole limb (base + clothes) stacks as one group, so a parent’s bare skin never covers the child’s clothes', () => {
    const nodes = [
      base('torso', 4),
      base('arm_r', 2.25, limb('arm', 'r', 0)),
      base('forearm_r', 2.15, limb('arm', 'r', 1)),
      piece('shirt:arm_r', 'arm_r', 2.25, 3),
      piece('gloves:forearm_r', 'forearm_r', 2.15, 5),
      piece('shirt:torso', 'torso', 4, 3),
      piece('hair:under', 'head', 5, 6, 'under'),
      base('head', 5),
      piece('cloak:behind', 'torso', 4, 4, 'behind'),
    ];
    const ids = sortForDraw(nodes).map((n) => n.id);
    assert.deepEqual(ids, ['cloak:behind', 'forearm_r', 'arm_r', 'shirt:arm_r', 'gloves:forearm_r', 'torso', 'shirt:torso', 'hair:under', 'head']);
  });
});
