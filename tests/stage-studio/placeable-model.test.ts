import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  createPlaceable,
  normalizePlaceable,
  parseImageSlot,
  parsePlaceableImport,
  placeableArtPrompt,
  placeableArtSlots,
  placeableBatchPrompt,
  placeableCompleteness,
  placeableCutout,
  placeableDataPrompt,
  placeableDiff,
  placeableInitialState,
  placeableSlotPath,
  placeableSlugify,
  placeableStates,
  placeableUniqueId,
  placeableUnityPrompt,
  placeableUsage,
  resolvePlaceableLook,
  setPlaceableSlotSprite,
  validatePlaceable,
} from '../../packages/stage-studio/src/placeableModel.ts';
import { placeableArchetypes } from '../../packages/stage-studio/src/placeableShapes.ts';

/**
 * Placeables model: creation from archetypes, the look per epoch / state, validation against the catalogue,
 * completeness (the production gate), import parsing and the prompts handed to other agents.
 */

const catalogue = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', 'master', 'BaseCampaign', 'placeable-catalogue.json'), 'utf8'));
const refs = {
  biomes: [{ id: 'forest', name: 'Forest' }, { id: 'desert', name: 'Desert' }],
  epochs: [{ id: 'stone_age', name: 'Dawn of Obsidian' }, { id: 'fantasy', name: 'Age of Aether' }, { id: 'sci_fi', name: 'Singularity Horizon' }],
  events: [{ id: 'event_echoing_grove' }],
  cards: [{ id: 'quick_mend' }],
  items: [{ id: 'wind_bellows', name: 'Wind Bellows', keyTag: 'clear_sand' }],
  keyTags: [{ id: 'clear_sand', name: 'Wind Bellows' }, { id: 'hit_distant_switch' }],
  npcs: [{ id: 'npc_dune_tinker' }],
  stages: [{ id: 'cave_winding_descent', kind: 'cave' }],
  flags: ['night', 'oasis_sand_choked'],
  sprites: { 'Placeables/barrel_x/base': true } as Record<string, boolean>,
};

describe('placeable model', () => {
  it('creates a valid draft from every archetype', () => {
    for (const a of placeableArchetypes()) {
      const item = createPlaceable({ archetype: a.id }, refs);
      assert.equal(item.status, 'draft');
      assert.equal(item.visual.procedural.archetype, a.id);
      const v = validatePlaceable(item, catalogue, refs);
      assert.deepEqual(v.errors, [], `${a.id} validates`);
      assert.equal(!!item.footprint, a.contexts.includes('world'), `${a.id} footprint follows the world context`);
      assert.equal(!!item.sideView, a.contexts.includes('town'), `${a.id} side view follows the town context`);
      if (a.interaction) assert.ok(catalogue.interactionKinds.some((k: any) => k.id === a.interaction!.kind), `${a.id} suggests a known interaction`);
    }
  });

  it('makes ids from names and keeps them unique', () => {
    assert.equal(placeableSlugify('Iron Lamp Post!'), 'iron_lamp_post');
    assert.equal(placeableSlugify('Café  Sign'), 'cafe_sign');
    assert.equal(placeableSlugify('!!'), 'item');
    assert.equal(placeableUniqueId('crate', ['crate', 'crate_2']), 'crate_3');
    assert.equal(placeableUniqueId('Iron Lamp', {}), 'iron_lamp');
  });

  it('normalises partial imported JSON without touching what is there', () => {
    const item = normalizePlaceable({ id: 'fountain_x', name: 'Fountain', description: 'keep me', visual: { mode: 'procedural', procedural: { archetype: 'well' } }, contexts: ['town'] }, refs);
    assert.equal(item.description, 'keep me');
    assert.deepEqual(item.contexts, ['town']);
    assert.ok(item.sideView && !item.footprint);
    assert.deepEqual(item.visual.procedural.params, {});
    assert.ok(Array.isArray(item.placement.epochs) && item.placement.epochs.length === 3);
    assert.equal(item.interaction, null);
    assert.deepEqual(validatePlaceable(item, catalogue, refs).errors, []);
  });

  it('resolves the look per epoch and state (overrides, styles, sprite fallbacks)', () => {
    const item = createPlaceable({ archetype: 'lamp_post', id: 'lamp_x' }, refs);
    item.visual.procedural.palette = { main: '#101010' };
    item.visual.epochs = { sci_fi: { procedural: { params: { arms: 2 }, palette: { accent: '#FF00FF' } } }, stone_age: { procedural: { style: 'fantasy' } } };
    const fantasy = resolvePlaceableLook(item, 'fantasy', 'lit');
    assert.equal(fantasy.style, 'fantasy');
    assert.equal(fantasy.palette.main, '#101010');
    assert.equal(fantasy.params.arms, 1);
    const sci = resolvePlaceableLook(item, 'sci_fi', 'lit');
    assert.equal(sci.params.arms, 2);
    assert.equal(sci.palette.accent, '#FF00FF');
    assert.equal(sci.palette.main, '#101010', 'base overrides apply to every epoch');
    assert.equal(resolvePlaceableLook(item, 'stone_age', '').style, 'fantasy', 'forced style');
    assert.notEqual(fantasy.key, sci.key);
    // sprites
    const s = createPlaceable({ name: 'Painted chest', contexts: ['world'] }, refs);
    s.visual.sprite = 'Placeables/painted_chest/base';
    s.visual.stateSprites = { open: 'Placeables/painted_chest/open' };
    s.visual.epochs = { sci_fi: { mode: 'sprite', sprite: 'Placeables/painted_chest/sci_fi_base' } };
    assert.equal(resolvePlaceableLook(s, 'fantasy', 'open').sprite, 'Placeables/painted_chest/open');
    assert.equal(resolvePlaceableLook(s, 'fantasy', 'closed').sprite, 'Placeables/painted_chest/base');
    assert.equal(resolvePlaceableLook(s, 'sci_fi', 'closed').sprite, 'Placeables/painted_chest/sci_fi_base');
    assert.equal(resolvePlaceableLook(s, 'sci_fi', 'open').sprite, 'Placeables/painted_chest/sci_fi_base', 'epoch image wins over the base state image');
    const cut = placeableCutout(item, 'fantasy', 'lit');
    assert.equal(cut.placeableId, 'lamp_x');
    assert.ok(cut.design && cut.palette && cut.aspect > 0);
    assert.notEqual(cut.id, placeableCutout(item, 'fantasy', 'unlit').id, 'states cache separately');
  });

  it('takes states from the interaction, else from the archetype', () => {
    const chest = createPlaceable({ archetype: 'chest' }, refs);
    assert.deepEqual(placeableStates(chest, catalogue), ['closed', 'open']);
    chest.interaction.initialState = 'open';
    assert.equal(placeableInitialState(chest, catalogue), 'open');
    const barrel = createPlaceable({ archetype: 'barrel' }, refs);
    assert.deepEqual(placeableStates(barrel, catalogue), ['closed', 'open']);
    const bench = createPlaceable({ archetype: 'bench' }, refs);
    assert.deepEqual(placeableStates(bench, catalogue), []);
  });

  it('reports validation errors by path', () => {
    const item = createPlaceable({ archetype: 'crate', id: 'crate_x' }, refs);
    item.id = 'Bad Id';
    item.category = 'nope';
    item.contexts = ['world', 'building'];
    item.size.height = [2, 1];
    item.visual.procedural.palette = { main: 'red' };
    item.visual.procedural.params = { nope: 1 };
    item.placement.biomes = { forest: 1, moon: 1 };
    item.placement.epochs = ['fantasy', 'future'];
    item.placement.town.slots = ['roof_top'];
    item.interaction = { kind: 'loot', params: { tier: 9, rewardCardId: 'missing_card' }, initialState: 'ajar', trigger: { eventId: 'nope' } };
    const v = validatePlaceable(item, catalogue, refs);
    const errs = v.errors.map((e: any) => e.path);
    for (const p of ['id', 'category', 'size.height', 'visual.procedural.palette.main', 'placement.biomes.moon', 'placement.epochs[1]', 'placement.town.slots[0]', 'interaction.params.tier', 'interaction.params.rewardCardId', 'interaction.initialState', 'interaction.trigger.eventId']) {
      assert.ok(errs.includes(p), `error at ${p} (got ${errs.join(', ')})`);
    }
    const warns = v.warnings.map((e: any) => e.path);
    assert.ok(warns.includes('contexts[1]'), 'planned contexts warn');
    assert.ok(warns.includes('visual.procedural.params.nope'));
    assert.deepEqual(validatePlaceable(null, catalogue, refs).errors.map((e: any) => e.path), ['']);
  });

  it('gates production on completeness (art per listed epoch and visual state, data, interaction)', () => {
    const item = createPlaceable({ name: 'Painted chest', contexts: ['world'] }, refs);
    item.description = 'A chest painted by hand.';
    item.interaction = { kind: 'loot', params: {} };
    let c = placeableCompleteness(item, catalogue, refs);
    assert.equal(c.ready, false);
    const missing = c.checks.filter((x: any) => !x.ok && x.blocking).map((x: any) => x.id);
    assert.ok(missing.includes('data:interaction.tier'), 'loot needs a tier');
    assert.ok(missing.includes('art:fantasy:base') && missing.includes('art:fantasy:open'), 'sprite items need art per epoch and state');
    item.interaction.params.tier = 2;
    item.placement.epochs = ['fantasy'];
    item.visual.sprite = 'Placeables/barrel_x/base';
    c = placeableCompleteness(item, catalogue, refs);
    assert.deepEqual(c.missing, ['Art — open · fantasy'], 'only the open state image is missing');
    item.visual.stateSprites = { open: 'Placeables/missing/open' };
    assert.equal(placeableCompleteness(item, catalogue, refs).ready, false, 'a missing file does not count');
    refs.sprites['Placeables/missing/open'] = true;
    assert.equal(placeableCompleteness(item, catalogue, refs).ready, true);
    delete refs.sprites['Placeables/missing/open'];
    // production status turns missing pieces into errors
    item.status = 'production';
    assert.ok(validatePlaceable(item, catalogue, refs).errors.some((e: any) => /production items must be complete/.test(e.message)));
    // procedural art counts for states the archetype draws
    const chest = createPlaceable({ archetype: 'chest' }, refs);
    chest.description = 'A banded chest.';
    assert.equal(placeableCompleteness(chest, catalogue, refs).ready, true);
    assert.equal(placeableArtSlots(chest, catalogue).length, 6, 'base + open for three epochs');
    const sw = createPlaceable({ archetype: 'lever' }, refs);
    sw.description = 'A stiff floor lever.';
    assert.ok(placeableCompleteness(sw, catalogue, refs).missing.some((m: string) => /trigger/.test(m)), 'switches need a trigger');
    sw.interaction.params = { reach: 'item' };
    sw.interaction.trigger = { setsFlags: ['gate:open'] };
    assert.ok(placeableCompleteness(sw, catalogue, refs).missing.some((m: string) => /Item key tag/.test(m)), 'requiredWhen params');
    sw.interaction.params.requiredKeyTag = 'hit_distant_switch';
    assert.equal(placeableCompleteness(sw, catalogue, refs).ready, true);
    // the Unity hand-off is tracked but never blocks
    const unity = placeableCompleteness(sw, catalogue, refs).checks.find((x: any) => x.id === 'unity:handler');
    assert.ok(unity && !unity.ok && !unity.blocking);
    sw.requests = [{ id: 'r1', kind: 'unity', status: 'done', createdAt: '', missing: [] }];
    assert.equal(placeableCompleteness(sw, catalogue, refs).checks.find((x: any) => x.id === 'unity:handler').ok, true);
  });

  it('writes image slots to predictable paths', () => {
    assert.equal(placeableSlotPath('chest_x', {}), 'Placeables/chest_x/base');
    assert.equal(placeableSlotPath('chest_x', { state: 'open' }), 'Placeables/chest_x/open');
    assert.equal(placeableSlotPath('chest_x', { epoch: 'sci_fi', state: 'open' }), 'Placeables/chest_x/sci_fi_open');
    const item = createPlaceable({ archetype: 'chest', id: 'chest_x' }, refs);
    setPlaceableSlotSprite(item, { epoch: 'sci_fi' }, 'Placeables/chest_x/sci_fi_base');
    assert.equal(item.visual.mode, 'procedural', 'an epoch image keeps the base procedural');
    assert.equal(item.visual.epochs.sci_fi.mode, 'sprite');
    setPlaceableSlotSprite(item, { state: 'open' }, 'Placeables/chest_x/open');
    assert.equal(item.visual.mode, 'sprite');
    assert.deepEqual(parseImageSlot('base'), {});
    assert.deepEqual(parseImageSlot('state:open'), { state: 'open' });
    assert.deepEqual(parseImageSlot('epoch:sci_fi:state:open'), { epoch: 'sci_fi', state: 'open' });
  });

  it('parses every import shape and reports bad input', () => {
    const one = { id: 'a_item', name: 'A', visual: { mode: 'procedural', procedural: { archetype: 'crate' } } };
    assert.equal(parsePlaceableImport(JSON.stringify(one)).entries.length, 1);
    assert.equal(parsePlaceableImport('```json\n' + JSON.stringify([one, { ...one, id: 'b_item' }]) + '\n```').entries.length, 2, 'fenced lists');
    assert.equal(parsePlaceableImport({ placeables: [one] }).entries.length, 1);
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const bundle = parsePlaceableImport({ placeable: one, images: { base: png, 'epoch:sci_fi:state:open': png, bogus: png } });
    assert.deepEqual(Object.keys(bundle.entries[0].images).sort(), ['base', 'epoch:sci_fi:state:open']);
    assert.ok(bundle.errors.some((e: string) => /bogus/.test(e)));
    const multi = parsePlaceableImport({ placeables: [one], images: { a_item: { base: png } } });
    assert.deepEqual(Object.keys(multi.entries[0].images), ['base']);
    assert.ok(parsePlaceableImport('Here you go: {"placeable": ' + JSON.stringify(one) + '} enjoy').entries.length === 1, 'JSON inside prose');
    assert.ok(parsePlaceableImport('not json').errors.length);
    assert.ok(parsePlaceableImport({ hello: 1 }).errors.length);
    assert.ok(parsePlaceableImport({ placeable: one, images: { base: 'http://x' } }).errors.some((e: string) => /data:image/.test(e)));
  });

  it('diffs items and tracks usage', () => {
    const a = createPlaceable({ archetype: 'crate', id: 'crate_x' }, refs);
    const b = JSON.parse(JSON.stringify(a));
    b.name = 'Other';
    b.visual.procedural.params.stack = 2;
    assert.deepEqual(placeableDiff(a, b), ['name', 'visual.procedural.params']);
    const usage = placeableUsage([{ id: 't1', props: [{ placeableId: 'crate_x' }, { placeableId: 'crate_x' }] }, { id: 't2' }], { biomes: { forest: { wild: { entries: [{ id: 'crate_x', weight: 1 }] } } } });
    assert.deepEqual(usage, { crate_x: ['town:t1', 'dressing:forest/wild'] });
  });

  it('builds prompts with everything the other agent needs', () => {
    const chest = createPlaceable({ archetype: 'chest', id: 'cache_x', name: 'Hidden Cache' }, refs);
    chest.description = 'A banded chest tucked away off the path.';
    chest.placement.epochs = ['fantasy'];
    const art = placeableArtPrompt(chest, catalogue, refs, { slots: [{ epoch: 'fantasy', state: 'open' }], single: true, hasReference: true });
    assert.match(art, /Hidden Cache/);
    assert.match(art, /cardboard papercraft/);
    assert.match(art, /Placeables\/cache_x\/fantasy_open\.png/);
    assert.match(art, /closed → open/);
    assert.match(art, /procedural mock-up/);
    assert.match(art, /#[0-9A-F]{6}/i, 'palette colours');
    assert.match(art, /transparent background/);
    const all = placeableArtPrompt(chest, catalogue, refs);
    assert.match(all, /fantasy_open\.png|base\.png|fantasy_base\.png/, 'falls back to the art slots');
    const data = placeableDataPrompt(chest, catalogue, refs, { notes: 'make it spooky' });
    assert.match(data, /"placeable"/);
    assert.match(data, /cache_x/);
    assert.match(data, /clear_sand/, 'key tags');
    assert.match(data, /make it spooky/);
    assert.match(data, /INTERACTION KINDS/);
    assert.doesNotMatch(data, /"requests"/, 'request log is not sent');
    const unity = placeableUnityPrompt(chest, catalogue, refs);
    assert.match(unity, /Loot container/);
    assert.match(unity, /open_chest/);
    assert.match(unity, /treasure_chest/);
    assert.match(unity, /STAGE_AGENT_INSTRUCTIONS/);
    const batch = placeableBatchPrompt({ target: { kind: 'town', id: 'sun_dune_oasis', name: 'Sun-Dune Oasis', biomeId: 'desert', summary: 'A town.', lore: ['Trig built the fountain.'], details: ['Buildings: inn'] }, existing: [{ id: 'cache_x' }] }, catalogue, refs, { count: 4, epoch: 'fantasy' });
    assert.match(batch, /Design 4 new placeables/);
    assert.match(batch, /Sun-Dune Oasis/);
    assert.match(batch, /Trig built the fountain/);
    assert.match(batch, /market_stall/, 'town archetypes listed');
    assert.doesNotMatch(batch, /- campfire \[world\]/, 'world-only archetypes left out of town briefs');
    assert.match(batch, /Do not reuse these ids: cache_x/);
  });
});
