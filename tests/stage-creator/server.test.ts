import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createStageCreatorServer } from '../../packages/stage-creator/src/server.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * HTTP API tests against a temporary copy of data/ so saves never touch the real repository.
 */
let root = '';
let base = '';
let server: http.Server | null = null;
const stagesDir = () => path.join(root, 'data', 'master', 'BaseCampaign', 'stages');

async function call(method: string, p: string, body?: unknown) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, text };
}

describe('stage-creator server', () => {
  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-creator-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    // start from a known library: just the worked example (and no prefabs)
    const sd = path.join(root, 'data', 'master', 'BaseCampaign', 'stages');
    for (const f of fs.readdirSync(sd)) if (f !== 'riverside_shrine.json') fs.rmSync(path.join(sd, f));
    fs.rmSync(path.join(root, 'data', 'master', 'BaseCampaign', 'stage-prefabs.json'), { force: true });
    server = createStageCreatorServer(root);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    base = `http://127.0.0.1:${addr.port}`;
  });
  after(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('serves health, the editor page, UI files and the model bundle', async () => {
    const health = await call('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.service, 'stage-creator');
    const html = await call('GET', '/');
    assert.match(html.text, /Stage Creator/);
    assert.match(html.text, /\/ui\/model\.js/);
    for (const f of ['app.css', 'app.js', 'mapView.js', 'brickView.js', 'model.js']) {
      assert.equal((await call('GET', `/ui/${f}`)).status, 200, f);
    }
    assert.equal((await call('GET', '/ui/../server.ts')).status, 404);
  });

  it('returns the catalogue, grid scale and campaign references', async () => {
    const r = await call('GET', '/api/stage-definitions');
    assert.equal(r.status, 200);
    assert.equal(r.json.grid.maxHeight, 12);
    assert.equal(r.json.grid.brickPx, 100);
    assert.ok(r.json.definitions.specialObjects.some((s: any) => s.key === 'big_talking_tree'));
    assert.ok(r.json.refs.biomes.some((b: any) => b.id === 'forest'));
    assert.ok(r.json.refs.monuments.some((m: any) => m.id === 'sunlit_glade' && m.visualVariantPools.entrySides.length));
    assert.ok(r.json.refs.cards.some((c: any) => c.id === 'quick_mend'));
    assert.ok(r.json.refs.factions.length > 0);
  });

  it('lists stages with validation counts', async () => {
    const r = await call('GET', '/api/stages');
    const ex = r.json.stages.find((s: any) => s.id === 'riverside_shrine');
    assert.ok(ex);
    assert.equal(ex.errorCount, 0);
    assert.deepEqual(ex.specialKeys, ['big_talking_tree']);
  });

  it('creates a blank stage, rejects duplicates and bad ids', async () => {
    const r = await call('POST', '/api/stages', { id: 'quarry', name: 'Old Quarry', width: 20, depth: 9, biomeId: 'desert', baseTile: 'sand' });
    assert.equal(r.status, 201);
    assert.deepEqual(r.json.stage.size, { width: 20, depth: 9 });
    assert.ok(fs.existsSync(path.join(stagesDir(), 'quarry.json')));
    assert.equal((await call('POST', '/api/stages', { id: 'quarry' })).status, 409);
    assert.equal((await call('POST', '/api/stages', { id: '../evil' })).status, 400);
    assert.equal((await call('GET', '/api/stages/..%2Fevil')).status, 400);
    assert.equal((await call('GET', '/api/stages/missing')).status, 404);
  });

  it('creates a monument stage from a monuments.json record', async () => {
    const r = await call('POST', '/api/stages', { id: 'thunderfall_basin', fromMonumentId: 'thunderfall_basin' });
    assert.equal(r.status, 201);
    assert.equal(r.json.stage.isMonument, true);
    assert.equal(r.json.stage.monumentId, 'thunderfall_basin');
    assert.ok(r.json.stage.monument.scenarios.length >= 3);
    assert.ok(r.json.stage.monument.epochSkins.fantasy.loreText);
    assert.equal((await call('POST', '/api/stages', { id: 'x_mon', fromMonumentId: 'nope' })).status, 400);
  });

  it('saves drafts with errors but refuses production until valid', async () => {
    const { json } = await call('GET', '/api/stages/quarry');
    const stage = json.stage;
    stage.objects.push({ id: 'ghost', type: 'special', key: 'not_registered', x: 1, y: 1, w: 1, d: 1, height: 1, facing: 'south', locked: false });
    let r = await call('PUT', '/api/stages/quarry', stage);
    assert.equal(r.status, 200, 'drafts may be saved mid-work');
    assert.equal(r.json.validation.valid, false);
    stage.status = 'production';
    r = await call('PUT', '/api/stages/quarry', stage);
    assert.equal(r.status, 422);
    assert.match(r.json.issues.map((i: any) => i.message).join(), /not_registered/);
    const onDisk = JSON.parse(fs.readFileSync(path.join(stagesDir(), 'quarry.json'), 'utf8'));
    assert.equal(onDisk.status, 'draft', 'rejected save leaves the file alone');
    stage.objects = [];
    stage.lore = [{ id: 'q1', text: 'Stone was cut here.' }];
    stage.entrances = [{ id: 'w', side: 'west', start: 0, width: 3, tags: [], required: true, locked: false }];
    r = await call('PUT', '/api/stages/quarry', stage);
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(fs.readFileSync(path.join(stagesDir(), 'quarry.json'), 'utf8')).status, 'production');
  });

  it('rejects malformed grids, mismatched ids and bad JSON', async () => {
    const { json } = await call('GET', '/api/stages/quarry');
    const bad = { ...json.stage, layers: { ...json.stage.layers, base: ['sss'] } };
    assert.equal((await call('PUT', '/api/stages/quarry', bad)).status, 400);
    assert.equal((await call('PUT', '/api/stages/quarry', { ...json.stage, id: 'other' })).status, 400);
    assert.equal((await call('PUT', '/api/stages/quarry', '{ nope')).status, 400);
  });

  it('writes compact one-row-per-line JSON', async () => {
    const text = fs.readFileSync(path.join(stagesDir(), 'quarry.json'), 'utf8');
    assert.match(text, /\n {6}\[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0\],?\n/);
  });

  it('duplicates (as draft), renames and deletes', async () => {
    let r = await call('POST', '/api/stages/quarry/duplicate', { newId: 'quarry_b' });
    assert.equal(r.status, 201);
    assert.equal(r.json.stage.status, 'draft');
    assert.match(r.json.stage.name, /copy/);
    r = await call('POST', '/api/stages/quarry_b/rename', { newId: 'quarry_c' });
    assert.equal(r.status, 201);
    assert.ok(!fs.existsSync(path.join(stagesDir(), 'quarry_b.json')));
    assert.equal((await call('POST', '/api/stages/quarry_c/rename', { newId: 'quarry' })).status, 409);
    assert.equal((await call('DELETE', '/api/stages/quarry_c')).status, 200);
    assert.equal((await call('DELETE', '/api/stages/quarry_c')).status, 404);
  });

  it('publishes a production monument stage into monuments.json (and only then)', async () => {
    const monFile = path.join(root, 'data', 'master', 'BaseCampaign', 'monuments.json');
    const before = fs.readFileSync(monFile, 'utf8');
    const { json } = await call('GET', '/api/stages/thunderfall_basin');
    const stage = json.stage;
    stage.monument.subtitle = 'Where the Sky Falls';
    stage.layers.height = stage.layers.height.map((row: number[], y: number) => row.map((_v: number, x: number) => (x < 10 && y < 10 ? 3 : 0)));
    let r = await call('PUT', '/api/stages/thunderfall_basin', stage);
    assert.equal(r.status, 200);
    assert.equal(r.json.monument, null, 'drafts do not publish');
    assert.equal(fs.readFileSync(monFile, 'utf8'), before);
    // the imported flat layout would publish elevation [0]; the raised area brings back the published [0, 1]
    assert.match(r.json.validation.infos.map((i: any) => i.message).join(), /updates monuments.json: subtitle$/m);
    stage.status = 'production';
    r = await call('PUT', '/api/stages/thunderfall_basin', stage);
    assert.equal(r.status, 200);
    assert.equal(r.json.monument.action, 'updated');
    assert.deepEqual(r.json.monument.changed, ['subtitle']);
    const after = JSON.parse(fs.readFileSync(monFile, 'utf8')).monuments;
    const rec = after.find((m: any) => m.id === 'thunderfall_basin');
    assert.equal(rec.subtitle, 'Where the Sky Falls');
    assert.deepEqual(rec.elevationLevels, [0, 1]);
    assert.equal(after.length, JSON.parse(before).monuments.length);
    assert.deepEqual(after.map((m: any) => m.id), JSON.parse(before).monuments.map((m: any) => m.id), 'file order kept');
    // untouched monuments keep their exact text
    const untouched = (txt: string) => txt.slice(0, txt.indexOf('"id": "thunderfall_basin"'));
    assert.equal(untouched(fs.readFileSync(monFile, 'utf8')), untouched(before));
    r = await call('PUT', '/api/stages/thunderfall_basin', stage);
    assert.equal(r.json.monument.action, 'unchanged');
  });

  it('lists monuments with their sync state and imports the ones without a stage', async () => {
    let r = await call('GET', '/api/monuments');
    const byId = Object.fromEntries(r.json.monuments.map((m: any) => [m.id, m]));
    assert.equal(byId.thunderfall_basin.sync, 'in_sync');
    assert.equal(byId.thunderfall_basin.stageId, 'thunderfall_basin');
    assert.equal(byId.sunlit_glade.sync, 'no_stage');
    r = await call('POST', '/api/monuments/import', { ids: ['sunlit_glade'] });
    assert.deepEqual(r.json.created, ['sunlit_glade']);
    r = await call('GET', '/api/monuments');
    assert.equal(r.json.monuments.find((m: any) => m.id === 'sunlit_glade').sync, 'in_sync');
    const list = await call('GET', '/api/stages');
    assert.equal(list.json.stages.find((s: any) => s.id === 'sunlit_glade').monumentSync, 'in_sync');
    // a second stage claiming the same monument is an error
    const dup = (await call('GET', '/api/stages/sunlit_glade')).json.stage;
    dup.id = 'glade_copy';
    r = await call('PUT', '/api/stages/glade_copy', dup);
    assert.match(r.json.validation.errors.map((e: any) => e.message).join(), /already defined by stage "sunlit_glade"/);
    await call('DELETE', '/api/stages/glade_copy');
    // duplicating a monument stage does not steal the monument
    r = await call('POST', '/api/stages/sunlit_glade/duplicate', { newId: 'glade_variant' });
    assert.equal(r.json.stage.monumentId, null);
    await call('DELETE', '/api/stages/glade_variant');
  });

  it('stores prefabs and counts them in catalogue usage', async () => {
    const { json } = await call('GET', '/api/stages/riverside_shrine');
    const s = json.stage;
    const clip = { schemaVersion: 1, size: { width: 2, depth: 1 }, legend: { base: { _: null, l: 'lava' }, overlay: { '.': null } }, layers: { base: ['ll'], overlay: ['..'], height: [[0, 0]], locks: ['..'] }, objects: [], hotspots: [], connectors: [], entrances: [] };
    let r = await call('PUT', '/api/prefabs/lava_pool', { id: 'lava_pool', name: 'Lava pool', tags: ['hazard'], clip });
    assert.equal(r.status, 200);
    r = await call('GET', '/api/prefabs');
    assert.deepEqual(r.json.prefabs.map((p: any) => p.id), ['lava_pool']);
    const usage = (await call('GET', '/api/stage-definitions/usage')).json.usage;
    assert.deepEqual(usage.terrain.lava, ['prefab:lava_pool']);
    const defs = (await call('GET', '/api/stage-definitions')).json.definitions;
    r = await call('PUT', '/api/stage-definitions', { ...defs, terrain: defs.terrain.filter((t: any) => t.id !== 'lava') });
    assert.equal(r.status, 409, 'prefabs protect their catalogue entries too');
    r = await call('PUT', '/api/prefabs/bad', { id: 'bad', name: 'Bad', clip: { ...clip, legend: { base: { _: null, l: 'marble' }, overlay: { '.': null } } } });
    assert.equal(r.status, 422);
    assert.equal((await call('PUT', '/api/prefabs/x', { id: 'y', name: 'Y', clip })).status, 400);
    assert.equal((await call('DELETE', '/api/prefabs/lava_pool')).status, 200);
    assert.equal((await call('DELETE', '/api/prefabs/lava_pool')).status, 404);
    assert.ok(s);
  });

  it('exports production stages only, and blocks on invalid production files', async () => {
    let r = await call('GET', '/api/export');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.stages.map((s: any) => s.id), ['quarry', 'thunderfall_basin']);
    assert.ok(r.json.stages[0].derived.regions.length > 0);
    assert.deepEqual(r.json.monuments.map((m: any) => m.id), ['thunderfall_basin']);
    const target = path.join(root, 'out');
    r = await call('POST', '/api/export', { targetDir: target });
    assert.equal(r.status, 200);
    assert.equal(r.json.stageCount, 2);
    assert.ok(fs.existsSync(path.join(target, 'stages.json')));
    // Hand-edit a production file into an invalid state → export is blocked
    const file = path.join(stagesDir(), 'quarry.json');
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    s.biomeId = 'moon';
    fs.writeFileSync(file, JSON.stringify(s), 'utf8');
    r = await call('GET', '/api/export');
    assert.equal(r.status, 422);
    assert.match(r.json.issues[0].path, /^quarry: biomeId/);
  });

  it('reports catalogue usage and refuses to drop entries stages still use', async () => {
    const usage = await call('GET', '/api/stage-definitions/usage');
    assert.equal(usage.status, 200);
    assert.deepEqual(usage.json.usage.terrain.water, ['riverside_shrine']);
    assert.ok(usage.json.usage.terrain.sand.includes('quarry'));
    const { json } = await call('GET', '/api/stage-definitions');
    const defs = json.definitions;
    const without = { ...defs, terrain: defs.terrain.filter((t: any) => t.id !== 'water') };
    let r = await call('PUT', '/api/stage-definitions', without);
    assert.equal(r.status, 409);
    assert.match(r.json.issues[0].message, /terrain "water" is still used by riverside_shrine/);
    const unused = { ...defs, terrain: defs.terrain.filter((t: any) => t.id !== 'lava') };
    r = await call('PUT', '/api/stage-definitions', unused);
    assert.equal(r.status, 200, 'unused entries can be removed');
    r = await call('PUT', '/api/stage-definitions', defs);
    assert.equal(r.status, 200);
  });

  it('counts town layouts as catalogue users and validates town building definitions', async () => {
    const usage = await call('GET', '/api/stage-definitions/usage');
    assert.ok(usage.json.usage.townBuildings.tavern.includes('town:sun_dune_oasis'));
    assert.ok(usage.json.usage.specialObjects.statue_of_val.includes('town:canopy_hearth'));
    const { json } = await call('GET', '/api/stage-definitions');
    const defs = json.definitions;
    let r = await call('PUT', '/api/stage-definitions', { ...defs, townBuildings: defs.townBuildings.filter((b: any) => b.id !== 'tavern') });
    assert.equal(r.status, 409);
    assert.match(r.json.issues[0].message, /townBuildings "tavern" is still used by town:/);
    const bad = JSON.parse(JSON.stringify(defs));
    bad.townBuildings[0].door = 99;
    bad.specialObjects.find((x: any) => x.sideView).sideView.h = 0;
    r = await call('PUT', '/api/stage-definitions', bad);
    assert.equal(r.status, 422);
    const m = r.json.issues.map((i: any) => i.message).join('\n');
    assert.match(m, /door must be a column inside the building/);
    assert.match(m, /sideView w × h must be whole numbers/);
  });

  it('reports which stages a catalogue change breaks (without blocking)', async () => {
    const { json } = await call('GET', '/api/stage-definitions');
    const defs = json.definitions;
    const r = await call('PUT', '/api/stage-definitions', { ...defs, grid: { ...defs.grid, maxStories: 1 } });
    assert.equal(r.status, 200);
    assert.equal(r.json.grid.maxHeight, 3);
    assert.deepEqual(r.json.impact.map((i: any) => i.id), ['riverside_shrine']);
    assert.match(r.json.impact[0].firstError, /0…3/);
    assert.equal((await call('PUT', '/api/stage-definitions', defs)).status, 200);
  });

  it('rejects malformed catalogues with readable issues', async () => {
    const { json } = await call('GET', '/api/stage-definitions');
    const bad = JSON.parse(JSON.stringify(json.definitions));
    bad.terrain[0].color = 'green';
    bad.connectorTypes[0].style = 'zipline';
    bad.hotspotTypes[1].params.factionId.ref = 'planets';
    bad.grid.maxStories = 0;
    const r = await call('PUT', '/api/stage-definitions', bad);
    assert.equal(r.status, 422);
    const m = r.json.issues.map((i: any) => i.message).join('\n');
    assert.match(m, /colour must be #RRGGBB/);
    assert.match(m, /style must be one of/);
    assert.match(m, /must reference factions, events/);
    assert.match(m, /maxStories must be a whole number/);
  });

  it('saves the catalogue (e.g. registering a new special object key) and validates it', async () => {
    const { json } = await call('GET', '/api/stage-definitions');
    const defs = json.definitions;
    defs.specialObjects.push({ key: 'singing_well', label: 'Singing Well', color: '#88AACC', footprint: { w: 1, d: 1 }, height: 2, blocksMovement: true });
    let r = await call('PUT', '/api/stage-definitions', defs);
    assert.equal(r.status, 200);
    defs.specialObjects.push({ key: 'singing_well', label: 'Dupe', color: '#000000', footprint: { w: 1, d: 1 }, height: 1, blocksMovement: true });
    r = await call('PUT', '/api/stage-definitions', defs);
    assert.equal(r.status, 422);
    assert.match(r.json.issues[0].message, /duplicate key/);
  });
  it('generates a cave stage from a scenario (seeded, valid, fully reachable)', async () => {
    const sc = await call('GET', '/api/cave-scenarios');
    assert.equal(sc.status, 200);
    assert.deepEqual(sc.json.scenarios.map((s: any) => s.id).sort(), ['sunken_grotto', 'winding_descent']);
    const r = await call('POST', '/api/stages', { id: 'test_cave', fromCaveScenario: 'winding_descent', seed: 'abc' });
    assert.equal(r.status, 201);
    assert.equal(r.json.stage.kind, 'cave');
    assert.equal(r.json.validation.errors.length, 0);
    assert.ok(r.json.report.chambers.length >= 4);
    assert.ok(fs.existsSync(path.join(stagesDir(), 'test_cave.json')));
    // the same seed yields the same layout
    const again = await call('POST', '/api/stages', { id: 'test_cave_2', fromCaveScenario: 'winding_descent', seed: 'abc' });
    assert.deepEqual(again.json.stage.layers, r.json.stage.layers);
    const bad = await call('POST', '/api/stages', { id: 'test_cave_3', fromCaveScenario: 'no_such_scenario' });
    assert.equal(bad.status, 400);
  });

  it('lists, creates, saves and deletes 2D town layouts', async () => {
    const list = await call('GET', '/api/towns');
    assert.equal(list.status, 200);
    assert.ok(list.json.towns.some((t: any) => t.id === 'sun_dune_oasis'));
    const blank = await call('POST', '/api/towns', { id: 'test_town', name: 'Test Town', width: 40, height: 12 });
    assert.equal(blank.status, 201);
    assert.deepEqual(blank.json.town.size, { width: 40, height: 12 });
    assert.equal(blank.json.town.ground.length, 40);
    assert.equal((await call('POST', '/api/towns', { id: 'test_town' })).status, 409);
    assert.equal((await call('POST', '/api/towns', { id: 'Bad Id' })).status, 400);
    // a layout seeded from a towns.json town keeps its link and gets a required NPC place per resident
    const from = await call('POST', '/api/towns', { id: 'test_from', fromTownId: 'town_oasis_camp' });
    assert.equal(from.status, 201, JSON.stringify(from.json));
    assert.equal(from.json.town.townId, 'town_oasis_camp');
    assert.equal(from.json.town.name, 'Sun-Dune Oasis');
    assert.ok(from.json.town.spots.some((sp: any) => sp.params.npcId === 'npc_dune_tinker' && sp.params.required));
    // save: production is refused while there are errors
    const town = blank.json.town;
    town.landmarks.push({ id: 'floating', key: 'statue_of_val', x: 10, y: 5, required: true });
    town.status = 'production';
    const refused = await call('PUT', '/api/towns/test_town', town);
    assert.equal(refused.status, 422);
    assert.match(refused.json.issues.map((i: any) => i.message).join('\n'), /not standing/);
    town.landmarks = [];
    town.status = 'draft';
    const ok = await call('PUT', '/api/towns/test_town', town);
    assert.equal(ok.status, 200);
    assert.equal((await call('PUT', '/api/towns/test_town', { ...town, id: 'other' })).status, 400);
    const stored = JSON.parse(fs.readFileSync(path.join(root, 'data', 'master', 'BaseCampaign', 'towns', 'test_town.json'), 'utf8'));
    assert.equal(stored.name, 'Test Town');
    assert.equal((await call('DELETE', '/api/towns/test_town')).status, 200);
    assert.equal((await call('GET', '/api/towns/test_town')).status, 404);
    assert.equal((await call('DELETE', '/api/towns/test_from')).status, 200);
  });

  it('serves the town editor page and its scripts', async () => {
    const html = await call('GET', '/towns');
    assert.equal(html.status, 200);
    assert.match(html.text, /Town Layouts/);
    for (const f of ['town-model.js', 'townApp.js', 'townView.js']) {
      const r = await call('GET', `/ui/${f}`);
      assert.equal(r.status, 200, f);
    }
    assert.match((await call('GET', '/ui/town-model.js')).text, /window\.TownModel/);
  });
});
