import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createPuppetMakerServer } from '../../packages/puppet-maker/src/server.ts';
import { createImage, encodePng } from '../../packages/puppet-maker/src/spriteImport/raster.ts';

/**
 * HTTP API of the "Sprite from Image" wizard, run against a temporary copy of
 * data/ so saving never touches the real playground.
 */

function tempRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'puppet-import-'));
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

const json = (body: unknown, method = 'POST') => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const isPngBytes = (b: ArrayBuffer) => {
  const u = new Uint8Array(b);
  return u[0] === 137 && u[1] === 80 && u[2] === 78 && u[3] === 71;
};

describe('Puppet Maker — Sprite from Image API', () => {
  it('serves the single Create / Edit studio (build steps, outfit, face, animations)', async () => {
    const root = tempRepo();
    try {
      await withServer(root, async (base) => {
        const html = await (await fetch(`${base}/`)).text();
        assert.match(html, /Puppet Maker/);
        assert.match(html, /New from image/);
        assert.match(html, /EventSource\('\/api\/hot-reload'\)/);
        for (const f of ['app.js', 'importer.js', 'renderer.js', 'sheetview.js', 'seamguide.js', 'bodyplans.js', 'artguide.js', 'app.css']) {
          const res = await fetch(`${base}/ui/${f}`);
          assert.equal(res.status, 200, f);
        }
        assert.equal((await fetch(`${base}/ui/..%2Fsrc%2Fserver.ts`)).status, 404);
        assert.equal((await fetch(`${base}/ui/index.html`)).status, 404);
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('runs the full import flow and saves a playground puppet', async () => {
    const root = tempRepo();
    const masterPuppets = fs.readFileSync(path.join(root, 'data/master/BaseCampaign/puppets.json'), 'utf8');
    try {
      let sessionId = '';
      await withServer(root, async (base) => {
        const lib = await (await fetch(`${base}/api/import/library`)).json();
        assert.ok(lib.items.some((i: { path: string }) => i.path === 'Characters/mortimer/mortimer_sheet.jpg'));

        // path traversal is rejected
        const bad = await fetch(`${base}/api/import/sessions`, json({ libraryPath: '../../package.json' }));
        assert.equal(bad.status, 404);

        const created = await (await fetch(`${base}/api/import/sessions`, json({ libraryPath: 'Characters/mortimer/mortimer_sheet.jpg' }))).json();
        sessionId = created.id;
        assert.match(sessionId, /^[a-z0-9]+$/);
        assert.equal(created.width, 1024);
        assert.equal(created.analysis.detectedMode, 'checker');
        assert.equal(created.settings.output.id, 'pg_mortimer');
        const s = (sub: string) => `${base}/api/import/sessions/${sessionId}${sub}`;

        // settings round-trip (stored outside data/, so no hot reload)
        const put = await (await fetch(s('/settings'), json({ background: { tolerance: 30 } }, 'PUT'))).json();
        assert.equal(put.settings.background.tolerance, 30);
        const bg = await (await fetch(s('/background'))).json();
        assert.equal(bg.stats.tolerance, 30);
        assert.ok(fs.existsSync(path.join(root, '.studio-cache', 'sprite-import', sessionId, 'session.json')));

        assert.ok(isPngBytes(await (await fetch(s('/cutout.png'))).arrayBuffer()));
        assert.ok(isPngBytes(await (await fetch(s('/source.png'))).arrayBuffer()));

        const layout = await (await fetch(s('/layout'))).json();
        assert.equal(layout.assignments.filter((a: { role: string; view: string }) => a.role === 'figure' && a.view !== 'ignore').length, 2);
        assert.ok(isPngBytes(await (await fetch(s('/layout-map.png'))).arrayBuffer()));

        const cut = await (await fetch(s('/cut/front'))).json();
        assert.deepEqual(cut.seams.map((x: { id: string }) => x.id).sort(), [
          'ankle_l', 'ankle_r', 'crotch', 'elbow_l', 'elbow_r', 'hip_l', 'hip_r', 'knee_l', 'knee_r', 'neck', 'shoulder_l', 'shoulder_r',
        ]);
        assert.equal(cut.roles.length, 12);
        const joint = await (await fetch(s('/cut/front/joint/wrist_l'))).json();
        assert.equal(joint.seam.id, 'wrist_l');
        assert.ok(isPngBytes(await (await fetch(s('/cut/front.png'))).arrayBuffer()));

        const build = await (await fetch(s('/build'))).json();
        assert.equal(build.puppet.rig.spriteRoot, `__import/${sessionId}`);
        assert.ok(build.sprites.some((sp: { name: string }) => sp.name === 'front_torso'));
        assert.ok(isPngBytes(await (await fetch(s('/sprites/front_torso.png?max=64'))).arrayBuffer()));
        const draftSprite = await fetch(`${base}/api/sprite?path=${encodeURIComponent(`__import/${sessionId}/3/back_head.png`)}`);
        assert.equal(draftSprite.status, 200);

        // the draft puppet animates through the normal sampling endpoint
        const frames = await (await fetch(`${base}/api/sample`, json({ presetId: 'jump_cycle', fps: 20, puppet: build.puppet }))).json();
        assert.ok(Array.isArray(frames) && frames.length >= 15);

        const variants = await (await fetch(s('/variants'))).json();
        assert.ok(variants.variants.length >= 5);
        assert.match(variants.variants[0].png, /^data:image\/png;base64,/);

        // save guards
        await fetch(s('/settings'), json({ output: { id: 'mortimer' } }, 'PUT'));
        assert.equal((await fetch(s('/save'), { method: 'POST' })).status, 409, 'master ids are protected');
        await fetch(s('/settings'), json({ output: { id: 'Bad Id!' } }, 'PUT'));
        assert.equal((await fetch(s('/save'), { method: 'POST' })).status, 400);
        await fetch(s('/settings'), json({ output: { id: 'pg_mortimer_import', name: 'Mortimer (import)' } }, 'PUT'));
        const saved = await (await fetch(s('/save'), { method: 'POST' })).json();
        assert.equal(saved.ok, true);
        assert.equal(saved.puppetId, 'pg_mortimer_import');

        const dir = path.join(root, 'data/playground/sprites/Imported/pg_mortimer_import');
        assert.ok(fs.existsSync(path.join(dir, 'rig/front_torso.png')));
        assert.ok(fs.existsSync(path.join(dir, 'rig/back_arm_l.png')));
        assert.ok(fs.existsSync(path.join(dir, 'source.png')));
        const recipe = JSON.parse(fs.readFileSync(path.join(dir, 'import.json'), 'utf8'));
        assert.equal(recipe.settings.background.tolerance, 30);

        // the saved puppet shows up in the merged scope (and its sprites are served), never in master
        const merged = await (await fetch(`${base}/api/puppets?scope=merged`)).json();
        const pup = merged.puppets.find((p: { id: string }) => p.id === 'pg_mortimer_import');
        assert.ok(pup);
        assert.equal(pup.origin, 'playground');
        assert.ok(pup.rig.views.front.nodes.length >= 9);
        const spr = await fetch(`${base}/api/sprite?path=${encodeURIComponent('Imported/pg_mortimer_import/rig/front_head.png')}`);
        assert.equal(spr.status, 200);
        const master = await (await fetch(`${base}/api/puppets?scope=master`)).json();
        assert.ok(!master.puppets.some((p: { id: string }) => p.id === 'pg_mortimer_import'));
        const sample = await (await fetch(`${base}/api/sample`, json({ puppetId: 'pg_mortimer_import', presetId: 'walk_loop' }))).json();
        assert.ok(sample.length > 10);
      });

      // master data untouched
      assert.equal(fs.readFileSync(path.join(root, 'data/master/BaseCampaign/puppets.json'), 'utf8'), masterPuppets);

      // sessions survive a server restart (reloaded from .studio-cache)
      await withServer(root, async (base) => {
        const res = await fetch(`${base}/api/import/sessions/${sessionId}`);
        assert.equal(res.status, 200);
        const info = await res.json();
        assert.equal(info.savedAs, 'pg_mortimer_import');
        assert.equal(info.settings.background.tolerance, 30);

        // discarding a session permanently deletes it and its uploaded source.png
        const del = await fetch(`${base}/api/import/sessions/${sessionId}`, { method: 'DELETE' });
        assert.equal(del.status, 200);
        const delJson = await del.json();
        assert.equal(delJson.ok, true);
        assert.equal((await fetch(`${base}/api/import/sessions/${sessionId}`)).status, 404);
        assert.equal(fs.existsSync(path.join(root, '.studio-cache/sprite-imports', sessionId)), false);
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('accepts uploaded images and rejects garbage', async () => {
    const root = tempRepo();
    try {
      await withServer(root, async (base) => {
        const img = createImage(120, 90);
        for (let i = 0; i < img.data.length; i += 4) img.data.set([240, 240, 240, 255], i);
        for (let y = 20; y < 70; y++) for (let x = 40; x < 80; x++) img.data.set([200, 30, 30, 255], (y * 120 + x) * 4);
        const b64 = Buffer.from(encodePng(img)).toString('base64');
        const res = await fetch(`${base}/api/import/sessions`, json({ name: 'My Hero.png', dataBase64: `data:image/png;base64,${b64}` }));
        assert.equal(res.status, 200);
        const info = await res.json();
        assert.equal(info.settings.output.id, 'pg_my_hero');
        assert.equal(info.analysis.detectedMode, 'solid');

        // a body plan with numbered parts (spider legs): draft sprites with digits in their names are served
        const s = (sub: string) => `${base}/api/import/sessions/${info.id}${sub}`;
        await fetch(s('/settings'), json({
          plan: 'spider',
          parts: { front: { custom: [{ id: 'leg1_l', kind: 'leg', side: 'l', parent: 'torso', label: 'Leg 1 L' }] } },
          cut: { front: { paint: [{ role: 'leg1_l', polygon: [{ x: 38, y: 18 }, { x: 52, y: 18 }, { x: 52, y: 72 }, { x: 38, y: 72 }] }] } },
        }, 'PUT'));
        const build = await (await fetch(s('/build'))).json();
        assert.ok(build.sprites.some((sp: { name: string }) => sp.name === 'front_leg1_l'), JSON.stringify(build.sprites));
        const leg = await fetch(`${base}/api/sprite?path=${encodeURIComponent(`__import/${info.id}/front_leg1_l.png`)}`);
        assert.equal(leg.status, 200);
        assert.equal((await fetch(s('/sprites/front_leg1_l.png'))).status, 200);
        const sessionInfo = await (await fetch(s(''))).json();
        assert.equal(sessionInfo.settings.plan, 'spider', 'the body plan is stored with the session');

        const junk = await fetch(`${base}/api/import/sessions`, json({ name: 'x.gif', dataBase64: Buffer.from('GIF89a...').toString('base64') }));
        assert.equal(junk.status, 400);
        assert.equal((await fetch(`${base}/api/import/sessions/doesnotexist`)).status, 404);
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('stores, serves, updates and clears an optional example image alongside source.png', async () => {
    const root = tempRepo();
    try {
      await withServer(root, async (base) => {
        const srcImg = createImage(64, 64);
        const exImg = createImage(80, 80);
        const srcB64 = Buffer.from(encodePng(srcImg)).toString('base64');
        const exB64 = Buffer.from(encodePng(exImg)).toString('base64');

        const created = await (await fetch(`${base}/api/import/sessions`, json({
          name: 'sheet.png',
          dataBase64: `data:image/png;base64,${srcB64}`,
          exampleBase64: `data:image/png;base64,${exB64}`,
          exampleName: 'ideal_hero.png',
        }))).json();
        assert.equal(created.hasExample, true);
        assert.equal(created.exampleName, 'ideal_hero.png');

        const s = (sub: string) => `${base}/api/import/sessions/${created.id}${sub}`;
        assert.equal((await fetch(s('/example.png'))).status, 200);

        // clear -> 404 without fallback, 200 with fallback=1
        const cleared = await (await fetch(s('/example'), { method: 'DELETE' })).json();
        assert.equal(cleared.hasExample, false);
        assert.equal((await fetch(s('/example.png'))).status, 404);
        assert.equal((await fetch(s('/example.png?fallback=1'))).status, 200);

        // attach new example via PUT
        const updated = await (await fetch(s('/example'), json({ name: 'hero_v2.png', dataBase64: `data:image/png;base64,${exB64}` }, 'PUT'))).json();
        assert.equal(updated.hasExample, true);
        assert.equal(updated.exampleName, 'hero_v2.png');
        assert.equal((await fetch(s('/example.png'))).status, 200);
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
