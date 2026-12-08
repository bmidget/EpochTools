import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DataRepository } from '../../shared/src/repository.ts';
import type { GarmentDefinition, PuppetRigNodeData } from '../../shared/src/schemas.ts';
import { validateCampaign } from '../../shared/src/validator.ts';
import {
  BAND_RANK,
  GARMENT_SLOTS,
  LAYER_SLOTS,
  acceptsOutfits,
  applyFitToOffset,
  checkLayeredBase,
  compositionOf,
  composeViewNodes,
  fitMatrix,
  resolveOutfit,
  slotIndex,
  sortForDraw,
  validateGarment,
} from '../../packages/puppet-maker/src/engine/layers.ts';

/** Layer model: slots, outfit resolution, per-bone fitting, clone nodes and draw order. */

const bone = (id: string, extra: Partial<PuppetRigNodeData> = {}): PuppetRigNodeData => ({
  id,
  parent: extra.parent ?? 'torso',
  x: 0,
  y: 0,
  sprite: `front_${id}`,
  pivotX: 0.5,
  pivotY: 0.5,
  ...extra,
});

const BODY: PuppetRigNodeData[] = [
  { id: 'body', parent: '', x: 0, y: 220 },
  bone('torso', { parent: 'body', x: 0, y: 220, order: 4, axis: 90, length: 160, width: 120, motion: { type: 'body' } }),
  bone('head', { x: 0, y: 390, order: 5, axis: 90, length: 150, width: 136, motion: { type: 'head' } }),
  bone('arm_r', { x: 50, y: 360, order: 2.25, axis: -90, length: 90, width: 60, motion: { type: 'limb', chain: 'arm', side: 'r', segment: 0 } }),
  bone('forearm_r', { parent: 'arm_r', x: 52, y: 275, order: 2.15, axis: -90, length: 70, width: 50, motion: { type: 'limb', chain: 'arm', side: 'r', segment: 1 } }),
  bone('leg_l', { parent: 'body', x: -30, y: 200, order: 1.2, axis: -90, length: 110, width: 60 }),
];

const garment = (id: string, slot: GarmentDefinition['slot'], pieces: GarmentDefinition['views']['front'], extra: Partial<GarmentDefinition> = {}): GarmentDefinition => ({
  id,
  name: id,
  slot,
  spriteRoot: `Wardrobe/${id}`,
  views: { front: pieces },
  ...extra,
});

describe('Layers & outfits — engine', () => {
  it('stacks slots bottom-up: base, pants, shoes, shirt, jacket, gloves, hair, hat', () => {
    assert.deepEqual(LAYER_SLOTS.map((s) => s.id), ['base', 'pants', 'shoes', 'shirt', 'jacket', 'gloves', 'hair', 'hat']);
    assert.deepEqual(GARMENT_SLOTS, ['pants', 'shoes', 'shirt', 'jacket', 'gloves', 'hair', 'hat']);
    assert.ok(slotIndex('shirt') < slotIndex('jacket') && slotIndex('jacket') < slotIndex('gloves'));
    assert.ok(BAND_RANK.behind < BAND_RANK.body && BAND_RANK.body < BAND_RANK.front);
  });

  it('treats puppets without a composition as single_image (no outfits ever)', () => {
    assert.equal(compositionOf({}), 'single_image');
    assert.equal(compositionOf({ composition: 'single_image' }), 'single_image');
    assert.equal(compositionOf({ composition: 'layered' }), 'layered');
    assert.equal(acceptsOutfits(null), false);
    const r = resolveOutfit({ id: 'mortimer', outfit: { shirt: 'x' } }, [garment('x', 'shirt', { pieces: [] })]);
    assert.equal(r.garments.length, 0);
    assert.match(r.issues[0]!, /single_image/);
  });

  it('resolves outfits by family, preferring the variant drawn for the body type', () => {
    const wardrobe = [
      garment('tunic', 'shirt', { pieces: [] }, { family: 'tunic' }),
      garment('tunic_stout', 'shirt', { pieces: [] }, { family: 'tunic', bodyType: 'stout' }),
      garment('boots', 'shoes', { pieces: [] }),
    ];
    const slim = resolveOutfit({ id: 'a', composition: 'layered', bodyType: 'slim', outfit: { shirt: 'tunic', shoes: 'boots' } }, wardrobe);
    assert.deepEqual(slim.garments.map((g) => g.id), ['boots', 'tunic']);
    const stout = resolveOutfit({ id: 'b', composition: 'layered', bodyType: 'stout', outfit: { shirt: 'tunic' } }, wardrobe);
    assert.deepEqual(stout.garments.map((g) => g.id), ['tunic_stout']);
    // an override takes a slot off or swaps it; unknown garments are reported
    const swapped = resolveOutfit({ id: 'c', composition: 'layered', outfit: { shirt: 'tunic', shoes: 'boots' } }, wardrobe, { shoes: null, hat: 'crown' });
    assert.deepEqual(swapped.garments.map((g) => g.id), ['tunic']);
    assert.equal(swapped.bySlot.shoes, null);
    assert.match(swapped.issues.join(' '), /crown/);
  });

  it('fits pieces per bone: identity on the same body, stretch along / across the bone otherwise', () => {
    const ref = { length: 100, width: 50, axis: -90 };
    assert.deepEqual(fitMatrix(ref, { ...ref }), [1, 0, 0, 1]);
    assert.deepEqual(fitMatrix(undefined, ref), [1, 0, 0, 1]);
    // a longer, wider arm hanging straight down: y (along) ×1.2, x (across) ×1.4
    const [a, b, c, d] = fitMatrix(ref, { length: 120, width: 70, axis: -90 });
    assert.ok(Math.abs(a - 1.4) < 1e-3 && Math.abs(d - 1.2) < 1e-3 && Math.abs(b) < 1e-3 && Math.abs(c) < 1e-3, `${[a, b, c, d]}`);
    // a horizontal bone swaps the axes
    const [h0, , , h3] = fitMatrix({ length: 100, width: 50, axis: 0 }, { length: 150, width: 50, axis: 0 });
    assert.ok(Math.abs(h0 - 1.5) < 1e-3 && Math.abs(h3 - 1) < 1e-3);
    // scaling is clamped so a mismatched body never explodes a sprite
    const [big] = fitMatrix({ length: 10, width: 10, axis: 90 }, { length: 500, width: 500, axis: 90 });
    assert.ok(big <= 2.0001);
    // offsets follow the same matrix (rig y up)
    assert.deepEqual(applyFitToOffset([1, 0, 0, 2], 3, 4), [3, 8]);
  });

  it('turns each garment piece into a clone of its bone (same parent, rest position, motion)', () => {
    const shirt = garment('shirt', 'shirt', {
      pieces: [
        { bone: 'torso', sprite: 'front_torso_body', pivotX: 0.5, pivotY: 0.1, band: 'body', ref: { length: 160, width: 120, axis: 90 } },
        { bone: 'forearm_r', sprite: 'front_forearm_r_body', pivotX: 0.5, pivotY: 0.9, band: 'body' },
        { bone: 'palm_r', sprite: 'front_palm_r_body', pivotX: 0.5, pivotY: 0.9, band: 'body' },
      ],
    });
    const { nodes, issues } = composeViewNodes(BODY, [shirt], 'front');
    assert.deepEqual(issues, []);
    const torsoClone = nodes.find((n) => n.garment === 'shirt' && n.bone === 'torso')!;
    assert.equal(torsoClone.parent, 'body');
    assert.equal(torsoClone.y, 220);
    assert.deepEqual(torsoClone.motion, { type: 'body' });
    assert.equal(torsoClone.spritePath, 'Wardrobe/shirt/front_torso_body');
    assert.equal(torsoClone.fit, undefined, 'same body → no fit matrix');
    // a piece for a missing bone (no hands on this body) falls back up the chain
    const palm = nodes.find((n) => n.garment === 'shirt' && n.id.includes('palm_r'))!;
    assert.equal(palm.bone, 'forearm_r');
    // base nodes are tagged as the base layer
    assert.ok(nodes.filter((n) => !n.garment && n.sprite).every((n) => n.layer === 'base'));
  });

  it('orders draws by band, then bone order with slots stacked on each bone', () => {
    const cloak = garment('cloak', 'jacket', {
      pieces: [
        { bone: 'torso', sprite: 'cape', pivotX: 0.5, pivotY: 1, band: 'behind', at: [0, 120], motion: { type: 'spring', stiffness: 55 } },
        { bone: 'torso', sprite: 'collar', pivotX: 0.5, pivotY: 0.1, band: 'body' },
      ],
    });
    const shirt = garment('shirt', 'shirt', { pieces: [{ bone: 'torso', sprite: 't', pivotX: 0.5, pivotY: 0.1, band: 'body' }, { bone: 'arm_r', sprite: 'a', pivotX: 0.5, pivotY: 0.9, band: 'body' }] });
    const hat = garment('hat', 'hat', { pieces: [{ bone: 'head', sprite: 'h', pivotX: 0.5, pivotY: 0.1, band: 'front' }] });
    const { nodes } = composeViewNodes(BODY, [hat, cloak, shirt], 'front');
    const order = nodes.filter((n) => n.sprite).map((n) => n.garment ? `${n.garment}:${n.bone}` : n.id);
    // the cape hangs behind everything; the hat is over everything
    assert.equal(order[0], 'cloak:torso');
    assert.equal(order[order.length - 1], 'hat:head');
    // on the torso: base, then shirt, then the cloak's collar; the arm sleeve comes with the arm (behind the torso here)
    const idx = (s: string) => order.indexOf(s);
    assert.ok(idx('torso') < idx('shirt:torso') && idx('shirt:torso') < order.lastIndexOf('cloak:torso'));
    assert.ok(idx('arm_r') < idx('shirt:arm_r') && idx('shirt:arm_r') < idx('torso'));
    // the cape swings on its own spring from the shoulders
    const cape = nodes.find((n) => n.garment === 'cloak' && n.band === 'behind')!;
    assert.equal(cape.parent, 'torso');
    assert.equal(cape.y, 340);
    assert.equal(cape.motion?.type, 'spring');
  });

  it('hides layers without breaking the hierarchy', () => {
    const shirt = garment('shirt', 'shirt', { pieces: [{ bone: 'torso', sprite: 't', pivotX: 0.5, pivotY: 0.1, band: 'body' }] });
    const { nodes } = composeViewNodes(BODY, [shirt], 'front', { hidden: ['base'] });
    assert.ok(nodes.some((n) => n.id === 'torso' && !n.sprite), 'the torso node stays (children hang from it) without its sprite');
    assert.ok(nodes.some((n) => n.garment === 'shirt'));
    const none = composeViewNodes(BODY, [shirt], 'front', { hidden: ['shirt'] }).nodes;
    assert.ok(!none.some((n) => n.garment));
  });

  it('fits clones on a different body (metrics recorded with the piece)', () => {
    const sleeve = garment('sleeve', 'shirt', { pieces: [{ bone: 'arm_r', sprite: 's', pivotX: 0.5, pivotY: 0.9, band: 'body', ref: { length: 60, width: 30, axis: -90 } }] });
    const { nodes } = composeViewNodes(BODY, [sleeve], 'front');
    const clone = nodes.find((n) => n.garment === 'sleeve')!;
    assert.ok(clone.fit, 'arm is 90 long / 60 wide vs 60 / 30 → resized');
    assert.ok(Math.abs(clone.fit![0] - 2) < 1e-3 && Math.abs(clone.fit![3] - 1.5) < 1e-3, `${clone.fit}`);
    assert.deepEqual(sortForDraw([{ id: 'a', parent: '', x: 0, y: 0, band: 'front' }, { id: 'b', parent: '', x: 0, y: 0, band: 'behind' }]).map((n) => n.id), ['b', 'a']);
  });

  it('checks layered bases and garment definitions', () => {
    assert.match(checkLayeredBase(BODY)[0]!, /missing: .*forearm_l/);
    assert.deepEqual(validateGarment(garment('ok_shirt', 'shirt', { pieces: [{ bone: 'torso', sprite: 't', pivotX: 0.5, pivotY: 0.5, band: 'body' }] })), []);
    const bad = validateGarment({ id: 'Bad', name: 'x', slot: 'cape' as never, spriteRoot: '', views: { front: { pieces: [{ bone: '', sprite: '', pivotX: 0, pivotY: 0, band: 'middle' as never }] } } });
    assert.ok(bad.length >= 4, bad.join(' | '));
  });

  it('campaign validation catches outfits on single images and bad replacements', () => {
    const bundle = new DataRepository(process.cwd()).loadScope('master');
    assert.deepEqual(validateCampaign(bundle).errors.filter((e) => e.code.startsWith('PUPPET_')), []);
    const [mortimer, bear] = [bundle.puppets.puppets.find((p) => p.id === 'mortimer')!, bundle.puppets.puppets.find((p) => p.id === 'bear')!];
    mortimer.outfit = { hat: 'crown' };
    bear.replaces = 'nobody';
    bundle.puppets.puppets.push({ ...bear, id: 'bear2', replaces: 'mortimer' }, { ...bear, id: 'bear3', replaces: 'mortimer', composition: 'painted' as never });
    const codes = validateCampaign(bundle).errors.map((e) => e.code);
    for (const c of ['PUPPET_OUTFIT_ON_SINGLE_IMAGE', 'PUPPET_REPLACES_UNKNOWN', 'PUPPET_REPLACES_TWICE', 'PUPPET_BAD_COMPOSITION']) assert.ok(codes.includes(c), c);
  });

  it('separates hero, npc, and monster categories and includes neck in HERO_BONES', async () => {
    const { categoryOf, HERO_BONES, HERO_BODYSUIT_COLOR } = await import('../../packages/puppet-maker/src/engine/layers.ts');
    assert.equal(categoryOf({ composition: 'layered' }), 'hero');
    assert.equal(categoryOf({ composition: 'single_image' }), 'npc');
    assert.equal(categoryOf({ composition: 'single_image', category: 'monster' }), 'monster');
    assert.equal(categoryOf({ composition: 'layered', category: 'hero' }), 'hero');
    assert.ok(HERO_BONES.includes('neck'));
    assert.equal(HERO_BODYSUIT_COLOR, '#808080');
  });
});
