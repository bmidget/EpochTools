import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import * as M from '../../packages/stage-creator/src/stageModel.ts';
import { StageStore } from '../../packages/stage-creator/src/stageStore.ts';
import * as T from '../../packages/stage-creator/src/townModel.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Integrity of the Stage Creator data in the repository (read-only): every stage and prefab validates, is
 * stored in canonical form, and every monument stage matches the monuments.json record it publishes. Town layouts
 * validate and link to real towns / interiors; cave scenarios are valid and generate valid, fully walkable caves.
 */
const store = new StageStore(process.cwd());
const defs = store.loadDefinitions();
const refs = store.loadRefs();

describe('Stage Creator data in data/master', () => {
  it('the catalogue is valid', () => {
    assert.deepEqual(M.validateDefinitions(defs).errors, []);
  });

  for (const id of store.ids()) {
    it(`stage ${id} has no errors and is stored canonically`, () => {
      const file = path.join(store.stagesDir, `${id}.json`);
      const raw = fs.readFileSync(file, 'utf8');
      const stage = JSON.parse(raw);
      assert.equal(stage.id, id);
      assert.deepEqual(M.validateStage(stage, defs, refs).errors, []);
      assert.equal(M.formatStageJson(M.tidyStage(M.normalizeStage(JSON.parse(raw)))), raw, 'saved by the Stage Creator (normalised, tidied, formatted)');
    });
  }

  it('every production monument stage matches its published monuments.json record', () => {
    const monumentStages = store.loadAll().filter((s) => s.isMonument);
    assert.ok(monumentStages.length >= 5);
    for (const s of monumentStages.filter((x) => x.status === 'production')) {
      const rec = refs.monuments.find((m) => m['id'] === s.monumentId);
      assert.ok(rec, `${s.id}: monuments.json has ${s.monumentId}`);
      assert.deepEqual(M.monumentDiff(M.monumentRecord(s, defs), rec), [], `${s.id} is in sync`);
      assert.equal(s.publishedMonumentId, s.monumentId, `${s.id} knows what it published`);
    }
  });

  it('every monuments.json record is defined by a stage (the Stage Creator is the source of truth)', () => {
    const owners = refs.monumentOwners;
    for (const m of refs.monuments) assert.ok(owners[m['id']], `monument ${m['id']} has a stage`);
  });

  it('prefabs (if any) are valid', () => {
    for (const p of store.loadPrefabs()) assert.deepEqual(M.validatePrefab(p, defs).errors, [], p['id']);
  });

  it('entrance links (leadsTo) point at stages / town layouts that exist', () => {
    const ids = new Set(store.ids());
    const towns = new Set(store.townIds());
    for (const s of store.loadAll()) {
      for (const e of s.entrances as any[]) {
        if (!e.leadsTo) continue;
        if (e.leadsTo.stageId) assert.ok(ids.has(e.leadsTo.stageId), `${s.id}: entrance ${e.id} leads to stage ${e.leadsTo.stageId}`);
        if (e.leadsTo.townId) assert.ok(towns.has(e.leadsTo.townId), `${s.id}: entrance ${e.id} leads to town ${e.leadsTo.townId}`);
      }
    }
  });

  const townRefs = store.townRefs();
  for (const id of store.townIds()) {
    it(`town layout ${id} is valid, walkable and stored canonically`, () => {
      const file = path.join(store.townsDir, `${id}.json`);
      const raw = fs.readFileSync(file, 'utf8');
      const town = JSON.parse(raw);
      assert.equal(town.id, id);
      const v = T.validateTown(town, defs, townRefs);
      assert.deepEqual(v.errors, []);
      assert.equal(M.formatStageJson(T.normalizeTown(JSON.parse(raw))), raw, 'saved by the town editor');
      if (town.townId) assert.ok(townRefs.towns.some((t: any) => t.id === town.townId), `towns.json has ${town.townId}`);
      for (const b of town.buildings) {
        if (!b.interiorStageId) continue;
        const st = store.load(b.interiorStageId);
        assert.equal(st.kind, 'interior', `${b.id} opens into an interior stage`);
      }
    });
  }

  it('cave scenarios are valid and generate valid, fully reachable caves', () => {
    const scenarios = store.loadCaveScenarios();
    assert.ok(scenarios.length >= 2);
    for (const sc of scenarios) {
      assert.deepEqual(M.validateCaveScenario(sc, defs).errors, [], sc['id']);
      const r = M.generateCave(sc, defs, 'data-test', { prefabs: store.loadPrefabs(), refs });
      assert.deepEqual(M.validateStage(r.stage, defs, refs).errors, [], `${sc['id']} generated cave`);
      assert.equal(r.stage.kind, 'cave');
    }
  });
});
