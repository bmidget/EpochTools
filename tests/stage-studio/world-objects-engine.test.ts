import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { renderEngineScript } from '../../packages/stage-studio/src/server.ts';
import {
  WORLD_OBJECT_FUNCTIONS,
  applyWorldObjectDescription,
  buildWorldObject,
  newWorldObjectFor,
  resolveWorldObject,
  runWorldObjectGenerator,
  validateWorldObjects,
  worldObjectArtMatrix,
  worldObjectArtPath,
  worldObjectDescribePrompt,
  worldObjectGenerator,
  worldObjectGeneratorDefaults,
  worldObjectGenerators,
  worldObjectFxFrame,
  worldObjectGuess,
  worldObjectPalette,
  worldObjectPrompt,
  worldObjectStates,
} from '../../packages/stage-studio/src/worldObjects.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

const SIZE = { w: 2, d: 1.5, h: 2 };

function crate(extra: Record<string, unknown> = {}): any {
  return {
    id: 'crate', label: 'Crate', category: 'container', scope: 'generic', status: 'draft',
    links: [{ catalogue: 'overlay', key: 'crate', default: true }], size: { w: 1, d: 1, h: 1 },
    source: { type: 'procedural', generator: 'crate', params: { style: 'planks' } },
    ...extra,
  };
}

/** Every number in a build must be finite (no NaN / Infinity leaking into the renderer). */
function assertFinite(value: unknown, where: string): void {
  const walk = (v: any, p: string) => {
    if (typeof v === 'number') assert.ok(Number.isFinite(v), `${where}: ${p} = ${v}`);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, p + '[' + i + ']'));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, p + '.' + k);
  };
  walk(value, '');
}

describe('World objects — generators', () => {
  it('every generator declares parameters whose defaults are valid', () => {
    const gens = worldObjectGenerators();
    assert.ok(gens.length >= 30, `${gens.length} generators`);
    const ids = new Set<string>();
    for (const g of gens) {
      assert.ok(!ids.has(g.id), `duplicate generator ${g.id}`);
      ids.add(g.id);
      assert.ok(g.form === 'folded' || g.form === 'standee', g.id);
      for (const p of g.params) {
        if (p.type === 'select') assert.ok(p.options.includes(p.default), `${g.id}.${p.key}`);
        if (p.type === 'range') assert.ok(p.default >= p.min && p.default <= p.max, `${g.id}.${p.key}`);
        if (p.type === 'check') assert.equal(typeof p.default, 'boolean');
      }
      for (const [ep, style] of Object.entries(g.epochStyles ?? {})) {
        const sp = g.params.find((x: any) => x.key === 'style' || x.key === 'shape');
        assert.ok(sp && sp.options.includes(style), `${g.id} epoch style ${ep} → ${style}`);
      }
    }
    assert.deepEqual(worldObjectGeneratorDefaults('crate').style, 'planks');
    assert.equal(worldObjectGenerator('nope'), null);
    assert.equal(runWorldObjectGenerator('nope', {}, SIZE, {}, 's'), null);
  });

  it('builds every style of every generator, with extreme tweaks, without NaN', () => {
    const extremes: Record<string, unknown> = { wear: 1, lit: 0, open: 1, awake: 1, talking: 1, ringing: 1, night: 1, dug: 1, revealed: 0, glow: 1, moss: 1, carve: 'runes', on: 1, raise: 1, angle: -1 };
    let builds = 0;
    for (const g of worldObjectGenerators()) {
      const styleParam = g.params.find((p: any) => p.key === 'style' || p.key === 'shape' || p.key === 'kind');
      for (const style of styleParam ? styleParam.options : [null]) {
        for (const extra of [{}, extremes]) {
          const params: any = {};
          for (const [k, v] of Object.entries(extra)) if (g.params.some((p: any) => p.key === k)) params[k] = v;
          if (styleParam) params[styleParam.key] = style;
          const b: any = runWorldObjectGenerator(g.id, params, SIZE, {}, 'seed');
          assert.ok(b, `${g.id} ${style}`);
          assert.equal(b.form, g.form, `${g.id} ${style} form`);
          assertFinite(b, `${g.id}/${style}`);
          assert.ok(b.bounds.w > 0 && b.bounds.h > 0, `${g.id}/${style} has size`);
          if (b.form === 'folded') {
            assert.ok(b.parts.length > 0 && b.parts.every((p: any) => p.faces.length > 0));
            for (const part of b.parts) for (const f of part.faces) {
              assert.ok(f.pts.length >= 3, `${g.id}/${style} face with ${f.pts.length} points`);
              assert.ok(Math.abs(Math.hypot(f.n[0], f.n[1], f.n[2]) - 1) < 1e-6, `${g.id}/${style} unit normal`);
            }
          } else {
            assert.ok(b.design.parts.some((p: any) => p.layer === 'body'), `${g.id}/${style} has a silhouette`);
            assert.ok(b.design.aspect > 0 && b.height > 0);
            for (const part of b.design.parts) for (const pt of part.poly || part.line || []) {
              assert.ok(pt[1] >= 0 && pt[1] <= 1.0001, `${g.id}/${style} stays on the card (y ${pt[1]})`);
            }
          }
          builds++;
        }
      }
    }
    assert.ok(builds > 150, `${builds} builds`);
  });

  it('is deterministic per seed and follows the size', () => {
    const a = runWorldObjectGenerator('stone', { shape: 'menhir', carve: 'runes' }, SIZE, {}, 'one');
    const b = runWorldObjectGenerator('stone', { shape: 'menhir', carve: 'runes' }, SIZE, {}, 'one');
    const c = runWorldObjectGenerator('stone', { shape: 'menhir', carve: 'runes' }, SIZE, {}, 'two');
    assert.equal(JSON.stringify(a), JSON.stringify(b));
    assert.notEqual(JSON.stringify(a), JSON.stringify(c));
    const small: any = runWorldObjectGenerator('crate', {}, { w: 1, d: 1, h: 1 }, {}, 's');
    const big: any = runWorldObjectGenerator('crate', {}, { w: 2, d: 2, h: 2 }, {}, 's');
    assert.ok(Math.abs(small.bounds.w - 0.94) < 0.02 && Math.abs(small.bounds.h - 0.96) < 0.02, JSON.stringify(small.bounds));
    assert.ok(Math.abs(big.bounds.w - 1.88) < 0.03, JSON.stringify(big.bounds));
  });

  it('palettes start from the material and take overrides', () => {
    const p = worldObjectPalette('stone', {}, '');
    assert.equal(p.main, '#A9A59C');
    const q = worldObjectPalette('stone', { main: '#336699' }, '');
    assert.equal(q.main, '#336699');
    assert.notEqual(q.dark, p.dark, 'dark follows an overridden main');
    assert.equal(worldObjectPalette('wood', {}, 'holo').glow, '#5FF2FF');
  });

  it('emits lights for flames, lamps and glows — and none when they are out', () => {
    const lit: any = runWorldObjectGenerator('campfire', { lit: 1 }, { w: 1, d: 1, h: 1 }, {}, 's');
    const out: any = runWorldObjectGenerator('campfire', { lit: 0 }, { w: 1, d: 1, h: 1 }, {}, 's');
    assert.ok(lit.lights.length === 1 && lit.lights[0].amount > 0);
    assert.equal(out.lights.length, 0);
    const rune: any = runWorldObjectGenerator('stone', { shape: 'slab', carve: 'runes', glow: 0.8 }, SIZE, {}, 's');
    assert.ok(rune.lights.length >= 1);
    const decals = rune.parts[0].faces.flatMap((f: any) => f.decals || []);
    assert.ok(decals.some((d: any) => d.mat === 'glow'), 'glowing runes');
  });

  it('chest lids swing open and reveal the treasure', () => {
    const closed: any = runWorldObjectGenerator('chest', { open: 0 }, { w: 1, d: 1, h: 1 }, {}, 's');
    const open: any = runWorldObjectGenerator('chest', { open: 1 }, { w: 1, d: 1, h: 1 }, {}, 's');
    assert.ok(!closed.parts.some((p: any) => p.id === 'treasure'));
    assert.ok(open.parts.some((p: any) => p.id === 'treasure'));
    const lidTop = (b: any) => Math.max(...b.parts.find((p: any) => p.id === 'lid').faces.flatMap((f: any) => f.pts.map((q: any) => q[2])));
    assert.ok(lidTop(open) > lidTop(closed) + 0.2, 'the open lid leans back');
  });
});

describe('World objects — resolution', () => {
  it('epochs use the base art + look, or their own art when swapped', () => {
    const def = crate({ epochs: { stone_age: { mode: 'swap', label: 'Wicker basket', source: { type: 'procedural', generator: 'crate', params: { style: 'basket' } } }, fantasy: { mode: 'look' } } });
    const base = resolveWorldObject(def, 'fantasy');
    const swap = resolveWorldObject(def, 'stone_age');
    const other = resolveWorldObject(def, 'sci_fi');
    assert.equal(base.mode, 'look');
    assert.equal(base.params.style, 'planks');
    assert.equal(swap.mode, 'swap');
    assert.equal(swap.label, 'Wicker basket');
    assert.equal(swap.params.style, 'basket');
    assert.equal(other.mode, 'look', 'epochs without an entry use the base');
    assert.equal(base.params.planks, 3, 'generator defaults fill in');
  });

  it('states merge their params, can hide the object or bring their own art', () => {
    const def = crate({
      source: { type: 'procedural', generator: 'chest', params: {} },
      states: [
        { id: 'closed' },
        { id: 'open', params: { open: 1 } },
        { id: 'gone', hidden: true },
        { id: 'geyser', source: { type: 'procedural', generator: 'vent', params: { style: 'geyser' } } },
      ],
    });
    assert.deepEqual(worldObjectStates(def).map((s) => s.id), ['closed', 'open', 'gone', 'geyser']);
    assert.equal(resolveWorldObject(def, 'fantasy').stateId, 'closed');
    assert.equal(resolveWorldObject(def, 'fantasy', 'open').params.open, 1);
    assert.equal(resolveWorldObject(def, 'fantasy', 'unknown').stateId, 'closed');
    assert.equal(buildWorldObject(def, 'fantasy', 'gone').form, 'hidden');
    const g = resolveWorldObject(def, 'fantasy', 'geyser');
    assert.equal(g.generator, 'vent');
    assert.equal(g.mode, 'swap');
    assert.equal(buildWorldObject(def, 'fantasy', 'geyser').form, 'standee');
  });

  it('sprite art resolves per state and builds as a sprite', () => {
    const def = crate({ source: { type: 'sprite', sprite: 'WorldObjects/crate/base__a__1', states: { open: 'WorldObjects/crate/base__b__2' } }, states: [{ id: 'closed' }, { id: 'open' }] });
    assert.equal(resolveWorldObject(def, 'fantasy', 'closed').sprite, 'WorldObjects/crate/base__a__1');
    assert.equal(resolveWorldObject(def, 'fantasy', 'open').sprite, 'WorldObjects/crate/base__b__2');
    const b: any = buildWorldObject(def, 'fantasy', 'open');
    assert.equal(b.form, 'sprite');
    assert.equal(b.sprite, 'WorldObjects/crate/base__b__2');
  });

  it('lists every epoch × state that needs art', () => {
    const def = crate({ states: [{ id: 'a' }, { id: 'b', hidden: true }] });
    const m = worldObjectArtMatrix(def);
    assert.equal(m.length, 6);
    assert.equal(m.filter((c) => c.hidden).length, 3);
  });

  it('names art files with the object, variant, state and a content hash', () => {
    assert.equal(worldObjectArtPath('crate', 'sci_fi', 'open', 'abcdef1234567'), 'WorldObjects/crate/sci_fi__open__abcdef123456');
    assert.equal(worldObjectArtPath('Big Rock!', 'base', 'default', 'x'), 'WorldObjects/big_rock_/base__default__x');
  });
});

describe('World objects — new objects from the catalogue', () => {
  it('guesses a generator and takes the catalogue footprint', () => {
    const d = newWorldObjectFor('objects', 'chest', { label: 'Chest', footprint: { w: 1, d: 1 }, height: 1 });
    assert.equal(d.source.generator, 'chest');
    assert.deepEqual(d.states.map((s: any) => s.id), ['closed', 'open']);
    assert.deepEqual(d.links, [{ catalogue: 'objects', key: 'chest', default: true }]);
    const s = newWorldObjectFor('specialObjects', 'harbor_bell', { label: 'Harbor Bell', footprint: { w: 1, d: 1 }, height: 3 });
    assert.equal(s.scope, 'monument');
    assert.equal(s.source.generator, 'bell');
    assert.deepEqual(s.size, { w: 1, d: 1, h: 3 });
    assert.equal(worldObjectGuess('lighthouse').generator, 'tower');
    assert.equal(worldObjectGuess('pressure_plate').generator, 'mechanism');
    assert.equal(worldObjectGuess('something_unknown').generator, 'crate');
    // a fresh object validates (apart from its unsaved art)
    const v = validateWorldObjects({ schemaVersion: 1, objects: [d, s] });
    assert.equal(v.valid, true, v.errors.join('\n'));
  });
});

describe('World objects — validation', () => {
  const refs = {
    catalogues: { objects: ['chest'], overlay: ['crate', 'fence'], specialObjects: ['harbor_bell'], townBuildings: [], connectorTypes: [], hotspotTypes: ['loot'], prefabs: ['crate'], landmarks: [] },
    monuments: { the_harbor: ['harbor_empty_berth'] },
    epochs: ['stone_age', 'fantasy', 'sci_fi'],
    biomes: ['forest'],
    sprites: { 'WorldObjects/crate/base__default__aa': true },
  };
  const messages = (file: any) => validateWorldObjects(file, refs).issues.map((i) => `${i.severity} ${i.path}: ${i.message}`);

  it('accepts a good file', () => {
    const v = validateWorldObjects({ schemaVersion: 1, objects: [crate()] }, refs);
    assert.equal(v.valid, true, v.errors.join('\n'));
    assert.equal(v.warnings.length, 0, v.warnings.join('\n'));
  });

  it('flags structure, ids, links and generator params by path', () => {
    const bad = {
      schemaVersion: 1,
      objects: [
        crate({ id: 'Bad Id', category: 'weird', links: [{ catalogue: 'overlay', key: 'nope' }], source: { type: 'procedural', generator: 'crate', params: { style: 'glass', planks: 99, extra: 1 } } }),
        crate(),
        crate(),
        crate({ id: 'crate_two' }),
      ],
    };
    const m = messages(bad);
    const has = (re: RegExp) => assert.ok(m.some((x) => re.test(x)), `expected ${re} in\n${m.join('\n')}`);
    has(/error objects\[0\]\.id: must be a lowercase slug/);
    has(/error objects\[0\]\.category: must be one of/);
    has(/error objects\[0\]\.links\[0\]\.key: overlay has no "nope"/);
    has(/error objects\[0\]\.source\.params\.style: must be one of/);
    has(/error objects\[0\]\.source\.params\.planks: must be a number from 2 to 6/);
    has(/warning objects\[0\]\.source\.params\.extra: unknown parameter/);
    has(/error objects\[2\]\.id: duplicate object id "crate"/);
    has(/warning objects\[3\]\.links\[0\]\.default: overlay:crate already has a default object/);
  });

  it('checks monuments, epochs, states, art and keys', () => {
    const file = {
      schemaVersion: 1,
      objects: [
        crate({
          id: 'bell', scope: 'monument', links: [{ catalogue: 'specialObjects', key: 'harbor_bell', default: true }],
          monument: { monumentId: 'the_harbor', role: 'boss', scenarioIds: ['nope'] },
          epochs: { sci_fi: { mode: 'swap' }, future: { mode: 'look' } },
          states: [{ id: 'a' }, { id: 'a' }, { id: 'b', when: { flags: 'x' } }],
          source: { type: 'sprite', sprite: 'WorldObjects/bell/base__a__missing', provenance: { origin: 'ai', prompt: 'key AIzaSyDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY00' } },
        }),
        crate({ id: 'ghost', scope: 'monument', monument: { monumentId: 'nowhere', role: 'hero' } }),
      ],
    };
    const m = messages(file);
    const has = (re: RegExp) => assert.ok(m.some((x) => re.test(x)), `expected ${re} in\n${m.join('\n')}`);
    has(/error objects\[0\]\.monument\.role: must be "hero" or "support"/);
    has(/error objects\[0\]\.monument\.scenarioIds\[0\]: monument "the_harbor" has no scenario "nope"/);
    has(/error objects\[0\]\.epochs\.sci_fi\.source: a swapped epoch needs its own art/);
    has(/warning objects\[0\]\.epochs\.future: unknown epoch/);
    has(/error objects\[0\]\.states\[1\]\.id: duplicate state "a"/);
    has(/error objects\[0\]\.states\[2\]\.when\.flags: must be an array/);
    has(/warning objects\[0\]\.source\.sprite: sprite "WorldObjects\/bell\/base__a__missing\.png" not found/);
    has(/error objects\[0\]: contains something that looks like an API key/);
    has(/error objects\[1\]\.monument\.monumentId: unknown monument "nowhere"/);
  });

  it('production needs art that exists for every epoch', () => {
    const def = crate({ status: 'production', source: { type: 'sprite', sprite: 'WorldObjects/crate/base__default__zz' } });
    const m = messages({ schemaVersion: 1, objects: [def] });
    assert.ok(m.some((x) => /^error objects\[0\]\.source\.sprite: sprite .* not found/.test(x)), m.join('\n'));
    def.source.sprite = 'WorldObjects/crate/base__default__aa';
    assert.equal(validateWorldObjects({ schemaVersion: 1, objects: [def] }, refs).valid, true);
  });

  it('notes when the art size is far from the object size', () => {
    const def = crate({ size: { w: 6, d: 1, h: 1 }, source: { type: 'procedural', generator: 'signpost', params: {} } });
    const v = validateWorldObjects({ schemaVersion: 1, objects: [def] }, refs);
    assert.ok(v.issues.some((i) => i.severity === 'info' && i.path === 'objects[0].size'), JSON.stringify(v.issues));
  });
});

describe('World objects — AI prompts', () => {
  const monument = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', 'master', 'BaseCampaign', 'monuments.json'), 'utf8')).monuments.find((m: any) => m.id === 'sunlit_glade');

  it('builds the image prompt from the object, epoch and monument', () => {
    const def = crate({ id: 'sunlit_runestone', label: 'Erana’s Runestone', category: 'landmark', monument: { monumentId: 'sunlit_glade', role: 'hero', scenarioIds: ['glade_quiet_sanctuary'] }, palette: { glow: '#F2DC88' }, size: { w: 2, d: 2, h: 3 } });
    const p = worldObjectPrompt(def, { epoch: 'sci_fi', monument, reference: true, notes: 'more ivy' });
    assert.match(p, /Erana’s Runestone/);
    assert.match(p, /CARDBOARD standee/);
    assert.match(p, /pure WHITE \(#FFFFFF\)/);
    assert.match(p, /2 wide × 3 tall/);
    assert.match(p, /Singularity Horizon/);
    assert.match(p, /overgrown relay/);
    assert.match(p, /chrono-stabilizer/, 'the epoch lore is included');
    assert.match(p, /Quiet Sanctuary/, 'only the linked scenarios');
    assert.doesNotMatch(p, /Weary Traveler/);
    assert.match(p, /Image 1 is a rough 3D mock-up/);
    assert.match(p, /more ivy/);
    assert.match(p, /glow #F2DC88/);
    assert.doesNotMatch(worldObjectPrompt(def, { epoch: 'fantasy' }), /mock-up/);
  });

  it('describe prompt + answer update a draft safely', () => {
    const ask = worldObjectDescribePrompt(monument, 'sunlit_runestone', 'the runestone');
    assert.match(ask, /Return ONLY a JSON object/);
    assert.match(ask, /glade_quiet_sanctuary/);
    const next = applyWorldObjectDescription(crate(), {
      label: 'Runestone', category: 'landmark', description: 'A stone.', size: { w: 2, d: 1, h: 99 },
      states: [{ id: 'Dormant Glow!', label: 'Dormant' }, { id: 'dormant_glow' }, { nope: 1 }],
      epochs: { stone_age: { label: 'Megalith' }, moon: { label: 'x' } },
      extra: 'ignored',
    });
    assert.equal(next.label, 'Runestone');
    assert.equal(next.category, 'landmark');
    assert.deepEqual(next.size, { w: 2, d: 1, h: 1 }, 'out-of-range sizes are dropped');
    assert.deepEqual(next.states, [{ id: 'dormant_glow', label: 'Dormant' }]);
    assert.deepEqual(next.epochs, { stone_age: { mode: 'look', label: 'Megalith' } });
    assert.equal(next.extra, undefined);
  });
});

describe('World objects — browser shipping', () => {
  it('the page runs the same engine code (engine.js builds identical geometry)', () => {
    const script = renderEngineScript();
    for (const f of WORLD_OBJECT_FUNCTIONS) assert.ok(script.includes('function ' + f.name + '('), f.name);
    const win: any = {};
    new Function('window', script)(win);
    const E = win.StageEngine;
    assert.equal(typeof E.buildWorldObject, 'function');
    assert.equal(E.WORLD_OBJECT_PROMPT_VERSION, 1);
    const def = crate({ source: { type: 'procedural', generator: 'bigtree', params: { awake: 1 } } });
    assert.equal(JSON.stringify(E.buildWorldObject(def, 'sci_fi')), JSON.stringify(buildWorldObject(def, 'sci_fi')));
    const file = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', 'master', 'BaseCampaign', 'world-objects.json'), 'utf8'));
    assert.deepEqual(E.validateWorldObjects(file).valid, validateWorldObjects(file).valid);
  });
});

describe('World objects — animated falls (fx)', () => {
  const falls = (params: Record<string, unknown> = {}) => runWorldObjectGenerator('waterfall', { style: 'enchanted', ...params }, { w: 6, d: 2, h: 8 }, {}, 'falls') as any;
  const cascadeOf = (b: any) => b.fx.find((f: any) => f.type === 'cascade');

  it('always has a pool (with a bank and rim), a curtain, a lip and animated water', () => {
    for (const style of ['glacial', 'enchanted', 'spillway']) {
      const b = falls({ style });
      assert.equal(b.form, 'folded');
      const ids = b.parts.map((p: any) => p.id);
      for (const id of ['cliff', 'curtain', 'lip', 'pool']) assert.ok(ids.includes(id), `${style} has ${id}`);
      assert.ok(ids.some((id: string) => id.startsWith('rim')), `${style} has a rim`);
      const pool = b.parts.find((p: any) => p.id === 'pool');
      assert.equal(pool.faces.length, 2, 'bank + water surface');
      assert.ok(pool.faces.every((f: any) => f.n[1] === 1), 'the pool lies flat');
      assert.ok(pool.sortZ > b.parts.find((p: any) => p.id === 'curtain').sortZ, 'the pool draws before the water lands on it');
      assert.deepEqual(b.fx.map((f: any) => f.type).slice(0, 3), ['cascade', 'splash', 'pool']);
    }
    assert.equal(cascadeOf(falls({ style: 'spillway' })).shape, 'flap');
    assert.equal(cascadeOf(falls({ style: 'glacial' })).shape, 'shard');
  });

  it('joins a river or not', () => {
    assert.ok(!falls().parts.some((p: any) => p.id === 'river'));
    for (const river of ['front', 'left', 'right']) {
      const b = falls({ river, riverLength: 4 });
      assert.ok(b.parts.some((p: any) => p.id === 'river'), river);
      const fx = b.fx.find((f: any) => f.type === 'river');
      assert.ok(fx && fx.path.length >= 2, river);
      const frame = worldObjectFxFrame([fx], 1.2);
      assert.ok(frame.some((it: any) => it.kind === 'card' && it.ink), 'wave crests ride the river');
    }
    const front = falls({ river: 'front', riverLength: 4 });
    assert.ok(front.bounds.d > falls().bounds.d + 3, 'the river reaches out towards the camera');
  });

  it('frames are deterministic and held on stop-motion steps', () => {
    const b = falls({ stopMotion: 12 });
    assert.equal(JSON.stringify(worldObjectFxFrame(b.fx, 1.0)), JSON.stringify(worldObjectFxFrame(b.fx, 1.0)));
    assert.equal(JSON.stringify(worldObjectFxFrame(b.fx, 1.001)), JSON.stringify(worldObjectFxFrame(b.fx, 1.08)), 'same 1/12 s step → same frame');
    assert.notEqual(JSON.stringify(worldObjectFxFrame(b.fx, 1.001)), JSON.stringify(worldObjectFxFrame(b.fx, 1.1)), 'next step moves');
    const smooth = falls({ stopMotion: 0 });
    assert.notEqual(JSON.stringify(worldObjectFxFrame(smooth.fx, 1.001)), JSON.stringify(worldObjectFxFrame(smooth.fx, 1.02)), 'smooth mode moves every frame');
    const frame = worldObjectFxFrame(b.fx, 2.3);
    for (let i = 1; i < frame.length; i++) assert.ok(frame[i - 1].sortZ >= frame[i].sortZ, 'back to front');
  });

  it('sheets stay in the falls and land in the pool', () => {
    const b = falls();
    const c = cascadeOf(b);
    for (let t = 0; t < 6; t += 0.37) {
      for (const it of worldObjectFxFrame([c], t)) {
        for (const p of it.pts) {
          assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]));
          assert.ok(p[0] > c.x0 - 0.9 && p[0] < c.x1 + 0.9, `x ${p[0]} at t ${t}`);
          assert.ok(p[1] > c.yBottom - 0.4 && p[1] < c.yTop + 1.2, `y ${p[1]} at t ${t}`);
        }
      }
    }
  });

  it('erratic water catches on the lip and flutters to show kraft backs; calm water does not', () => {
    const cols = (b: any) => cascadeOf(b).colors;
    const stats = (b: any) => {
      let backs = 0;
      let caught = 0;
      const c = cascadeOf(b);
      for (let t = 0; t < 20; t += 0.25) {
        for (const it of worldObjectFxFrame([c], t)) {
          if (!it.ink) continue;
          if (it.color === cols(b).back) backs++;
          const top = Math.max(...it.pts.map((p: any) => p[1]));
          if (top > c.yTop + 0.045) caught++;
        }
      }
      return { backs, caught };
    };
    const wild = stats(falls({ erratic: 1 }));
    const calm = stats(falls({ erratic: 0 }));
    assert.ok(wild.backs > 10, `flutter shows backs (${wild.backs})`);
    assert.ok(wild.caught > 10, `sheets catch on the lip (${wild.caught})`);
    assert.equal(calm.backs, 0);
    assert.equal(calm.caught, 0);
  });

  it('the hidden alcove is behind a live curtain; revealed, it is not', () => {
    const hidden: any = runWorldObjectGenerator('alcove', { revealed: 0 }, { w: 3, d: 1, h: 3 }, {}, 's');
    const shown: any = runWorldObjectGenerator('alcove', { revealed: 1 }, { w: 3, d: 1, h: 3 }, {}, 's');
    assert.equal(hidden.form, 'standee');
    assert.ok(hidden.fx.some((f: any) => f.type === 'cascade'));
    assert.equal(shown.fx, undefined);
  });

  it('the browser runs the same animation', () => {
    const win: any = {};
    new Function('window', renderEngineScript())(win);
    const b = falls({ river: 'left' });
    assert.equal(JSON.stringify(win.StageEngine.worldObjectFxFrame(b.fx, 3.21)), JSON.stringify(worldObjectFxFrame(b.fx, 3.21)));
  });
});

describe('World objects — living cardboard fx (rigs, smoke, sparks, jets, rings, glints, leaves, ribbons)', () => {
  const master = () => JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', 'master', 'BaseCampaign', 'world-objects.json'), 'utf8'));
  const KNOWN = new Set(['cascade', 'splash', 'pool', 'mist', 'river', 'motes', 'flames', 'rig', 'rings', 'smoke', 'sparks', 'jets', 'glints', 'leaves', 'ribbons']);
  const gen = (id: string, params: Record<string, unknown>, size = { w: 2, d: 2, h: 3 }) => runWorldObjectGenerator(id, { ...worldObjectGeneratorDefaults(id), ...params }, size, worldObjectPalette('stone', {}, String(params.style || '')), 'fx') as any;
  const maxY = (items: any[]) => Math.max(-Infinity, ...items.flatMap((it: any) => it.pts.map((p: any) => p[1])));

  it('every object in every epoch and state animates with known, finite, deterministic effects', () => {
    const seen = new Set<string>();
    for (const def of master().objects) {
      for (const epoch of ['stone_age', 'fantasy', 'sci_fi']) {
        for (const st of worldObjectStates(def)) {
          const b: any = buildWorldObject(def, epoch, st.id);
          if (!b || !b.fx) continue;
          for (const f of b.fx) {
            assert.ok(KNOWN.has(f.type), `${def.id}/${epoch}/${st.id}: unknown fx ${f.type}`);
            seen.add(f.type);
          }
          for (const t of [0, 0.77, 2.5, 7.31]) assertFinite(worldObjectFxFrame(b.fx, t), `${def.id}/${epoch}/${st.id}@${t}`);
          assert.equal(JSON.stringify(worldObjectFxFrame(b.fx, 4.2)), JSON.stringify(worldObjectFxFrame(b.fx, 4.2)));
        }
      }
    }
    for (const type of KNOWN) if (type !== 'river') assert.ok(seen.has(type), `some object uses ${type}`);
  });

  it('a ringing bell swings on its hanger and rings out; an idle bell is still', () => {
    const idle = gen('bell', { style: 'bell', ringing: 0 });
    assert.equal(idle.fx, undefined);
    const ring = gen('bell', { style: 'bell', ringing: 1 });
    const rig = ring.fx.find((f: any) => f.type === 'rig');
    assert.equal(rig.mode, 'swing');
    assert.ok(ring.fx.some((f: any) => f.type === 'rings'));
    assert.ok(ring.design.parts.some((p: any) => p.bakeOnly), 'the still bell is bake-only (the rig draws it live)');
    const xs = new Set<string>();
    for (let t = 0; t < 2; t += 0.1) xs.add(worldObjectFxFrame([rig], t)[0].pts[0][0].toFixed(3));
    assert.ok(xs.size > 4, 'it swings');
    const rings = worldObjectFxFrame([ring.fx.find((f: any) => f.type === 'rings')], 0.5);
    assert.equal(rings.length, 6, '3 rings, a left and a right arc each');
  });

  it('the turbine fan spins, the tree talks, blinks and sheds leaves', () => {
    const fan = gen('vent', { style: 'turbine' }).fx.find((f: any) => f.type === 'rig');
    assert.equal(fan.mode, 'spin');
    assert.notEqual(JSON.stringify(worldObjectFxFrame([fan], 0.1)), JSON.stringify(worldObjectFxFrame([fan], 0.3)));
    const talking = gen('bigtree', { style: 'elder', awake: 1, talking: 1 }, { w: 5, d: 5, h: 10 });
    const modes = talking.fx.filter((f: any) => f.type === 'rig').map((f: any) => f.mode);
    assert.ok(modes.includes('talk') && modes.includes('blink'), modes.join());
    assert.ok(talking.fx.some((f: any) => f.type === 'leaves'));
    const sleeping = gen('bigtree', { style: 'elder', awake: 0 }, { w: 5, d: 5, h: 10 });
    assert.equal(sleeping.fx.filter((f: any) => f.type === 'rig' && f.mode === 'rise').length, 3, "three Z's float up");
  });

  it('the geyser erupts: puffs born in an eruption fly much higher than the wisps between', () => {
    const b = gen('vent', { style: 'geyser', strength: 0.8 }, { w: 2, d: 2, h: 5 });
    const smoke = b.fx.find((f: any) => f.type === 'smoke');
    assert.ok(smoke.burst > 0);
    let high = 0;
    let low = Infinity;
    for (let t = 0; t < smoke.burst * 3; t += 0.1) {
      const k = (t % smoke.burst) / smoke.burst;
      const y = maxY(worldObjectFxFrame([smoke], t));
      if (k > 0.3 && k < 0.4) high = Math.max(high, y);
      if (k > 0.85) low = Math.min(low, y);
    }
    assert.ok(high > low * 1.6, `eruption ${high.toFixed(2)} vs wisps ${low.toFixed(2)}`);
  });

  it('the anvil throws sparks on every strike (none when strikes = 0); smoke rises from lived-in chimneys only', () => {
    const anvil = gen('anvil', { style: 'anvil', strikes: 0.6 });
    const burst = anvil.fx.find((f: any) => f.type === 'sparks' && f.mode === 'burst');
    assert.ok(burst);
    assert.ok(worldObjectFxFrame([burst], 0.05).some((it: any) => it.light), 'the strike flashes');
    assert.equal(worldObjectFxFrame([burst], burst.period * 0.97).length, 0, 'quiet before the next strike');
    assert.ok(!gen('anvil', { style: 'anvil', strikes: 0 }).fx.some((f: any) => f.mode === 'burst'));
    const size = { w: 4, d: 3, h: 4 };
    assert.ok(gen('house', { style: 'cottage', boarded: false }, size).fx.some((f: any) => f.type === 'smoke'));
    assert.equal(gen('house', { style: 'farmhouse', night: 0, boarded: true }, size).fx, undefined, 'a boarded-up farmhouse by day is cold');
    assert.ok(gen('house', { style: 'farmhouse', night: 1, boarded: true }, size).fx.some((f: any) => f.type === 'smoke'));
    assert.equal(gen('house', { style: 'cottage', smoke: 0 }, size).fx, undefined);
  });

  it('fountain jets arc from the top and every bowl spills over into the basin', () => {
    const size = { w: 3, d: 3, h: 3 };
    for (const tiers of [1, 2, 3]) {
      const b = gen('fountain', { style: 'stone', tiers }, size);
      const jets = b.fx.filter((f: any) => f.type === 'jets');
      assert.equal(jets.length, tiers, `top jets + ${tiers - 1} spilling bowls`);
      assert.ok(b.fx.some((f: any) => f.type === 'pool'), 'ripples in the basin');
      assert.ok(!b.parts.some((p: any) => p.id === 'spray'), 'no static spray sheet any more');
      const R = Math.min(size.w, size.d) * 0.48;
      for (const j of jets) {
        assert.ok(j.r1 < R, 'lands inside the basin');
        assert.ok(j.y1 < j.y0, 'falls down');
      }
    }
  });

  it('the Unity conformance vectors are up to date (npm run world-objects:vectors)', async () => {
    const { buildFxConformance, formatFxConformance, FX_CONFORMANCE_PATH } = await import('../../packages/stage-studio/src/worldObjectFxConformance.ts');
    const fresh = formatFxConformance(buildFxConformance(path.join(process.cwd(), 'data', 'master', 'BaseCampaign')));
    assert.equal(fs.readFileSync(path.join(process.cwd(), FX_CONFORMANCE_PATH), 'utf8'), fresh);
    const doc = JSON.parse(fresh);
    const types = new Set(doc.cases.map((c: any) => c.fx.type));
    for (const type of ['cascade', 'splash', 'pool', 'mist', 'motes', 'flames', 'rig', 'rings', 'smoke', 'sparks', 'jets', 'glints', 'leaves', 'ribbons']) assert.ok(types.has(type), type);
    // the vectors replay: every case gives its frames again from its own (rounded) input
    for (const c of doc.cases) for (const f of c.frames) assert.equal(worldObjectFxFrame([c.fx], f.t).length, f.items.length, `${c.id} @ ${f.t}`);
  });

  it('the browser runs the same new effects', () => {
    const win: any = {};
    new Function('window', renderEngineScript())(win);
    const fx = [
      ...gen('bell', { style: 'frost', ringing: 1 }).fx,
      ...gen('vent', { style: 'magma' }).fx,
      ...gen('fountain', { style: 'tech', tiers: 2 }).fx,
      ...gen('digspot', { style: 'ping' }).fx,
      ...gen('ribbons', { style: 'prayer' }).fx,
      ...gen('bigtree', { style: 'biospire', awake: 1, talking: 1 }, { w: 5, d: 5, h: 10 }).fx,
    ];
    for (const t of [0.4, 2.71]) assert.equal(JSON.stringify(win.StageEngine.worldObjectFxFrame(fx, t)), JSON.stringify(worldObjectFxFrame(fx, t)));
  });
});

describe('World objects — scattered by foliage bands', () => {
  const foliage = () => JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', 'master', 'BaseCampaign', 'foliage.json'), 'utf8'));

  it('bands mix world objects into their picks by weight', async () => {
    const { generateLayerInstances, validateFoliageConfig } = await import('../../packages/stage-studio/src/stageEngine.ts');
    const cfg = foliage();
    const plain = generateLayerInstances(cfg, 'forest', 'SEED_1');
    assert.ok(!plain.some((i) => i.objectId), 'nothing scattered by default');
    cfg.biomes.forest.mid.objects = [{ id: 'barrel', weight: 3, height: 1 }, { id: 'crate', weight: 3, height: 1 }];
    assert.equal(validateFoliageConfig(cfg).valid, true);
    const inst = generateLayerInstances(cfg, 'forest', 'SEED_1');
    const objs = inst.filter((i) => i.objectId);
    assert.ok(objs.length >= 3, `${objs.length} world objects scattered`);
    assert.ok(objs.every((i) => i.layer === 'mid' && i.kind === 'object' && (i.objectId === 'barrel' || i.objectId === 'crate')));
    assert.deepEqual(generateLayerInstances(cfg, 'forest', 'SEED_1'), inst, 'deterministic');
    // scattered objects keep out of the action zones like other tall things
    cfg.biomes.forest.ground.objects = [{ id: 'barrel', weight: 50, height: 1 }];
    const zones = (await import('../../packages/stage-studio/src/stageEngine.ts')).arenaActionZones(1);
    const ground = generateLayerInstances(cfg, 'forest', 'SEED_1', { exclusions: zones }).filter((i) => i.objectId && i.layer === 'ground');
    assert.ok(ground.length > 0);
    assert.ok(ground.every((i) => Math.abs(i.x - -5 * ((i.z + 10) / 10)) > 1), 'no barrel on the player');
    cfg.biomes.forest.mid.objects = [{ id: 'Bad Id', weight: -1 }];
    const v = validateFoliageConfig(cfg);
    assert.ok(v.issues.some((i) => i.path === 'biomes.forest.mid.objects[0].id'));
    assert.ok(v.issues.some((i) => i.path === 'biomes.forest.mid.objects[0].weight'));
  });
});
