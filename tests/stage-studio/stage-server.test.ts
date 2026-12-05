import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { after, before, describe, it } from 'node:test';
import { FoliageStore, mergeFoliage } from '../../packages/stage-studio/src/foliageStore.ts';
import { createStageStudioServer } from '../../packages/stage-studio/src/server.ts';
import type { FoliageConfig } from '../../shared/src/schemas.ts';

/**
 * HTTP API tests against a temporary copy of data/ so saves never touch the real repository.
 */
let root = '';
let base = '';
let server: http.Server | null = null;
const pgFile = () => path.join(root, 'data', 'playground', 'stage', 'foliage.json');
const masterFile = () => path.join(root, 'data', 'master', 'BaseCampaign', 'foliage.json');
const readMaster = (): FoliageConfig => JSON.parse(fs.readFileSync(masterFile(), 'utf8'));

async function put(body: string, query = '') {
  const res = await fetch(`${base}/api/foliage${query}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

describe('Stage Studio — HTTP API', () => {
  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-studio-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    fs.rmSync(path.join(root, 'data', 'playground', 'stage'), { recursive: true, force: true });
    server = createStageStudioServer(root);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    base = `http://127.0.0.1:${addr.port}`;
  });
  after(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('GET /api/foliage reports source, ids and validation', async () => {
    const res = await fetch(`${base}/api/foliage?scope=playground`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as Record<string, any>;
    assert.equal(json['source'], 'master');
    assert.equal(json['hasPlayground'], false);
    assert.deepEqual(json['epochs'], ['stone_age', 'fantasy', 'sci_fi']);
    assert.equal(json['validation'].valid, true);
  });

  it('PUT rejects invalid foliage with path-addressed issues and writes nothing', async () => {
    const cfg = readMaster() as unknown as Record<string, any>;
    cfg['biomes'].forest.mid.density = 1.5;
    cfg['biomes'].forest.back.cutouts.push({ id: 'nope', weight: 1 });
    const { status, json } = await put(JSON.stringify(cfg));
    assert.equal(status, 400);
    assert.equal(json['ok'], false);
    const paths = (json['issues'] as Array<{ path: string; severity: string }>).filter((i) => i.severity === 'error').map((i) => i.path);
    assert.deepEqual(paths.sort(), ['biomes.forest.back.cutouts[5].id', 'biomes.forest.mid.density']);
    assert.ok((json['errors'] as string[]).some((e) => e.startsWith('biomes.forest.mid.density:')));
    assert.equal(fs.existsSync(pgFile()), false);

    const bad = await put('{ not json');
    assert.equal(bad.status, 400);
    assert.match(bad.json['error'], /Invalid JSON/);
    const wrongShape = await put('[]');
    assert.equal(wrongShape.status, 400);
  });

  it('PUT saves valid foliage to the playground only, and the merged scope reads it back', async () => {
    const masterBefore = fs.readFileSync(masterFile(), 'utf8');
    const cfg = readMaster();
    cfg.biomes['forest']!.mid.density = 0.42;
    cfg.wind.strength = 0.2;
    cfg.biomes['forest']!.front = { cutouts: [{ id: 'bush_fern_a', weight: 1 }], density: 0.3, satellites: [0, 1] };
    const { status, json } = await put(JSON.stringify(cfg), '?target=playground');
    assert.equal(status, 200);
    assert.equal(json['ok'], true);
    assert.equal(json['target'], 'playground');
    assert.equal(path.resolve(json['savedPath']), path.resolve(pgFile()));
    assert.equal(fs.readFileSync(masterFile(), 'utf8'), masterBefore, 'master untouched');

    const merged = (await (await fetch(`${base}/api/foliage?scope=playground`)).json()) as Record<string, any>;
    assert.equal(merged['source'], 'playground');
    assert.equal(merged['foliage'].biomes.forest.mid.density, 0.42);
    assert.equal(merged['foliage'].wind.strength, 0.2);
    assert.equal(merged['foliage'].biomes.forest.front.density, 0.3);
    const masterView = (await (await fetch(`${base}/api/foliage`)).json()) as Record<string, any>;
    assert.equal(masterView['foliage'].biomes.forest.mid.density, 0.8);
  });

  it('merges partial playground overrides onto master (objects deep, arrays replaced, cutouts by id)', () => {
    const master = readMaster();
    const merged = mergeFoliage(master, {
      wind: { strength: 0.3 } as FoliageConfig['wind'],
      biomes: { desert: { mid: { density: 0.1 } } } as unknown as FoliageConfig['biomes'],
      cutouts: [{ ...master.cutouts[0]!, flex: 0.9 }, { id: 'new_bush', sprite: 'Foliage/x', kind: 'bush', height: [1, 1], cards: [1, 1], flex: 0.5, trunk: 0 }],
    });
    assert.equal(merged.wind.strength, 0.3);
    assert.equal(merged.wind.speed, master.wind.speed);
    assert.equal(merged.biomes['desert']!.mid.density, 0.1);
    assert.deepEqual(merged.biomes['desert']!.mid.cutouts, master.biomes['desert']!.mid.cutouts);
    assert.equal(merged.cutouts.length, master.cutouts.length + 1);
    assert.equal(merged.cutouts[0]!.flex, 0.9);
    assert.equal(master.wind.strength, 0.1, 'master object not mutated');
    const store = new FoliageStore(root);
    assert.equal(store.pathFor('playground'), pgFile());
  });

  it('serves the engine bundle as window.StageEngine', async () => {
    const res = await fetch(`${base}/ui/engine.js`);
    assert.equal(res.status, 200);
    const sandbox: Record<string, any> = { window: {} };
    vm.createContext(sandbox);
    vm.runInContext(await res.text(), sandbox);
    const E = sandbox['window'].StageEngine;
    for (const fn of ['generateLayerInstances', 'sampleWindOffset', 'resolveEpochLook', 'validateFoliageConfig', 'buildCardDesign', 'buildSetPiece', 'surfaceAt', 'stepSpring', 'resolveFloor']) {
      assert.equal(typeof E[fn], 'function', fn);
    }
    assert.ok(E.generateLayerInstances(readMaster(), 'forest', 'SEED_1').length > 0);
    for (const f of ['app.js', 'preview.js', 'app.css']) assert.equal((await fetch(`${base}/ui/${f}`)).status, 200, f);
  });

  it('serves sprites safely, lists stage props and resolves cutout art on disk', async () => {
    assert.equal((await fetch(`${base}/api/sprite?path=${encodeURIComponent('Enemies/siren/front.png')}`)).status, 200);
    for (const bad of ['../../package.json', '../BaseCampaign/foliage.json', 'Enemies/siren', '/etc/passwd']) {
      assert.equal((await fetch(`${base}/api/sprite?path=${encodeURIComponent(bad)}`)).status, 404, bad);
    }
    const props = (await (await fetch(`${base}/api/stage-props`)).json()) as Record<string, any>;
    assert.equal(props['cast'].player.id, 'mortimer');
    assert.ok(props['cast'].opponents.length >= 1);
    const ids = (props['sprites'] as Array<{ id: string }>).map((s) => s.id);
    assert.ok(ids.includes('rig:mortimer') && ids.includes('rig:bear') && ids.includes('img:Enemies/siren/front.png'));

    let cutouts = ((await (await fetch(`${base}/api/cutouts`)).json()) as Record<string, any>)['cutouts'] as Array<Record<string, any>>;
    assert.ok(cutouts.every((c) => c['found'] === false));
    const art = path.join(root, 'data', 'master', 'Sprites', 'Foliage', 'forest', 'tree_oak_a.png');
    fs.mkdirSync(path.dirname(art), { recursive: true });
    fs.writeFileSync(art, fs.readFileSync(path.join(root, 'data', 'master', 'Sprites', 'Enemies', 'siren', 'front.png')));
    cutouts = ((await (await fetch(`${base}/api/cutouts`)).json()) as Record<string, any>)['cutouts'] as Array<Record<string, any>>;
    const oak = cutouts.find((c) => c['id'] === 'tree_oak_a')!;
    assert.equal(oak['found'], true);
    assert.ok(oak['width'] > 0 && oak['height'] > 0);
  });

  it('does not hot-reload the page for its own saves, but does for outside changes', async () => {
    const events: string[] = [];
    const controller = new AbortController();
    const res = await fetch(`${base}/api/hot-reload`, { signal: controller.signal });
    const reader = res.body!.getReader();
    const pump = (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          events.push(new TextDecoder().decode(value));
        }
      } catch { /* aborted */ }
    })();
    // let watcher events from earlier tests flush, then start from a clean log
    await new Promise((r) => setTimeout(r, 600));
    events.length = 0;
    const cfg = readMaster();
    cfg.wind.speed = 2.2;
    assert.equal((await put(JSON.stringify(cfg))).status, 200);
    await new Promise((r) => setTimeout(r, 700));
    assert.ok(!events.join('').includes('event: reload'), 'own save is muted: ' + events.join(''));
    fs.writeFileSync(path.join(root, 'data', 'playground', 'stage', 'notes.txt'), 'external edit', 'utf8');
    await new Promise((r) => setTimeout(r, 900));
    controller.abort();
    await pump;
    assert.ok(events.join('').includes('event: reload'), 'outside change still reloads');
  });
});
