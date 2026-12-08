import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createPuppetMakerServer } from '../../packages/puppet-maker/src/server.ts';
import { checkRig } from '../../packages/puppet-maker/src/engine/rigCheck.ts';
import { isNearWhite, peelWhiteBorder, peelWhiteFringe } from '../../packages/puppet-maker/src/spriteImport/background.ts';
import { boneMap, defaultBands } from '../../packages/puppet-maker/src/spriteImport/garments.ts';
import { matchIslands } from '../../packages/puppet-maker/src/spriteImport/layout.ts';
import { type ImportSettings, SpriteImportPipeline } from '../../packages/puppet-maker/src/spriteImport/pipeline.ts';
import { createImage, decodePng } from '../../packages/puppet-maker/src/spriteImport/raster.ts';
import { remapIslandRefs } from '../../packages/puppet-maker/src/spriteImport/session.ts';

/**
 * Joint and placement tools on Girl start (docs/puppets/decisions.md D32, D33): cut / rig checks that
 * catch hand- or AI-placed seams, leftover generator white, stable island references, snapping and
 * "skin showing" checks for garments, and the API the studio uses for them.
 */

const GIRL = 'pg_ai_layers_mxc53jt6';
const DIR = path.resolve('data/playground/sprites/Imported', GIRL);
const HAS_GIRL = fs.existsSync(path.join(DIR, 'import.json'));
const recipe = HAS_GIRL ? (JSON.parse(fs.readFileSync(path.join(DIR, 'import.json'), 'utf8')) as { settings: ImportSettings }) : { settings: {} as ImportSettings };
const original = JSON.parse(fs.readFileSync(path.resolve('tests/puppet-maker/fixtures/girl-start-original.json'), 'utf8')) as { cut: ImportSettings['cut']; bands: Record<string, unknown> };
let pipe: SpriteImportPipeline | null = null;
const pipeline = () => (pipe ??= new SpriteImportPipeline(decodePng(new Uint8Array(fs.readFileSync(path.join(DIR, 'source.png'))))));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe('Joint tools — cut and rig checks (Girl start)', { skip: !HAS_GIRL && 'no legacy Girl start puppet in data/playground' }, () => {
  it('flags the seams Girl start was first saved with, and offers the automatic seams as the fix', () => {
    const s = clone(recipe.settings);
    s.cut = clone(original.cut);
    const p = pipeline();
    for (const v of ['front', 'back'] as const) {
      const st = p.cut(s, v)!;
      assert.ok(st.autoSeams && st.autoSeams.length >= 13, `${v}: the automatic cut to compare with`);
      assert.ok(st.checks.some((k) => k.level === 'bad'), `${v}: ${st.checks.map((k) => k.text).join(' | ')}`);
      assert.ok(st.checks.some((k) => k.fix === 'auto-seam'));
    }
    // the front view's right upper arm was a few scraps: its pair is far bigger
    assert.ok(p.cut(s, 'front')!.checks.some((k) => /arm_l is .*× the size of arm_r/.test(k.text)));
    // the back view's left upper arm took the upper back
    assert.ok(p.cut(s, 'back')!.checks.some((k) => /arm_l took part of the torso/.test(k.text)));
    // and the rig built from them has bones pointing the wrong way
    const bad = checkRig(p.rig(s).rig);
    assert.ok(bad.some((k) => k.level === 'bad' && k.node === 'shin_l' && k.view === 'back'), JSON.stringify(bad));
    assert.ok(bad.some((k) => k.node === 'torso' && k.view === 'front'), 'the pelvis ended up below the hips');
  });

  it('has clean seams (automatic, plus a V-shaped hip line drawn in front), and the saved puppet passes the rig check', () => {
    const p = pipeline();
    for (const v of ['front', 'back'] as const) {
      const st = p.cut(recipe.settings, v)!;
      // front: the drawn hip line makes the seams custom (compared with the automatic ones); back: automatic
      assert.equal(st.autoSeams === null, v === 'back', v);
      assert.deepEqual(st.checks, [], v);
    }
    const saved = JSON.parse(fs.readFileSync(path.resolve('data/playground/sprites/puppets.json'), 'utf8')).puppets.find((q: { id: string }) => q.id === GIRL);
    assert.deepEqual(checkRig(saved.rig), []);
    // fixing only the flagged seams of the original with their automatic versions clears the checks
    const s = clone(recipe.settings);
    s.cut = clone(original.cut);
    const st = p.cut(s, 'front')!;
    const flagged = new Set(st.checks.flatMap((k) => (k.seam ? [k.seam] : k.seams ?? [])));
    s.cut.front = { seams: [...st.seams.filter((x) => !flagged.has(x.id)), ...st.autoSeams!.filter((x) => flagged.has(x.id))] };
    assert.ok(!p.cut(s, 'front')!.checks.some((k) => k.level === 'bad'));
  });
});

describe('Leftover generator white', () => {
  it('peels near-white pixels off the outside and out of holes, keeping interior whites', () => {
    const img = createImage(20, 20);
    const core = new Uint8Array(400);
    for (let y = 2; y < 18; y++) {
      for (let x = 2; x < 18; x++) {
        const i = y * 20 + x;
        core[i] = 1;
        const ring = x < 4 || y < 4 || x > 15 || y > 15;
        const c = ring ? 250 : x === 10 && y === 10 ? 255 : 60; // white border, one white pixel inside
        img.data.set([c, c, c, 255], i * 4);
      }
    }
    assert.ok(isNearWhite(250, 248, 240) && !isNearWhite(245, 213, 192), 'skin is not white');
    const n = peelWhiteFringe(core, img, 3);
    assert.equal(n, 16 * 16 - 12 * 12, 'the two-pixel white ring is gone');
    assert.equal(core[10 * 20 + 10], 1, 'an interior highlight stays');
    // finished RGBA art (an item sprite): the same for a die-cut sticker border
    const art = createImage(20, 20);
    for (let i = 0; i < 400; i++) art.data.set([250, 250, 250, core[i] || (i % 20 >= 2 && i % 20 < 18 && i >= 40 && i < 360) ? 255 : 0], i * 4);
    for (let y = 4; y < 16; y++) for (let x = 4; x < 16; x++) art.data.set([40, 30, 20, 255], (y * 20 + x) * 4);
    peelWhiteBorder(art, 4);
    assert.equal(art.data[(3 * 20 + 3) * 4 + 3], 0, 'border cleared');
    assert.equal(art.data[(5 * 20 + 5) * 4 + 3], 255, 'art kept');
  });

  it('removes the leftover white of Girl start’s sheet (2 px) without eating the drawings', (t) => {
    if (!HAS_GIRL) { t.skip('no legacy Girl start puppet in data/playground'); return; }
    const p = pipeline();
    const lightEdge = (wf: number) => {
      const bg = p.background({ ...recipe.settings, background: { ...recipe.settings.background, whiteFringe: wf } });
      let n = 0;
      let fg = 0;
      const d = bg.cutout.data;
      for (let i = 0; i < d.length / 4; i++) {
        if (d[i * 4 + 3]! < 20) continue;
        fg++;
        if (Math.min(d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!) > 200) n++;
      }
      return { n, fg };
    };
    const before = lightEdge(0);
    const after = lightEdge(2);
    assert.equal(recipe.settings.background.whiteFringe, 2, 'the recipe keeps the setting');
    assert.ok(after.n < before.n * 0.6, `light px ${before.n} → ${after.n}`);
    assert.ok(after.fg > before.fg * 0.95, 'only a thin ring is removed');
  });

  it('keeps garment tags and fits on the same drawings when a background change renumbers islands', (t) => {
    if (!HAS_GIRL) { t.skip('no legacy Girl start puppet in data/playground'); return; }
    const p = pipeline();
    const s0 = { ...recipe.settings, background: { ...recipe.settings.background, whiteFringe: 0 } };
    const before = p.layout(s0).islands;
    const after = p.layout(recipe.settings).islands;
    const map = matchIslands(before, after);
    assert.ok([...map].some(([a, b]) => a !== b), 'the 2 px peel does renumber the glove row');
    for (const [a, b] of map) {
      const ba = before.find((i) => i.id === a)!.bounds;
      const bb = after.find((i) => i.id === b)!.bounds;
      assert.ok(Math.abs(ba.x - bb.x) <= 3 && Math.abs(ba.y - bb.y) <= 3, `${a} → ${b}`);
    }
    const s = clone(recipe.settings);
    s.layers!.tags = [{ islandId: [...map.keys()].find((a) => map.get(a) !== a)!, slot: 'gloves', view: 'front', side: 'l' }];
    s.layers!.fit = { [String(s.layers!.tags[0]!.islandId)]: { dx: 1, dy: 2, scale: 1 } };
    remapIslandRefs(s, map);
    const id = s.layers!.tags[0]!.islandId;
    assert.equal(id, map.get([...map.keys()].find((a) => map.get(a) === id)!));
    assert.deepEqual(Object.keys(s.layers!.fit!), [String(id)]);
  });
});

describe('Placement tools — snapping, pairs and "skin showing" (Girl start)', { skip: !HAS_GIRL && 'no legacy Girl start puppet in data/playground' }, () => {
  it('reports bare feet when a boot is placed too high, and snapping puts it back on the foot', () => {
    const p = pipeline();
    assert.deepEqual(p.coverage(recipe.settings), [], 'the saved placement covers feet, hands and legs');
    const tags = p.layerTags(recipe.settings);
    const boot = tags.find((t) => t.slot === 'shoes' && t.view === 'front' && t.side === 'l')!;
    const fits = p.garmentFits(recipe.settings);
    const s = clone(recipe.settings);
    s.layers!.fit = { ...(s.layers!.fit ?? {}), [boot.islandId]: { ...fits[boot.islandId]!, dy: fits[boot.islandId]!.dy - 40 } };
    const cov = p.coverage(s);
    assert.ok(cov.some((c) => c.bone === 'foot_l' && c.view === 'front'), JSON.stringify(cov));
    const snapped = p.snapFits(s, [boot.islandId]);
    assert.ok(Math.abs(snapped[boot.islandId]!.dy - fits[boot.islandId]!.dy) < 12, 'back on the ground');
    s.layers!.fit[boot.islandId] = snapped[boot.islandId]!;
    assert.ok(!p.coverage(s).some((c) => c.bone === 'foot_l'));
  });

  it('snaps keep the size and copying front → back carries it over', () => {
    const p = pipeline();
    const tags = p.layerTags(recipe.settings);
    const glove = tags.find((t) => t.slot === 'gloves' && t.view === 'front' && t.side === 'r')!;
    const s = clone(recipe.settings);
    s.layers!.fit = { ...(s.layers!.fit ?? {}), [glove.islandId]: { dx: 0, dy: 0, scale: 1.2, sx: 0.9, rot: 5 } };
    const snapped = p.snapFits(s, [glove.islandId])[glove.islandId]!;
    assert.equal(snapped.scale, 1.2);
    assert.equal(snapped.sx, 0.9);
    assert.equal(snapped.rot, 5);
    assert.notEqual(snapped.dx, 0, 'moved onto the hand');
    const copied = p.copyFits(s, 'gloves', 'front', 'back');
    const backR = tags.find((t) => t.slot === 'gloves' && t.view === 'back' && t.side === 'r')!;
    assert.equal(copied[backR.islandId]!.scale, 1.2, 'the matching side gets the size');
  });

  it('places the cloak’s hood over the shoulders by default, judged on where the drawing sits', () => {
    const p = pipeline();
    const map = boneMap(p.builtView(recipe.settings, 'front')!, p.source.width, p.source.height);
    const torso = map.bbox.get('torso')!;
    const high = defaultBands('jacket', 'cloak', 'front', map);
    const placed = defaultBands('jacket', 'cloak', 'front', map, { x: 0, y: torso.y + 20, width: 200, height: 300 });
    assert.equal(high.mode, 'split');
    assert.equal(placed.line, Math.round(torso.y + 20 + 300 * 0.16), 'the hood line follows the drawing');
    // Girl start: long hair hangs behind the arms, the hood is traced with a zone stroke
    const bands = recipe.settings.layers!.bands!;
    assert.equal((bands['hair:front'] as { drape?: string }).drape, 'behind');
    assert.ok(!Object.values(bands).some((b) => (b as { mode?: string }).mode === 'front'), 'no zone covers everything');
    assert.ok(Object.values(original.bands).some((b) => (b as { mode?: string }).mode === 'front'), 'the original drew the shirt over everything');
  });
});

describe('Joint & placement tools — studio API', { skip: !HAS_GIRL && 'no legacy Girl start puppet in data/playground' }, () => {
  function tempRepo(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'puppet-tools-'));
    fs.cpSync(path.resolve('data'), path.join(root, 'data'), { recursive: true });
    return root;
  }
  const json = (body: unknown, method = 'POST') => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('serves cut checks, placement proposals and saves held item profiles to the playground', async () => {
    const root = tempRepo();
    const server = createPuppetMakerServer(root);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      const ses = await (await fetch(`${base}/api/puppets/${GIRL}/edit`, json({}))).json();
      const sess = (sub: string) => `${base}/api/import/sessions/${ses.id}${sub}`;
      const cut = await (await fetch(sess('/cut/front'))).json();
      assert.deepEqual(cut.checks, [], 'the drawn hip line is not flagged');
      assert.ok(cut.seams.some((x: { id: string; drawn?: boolean }) => x.id === 'hip_l' && x.drawn));
      // hand-placed seams → checks + the automatic seams to compare with
      await fetch(sess('/settings'), json({ cut: { front: original.cut.front } }, 'PUT'));
      const bad = await (await fetch(sess('/cut/front'))).json();
      assert.ok(bad.checks.length > 0 && bad.autoSeams.length > 0);
      const build = await (await fetch(sess('/build'))).json();
      assert.ok(build.rigChecks.some((k: { view: string }) => k.view === 'front'), 'the hand-placed front seams leave a rig problem');
      assert.ok(build.views[0].grips.hand_r.axis !== undefined && build.views[0].fingers.hand_r.length >= 3);
      // snapping is a proposal: it does not change the recipe by itself
      const before = (await (await fetch(sess(''))).json()).settings;
      const snap = await (await fetch(sess('/layers/snap'), json({}))).json();
      assert.ok(Object.keys(snap.fit).length >= 10);
      assert.deepEqual((await (await fetch(sess(''))).json()).settings, before);
      const copy = await fetch(sess('/layers/copy-fit'), json({ garment: 'shoes', from: 'front', to: 'back' }));
      assert.equal(copy.status, 200);
      assert.equal((await fetch(sess('/layers/copy-fit'), json({ garment: 'shoes' }))).status, 400);
      const layers = await (await fetch(sess('/layers'))).json();
      assert.ok(Array.isArray(layers.coverage) && Array.isArray(layers.zoneWarnings));
      // held item profiles: saved to the playground, override the master one in the merged assets
      const assets = await (await fetch(`${base}/api/assets`)).json();
      const sword = assets.heldItems.find((i: { id: string }) => i.id === 'iron_sword');
      sword.held.angle = 12;
      const put = await fetch(`${base}/api/held-items/iron_sword`, json(sword, 'PUT'));
      assert.equal(put.status, 200);
      const again = (await (await fetch(`${base}/api/assets`)).json()).heldItems.find((i: { id: string }) => i.id === 'iron_sword');
      assert.equal(again.held.angle, 12);
      assert.equal(again.origin, 'playground');
      assert.ok(fs.existsSync(path.join(root, 'data/playground/sprites/Props/props.json')));
      const bad2 = await fetch(`${base}/api/held-items/iron_sword`, json({ ...sword, held: { ...sword.held, height: 0 } }, 'PUT'));
      assert.equal(bad2.status, 400);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
