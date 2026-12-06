import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import type { PuzzleDefinition, PuzzlesFile } from '../../shared/src/schemas.ts';
import {
  analyzeSolution,
  applyPuzzleMove,
  applyPuzzleTriggers,
  compilePuzzle,
  discoverRoutes,
  effectiveAbilities,
  expandPiece,
  explorePuzzle,
  gridMovesFor,
  gridTemplate,
  gridWalkPath,
  initialPuzzleState,
  layoutPuzzle,
  listPuzzleMoves,
  loadoutAtoms,
  minimalLoadouts,
  pieceCatalog,
  planPuzzlePlacement,
  puzzleGoalReached,
  puzzleMoves,
  puzzlePartList,
  puzzleTemplate,
  puzzleVariant,
  reflectBeam,
  renamePuzzleRef,
  renamePuzzleState,
  rollPuzzleVariant,
  solvePuzzle,
  summarizePath,
  syncSolutions,
  terrainFeatures,
  traceGridBeams,
  updateGridPlates,
  validatePuzzle,
  validatePuzzleFile,
  type PuzzleContext,
  type PuzzleState,
} from '../../packages/puzzle-creator/src/puzzleEngine.ts';
import { renderEngineScript } from '../../packages/puzzle-creator/src/server.ts';

const MASTER = path.join(process.cwd(), 'data', 'master', 'BaseCampaign', 'puzzles.json');
const file = JSON.parse(fs.readFileSync(MASTER, 'utf8')) as PuzzlesFile;
const abilities = file.abilities;
const get = (id: string) => structuredClone(file.puzzles.find((p) => p.id === id)!) as PuzzleDefinition;
const cliff = () => get('high_cliff_ascent');
const court = () => get('crate_courtyard');
const sanctum = () => get('sunbeam_sanctum');

/** Key tags of the real items.json plus the climbing gear tag, so item warnings do not muddy the checks. */
const ctx: PuzzleContext = {
  abilities,
  itemKeyTags: { clear_sand: ['Wind Bellows'], wind_up_mechanism: ['Clockwork Spinner'], hit_distant_switch: ['Ricochet Shield'], scale_walls: ['Climbing Claws'] },
  epochIds: ['stone_age', 'fantasy', 'sci_fi'],
  biomeIds: ['forest', 'desert', 'fire_mountain', 'tundra'],
  setPieceTypes: ['cliff', 'tallCliff', 'stairs', 'house', 'village', 'castle', 'castleWall'],
};

type Issue = { severity: string; code: string; message: string };
const errors = (r: { issues: Issue[] }) => r.issues.filter((i) => i.severity === 'error').map((i) => i.code);
const warnings = (r: { issues: Issue[] }) => r.issues.filter((i) => i.severity === 'warning').map((i) => i.code);
const ids = (steps: Array<{ move: { id: string } }>) => steps.map((s) => s.move.id);

/** Applies moves (static or grid) by id from a state. */
function play(p: PuzzleDefinition, s: PuzzleState, seq: string[], loadout: Record<string, string[]> = {}): PuzzleState {
  for (const id of seq) {
    const m = listPuzzleMoves(p, s, { abilities, loadout }).find((x: { move: { id: string }; ok: boolean }) => x.move.id === id && x.ok);
    assert.ok(m, `move ${id} available at ${s.zone}${s.cell ? ' ' + s.cell : ''}`);
    s = applyPuzzleMove(p, s, m.move);
  }
  return s;
}

describe('puzzles.json master data', () => {
  it('validates with no errors against the real campaign; only the missing climbing item is flagged', () => {
    const real: PuzzleContext = { ...ctx, itemKeyTags: { clear_sand: ['Wind Bellows'], wind_up_mechanism: ['Clockwork Spinner'], hit_distant_switch: ['Ricochet Shield'] } };
    const r = validatePuzzleFile(file, real);
    assert.deepEqual(errors(r), []);
    assert.deepEqual([...new Set(warnings(r))], ['ABILITY_NO_ITEM']);
  });

  it('every puzzle is built from pieces and its stored rules are exactly what the pieces compile to', () => {
    for (const p of file.puzzles) {
      assert.ok(Array.isArray((p as { pieces?: unknown[] }).pieces), `${p.id} has pieces`);
      const c = compilePuzzle(p);
      assert.deepEqual(c.issues, [], `${p.id} pieces are complete`);
      assert.deepEqual(c.puzzle, p, `${p.id} is stored compiled`);
    }
  });

  it('baseline abilities are exactly jump and push; climb needs an item', () => {
    assert.deepEqual(effectiveAbilities(abilities, {}), ['jump', 'push']);
    assert.deepEqual(effectiveAbilities(abilities, { keyTags: ['scale_walls'] }), ['climb', 'jump', 'push']);
    assert.deepEqual(loadoutAtoms(cliff(), abilities, { keyTags: ['scale_walls', 'clear_sand'], abilities: ['jump'] }), ['ability:climb', 'tag:clear_sand']);
  });
});

describe('pieces', () => {
  it('the catalog describes every piece in plain words with the fields it needs', () => {
    const cat = pieceCatalog();
    assert.deepEqual(cat.map((c: { type: string }) => c.type), ['path', 'jump', 'push_step', 'cleared_path', 'lift', 'climb', 'gate', 'lever', 'remote_switch', 'opens_when']);
    for (const c of cat) {
      assert.ok(c.name && c.summary && c.icon && Array.isArray(c.fields), c.type);
      for (const f of c.fields) assert.ok(f.key && f.label && f.kind, `${c.type}.${f.key}`);
    }
  });

  it('a pushable step becomes an element with two states, a push, a hop up and a drop down', () => {
    const ex = expandPiece(cliff(), { id: 'rock', type: 'push_step', from: 'cliff_base', to: 'mid_ledge', object: 'crate', x: 1, stepX: -2 });
    assert.deepEqual(ex.issues, []);
    assert.deepEqual(ex.elements[0], { id: 'rock', name: 'Rock', kind: 'crate', zone: 'cliff_base', states: ['loose', 'in_place'], initial: 'loose',
      layout: { width: 1.2, height: 1.2, x: 1, byState: { in_place: { x: -2 } } } });
    assert.deepEqual(ex.actions.map((a: { id: string }) => a.id), ['rock_push', 'rock_hop', 'rock_down']);
    assert.deepEqual(ex.actions[1].needs, { abilities: ['jump'], states: { rock: 'in_place' } });
  });

  it('pieces report what is missing or impossible', () => {
    assert.match(expandPiece(cliff(), { id: 'j', type: 'jump', from: 'cliff_base', to: 'cliff_top' }).issues[0].message, /one level/);
    assert.match(expandPiece(cliff(), { id: 'l', type: 'lift', from: 'cliff_base' }).issues[0].message, /To area is not set/);
    assert.match(expandPiece(cliff(), { id: 'w', type: 'warp' }).issues[0].message, /Unknown piece type/);
  });

  it('doors and levers in a room wall are used from the floor cell next to them', () => {
    const c = court();
    const gate = c.actions.find((a) => a.id === 'vault_gate')!;
    assert.deepEqual(gate.atCell, [5, 2], 'the vault gate is in the east wall');
    assert.deepEqual(c.actions.find((a) => a.id === 'side_door')!.atCell, [5, 4], 'a pit next to the door still counts');
    const lever = expandPiece(c, { id: 'pull', type: 'lever', zone: 'courtyard', opens: 'vault_gate', cell: [0, 2] });
    assert.deepEqual(lever.actions[0].atCell, [1, 2]);
  });

  it('compiling keeps hand-written rules and rebuilds the generated ones', () => {
    const p = cliff() as PuzzleDefinition & { pieces: Array<Record<string, unknown>> };
    p.actions.push({ id: 'secret_tunnel', at: 'cliff_base', to: 'cliff_top', needs: { keyTags: ['secret'] } });
    p.pieces = p.pieces.filter((x) => x['id'] !== 'old_lift');
    const c = compilePuzzle(p).puzzle;
    assert.ok(c.actions.some((a: { id: string }) => a.id === 'secret_tunnel'), 'hand-written kept');
    assert.ok(!c.actions.some((a: { id: string }) => a.id.startsWith('old_lift')), 'removed piece, removed rules');
    assert.ok(!c.elements.some((e: { id: string }) => e.id === 'old_lift'));
    assert.ok(c.actions.filter((a: { source?: string }) => a.source === 'boulder').length === 3);
  });

  it('terrain comes from area heights: cliffs, tall cliffs, room walls — unless an area says otherwise', () => {
    assert.deepEqual(terrainFeatures(cliff()).map((f: { id: string; type: string }) => `${f.id}:${f.type}`), ['mid_ledge_terrain:cliff', 'cliff_top_terrain:tallCliff']);
    assert.deepEqual(terrainFeatures(court()).map((f: { id: string; type: string }) => `${f.id}:${f.type}`), ['courtyard_walls:castleWall']);
    const p = cliff();
    (p.zones[1] as { terrain?: string }).terrain = 'none';
    (p.zones[2] as { terrain?: string }).terrain = 'castle';
    assert.deepEqual(terrainFeatures(p).map((f: { id: string; type: string }) => `${f.id}:${f.type}`), ['cliff_top_terrain:castle']);
  });
});

describe('route discovery', () => {
  const found = (p: PuzzleDefinition) => discoverRoutes(p, ctx);
  const signature = (routes: Array<{ atoms: string[]; parts: string[] }>) => routes.map((r) => `${r.atoms.join('+') || 'baseline'} | ${r.parts.join(',')}`).sort();

  it('High Cliff: finds the four ways up and what each needs', () => {
    const d = found(cliff());
    assert.equal(d.truncated, false);
    assert.deepEqual(d.common, ['cliff_top_terrain']);
    assert.deepEqual(signature(d.routes), [
      'ability:climb | vine_wall',
      'baseline | boulder,mid_ledge_terrain',
      'tag:clear_sand | mid_ledge_terrain,sand_stairs',
      'tag:wind_up_mechanism | old_lift',
    ]);
  });

  it('Crate Courtyard: finds the designed ways plus the long crate bridge nobody planned', () => {
    assert.deepEqual(signature(found(court()).routes), [
      'baseline | crate_a,crate_b,plate_e,plate_w,vault_gate',
      'baseline | crate_a,side_door',
      'baseline | crate_b,side_door',
      'tag:hit_distant_switch | gate_switch,vault_gate',
    ]);
  });

  it('Sunbeam Sanctum: the three light routes, each needing the shield', () => {
    const d = found(sanctum());
    assert.deepEqual(d.common, ['beam_hall_walls', 'sanctum_door', 'sun_lens']);
    assert.deepEqual(signature(d.routes), [
      'tag:hit_distant_switch | north_crystal',
      'tag:hit_distant_switch | turning_mirror,west_crystal',
      'tag:hit_distant_switch | wall_mirror',
    ]);
  });

  it('syncing keeps names of matching routes and adds the rest', () => {
    const p = cliff();
    p.solutions = p.solutions.filter((s) => s.id !== 'old_lift');
    p.solutions[0]!.name = 'My Boulder Route';
    const synced = syncSolutions(p, found(p).routes, abilities);
    assert.equal(synced.length, 4);
    assert.ok(synced.some((s: { name: string }) => s.name === 'My Boulder Route'));
    assert.ok(synced.some((s: { id: string; parts?: string[] }) => s.id === 'via_old_lift' && s.parts?.[0] === 'old_lift'));
  });
});

describe('High Cliff routes', () => {
  it('every declared route works in isolation and is classified', () => {
    const p = cliff();
    const kinds: Record<string, string> = {};
    for (const s of p.solutions) {
      const r = analyzeSolution(p, s.id, ctx);
      assert.equal(r.ok, true, `${s.id} should work`);
      assert.deepEqual(r.unnecessary, []);
      assert.deepEqual(r.alternatives, []);
      kinds[s.id] = r.kind;
    }
    assert.deepEqual(kinds, { boulder_step: 'movement', vine_climb: 'both', sand_stairs: 'both', old_lift: 'item' });
    assert.deepEqual(analyzeSolution(p, 'boulder_step', ctx).path, ['boulder_push', 'boulder_hop', 'ledge_jump']);
  });

  it('analysis: no shortcuts, conflicts or dead ends; all zones reachable', () => {
    const r = validatePuzzle(cliff(), ctx);
    assert.equal(r.valid, true);
    assert.deepEqual(r.issues.filter((i: Issue) => i.severity !== 'info'), []);
    assert.deepEqual(r.analysis.coreShortcuts, []);
    assert.deepEqual(r.analysis.deadEnds, []);
    assert.deepEqual(r.analysis.reachableZones, ['cliff_base', 'cliff_top', 'mid_ledge']);
  });

  it('without the boulder route, baseline movement is not enough and each item opens its own way', () => {
    const p = cliff();
    const kept = ['sand_stairs', 'old_lift', 'vine_climb'];
    assert.equal(solvePuzzle(p, { abilities, kept, loadout: {} }).solved, false);
    assert.deepEqual(minimalLoadouts(p, { abilities, kept }).loadouts, [['ability:climb'], ['tag:clear_sand'], ['tag:wind_up_mechanism']]);
    assert.deepEqual(ids(solvePuzzle(p, { abilities, kept, loadout: { keyTags: ['clear_sand'] } }).steps), ['sand_stairs_clear', 'sand_stairs', 'ledge_jump']);
    assert.deepEqual(ids(solvePuzzle(p, { abilities, kept, loadout: { keyTags: ['scale_walls'] } }).steps), ['vine_wall']);
  });

  it('dropping routes removes their parts: the lift-only variant has no ledge, boulder or stairs', () => {
    const v = puzzleVariant(cliff(), ['old_lift']);
    assert.deepEqual(Object.keys(v.elements).sort(), ['old_lift']);
    assert.deepEqual(Object.keys(v.features), ['cliff_top_terrain']);
    assert.equal(v.zones['mid_ledge'], false);
    assert.equal(v.actions['ledge_jump'], undefined, 'moves from a dropped zone disappear');
    assert.equal(v.actions['old_lift'], true);
  });

  it('lists moves with the reason each blocked one is blocked', () => {
    const p = cliff();
    const moves = listPuzzleMoves(p, initialPuzzleState(p, null), { abilities, loadout: {} });
    const byId: Record<string, any> = Object.fromEntries(moves.map((m: { move: { id: string } }) => [m.move.id, m]));
    assert.equal(byId['boulder_push'].ok, true);
    assert.match(byId['boulder_hop'].blockers[0].message, /boulder must be in_place \(is loose\)/);
    assert.match(byId['sand_stairs_clear'].blockers[0].message, /needs item tag clear_sand/);
    assert.match(byId['vine_wall'].blockers[0].message, /needs ability climb/);
    assert.equal(byId['ledge_jump'], undefined, 'moves from other zones are not listed');
    assert.deepEqual(puzzleMoves(p, null).filter((m) => m.reverse).map((m) => m.id), ['sand_stairs@back', 'old_lift@back', 'vine_wall@back']);
  });
});

describe('generator support', () => {
  it('rolls routes deterministically within min/max', () => {
    const p = cliff();
    assert.deepEqual(rollPuzzleVariant(p, 'SEED_7', {}).kept, rollPuzzleVariant(p, 'SEED_7', {}).kept);
    const sizes = new Set<number>();
    for (let i = 0; i < 60; i++) {
      const r = rollPuzzleVariant(p, `S${i}`, {});
      assert.ok(r.kept.length >= 2 && r.kept.length <= 4, 'minSolutions 2 is respected');
      sizes.add(r.kept.length);
    }
    assert.ok(sizes.size > 1, 'route count varies by seed');
  });

  it('keeps a route the player can actually use when asked to', () => {
    for (let i = 0; i < 40; i++) {
      const r = rollPuzzleVariant(cliff(), `P${i}`, { abilities, minSolutions: 1, maxSolutions: 1, exclude: ['boulder_step'], playerLoadout: { keyTags: ['wind_up_mechanism'] } });
      assert.deepEqual(r.kept, ['old_lift'], `seed P${i}`);
    }
  });

  it('plans placement: blocks safe havens, reuses tall-enough set pieces, lists what to add', () => {
    const p = cliff();
    const haven = planPuzzlePlacement(p, { id: 'glade', biomeId: 'forest', isSafeHaven: true, stageSize: { width: 34, depth: 22 }, elevationLevels: [0] }, {});
    assert.equal(haven.placeable, false);
    const bare = planPuzzlePlacement(p, { id: 'gap', biomeId: 'desert', stageSize: { width: 44, depth: 22 }, elevationLevels: [0, 1] }, { kept: ['old_lift', 'vine_climb'] });
    assert.equal(bare.placeable, true);
    assert.deepEqual(bare.additions.map((a: { featureId: string }) => a.featureId), ['cliff_top_terrain'], 'no ledge needed for lift + vines');
    assert.equal(bare.additions[0].setPiece.type, 'tallCliff');
    assert.equal(bare.additions[0].setPiece.height, 3.6);
    assert.equal(bare.additions[0].setPiece.covering, 'sand');
    const withCliffs = planPuzzlePlacement(p, {
      id: 'basin', biomeId: 'tundra', stageSize: { width: 40, depth: 20 },
      setPieces: [{ id: 'short', type: 'tallCliff', height: 3 }, { id: 'big', type: 'tallCliff', height: 6 }, { id: 'mini', type: 'cliff', height: 2.4 }],
    }, {});
    assert.deepEqual(withCliffs.reuse.map((r: { featureId: string; setPieceId: string }) => `${r.featureId}=${r.setPieceId}`), ['mid_ledge_terrain=mini', 'cliff_top_terrain=big']);
    assert.equal(planPuzzlePlacement(p, { id: 'tiny', biomeId: 'desert', stageSize: { width: 10, depth: 22 } }, {}).placeable, false);
  });

  it('resolves a side-view layout with per-state element positions', () => {
    const l = layoutPuzzle(cliff(), { levelHeight: 1.2 });
    assert.equal(l.zones['cliff_top'].y, 3.6);
    assert.equal(l.elements['boulder'].byState['loose'].x, 2.2);
    assert.equal(l.elements['boulder'].byState['in_place'].x, -1.4);
    assert.equal(l.features.find((f: { id: string }) => f.id === 'cliff_top_terrain').height, 3.6);
  });
});

describe('validator catches broken puzzles', () => {
  it('structural errors', () => {
    const p = cliff();
    p.elements[0]!.initial = 'floating';
    p.actions[0]!.at = 'nowhere';
    p.actions[1]!.needs = { abilities: ['teleport'], states: { boulder: 'flying' } };
    p.solutions[0]!.parts = ['boulder', 'missing_part'];
    const codes = errors(validatePuzzle(p, ctx));
    for (const c of ['BAD_INITIAL', 'UNKNOWN_ZONE', 'UNKNOWN_ABILITY', 'UNKNOWN_STATE', 'UNKNOWN_PART']) assert.ok(codes.includes(c), c);
  });

  it('a route that no longer works, and declared steps that do not', () => {
    const p = cliff();
    p.solutions.find((s) => s.id === 'old_lift')!.loadout = {};
    p.solutions[0]!.steps = ['boulder_hop', 'ledge_jump'];
    const r = validatePuzzle(p, ctx);
    assert.ok(errors(r).includes('SOLUTION_FAILS'));
    assert.ok(errors(r).includes('STEPS_FAIL'));
  });

  it('a climb not tied to its vines is a shortcut no variant can remove', () => {
    const p = cliff();
    delete p.actions.find((a) => a.id === 'vine_wall')!.target;
    const r = validatePuzzle(p, ctx);
    assert.ok(warnings(r).includes('CORE_SHORTCUT'));
    assert.deepEqual(r.analysis.coreShortcuts, [['ability:climb']]);
  });

  it('a loadout item the route never needs', () => {
    const p = cliff();
    p.solutions.find((s) => s.id === 'vine_climb')!.loadout = { abilities: ['climb'], keyTags: ['clear_sand'] };
    assert.ok(warnings(validatePuzzle(p, ctx)).includes('LOADOUT_UNNEEDED'));
  });

  it('routes that block each other when built together', () => {
    // A one-row hall: the switch route's crate ends up shoved against the east door, stranding a player without the shield.
    const p = compilePuzzle({
      id: 'corridor', name: 'Corridor', start: 'hall', goal: { zone: 'out' },
      zones: [{ id: 'hall', elevation: 0 }, { id: 'out', elevation: 0 }],
      grid: { zone: 'hall', map: ['#######', '#.....#', '#######'], entry: [1, 1], blocks: [{ id: 'crate', at: [3, 1] }] },
      pieces: [
        { id: 'east_door', type: 'path', look: 'door', from: 'hall', to: 'out', cell: [6, 1] },
        { id: 'west_gate', type: 'gate', from: 'hall', to: 'out', cell: [0, 1] },
        { id: 'gate_switch', type: 'remote_switch', zone: 'hall', opens: 'west_gate', item: 'hit_distant_switch', cell: [3, 0] },
      ],
      elements: [], actions: [],
      solutions: [
        { id: 'door', name: 'Door', loadout: {}, parts: ['east_door'] },
        { id: 'switch', name: 'Switch', loadout: { keyTags: ['hit_distant_switch'] }, parts: ['west_gate', 'gate_switch', 'crate'] },
      ],
    } as PuzzleDefinition).puzzle;
    const r = validatePuzzle(p, ctx);
    assert.equal(r.analysis.solutions.every((x: { ok: boolean }) => x.ok), true, 'each works alone');
    assert.ok(r.issues.some((i: Issue) => i.code === 'ROUTE_CONFLICT' && /'door' stops working when 'switch'/.test(i.message)), JSON.stringify(r.issues));
  });

  it('soft-locks: pushing the crate into the pit', () => {
    const p = puzzleTemplate('pit_test') as PuzzleDefinition;
    p.elements[0]!.states = ['away', 'placed', 'in_pit'];
    p.actions.push({ id: 'shove_into_pit', at: 'ground', target: 'crate', needs: { abilities: ['push'], states: { crate: 'away' } }, sets: { crate: 'in_pit' } });
    const r = validatePuzzle(p, ctx);
    assert.equal(r.valid, true);
    assert.ok(warnings(r).includes('DEAD_END'));
    assert.deepEqual(r.analysis.deadEnds[0].path, ['shove_into_pit']);
  });

  it('unreachable goal', () => {
    const p = cliff();
    p.actions = p.actions.filter((a) => a.to !== 'cliff_top');
    assert.ok(errors(validatePuzzle(p, ctx)).includes('GOAL_UNREACHABLE'));
  });

  it('file level: duplicate puzzle ids and bad abilities', () => {
    const f = structuredClone(file);
    f.puzzles.push(cliff());
    f.abilities.push({ id: 'jump', name: 'Jump again' } as never);
    const codes = errors(validatePuzzleFile(f, { ...ctx, skipAnalysis: true } as PuzzleContext));
    assert.ok(codes.includes('DUPLICATE_ID'));
    assert.ok(codes.includes('MISSING_BASELINE'));
  });

  it('the starter template is valid', () => {
    const r = validatePuzzle(puzzleTemplate('starter') as PuzzleDefinition, ctx);
    assert.equal(r.valid, true, JSON.stringify(r.issues));
  });
});

describe('push-block grids', () => {
  it('a push moves the block exactly one cell and the player into its old cell; blocks cannot be pulled', () => {
    const p = court();
    let s = play(p, initialPuzzleState(p, null), ['@walk:W', '@walk:N']);
    const push = gridMovesFor(p, s).find((m) => m.id === '@push:crate_a:N')!;
    assert.equal(push.label, 'Push West Crate north');
    s = applyPuzzleMove(p, s, push);
    assert.equal(s.states['crate_a'], '2,1');
    assert.equal(s.cell, '2,2');
    s = play(p, s, ['@walk:S']);
    assert.equal(s.states['crate_a'], '2,1');
    assert.ok(!gridMovesFor(p, s).some((m) => m.id.startsWith('@push:crate_a')), 'no pull');
  });

  it('walls and other blocks stop a push; pits swallow a block and become floor', () => {
    const p = court();
    const q = initialPuzzleState(p, null);
    q.states['crate_a'] = '3,2';
    q.cell = '2,2';
    assert.ok(!gridMovesFor(p, q).some((m) => m.id === '@push:crate_a:E'), 'crate_b behind it');
    const s = initialPuzzleState(p, null);
    s.states['crate_b'] = '4,4';
    const after = applyPuzzleMove(p, s, gridMovesFor(p, s).find((m) => m.id === '@push:crate_b:E')!);
    assert.equal(after.states['crate_b'], 'sunk:5,4');
    assert.ok(gridMovesFor(p, after).some((m) => m.id === '@walk:E'), 'the filled pit can be walked on');
  });

  it('heavy plates need a block; the trigger opens the gate when both are pressed', () => {
    const p = court();
    const s = initialPuzzleState(p, null);
    s.cell = '1,1';
    updateGridPlates(p, s);
    assert.equal(s.states['plate_w'], 'up', 'heavy: the player is not enough');
    s.states['crate_a'] = '1,1';
    s.states['crate_b'] = '5,1';
    updateGridPlates(p, s);
    applyPuzzleTriggers(p, s);
    assert.equal(s.states['vault_gate'], 'open');
  });

  it('resettable rooms offer a reset; walk paths route around walls and blocks', () => {
    const p = court();
    const s = play(p, initialPuzzleState(p, null), ['@walk:W', '@walk:N', '@push:crate_a:N']);
    const r = applyPuzzleMove(p, s, gridMovesFor(p, s).find((m) => m.id === '@reset')!);
    assert.equal(r.states['crate_a'], '2,2');
    const path = gridWalkPath(p, initialPuzzleState(p, null), '3,1')!;
    assert.equal(path.length, 7);
    assert.equal(gridWalkPath(p, initialPuzzleState(p, null), '5,4'), null, 'the open pit');
  });

  it('without resettable, sokoban soft-locks are reported (capped)', () => {
    const p = court();
    p.grid!.resettable = false;
    const r = validatePuzzle(p, ctx);
    assert.ok(r.analysis.deadEnds.length > 3);
    assert.ok(r.issues.some((i: Issue) => i.code === 'DEAD_END' && /consider grid.resettable/.test(i.message)));
  });

  it('grid validation', () => {
    const p = court();
    p.grid!.map[2] = '#....#';
    p.grid!.blocks[0]!.at = [0, 0];
    p.triggers![0]!.sets = { crate_a: '1,1' };
    const codes = errors(validatePuzzle(p, ctx));
    for (const c of ['BAD_GRID', 'BAD_CELL', 'TRIGGER_SETS_PHYSICAL']) assert.ok(codes.includes(c), c);
  });

  it('the starter grid is valid in a template puzzle', () => {
    const p = puzzleTemplate('grid_test') as PuzzleDefinition;
    p.grid = gridTemplate('ground');
    p.triggers = [{ id: 't', when: { plate_a: 'pressed' }, sets: { crate: 'placed' } }];
    assert.deepEqual(errors(validatePuzzle(p, ctx)), []);
  });
});

describe('light beams', () => {
  const shield = { keyTags: ['hit_distant_switch'] };

  it('reflection rules', () => {
    assert.equal(reflectBeam('E', '/'), 'N');
    assert.equal(reflectBeam('S', '/'), 'W');
    assert.equal(reflectBeam('E', '\\'), 'S');
    assert.equal(reflectBeam('N', '\\'), 'W');
    assert.equal(reflectBeam('E', '|'), 'W', 'flat mirror sends it straight back');
    assert.equal(reflectBeam('N', '|'), null, 'edge-on: blocked');
    assert.equal(reflectBeam('S', '-'), 'N');
  });

  it('the beam crosses the hall, turns at mirrors and stops at walls', () => {
    const p = sanctum();
    const s = initialPuzzleState(p, null);
    const tr = traceGridBeams(p, s);
    assert.equal(tr.beams.length, 1);
    assert.deepEqual(tr.beams[0].path.slice(0, 7), [[0, 3], [1, 3], [2, 3], [3, 3], [4, 3], [5, 3], [6, 3]]);
    assert.deepEqual(tr.beams[0].path.at(-1), [6, 0], 'the turning mirror sends it north into the wall');
    assert.deepEqual(tr.lit, {});
    assert.equal(s.states['north_crystal'], 'dark');
  });

  it('angling the shield needs the Ricochet Shield; standing in the beam with it down just blocks it', () => {
    const p = sanctum();
    let s = play(p, initialPuzzleState(p, null), ['@walk:N', '@walk:N', '@walk:W']);
    assert.equal(s.cell, '3,3');
    assert.equal(traceGridBeams(p, s).beams[0].end.kind, 'player');
    const blocked = listPuzzleMoves(p, s, { abilities, loadout: {} }).find((m: { move: { id: string } }) => m.move.id === '@shield:/');
    assert.match(blocked.blockers[0].message, /needs item tag hit_distant_switch/);
    s = play(p, s, ['@shield:/'], shield);
    assert.equal(s.states['north_crystal'], 'lit', 'laser → shield → switch');
    assert.equal(s.states['sanctum_door'], 'open');
  });

  it('laser → turned mirror → shield → west crystal', () => {
    const p = sanctum();
    let s = play(p, initialPuzzleState(p, null), ['@walk:E', '@walk:E', '@walk:N']);
    assert.equal(s.cell, '6,4');
    s = play(p, s, ['@rotate:turning_mirror']);
    assert.equal(s.states['turning_mirror'], '\\');
    s = play(p, s, ['@walk:S', '@shield:/'], shield);
    assert.equal(s.cell, '6,5');
    assert.equal(s.states['west_crystal'], 'lit');
    assert.equal(s.states['sanctum_door'], 'open');
  });

  it('laser → shield → flat wall mirror → back into the lens: it breaks for good', () => {
    const p = sanctum();
    let s = initialPuzzleState(p, null);
    s = play(p, s, ['@walk:N', '@walk:N', '@walk:N', '@walk:W', '@walk:W', '@walk:W']);
    assert.equal(s.cell, '1,2');
    s = play(p, s, ['@walk:N', '@rotate:wall_mirror']);
    assert.equal(s.states['wall_mirror'], '-');
    s = play(p, s, ['@walk:S', '@walk:S', '@walk:E', '@shield:/'], shield);
    assert.equal(s.cell, '2,3');
    assert.equal(s.states['sun_lens'], 'broken');
    assert.equal(s.states['sanctum_door'], 'open');
    s = play(p, s, ['@shield:down'], shield);
    assert.equal(s.states['sun_lens'], 'broken', 'stays broken');
    assert.deepEqual(traceGridBeams(p, s).beams, [], 'a broken lens shines no more');
  });

  it('the sanctum: three routes, each on its own; the shield-only player can always get in', () => {
    const r = validatePuzzle(sanctum(), ctx);
    assert.equal(r.valid, true, JSON.stringify(r.issues));
    assert.deepEqual(r.issues.filter((i: Issue) => i.severity !== 'info'), []);
    for (const s of r.analysis.solutions) assert.equal(s.kind, 'item', s.id);
    assert.deepEqual(summarizePath(r.analysis.solutions.find((s: { id: string }) => s.id === 'backfire').path).filter((x: string) => !x.startsWith('walk')),
      ['turn wall_mirror', 'shield /', 'sanctum_door']);
    assert.equal(solvePuzzle(sanctum(), { abilities, loadout: {} }).solved, false, 'nothing works without the shield');
  });

  it('beam fittings are validated', () => {
    const p = sanctum();
    p.grid!.lasers![0]!.dir = 'X';
    p.grid!.mirrors![0]!.at = [0, 0];
    p.grid!.mirrors![1]!.angle = '*';
    const codes = errors(validatePuzzle(p, ctx));
    for (const c of ['BAD_DIR', 'BAD_CELL', 'BAD_ANGLE']) assert.ok(codes.includes(c), c);
  });
});

describe('multi-epoch puzzles', () => {
  /** Plant a seed in the Stone Age; in the Age of Aether it has grown into a climbable beanstalk. */
  const sprout = (): PuzzleDefinition => ({
    id: 'sprout_ledge', name: 'Sprout Ledge', start: 'ground', goal: { zone: 'ledge' }, epochs: ['stone_age', 'fantasy'],
    zones: [{ id: 'ground', elevation: 0 }, { id: 'ledge', elevation: 3 }],
    elements: [{ id: 'seed_bed', kind: 'plant', zone: 'ground', states: ['bare', 'planted', 'beanstalk'], initial: 'bare',
      epochShifts: [{ from: 'planted', to: 'beanstalk', toEpoch: 'fantasy' }] }],
    actions: [
      { id: 'plant', at: 'ground', target: 'seed_bed', needs: { epochs: ['stone_age'], states: { seed_bed: 'bare' } }, sets: { seed_bed: 'planted' } },
      { id: 'climb_stalk', at: 'ground', to: 'ledge', target: 'seed_bed', needs: { states: { seed_bed: 'beanstalk' } }, animation: 'climb' },
    ],
    solutions: [{ id: 'grow_it', name: 'Grow it', loadout: {}, parts: [], steps: ['plant', '@epoch', 'climb_stalk'] }],
  });

  it('plants in one epoch, climbs in the next; advancing wraps and returns to the start', () => {
    const p = sprout();
    assert.deepEqual(errors(validatePuzzle(p, ctx)), []);
    const solved = solvePuzzle(p, { abilities, loadout: {} });
    assert.deepEqual(ids(solved.steps), ['plant', '@epoch', 'climb_stalk']);
    const epochMove = puzzleMoves(p, null).find((m) => m.id === '@epoch')!;
    let s = applyPuzzleMove(p, applyPuzzleMove(p, initialPuzzleState(p, null), epochMove), epochMove);
    assert.equal(s.epoch, 'stone_age');
    assert.equal(puzzleGoalReached(p, s), false);
    assert.equal(explorePuzzle(p, { abilities, loadout: {} }).truncated, false);
  });

  it('rejects epochs out of loop order and shifts to unknown states', () => {
    const p = sprout();
    p.epochs = ['fantasy', 'stone_age'];
    p.elements[0]!.epochShifts = [{ from: 'planted', to: 'tree' }];
    const codes = errors(validatePuzzle(p, ctx));
    assert.ok(codes.includes('EPOCH_ORDER'));
    assert.ok(codes.includes('UNKNOWN_STATE'));
  });
});

describe('editing helpers', () => {
  it('renames a zone everywhere, including pieces', () => {
    const p = renamePuzzleRef(cliff(), 'zone', 'cliff_top', 'summit');
    assert.equal(p.goal.zone, 'summit');
    assert.ok(p.pieces.filter((x: { to?: string }) => x.to === 'summit').length === 3);
    assert.equal(p.rewardSlots[0].zone, 'summit');
    assert.equal(validatePuzzle(compilePuzzle(p).puzzle, ctx).valid, true);
  });

  it('renames a part in pieces, parts and triggers', () => {
    const c = renamePuzzleRef(court(), 'part', 'plate_w', 'left_plate');
    assert.equal(c.grid.plates[0].id, 'left_plate');
    assert.deepEqual(c.pieces.find((x: { id: string }) => x.id === 'plates_open_gate').when[0], { id: 'left_plate', state: 'pressed' });
    const compiled = compilePuzzle(c).puzzle;
    assert.deepEqual(Object.keys(compiled.triggers[0].when), ['left_plate', 'plate_e']);
    assert.equal(validatePuzzle(compiled, ctx).valid, true);
    const g = renamePuzzleRef(court(), 'part', 'vault_gate', 'big_gate');
    assert.equal(g.pieces.find((x: { id: string }) => x.id === 'big_gate').type, 'gate');
    assert.equal(g.pieces.find((x: { id: string }) => x.id === 'gate_switch').opens, 'big_gate');
    assert.equal(validatePuzzle(compilePuzzle(g).puzzle, ctx).valid, true);
  });

  it('renames hand-written actions in steps and states everywhere', () => {
    const t = puzzleTemplate('t') as PuzzleDefinition;
    const p = renamePuzzleRef(t, 'action', 'hop_up', 'leap');
    assert.deepEqual(p.solutions[0].steps, ['push_crate', 'leap']);
    const q = renamePuzzleState(t, 'crate', 'placed', 'wedged');
    assert.deepEqual(q.elements[0].states, ['away', 'wedged']);
    assert.equal(q.actions[0].sets.crate, 'wedged');
    assert.equal(validatePuzzle(q, ctx).valid, true);
  });

  it('lists every possible route part', () => {
    assert.deepEqual(puzzlePartList(sanctum()).map((x: { id: string; kind: string }) => `${x.kind}:${x.id}`), [
      'element:sanctum_door', 'feature:beam_hall_walls', 'laser:sun_lens', 'mirror:turning_mirror', 'mirror:wall_mirror',
      'sensor:north_crystal', 'sensor:west_crystal',
    ]);
  });
});

describe('browser engine', () => {
  it('/ui/engine.js runs as plain JavaScript and agrees with the Node engine', () => {
    const win: Record<string, any> = {};
    vm.runInContext(renderEngineScript(), vm.createContext({ window: win }));
    const c = { ...ctx, skipAnalysis: true } as PuzzleContext;
    assert.deepEqual(JSON.parse(JSON.stringify(win['PuzzleEngine'].validatePuzzleFile(file, c).issues)), JSON.parse(JSON.stringify(validatePuzzleFile(file, c).issues)));
    const b = JSON.parse(JSON.stringify(win['PuzzleEngine'].discoverRoutes(file.puzzles[0], ctx).routes.map((r: { id: string }) => r.id)));
    assert.deepEqual(b, discoverRoutes(file.puzzles[0]!, ctx).routes.map((r: { id: string }) => r.id));
  });
});
