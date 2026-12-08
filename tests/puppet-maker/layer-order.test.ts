import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DataRepository } from '../../shared/src/repository.ts';
import { loadPuppetAssets } from '../../shared/src/puppetAssets.ts';
import type { GarmentDefinition, PuppetRigNodeData } from '../../shared/src/schemas.ts';
import { resolveLimbDepths } from '../../packages/puppet-maker/src/engine/clips.ts';
import { composeViewNodes, normalizeLayerOrder, resolveOutfit, slotRankIn } from '../../packages/puppet-maker/src/engine/layers.ts';
import { createPuppetMakerServer } from '../../packages/puppet-maker/src/server.ts';
import { checkCut } from '../../packages/puppet-maker/src/spriteImport/seamCheck.ts';
import { mirrorView } from '../../packages/puppet-maker/src/spriteImport/assemble.ts';
import { SoftCanvas, installSoftCanvasGlobals, spriteResolver } from '../../packages/puppet-maker/scripts/lib/softCanvas.ts';
import { createMask } from '../../packages/puppet-maker/src/spriteImport/raster.ts';

/**
 * Draw order you can edit (docs/puppets/layers-and-outfits.md#draw-order,
 * animation-clips.md#limb-depth): a puppet's own clothing layer order per view, the rig's limb rules
 * (an arm that stays in front while walking, the front leg) and freehand seams.
 */

const GIRL = 'pg_ai_layers_mxc53jt6';
const repo = new DataRepository(process.cwd());
const assets = loadPuppetAssets(repo, 'merged');
const girl = () => repo.loadScope('merged').puppets.puppets.find((p) => p.id === GIRL)!;

describe('Clothing layer order per puppet & view', () => {
  it('ranks slots by the puppet’s order and fills in slots it leaves out', () => {
    const order = ['base', 'pants', 'shoes', 'shirt', 'hair', 'jacket', 'gloves', 'hat'];
    assert.ok(slotRankIn(order, 'hair') < slotRankIn(order, 'jacket'));
    assert.ok(slotRankIn(null, 'hair') > slotRankIn(null, 'jacket'), 'default: hair over the jacket');
    const part = normalizeLayerOrder(['hair', 'jacket']);
    assert.equal(part.length, 8, 'every slot is present');
    assert.ok(part.indexOf('hair') < part.indexOf('jacket'), 'the custom part keeps its order');
    assert.ok(part.indexOf('base') < part.indexOf('pants') && part.indexOf('shirt') < part.indexOf('hair'), 'the rest keeps the default order');
    const junk = normalizeLayerOrder(['jacket', 'hair', 'nope', 'jacket']);
    assert.equal(new Set(junk).size, 8);
    assert.ok(!junk.includes('nope' as never) && junk.indexOf('jacket') < junk.indexOf('hair'));
  });

  it('puts Girl start’s long hair behind the cloak’s cape in the front view only', (t) => {
    const p = girl();
    if (!p) { t.skip('no legacy Girl start puppet in data/playground'); return; }
    assert.deepEqual(p.layerOrder?.front, ['base', 'pants', 'shoes', 'shirt', 'hair', 'jacket', 'gloves', 'hat']);
    const garments = resolveOutfit(p, assets.wardrobe).garments as GarmentDefinition[];
    const behind = (view: 'front' | 'back', order?: string[]) =>
      composeViewNodes(p.rig!.views[view]!.nodes, garments, view, { order }).nodes.filter((n) => n.band === 'behind').map((n) => n.layer);
    assert.deepEqual(behind('front'), ['jacket', 'hair'], 'default stack: the hair over the cape');
    assert.deepEqual(behind('front', p.layerOrder!.front), ['hair', 'jacket'], 'her order: the cape over the hair');
  });
});

describe('Limb rules (rig limbDepth)', () => {
  const none = { arm_l: 'rig', arm_r: 'rig', leg_l: 'rig', leg_r: 'rig' } as const;
  const explicit = { arm_l: false, arm_r: false, leg_l: false, leg_r: false };

  it('resolves fixed, swinging and clip depths with the clip’s explicit depth winning', () => {
    assert.equal(resolveLimbDepths({}), null, 'no rules, no clip: the rig order');
    const fixed = resolveLimbDepths({ rules: { arm_l: 'front', leg_r: 'front' } })!;
    assert.equal(fixed.arm_l, 'front');
    assert.equal(fixed.leg_r, 'front');
    assert.equal(fixed.arm_r, 'rig');
    // swing: forward → in front, back → behind; the back view flips it (the back hides what is in front)
    assert.equal(resolveLimbDepths({ rules: { arm_r: 'swing' }, swing: { arm_r: 20 } })!.arm_r, 'front');
    assert.equal(resolveLimbDepths({ rules: { arm_r: 'swing' }, swing: { arm_r: -25 } })!.arm_r, 'back');
    assert.equal(resolveLimbDepths({ rules: { arm_r: 'swing' }, swing: { arm_r: -25 }, view: 'back' })!.arm_r, 'front');
    assert.equal(resolveLimbDepths({ rules: { arm_r: 'swing' }, swing: { arm_r: 2 } }), null, 'hanging: rig order');
    // a rule beats the clip's automatic depth, the clip's explicit depth beats the rule
    const clip = { depth: { ...none, arm_l: 'back' as const }, depthExplicit: { ...explicit } };
    assert.equal(resolveLimbDepths({ rules: { arm_l: 'front' }, clip })!.arm_l, 'front');
    assert.equal(resolveLimbDepths({ rules: { arm_l: 'front' }, clip: { ...clip, depthExplicit: { ...explicit, arm_l: true } } })!.arm_l, 'back');
  });

  it('keeps Girl start’s far arm in front of the body while she walks (real renderer)', async (t) => {
    const p = girl();
    if (!p) { t.skip('no legacy Girl start puppet in data/playground'); return; }
    assert.deepEqual(p.rig!.views.front!.limbDepth, { arm_l: 'front', arm_r: 'swing', leg_r: 'front' });
    installSoftCanvasGlobals(spriteResolver(process.cwd()));
    // @ts-expect-error — plain-JS studio modules
    const { drawClipScene } = await import('../../packages/puppet-maker/ui/scene.js');
    // @ts-expect-error — plain-JS studio modules
    const { Player } = await import('../../packages/puppet-maker/ui/playback.js');
    const { ActionChoreographer } = await import('../../packages/puppet-maker/src/choreographer.ts');
    const preset = ActionChoreographer.getPresetSequences().find((s) => s.id === 'walk_natural')!;
    const garments = resolveOutfit(p, assets.wardrobe).garments;
    const orderAt = (pup: typeof p, t: number) => {
      const player = new Player(pup, { kind: 'preset', preset: { ...preset } }, { view: 'front' });
      let out = player.step(0);
      for (let k = 0; k * (1 / 30) < t; k++) out = player.step(1 / 30);
      let ids: string[] = [];
      const c = new SoftCanvas(120, 150);
      drawClipScene(c.getContext(), { puppet: pup, clip: null, t, frame: out.frame, view: 'front', garments, faceSets: [], props: [], width: 120, height: 150, extra: { overlay: (_ctx: unknown, info: { nodes: PuppetRigNodeData[] }) => { ids = info.nodes.filter((n) => n.sprite).map((n) => n.id); } } });
      return ids;
    };
    // sample the stride: the left forearm is always drawn over the torso with her rules, not without
    const without = JSON.parse(JSON.stringify(p));
    delete without.rig.views.front.limbDepth;
    let behindWithout = 0;
    for (const t of [0.5, 0.9, 1.3, 1.7]) {
      const withRules = orderAt(p, t);
      assert.ok(withRules.indexOf('forearm_l') > withRules.indexOf('torso'), `t=${t}: forearm_l in front`);
      const plain = orderAt(without, t);
      if (plain.indexOf('forearm_l') < plain.indexOf('torso')) behindWithout++;
      assert.ok(withRules.indexOf('leg_r') > withRules.indexOf('leg_l'), 'the right leg is the front leg');
    }
    assert.equal(behindWithout, 4, 'the rig order alone tucks it behind the body');
  });

  it('mirrors the rules with the view (left ↔ right)', () => {
    const src = { view: 'front', parts: [], hands: {}, handParents: {}, groundY: 0, originX: 50, topY: 0, limbs: { arm_l: 'front', leg_r: 'front' } } as never;
    const m = mirrorView(src, 'back', true);
    assert.deepEqual(m.limbs, { arm_r: 'front', leg_l: 'front' });
  });
});

describe('Freehand seams', () => {
  it('does not flag a drawn curve as "far from the automatic cut", still checks that it cuts across', () => {
    const mask = createMask(100, 100);
    for (let y = 10; y < 90; y++) for (let x = 30; x < 70; x++) mask.data[y * 100 + x] = 255;
    const auto = [{ id: 'knee_l', points: [{ x: 25, y: 50 }, { x: 75, y: 50 }], extendStart: true, extendEnd: true }];
    const moved = { id: 'knee_l', points: [{ x: 25, y: 70 }, { x: 50, y: 75 }, { x: 75, y: 70 }], extendStart: true, extendEnd: true };
    assert.ok(checkCut({ mask, seams: [moved], autoSeams: auto, cut: null, figureHeight: 80 }).some((k) => k.fix === 'auto-seam'));
    assert.deepEqual(checkCut({ mask, seams: [{ ...moved, drawn: true }], autoSeams: auto, cut: null, figureHeight: 80 }), []);
    const short = { id: 'knee_l', points: [{ x: 40, y: 60 }, { x: 50, y: 62 }], extendStart: false, extendEnd: false, drawn: true };
    assert.ok(checkCut({ mask, seams: [short], autoSeams: auto, cut: null, figureHeight: 80 }).some((k) => /cut all the way across/.test(k.text)));
  });

  it('keeps Girl start’s V-shaped hip line (drawn along the groin) in her recipe', (t) => {
    const recPath = path.resolve('data/playground/sprites/Imported', GIRL, 'import.json');
    if (!fs.existsSync(recPath)) {
      t.skip('no legacy Girl start puppet in data/playground');
      return;
    }
    const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
    const hip = rec.settings.cut.front.seams.find((s: { id: string }) => s.id === 'hip_l');
    assert.equal(hip.drawn, true);
    assert.ok(hip.points.length >= 3 && hip.points[0].y < hip.points[hip.points.length - 1].y, 'runs down from the hip to the crotch');
  });
});

describe('Layer order — meta API', () => {
  it('saves a layer order on a playground puppet and refuses unknown layers', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'layer-order-'));
    fs.cpSync(path.resolve('data'), path.join(root, 'data'), { recursive: true });
    const server = createPuppetMakerServer(root);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const put = (body: unknown) => fetch(`${base}/api/puppets/pg_mortimer/meta`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    try {
      const ok = await put({ layerOrder: { front: ['base', 'pants', 'shoes', 'shirt', 'hair', 'jacket', 'gloves', 'hat'] } });
      assert.equal(ok.status, 200);
      assert.deepEqual((await ok.json()).puppet.layerOrder.front.slice(4, 6), ['hair', 'jacket']);
      assert.equal((await put({ layerOrder: { front: ['cape'] } })).status, 400);
      assert.equal((await put({ layerOrder: { side: ['hair'] } })).status, 400);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

