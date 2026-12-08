import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createImage, decodePng, encodePng } from '../../packages/puppet-maker/src/spriteImport/raster.ts';
import { StageStore } from '../../packages/stage-creator/src/stageStore.ts';
import { exportWorldObjects } from '../../packages/stage-studio/src/exportWorldObjects.ts';
import { createStageStudioServer } from '../../packages/stage-studio/src/server.ts';
import { processArtImage } from '../../packages/stage-studio/src/worldObjectArt.ts';
import { catalogueUsageCounts, worldObjectCoverage, worldObjectRefs } from '../../packages/stage-studio/src/worldObjectCatalog.ts';
import { validateWorldObjects } from '../../packages/stage-studio/src/worldObjects.ts';
import { WorldObjectStore, diffWorldObjects, mergeWorldObjects } from '../../packages/stage-studio/src/worldObjectStore.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * World Objects maker — store, art pipeline, catalogue links, HTTP API and Unity export, against a
 * temporary copy of data/ (nothing touches the real repository).
 */
let root = '';
let base = '';
let server: http.Server | null = null;
const pgFile = () => path.join(root, 'data', 'playground', 'stage', 'world-objects.json');
const masterFile = () => path.join(root, 'data', 'master', 'BaseCampaign', 'world-objects.json');

async function call(method: string, p: string, body?: unknown) {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, headers: res.headers };
}

/** A 120 × 90 PNG: flat white with a red 40 × 30 block (plus a 1 px dark outline) at (30, 40). */
function testPng(): Uint8Array {
  const img = createImage(120, 90);
  for (let i = 0; i < img.width * img.height; i++) img.data.set([255, 255, 255, 255], i * 4);
  for (let y = 40; y < 70; y++) for (let x = 30; x < 70; x++) {
    const edge = y === 40 || y === 69 || x === 30 || x === 69;
    img.data.set(edge ? [40, 20, 10, 255] : [200, 40, 40, 255], (y * img.width + x) * 4);
  }
  return encodePng(img);
}
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
/** A small JSON Schema check (the subset the hand-off schemas use): returns the problems found. */
function schemaProblems(schema: any, value: any, root: any = schema, at = '$'): string[] {
  if (schema.$ref) return schemaProblems(root.$defs[schema.$ref.replace('#/$defs/', '')], value, root, at);
  if (schema.oneOf) {
    const ok = schema.oneOf.filter((s: any) => schemaProblems(s, value, root, at).length === 0).length;
    return ok === 1 ? [] : [`${at}: matches ${ok} of oneOf`];
  }
  const out: string[] = [];
  const typeOf = (v: any) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const t = typeOf(value);
    if (!types.includes(t) && !(t === 'integer' && types.includes('number'))) return [`${at}: ${t} is not ${types.join('|')}`];
  }
  if ('const' in schema && value !== schema.const) out.push(`${at}: not ${schema.const}`);
  if (schema.enum && !schema.enum.includes(value)) out.push(`${at}: ${JSON.stringify(value)} not in enum`);
  if (schema.pattern && typeof value === 'string' && !new RegExp(schema.pattern).test(value)) out.push(`${at}: ${value} !~ ${schema.pattern}`);
  if (schema.exclusiveMinimum !== undefined && !(value > schema.exclusiveMinimum)) out.push(`${at}: ${value} <= ${schema.exclusiveMinimum}`);
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) out.push(`${at}: too few items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) out.push(`${at}: too many items`);
    if (schema.items) value.forEach((v, i) => out.push(...schemaProblems(schema.items, v, root, `${at}[${i}]`)));
  } else if (value && typeof value === 'object') {
    for (const k of schema.required || []) if (!(k in value)) out.push(`${at}: missing ${k}`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties && schema.properties[k]) out.push(...schemaProblems(schema.properties[k], v, root, `${at}.${k}`));
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') out.push(...schemaProblems(schema.additionalProperties, v, root, `${at}.${k}`));
    }
  }
  return out;
}

/** A transparent 100 × 100 picture with art in x 20…59, y 30…79 (what a browser bake looks like). */
function bakePng(): Uint8Array {
  const img = createImage(100, 100);
  for (let y = 30; y < 80; y++) for (let x = 20; x < 60; x++) img.data.set([60, 120, 200, 255], (y * img.width + x) * 4);
  return encodePng(img);
}

describe('World objects — store and art', () => {
  it('merges a playground overlay by id and writes only the differences', () => {
    const master = { schemaVersion: 1 as const, objects: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] as any[] };
    const merged = mergeWorldObjects(master, { schemaVersion: 1, objects: [{ id: 'b', label: 'B2' } as any, { id: 'c', label: 'C' } as any], removed: ['a'] });
    assert.deepEqual(merged.file.objects.map((o) => o.id), ['b', 'c']);
    assert.deepEqual(merged.origins, { b: 'playground', c: 'playground' });
    const overlay = diffWorldObjects(master, { schemaVersion: 1, objects: [{ id: 'b', label: 'B' } as any, { id: 'c', label: 'C' } as any] });
    assert.deepEqual(overlay, { schemaVersion: 1, objects: [{ id: 'c', label: 'C' } as any], removed: ['a'] });
    // key order does not count as a difference
    const same = diffWorldObjects({ schemaVersion: 1, objects: [{ id: 'x', label: 'X', size: { w: 1, h: 2 } } as any] }, { schemaVersion: 1, objects: [{ size: { h: 2, w: 1 }, label: 'X', id: 'x' } as any] });
    assert.deepEqual(same.objects, []);
  });

  it('removes a flat background, trims to the art and keeps a margin', () => {
    const out = processArtImage(testPng(), { background: 'auto', margin: 2 });
    // the 40 × 30 block + a soft (feathered) edge + 2 px margin
    assert.ok(out.width >= 44 && out.width <= 48, String(out.width));
    assert.ok(out.height >= 34 && out.height <= 38, String(out.height));
    const img = decodePng(out.png);
    assert.equal(img.data[3], 0, 'corner is transparent');
    const mid = ((Math.floor(img.height / 2) * img.width) + Math.floor(img.width / 2)) * 4;
    assert.deepEqual(Array.from(img.data.slice(mid, mid + 4)), [200, 40, 40, 255]);
    const kept = processArtImage(testPng(), { background: 'off', margin: 0 });
    assert.deepEqual([kept.width, kept.height], [120, 90], 'off keeps everything');
    assert.throws(() => processArtImage(new Uint8Array([1, 2, 3])), /Unsupported image format/);
  });
});

describe('World objects — master data', () => {
  const repoRoot = process.cwd();
  const store = new WorldObjectStore(repoRoot);
  const file = store.load('master').file;
  const refs = worldObjectRefs(repoRoot, store);

  it('world-objects.json is valid against the catalogue, monuments and art', () => {
    const v = validateWorldObjects(file, refs);
    assert.equal(v.valid, true, v.errors.join('\n'));
    assert.deepEqual(v.warnings, []);
  });

  it('every special object, every placed catalogue object and every epoch landmark has a default world object', () => {
    const rows = worldObjectCoverage(repoRoot, file, refs.sprites);
    const missing = (pred: (r: any) => boolean) => rows.filter(pred).filter((r) => !r.defaultObject).map((r) => r.catalogue + ':' + r.key);
    assert.deepEqual(missing((r) => r.catalogue === 'specialObjects'), []);
    assert.deepEqual(missing((r) => r.catalogue === 'landmarks'), []);
    assert.deepEqual(missing((r) => r.catalogue === 'objects'), []);
    const foliage = ['tree', 'pine', 'bush', 'tall_grass', 'flowers', 'rock'];
    assert.deepEqual(missing((r) => r.catalogue === 'overlay' && r.placements > 0 && !foliage.includes(r.key)), []);
    for (const r of rows.filter((x) => x.defaultObject)) for (const ep of ['stone_age', 'fantasy', 'sci_fi']) assert.ok(r.art[ep], `${r.catalogue}:${r.key} has ${ep} art`);
  });

  it('monument objects link to their monument and the stages place the new special keys', () => {
    const monuments = Object.keys(refs.monuments);
    const heroes = new Set(file.objects.filter((o) => o.monument?.role === 'hero').map((o) => o.monument!.monumentId));
    for (const m of monuments) assert.ok(heroes.has(m), `monument ${m} has a hero object`);
    const usage = catalogueUsageCounts(repoRoot);
    for (const key of ['glade_dig_spot', 'thunderfall_falls', 'thunderfall_alcove', 'windgap_ribbon_post', 'orchard_farmhouse', 'orchard_headstone', 'harbor_bell', 'harbor_pier']) {
      assert.ok(usage['specialObjects:' + key]?.placements, `${key} is placed in a stage`);
    }
    assert.equal(usage['overlay:fence']?.placements, 46);
  });

  it('the stages.json export names the world object of every special object', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wo-export-'));
    try {
      fs.cpSync(path.join(repoRoot, 'data'), path.join(tmp, 'data'), { recursive: true });
      const bundle = new StageStore(tmp).buildExport();
      const byKey = Object.fromEntries(bundle['specialObjects'].map((s: any) => [s.key, s.visual]));
      assert.equal(byKey['harbor_ship'], 'harbor_ship');
      assert.equal(byKey['big_talking_tree'], 'elder_bough');
      assert.equal(byKey['thunderfall_falls'], 'thunderfall_falls');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('World objects — HTTP API', () => {
  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-objects-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    fs.rmSync(path.join(root, 'data', 'playground', 'stage'), { recursive: true, force: true });
    fs.rmSync(path.join(root, 'data', 'playground', 'sprites', 'WorldObjects'), { recursive: true, force: true });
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

  it('GET /api/world-objects returns definitions, validation, generators and the catalogue', async () => {
    const { status, json } = await call('GET', '/api/world-objects');
    assert.equal(status, 200);
    assert.equal(json.hasPlayground, false);
    assert.ok(json.file.objects.length >= 60);
    assert.equal(json.validation.valid, true, json.validation.errors.join('\n'));
    assert.ok(json.generators.some((g: any) => g.id === 'bigtree'));
    assert.ok(json.catalogue.specialObjects.some((e: any) => e.key === 'harbor_bell' && e.footprint.w === 1));
    assert.ok(json.catalogue.landmarks.some((e: any) => e.key === 'desert_boulder' && /steam_geyser/.test(e.description)));
    assert.ok(json.catalogue.prefabs.some((e: any) => e.key === 'lever' && e.height === 1));
    assert.equal(json.origins.crate, 'master');
  });

  it('PUT refuses invalid files with path-addressed issues', async () => {
    const file = (await call('GET', '/api/world-objects')).json.file;
    file.objects[0].source = { type: 'procedural', generator: 'teapot' };
    const { status, json } = await call('PUT', '/api/world-objects', file);
    assert.equal(status, 400);
    assert.ok(json.issues.some((i: any) => i.path === 'objects[0].source.generator' && i.severity === 'error'));
    assert.ok(!fs.existsSync(pgFile()));
    assert.equal((await call('PUT', '/api/world-objects', '{ nope')).status, 400);
  });

  it('PUT saves a playground overlay with only what changed', async () => {
    const file = (await call('GET', '/api/world-objects')).json.file;
    const crate = file.objects.find((o: any) => o.id === 'crate');
    crate.label = 'Sturdy crate';
    file.objects.push({ id: 'test_barrel', label: 'Test barrel', category: 'container', scope: 'generic', status: 'draft', links: [], size: { w: 1, d: 1, h: 1 }, source: { type: 'procedural', generator: 'barrel' } });
    const { status, json } = await call('PUT', '/api/world-objects', file);
    assert.equal(status, 200, JSON.stringify(json));
    const overlay = JSON.parse(fs.readFileSync(pgFile(), 'utf8'));
    assert.deepEqual(overlay.objects.map((o: any) => o.id).sort(), ['crate', 'test_barrel']);
    const master = JSON.parse(fs.readFileSync(masterFile(), 'utf8'));
    assert.equal(master.objects.find((o: any) => o.id === 'crate').label, 'Crate', 'master untouched');
    const merged = (await call('GET', '/api/world-objects')).json;
    assert.equal(merged.origins.crate, 'playground');
    assert.equal(merged.origins.barrel, 'master');
    assert.equal(merged.file.objects.find((o: any) => o.id === 'crate').label, 'Sturdy crate');
    const masterScope = (await call('GET', '/api/world-objects?scope=master')).json;
    assert.equal(masterScope.file.objects.find((o: any) => o.id === 'crate').label, 'Crate');
  });

  it('POST /art previews (dry run) and saves processed art under WorldObjects/<id>/', async () => {
    const dry = await call('POST', '/api/world-objects/art', { id: 'test_barrel', variant: 'base', state: 'default', imageBase64: 'data:image/png;base64,' + b64(testPng()), dryRun: true });
    assert.equal(dry.status, 200, JSON.stringify(dry.json));
    assert.ok(dry.json.width >= 44 && dry.json.width <= 48);
    assert.match(dry.json.sprite, /^WorldObjects\/test_barrel\/base__default__[0-9a-f]{10}$/);
    assert.ok(dry.json.pngBase64.length > 100);
    assert.ok(!fs.existsSync(path.join(root, 'data', 'playground', 'sprites', 'WorldObjects')), 'a dry run writes nothing');
    const saved = await call('POST', '/api/world-objects/art', { id: 'test_barrel', variant: 'sci_fi', state: 'open', imageBase64: b64(testPng()) });
    assert.equal(saved.status, 200);
    assert.match(saved.json.sprite, /^WorldObjects\/test_barrel\/sci_fi__open__/);
    const file = path.join(root, 'data', 'playground', 'sprites', saved.json.sprite + '.png');
    assert.ok(fs.existsSync(file));
    const img = await fetch(`${base}/api/sprite?path=${encodeURIComponent(saved.json.sprite + '.png')}`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    // the new sprite is known to the validator
    const refs = (await call('GET', '/api/world-objects')).json.refs;
    assert.equal(refs.sprites[saved.json.sprite], true);
    // bad input
    assert.equal((await call('POST', '/api/world-objects/art', { id: '../x', imageBase64: b64(testPng()) })).status, 400);
    assert.equal((await call('POST', '/api/world-objects/art', { id: 'x', imageBase64: 'AAAA' })).status, 400);
  });

  it('a sprite-art object saves, promotes to master with its art, and empties the playground', async () => {
    const art = await call('POST', '/api/world-objects/art', { id: 'test_barrel', variant: 'base', state: 'default', imageBase64: b64(testPng()) });
    const file = (await call('GET', '/api/world-objects')).json.file;
    const def = file.objects.find((o: any) => o.id === 'test_barrel');
    def.source = { type: 'sprite', sprite: art.json.sprite, provenance: { origin: 'import', file: 'red.png' } };
    assert.equal((await call('PUT', '/api/world-objects', file)).status, 200);
    const pr = await call('POST', '/api/world-objects/promote', { ids: ['test_barrel', 'crate'] });
    assert.equal(pr.status, 200, JSON.stringify(pr.json));
    assert.deepEqual(pr.json.promoted, ['test_barrel', 'crate']);
    assert.deepEqual(pr.json.art, [art.json.sprite]);
    assert.ok(fs.existsSync(path.join(root, 'data', 'master', 'Sprites', art.json.sprite + '.png')));
    const master = JSON.parse(fs.readFileSync(masterFile(), 'utf8'));
    assert.equal(master.objects.find((o: any) => o.id === 'crate').label, 'Sturdy crate');
    assert.ok(master.objects.some((o: any) => o.id === 'test_barrel'));
    assert.ok(!fs.existsSync(pgFile()), 'nothing left in the playground overlay');
    assert.equal((await call('POST', '/api/world-objects/promote', { ids: [] })).status, 400);
  });

  it('POST /bake stores browser bakes, and the Unity export copies bakes and image art', async () => {
    const bake = await call('POST', '/api/world-objects/bake', { id: 'crate', epoch: 'fantasy', state: 'default', pngBase64: b64(testPng()) });
    assert.equal(bake.status, 200);
    assert.equal(bake.json.sprite, 'WorldObjects/crate/bake__fantasy__default');
    assert.equal((await call('POST', '/api/world-objects/bake', { id: 'crate', epoch: '../x', state: 'default', pngBase64: b64(testPng()) })).status, 400);
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'wo-unity-'));
    try {
      const summary = exportWorldObjects(root, out, { scope: 'master' });
      assert.ok(fs.existsSync(path.join(out, 'WorldObjects', 'crate', 'fantasy__default.png')));
      assert.ok(fs.existsSync(path.join(out, 'WorldObjects', 'test_barrel', 'fantasy__default.png')), 'image art exported as is');
      assert.ok(summary.missing.includes('crate stone_age/default'), 'un-baked procedural art is listed');
      const manifest = JSON.parse(fs.readFileSync(path.join(out, 'WorldObjects', 'world-objects.json'), 'utf8'));
      const ship = manifest.objects.find((o: any) => o.id === 'harbor_ship');
      assert.equal(ship.epochs.fantasy.art.absent, null, 'hidden states have no art');
      assert.equal(ship.epochs.stone_age.label, 'The great canoe');
      assert.ok(ship.epochs.fantasy.lights.docked.length >= 1);
      const falls = manifest.objects.find((o: any) => o.id === 'thunderfall_falls');
      assert.deepEqual(falls.epochs.fantasy.fx.default.map((f: any) => f.type).slice(0, 3), ['cascade', 'splash', 'pool'], 'animated water is exported for Unity');
      const crate = manifest.objects.find((o: any) => o.id === 'crate');
      assert.equal(crate.epochs.fantasy.art.default, 'WorldObjects/crate/fantasy__default');
      assert.equal(crate.epochs.fantasy.frames.default, null, 'a bake without framing has no frame');
      assert.deepEqual(manifest.objects.find((o: any) => o.id === 'test_barrel').epochs.fantasy.frames.default, { pivot: [0.5, 1], unitsPerImage: 1 }, 'image art: anchor + height');
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });

  it('animated objects bake a still and a live base, each with its framing moved into the trimmed picture', async () => {
    // the object origin sits at (40, 80) px of the 100 px upload, 5 world units tall
    const frame = { pivot: [0.4, 0.8], unitsPerImage: 5 };
    const still = await call('POST', '/api/world-objects/bake', { id: 'thunderfall_falls', epoch: 'fantasy', state: 'default', frame, pngBase64: b64(bakePng()) });
    assert.equal(still.status, 200, JSON.stringify(still.json));
    // trimmed to x 18…62, y 28…82 (2 px margin): 44 × 54 px
    assert.deepEqual(still.json.frame, { pivot: [0.5, 0.963], unitsPerImage: 2.7 });
    const live = await call('POST', '/api/world-objects/bake', { id: 'thunderfall_falls', epoch: 'fantasy', state: 'default', variant: 'live', frame, pngBase64: b64(bakePng()) });
    assert.equal(live.json.sprite, 'WorldObjects/thunderfall_falls/bake__fantasy__default__live');
    assert.ok(fs.existsSync(live.json.savedPath.replace(/\.png$/, '.json')), 'framing sidecar next to the PNG');
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'wo-unity-'));
    try {
      const summary = exportWorldObjects(root, out, { scope: 'merged' });
      const falls = JSON.parse(fs.readFileSync(path.join(out, 'WorldObjects', 'world-objects.json'), 'utf8')).objects.find((o: any) => o.id === 'thunderfall_falls');
      const ep = falls.epochs.fantasy;
      assert.equal(ep.art.default, 'WorldObjects/thunderfall_falls/fantasy__default');
      assert.equal(ep.liveArt.default, 'WorldObjects/thunderfall_falls/fantasy__default__live');
      assert.ok(fs.existsSync(path.join(out, 'WorldObjects', 'thunderfall_falls', 'fantasy__default__live.png')));
      assert.deepEqual(ep.frames.default, { pivot: [0.5, 0.963], unitsPerImage: 2.7 });
      assert.deepEqual(ep.liveFrames.default, ep.frames.default);
      assert.ok(ep.fx.default.length > 0);
      assert.ok(summary.missing.includes('thunderfall_falls stone_age/default'), 'other epochs still need bakes');
      // the whole manifest follows the hand-off schema
      const schema = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'docs', 'unity-importer', 'schemas', 'world-objects.schema.json'), 'utf8'));
      const manifest = JSON.parse(fs.readFileSync(path.join(out, 'WorldObjects', 'world-objects.json'), 'utf8'));
      assert.deepEqual(schemaProblems(schema, manifest).slice(0, 10), []);
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });

  it('coverage reports placements, users and default objects', async () => {
    const { status, json } = await call('GET', '/api/world-objects/coverage');
    assert.equal(status, 200);
    const fence = json.rows.find((r: any) => r.catalogue === 'overlay' && r.key === 'fence');
    assert.equal(fence.placements, 46);
    assert.equal(fence.defaultObject, 'fence');
    assert.ok(fence.objects.includes('orchard_iron_fence'));
    assert.ok(fence.usedBy.includes('strawland_orchard'));
    const anvil = json.rows.find((r: any) => r.key === 'ember_anvil');
    assert.deepEqual(anvil.usedBy, ['town:cinder_watch']);
  });

  it('serves the monuments, the shared Gemini module and the attached key', async () => {
    const m = await call('GET', '/api/monuments');
    assert.ok(m.json.monuments.some((x: any) => x.id === 'the_harbor'));
    const g = await fetch(`${base}/shared/src/gemini.ts`);
    assert.equal(g.status, 200);
    const code = await g.text();
    assert.match(code, /export function buildImageRequest/);
    assert.doesNotMatch(code, /: string\)/, 'types are stripped');
    assert.equal((await fetch(`${base}/shared/src/hubKey.ts`)).status, 404, 'server-only modules are not served');
    const none = await call('GET', '/api/hub-gemini-key');
    assert.equal(none.json.available, false);
    const hub = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'));
    const prev = process.env['EPOCH_HUB_DIR'];
    try {
      fs.writeFileSync(path.join(hub, 'gemini-ai-key'), '  AIzaTESTTESTTESTTESTTESTTESTTESTTEST12  \n', 'utf8');
      process.env['EPOCH_HUB_DIR'] = hub;
      const k = await call('GET', '/api/hub-gemini-key');
      assert.deepEqual(k.json, { inHub: true, available: true, key: 'AIzaTESTTESTTESTTESTTESTTESTTESTTEST12' });
      assert.equal(k.headers.get('cache-control'), 'no-store');
    } finally {
      if (prev === undefined) delete process.env['EPOCH_HUB_DIR'];
      else process.env['EPOCH_HUB_DIR'] = prev;
      fs.rmSync(hub, { recursive: true, force: true });
    }
    // the key file never ends up in data/
    assert.equal(JSON.stringify(fs.readdirSync(path.join(root, 'data', 'playground'))).includes('gemini'), false);
  });

  it('engine.js ships the world-object functions; /ui/objects.js is served', async () => {
    const e = await fetch(`${base}/ui/engine.js`);
    const code = await e.text();
    assert.match(code, /function buildWorldObject\(/);
    assert.match(code, /WORLD_OBJECT_PROMPT_VERSION/);
    assert.equal((await fetch(`${base}/ui/objects.js`)).status, 200);
  });
});
