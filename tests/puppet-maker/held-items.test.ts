import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DataRepository } from '../../shared/src/repository.ts';
import { loadPuppetAssets } from '../../shared/src/puppetAssets.ts';
import type { AnimationClip, PuppetRigNodeData } from '../../shared/src/schemas.ts';
import { resolveStops, sampleClip, validateClip } from '../../packages/puppet-maker/src/engine/clips.ts';
import {
  GRIP_TYPES,
  gripAxisOf,
  gripTypeOf,
  heldViewOf,
  itemDirection,
  itemFits,
  itemSpriteRotation,
  legacyItemToHand,
  validateHeldItem,
} from '../../packages/puppet-maker/src/engine/held.ts';
import { composeViewNodes, resolveOutfit } from '../../packages/puppet-maker/src/engine/layers.ts';
import { validateAnimationSet } from '../../packages/puppet-maker/src/engine/animationSet.ts';
import { ActionChoreographer } from '../../packages/puppet-maker/src/choreographer.ts';
import { migrateClip } from '../../packages/puppet-maker/scripts/migrate-clip-items.ts';
import { SoftCanvas, installSoftCanvasGlobals, spriteResolver } from '../../packages/puppet-maker/scripts/lib/softCanvas.ts';
import { decodePng } from '../../packages/puppet-maker/src/spriteImport/raster.ts';

/**
 * Held items (docs/puppets/animation-clips.md#held-items): the grip frame, grip types, item
 * profiles, finger overlays and the migrated clips — engine maths, shipped data, and the studio
 * renderer itself (drawn in Node through the software canvas).
 */

const repo = new DataRepository(process.cwd());
const assets = loadPuppetAssets(repo, 'merged');
const GIRL = 'pg_ai_layers_mxc53jt6';

describe('Held items — grip frame maths', () => {
  it('angles items from the hand axis like one more joint (0 = continuing the hand, + = forward)', () => {
    const hanging = { handRotDeg: 0, gripAxis: -90, itemAxis: 90, facing: 1 as const };
    assert.equal(itemDirection({ ...hanging, itemDeg: 0 }), -90, 'continues a hanging hand: points down');
    assert.equal(itemDirection({ ...hanging, itemDeg: 90 }), 0, 'at a right angle, forward (facing right)');
    assert.equal(Math.abs(itemDirection({ ...hanging, itemDeg: 90, facing: -1 })), 180, 'forward is left for art facing left');
    // the hand turned 90° clockwise on screen (raised forward) turns the item with it
    assert.equal(itemDirection({ ...hanging, handRotDeg: -90, itemDeg: 90 }), 90);
    // an A-posed hand (axis −70°) holds the same clip angle 20° differently — the rig decides
    assert.equal(itemDirection({ ...hanging, gripAxis: -70, itemDeg: 90 }), 20);
    // sprite rotation: an upright sprite pointing forward needs a quarter turn clockwise
    assert.deepEqual(itemSpriteRotation({ ...hanging, itemDeg: 90 }), { rotDeg: 90, flipX: false });
    assert.equal(itemSpriteRotation({ ...hanging, itemDeg: 90, facing: -1 }).flipX, true);
  });

  it('converts legacy item angles exactly for hands hanging straight down', () => {
    for (const legacy of [0, 66, 140, 145, 300, -20]) {
      for (const f of [1, -1] as const) {
        for (const handRot of [0, -105, 40]) {
          // legacy: an upright sprite turned by the hand's rotation plus item·f (canvas, clockwise)
          const legacyDir = 90 - (handRot + legacy * f);
          const dir = itemDirection({ handRotDeg: handRot, gripAxis: -90, itemAxis: 90, itemDeg: legacyItemToHand(legacy), facing: f });
          const d = (((legacyDir - dir) % 360) + 360) % 360;
          assert.ok(d < 1e-6 || d > 360 - 1e-6, `legacy ${legacy} f ${f} rot ${handRot}: ${legacyDir} vs ${dir}`);
        }
      }
    }
  });

  it('finds the hand axis of a rig, trusting the forearm when a legacy hand bone points back up the arm', () => {
    const arm = { type: 'limb', chain: 'arm', side: 'r' };
    const nodes = [
      { id: 'forearm_r', parent: 'arm_r', x: 0, y: 0, axis: -95, motion: { ...arm, segment: 1 } },
      { id: 'palm_r', parent: 'forearm_r', x: 0, y: 0, axis: 113, motion: { ...arm, segment: 2 } },
      { id: 'hand_r', parent: 'palm_r', x: 0, y: 0 },
    ] as PuppetRigNodeData[];
    assert.equal(gripAxisOf(nodes, 'r'), -95, 'palm measured to its underlap: use the forearm');
    nodes[1]!.axis = -80;
    assert.equal(gripAxisOf(nodes, 'r'), -80);
    (nodes[2] as PuppetRigNodeData).grip = { axis: -60 };
    assert.equal(gripAxisOf(nodes, 'r'), -60, 'an explicit grip axis wins');
    assert.equal(gripAxisOf([], 'l'), -90, 'no hand: straight down');
  });
});

describe('Held items — shipped profiles & clips', () => {
  it('gives the sword, bellows, spinner and shield valid profiles with a grip type each', () => {
    const want = { iron_sword: 'one_hand_blade', wind_bellows: 'tool', clockwork_spinner: 'device', ricochet_shield: 'shield' } as Record<string, string>;
    for (const [id, grip] of Object.entries(want)) {
      const item = assets.heldItems.find((i) => i.id === id) as Parameters<typeof validateHeldItem>[0] | undefined;
      assert.ok(item, id);
      assert.deepEqual(validateHeldItem(item), [], id);
      assert.equal(gripTypeOf(item), grip, id);
      for (const view of ['front', 'back']) {
        const v = heldViewOf(item, view);
        assert.ok(fs.existsSync(path.resolve('data/master/Sprites', v.sprite + '.png')), `${id} ${view} sprite`);
        assert.ok(v.grip && v.grip[0] > 0 && v.grip[1] > 0, `${id} ${view} grip point`);
      }
    }
    // the shield is seen from the front over the hand, from behind under it (the arm through its straps)
    const shield = assets.heldItems.find((i) => i.id === 'ricochet_shield')!;
    assert.equal(heldViewOf(shield as never, 'front').layer, 'over');
    assert.equal(heldViewOf(shield as never, 'back').layer, 'under');
    // campaign items without a profile still get a grip type from how they are held
    assert.equal(gripTypeOf({ id: 'x', held: { hold: 'brace' } }), 'shield');
    assert.ok(itemFits({ id: 'x', grip: 'tool' }, 'any'));
    assert.ok(!itemFits({ id: 'x', grip: 'tool' }, 'one_hand_blade'));
  });

  it('keeps item sprites free of the generator’s white sticker border', () => {
    for (const id of ['wind_bellows', 'clockwork_spinner', 'ricochet_shield']) {
      const png = fs.readFileSync(path.resolve('data/master/Sprites/Items', id, 'front.png'));
      const img = decodePng(new Uint8Array(png));
      let edgeWhite = 0;
      let edge = 0;
      const { width: w, height: h, data } = img;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (data[i * 4 + 3]! < 128) continue;
          const nearClear = [i - 1, i + 1, i - w, i + w].some((k) => data[k * 4 + 3]! < 16);
          if (!nearClear) continue;
          edge++;
          if (Math.min(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!) >= 215) edgeWhite++;
        }
      }
      assert.ok(edgeWhite / edge < 0.05, `${id}: ${Math.round((edgeWhite / edge) * 100)}% of the outline is white`);
    }
  });

  it('measures every shipped clip in the hand frame and only asks for known grip types', () => {
    const gripsWithItems = new Set(assets.heldItems.map((i) => gripTypeOf(i as never)));
    for (const c of assets.clips) {
      assert.equal(c.itemFrame, 'hand', `${c.id} is migrated`);
      assert.deepEqual(validateClip(c), [], c.id);
      for (const req of [c.requires?.item, c.requires?.offhand]) {
        if (!req || req === 'any') continue;
        assert.ok((GRIP_TYPES as readonly string[]).includes(req), `${c.id} needs unknown grip ${req}`);
        assert.ok(gripsWithItems.has(req), `${c.id}: no item profile can preview grip ${req}`);
      }
    }
    const set = assets.animationSet;
    assert.deepEqual(validateAnimationSet(set, assets.clips, ActionChoreographer.getPresetSequences().map((s) => s.id)), []);
    for (const id of ['tool_use', 'device_raise', 'shield_guard']) assert.ok(set.slots.some((s) => s.id === id), id);
    // the sword's breathing loop no longer flips the blade
    const idle = assets.clips.find((c) => c.id === 'sword_idle')!;
    const items = resolveStops(idle).map((p) => p.item);
    assert.ok(Math.abs(items[0]! - items[1]!) < 10, `sword_idle item ${items}`);
  });

  it('migrates legacy clips once (idempotent) and carries the off-hand angle and hand poses', () => {
    const legacy: AnimationClip = {
      id: 'legacy', name: 'legacy', category: 'item', loop: false,
      stops: [{ move: 0, hold: 0.1, pose: { arm_r: [20, 40, 0] } }, { move: 0.2, hold: 0.1, pose: { item: 140, offItem: 10 } }],
    };
    const m = migrateClip(legacy);
    assert.equal(m.itemFrame, 'hand');
    assert.equal(m.stops[0]!.pose.item, 180, 'the legacy rest (upright) is made explicit');
    assert.equal(m.stops[1]!.pose.item, 40);
    assert.equal(m.stops[1]!.pose.offItem, 170);
    assert.equal(migrateClip(m), m, 'idempotent');
    const clip: AnimationClip = {
      id: 'hands', name: 'hands', category: 'item', loop: false, itemFrame: 'hand',
      stops: [{ move: 0, hold: 0.1, pose: { hands: { arm_r: 'open' }, offItem: 30 } }, { move: 0.5, hold: 0.1, pose: { offItem: 90 } }],
    };
    const mid = sampleClip(clip, 0.35);
    assert.equal(mid.pose.hands.arm_r, 'open', 'hand poses carry over like faces');
    assert.ok(mid.pose.offItem > 30 && mid.pose.offItem < 90, 'off-hand angle tweens');
    assert.ok(validateClip({ ...clip, stops: [{ move: 0, hold: 0.1, pose: { hands: { arm_r: 'fist' as never } } }] }).some((e) => /hand pose/.test(e)));
  });
});

const puppet = repo.loadScope('merged').puppets.puppets.find((p) => p.id === GIRL);

describe('Held items — finger overlays in the rig and the renderer', { skip: !puppet && 'no legacy Girl start puppet in data/playground' }, () => {

  it('gives Girl start finger overlays riding her hands (and her gloves)', () => {
    for (const view of ['front', 'back'] as const) {
      const nodes = puppet.rig!.views[view]!.nodes;
      for (const side of ['l', 'r'] as const) {
        const f = nodes.find((n) => n.id === `fingers_${side}`)!;
        assert.ok(f, `${view} fingers_${side}`);
        assert.equal(f.overItem, side);
        assert.equal(f.parent, `palm_${side}`);
        const grip = nodes.find((n) => n.id === `hand_${side}`)!;
        assert.equal(typeof grip.grip?.axis, 'number');
      }
    }
    const garments = resolveOutfit(puppet, assets.wardrobe).garments;
    const { nodes } = composeViewNodes(puppet.rig!.views.front!.nodes, garments, 'front');
    const gloveFingers = nodes.filter((n) => n.garment && n.overItem);
    assert.deepEqual(gloveFingers.map((n) => n.overItem).sort(), ['l', 'r'], 'the gloves close over the handle too');
  });

  it('draws the fingers over the handle of a gripped sword, and not when the hand is open', async () => {
    installSoftCanvasGlobals(spriteResolver(process.cwd()));
    // @ts-expect-error — plain-JS studio module (no type declarations)
    const { drawClipScene } = await import('../../packages/puppet-maker/ui/scene.js');
    const garments = resolveOutfit(puppet, assets.wardrobe).garments;
    const sword = assets.heldItems.find((i) => i.id === 'iron_sword');
    const clip = (hands: 'grip' | 'open'): AnimationClip => ({
      id: 'probe', name: 'probe', category: 'item', loop: false, itemFrame: 'hand', idle: 0, overlap: 0,
      stops: [{ move: 0, hold: 0.5, pose: { arm_r: [25, 80, 0], item: 90, hands: { arm_r: hands } } }],
    });
    const render = (hands: 'grip' | 'open', item: typeof sword | null = sword) => {
      const c = new SoftCanvas(240, 300);
      const out = drawClipScene(c.getContext(), { puppet, clip: clip(hands), t: 0.2, view: 'front', garments, faceSets: assets.faceSets, props: [], item, width: 240, height: 300 });
      return { img: c.toImage(), items: out.info.items as Array<{ x: number; y: number; id: string }> };
    };
    const grip = render('grip');
    const open = render('open');
    const bare = render('grip', null);
    assert.equal(grip.items.length, 1);
    assert.equal(grip.items[0]!.id, 'iron_sword');
    // around the grip point: the open hand shows the sword's handle, the gripping hand covers it
    const { x, y } = grip.items[0]!;
    let differ = 0;
    let withItem = 0;
    for (let dy = -8; dy <= 8; dy++) {
      for (let dx = -8; dx <= 8; dx++) {
        const i = ((Math.round(y) + dy) * 240 + Math.round(x) + dx) * 4;
        if ([0, 1, 2].some((k) => Math.abs(grip.img.data[i + k]! - open.img.data[i + k]!) > 24)) differ++;
        if ([0, 1, 2].some((k) => Math.abs(grip.img.data[i + k]! - bare.img.data[i + k]!) > 24)) withItem++;
      }
    }
    assert.ok(differ > 10, `fingers over the handle change the hand (${differ} px)`);
    assert.ok(withItem > 10, `the sword is drawn at the hand (${withItem} px)`);
  });
});
