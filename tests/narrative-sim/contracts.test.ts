import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DataRepository } from '../../shared/src/repository.ts';
import { validateCampaign } from '../../shared/src/validator.ts';
import { createNarrativeSimServer } from '../../packages/narrative-sim/src/server.ts';

/**
 * Contract tests: the response shapes the browser UI relies on, and the on-disk structure of
 * the Playground files that interactive saving writes. Shapes check required keys and types,
 * not exact values, so data edits do not break them but renamed / removed fields do.
 */

type Spec = 'string' | 'number' | 'boolean' | 'array' | 'object' | 'any' | 'string?' | 'object|null' | Spec[] | { [k: string]: Spec };

function shape(value: unknown, spec: Spec, at = '$'): void {
  if (spec === 'any') return;
  if (Array.isArray(spec)) {
    assert.ok(Array.isArray(value), `${at} should be an array`);
    (value as unknown[]).forEach((v, i) => shape(v, spec[0]!, `${at}[${i}]`));
    return;
  }
  if (typeof spec === 'object') {
    assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${at} should be an object`);
    for (const [k, s] of Object.entries(spec)) {
      assert.ok(k in (value as object), `${at}.${k} is missing`);
      shape((value as Record<string, unknown>)[k], s, `${at}.${k}`);
    }
    return;
  }
  if (spec === 'string?') { assert.ok(value === undefined || typeof value === 'string', `${at} should be a string or absent`); return; }
  if (spec === 'object|null') { assert.ok(value === null || typeof value === 'object', `${at} should be an object or null`); return; }
  if (spec === 'array') { assert.ok(Array.isArray(value), `${at} should be an array`); return; }
  if (spec === 'object') { assert.ok(value && typeof value === 'object', `${at} should be an object`); return; }
  assert.equal(typeof value, spec, `${at} should be a ${spec}`);
}

function tempRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'narrative-contract-'));
  fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
  return root;
}
function snapshotDir(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name);
      if (fs.existsSync(path.join(p, '.')) && !name.includes('.')) { try { walk(p); continue; } catch { /* file */ } }
      out.set(p.slice(dir.length), fs.readFileSync(p).toString());
    }
  };
  walk(dir);
  return out;
}
async function withServer<T>(root: string, fn: (call: (method: string, p: string, body?: unknown) => Promise<{ status: number; json: any }>) => Promise<T>): Promise<T> {
  const server = createNarrativeSimServer(root);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const call = async (method: string, p: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${addr.port}${p}`, {
      method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    return { status: res.status, json: await res.json() };
  };
  try {
    return await fn(call);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

const CHRONICLE: Spec = { loopCount: 'number', currentEpochId: 'string', corruption: 'number', globalFlags: 'object', scopedFlags: 'object', playerTraits: ['string'], ownedItemTags: ['string'], landmarkStates: 'object' };
const DIALOGUE: Spec = { npcId: 'string', npcName: 'string', tierUsed: 'number', entryId: 'string', lines: ['string'], flagsSet: ['string'] };
const GRAPH_NODE: Spec = { id: 'string', kind: 'string', label: 'string' };

describe('API contracts the UI depends on', () => {
  it('GET /api/narrative', async () => {
    await withServer(process.cwd(), async (call) => {
      const { status, json } = await call('GET', '/api/narrative?scope=merged');
      assert.equal(status, 200);
      shape(json, {
        scope: 'string', epochs: [{ id: 'string', order: 'number', name: 'string' }], biomes: [{ id: 'string', name: 'string', tags: ['string'] }],
        landmarkTransformations: [{ id: 'string', landmarkId: 'string', fromState: 'string', toState: 'string', triggerEpochId: 'string', requiredActionTag: 'string' }],
        towns: [{ id: 'string', name: 'string', biomeId: 'string', epochVariants: 'object', npcs: [{ id: 'string', name: 'string', role: 'string', dialogue: { tier1Personal: 'array', tier2Trait: 'array', tier3Crisis: 'array' } }] }],
        interactables: [{ id: 'string', name: 'string', biomeId: 'string', initialState: 'string', requiredKeyTag: 'string', setsFlags: ['string'], scenarios: [{ id: 'string', title: 'string', weight: 'number', requiredKeyTag: 'string', setsFlags: ['string'] }] }],
        quests: [{ id: 'string', title: 'string', steps: [{ stepIndex: 'number', epochId: 'string', requiredFlag: 'string' }] }],
        keyItems: [{ id: 'string', name: 'string', overworldKeyTag: 'string' }], cards: [{ id: 'string', name: 'string' }], maxCorruption: 'number', knownTraits: ['string'],
        masterIds: { town: ['string'], interactable: ['string'], quest: ['string'], transform: ['string'] }, playgroundScenarioIds: ['string'],
        graph: { nodes: [GRAPH_NODE], edges: [{ from: 'string', to: 'string', kind: 'string' }], warnings: [{ kind: 'string', nodeId: 'string', message: 'string' }] },
      });
    });
  });

  it('POST /api/world keeps its original fields and adds the playthrough ones', async () => {
    await withServer(process.cwd(), async (call) => {
      const { status, json } = await call('POST', '/api/world?scope=merged', { seed: 'CONTRACT', ownedItemTags: ['clear_sand'], actions: [{ type: 'interact', interactableId: 'desert_boulder' }, { type: 'advance' }] });
      assert.equal(status, 200);
      shape(json, {
        scope: 'string',
        world: { seed: 'string', chosenCharacterId: 'string', activeBiomes: 'array', epochCycle: 'array',
          towns: [{ townId: 'string', biomeId: 'string', visibility: 'string', epochNames: 'object' }],
          monuments: [{ interactableId: 'string', biomeId: 'string', physicalSetPiece: 'string', rolledScenario: 'object|null', currentState: 'string' }],
          chronicle: CHRONICLE },
        dialogues: [DIALOGUE],
        dialogueTraces: [{ npcId: 'string', townId: 'string', tierUsed: 'number', entryId: 'string', entries: [{ tier: 'number', entryId: 'string', matched: 'boolean', selected: 'boolean', conditions: [{ label: 'string', ok: 'boolean' }] }] }],
        quests: { totalQuests: 'number', completedQuests: 'number', quests: [{ questId: 'string', title: 'string', steps: [{ stepIndex: 'number', completed: 'boolean', requiredFlag: 'string' }] }], unlockedRewards: 'array' },
        timeline: [{ index: 'number', epochId: 'string', loopCount: 'number', dialogues: [DIALOGUE], acquired: ['string'], flagsSet: ['string'], questStepsCompleted: 'array', landmarkStates: 'object',
          interactions: [{ interactableId: 'string', name: 'string', keyTag: 'string', success: 'boolean', stateBefore: 'string', flagsSet: ['string'] }] }],
        forecast: { fromEpochId: 'string', nextEpochId: 'string', nextLoopCount: 'number', onAdvance: 'array',
          options: [{ interactableId: 'string', name: 'string', keyTag: 'string', acquire: ['string'], success: 'boolean', alreadyDoneThisEpoch: 'boolean',
            unlocks: [{ key: 'string', kind: 'string', when: 'string', because: [{ kind: 'string', id: 'string' }] }] }] },
        ownedItemTags: ['string'], actions: 'array',
      });
      assert.equal(json.timeline.length, 2);
    });
  });

  it('POST /api/audit, /api/situation and /api/edits/preview', async () => {
    await withServer(process.cwd(), async (call) => {
      shape((await call('POST', '/api/audit?scope=merged', {})).json, { seedsTested: 'number', softLocks: ['string'], unreachableQuests: ['string'], unreachableTier1Dialogues: ['string'], allClear: 'boolean' });
      shape((await call('POST', '/api/situation?scope=merged', { flags: ['cleared_oasis_mill_sand'] })).json, {
        situation: { epochId: 'string', loopCount: 'number', flags: ['string'], itemTags: ['string'], traits: ['string'], landmarkStates: 'object' },
        people: [{ npcId: 'string', npcName: 'string', townId: 'string', townName: 'string', says: 'object|null',
          oneAway: [{ entryId: 'string', tier: 'number', line: 'string', setsFlags: ['string'], wouldPlay: 'boolean', missing: { kind: 'string', id: 'string' } }] }],
        places: [{ interactableId: 'string', name: 'string', biomeId: 'string', state: 'string',
          options: [{ id: 'string', title: 'string', chance: 'number', keyTag: 'string', canDo: 'boolean', setsFlags: ['string'] }], shiftsNow: 'array', shiftsLater: 'array' }],
        perches: [{ townId: 'string', perchId: 'string', keyTag: 'string', canDo: 'boolean', setsFlag: 'string' }],
        quests: [{ questId: 'string', title: 'string', steps: [{ stepIndex: 'number', requiredFlag: 'string', done: 'boolean' }] }],
      });
      const narrative = (await call('GET', '/api/narrative?scope=merged')).json;
      const town = narrative.towns.find((t: { id: string }) => t.id === 'town_oasis_camp');
      const preview = await call('POST', '/api/edits/preview', { kind: 'town', record: town, world: { seed: 'CONTRACT' } });
      shape(preview.json, {
        validation: { added: ['string'], resolved: ['string'] }, graphWarnings: { added: ['string'], resolved: ['string'] },
        audit: { beforeClear: 'boolean', afterClear: 'boolean', added: ['string'], resolved: ['string'] },
        run: { lines: 'array', quests: 'array', landmarks: 'array', rolls: 'array' }, noEffect: 'boolean',
      });
      assert.equal(preview.json.noEffect, true, 'previewing an unchanged record changes nothing');
    });
  });

  it('errors are JSON { error } with 400 / 404', async () => {
    await withServer(process.cwd(), async (call) => {
      for (const [method, p, body] of [
        ['POST', '/api/world', '{nope'], ['POST', '/api/world', { actions: [{ type: 'fly' }] }], ['POST', '/api/situation', { epochId: 'x' }],
        ['POST', '/api/edits/preview', { kind: 'quest', record: {} }], ['POST', '/api/edits/save', { kind: 'bogus', record: {} }], ['POST', '/api/edits/revert', { kind: 'town' }],
      ] as Array<[string, string, unknown]>) {
        const r = await call(method, p, body);
        assert.equal(r.status, 400, `${p} ${JSON.stringify(body)}`);
        shape(r.json, { error: 'string' });
      }
      const missing = await call('GET', '/api/nothing-here');
      assert.equal(missing.status, 404);
      shape(missing.json, { error: 'string' });
    });
  });
});

describe('Interactive saving preserves data structures', () => {
  it('writes only the right Playground file, keeps its other records, and never touches Master', async () => {
    const root = tempRepo();
    const repo = new DataRepository(root);
    const masterBefore = snapshotDir(path.join(root, 'data', 'master'));
    const pgDir = path.join(root, 'data', 'playground', 'scenarios');
    const pgBefore = snapshotDir(path.join(root, 'data', 'playground'));
    const townsBefore = JSON.parse(fs.readFileSync(path.join(pgDir, 'towns.json'), 'utf8'));
    try {
      await withServer(root, async (call) => {
        const narrative = (await call('GET', '/api/narrative?scope=merged')).json;
        const town = narrative.towns.find((t: { id: string }) => t.id === 'town_oasis_camp');
        town.npcs[0].dialogue.tier3Crisis[0].lines = ['Edited.'];
        const saved = await call('POST', '/api/edits/save', { kind: 'town', record: town });
        shape(saved.json, { ok: 'boolean', kind: 'string', id: 'string', savedPath: 'string', layer: 'string' });
        assert.equal(saved.json.layer, 'playground');
        // Saving twice never duplicates a record.
        await call('POST', '/api/edits/save', { kind: 'town', record: town });

        const file = JSON.parse(fs.readFileSync(path.join(pgDir, 'towns.json'), 'utf8'));
        shape(file, { towns: [{ id: 'string', origin: 'string', npcs: 'array' }] });
        assert.equal(file.towns.filter((t: { id: string }) => t.id === 'town_oasis_camp').length, 1);
        for (const t of townsBefore.towns) assert.deepEqual(file.towns.find((x: { id: string }) => x.id === t.id), t, `${t.id} unchanged`);
        assert.ok(file.towns.every((t: { origin: string }) => t.origin === 'playground'));
        // Optional fields on a record survive the round trip through the editor API.
        const alley = narrative.towns.find((t: { id: string }) => t.id === 'pg_town_test_alley');
        await call('POST', '/api/edits/save', { kind: 'town', record: alley });
        const after = JSON.parse(fs.readFileSync(path.join(pgDir, 'towns.json'), 'utf8'));
        assert.deepEqual(after.towns.find((t: { id: string }) => t.id === 'pg_town_test_alley').streetStrips, alley.streetStrips);
        assert.deepEqual(after.towns.find((t: { id: string }) => t.id === 'pg_town_test_alley').eavesdropPerches, alley.eavesdropPerches);

        // Other Playground files and all of Master are untouched.
        const pgNow = snapshotDir(path.join(root, 'data', 'playground'));
        for (const [p, text] of pgBefore) if (!p.endsWith('towns.json')) assert.equal(pgNow.get(p), text, `${p} untouched`);
        const masterNow = snapshotDir(path.join(root, 'data', 'master'));
        assert.equal(masterNow.size, masterBefore.size);
        for (const [p, text] of masterBefore) assert.equal(masterNow.get(p), text, `master ${p} untouched`);
        for (const scope of ['master', 'merged'] as const) assert.equal(validateCampaign(repo.loadScope(scope)).isValid, true, `${scope} still valid`);

        // Revert restores the original records exactly.
        await call('POST', '/api/edits/revert', { kind: 'town', id: 'town_oasis_camp' });
        const reverted = JSON.parse(fs.readFileSync(path.join(pgDir, 'towns.json'), 'utf8'));
        assert.deepEqual(reverted.towns.map((t: { id: string }) => t.id), townsBefore.towns.map((t: { id: string }) => t.id));
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('creates quest / landmark-shift files with the right top-level keys, and legacy scenario saves still work', async () => {
    const root = tempRepo();
    const pgDir = path.join(root, 'data', 'playground', 'scenarios');
    for (const f of ['quests.json', 'landmark_shifts.json']) fs.rmSync(path.join(pgDir, f), { force: true });
    try {
      await withServer(root, async (call) => {
        // A save that would make the data invalid is refused with the exact problems, and writes nothing.
        const broken = { id: 'pg_quest_contract', title: 'Contract', questType: 'TownMiniQuest', isMultiEpoch: false,
          steps: [{ stepIndex: 0, epochId: 'stone_age', description: '', requiredFlag: 'found_nomad_cache', rewardType: 'UtilityCard', rewardId: '' }] };
        const refused = await call('POST', '/api/edits/save', { kind: 'quest', record: broken });
        assert.equal(refused.status, 422);
        shape(refused.json, { error: 'string', issues: ['string'] });
        assert.ok(refused.json.issues.some((m: string) => m.includes('missing card')));
        assert.equal(fs.existsSync(path.join(pgDir, 'quests.json')), false, 'nothing written');

        const quest = { ...broken, steps: [{ ...broken.steps[0], rewardId: 'temporal_step' }] };
        assert.equal((await call('POST', '/api/edits/save', { kind: 'quest', record: quest })).status, 200);
        shape(JSON.parse(fs.readFileSync(path.join(pgDir, 'quests.json'), 'utf8')), { quests: [{ id: 'string', origin: 'string', steps: 'array' }] });
        const shift = { id: 'pg_shift_contract', landmarkId: 'glacial_monolith', fromState: 'monolith_frozen', toState: 'monolith_thawed',
          triggerEpochId: 'stone_age', targetEpochId: 'fantasy', requiredActionTag: 'clear_sand', description: '' };
        assert.equal((await call('POST', '/api/edits/save', { kind: 'transform', record: shift })).status, 200);
        shape(JSON.parse(fs.readFileSync(path.join(pgDir, 'landmark_shifts.json'), 'utf8')), { landmarkTransformations: [{ id: 'string', origin: 'string', landmarkId: 'string' }] });
        const merged = new DataRepository(root).loadScope('merged');
        assert.ok(merged.quests.quests.some((q) => q.id === 'pg_quest_contract'));
        assert.ok(merged.epochs.landmarkTransformations.some((x) => x.id === 'pg_shift_contract'));
        assert.equal(validateCampaign(merged).isValid, true);

        const legacy = await call('POST', '/api/scenarios', { id: 'pg_scenario_contract', title: 'Legacy', weight: 30, description: '', requiredKeyTag: 'clear_sand', setsFlags: [] });
        shape(legacy.json, { ok: 'boolean', id: 'string', savedPath: 'string' });
        const scenarios = JSON.parse(fs.readFileSync(path.join(pgDir, 'scenarios.json'), 'utf8'));
        assert.ok(scenarios.scenarios.some((s: { id: string; origin: string }) => s.id === 'pg_scenario_contract' && s.origin === 'playground'));
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
