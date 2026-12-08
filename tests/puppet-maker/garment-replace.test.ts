import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadPuppetAssets } from '../../shared/src/puppetAssets.ts';
import { DataRepository } from '../../shared/src/repository.ts';
import type { GarmentDefinition, PuppetRigNodeData } from '../../shared/src/schemas.ts';
import { composeViewNodes, resolveOutfit } from '../../packages/puppet-maker/src/engine/layers.ts';
import { type BoneMap, type BuiltGarmentPiece, REPLACE_COVERAGE, coverBase } from '../../packages/puppet-maker/src/spriteImport/garments.ts';
import type { BuiltPart } from '../../packages/puppet-maker/src/spriteImport/assemble.ts';
import { type RgbaImage, createImage } from '../../packages/puppet-maker/src/spriteImport/raster.ts';
import { SoftCanvas, installSoftCanvasGlobals, spriteResolver } from '../../packages/puppet-maker/scripts/lib/softCanvas.ts';

/**
 * Garments replace the body parts they cover (docs/puppets/layers-and-outfits.md#garments-replace-the-body):
 * they take over the parts' hidden extensions, and a bare part a worn garment covers whole is not drawn.
 */

const GIRL = 'pg_ai_layers_mxc53jt6';
const BLUE: [number, number, number] = [40, 60, 160];
const BROWN: [number, number, number] = [120, 80, 40];

function rect(w: number, h: number, c: [number, number, number], inside: (x: number, y: number) => boolean = () => true): RgbaImage {
  const img = createImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x, y)) img.data.set([...c, 255], (y * w + x) * 4);
  return img;
}
const alpha = (img: RgbaImage, x: number, y: number) => img.data[(y * img.width + x) * 4 + 3]!;

/**
 * A thigh 20×60 at (100, 100): its top 10 rows are a hidden extension (underlap up into the hip),
 * the rest is drawn. A shin hangs from it at the knee (110, 160).
 */
function thighMap(): BoneMap {
  const sprite = rect(20, 60, BLUE);
  const own = new Uint8Array(20 * 60);
  for (let i = 20 * 10; i < own.length; i++) own[i] = 1;
  const thigh = { role: 'leg_l', spec: { kind: 'leg', parent: null }, sprite, origin: { x: 100, y: 100 }, pivot: { x: 110, y: 110 }, own } as unknown as BuiltPart;
  const shin = { role: 'shin_l', spec: { kind: 'shin', parent: 'leg_l' }, sprite: rect(16, 50, BLUE), origin: { x: 102, y: 160 }, pivot: { x: 110, y: 160 } } as unknown as BuiltPart;
  return { labels: new Int32Array(0), rect: { x: 0, y: 0, width: 0, height: 0 }, bones: ['leg_l', 'shin_l'], parts: new Map([['leg_l', thigh], ['shin_l', shin]]), bbox: new Map() };
}

describe('coverBase — a garment takes over the part it covers', () => {
  it('grows trousers over the thigh’s hidden top and replaces the thigh', () => {
    const map = thighMap();
    // trousers cover every drawn row of the thigh (y 110..159), not the hidden top
    const piece: BuiltGarmentPiece = { bone: 'leg_l', band: 'body', sprite: rect(20, 50, BROWN), origin: { x: 100, y: 110 }, pivot: { x: 110, y: 110 } };
    const [st] = coverBase([piece], map, 'pants');
    assert.equal(st!.replaces, true);
    assert.equal(piece.replaces, true);
    assert.equal(st!.added, 200, 'the 10 hidden rows');
    assert.deepEqual(piece.origin, { x: 100, y: 100 }, 'the piece grew up into the hip');
    assert.equal(piece.sprite.height, 60);
    const top = [...piece.sprite.data.subarray(0, 4)];
    assert.deepEqual(top, [...BROWN, 255], 'extruded in the garment’s own colour, not the body’s');
  });

  it('shorts leave the knee bare: the thigh stays, only the edges next to the shorts are taken over', () => {
    const map = thighMap();
    const piece: BuiltGarmentPiece = { bone: 'leg_l', band: 'body', sprite: rect(20, 25, BROWN), origin: { x: 100, y: 110 }, pivot: { x: 110, y: 110 } };
    const [st] = coverBase([piece], map, 'pants');
    assert.equal(st!.replaces, false, 'bare leg shows below the hem');
    assert.ok(!piece.replaces);
    assert.equal(piece.origin.y, 100, 'the hidden top continues the covered part: the shorts take it');
    assert.equal(piece.sprite.height, 35, 'nothing added below the hem');
  });

  it('keeps a part whose bare art shows at a child’s joint (a knee, a neck), even when almost all is covered', () => {
    const map = thighMap();
    // covers all but a 3×3 patch of skin right at the knee — far above the coverage threshold
    const piece: BuiltGarmentPiece = { bone: 'leg_l', band: 'body', sprite: rect(20, 50, BROWN, (x, y) => !(y >= 44 && x >= 8 && x < 14)), origin: { x: 100, y: 110 }, pivot: { x: 110, y: 110 } };
    const [st] = coverBase([piece], map, 'pants');
    assert.ok(st!.visible >= REPLACE_COVERAGE, String(st!.visible));
    assert.equal(st!.replaces, false);
  });

  it('drops a stray bump of body the garment does not cover (bodysuit past the trousers’ crotch)', () => {
    const map = thighMap();
    // the thigh has a bump on its inner side the trousers don't reach (1.3 % of the part)
    const part = map.parts.get('leg_l')!;
    part.sprite = rect(24, 60, BLUE, (x, y) => x < 20 || (y >= 30 && y < 34));
    part.own = new Uint8Array(24 * 60);
    for (let i = 24 * 10; i < part.own.length; i++) part.own[i] = part.sprite.data[i * 4 + 3] ? 1 : 0;
    const piece: BuiltGarmentPiece = { bone: 'leg_l', band: 'body', sprite: rect(20, 50, BROWN), origin: { x: 100, y: 110 }, pivot: { x: 110, y: 110 } };
    const [st] = coverBase([piece], map, 'pants');
    assert.equal(st!.replaces, true);
    assert.equal(alpha(piece.sprite, 22, 25), 0, 'the bump is not painted over: it just goes with the bare thigh');
  });

  it('leaves hair, hats, capes behind the body and spring panels alone', () => {
    const map = thighMap();
    const mk = (band: BuiltGarmentPiece['band']): BuiltGarmentPiece => ({ bone: 'leg_l', band, sprite: rect(20, 60, BROWN), origin: { x: 100, y: 100 }, pivot: { x: 110, y: 110 } });
    assert.deepEqual(coverBase([mk('body')], map, 'hair'), []);
    assert.deepEqual(coverBase([mk('behind'), mk('under')], map, 'jacket'), []);
    assert.deepEqual(coverBase([{ ...mk('body'), own: { pivot: { x: 0, y: 0 }, motion: { type: 'spring' } } }], map, 'jacket'), []);
  });
});

describe('Worn garments replace the bare parts (layers & renderer)', () => {
  const base: PuppetRigNodeData[] = [
    { id: 'torso', parent: 'body', x: 0, y: 200, sprite: 'torso', order: 4 },
    { id: 'palm_l', parent: 'torso', x: -50, y: 150, sprite: 'palm_l', order: 2, side: 'l' },
    { id: 'fingers_l', parent: 'palm_l', x: -50, y: 150, sprite: 'fingers_l', order: 2.01, bone: 'palm_l', overItem: 'l' } as PuppetRigNodeData,
    { id: 'leg_l', parent: 'body', x: -20, y: 100, sprite: 'leg_l', order: 1 },
  ];
  const glove: GarmentDefinition = {
    id: 'glove', name: 'Glove', slot: 'gloves', spriteRoot: 'W/glove',
    views: { front: { pieces: [{ bone: 'palm_l', sprite: 'p', pivotX: 0.5, pivotY: 0.5, band: 'body', replaces: true }] } },
  };
  const tee: GarmentDefinition = {
    id: 'tee', name: 'Tee', slot: 'shirt', spriteRoot: 'W/tee',
    views: { front: { pieces: [{ bone: 'torso', sprite: 't', pivotX: 0.5, pivotY: 0.5, band: 'body' }] } },
  };
  const nodeOf = (nodes: Array<PuppetRigNodeData & { replacedBy?: string }>, id: string) => nodes.find((n) => n.id === id)!;

  it('marks the covered bare part (and its finger overlay) replaced while the garment is worn', () => {
    const { nodes } = composeViewNodes(base, [glove, tee], 'front');
    assert.equal(nodeOf(nodes, 'palm_l').replacedBy, 'glove');
    assert.equal(nodeOf(nodes, 'fingers_l').replacedBy, 'glove', 'no bare fingers over a gloved fist');
    assert.equal(nodeOf(nodes, 'torso').replacedBy, undefined, 'a piece without `replaces` only lies on top');
    assert.ok(nodeOf(nodes, 'palm_l').sprite, 'the bone keeps its sprite (hierarchy, metrics)');
    // hidden in the preview = not worn: the bare hand is back
    const hidden = composeViewNodes(base, [glove], 'front', { hidden: ['gloves'] }).nodes;
    assert.equal(nodeOf(hidden, 'palm_l').replacedBy, undefined);
    // on a body without that bone the piece rides the next one up — which it doesn't replace
    const noPalm = composeViewNodes(base.filter((n) => n.id !== 'palm_l' && n.id !== 'fingers_l'), [{ ...glove, views: { front: { pieces: [{ ...glove.views.front!.pieces[0]!, bone: 'palm_l' }] } } }], 'front').nodes;
    assert.ok(noPalm.every((n) => !(n as { replacedBy?: string }).replacedBy));
  });

  it('Girl start: trousers, boots and gloves replace her legs, feet and hands; the crop top and cloak do not replace the torso in front', (t) => {
    const repo = new DataRepository(process.cwd());
    const girl = repo.loadScope('merged').puppets.puppets.find((p) => p.id === GIRL);
    if (!girl) { t.skip('no legacy Girl start puppet in data/playground'); return; }
    const wardrobe = loadPuppetAssets(repo, 'merged').wardrobe;
    const garments = resolveOutfit(girl, wardrobe).garments;
    const pants = garments.find((g) => g.slot === 'pants')!;
    for (const v of ['front', 'back'] as const) {
      const rep = pants.views[v]!.pieces.filter((p) => p.replaces).map((p) => p.bone).sort();
      assert.deepEqual(rep, ['leg_l', 'leg_r', 'shin_l', 'shin_r'], v);
    }
    const front = composeViewNodes(girl.rig!.views.front!.nodes, garments, 'front', { order: girl.layerOrder?.front ?? null }).nodes as Array<PuppetRigNodeData & { replacedBy?: string }>;
    const by = Object.fromEntries(front.filter((n) => n.replacedBy).map((n) => [n.id, n.replacedBy!.replace(`${GIRL}_`, '')]));
    assert.equal(by['leg_l'], 'pants');
    assert.equal(by['leg_r'], 'pants');
    assert.ok(by['shin_l'] === 'pants' || by['shin_l'] === 'shoes');
    assert.equal(by['foot_l'], 'shoes');
    assert.equal(by['palm_r'], 'gloves');
    assert.equal(by['fingers_r'], 'gloves');
    assert.equal(by['torso'], undefined, 'her bare midriff stays');
    assert.equal(by['head'], undefined, 'hair never replaces the face');
  });

  it('the renderer skips replaced parts and draws them again when the garment is off', async (t) => {
    const repo = new DataRepository(process.cwd());
    const girl = repo.loadScope('merged').puppets.puppets.find((p) => p.id === GIRL);
    if (!girl) { t.skip('no legacy Girl start puppet in data/playground'); return; }
    installSoftCanvasGlobals(spriteResolver(process.cwd()));
    // @ts-expect-error — plain-JS studio modules
    const { renderPuppetFrame } = await import('../../packages/puppet-maker/ui/renderer.js');
    // @ts-expect-error — plain-JS studio modules
    const { restFrameFor } = await import('../../packages/puppet-maker/ui/playback.js');
    const garments = resolveOutfit(girl, loadPuppetAssets(repo, 'merged').wardrobe).garments;
    const drawn = (hidden: string[]) => {
      const c = new SoftCanvas(160, 200);
      const ctx = c.getContext();
      const seen: string[] = [];
      const orig = ctx.drawImage.bind(ctx);
      (ctx as unknown as { drawImage: (...a: unknown[]) => void }).drawImage = (img: unknown, ...a: unknown[]) => {
        seen.push(decodeURIComponent(String((img as { src?: string }).src ?? '')));
        (orig as (...x: unknown[]) => void)(img, ...a);
      };
      renderPuppetFrame(ctx, restFrameFor(girl), { puppet: girl, garments, hiddenLayers: new Set(hidden), cx: 80, groundY: 190, scaleFactor: 0.3, faceSets: [] });
      return seen.join('\n');
    };
    const worn = drawn([]);
    assert.ok(!/rig\/front_leg_l\.png/.test(worn), 'bare thigh not drawn under the trousers');
    assert.ok(/rig\/front_torso\.png/.test(worn), 'the torso (midriff) still is');
    assert.ok(/pants\/front_leg_l_body/.test(worn));
    assert.ok(/rig\/front_leg_l\.png/.test(drawn(['pants'])), 'trousers off: the bare thigh is back');
  });
});
