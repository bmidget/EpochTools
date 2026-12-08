import assert from 'node:assert/strict';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import {
  buildPlaceableDesign,
  placeableArchetype,
  placeableArchetypes,
  placeablePalette,
  placeableParams,
  placeableShapesSource,
  placeableStyles,
} from '../../packages/stage-studio/src/placeableShapes.ts';
import { cardboardShapesSource } from '../../packages/stage-studio/src/cardboardShapes.ts';
import { stageEngineSource } from '../../packages/stage-studio/src/stageEngine.ts';

/**
 * Procedural placeable archetypes: every archetype draws in every epoch style and state, deterministically, inside
 * its card; params are clamped; palettes resolve and glow where they should; the browser copy matches.
 */

const aspectOf = (id: string) => {
  const a = placeableArchetype(id)!;
  return a.size.width / ((a.size.height[0] + a.size.height[1]) / 2);
};

describe('placeable archetypes', () => {
  const all = placeableArchetypes();

  it('registers a useful set for in-world and in-town items', () => {
    assert.ok(all.length >= 20, `${all.length} archetypes`);
    const ids = new Set(all.map((a) => a.id));
    assert.equal(ids.size, all.length, 'unique ids');
    assert.ok(all.some((a) => a.contexts.includes('town')), 'town archetypes');
    assert.ok(all.some((a) => a.contexts.includes('world')), 'world archetypes');
    for (const a of all) {
      assert.ok(a.label && a.description, `${a.id} has a label and description`);
      for (const st of placeableStyles()) assert.ok(a.palettes[st], `${a.id} has a ${st} palette`);
      assert.ok(a.size.height[0] <= a.size.height[1] && a.size.width > 0, `${a.id} size`);
      for (const p of a.params) {
        if (p.type === 'select') assert.ok(p.options && p.options.includes(p.default as string), `${a.id}.${p.id} default is an option`);
        if (p.type === 'range' || p.type === 'int') assert.ok((p.default as number) >= p.min! && (p.default as number) <= p.max!, `${a.id}.${p.id} default in range`);
      }
    }
  });

  it('draws every archetype × style × state with finite points inside the card', () => {
    for (const a of all) {
      const aspect = aspectOf(a.id);
      for (const style of placeableStyles()) {
        for (const state of ['', ...a.states]) {
          const d = buildPlaceableDesign({ archetype: a.id, params: {}, style, state, aspect, seed: 'test' });
          assert.equal(d.archetype, a.id);
          assert.ok(d.parts.some((p) => p.layer === 'body'), `${a.id}/${style}/${state} has a silhouette`);
          for (const p of d.parts) {
            const pts = p.poly || p.line || [];
            assert.ok(pts.length >= 2, `${a.id}: part has points`);
            for (const q of pts) {
              assert.ok(Number.isFinite(q[0]) && Number.isFinite(q[1]), `${a.id}/${style}/${state}: finite point`);
              if (p.poly) {
                assert.ok(q[1] >= 0 && q[1] <= 1.02, `${a.id}: y within the card (${q[1]})`);
                assert.ok(Math.abs(q[0]) <= aspect / 2 + 0.051, `${a.id}: x within the card (${q[0]} vs ${aspect / 2})`);
              }
            }
          }
        }
      }
    }
  });

  it('is deterministic per seed and changes with params, style and state', () => {
    const base = { archetype: 'crate', params: {}, style: 'fantasy', state: 'closed', aspect: 1, seed: 's1' };
    assert.deepEqual(buildPlaceableDesign(base), buildPlaceableDesign(base));
    assert.notDeepEqual(buildPlaceableDesign(base), buildPlaceableDesign({ ...base, params: { stack: 3 } }));
    assert.notDeepEqual(buildPlaceableDesign({ ...base, archetype: 'lamp_post', aspect: 0.35 }), buildPlaceableDesign({ ...base, archetype: 'lamp_post', aspect: 0.35, style: 'stone_age' }));
    assert.notDeepEqual(buildPlaceableDesign({ ...base, archetype: 'chest' }), buildPlaceableDesign({ ...base, archetype: 'chest', state: 'open' }));
    assert.notDeepEqual(buildPlaceableDesign({ ...base, archetype: 'sack_pile', params: { sacks: 3 } }), buildPlaceableDesign({ ...base, archetype: 'sack_pile', params: { sacks: 3 }, seed: 's2', style: 'sci_fi' }));
  });

  it('fills, clamps and validates params', () => {
    const p = placeableParams('crate', { stack: 9, planks: 2.6, brace: 'nope', bogus: 1 });
    assert.equal(p.stack, 3, 'clamped to max');
    assert.equal(p.planks, 3, 'rounded int');
    assert.equal(p.brace, 'x', 'unknown option → default');
    assert.equal(p.bogus, undefined, 'unknown params dropped');
    assert.deepEqual(placeableParams('nope', { a: 1 }), {});
  });

  it('resolves palettes with overrides, derived shades and glow', () => {
    const pal = placeablePalette('lamp_post', 'fantasy', { main: '#112233' }, 'lit');
    assert.equal(pal.main, '#112233');
    assert.notEqual(pal.dark, pal.main);
    assert.equal(pal.accentGlow, true, 'a lit lamp glows');
    assert.equal(placeablePalette('lamp_post', 'fantasy', {}, 'unlit').accentGlow, false, 'an unlit lamp does not');
    assert.equal(placeablePalette('lamp_post', 'sci_fi', {}, '').accentGlow, true, 'sci-fi neon glows');
    assert.equal(placeablePalette('crate', 'fantasy', {}, '').accentGlow, false);
    assert.equal(placeablePalette('crate', 'stone_age', {}, '').main, placeableArchetype('crate')!.palettes['stone_age']!.main);
    assert.equal(placeablePalette('crate', 'nope', { trim: 'bad' }, '').trunk, placeableArchetype('crate')!.palettes['fantasy']!.trim, 'unknown style → fantasy; bad colour ignored');
  });

  it('draws a placeholder for unknown archetypes', () => {
    const d = buildPlaceableDesign({ archetype: 'nope', aspect: 0.8 });
    assert.equal(d.archetype, 'nope');
    assert.ok(d.parts.length >= 1);
  });

  it('ships the same code to the browser', () => {
    const sandbox: Record<string, unknown> = {};
    vm.createContext(sandbox);
    vm.runInContext(`${stageEngineSource()}\n${cardboardShapesSource()}\n${placeableShapesSource()}\nthis.api = { buildPlaceableDesign, placeableArchetypes };`, sandbox);
    const api = sandbox['api'] as { buildPlaceableDesign: typeof buildPlaceableDesign; placeableArchetypes: typeof placeableArchetypes };
    assert.equal(api.placeableArchetypes().length, all.length);
    const input = { archetype: 'market_stall', params: { stripes: 5 }, style: 'sci_fi', state: '', aspect: 1.1, seed: 'x' };
    assert.deepEqual(JSON.parse(JSON.stringify(api.buildPlaceableDesign(input))), JSON.parse(JSON.stringify(buildPlaceableDesign(input))));
  });
});
