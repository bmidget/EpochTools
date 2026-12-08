import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createPuppetMakerServer } from '../../packages/puppet-maker/src/server.ts';
import { Painter, ellipsePath, hex, polyPath } from '../../packages/puppet-maker/src/art/vector.ts';
import { encodePng } from '../../packages/puppet-maker/src/spriteImport/raster.ts';

/** The Create / Edit studio API, run against a temporary copy of data/. */

function tempRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'puppet-studio-'));
  fs.cpSync(path.resolve('data'), path.join(root, 'data'), { recursive: true });
  return root;
}

async function withServer<T>(root: string, fn: (base: string) => Promise<T>): Promise<T> {
  const server = createPuppetMakerServer(root);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  try {
    return await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

const json = (body: unknown, method = 'POST') => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('Puppet Maker — studio API', () => {
  it('serves the single Create / Edit workspace and the engine modules type-stripped', async () => {
    const root = tempRepo();
    try {
      await withServer(root, async (base) => {
        const html = await (await fetch(`${base}/`)).text();
        assert.match(html, /Puppet Maker/);
        assert.match(html, /id="libraryBtn"/);
        assert.match(html, /id="aiBtn"/);
        assert.doesNotMatch(html, /Rig Tester/, 'one mode: no separate tester');
        for (const f of ['app.js', 'importer.js', 'renderer.js', 'playback.js', 'props.js', 'ai.js', 'sections/index.js', 'sections/outfit.js', 'sections/face.js', 'sections/animate.js', 'app.css']) {
          assert.equal((await fetch(`${base}/ui/${f}`)).status, 200, f);
        }
        assert.equal((await fetch(`${base}/src/server.ts`)).status, 404, 'server code is never served');
        assert.equal((await fetch(`${base}/src/rig.ts`)).status, 200);
        const src = await fetch(`${base}/src/engine/clips.ts`);
        assert.equal(src.status, 200);
        assert.match(src.headers.get('content-type') ?? '', /javascript/);
        const code = await src.text();
        assert.match(code, /export function sampleClip/);
        assert.doesNotMatch(code, /: AnimationClip\b/, 'type annotations are stripped');
        assert.equal((await fetch(`${base}/src/../../../shared/src/repository.ts`)).status, 404);
        assert.equal((await fetch(`${base}/src/%2e%2e/%2e%2e/package.json`)).status, 404);
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('lists assets, the library and puppets; reports animation-set coverage', async () => {
    const root = tempRepo();
    try {
      await withServer(root, async (base) => {
        const assets = await (await fetch(`${base}/api/assets`)).json();
        assert.ok(assets.clips.length >= 25);
        assert.ok(assets.animationSet.slots.length >= 25);
        assert.ok(assets.faceSets.some((s: { feature: string }) => s.feature === 'nose'));
        assert.ok(assets.props.some((p: { kind: string }) => p.kind === 'door'));
        assert.ok(assets.heldItems.some((i: { id: string }) => i.id === 'iron_sword'));
        assert.ok(assets.presets.some((p: { id: string }) => p.id === 'walk_natural'));
        const lib = await (await fetch(`${base}/api/library`)).json();
        const mort = lib.puppets.find((p: { id: string }) => p.id === 'mortimer');
        assert.equal(mort.editable, 'readonly');
        assert.equal(mort.composition, 'single_image');
        const p = await (await fetch(`${base}/api/puppets/bear`)).json();
        assert.ok(p.puppet.rig.views.front.nodes.length > 5, 'master rigs come with their rig.json');
        assert.equal((await fetch(`${base}/api/puppets/nobody`)).status, 404);
        const cov = await (await fetch(`${base}/api/puppets/mortimer/coverage`)).json();
        assert.equal(cov.summary.missing, 0);
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('saves, overrides and deletes clips in the playground only', async () => {
    const root = tempRepo();
    try {
      await withServer(root, async (base) => {
        const clip = { id: 'pg_bow', name: 'Bow', category: 'emote', loop: false, stops: [{ move: 0, hold: 0.2, pose: {} }, { move: 0.4, hold: 0.3, pose: { torso: 30, head: 15 } }], markers: [] };
        assert.equal((await fetch(`${base}/api/clips/pg_bow`, json({ ...clip, stops: [] }, 'PUT'))).status, 400);
        assert.equal((await fetch(`${base}/api/clips/other`, json(clip, 'PUT'))).status, 400, 'id must match the URL');
        assert.equal((await fetch(`${base}/api/clips/pg_bow`, json(clip, 'PUT'))).status, 200);
        let assets = await (await fetch(`${base}/api/assets`)).json();
        assert.equal(assets.clips.find((c: { id: string }) => c.id === 'pg_bow').origin, 'playground');
        // editing a master clip writes a playground override with the same id; master stays untouched
        const masterFile = path.join(root, 'data/master/Sprites/Animations/clips.json');
        const before = fs.readFileSync(masterFile, 'utf8');
        const idle = assets.clips.find((c: { id: string }) => c.id === 'idle');
        assert.equal((await fetch(`${base}/api/clips/idle`, json({ ...idle, name: 'Idle (mine)', origin: undefined }, 'PUT'))).status, 200);
        assets = await (await fetch(`${base}/api/assets`)).json();
        assert.equal(assets.clips.find((c: { id: string }) => c.id === 'idle').name, 'Idle (mine)');
        assert.equal(fs.readFileSync(masterFile, 'utf8'), before);
        const master = await (await fetch(`${base}/api/assets?scope=master`)).json();
        assert.notEqual(master.clips.find((c: { id: string }) => c.id === 'idle').name, 'Idle (mine)');
        assert.equal((await fetch(`${base}/api/clips/pg_bow`, { method: 'DELETE' })).status, 200);
        assert.equal((await fetch(`${base}/api/clips/walk_forever`, { method: 'DELETE' })).status, 404);
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('edits puppet-level fields of playground puppets; masters stay read-only', async () => {
    const root = tempRepo();
    try {
      await withServer(root, async (base) => {
        assert.equal((await fetch(`${base}/api/puppets/mortimer/meta`, json({ bodyType: 'stout' }, 'PUT'))).status, 403);
        const id = 'pg_clockwork_knight';
        const bad = await fetch(`${base}/api/puppets/${id}/meta`, json({ replaces: 'nobody' }, 'PUT'));
        assert.equal(bad.status, 400);
        const badFace = await fetch(`${base}/api/puppets/${id}/meta`, json({ features: { eyes: { set: 'mouth_cat', x: 0.5, y: 0.5, size: 1, width: 1 } } }, 'PUT'));
        assert.equal(badFace.status, 400);
        const ok = await (await fetch(`${base}/api/puppets/${id}/meta`, json({ replaces: 'mortimer', features: { eyes: { set: 'eyes_round', x: 0.5, y: 0.5, size: 1, width: 1, spacing: 0.3 } }, animations: { wave: 'victory' } }, 'PUT'))).json();
        assert.equal(ok.puppet.replaces, 'mortimer');
        const lib = await (await fetch(`${base}/api/library`)).json();
        assert.equal(lib.puppets.find((p: { id: string }) => p.id === 'mortimer').replacedBy, id);
        const cleared = await (await fetch(`${base}/api/puppets/${id}/meta`, json({ replaces: null }, 'PUT'))).json();
        assert.equal(cleared.puppet.replaces, undefined);
        // height in feet & inches (+ where the head ends) drives the world size
        const hero = 'pg_hero_man';
        assert.equal((await fetch(`${base}/api/puppets/${hero}/meta`, json({ height: { feet: 5, inches: 14 } }, 'PUT'))).status, 400);
        const tall = await (await fetch(`${base}/api/puppets/${hero}/meta`, json({ height: { feet: 6, inches: 2 }, crown: 500 }, 'PUT'))).json();
        assert.deepEqual(tall.puppet.height, { feet: 6, inches: 2 });
        assert.equal(tall.puppet.rig.crown, 500);
        const want = 74 * 0.0254 * (tall.puppet.rig.height / 500);
        assert.ok(Math.abs(tall.puppet.size.height - want) < 0.001, `${tall.puppet.size.height} vs ${want}`);
        assert.ok(Math.abs(tall.puppet.rig.pixelsPerUnit - tall.puppet.rig.height / tall.puppet.size.height) < 0.1);
        const saved = JSON.parse(fs.readFileSync(path.join(root, 'data/playground/sprites/puppets.json'), 'utf8')).puppets.find((x: { id: string }) => x.id === hero);
        assert.equal(saved.size.height, tall.puppet.size.height);
        const reset = await (await fetch(`${base}/api/puppets/${hero}/meta`, json({ crown: null }, 'PUT'))).json();
        assert.equal(reset.puppet.rig.crown, undefined);
        assert.equal((await fetch(`${base}/api/puppets/mortimer/edit`, { method: 'POST' })).status, 403);
        assert.equal((await fetch(`${base}/api/puppets/${id}/edit`, { method: 'POST' })).status, 409, 'no import recipe to reopen');
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('turns a face sheet into a playground face set (dry run, then save)', async () => {
    const root = tempRepo();
    try {
      await withServer(root, async (base) => {
        const p = new Painter(300, 300);
        p.fill(polyPath([[0, 0], [300, 0], [300, 300], [0, 300]]), hex('#ffffff'));
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) p.fill(ellipsePath(50 + c * 100, 50 + r * 100, 20, 14 + r * 3), hex('#5b2121'));
        const dataBase64 = Buffer.from(encodePng(p.img)).toString('base64');
        const dry = await (await fetch(`${base}/api/face-sets/from-sheet`, json({ dataBase64, feature: 'mouth', id: 'mouth_blob' }))).json();
        assert.equal(dry.saved, false);
        assert.equal(dry.cells.length, 9);
        assert.equal(fs.existsSync(path.join(root, 'data/playground/sprites/FaceParts/mouth_blob')), false);
        assert.equal((await fetch(`${base}/api/face-sets/from-sheet`, json({ dataBase64, feature: 'mouth', id: 'eyes_round', save: true }))).status, 409, 'built-in ids are protected');
        const saved = await (await fetch(`${base}/api/face-sets/from-sheet`, json({ dataBase64, feature: 'mouth', id: 'mouth_blob', name: 'Blob', save: true }))).json();
        assert.equal(saved.saved, true);
        assert.ok(fs.existsSync(path.join(root, 'data/playground/sprites/FaceParts/mouth_blob/happy.png')));
        const assets = await (await fetch(`${base}/api/assets`)).json();
        assert.equal(assets.faceSets.find((s: { id: string }) => s.id === 'mouth_blob').origin, 'playground');
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('imports a layered sheet, saves garments to the wardrobe and reopens the puppet for editing', async () => {
    const root = tempRepo();
    try {
      await withServer(root, async (base) => {
        const created = await (await fetch(`${base}/api/import/sessions`, json({ libraryPath: 'Examples/hero-woman-full-example.jpg' }))).json();
        const s = (sub: string) => `${base}/api/import/sessions/${created.id}${sub}`;
        assert.deepEqual(created.settings.meta.height, { feet: 5, inches: 8 }, 'new imports start at 5′ 8″');
        await fetch(s('/settings'), json({ output: { id: 'pg_api_hero', name: 'API hero' }, meta: { bodyType: 'curvy', features: { mouth: { set: 'mouth_cat', x: 0.55, y: 0.7, size: 1, width: 1 } } } }, 'PUT'));
        const layers = await (await fetch(s('/layers'))).json();
        assert.equal(layers.layered, true);
        assert.ok(layers.garments.length >= 6);
        assert.equal((await fetch(s(`/island/${layers.tags[0].islandId}.png`))).status, 200);
        // zone map of a garment (tint per zone, part boundaries) for the zone painter
        const zones = await (await fetch(s('/zones/hair/front'))).json();
        assert.deepEqual(zones.bones, ['head']);
        assert.match(zones.png, /^data:image\/png;base64,/);
        assert.deepEqual(Object.keys(zones.colors).sort(), ['behind', 'body', 'front', 'under']);
        assert.equal((await fetch(s('/zones/nothing/front'))).status, 404);
        // a painted zone stroke is part of the recipe
        const head = layers.garments.find((x: { slot: string }) => x.slot === 'hair').views.front.pieces[0];
        const lasso = [{ x: head.origin.x - 500, y: head.origin.y - 500 }, { x: head.origin.x + 2000, y: head.origin.y - 500 }, { x: head.origin.x + 2000, y: head.origin.y + 2000 }, { x: head.origin.x - 500, y: head.origin.y + 2000 }];
        await fetch(s('/settings'), json({ layers: { bands: { 'hair:front': { mode: 'body', strokes: [{ band: 'front', polygon: lasso }] } }, stiff: { hair: true } } }, 'PUT'));
        const painted = await (await fetch(s('/layers'))).json();
        const hairBands = painted.garments.find((x: { slot: string }) => x.slot === 'hair').views.front.pieces.map((pc: { band: string }) => pc.band);
        assert.deepEqual([...new Set(hairBands)], ['front']);
        await fetch(s('/settings'), json({ layers: { bands: { 'hair:front': null }, stiff: { hair: null } } }, 'PUT'));
        const build = await (await fetch(s('/build'))).json();
        assert.equal(build.puppet.composition, 'layered');
        assert.equal(build.puppet.bodyType, 'curvy');
        assert.equal(build.puppet.features.mouth.set, 'mouth_cat');
        const g = build.garments[0];
        assert.match(g.spriteRoot, new RegExp(`^__import/${created.id}/g/`));
        const piece = g.views.front.pieces[0];
        assert.equal((await fetch(`${base}/api/sprite?path=${encodeURIComponent(`__import/${created.id}/7/g/${g.id}/${piece.sprite}.png`)}`)).status, 200);
        const saved = await (await fetch(s('/save'), { method: 'POST' })).json();
        assert.equal(saved.composition, 'layered');
        assert.ok(saved.garments.length >= 6);
        const wardrobe = JSON.parse(fs.readFileSync(path.join(root, 'data/playground/sprites/Wardrobe/wardrobe.json'), 'utf8'));
        for (const id of saved.garments) {
          const def = wardrobe.garments.find((x: { id: string }) => x.id === id);
          assert.equal(def.spriteRoot, `Wardrobe/${id}`);
          for (const pc of def.views.front.pieces) assert.ok(fs.existsSync(path.join(root, 'data/playground/sprites', def.spriteRoot, `${pc.sprite}.png`)), pc.sprite);
        }
        const puppets = JSON.parse(fs.readFileSync(path.join(root, 'data/playground/sprites/puppets.json'), 'utf8'));
        const pup = puppets.puppets.find((x: { id: string }) => x.id === 'pg_api_hero');
        assert.equal(pup.composition, 'layered');
        assert.deepEqual(Object.values(pup.outfit).sort(), [...saved.garments].sort());
        // editing a saved puppet resumes its recipe in an import session
        const edit = await (await fetch(`${base}/api/puppets/pg_api_hero/edit`, { method: 'POST' })).json();
        assert.equal(edit.savedAs, 'pg_api_hero');
        assert.equal(edit.settings.output.id, 'pg_api_hero');
        assert.equal(edit.settings.meta.bodyType, 'curvy');
        // deleting a playground puppet removes it from puppets.json and deletes Imported/<id>; master puppets are protected
        assert.equal((await fetch(`${base}/api/puppets/mortimer`, { method: 'DELETE' })).status, 403);
        assert.equal((await fetch(`${base}/api/puppets/no_such_puppet`, { method: 'DELETE' })).status, 404);
        const delRes = await fetch(`${base}/api/puppets/pg_api_hero`, { method: 'DELETE' });
        assert.equal(delRes.status, 200);
        const afterDel = JSON.parse(fs.readFileSync(path.join(root, 'data/playground/sprites/puppets.json'), 'utf8'));
        assert.equal(afterDel.puppets.some((x: { id: string }) => x.id === 'pg_api_hero'), false);
        assert.equal(fs.existsSync(path.join(root, 'data/playground/sprites/Imported/pg_api_hero')), false);
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
