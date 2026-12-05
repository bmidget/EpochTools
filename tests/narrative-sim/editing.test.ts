import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DataRepository } from '../../shared/src/repository.ts';
import type { TownDefinition } from '../../shared/src/schemas.ts';
import { EditRequestError, parseEdit, parseTownEdit, previewEdit, previewTownEdit } from '../../packages/narrative-sim/src/editing.ts';
import { runPlaythrough } from '../../packages/narrative-sim/src/playthrough.ts';
import { createNarrativeSimServer } from '../../packages/narrative-sim/src/server.ts';

const merged = new DataRepository(process.cwd()).loadScope('merged');
const oasis = (): TownDefinition => JSON.parse(JSON.stringify(merged.towns.towns.find((t) => t.id === 'town_oasis_camp')));
const turbineRun = {
  seed: 'LOOP_ALPHA_42',
  chosenCharacterId: 'character_chronomancer',
  ownedItemTags: ['clear_sand', 'wind_up_mechanism'],
  actions: [
    { type: 'interact' as const, interactableId: 'desert_boulder' },
    { type: 'advance' as const },
    { type: 'interact' as const, interactableId: 'desert_boulder' },
    { type: 'advance' as const },
  ],
};

/** A throwaway copy of the repo's data/ so edits never touch the real files. */
function tempRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'narrative-edit-'));
  fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
  return root;
}

describe('Town edits — validation', () => {
  it('accepts a real town, strips origin, and rejects malformed or ambiguous data', () => {
    const town = parseTownEdit({ town: { ...oasis(), origin: 'master' } });
    assert.equal(town.id, 'town_oasis_camp');
    assert.equal(town.origin, undefined);

    assert.throws(() => parseTownEdit({}), EditRequestError);
    assert.throws(() => parseTownEdit({ town: { ...oasis(), npcs: 'nope' } }), EditRequestError);

    const noLines = oasis();
    noLines.npcs[0]!.dialogue.tier3Crisis[0]!.lines = [];
    assert.throws(() => parseTownEdit({ town: noLines }), /at least one line/);

    const dup = oasis();
    dup.npcs[0]!.dialogue.tier1Personal[1]!.id = dup.npcs[0]!.dialogue.tier1Personal[0]!.id;
    assert.throws(() => parseTownEdit({ town: dup }), /duplicate line id/);

    const badLoop = oasis() as unknown as { npcs: Array<{ dialogue: { tier1Personal: Array<{ minLoop: unknown }> } }> };
    badLoop.npcs[0]!.dialogue.tier1Personal[0]!.minLoop = 'one';
    assert.throws(() => parseTownEdit({ town: badLoop }), /minLoop/);
  });
});

describe('Town edits — impact preview', () => {
  it("shows that blocking Kaelen's repeat mill line lets his turbine line play in E3", () => {
    const town = oasis();
    town.npcs[0]!.dialogue.tier1Personal.find((e) => e.id === 'tinker_hist_mill')!.forbiddenFlags = ['tinker_grateful'];
    const impact = previewTownEdit(merged, town, turbineRun);
    assert.deepEqual(
      impact.run!.lines.map((l) => [l.epochId, l.npcId, l.before, l.after]),
      [['sci_fi', 'npc_dune_tinker', 'T1 tinker_hist_mill', 'T1 tinker_hist_turbine']]
    );
    assert.deepEqual(impact.audit.added, []);
    assert.deepEqual(impact.graphWarnings.added, []);
    assert.equal(impact.noEffect, false);
  });

  it('flags a new line gated on a flag nothing sets (audit + graph warning)', () => {
    const town = oasis();
    town.npcs[0]!.dialogue.tier1Personal.push({
      id: 'tinker_new_line', requiredFlags: ['flag_nobody_sets'], forbiddenFlags: [], minLoop: 1, lines: ['Hello.'], setsFlags: [],
    });
    const impact = previewTownEdit(merged, town, null);
    assert.equal(impact.run, null);
    assert.equal(impact.audit.beforeClear, true);
    assert.equal(impact.audit.afterClear, false);
    assert.ok(impact.audit.added.some((x) => x.includes('npc_dune_tinker:tinker_new_line')));
    assert.ok(impact.graphWarnings.added.some((x) => x.includes('flag_nobody_sets')));
  });

  it('reports no effect for an unchanged town', () => {
    assert.equal(previewTownEdit(merged, oasis(), turbineRun).noEffect, true);
  });
});

describe('Town edits — HTTP save / revert (Playground only)', () => {
  it('saves an override visible only in merged scope, then reverts it', async () => {
    const root = tempRepo();
    const server = createNarrativeSimServer(root);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;
    const post = (p: string, body: unknown) =>
      fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const lineIn = async (scope: string) => {
      const n = (await (await fetch(`${base}/api/narrative?scope=${scope}`)).json()) as { towns: TownDefinition[] };
      const t = n.towns.find((x) => x.id === 'town_oasis_camp')!;
      return { origin: t.origin, lines: t.npcs[0]!.dialogue.tier3Crisis[0]!.lines };
    };
    const masterFile = path.join(root, 'data', 'master', 'BaseCampaign', 'towns.json');
    const masterBefore = fs.readFileSync(masterFile, 'utf8');
    try {
      const town = oasis();
      town.npcs[0]!.dialogue.tier3Crisis[0]!.lines = ['Edited in the sandbox.'];
      const saved = await post('/api/edits/town', { town });
      assert.equal(saved.status, 200);
      assert.equal(((await saved.json()) as { layer: string }).layer, 'playground');

      assert.deepEqual(await lineIn('merged'), { origin: 'playground', lines: ['Edited in the sandbox.'] });
      assert.notDeepEqual((await lineIn('master')).lines, ['Edited in the sandbox.']);
      assert.equal(fs.readFileSync(masterFile, 'utf8'), masterBefore, 'Master file untouched');

      const reverted = await post('/api/edits/town/revert', { id: 'town_oasis_camp' });
      assert.deepEqual(await reverted.json(), { ok: true, kind: 'town', id: 'town_oasis_camp', removed: true });
      assert.notDeepEqual((await lineIn('merged')).lines, ['Edited in the sandbox.']);

      assert.equal((await post('/api/edits/town', { town: { id: 'x' } })).status, 400);
      assert.equal((await post('/api/edits/town/revert', {})).status, 400);
      const bad = await fetch(`${base}/api/edits/preview`, { method: 'POST', body: '{oops' });
      assert.equal(bad.status, 400);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('Monument, quest and landmark-shift edits', () => {
  const boulder = () => JSON.parse(JSON.stringify(merged.interactables.interactables.find((i) => i.id === 'desert_boulder')));
  const windmill = () => JSON.parse(JSON.stringify(merged.quests.quests.find((q) => q.id === 'quest_windmill_restoration')));

  it('validates each kind strictly', () => {
    const negative = boulder();
    negative.scenarios[0].weight = -1;
    assert.throws(() => parseEdit({ kind: 'interactable', record: negative }), /weight/);
    const dupScenario = boulder();
    dupScenario.scenarios[1].id = dupScenario.scenarios[0].id;
    assert.throws(() => parseEdit({ kind: 'interactable', record: dupScenario }), /duplicate scenario id/);

    const dupStep = windmill();
    dupStep.steps[1].stepIndex = 0;
    assert.throws(() => parseEdit({ kind: 'quest', record: dupStep }), /duplicate stepIndex/);
    assert.throws(() => parseEdit({ kind: 'quest', record: { ...windmill(), steps: [] } }), /at least one step/);

    const shift = { ...merged.epochs.landmarkTransformations[0]! };
    assert.equal(parseEdit({ kind: 'transform', record: shift }).kind, 'transform');
    assert.throws(() => parseEdit({ kind: 'transform', record: { ...shift, toState: shift.fromState } }), /must differ/);
    assert.throws(() => parseEdit({ kind: 'nope', record: {} }), /kind must be one of/);
    assert.equal(parseEdit({ town: oasis() }).kind, 'town', 'legacy { town } body still accepted');
  });

  it('previews re-weighted scenarios as a changed roll on this seed', () => {
    const rec = boulder();
    const before = runPlaythrough(merged, turbineRun).world.monuments.find((m) => m.interactableId === 'desert_boulder')!.rolledScenario!;
    for (const s of rec.scenarios) s.weight = s.id === before.id ? 0 : 100;
    const impact = previewEdit(merged, 'interactable', rec, turbineRun);
    assert.equal(impact.run!.rolls.length, 1);
    assert.equal(impact.run!.rolls[0]!.interactableId, 'desert_boulder');
    assert.equal(impact.run!.rolls[0]!.before, before.title);
  });

  it('previews a quest step that nothing can complete', () => {
    const q = windmill();
    q.steps[1].requiredFlag = 'flag_nobody_sets';
    const impact = previewEdit(merged, 'quest', q, null);
    assert.ok(impact.audit.added.some((x) => x.includes('quest_windmill_restoration:step_1(flag_nobody_sets)')));
  });

  it('saves to Playground files, overlays only in merged scope, and never copies Scenario Builder scenarios', async () => {
    const root = tempRepo();
    const repo = new DataRepository(root);
    const server = createNarrativeSimServer(root);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const post = (p: string, body: unknown) =>
      fetch(`http://127.0.0.1:${addr.port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    try {
      // New landmark shift: merged only, tagged playground, revert deletes it.
      const shift = { id: 'pg_test_shift', landmarkId: 'glacial_monolith', fromState: 'monolith_frozen', toState: 'monolith_thawed',
        triggerEpochId: 'stone_age', targetEpochId: 'fantasy', requiredActionTag: 'clear_sand', description: '' };
      assert.equal((await post('/api/edits/save', { kind: 'transform', record: shift })).status, 200);
      const inMerged = repo.loadScope('merged').epochs.landmarkTransformations.find((x) => x.id === 'pg_test_shift');
      assert.equal(inMerged?.origin, 'playground');
      assert.equal(repo.loadScope('master').epochs.landmarkTransformations.some((x) => x.id === 'pg_test_shift'), false);
      await post('/api/edits/revert', { kind: 'transform', id: 'pg_test_shift' });
      assert.equal(repo.loadScope('merged').epochs.landmarkTransformations.some((x) => x.id === 'pg_test_shift'), false);

      // Monument override: the merged record includes the Scenario Builder's scenario, which must not be copied.
      const rec = repo.loadScope('merged').interactables.interactables.find((i) => i.id === 'desert_boulder')!;
      const builderIds = repo.playgroundScenarioIds();
      assert.ok(rec.scenarios.some((s) => builderIds.includes(s.id)));
      rec.name = 'Renamed Monolith';
      assert.equal((await post('/api/edits/save', { kind: 'interactable', record: rec })).status, 200);
      const file = JSON.parse(fs.readFileSync(path.join(root, 'data', 'playground', 'scenarios', 'monuments.json'), 'utf8')) as {
        interactables: Array<{ id: string; scenarios: Array<{ id: string }> }>;
      };
      const saved = file.interactables.find((i) => i.id === 'desert_boulder')!;
      assert.ok(saved.scenarios.every((s) => !builderIds.includes(s.id)), 'builder scenarios not copied');
      const after = repo.loadScope('merged').interactables.interactables.find((i) => i.id === 'desert_boulder')!;
      assert.equal(after.name, 'Renamed Monolith');
      assert.equal(after.scenarios.filter((s) => builderIds.includes(s.id)).length, builderIds.length, 'builder scenario appears exactly once');
      assert.equal(repo.loadScope('master').interactables.interactables.find((i) => i.id === 'desert_boulder')!.name, 'Buried Sandstone Monolith');

      // Quest override then revert.
      const q = repo.loadScope('merged').quests.quests.find((x) => x.id === 'quest_windmill_restoration')!;
      assert.equal((await post('/api/edits/save', { kind: 'quest', record: { ...q, title: 'Edited title' } })).status, 200);
      assert.equal(repo.loadScope('merged').quests.quests.find((x) => x.id === q.id)!.title, 'Edited title');
      assert.equal(repo.loadScope('master').quests.quests.find((x) => x.id === q.id)!.title, q.title);
      const r = (await (await post('/api/edits/revert', { kind: 'quest', id: q.id })).json()) as { removed: boolean };
      assert.equal(r.removed, true);
      assert.equal(repo.loadScope('merged').quests.quests.find((x) => x.id === q.id)!.title, q.title);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
