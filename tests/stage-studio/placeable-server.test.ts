import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { after, before, describe, it } from 'node:test';
import { encodePng, decodePng } from '../../packages/puppet-maker/src/spriteImport/raster.ts';
import { createStageStudioServer } from '../../packages/stage-studio/src/server.ts';

/**
 * Stage Studio → Items HTTP API against a temporary copy of data/: library, CRUD, the production gate, requests,
 * image / JSON / existing imports, town layout props, dressing, batch brief context and the production export.
 */

let root = '';
let base = '';
let server: http.Server | null = null;
const camp = () => path.join(root, 'data', 'master', 'BaseCampaign');
const spriteFile = (rel: string) => path.join(root, 'data', 'master', 'Sprites', `${rel}.png`);

async function call(method: string, url: string, body?: unknown) {
  const res = await fetch(base + url, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

/** A white picture with a red triangle (an AI / scanned image to cut out). */
function trianglePng(w = 120, h = 160, transparent = false): string {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inside = y > 20 && y < h - 10 && Math.abs(x - w / 2) < ((y - 20) / (h - 30)) * (w / 2 - 10);
      if (inside) { data[i] = 200; data[i + 1] = 40; data[i + 2] = 30; data[i + 3] = 255; }
      else if (!transparent) { data[i] = 255; data[i + 1] = 255; data[i + 2] = 255; data[i + 3] = 255; }
    }
  }
  return 'data:image/png;base64,' + Buffer.from(encodePng({ width: w, height: h, data })).toString('base64');
}

describe('Stage Studio — placeables API', () => {
  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'placeables-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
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

  it('GET /api/placeables returns the library with validation, catalogue, refs and usage', async () => {
    const { status, json } = await call('GET', '/api/placeables');
    assert.equal(status, 200);
    assert.ok(json['items'].length >= 14);
    assert.ok(json['items'].every((s: any) => s.errorCount === 0), 'seed items are valid');
    assert.ok(json['catalogue'].interactionKinds.length >= 10);
    assert.deepEqual(json['refs'].epochs.map((e: any) => e.id), ['stone_age', 'fantasy', 'sci_fi']);
    assert.ok(json['refs'].keyTags.some((k: any) => k.id === 'clear_sand'));
    assert.ok(json['refs'].flags.length > 10, 'known flags from the campaign');
    assert.ok(json['refs'].puppetProps.some((p: any) => p.id === 'treasure_chest'));
    assert.ok(json['usage']['iron_lamp_post'].includes('town:sun_dune_oasis'), 'usage from town layouts');
  });

  it('creates, saves (validated) and reads an item', async () => {
    const c = await call('POST', '/api/placeables', { archetype: 'well', name: 'Village Well' });
    assert.equal(c.status, 201);
    assert.equal(c.json['item'].id, 'village_well');
    assert.equal(c.json['item'].status, 'draft');
    assert.ok(fs.existsSync(path.join(camp(), 'placeables', 'village_well.json')));
    const dup = await call('POST', '/api/placeables', { archetype: 'well', name: 'Village Well' });
    assert.equal(dup.json['item'].id, 'village_well_2', 'ids stay unique');
    const item = c.json['item'];
    item.description = 'A round stone well in the square.';
    item.visual.procedural.params.courses = 5;
    const put = await call('PUT', '/api/placeables/village_well', item);
    assert.equal(put.status, 200);
    const got = await call('GET', '/api/placeables/village_well');
    assert.equal(got.json['item'].visual.procedural.params.courses, 5);
    assert.equal(got.json['validation'].valid, true);
    const raw = fs.readFileSync(path.join(camp(), 'placeables', 'village_well.json'), 'utf8');
    assert.match(raw, /^\{\n  "schemaVersion": 1,\n  "id": "village_well",/, 'canonical key order');
    assert.match(raw, /"cards": \[1, 1\]/, 'compact arrays');
    // a mismatched id is refused
    assert.equal((await call('PUT', '/api/placeables/village_well', { ...item, id: 'other' })).status, 400);
    assert.equal((await call('GET', '/api/placeables/nope')).status, 404);
    assert.equal((await call('GET', '/api/placeables/Bad-Id')).status, 404);
  });

  it('refuses production items that are not complete (422) and promotes complete ones', async () => {
    const item = (await call('GET', '/api/placeables/village_well')).json['item'];
    const refused = await call('POST', '/api/placeables/village_well/promote');
    assert.equal(refused.status, 422, 'a "use → trigger" well needs its trigger');
    assert.ok(refused.json['details'].errors.some((e: any) => e.path === 'interaction.trigger'));
    item.status = 'production';
    assert.equal((await call('PUT', '/api/placeables/village_well', item)).status, 422);
    item.status = 'draft';
    item.interaction.trigger = { setsFlags: ['well:drawn'], note: 'Fills the waterskin.' };
    await call('PUT', '/api/placeables/village_well', item);
    const ok = await call('POST', '/api/placeables/village_well/promote');
    assert.equal(ok.status, 200);
    assert.equal(ok.json['item'].status, 'production');
    const back = await call('POST', '/api/placeables/village_well/demote');
    assert.equal(back.json['item'].status, 'draft');
    await call('POST', '/api/placeables/village_well/promote');
  });

  it('logs prompts as requests and closes them', async () => {
    const r = await call('POST', '/api/placeables/village_well/requests', { kind: 'art', prompt: 'Draw a well', via: 'copy', missing: ['art:fantasy:base'] });
    assert.equal(r.status, 201);
    const reqId = r.json['request'].id;
    assert.equal(r.json['item'].requests.length, 1);
    assert.equal(r.json['item'].status, 'production', 'logging a request keeps the status');
    const done = await call('PUT', `/api/placeables/village_well/requests/${reqId}`, { status: 'done', note: 'got it' });
    assert.equal(done.json['item'].requests[0].status, 'done');
    assert.ok(done.json['item'].requests[0].closedAt);
    const del = await call('PUT', `/api/placeables/village_well/requests/${reqId}`, { delete: true });
    assert.equal(del.json['item'].requests.length, 0);
    assert.equal((await call('POST', '/api/placeables/village_well/requests', { kind: 'poem' })).status, 400);
  });

  it('imports an image: dry run previews the cut-out, commit creates a sprite item', async () => {
    const dry = await call('POST', '/api/placeables/import/image', { dataUrl: trianglePng() });
    assert.equal(dry.status, 200);
    assert.equal(dry.json['stats'].backgroundRemoved, true, 'white background removed');
    const prev = decodePng(new Uint8Array(Buffer.from(dry.json['preview'].split(',')[1], 'base64')));
    assert.ok(prev.width < 120 && prev.height < 160, 'trimmed');
    assert.equal(prev.data[3], 0, 'corner is transparent');
    const made = await call('POST', '/api/placeables/import/image?commit=1', { dataUrl: trianglePng(), create: { name: 'Red Pennant', contexts: ['town'], category: 'decor', height: 1.6 } });
    assert.equal(made.status, 201);
    const item = made.json['item'];
    assert.equal(item.id, 'red_pennant');
    assert.equal(item.visual.mode, 'sprite');
    assert.equal(item.visual.sprite, 'Placeables/red_pennant/base');
    assert.ok(fs.existsSync(spriteFile('Placeables/red_pennant/base')));
    assert.equal(item.source.kind, 'image');
    assert.ok(item.size.width > 0.5 && item.size.width < 1.6, 'width from the aspect');
    // into a slot of an existing item (transparent PNG keeps its alpha)
    const slot = await call('POST', '/api/placeables/import/image?commit=1', { dataUrl: trianglePng(80, 80, true), id: 'cache_chest', slot: { epoch: 'sci_fi', state: 'open' } });
    assert.equal(slot.json['stats'].backgroundRemoved, false);
    assert.equal(slot.json['item'].visual.epochs.sci_fi.stateSprites.open, 'Placeables/cache_chest/sci_fi_open');
    assert.equal(slot.json['item'].visual.mode, 'procedural', 'the base look stays procedural');
    assert.ok(fs.existsSync(spriteFile('Placeables/cache_chest/sci_fi_open')));
    assert.equal((await call('POST', '/api/placeables/import/image', { dataUrl: 'data:image/gif;base64,R0lGOD' })).status, 400);
  });

  it('imports JSON with a dry-run review, resolutions and embedded images', async () => {
    const bundle = {
      placeables: [
        { id: 'dune_marker', name: 'Dune Marker', contexts: ['world'], description: 'A cairn of sun-baked stones.', visual: { mode: 'procedural', procedural: { archetype: 'standing_stone', params: { form: 'cairn' } } } },
        { id: 'crossroads_signpost', name: 'Crossroads Signpost (agent)', description: 'Rewritten by an agent.' },
      ],
      images: { dune_marker: { 'epoch:sci_fi': trianglePng() } },
    };
    const dry = await call('POST', '/api/placeables/import/json', { text: JSON.stringify(bundle) });
    assert.equal(dry.status, 200);
    const [a, b] = dry.json['entries'];
    assert.equal(a.action, 'new');
    assert.deepEqual(a.images, ['epoch:sci_fi']);
    assert.equal(b.action, 'replace');
    assert.ok(b.diff.includes('name') && b.diff.includes('description'));
    assert.ok(!fs.existsSync(path.join(camp(), 'placeables', 'dune_marker.json')), 'dry run writes nothing');
    const commit = await call('POST', '/api/placeables/import/json?commit=1', { text: JSON.stringify(bundle), resolutions: { [b.key]: 'copy' } });
    assert.deepEqual(commit.json['committed'], ['dune_marker', 'crossroads_signpost_import']);
    const marker = (await call('GET', '/api/placeables/dune_marker')).json['item'];
    assert.equal(marker.status, 'draft');
    assert.equal(marker.visual.epochs.sci_fi.sprite, 'Placeables/dune_marker/sci_fi_base');
    assert.ok(fs.existsSync(spriteFile('Placeables/dune_marker/sci_fi_base')));
    const orig = (await call('GET', '/api/placeables/crossroads_signpost')).json['item'];
    assert.equal(orig.name, 'Crossroads Signpost', 'copy left the original alone');
    // a partial agent answer merges over the existing item and closes the data request
    await call('POST', '/api/placeables/oak_barrel/requests', { kind: 'data', prompt: 'fill it in' });
    const merge = await call('POST', '/api/placeables/import/json?commit=1', { text: JSON.stringify({ placeable: { id: 'oak_barrel', tags: ['storage', 'cider'] } }) });
    assert.deepEqual(merge.json['committed'], ['oak_barrel']);
    const barrel = (await call('GET', '/api/placeables/oak_barrel')).json['item'];
    assert.deepEqual(barrel.tags, ['storage', 'cider']);
    assert.equal(barrel.visual.procedural.archetype, 'barrel', 'untouched fields survive');
    assert.equal(barrel.requests[0].status, 'done');
    const bad = await call('POST', '/api/placeables/import/json', { text: 'nope' });
    assert.ok(bad.json['errors'].length);
  });

  it('imports an existing puppet prop or foliage cutout as a draft', async () => {
    const prop = await call('POST', '/api/placeables/import/from', { from: 'prop', id: 'treasure_chest' });
    assert.equal(prop.status, 201);
    assert.equal(prop.json['item'].interaction.kind, 'loot');
    assert.match(prop.json['item'].visual.sprite, /^Props\/treasure_chest\//);
    const cut = await call('POST', '/api/placeables/import/from', { from: 'foliage', id: 'tree_oak_a' });
    assert.equal(cut.json['item'].visual.sprite, 'Foliage/forest/tree_oak_a');
    assert.equal((await call('POST', '/api/placeables/import/from', { from: 'prop', id: 'nope' })).status, 404);
  });

  it('duplicates and renames (updating town props and dressing)', async () => {
    const d = await call('POST', '/api/placeables/red_pennant/duplicate', {});
    assert.equal(d.json['item'].id, 'red_pennant_copy');
    assert.equal(d.json['item'].visual.sprite, 'Placeables/red_pennant_copy/base');
    assert.ok(fs.existsSync(spriteFile('Placeables/red_pennant_copy/base')), 'sprites copied');
    const dressing = (await call('GET', '/api/dressing')).json;
    dressing.biomes.desert.town.entries = [{ id: 'iron_lamp_post', weight: 2 }];
    assert.equal((await call('PUT', '/api/dressing', dressing)).status, 200);
    const r = await call('POST', '/api/placeables/iron_lamp_post/rename', { newId: 'street_lamp' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json['towns'], ['sun_dune_oasis']);
    assert.equal(r.json['dressing'], true);
    const town = (await call('GET', '/api/town-layouts/sun_dune_oasis')).json['town'];
    assert.ok(town.props.some((p: any) => p.placeableId === 'street_lamp') && !town.props.some((p: any) => p.placeableId === 'iron_lamp_post'));
    assert.equal((await call('GET', '/api/dressing')).json.biomes.desert.town.entries[0].id, 'street_lamp');
    assert.equal((await call('POST', '/api/placeables/street_lamp/rename', { newId: 'oak_barrel' })).status, 409);
  });

  it('refuses to delete items in use unless forced', async () => {
    const used = await call('DELETE', '/api/placeables/street_lamp');
    assert.equal(used.status, 409);
    assert.ok(used.json['details'].includes('town:sun_dune_oasis'));
    const free = await call('DELETE', '/api/placeables/red_pennant_copy');
    assert.equal(free.status, 200);
    assert.ok(!fs.existsSync(spriteFile('Placeables/red_pennant_copy/base')), 'sprites deleted too');
    assert.equal((await call('DELETE', '/api/placeables/red_pennant_copy')).status, 404);
  });

  it('edits town layout props with the Stage Creator validation', async () => {
    const list = await call('GET', '/api/town-layouts');
    assert.ok(list.json['towns'].some((t: any) => t.id === 'sun_dune_oasis' && t.props > 0));
    const town = (await call('GET', '/api/town-layouts/sun_dune_oasis')).json['town'];
    const props = town.props.concat([{ id: 'new_bench', placeableId: 'street_bench', x: 45.5, y: 1, depth: 'street' }]);
    const ok = await call('PUT', '/api/town-layouts/sun_dune_oasis/props', { props });
    assert.equal(ok.status, 200);
    const raw = fs.readFileSync(path.join(camp(), 'towns', 'sun_dune_oasis.json'), 'utf8');
    assert.match(raw, /"new_bench"/);
    const floating = await call('PUT', '/api/town-layouts/sun_dune_oasis/props', { props: props.concat([{ id: 'floating', placeableId: 'street_bench', x: 45.5, y: 7 }]) });
    assert.equal(floating.status, 422);
    assert.match(floating.json['details'][0].message, /not standing on a surface/);
    const dupe = await call('PUT', '/api/town-layouts/sun_dune_oasis/props', { props: [props[0], props[0]] });
    assert.equal(dupe.status, 422);
    assert.equal((await call('PUT', '/api/town-layouts/nope/props', { props: [] })).status, 404);
  });

  it('validates dressing.json', async () => {
    const d = (await call('GET', '/api/dressing')).json;
    d.biomes.forest.wild.density = 2;
    d.biomes.forest.wild.entries = [{ id: 'ghost_item', weight: 1 }];
    const r = await call('PUT', '/api/dressing', d);
    assert.equal(r.status, 400);
    assert.equal(r.json['details'].length, 2);
  });

  it('builds batch brief context for towns, monuments and biomes', async () => {
    const t = await call('GET', '/api/placeables/brief-context?target=town:sun_dune_oasis');
    assert.equal(t.json['target'].name, 'Sun-Dune Oasis');
    assert.ok(t.json['target'].details.some((d: string) => /Crisis/.test(d)), 'epoch crises from towns.json');
    assert.ok(t.json['existing'].length > 10);
    const m = await call('GET', '/api/placeables/brief-context?target=monument:sunlit_glade');
    assert.ok(m.json['target'].details.some((d: string) => /Scenario/.test(d)));
    assert.equal((await call('GET', '/api/placeables/brief-context?target=biome:desert')).json['target'].biomeId, 'desert');
    assert.equal((await call('GET', '/api/placeables/brief-context?target=nope')).status, 400);
  });

  it('exports production items only and bakes procedural art to PNG', async () => {
    const g = await call('GET', '/api/placeables/export');
    assert.deepEqual(g.json['placeables'].map((p: any) => p.id), ['village_well']);
    assert.ok(g.json['drafts'] > 10);
    assert.equal(g.json['bake'].length, 3, 'one baked image per listed epoch');
    const target = path.join(root, 'export-out');
    const w = await call('POST', '/api/placeables/export', { targetDir: target });
    assert.equal(w.status, 200);
    const bundle = JSON.parse(fs.readFileSync(path.join(target, 'placeables.json'), 'utf8'));
    assert.equal(bundle.placeables.length, 1);
    for (const b of bundle.bake) {
      const png = decodePng(new Uint8Array(fs.readFileSync(path.join(target, 'Sprites', `${b.sprite}.png`))));
      assert.ok(png.width > 50 && png.height > 200, `${b.sprite} baked`);
    }
  });

  it('ships the placeables engine and answers the hub key probe', async () => {
    const res = await fetch(`${base}/ui/engine.js`);
    const sandbox: Record<string, any> = { window: {} };
    vm.createContext(sandbox);
    vm.runInContext(await res.text(), sandbox);
    const E = sandbox['window'].StageEngine;
    for (const fn of ['buildPlaceableDesign', 'validatePlaceable', 'placeableCompleteness', 'townSceneLayout', 'dressTown', 'scatterPlaceables', 'placeableArtPrompt', 'validateTown']) assert.equal(typeof E[fn], 'function', fn);
    for (const f of ['items.js', 'ai.js']) assert.equal((await fetch(`${base}/ui/${f}`)).status, 200);
    const hub = await call('GET', '/api/hub-gemini-key');
    assert.equal(hub.json['available'], false, 'no hub key in the temp checkout');
    assert.equal(hub.json['key'], undefined);
  });
});
