import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DataRepository } from '../../shared/src/repository.ts';
import {
  buildLens,
  causalClosure,
  CLIENT_LOGIC_FUNCTIONS,
  clientLogicSource,
  editProblem,
  editRecord,
  entityNodes,
  indexNarrative,
  personCommonFlags,
  refId,
  seqBuildTree,
  seqChildren,
  seqLayout,
  seqOpenable,
  situationFromPlay,
  worldContext,
  worldDiff,
} from '../../packages/narrative-sim/src/clientLogic.ts';
import { runPlaythrough } from '../../packages/narrative-sim/src/playthrough.ts';
import { narrativePayload } from '../../packages/narrative-sim/src/server.ts';
import { renderNarrativeSimHtml } from '../../packages/narrative-sim/src/ui.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const repo = new DataRepository(process.cwd());
const bundle = repo.loadScope('merged');
/** What the browser gets from /api/narrative, after JSON and indexing. */
const freshN = (): any => indexNarrative(JSON.parse(JSON.stringify(narrativePayload('merged', bundle, repo))));
const DIMS = { W: 244, H: 88, COL: 64, GAP: 14 };
const treeOpts = (dir: string, expanded: string[] = []) => ({ dir, expanded: new Set(expanded), more: new Set<string>(), limit: 8 });
/** Expand every branch until nothing is left to open. */
function fullTree(N: any, key: string, dir: string): any {
  const expanded = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const L = seqLayout(seqBuildTree(N, key, { dir, expanded, more: new Set(), limit: 8 }), dir === 'back', DIMS);
    const open = seqOpenable(L);
    if (!open.length) return L;
    for (const n of open) expanded.add(n.pathKey);
  }
  throw new Error('tree never finished expanding');
}

describe('Client logic is the code the browser runs', () => {
  it('inlines every tested function into the page, verbatim', () => {
    const html = renderNarrativeSimHtml();
    for (const fn of CLIENT_LOGIC_FUNCTIONS) assert.ok(html.includes(fn.toString()), `${fn.name} shipped verbatim`);
    let err: unknown = null;
    try { new Function(clientLogicSource()); } catch (e) { err = e; }
    assert.equal(err, null, 'serialised logic is valid plain JavaScript');
  });
});

describe('Focus lens', () => {
  it('keeps what causes or is caused by a pin; "all" keeps only what links every pin', () => {
    const N = freshN();
    const any = buildLens(N, ['item:clear_sand', 'place:desert_boulder'], 'any');
    const all = buildLens(N, ['item:clear_sand', 'place:desert_boulder'], 'all');
    for (const id of all.R) assert.ok(any.R.has(id), `${id}: all ⊆ any`);
    assert.ok(all.R.size < any.R.size);
    // The boulder chain links both pins; the glacier's flag only involves one of them.
    assert.ok(all.node('flag:cleared_oasis_mill_sand'));
    assert.ok(all.node('dlg:npc_dune_tinker/tinker_hist_mill'));
    assert.ok(!all.node('flag:chronos_anchor_stabilized'));
    // Pinned entities are always kept, even when unrelated to each other.
    const apart = buildLens(N, ['person:npc_forge_smith', 'person:npc_rime_seer'], 'all');
    assert.ok(apart.ent('person:npc_forge_smith') && apart.ent('person:npc_rime_seer'));
    // No pins: everything kept, nothing counted as hidden.
    const off = buildLens(N, [], 'any');
    assert.equal(off.active, false);
    assert.equal(off.keep(off.node('anything')), true);
    assert.equal(off.take(), 0);
  });

  it('closure follows edges both ways and entity keys map to graph nodes', () => {
    const N = freshN();
    assert.deepEqual(entityNodes(N, 'item:clear_sand'), ['tag:clear_sand']);
    assert.ok(entityNodes(N, 'person:npc_dune_tinker').every((id) => id.startsWith('dlg:npc_dune_tinker/')));
    const c = causalClosure(N, ['flag:cleared_oasis_mill_sand']);
    assert.ok(c.has('mon:desert_boulder'), 'upstream');
    assert.ok(c.has('quest:quest_windmill_restoration/1'), 'downstream');
  });
});

describe('Sequencer structure', () => {
  it('groups what every line does under "talk to (any line)" instead of repeating it', () => {
    const N = freshN();
    assert.deepEqual(personCommonFlags(N, 'npc_dune_tinker'), ['talked_to_dune_tinker']);
    const kids = seqChildren(N, { t: 'person', id: 'npc_dune_tinker' }, 'next', true);
    assert.equal(kids[0].rel, 'any line');
    const tree = seqBuildTree(N, 'person:npc_dune_tinker', treeOpts('next', kids.map((k: any) => 'person:npc_dune_tinker>' + refId(k.ref))));
    const L = seqLayout(tree, false, DIMS);
    const questBoxes = L.all.filter((n: any) => n.ref.id === 'quest:quest_windmill_restoration/0');
    assert.equal(questBoxes.length, 1, 'Oasis Mill step 1 appears once, under "talk to"');
    const mill = tree.children.find((c: any) => c.ref.id === 'dlg:npc_dune_tinker/tinker_hist_mill');
    assert.deepEqual(mill.children.map((c: any) => [c.rel, c.ref.id]), [['remembers', 'tinker_grateful']], 'only what the line adds');
  });

  it('forward trees end: every branch either stops ("end") or loops back, and boxes never overlap', () => {
    const N = freshN();
    for (const key of ['person:npc_dune_tinker', 'item:clear_sand', 'place:desert_boulder', 'flag:cleared_oasis_mill_sand']) {
      const L = fullTree(N, key, 'next');
      assert.equal(seqOpenable(L).length, 0, key);
      for (const n of L.all) if (!n.children.length) assert.ok(n.kidCount === 0 || n.cycle, `${key}: ${n.pathKey} is an end or a loop`);
      const rows = new Map<number, number[]>();
      for (const n of L.all) { if (!rows.has(n.x)) rows.set(n.x, []); rows.get(n.x)!.push(n.y); }
      for (const [x, ys] of rows) {
        ys.sort((a, b) => a - b);
        for (let i = 1; i < ys.length; i++) assert.ok(ys[i]! - ys[i - 1]! >= DIMS.H, `${key}: overlap in column ${x}`);
      }
      assert.equal(L.all[0].x, 0, 'root on the left going forward');
    }
  });

  it('"what leads here" puts the root on the right, labels causes, and ends at starting inputs', () => {
    const N = freshN();
    const L = fullTree(N, 'person:npc_dune_tinker', 'back');
    const root = L.all.find((n: any) => n.depth === 0);
    assert.equal(root.x, Math.max(...L.all.map((n: any) => n.x)), 'root is right-most');
    const rels = new Set(L.all.map((n: any) => n.rel));
    for (const r of ['line', 'sets', 'needs', 'if rolled']) assert.ok(rels.has(r), `has "${r}" links`);
    const starts = L.all.filter((n: any) => !n.children.length && !n.cycle);
    assert.ok(starts.length > 0 && starts.every((n: any) => n.kidCount === 0));
    // Items are where things begin: nothing leads to them.
    assert.equal(seqChildren(N, { t: 'g', id: 'tag:clear_sand' }, 'back', true).length, 0);
    // A flag's setters are labelled "sets", never "after".
    const setters = seqChildren(N, { t: 'g', id: 'flag:cleared_oasis_mill_sand' }, 'back', true);
    assert.ok(setters.length > 0 && setters.every((k: any) => k.rel === 'sets' || k.rel === 'any of · sets'));
    // A monument firing a landmark shift is "on interaction"; scenarios are "if rolled".
    const shift = seqChildren(N, { t: 'g', id: 'xf:boulder_to_geyser' }, 'back', false);
    assert.ok(shift.some((k: any) => k.rel === 'on interaction' && k.ref.id === 'mon:desert_boulder'));
  });

  it('flags requirements nothing can satisfy', () => {
    const N = freshN();
    const causes = seqChildren(N, { t: 'g', id: 'dlg:npc_forge_smith/bram_hist_mammoth' }, 'back', false);
    // defeated_* comes from combat in the graph, so it is a setter, not a dead end.
    assert.ok(causes.some((k: any) => k.ref.id === 'combat:obsidian_mammoth_clan'));
  });
});

describe('Playthrough change detection', () => {
  const req = { seed: 'LOOP_ALPHA_42', chosenCharacterId: 'character_chronomancer', ownedItemTags: ['clear_sand'] };
  it('notes Kaelen’s new line after advancing, and interactions only within the same epoch', () => {
    const N = freshN();
    // Same shape the server sends (/api/world adds the request's items and actions).
    const asResponse = (actions: any[]) => JSON.parse(JSON.stringify({ scope: 'merged', ...runPlaythrough(bundle, { ...req, actions }), ownedItemTags: req.ownedItemTags, actions }));
    const e1 = asResponse([{ type: 'interact', interactableId: 'desert_boulder' }]);
    const e2 = asResponse([{ type: 'interact', interactableId: 'desert_boulder' }, { type: 'advance' }]);
    const d = worldDiff(e2, e1, N);
    assert.equal(d.epochChanged, true);
    assert.ok(d.notes.get('npc:npc_dune_tinker')[0].startsWith('new line'));
    assert.ok(d.notes.get('town:town_oasis_camp')[0].includes('new line'));
    assert.equal(d.notes.has('mon:desert_boulder'), false, 'no stale "interacted" note across epochs');
    assert.deepEqual(d.visitNotes.get(1), ['new epoch']);
    const back = worldDiff(e1, e2, N); // undo
    assert.equal(back.notes.has('mon:desert_boulder'), false);
    assert.equal(worldDiff(e2, null, N).any, undefined, 'no previous result, nothing highlighted');
    const ctx = worldContext(e2, N);
    assert.equal(ctx.flagOrigin.get('cleared_oasis_mill_sand').x.interactableId, 'desert_boulder');
    assert.equal(ctx.itemOrigin.get('clear_sand').start, true);
    assert.deepEqual(situationFromPlay(N, e2).flags.sort(), Object.keys(e2.world.chronicle.globalFlags).filter((f) => e2.world.chronicle.globalFlags[f]).sort());
    assert.equal(situationFromPlay(N, e2).epochId, 'fantasy');
  });
});

describe('Editor records', () => {
  it('builds whole-town records for line edits, adds, and deletes', () => {
    const N = freshN();
    const town = N.townById.get('town_oasis_camp');
    const mill = town.npcs[0].dialogue.tier1Personal.find((e: any) => e.id === 'tinker_hist_mill');
    const edit = { type: 'line', townId: town.id, npcId: 'npc_dune_tinker', tier: 1, originalId: mill.id,
      draft: { ...mill, forbiddenFlags: ['tinker_grateful'], lines: ['  trimmed  ', '', 'second'] } };
    const rec = editRecord(N, edit, false);
    const saved = rec.npcs[0].dialogue.tier1Personal.find((e: any) => e.id === 'tinker_hist_mill');
    assert.deepEqual(saved.forbiddenFlags, ['tinker_grateful']);
    assert.deepEqual(saved.lines, ['trimmed', 'second'], 'lines trimmed, blanks dropped');
    assert.equal(rec.origin, undefined);
    assert.equal(rec.npcs[0].dialogue.tier1Personal.length, town.npcs[0].dialogue.tier1Personal.length);
    const removed = editRecord(N, edit, true);
    assert.ok(!removed.npcs[0].dialogue.tier1Personal.some((e: any) => e.id === 'tinker_hist_mill'));
    const added = editRecord(N, { ...edit, originalId: null, draft: { id: 'new_line', requiredFlags: [], forbiddenFlags: [], minLoop: 1, lines: ['Hi'], setsFlags: [] } }, false);
    assert.equal(added.npcs[0].dialogue.tier1Personal.at(-1).id, 'new_line');
    assert.notEqual(N.townById.get('town_oasis_camp').npcs[0].dialogue.tier1Personal.length, added.npcs[0].dialogue.tier1Personal.length, 'source data not mutated');
  });

  it('renumbers quest steps, strips empty rewards, and explains why Save is disabled', () => {
    const N = freshN();
    const q = JSON.parse(JSON.stringify(N.questById.get('quest_chronos_anchor')));
    q.steps.reverse();
    assert.deepEqual(editRecord(N, { type: 'quest', draft: q }, false).steps.map((s: any) => s.stepIndex), [0, 1, 2]);
    const mon = JSON.parse(JSON.stringify(N.interById.get('desert_boulder')));
    mon.scenarios[0].rewardCardId = '';
    assert.equal('rewardCardId' in editRecord(N, { type: 'monument', draft: mon }, false).scenarios[0], false);
    assert.equal(editProblem(N, { type: 'monument', draft: mon }), null);
    assert.match(editProblem(N, { type: 'monument', draft: { ...mon, scenarios: [mon.scenarios[0], mon.scenarios[0]] } })!, /share an id/);
    assert.match(editProblem(N, { type: 'quest', draft: { ...q, steps: [{ ...q.steps[0], requiredFlag: ' ' }] } })!, /flag/);
    assert.match(editProblem(N, { type: 'shift', draft: { id: 'x', fromState: 'a', toState: 'a' } })!, /differ/);
    assert.match(editProblem(N, { type: 'line', draft: { id: 'x', lines: [' '] } })!, /at least one line/);
    // Typed rewards must point at a real card / item (an empty id would fail validation on save).
    const reward = (rewardType: string, rewardId: string) => ({ type: 'quest', draft: { ...q, steps: [{ ...q.steps[0], rewardType, rewardId }] } });
    assert.match(editProblem(N, reward('UtilityCard', ''))!, /card or item/);
    assert.match(editProblem(N, reward('ItemUnlock', ' '))!, /card or item/);
    assert.equal(editProblem(N, reward('UtilityCard', 'temporal_step')), null);
    assert.equal(editProblem(N, reward('CorruptionReduction', '')), null, 'untyped rewards may be empty');
  });
});
