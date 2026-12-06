import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createPuzzleCreatorServer } from '../../packages/puzzle-creator/src/server.ts';

/** A throwaway repo root holding a copy of the master campaign JSON (+ item sprites), so saves never touch real data. */
function makeTempRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'puzzle-builder-'));
  const src = path.join(process.cwd(), 'data', 'master', 'BaseCampaign');
  fs.cpSync(src, path.join(root, 'data', 'master', 'BaseCampaign'), { recursive: true });
  fs.cpSync(path.join(process.cwd(), 'data', 'master', 'Sprites', 'Items'), path.join(root, 'data', 'master', 'Sprites', 'Items'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data', 'playground'), { recursive: true });
  return root;
}

describe('puzzle-creator server', () => {
  let root = '';
  let server: ReturnType<typeof createPuzzleCreatorServer>;
  let baseUrl = '';

  before(async () => {
    root = makeTempRepo();
    server = createPuzzleCreatorServer(root);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(root, { recursive: true, force: true });
  });

  const post = (p: string, body: unknown, method = 'POST') =>
    fetch(`${baseUrl}${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('serves health, the Puzzle Builder page, its assets and the browser engine', async () => {
    const health = (await (await fetch(`${baseUrl}/api/health`)).json()) as { ok: boolean; service: string };
    assert.equal(health.ok, true);
    assert.equal(health.service, 'puzzle-creator');

    const html = await (await fetch(`${baseUrl}/`)).text();
    assert.match(html, /Puzzle Builder/);
    for (const f of ['app.css', 'app.js', 'stage.js', 'form.js', 'worker.js', 'build.js', 'plan.js']) {
      assert.equal((await fetch(`${baseUrl}/ui/${f}`)).status, 200, f);
    }
    const engine = await (await fetch(`${baseUrl}/ui/engine.js`)).text();
    assert.match(engine, /window\.PuzzleEngine = \{/);
    assert.match(engine, /function bakeWorldKit/, 'the World Kit baker ships with the engine');
    assert.equal((await fetch(`${baseUrl}/ui/secret.txt`)).status, 404);
  });

  it('GET /api/puzzles returns puzzles, vocabularies, items with sprites, hosts and validation', async () => {
    const data = (await (await fetch(`${baseUrl}/api/puzzles`)).json()) as Record<string, any>;
    assert.deepEqual(data['file'].puzzles.map((p: { id: string }) => p.id), ['high_cliff_ascent', 'crate_courtyard', 'sunbeam_sanctum']);
    assert.deepEqual(data['file'].abilities.map((a: { id: string }) => a.id), ['jump', 'push', 'climb']);
    const bellows = data['items'].find((i: { id: string }) => i.id === 'wind_bellows');
    assert.equal(bellows.keyTag, 'clear_sand');
    assert.equal(bellows.sprite, 'Items/wind_bellows/front.png');
    assert.ok(data['hosts'].some((h: { id: string; biomeId: string }) => h.id === 'windgap_crossing' && h.biomeId === 'desert'));
    assert.deepEqual(data['epochs'].map((e: { id: string }) => e.id), ['stone_age', 'fantasy', 'sci_fi']);
    assert.equal(data['validation'].valid, true);
  });

  it('POST /api/validate and /api/solve work by id or with an edited puzzle', async () => {
    const v = (await (await post('/api/validate', { puzzleId: 'high_cliff_ascent' })).json()) as Record<string, any>;
    assert.equal(v['valid'], true);
    assert.equal(v['analysis'].solutions.length, 4);

    const s = (await (await post('/api/solve', { puzzleId: 'high_cliff_ascent', kept: ['old_lift', 'sand_stairs'], loadout: { keyTags: ['wind_up_mechanism'] } })).json()) as Record<string, any>;
    assert.equal(s['solved'], true);
    assert.deepEqual(s['steps'].map((x: { id: string }) => x.id), ['old_lift_power', 'old_lift']);

    const stuck = (await (await post('/api/solve', { puzzleId: 'high_cliff_ascent', kept: ['old_lift'], loadout: {} })).json()) as Record<string, any>;
    assert.equal(stuck['solved'], false);

    assert.equal((await post('/api/validate', { puzzleId: 'nope' })).status, 400);
    const bad = await fetch(`${baseUrl}/api/validate`, { method: 'POST', body: '{not json' });
    assert.equal(bad.status, 400);
  });

  it('POST /api/discover finds the ways to solve a puzzle, including an unsaved one built from pieces', async () => {
    const d = (await (await post('/api/discover', { puzzleId: 'sunbeam_sanctum' })).json()) as Record<string, any>;
    assert.deepEqual(d['routes'].map((r: { parts: string[] }) => r.parts.join(',')).sort(), ['north_crystal', 'turning_mirror,west_crystal', 'wall_mirror']);
    const draft = {
      id: 'draft', name: 'Draft', start: 'low', goal: { zone: 'high' },
      zones: [{ id: 'low', elevation: 0 }, { id: 'high', elevation: 1 }],
      pieces: [{ id: 'hop', type: 'jump', from: 'low', to: 'high' }, { id: 'ivy', type: 'climb', from: 'low', to: 'high', ability: 'climb' }],
      elements: [], actions: [], solutions: [],
    };
    const r = (await (await post('/api/discover', { puzzle: draft })).json()) as Record<string, any>;
    assert.equal(r['routes'].length, 1, 'the ivy is never needed: jumping is baseline');
    assert.deepEqual(r['routes'][0].atoms, []);
  });

  it('PUT compiles pieces before saving and refuses incomplete pieces', async () => {
    const list = (await (await fetch(`${baseUrl}/api/puzzles`)).json()) as Record<string, any>;
    const puzzle = structuredClone(list['file'].puzzles[0]);
    puzzle.pieces.find((x: { id: string }) => x.id === 'old_lift').item = 'clear_sand';
    puzzle.actions = []; // stale: the server rebuilds them from the pieces
    puzzle.solutions.find((x: { id: string }) => x.id === 'old_lift').loadout = { keyTags: ['clear_sand'] };
    const ok = (await (await post('/api/puzzles/high_cliff_ascent', puzzle, 'PUT')).json()) as Record<string, any>;
    assert.equal(ok['ok'], true, JSON.stringify(ok));
    const saved = JSON.parse(fs.readFileSync(path.join(root, 'data', 'playground', 'puzzles', 'puzzles.json'), 'utf8')).puzzles[0];
    assert.deepEqual(saved.actions.find((a: { id: string }) => a.id === 'old_lift_power').needs.keyTags, ['clear_sand']);
    const broken = structuredClone(puzzle);
    delete broken.pieces[0].to;
    const bad = await post('/api/puzzles/high_cliff_ascent', broken, 'PUT');
    assert.equal(bad.status, 400);
    assert.match(((await bad.json()) as Record<string, any>)['issues'][0].message, /boulder: To area is not set/);
    assert.equal((await fetch(`${baseUrl}/api/puzzles/high_cliff_ascent`, { method: 'DELETE' })).status, 200);
  });

  it('POST /api/kit bakes a World Kit and checks it against a site', async () => {
    const r = (await (await post('/api/kit', { puzzleId: 'high_cliff_ascent', siteId: 'sample_cottage' })).json()) as Record<string, any>;
    assert.equal(r['kit'].puzzleId, 'high_cliff_ascent');
    assert.deepEqual(r['kit'].issues, []);
    assert.equal(r['placement'].placeable, false, 'a high cliff does not fit in a cottage');
    const cave = (await (await post('/api/kit', { puzzleId: 'high_cliff_ascent', siteId: 'sample_cave' })).json()) as Record<string, any>;
    assert.equal(cave['placement'].placeable, true);
  });

  it('GET /api/production lists prefabs with their users; PUT saves a definition to the playground', async () => {
    const d = (await (await fetch(`${baseUrl}/api/production`)).json()) as Record<string, any>;
    const lift = d['prefabs'].find((x: { id: string }) => x.id === 'lift');
    assert.deepEqual(lift.usedBy, ['high_cliff_ascent']);
    assert.deepEqual(lift.statesUsed, ['running', 'seized']);
    assert.deepEqual(d['missing'], []);
    assert.ok(d['animations'].some((a: { id: string; status: string }) => a.id === 'climb' && a.status === 'needed'));
    const updated = { ...lift, status: 'ready', unity: { prefab: 'Assets/Puzzles/Lift.prefab' } };
    delete updated.usedBy; delete updated.statesUsed; delete updated.origin;
    const res = (await (await post('/api/prefabs/lift', updated, 'PUT')).json()) as Record<string, any>;
    assert.equal(res['ok'], true);
    const pg = JSON.parse(fs.readFileSync(path.join(root, 'data', 'playground', 'puzzles', 'prefabs.json'), 'utf8'));
    assert.equal(pg.prefabs[0].unity.prefab, 'Assets/Puzzles/Lift.prefab');
    const again = (await (await fetch(`${baseUrl}/api/production`)).json()) as Record<string, any>;
    assert.equal(again['prefabs'].find((x: { id: string }) => x.id === 'lift').status, 'ready');
    assert.equal((await post('/api/prefabs/lift', { id: 'other', name: 'x' }, 'PUT')).status, 400);
  });

  it('POST /api/plan rolls routes for a seed and says what the host needs', async () => {
    const r = (await (await post('/api/plan', { puzzleId: 'high_cliff_ascent', hostId: 'windgap_crossing', seed: 'LOOP_42' })).json()) as Record<string, any>;
    assert.ok(r['roll'].kept.length >= 2);
    assert.equal(r['plan'].placeable, true);
    assert.ok(r['plan'].additions.some((a: { type: string }) => a.type === 'tallCliff'));
    const again = (await (await post('/api/plan', { puzzleId: 'high_cliff_ascent', hostId: 'windgap_crossing', seed: 'LOOP_42' })).json()) as Record<string, any>;
    assert.deepEqual(again['roll'], r['roll'], 'same seed, same routes');

    const haven = (await (await post('/api/plan', { puzzleId: 'high_cliff_ascent', hostId: 'sunlit_glade', kept: ['old_lift'] })).json()) as Record<string, any>;
    assert.equal(haven['plan'].placeable, false);
  });

  it('PUT saves to the playground only, rejects invalid puzzles, DELETE reverts', async () => {
    const list = (await (await fetch(`${baseUrl}/api/puzzles`)).json()) as Record<string, any>;
    const puzzle = structuredClone(list['file'].puzzles[0]);
    puzzle.name = 'The Higher Cliff';
    const masterBefore = fs.readFileSync(path.join(root, 'data', 'master', 'BaseCampaign', 'puzzles.json'), 'utf8');

    const saved = (await (await post('/api/puzzles/high_cliff_ascent', puzzle, 'PUT')).json()) as Record<string, any>;
    assert.equal(saved['ok'], true);
    assert.equal(saved['target'], 'playground');
    const pg = JSON.parse(fs.readFileSync(path.join(root, 'data', 'playground', 'puzzles', 'puzzles.json'), 'utf8'));
    assert.equal(pg.puzzles[0].name, 'The Higher Cliff');
    assert.equal(pg.puzzles[0].origin, undefined, 'origin tags are not written to disk');
    assert.equal(fs.readFileSync(path.join(root, 'data', 'master', 'BaseCampaign', 'puzzles.json'), 'utf8'), masterBefore, 'master untouched');

    const merged = (await (await fetch(`${baseUrl}/api/puzzles`)).json()) as Record<string, any>;
    assert.equal(merged['file'].puzzles[0].name, 'The Higher Cliff');
    assert.equal(merged['file'].puzzles[0].origin, 'playground');
    assert.deepEqual(merged['playgroundIds'], ['high_cliff_ascent']);
    const masterScope = (await (await fetch(`${baseUrl}/api/puzzles?scope=master`)).json()) as Record<string, any>;
    assert.equal(masterScope['file'].puzzles[0].name, 'The High Cliff');

    const broken = structuredClone(puzzle);
    broken.start = 'the_moon';
    const rejected = await post('/api/puzzles/high_cliff_ascent', broken, 'PUT');
    assert.equal(rejected.status, 400);
    const body = (await rejected.json()) as Record<string, any>;
    assert.ok(body['issues'].some((i: { code: string }) => i.code === 'UNKNOWN_ZONE'));

    assert.equal((await post('/api/puzzles/other_id', puzzle, 'PUT')).status, 400, 'URL id must match body id');

    assert.equal((await fetch(`${baseUrl}/api/puzzles/high_cliff_ascent`, { method: 'DELETE' })).status, 200);
    const reverted = (await (await fetch(`${baseUrl}/api/puzzles`)).json()) as Record<string, any>;
    assert.equal(reverted['file'].puzzles[0].name, 'The High Cliff');
    assert.equal((await fetch(`${baseUrl}/api/puzzles/high_cliff_ascent`, { method: 'DELETE' })).status, 404);
  });

  it('serves item sprites and refuses path traversal', async () => {
    const png = await fetch(`${baseUrl}/api/sprite?path=${encodeURIComponent('Items/wind_bellows/front.png')}`);
    assert.equal(png.status, 200);
    assert.equal(png.headers.get('content-type'), 'image/png');
    assert.equal((await fetch(`${baseUrl}/api/sprite?path=${encodeURIComponent('../BaseCampaign/items.json')}`)).status, 404);
  });
});
