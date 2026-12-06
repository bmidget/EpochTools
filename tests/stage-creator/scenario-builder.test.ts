import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { narrativePayload } from '../../packages/narrative-sim/src/server.ts';
import { createStageCreatorServer } from '../../packages/stage-creator/src/server.ts';
import { DataRepository } from '../../shared/src/repository.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The Stage Creator is the source of truth for monuments: edits published from it must show up in the
 * scenario builder (narrative-sim), which reads monuments.json (plus playground overrides) on every request.
 */
let root = '';
let base = '';
let server: http.Server | null = null;

async function call(method: string, p: string, body?: unknown) {
  const res = await fetch(`${base}${p}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as any };
}
/** What the scenario builder's /api/narrative serves for a scope. */
function scenarioBuilder(scope: 'master' | 'merged') {
  const repo = new DataRepository(root);
  return narrativePayload(scope, repo.loadScope(scope), repo);
}
const monumentIn = (scope: 'master' | 'merged', id: string) => scenarioBuilder(scope).interactables.find((i: any) => i.id === id) as any;

describe('Stage Creator → scenario builder (monuments)', () => {
  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-creator-sb-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    // a campaign file that refers to the glade by id (renames must follow it)
    fs.writeFileSync(path.join(root, 'data', 'playground', 'scenarios', 'landmark_shifts.json'), JSON.stringify({
      landmarkTransformations: [{ id: 'glade_bloom', landmarkId: 'sunlit_glade', fromState: 'glade_serene', toState: 'glade_bloom', triggerEpochId: 'stone_age', targetEpochId: 'fantasy', requiredActionTag: '', description: 'x' }],
    }, null, 2), 'utf8');
    server = createStageCreatorServer(root);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  after(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('a new title (stage name) shows in the scenario builder once published as production ready', async () => {
    const { json } = await call('GET', '/api/stages/sunlit_glade');
    const stage = json.stage;
    stage.name = 'The Glade of Erana';
    stage.status = 'draft';
    let r = await call('PUT', '/api/stages/sunlit_glade', stage); // draft: not published yet
    assert.equal(r.json.monument, null);
    assert.equal(monumentIn('master', 'sunlit_glade').displayName, 'The Sunlit Glade');
    stage.status = 'production';
    r = await call('PUT', '/api/stages/sunlit_glade', stage);
    assert.equal(r.json.monument.action, 'updated');
    for (const scope of ['master', 'merged'] as const) {
      const m = monumentIn(scope, 'sunlit_glade');
      assert.equal(m.displayName, 'The Glade of Erana', scope);
      assert.equal(m.name, 'The Glade of Erana', scope);
    }
  });

  it('a new monument id renames the record everywhere (no stale duplicate)', async () => {
    const count = scenarioBuilder('master').interactables.length;
    const refs = await call('GET', '/api/monuments/sunlit_glade/references');
    assert.deepEqual(refs.json.references.map((x: any) => [path.basename(x.file), x.count]), [['landmark_shifts.json', 1]]);
    const { json } = await call('GET', '/api/stages/sunlit_glade');
    const stage = json.stage;
    stage.monumentId = 'glade_of_erana';
    const r = await call('PUT', '/api/stages/sunlit_glade', stage);
    assert.equal(r.status, 200);
    assert.equal(r.json.monument.action, 'renamed');
    assert.equal(r.json.monument.renamedFrom, 'sunlit_glade');
    const sb = scenarioBuilder('master');
    assert.equal(sb.interactables.length, count, 'renamed, not duplicated');
    assert.ok(!sb.interactables.some((i: any) => i.id === 'sunlit_glade'));
    const renamed = sb.interactables.find((i: any) => i.id === 'glade_of_erana') as any;
    assert.equal(renamed.displayName, 'The Glade of Erana');
    assert.ok(renamed.setsFlags.includes('sunlit_glade:rested'), 'flag names are kept');
    // the reference in the other campaign file followed the rename
    const shifts = scenarioBuilder('merged').landmarkTransformations.find((x: any) => x.id === 'glade_bloom') as any;
    assert.equal(shifts.landmarkId, 'glade_of_erana');
    // the stage remembers what it published; saving again is a plain update
    const again = await call('GET', '/api/stages/sunlit_glade');
    assert.equal(again.json.stage.publishedMonumentId, 'glade_of_erana');
    const r2 = await call('PUT', '/api/stages/sunlit_glade', again.json.stage);
    assert.equal(r2.json.monument.action, 'unchanged');
  });

  it('a rename that would collide with another monument is refused', async () => {
    const { json } = await call('GET', '/api/stages/sunlit_glade');
    json.stage.monumentId = 'elder_bough';
    const r = await call('PUT', '/api/stages/sunlit_glade', json.stage);
    assert.match(r.json.validation.errors.map((e: any) => e.message).join(), /already defined by stage "elder_bough"/);
  });

  it('a narrative playground copy hides the published record until it is removed', async () => {
    // the scenario builder's own monument editor keeps its edits as a playground copy
    const repo = new DataRepository(root);
    const orchardRecord = repo.loadScope('master').interactables.interactables.find((i: any) => i.id === 'strawland_orchard')!;
    repo.savePlaygroundRecord('interactable', { ...orchardRecord, subtitle: 'The Candlelit Haunted Valley' } as any);
    const overview = (await call('GET', '/api/monuments')).json.monuments;
    assert.equal(overview.find((m: any) => m.id === 'strawland_orchard').playgroundOverride, true);
    const { json } = await call('GET', '/api/stages/strawland_orchard');
    assert.match(json.validation.warnings.map((w: any) => w.message).join(), /narrative playground has its own copy/);
    const stage = json.stage;
    stage.monument.subtitle = 'Where the Candle Burns';
    stage.status = 'production';
    await call('PUT', '/api/stages/strawland_orchard', stage);
    assert.equal(monumentIn('master', 'strawland_orchard').subtitle, 'Where the Candle Burns');
    assert.notEqual(monumentIn('merged', 'strawland_orchard').subtitle, 'Where the Candle Burns', 'the playground copy wins in the merged view');
    const r = await call('DELETE', '/api/monuments/strawland_orchard/playground-override');
    assert.equal(r.status, 200);
    assert.equal(monumentIn('merged', 'strawland_orchard').subtitle, 'Where the Candle Burns');
    assert.equal((await call('DELETE', '/api/monuments/strawland_orchard/playground-override')).status, 404);
  });
});
