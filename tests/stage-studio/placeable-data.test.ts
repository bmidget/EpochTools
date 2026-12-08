import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { validateTown } from '../../packages/stage-creator/src/townModel.ts';
import { placeableCompleteness, validatePlaceable } from '../../packages/stage-studio/src/placeableModel.ts';
import { PlaceableStore, formatPlaceableJson } from '../../packages/stage-studio/src/placeableStore.ts';

/**
 * Repository integrity for placeables: every item file is valid and stored canonically, production items are
 * complete, the catalogue's interaction kinds are consistent, dressing.json is valid and every town layout prop
 * points at an existing placeable and stands on a surface.
 */

const store = new PlaceableStore(process.cwd());
const catalogue = store.loadCatalogue();
const items = store.loadAll();
const refs = store.refs(items);

describe('placeables data', () => {
  it('has a consistent catalogue', () => {
    const ids = new Set<string>();
    for (const k of catalogue.interactionKinds) {
      assert.ok(!ids.has(k.id), `unique kind ${k.id}`);
      ids.add(k.id);
      assert.ok(k.label && k.description, `${k.id} is described`);
      for (const pid of Object.keys(k.params)) {
        const p = k.params[pid]!;
        assert.ok(['int', 'number', 'bool', 'text', 'string', 'enum', 'ref', 'flag'].includes(p.type), `${k.id}.${pid} type`);
        if (p.type === 'ref') assert.ok(Array.isArray(refs[p.ref as string]), `${k.id}.${pid} refers to a known list (${p.ref})`);
        if (p.type === 'enum') assert.ok(p.options && p.options.length, `${k.id}.${pid} has options`);
      }
    }
    for (const known of ['readable', 'loot', 'rest', 'perch', 'switch', 'trigger', 'obstacle', 'pushable', 'door', 'light', 'transform']) assert.ok(ids.has(known), `knows ${known}`);
    assert.ok(catalogue.contexts.some((c) => c.id === 'world' && c.enabled) && catalogue.contexts.some((c) => c.id === 'town' && c.enabled));
  });

  for (const id of store.ids()) {
    it(`placeable ${id} is valid and stored canonically`, () => {
      const raw = fs.readFileSync(store.pathFor(id), 'utf8');
      const item = JSON.parse(raw);
      assert.equal(item.id, id);
      assert.deepEqual(validatePlaceable(item, catalogue, refs).errors, []);
      assert.equal(formatPlaceableJson(item), raw, 'saved by the studio');
      if (item.status === 'production') assert.equal(placeableCompleteness(item, catalogue, refs).ready, true, 'production items are complete');
    });
  }

  it('has a valid dressing.json', () => {
    assert.deepEqual(store.validateDressing(store.loadDressing()), []);
  });

  it('town layout props point at real placeables and stand on surfaces', () => {
    const defs = store.stages.loadDefinitions();
    const townRefs = { ...store.stages.townRefs(), placeables: items.map((i) => ({ id: i.id })) };
    let props = 0;
    for (const tid of store.stages.townIds()) {
      const town = store.stages.loadTown(tid);
      const v = validateTown(town, defs, townRefs);
      assert.deepEqual(v.errors.filter((e: any) => String(e.path).startsWith('props')), [], `${tid} props`);
      assert.deepEqual(v.warnings.filter((e: any) => String(e.path).startsWith('props')), [], `${tid} props reference placeables`);
      for (const p of town['props'] || []) {
        props++;
        const it = items.find((i) => i.id === p.placeableId)!;
        assert.ok(it.contexts.includes('town'), `${tid}: ${p.placeableId} is an in-town item`);
      }
    }
    assert.ok(props > 0, 'at least one town is dressed by hand');
  });
});
