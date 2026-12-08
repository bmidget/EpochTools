import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createWorldGenServer, renderWorldEngineScript } from '../../packages/world-gen/src/server.ts';

/** The World Generator server (`npm run dev:world-gen`) against a temporary copy of data/. */

let root = '';
let base = '';
let server: http.Server | null = null;

async function call(method: string, url: string, body?: unknown) {
  const res = await fetch(base + url, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

describe('World Generator — server and API', () => {
  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-api-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    fs.mkdirSync(path.join(root, 'docs', 'world-generation'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'world-generation', 'WORLD_GENERATION.md'), fs.readFileSync(path.join(process.cwd(), 'docs', 'world-generation', 'WORLD_GENERATION.md')));
    server = createWorldGenServer(root);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    base = `http://127.0.0.1:${addr.port}`;
  });
  after(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('serves the rules with their documentation', async () => {
    const r = await call('GET', '/api/world-rules');
    assert.equal(r.status, 200);
    assert.equal(r.json['rules'].layout.rowCount, 5);
    assert.ok(r.json['specs'].some((s: any) => s.origin === 'tool'), 'tool decisions are marked');
    assert.deepEqual(r.json['problems'], []);
  });

  it('refuses invalid rules and saves valid ones', async () => {
    const rules = (await call('GET', '/api/world-rules')).json['rules'];
    const bad = JSON.parse(JSON.stringify(rules));
    bad.layout.zoneMinWidth = 40;
    const refused = await call('PUT', '/api/world-rules', bad);
    assert.equal(refused.status, 400);
    assert.ok(refused.json['details'].some((p: any) => p.path === 'layout.zoneMinWidth'));
    rules.layout.deadEndChance = 0.5;
    const ok = await call('PUT', '/api/world-rules', rules);
    assert.equal(ok.status, 200);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'data', 'master', 'BaseCampaign', 'world-rules.json'), 'utf8')).layout.deadEndChance, 0.5);
  });

  it('generates a world (with unsaved rules when given) and explains it', async () => {
    const w = await call('POST', '/api/world/generate', { seed: 'API_1' });
    assert.equal(w.status, 200);
    assert.equal(w.json['seed'], 'API_1');
    assert.ok(w.json['checks'].every((c: any) => c.ok), 'all spec checks pass');
    assert.equal(w.json['towns'].length, 3);
    assert.ok(w.json['towns'][0].resolved.buildings.length > 0, 'the built town is in the JSON');
    assert.ok(w.json['trace'].length > 20);
    assert.equal(w.json['options'].rulesSource, 'world-rules.json');
    const rules = (await call('GET', '/api/world-rules')).json['rules'];
    rules.towns.gates = rules.towns.gates.slice(0, 2);
    const draft = await call('POST', '/api/world/generate', { seed: 'API_1', rules, resolveStages: false });
    assert.equal(draft.json['towns'].length, 2);
    assert.equal(draft.json['options'].rulesSource, 'editor (unsaved)');
    const drafts = await call('POST', '/api/world/generate', { seed: 'API_1', includeDraftStages: true, resolveStages: false });
    assert.ok(drafts.json['trace'].some((t: any) => t.step === 'authored'));
  });

  it('audits many seeds', async () => {
    const a = await call('POST', '/api/world/audit', { count: 40 });
    assert.equal(a.status, 200);
    assert.equal(a.json['count'], 40);
    assert.equal(a.json['softLocks'], 0);
    assert.ok(a.json['checks'].every((c: any) => c.rate === 1), 'every check passes on every seed');
    assert.ok(Object.keys(a.json['usage'].stages).length > 0);
  });

  it('serves resolved authored stages, the spec, and saves worlds', async () => {
    const st = await call('GET', '/api/world/stage/sunlit_glade?seed=X&mirror=1');
    assert.equal(st.status, 200);
    assert.equal(st.json['stage'].id, 'sunlit_glade');
    assert.ok(Array.isArray(st.json['terrain']));
    assert.equal((await call('GET', '/api/world/stage/nope')).status, 404);
    const spec = await call('GET', '/api/world/spec');
    assert.match(spec.json['text'], /World Generation Reference/);
    const w = (await call('POST', '/api/world/generate', { seed: 'SAVE ME!', resolveStages: false })).json;
    const saved = await call('POST', '/api/worlds', w);
    assert.equal(saved.status, 201);
    assert.ok(fs.existsSync(path.join(root, 'data', 'playground', 'worlds', 'SAVE_ME_.json')));
    const list = await call('GET', '/api/worlds');
    assert.deepEqual(list.json['worlds'].map((x: any) => x.seed), ['SAVE ME!']);
    assert.equal((await call('POST', '/api/worlds', { nope: 1 })).status, 400);
  });

  it('serves the page, the shipped functions, stage definitions and town layouts', async () => {
    const html = await (await fetch(base + '/')).text();
    assert.match(html, /World Generator/);
    assert.match(html, /\/ui\/play\.js/);
    assert.match(html, /EventSource\('\/api\/hot-reload'\)/, 'hot reload');
    for (const f of ['app.css', 'world.js', 'town2d.js', 'play.js']) assert.equal((await fetch(base + '/ui/' + f)).status, 200, f);
    assert.equal((await fetch(base + '/ui/nope.js')).status, 404);
    const engine = await (await fetch(base + '/ui/engine.js')).text();
    for (const fn of ['evaluatePlay', 'applyPlayAction', 'playDialogue', 'mirrorTown', 'buildingBox', 'mixColor', 'getAtPath']) assert.ok(engine.includes('function ' + fn + '('), fn);
    assert.equal(engine, renderWorldEngineScript());
    const sandbox: any = { window: {} };
    new Function('window', engine)(sandbox.window);
    assert.equal(typeof sandbox.window.StageEngine.evaluatePlay, 'function', 'the engine runs in a page');
    assert.equal((await call('GET', '/api/health')).json['service'], 'world-gen');
    const defs = await call('GET', '/api/stage-definitions');
    assert.ok(defs.json['townBuildings'].length > 5);
    const town = await call('GET', '/api/town-layouts/sun_dune_oasis');
    assert.equal(town.json['town'].id, 'sun_dune_oasis');
    assert.equal((await call('GET', '/api/town-layouts/nope')).status, 404);
  });

  it('serves the play context (NPC dialogue, quests, stages, placeables) and placeable art', async () => {
    const c = (await call('GET', '/api/world/play-context')).json;
    assert.ok(c['npcs']['npc_dune_tinker'].dialogue.tier1Personal.length > 0);
    assert.equal(c['npcs']['npc_dune_tinker'].townId, 'town_oasis_camp');
    assert.ok(c['quests'].length > 0);
    assert.ok(c['transformations'].some((t: any) => t.landmarkId === 'desert_boulder'));
    assert.deepEqual(c['biomeLandmarks']['desert'], ['desert_boulder']);
    assert.ok(c['epochs'].length >= 3);
    assert.ok(c['stages']['the_harbor'].hotspots.some((h: any) => h.id === 'harbor_bell'));
    assert.ok(c['monuments']['sunlit_glade'] || Object.keys(c['monuments']).length > 0);
    assert.ok(c['placeables']['iron_lamp_post']);
    assert.equal(c['interactionKinds']['loot'].icon, '🎁');
    const art = await fetch(base + '/api/world/placeable-art?id=iron_lamp_post&epoch=sci_fi&state=lit');
    assert.equal(art.status, 200);
    assert.equal(art.headers.get('content-type'), 'image/png');
    const png = Buffer.from(new Uint8Array(await art.arrayBuffer()));
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.ok(png.length > 1000);
    assert.equal((await fetch(base + '/api/world/placeable-art?id=nope')).status, 404);
  });

  it('exports the engine package and plays worlds in the audit', async () => {
    const pkg = await call('POST', '/api/world/package', { seed: 'PKG_API', resolveStages: false });
    assert.equal(pkg.status, 200);
    assert.equal(pkg.json['format'], 'epoch.world');
    assert.equal(pkg.json['seed'], 'PKG_API');
    assert.ok(pkg.json['progression'].criticalPath.length > 0);
    const a = await call('POST', '/api/world/audit', { count: 3, play: true });
    assert.equal(a.status, 200);
    assert.equal(a.json['play'].bossReached, 1);
    assert.ok(Array.isArray(a.json['play'].quests) && Array.isArray(a.json['play'].neverSet));
    assert.equal((await call('POST', '/api/world/audit', { count: 2 })).json['play'], null);
  });
});
