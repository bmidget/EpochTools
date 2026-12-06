import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { loadCampaign } from '../../shared/src/loader.ts';
import { DataRepository, MasterOnlyExportError, mergePuzzleFiles } from '../../shared/src/repository.ts';
import type { PuzzlesFile } from '../../shared/src/schemas.ts';

/** puzzles.json through the shared data layer: loader, master/playground merge and the Unity export guard. */

const MASTER_FILE = path.join(process.cwd(), 'data', 'master', 'BaseCampaign', 'puzzles.json');
const masterJson = () => JSON.parse(fs.readFileSync(MASTER_FILE, 'utf8')) as PuzzlesFile;

describe('puzzles.json in the campaign bundle', () => {
  let root = '';
  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'puzzle-data-'));
    fs.cpSync(path.join(process.cwd(), 'data', 'master', 'BaseCampaign'), path.join(root, 'data', 'master', 'BaseCampaign'), { recursive: true });
    fs.mkdirSync(path.join(root, 'data', 'playground', 'puzzles'), { recursive: true });
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it('the loader reads it as an optional file', () => {
    const bundle = loadCampaign(path.join(process.cwd(), 'data', 'master', 'BaseCampaign'));
    assert.deepEqual(bundle.puzzles, masterJson());
    const noPuzzles = fs.mkdtempSync(path.join(os.tmpdir(), 'no-puzzles-'));
    try {
      fs.cpSync(path.join(process.cwd(), 'data', 'master', 'BaseCampaign'), noPuzzles, { recursive: true });
      fs.rmSync(path.join(noPuzzles, 'puzzles.json'));
      assert.equal(loadCampaign(noPuzzles).puzzles, undefined, 'campaigns without puzzles still load');
    } finally {
      fs.rmSync(noPuzzles, { recursive: true, force: true });
    }
  });

  it('merged scope layers playground puzzles and abilities over master by id, tagging their origin', () => {
    const pg: Partial<PuzzlesFile> = {
      abilities: [{ id: 'glide', name: 'Glide', baseline: false, grantedByKeyTags: ['wind_up_mechanism'] }],
      puzzles: [{ ...masterJson().puzzles[0]!, name: 'Edited Cliff' }, { ...masterJson().puzzles[0]!, id: 'pg_only', name: 'Playground Only' }],
    };
    fs.writeFileSync(path.join(root, 'data', 'playground', 'puzzles', 'puzzles.json'), JSON.stringify(pg), 'utf8');
    const repo = new DataRepository(root);
    const merged = repo.loadScope('merged').puzzles!;
    assert.deepEqual(merged.puzzles.map((p) => `${p.id}:${p.origin}`), ['high_cliff_ascent:playground', 'crate_courtyard:master', 'sunbeam_sanctum:master', 'pg_only:playground']);
    assert.equal(merged.puzzles[0]!.name, 'Edited Cliff');
    assert.deepEqual(merged.abilities.map((a) => `${a.id}:${a.origin}`), ['jump:master', 'push:master', 'climb:master', 'glide:playground']);
    assert.equal(merged.levelHeight, 1.2);
    assert.equal(repo.loadScope('master').puzzles!.puzzles[0]!.name, 'The High Cliff');
  });

  it('Unity export writes master puzzles.json verbatim and refuses playground puzzles', () => {
    const repo = new DataRepository(root);
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'puzzle-export-'));
    try {
      repo.exportMasterToUnity(out);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'puzzles.json'), 'utf8')), masterJson());
      assert.throws(
        () => repo.exportMasterToUnity(out, repo.loadScope('merged')),
        (err: unknown) => err instanceof MasterOnlyExportError && err.offendingIds.includes('pg_only')
      );
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });

  it('mergePuzzleFiles handles missing sides', () => {
    assert.equal(mergePuzzleFiles(undefined, {}), undefined);
    const onlyPg = mergePuzzleFiles(undefined, { puzzles: [masterJson().puzzles[0]!] })!;
    assert.equal(onlyPg.puzzles[0]!.origin, 'playground');
    assert.deepEqual(onlyPg.abilities, []);
  });
});

describe('game-side exports and the production list', () => {
  const DIR = path.join(process.cwd(), 'data', 'master', 'BaseCampaign');
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));

  it('puzzle_kits.json and puzzle_conformance.json are up to date with puzzles.json (npm run puzzles:export)', async () => {
    const { buildUnityExports } = await import('../../packages/puzzle-creator/src/exportUnity.ts');
    const fresh = JSON.parse(JSON.stringify(buildUnityExports(DIR)));
    assert.deepEqual(read('puzzle_kits.json'), fresh.kits);
    assert.deepEqual(read('puzzle_conformance.json'), fresh.conformance);
  });

  it('prefabs.json defines every object the piece library, rooms and the master puzzles use', async () => {
    const { pieceCatalog, expandPiece } = await import('../../packages/puzzle-creator/src/puzzleEngine.ts');
    const catalog = read('prefabs.json') as { prefabs: Array<{ id: string; states: Record<string, string>; status: string }>; animations: Array<{ id: string }> };
    const ids = catalog.prefabs.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length, 'unique prefab ids');
    for (const x of catalog.prefabs) {
      assert.ok(['needed', 'in_progress', 'ready', 'procedural'].includes(x.status), `${x.id} status`);
      assert.ok(Object.keys(x.states).length > 0, `${x.id} states`);
    }
    // Every kind any piece can generate, with every look.
    const zones = [{ id: 'a', elevation: 0 }, { id: 'b', elevation: 1 }];
    const fake = { zones, pieces: [{ id: 'g', type: 'gate', from: 'a', to: 'b' }] } as never;
    for (const c of pieceCatalog()) {
      const looks = (c.fields.find((f: { key: string }) => f.key === 'look')?.options as string[] | undefined) ?? [undefined];
      const objects = (c.fields.find((f: { key: string }) => f.key === 'object')?.options as string[] | undefined) ?? [undefined];
      for (const look of looks) for (const object of objects) {
        const ex = expandPiece(fake, { id: 'x', type: c.type, from: 'a', to: 'b', zone: 'a', opens: 'g', item: 'k', ability: 'climb', look, object, when: [{ id: 'g', state: 'open' }] });
        for (const e of ex.elements) assert.ok(ids.includes(e.kind), `${c.type}${look ? ' / ' + look : ''} → prefab '${e.kind}'`);
      }
    }
    for (const k of read('puzzle_kits.json').kits) {
      for (const id of k.requirements.prefabs) assert.ok(ids.includes(id), `${k.puzzleId} needs prefab '${id}'`);
      for (const a of k.requirements.animations) assert.ok(catalog.animations.some((x) => x.id === a), `${k.puzzleId} needs animation '${a}'`);
    }
  });

  it('sites.json lists the four kinds of places puzzles live in', () => {
    const sites = read('sites.json') as { siteKinds: Array<{ id: string }>; examples: Array<{ kind: string }> };
    assert.deepEqual(sites.siteKinds.map((k) => k.id), ['overworld', 'cave', 'house', 'monument']);
    for (const e of sites.examples) assert.ok(sites.siteKinds.some((k) => k.id === e.kind));
  });
});
