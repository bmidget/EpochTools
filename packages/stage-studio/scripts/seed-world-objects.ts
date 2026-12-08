/**
 * Seeds data/master/BaseCampaign/world-objects.json with the first library of world objects
 * (WORLD_OBJECTS_PLAN.md §8): the generic tiers and the monument pack, all procedural drafts.
 * Existing ids are kept as they are (hand edits win); pass --force to rewrite them.
 *
 *   node packages/stage-studio/scripts/seed-world-objects.ts [--force]
 */
import fs from 'node:fs';
import path from 'node:path';
import { formatWorldObjectsJson } from '../src/worldObjectStore.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

const root = process.cwd();
const file = path.join(root, 'data', 'master', 'BaseCampaign', 'world-objects.json');
const force = process.argv.includes('--force');

function proc(generator: string, params: Record<string, unknown> = {}): any {
  return { type: 'procedural', generator, params };
}
function swap(label: string, generator: string, params: Record<string, unknown> = {}, palette?: Record<string, string>): any {
  const v: any = { mode: 'swap', label, source: proc(generator, params) };
  if (palette) v.palette = palette;
  return v;
}
function look(label?: string): any {
  return label ? { mode: 'look', label } : { mode: 'look' };
}
function link(catalogue: string, key: string, isDefault = true): any {
  return { catalogue, key, default: isDefault };
}

const objects: any[] = [
  // ---------------------------------------------------------------- Tier 1: the core outdoor kit
  {
    id: 'crate', label: 'Crate', category: 'container', scope: 'generic', status: 'draft',
    description: 'A chunky plank crate with a braced frame — harbor cargo, camp supplies, a pushable puzzle block.',
    links: [link('overlay', 'crate'), link('prefabs', 'crate')], size: { w: 1, d: 1, h: 1 }, biomes: ['*'],
    source: proc('crate', { style: 'planks', material: 'wood' }),
    epochs: { stone_age: swap('Wicker basket', 'crate', { style: 'basket', material: 'wicker' }), fantasy: look('Wooden crate'), sci_fi: swap('Cargo pod', 'crate', { style: 'cargo', material: 'metal' }, { accent: '#F2C94C' }) },
  },
  {
    id: 'barrel', label: 'Barrel', category: 'container', scope: 'generic', status: 'draft',
    description: 'A hooped barrel.',
    links: [link('overlay', 'barrel')], size: { w: 1, d: 1, h: 1 }, biomes: ['*'],
    source: proc('barrel', { style: 'barrel', material: 'wood' }),
    epochs: { stone_age: swap('Clay urn', 'barrel', { style: 'urn', material: 'clay', bulge: 0.2 }), fantasy: look('Barrel'), sci_fi: swap('Fuel drum', 'barrel', { style: 'drum', material: 'metal' }, { main: '#5E7F9A', accent: '#F2C94C' }) },
  },
  {
    id: 'fence', label: 'Fence', category: 'fence', scope: 'generic', status: 'draft',
    description: 'One brick of fence: posts and rails.',
    links: [link('overlay', 'fence')], size: { w: 1, d: 0.3, h: 0.9 }, biomes: ['*'],
    source: proc('fence', { style: 'rail', material: 'wood', posts: 2, rails: 2 }),
    epochs: { stone_age: swap('Stick fence', 'fence', { style: 'stick', material: 'log', posts: 3 }), fantasy: look('Rail fence'), sci_fi: swap('Laser rail', 'fence', { style: 'laser', material: 'metal', posts: 2, rails: 2 }) },
  },
  {
    id: 'treasure_chest', label: 'Treasure chest', category: 'container', scope: 'generic', status: 'draft',
    description: 'A banded chest with a rounded lid; opens to show the loot.',
    links: [link('objects', 'chest'), link('prefabs', 'chest'), link('hotspotTypes', 'loot')], size: { w: 1, d: 1, h: 1 }, biomes: ['*'],
    source: proc('chest', { style: 'chest', material: 'darkwood', bands: 2 }),
    states: [{ id: 'closed', label: 'Closed' }, { id: 'open', label: 'Open', params: { open: 1 } }],
    epochs: { stone_age: swap('Log coffer', 'chest', { style: 'coffer', material: 'log', bands: 2 }), fantasy: look('Treasure chest'), sci_fi: swap('Lockbox', 'chest', { style: 'lockbox', material: 'metal', bands: 0 }) },
  },
  {
    id: 'campfire', label: 'Campfire', category: 'light', scope: 'generic', status: 'draft',
    description: 'Where travellers rest: logs, a ring of stones and a crackling flame (rest points).',
    links: [link('objects', 'campfire'), link('hotspotTypes', 'safe_rest')], size: { w: 1, d: 1, h: 1 }, biomes: ['*'],
    source: proc('campfire', { style: 'campfire', material: 'log' }),
    states: [{ id: 'lit', label: 'Lit' }, { id: 'out', label: 'Out', params: { lit: 0 } }],
    motion: { flicker: 1 },
    epochs: { stone_age: swap('Fire pit', 'campfire', { style: 'pit', material: 'log' }), fantasy: look('Campfire & cookpot'), sci_fi: swap('Heat beacon', 'campfire', { style: 'beacon', material: 'metal' }) },
  },
  {
    id: 'signpost', label: 'Signpost', category: 'marker', scope: 'generic', status: 'draft',
    description: 'Points the way out of a stage (entrances that lead somewhere).',
    links: [link('objects', 'signpost')], size: { w: 1, d: 0.4, h: 2 }, biomes: ['*'],
    source: proc('signpost', { style: 'post', material: 'wood', arrows: 2 }),
    epochs: { stone_age: swap('Ochre-arrow cairn', 'signpost', { style: 'cairn', material: 'stone' }), fantasy: look('Wooden signpost'), sci_fi: swap('Holo-sign', 'signpost', { style: 'holo', material: 'metal', arrows: 2 }) },
  },
  {
    id: 'lantern_post', label: 'Lantern post', category: 'light', scope: 'generic', status: 'draft',
    description: 'A post with a hanging lantern; lights up at night.',
    links: [link('objects', 'lantern_post')], size: { w: 1, d: 0.4, h: 3 }, biomes: ['*'],
    source: proc('lantern', { style: 'lantern', material: 'iron' }),
    states: [{ id: 'lit', label: 'Lit' }, { id: 'unlit', label: 'Unlit', params: { lit: 0 } }],
    motion: { flicker: 0.3 },
    epochs: { stone_age: swap('Torch', 'lantern', { style: 'torch', material: 'log' }), fantasy: look('Lantern post'), sci_fi: swap('Glow-lamp', 'lantern', { style: 'glowlamp', material: 'metal' }) },
  },
  {
    id: 'big_rock', label: 'Big rock', category: 'clutter', scope: 'generic', status: 'draft',
    links: [link('objects', 'big_rock'), link('prefabs', 'boulder')], size: { w: 2, d: 2, h: 2 }, biomes: ['*'],
    source: proc('stone', { shape: 'boulder', material: 'stone', taper: 0 }),
  },
  {
    id: 'fallen_log', label: 'Fallen log', category: 'clutter', scope: 'generic', status: 'draft',
    links: [link('objects', 'fallen_log')], size: { w: 3, d: 1, h: 1 }, biomes: ['forest', 'tundra', 'fire_mountain'],
    source: proc('log', { style: 'log', material: 'log', branches: 2, moss: 0.3 }),
  },
  {
    id: 'ruin_wall', label: 'Ruin wall', category: 'structure', scope: 'generic', status: 'draft',
    links: [link('objects', 'ruin_wall')], size: { w: 4, d: 1, h: 2 }, biomes: ['*'],
    source: proc('ruin', { style: 'blocks', material: 'stone' }),
    epochs: { stone_age: swap('Barrow stones', 'ruin', { style: 'barrow', material: 'mossystone', moss: 0.5 }), fantasy: look('Ruined wall'), sci_fi: swap('Collapsed bulkhead', 'ruin', { style: 'bulkhead', material: 'metal', moss: 0 }, { accent: '#F2C94C' }) },
  },
  {
    id: 'tent', label: 'Tent', category: 'structure', scope: 'generic', status: 'draft',
    links: [link('objects', 'tent')], size: { w: 2, d: 2, h: 2 }, biomes: ['*'],
    source: proc('tent', { style: 'canvas', material: 'canvas' }),
    epochs: { stone_age: swap('Hide lean-to', 'tent', { style: 'leanto', material: 'hide' }), fantasy: look('Canvas tent'), sci_fi: swap('Pop-up shelter', 'tent', { style: 'pod', material: 'metal', open: 1 }) },
  },
  {
    id: 'well', label: 'Well', category: 'structure', scope: 'generic', status: 'draft',
    links: [link('objects', 'well')], size: { w: 1, d: 1, h: 2.2 }, biomes: ['*'],
    source: proc('well', { style: 'stone', material: 'stone' }),
    epochs: { stone_age: swap('Stone ring', 'well', { style: 'stone', material: 'mossystone', roof: false, bucket: false }), fantasy: look('Well & winch'), sci_fi: swap('Pump head', 'well', { style: 'pump', material: 'metal' }) },
  },
  // ---------------------------------------------------------------- Tier 2: cave clutter & ground detail
  { id: 'stalagmite', label: 'Stalagmites', category: 'clutter', scope: 'generic', status: 'draft', links: [link('overlay', 'stalagmite')], size: { w: 1, d: 1, h: 1.6 }, biomes: ['*'], source: proc('cluster', { style: 'stalagmites', material: 'stone', count: 3, glow: 0 }) },
  { id: 'crystals', label: 'Crystals', category: 'clutter', scope: 'generic', status: 'draft', links: [link('overlay', 'crystals')], size: { w: 1, d: 1, h: 1.2 }, biomes: ['*'], source: proc('cluster', { style: 'crystals', material: 'crystal', count: 5, glow: 0.6 }), emission: { color: '#C9B6FF', amount: 0.6 } },
  { id: 'glow_mushrooms', label: 'Glow mushrooms', category: 'clutter', scope: 'generic', status: 'draft', links: [link('overlay', 'mushrooms')], size: { w: 1, d: 1, h: 0.5 }, biomes: ['*'], source: proc('cluster', { style: 'mushrooms', material: 'crystal', count: 4, glow: 0.8 }), palette: { main: '#5FB8A6', light: '#EAF4EC', glow: '#5FF0D0' }, emission: { color: '#5FF0D0', amount: 0.6 } },
  { id: 'rubble', label: 'Rubble', category: 'clutter', scope: 'generic', status: 'draft', links: [link('overlay', 'rubble')], size: { w: 1, d: 1, h: 0.3 }, biomes: ['*'], source: proc('cluster', { style: 'rubble', material: 'stone', count: 5, glow: 0 }) },
  { id: 'stool', label: 'Stool', category: 'furniture', scope: 'generic', status: 'draft', links: [link('overlay', 'stool')], size: { w: 1, d: 1, h: 0.5 }, biomes: ['*'], source: proc('furniture', { kind: 'stool', material: 'wood' }) },
  { id: 'candles', label: 'Candles', category: 'light', scope: 'generic', status: 'draft', links: [link('overlay', 'candles')], size: { w: 1, d: 1, h: 0.4 }, biomes: ['*'], source: proc('lantern', { style: 'candles', material: 'iron' }), motion: { flicker: 0.6 } },
  {
    id: 'gravestone', label: 'Gravestone', category: 'marker', scope: 'generic', status: 'draft',
    links: [link('objects', 'gravestone')], size: { w: 1, d: 0.4, h: 1 }, biomes: ['*'],
    source: proc('stone', { shape: 'headstone', material: 'stone', carve: 'cross', moss: 0.2, taper: 0 }),
    epochs: { stone_age: swap('Barrow stone', 'stone', { shape: 'menhir', material: 'mossystone', carve: 'spirals', moss: 0.5 }), fantasy: look('Headstone'), sci_fi: swap('Memorial plate', 'stone', { shape: 'slab', material: 'metal', carve: 'panel', glow: 0.3, taper: 0 }) },
  },
  // ---------------------------------------------------------------- Tier 3: interiors
  ...([
    ['bed', 'Bed', { w: 1, d: 2, h: 1 }, { kind: 'bed' }],
    ['pillar', 'Pillar', { w: 1, d: 1, h: 6 }, { kind: 'pillar', material: 'stone' }],
    ['table', 'Table', { w: 1, d: 1, h: 1 }, { kind: 'table', glow: 0 }],
    ['long_table', 'Long table', { w: 4, d: 1, h: 1 }, { kind: 'long_table', glow: 0.6 }],
    ['wardrobe', 'Wardrobe', { w: 1, d: 1, h: 3 }, { kind: 'wardrobe', material: 'darkwood' }],
    ['bookshelf', 'Bookshelf', { w: 2, d: 1, h: 3 }, { kind: 'bookshelf', material: 'darkwood' }],
    ['altar', 'Altar', { w: 2, d: 1, h: 1 }, { kind: 'altar', material: 'stone', accentMaterial: 'paint_blue' }],
    ['fireplace', 'Fireplace', { w: 2, d: 1, h: 3 }, { kind: 'fireplace', material: 'stone', glow: 0.9 }],
    ['throne', 'Throne', { w: 1, d: 1, h: 2 }, { kind: 'throne', material: 'darkwood', accentMaterial: 'paint_red' }],
    ['bar_counter', 'Bar counter', { w: 4, d: 1, h: 1 }, { kind: 'counter', material: 'darkwood' }],
    ['kitchen_range', 'Kitchen range', { w: 2, d: 1, h: 2 }, { kind: 'kitchen_range', material: 'iron', glow: 0.7 }],
    ['reception_desk', 'Reception desk', { w: 3, d: 1, h: 1 }, { kind: 'desk', material: 'wood', glow: 0.5 }],
  ] as Array<[string, string, any, any]>).map(([key, label, size, params]) => ({
    id: key, label, category: 'furniture', scope: 'generic', status: 'draft', links: [link('objects', key)], size, biomes: ['*'],
    source: proc('furniture', Object.assign({ material: 'wood' }, params)),
    ...(params.glow > 0 ? { motion: { flicker: 0.5 } } : {}),
  })),
  // ---------------------------------------------------------------- Tier 4: structures
  { id: 'house', label: 'House', category: 'structure', scope: 'generic', status: 'draft', links: [link('objects', 'house')], size: { w: 3, d: 3, h: 4 }, biomes: ['*'],
    source: proc('house', { style: 'cottage', material: 'planks', boarded: false }), palette: { accent: '#C8553D' },
    epochs: { stone_age: swap('Longhouse', 'house', { style: 'longhouse', material: 'log', chimney: false }), fantasy: look('Cottage'), sci_fi: swap('Prefab homestead', 'house', { style: 'homestead', material: 'metal' }) } },
  { id: 'warehouse', label: 'Warehouse', category: 'structure', scope: 'generic', status: 'draft', links: [link('objects', 'warehouse')], size: { w: 4, d: 3, h: 4 }, biomes: ['*'],
    source: proc('house', { style: 'cottage', material: 'darkwood', boarded: false, chimney: false }), palette: { main: '#A77B52', accent: '#6E4A2E' } },
  { id: 'hut', label: 'Hut', category: 'structure', scope: 'generic', status: 'draft', links: [link('objects', 'hut')], size: { w: 2, d: 2, h: 3 }, biomes: ['*'], source: proc('house', { style: 'longhouse', material: 'log', chimney: false }) },
  { id: 'tower', label: 'Tower', category: 'structure', scope: 'generic', status: 'draft', links: [link('objects', 'tower')], size: { w: 2, d: 2, h: 8 }, biomes: ['*'], source: proc('tower', { style: 'tower', material: 'stone' }), palette: { accent: '#4F7CAC' } },
  { id: 'lighthouse', label: 'Lighthouse', category: 'structure', scope: 'generic', status: 'draft', links: [link('objects', 'lighthouse')], size: { w: 2, d: 2, h: 10 }, biomes: ['*'],
    source: proc('tower', { style: 'lighthouse', material: 'stone', stripes: 3, glow: 0.9 }), palette: { accent: '#C8553D', light: '#F4EFE6' }, emission: { color: '#FFE9A0', amount: 1 } },
  { id: 'dock_crane', label: 'Dock crane', category: 'structure', scope: 'generic', status: 'draft', links: [link('objects', 'dock_crane')], size: { w: 1, d: 1, h: 5 }, biomes: ['*'], source: proc('tower', { style: 'crane', material: 'wood' }) },
  { id: 'statue', label: 'Statue', category: 'landmark', scope: 'generic', status: 'draft', links: [link('objects', 'statue')], size: { w: 1, d: 1, h: 3 }, biomes: ['*'], source: proc('statue', { style: 'hero', material: 'stone' }),
    epochs: { stone_age: swap('Carved idol', 'statue', { style: 'idol', material: 'sandstone' }), fantasy: look('Hero statue'), sci_fi: swap('Android memorial', 'statue', { style: 'android', material: 'metal', glow: 0.5 }) } },
  // town buildings (2D side-view town layouts: the catalogue's townBuildings)
  ...([
    ['tavern', 'Tavern', { w: 7, d: 4, h: 5 }, { floors: 2, windows: 3, doors: 'double', sign: true }, { main: '#E2C9A0', accent: '#8A5A44' }],
    ['inn', 'Inn', { w: 6, d: 4, h: 6 }, { floors: 2, windows: 3, sign: true }, { main: '#EADCC0', accent: '#4F7CAC' }],
    ['smithy', 'Smithy', { w: 6, d: 4, h: 4 }, { material: 'stone', windows: 2, doors: 'double', sign: true }, { accent: '#55504A' }],
    ['shop', 'Shop', { w: 5, d: 3, h: 4 }, { windows: 2, awning: true, sign: true }, { main: '#F0DDB8', accent: '#C8553D' }],
    ['house', 'Town house', { w: 4, d: 3, h: 4 }, { windows: 2 }, { main: '#DCE7D0', accent: '#5B8C5A' }],
    ['chapel', 'Chapel', { w: 5, d: 3, h: 7 }, { material: 'stone', windows: 2, doors: 'double', steeple: true, chimney: false }, { main: '#E6DFD2', accent: '#5B6C8F' }],
    ['stable', 'Stable', { w: 6, d: 4, h: 3 }, { windows: 1, doors: 'barn', chimney: false }, { main: '#B08D57', accent: '#8A5A44' }],
    ['workshop', 'Workshop', { w: 5, d: 3, h: 4 }, { windows: 2, doors: 'double', sign: true }, { main: '#D6C2A0', accent: '#8F7A5C' }],
  ] as Array<[string, string, any, any, any]>).map(([key, label, size, params, palette]) => ({
    id: 'town_' + key, label, category: 'structure', scope: 'generic', status: 'draft',
    description: label + ' for the 2D side-view town layouts.',
    links: [link('townBuildings', key)], size, biomes: ['*'],
    source: proc('house', Object.assign({ style: 'cottage', material: 'planks', boarded: false }, params)), palette,
    epochs: {
      stone_age: swap('Hide & timber ' + label.toLowerCase(), 'house', { style: 'longhouse', material: 'log', chimney: false }),
      fantasy: look(label),
      sci_fi: swap('Prefab ' + label.toLowerCase(), 'house', { style: 'homestead', material: 'metal' }),
    },
  })),
  { id: 'town_watchtower', label: 'Watchtower', category: 'structure', scope: 'generic', status: 'draft', description: 'Watchtower for the 2D side-view town layouts.',
    links: [link('townBuildings', 'watchtower')], size: { w: 3, d: 3, h: 9 }, biomes: ['*'], source: proc('tower', { style: 'watchtower', material: 'wood' }), palette: { accent: '#8A5A44' },
    epochs: { stone_age: look('Lookout platform'), fantasy: look('Watchtower'), sci_fi: swap('Sensor mast', 'tower', { style: 'lighthouse', material: 'metal', stripes: 2 }, { light: '#C8D0D9', accent: '#3EF2FF' }) } },
  { id: 'town_market_stall', label: 'Market stall', category: 'structure', scope: 'generic', status: 'draft', description: 'A counter under a striped awning, for the town layouts.',
    links: [link('townBuildings', 'market_stall')], size: { w: 3, d: 2, h: 3 }, biomes: ['*'], source: proc('tent', { style: 'stall', material: 'canvas' }), palette: { accent: '#D9A441' } },
  { id: 'town_castle_gate', label: 'Castle gate', category: 'structure', scope: 'generic', status: 'draft', description: 'The castle gate of the town layouts (its door leads into the castle interior).',
    links: [link('townBuildings', 'castle_gate')], size: { w: 8, d: 2, h: 8 }, biomes: ['*'], source: proc('mechanism', { kind: 'gate', material: 'stone' }),
    states: [{ id: 'closed', label: 'Closed' }, { id: 'open', label: 'Open', params: { on: 1 } }] },
  // ---------------------------------------------------------------- Tier 5: puzzle mechanisms (art with states; behaviour stays in Puzzle Creator)
  ...([
    ['lever', 'Lever', { w: 1, d: 1, h: 1 }, 'up', 'down', 'stone'],
    ['pressure_plate', 'Pressure plate', { w: 1, d: 1, h: 0.2 }, 'up', 'pressed', 'stone'],
    ['wall_switch', 'Out-of-reach switch', { w: 1, d: 0.4, h: 2 }, 'off', 'on', 'stone'],
    ['gate', 'Gate', { w: 2, d: 1, h: 2.5 }, 'closed', 'open', 'stone'],
    ['doorway', 'Doorway', { w: 2, d: 1, h: 2.5 }, 'closed', 'open', 'stone'],
    ['mirror', 'Mirror', { w: 1, d: 1, h: 1.6 }, 'default', null, 'brass'],
    ['beam_emitter', 'Beam emitter', { w: 1, d: 1, h: 1.2 }, 'off', 'on', 'stone'],
    ['light_crystal', 'Light switch crystal', { w: 1, d: 1, h: 1.5 }, 'off', 'on', 'stone'],
    ['lift', 'Clockwork lift', { w: 2, d: 2, h: 3 }, 'down', 'up', 'wood'],
    ['ladder', 'Ladder', { w: 1, d: 0.4, h: 3 }, 'default', null, 'wood'],
  ] as Array<[string, string, any, string, string | null, string]>).map(([key, label, size, a, b, material]) => ({
    id: key, label, category: 'mechanism', scope: 'puzzle', status: 'draft', links: [link('prefabs', key)].concat(key === 'ladder' ? [link('connectorTypes', 'ladder')] : []), size, biomes: ['*'],
    source: proc('mechanism', { kind: key, material }),
    ...(b ? { states: [{ id: a, label: a[0]!.toUpperCase() + a.slice(1) }, { id: b, label: b[0]!.toUpperCase() + b.slice(1), params: key === 'lift' ? { raise: 1 } : { on: 1 } }] } : {}),
  })),
  { id: 'vine_curtain', label: 'Vine curtain', category: 'mechanism', scope: 'puzzle', status: 'draft', links: [link('prefabs', 'vines')], size: { w: 2, d: 0.3, h: 3 }, biomes: ['*'],
    source: proc('cluster', { style: 'reeds', material: 'leaf', count: 8, glow: 0 }), motion: { sway: 0.8 } },
  // ---------------------------------------------------------------- connectors
  { id: 'rope_bridge', label: 'Rope bridge', category: 'structure', scope: 'generic', status: 'draft', links: [link('connectorTypes', 'rope_bridge')], size: { w: 6, d: 1, h: 1.2 }, biomes: ['*'],
    source: proc('bridge', { style: 'timber', material: 'planks', planks: 16, sag: 0.35 }), motion: { sway: 0.3 } },
  { id: 'plank_bridge', label: 'Plank bridge', category: 'structure', scope: 'generic', status: 'draft', links: [link('connectorTypes', 'bridge')], size: { w: 5, d: 1, h: 1 }, biomes: ['*'],
    source: proc('bridge', { style: 'timber', material: 'planks', planks: 14, sag: 0.05 }) },

  // ---------------------------------------------------------------- Monument pack
  {
    id: 'sunlit_runestone', label: 'Erana’s Runestone', category: 'landmark', scope: 'monument', status: 'draft',
    description: 'The mossy runestone of the Sunlit Glade: resting beside it restores HP and scrubs Corruption.',
    links: [link('specialObjects', 'sunlit_runestone')], monument: { monumentId: 'sunlit_glade', role: 'hero', scenarioIds: ['glade_quiet_sanctuary'] },
    size: { w: 2, d: 2, h: 3 }, biomes: ['forest'],
    source: proc('stone', { shape: 'slab', material: 'mossystone', carve: 'runes', glow: 0.8, moss: 0.35, taper: 0.18 }),
    palette: { glow: '#F2DC88' }, emission: { color: '#F2DC88', amount: 0.8 },
    epochs: {
      stone_age: swap('Mossy megalith', 'stone', { shape: 'menhir', material: 'mossystone', carve: 'spirals', glow: 0, moss: 0.8, taper: 0.35 }, { accent: '#E8D58A' }),
      fantasy: look('Runestone shrine'),
      sci_fi: swap('Overgrown relay', 'stone', { shape: 'obelisk', material: 'metal', carve: 'panel', glow: 0.85, moss: 0, ivy: true, taper: 0.3 }, { glow: '#8CE8D8' }),
    },
  },
  {
    id: 'glade_dig_spot', label: 'Sparkling dig-spot', category: 'marker', scope: 'monument', status: 'draft',
    description: 'A mound where a brass relic glints through the paper wildflowers.',
    links: [link('specialObjects', 'glade_dig_spot')], monument: { monumentId: 'sunlit_glade', role: 'support', scenarioIds: ['glade_sparkling_dig'] },
    size: { w: 1, d: 1, h: 0.5 }, biomes: ['forest'],
    source: proc('digspot', { style: 'brass', material: 'earth' }),
    states: [{ id: 'glinting', label: 'Glinting' }, { id: 'hidden', label: 'Buried, faint', params: { glint: 0.15 } }, { id: 'dug', label: 'Dug up', params: { dug: 1 }, when: { flags: ['sunlit_glade:dug_relic'] } }],
    motion: { flicker: 0.8 },
    epochs: { stone_age: swap('Buried flint', 'digspot', { style: 'flint', material: 'earth' }), fantasy: look('Brass glint'), sci_fi: swap('Beacon ping', 'digspot', { style: 'ping', material: 'earth' }) },
  },
  {
    id: 'elder_bough', label: 'The Elder Bough', category: 'landmark', scope: 'monument', status: 'draft',
    description: 'The colossal talking tree: hinged cardboard brows, a clacking jaw and fluttering paper leaves.',
    links: [link('specialObjects', 'big_talking_tree')], monument: { monumentId: 'elder_bough', role: 'hero', scenarioIds: ['elder_wake_bellows', 'elder_riddle_utility', 'elder_cataclysm_grumble'] },
    size: { w: 5, d: 5, h: 10 }, biomes: ['forest'],
    source: proc('bigtree', { style: 'elder', material: 'leaf' }),
    states: [{ id: 'slumbering', label: 'Slumbering' }, { id: 'awake', label: 'Awake', params: { awake: 1 }, when: { flags: ['elder_bough:awakened'] } }, { id: 'talking', label: 'Talking', params: { awake: 1, talking: 1 } }],
    motion: { sway: 0.3 },
    epochs: {
      stone_age: swap('Totem great tree', 'bigtree', { style: 'totem', material: 'leaf' }, { accent: '#D9B372' }),
      fantasy: look('Talking elder tree'),
      sci_fi: swap('Bio-spire archive', 'bigtree', { style: 'biospire', material: 'leaf', glow: 0.6 }, { main: '#4F9A86', glow: '#8FE3D0', trim: '#55606A' }),
    },
  },
  {
    id: 'thunderfall_falls', label: 'The Great Falls', category: 'landmark', scope: 'monument', status: 'draft',
    description: 'The giant waterfall of Thunderfall Basin: pleated ribbons of water thundering into the pool.',
    links: [link('specialObjects', 'thunderfall_falls')], monument: { monumentId: 'thunderfall_basin', role: 'hero', scenarioIds: ['basin_night_fairies', 'basin_guardian_clash'] },
    size: { w: 6, d: 2, h: 8 }, biomes: ['tundra'],
    source: proc('waterfall', { style: 'enchanted', material: 'stone', sheets: 28, erratic: 0.75, stopMotion: 12, mist: 0.7, glow: 0.5 }),
    palette: { glow: '#FFF3B0' },
    epochs: {
      stone_age: swap('Glacial cascade', 'waterfall', { style: 'glacial', material: 'ice', sheets: 22, erratic: 0.9, stopMotion: 10, mist: 0.8, glow: 0 }),
      fantasy: look('Enchanted falls'),
      sci_fi: swap('Hydro spillway', 'waterfall', { style: 'spillway', material: 'metal', sheets: 34, erratic: 0.35, stopMotion: 15, speed: 1.4, mist: 0.4, glow: 0.5 }),
    },
  },
  {
    id: 'thunderfall_alcove', label: 'Hidden alcove', category: 'landmark', scope: 'monument', status: 'draft',
    description: 'The dry smugglers’ alcove behind the falls where the hermit trades.',
    links: [link('specialObjects', 'thunderfall_alcove')], monument: { monumentId: 'thunderfall_basin', role: 'support', scenarioIds: ['basin_hidden_hermit'] },
    size: { w: 3, d: 1, h: 3 }, biomes: ['tundra'],
    source: proc('alcove', { style: 'smuggler', material: 'stone', glow: 0.6 }),
    states: [{ id: 'hidden', label: 'Behind the water', params: { revealed: 0 } }, { id: 'revealed', label: 'Revealed', params: { revealed: 1 }, when: { flags: ['thunderfall_basin:discovered'] } }],
    epochs: { stone_age: swap('Rock shelf', 'alcove', { style: 'shelf', material: 'ice' }), fantasy: look('Smugglers’ alcove'), sci_fi: swap('Turbine intake', 'alcove', { style: 'intake', material: 'metal' }, { accent: '#F2C94C' }) },
  },
  {
    id: 'windgap_rope_bridge', label: 'Windgap rope bridge', category: 'structure', scope: 'monument', status: 'draft',
    description: 'The swaying bridge over the misty gorge (skin for the rope_bridge connector at Windgap Crossing).',
    links: [link('connectorTypes', 'rope_bridge', false)], monument: { monumentId: 'windgap_crossing', role: 'hero', scenarioIds: ['windgap_flushing_birds', 'windgap_lone_traveler'] },
    size: { w: 11, d: 1, h: 1.4 }, biomes: ['desert'],
    source: proc('bridge', { style: 'timber', material: 'planks', planks: 26, sag: 0.5 }), motion: { sway: 0.5 },
    epochs: { stone_age: swap('Sinew & cedar bridge', 'bridge', { style: 'sinew', material: 'log', planks: 22, sag: 0.6 }), fantasy: look('Timber rope bridge'), sci_fi: swap('Cable catwalk', 'bridge', { style: 'cable', material: 'metal', planks: 20, sag: 0.3 }) },
  },
  {
    id: 'windgap_ribbon_post', label: 'Ribbon post', category: 'marker', scope: 'monument', status: 'draft',
    description: 'Prayer ribbons tied to the bridge posts whip across the chasm.',
    links: [link('specialObjects', 'windgap_ribbon_post')], monument: { monumentId: 'windgap_crossing', role: 'support', scenarioIds: ['windgap_wind_ribbons'] },
    size: { w: 1, d: 1, h: 3 }, biomes: ['desert'],
    source: proc('ribbons', { style: 'prayer', material: 'wood', count: 5 }), motion: { sway: 1 },
    epochs: { stone_age: swap('Sinew stake', 'ribbons', { style: 'sinew', material: 'log', count: 3 }), fantasy: look('Prayer-ribbon post'), sci_fi: swap('Cable stanchion', 'ribbons', { style: 'cable', material: 'metal', count: 3 }) },
  },
  {
    id: 'crooked_scarecrow', label: 'Crooked scarecrow', category: 'landmark', scope: 'monument', status: 'draft',
    description: 'A cardboard scarecrow leaning among the gnarled apple rows, trading riddles for fallen fruit.',
    links: [link('specialObjects', 'crooked_scarecrow')], monument: { monumentId: 'strawland_orchard', role: 'hero', scenarioIds: ['orchard_crooked_scarecrow'] },
    size: { w: 1, d: 1, h: 3 }, biomes: ['fire_mountain'],
    source: proc('scarecrow', { style: 'scarecrow', material: 'cloth', lean: 0.2 }), palette: { main: '#8E5B7A' },
    states: [{ id: 'day', label: 'Day' }, { id: 'night', label: 'Night', params: { glow: 0.7 }, when: { flags: ['orchard:night'] } }],
    motion: { sway: 0.4 },
    epochs: { stone_age: swap('Straw effigy', 'scarecrow', { style: 'effigy', material: 'straw', lean: 0.1 }), fantasy: look('Crooked scarecrow'), sci_fi: swap('Scare-drone', 'scarecrow', { style: 'drone', material: 'metal', lean: 0.05 }, { glow: '#E0A86E' }) },
  },
  {
    id: 'orchard_farmhouse', label: 'Weathered farmhouse', category: 'structure', scope: 'monument', status: 'draft',
    description: 'Boarded up by day; after sundown the candle burns and the door opens.',
    links: [link('specialObjects', 'orchard_farmhouse')], monument: { monumentId: 'strawland_orchard', role: 'support', scenarioIds: ['orchard_weeping_ghost'] },
    size: { w: 4, d: 3, h: 4 }, biomes: ['fire_mountain'],
    source: proc('house', { style: 'farmhouse', material: 'planks', wear: 0.6 }), palette: { main: '#A8937E', accent: '#7B6570' },
    states: [{ id: 'day', label: 'Day (boarded)' }, { id: 'night', label: 'Night (candle lit, door open)', params: { night: 1 }, when: { flags: ['orchard:night'] } }],
    epochs: { stone_age: swap('Collapsed longhouse', 'house', { style: 'longhouse', material: 'log', wear: 0.7 }), fantasy: look('Haunted farmhouse'), sci_fi: swap('Dark homestead', 'house', { style: 'homestead', material: 'metal', wear: 0.5 }, { glow: '#E0A86E' }) },
  },
  {
    id: 'orchard_headstone', label: 'Tilted headstone', category: 'marker', scope: 'monument', status: 'draft',
    description: 'Where the weeping ghost hovers.',
    links: [link('specialObjects', 'orchard_headstone')], monument: { monumentId: 'strawland_orchard', role: 'support', scenarioIds: ['orchard_weeping_ghost'] },
    size: { w: 1, d: 0.4, h: 1.2 }, biomes: ['fire_mountain'],
    source: proc('stone', { shape: 'headstone', material: 'stone', carve: 'cross', moss: 0.4, lean: 0.22, taper: 0 }),
    palette: { glow: '#BFFFE0' },
    states: [{ id: 'day', label: 'Day' }, { id: 'night', label: 'Night (ghost-glow)', params: { glow: 0.7 }, when: { flags: ['orchard:night'] } }],
    epochs: { stone_age: swap('Barrow stone', 'stone', { shape: 'menhir', material: 'mossystone', carve: 'spirals', moss: 0.6, lean: 0.15 }), fantasy: look('Tilted headstone'), sci_fi: swap('Memorial plate', 'stone', { shape: 'slab', material: 'metal', carve: 'panel', lean: 0.1, taper: 0 }) },
  },
  {
    id: 'orchard_iron_fence', label: 'Graveyard iron fence', category: 'fence', scope: 'monument', status: 'draft',
    description: 'The crooked iron fence around the orchard graveyard.',
    links: [link('overlay', 'fence', false)], monument: { monumentId: 'strawland_orchard', role: 'support' },
    size: { w: 1, d: 0.3, h: 1.1 }, biomes: ['fire_mountain'],
    source: proc('fence', { style: 'iron', material: 'iron', wear: 0.6 }),
    epochs: { stone_age: swap('Bone stick fence', 'fence', { style: 'stick', material: 'bone', posts: 3 }), fantasy: look('Iron fence'), sci_fi: swap('Dead laser rail', 'fence', { style: 'laser', material: 'metal' }, { glow: '#E0A86E' }) },
  },
  {
    id: 'harbor_ship', label: 'The Ship', category: 'landmark', scope: 'monument', status: 'draft',
    description: 'The single ship that calls at the harbor when the tide and the bell allow.',
    links: [link('specialObjects', 'harbor_ship')], monument: { monumentId: 'the_harbor', role: 'hero', scenarioIds: ['harbor_ship_in_port', 'harbor_smuggler'] },
    size: { w: 3, d: 6, h: 6 }, biomes: ['forest'],
    source: proc('ship', { style: 'galleon', material: 'darkwood', masts: 2 }), palette: { accent: '#E2C77E' },
    states: [{ id: 'docked', label: 'Docked', when: { flags: ['harbor:ship_docked'] } }, { id: 'absent', label: 'Berth empty', hidden: true, when: { notFlags: ['harbor:ship_docked'] } }],
    motion: { bob: 0.6 },
    epochs: { stone_age: swap('The great canoe', 'ship', { style: 'canoe', material: 'log', masts: 1 }, { accent: '#D8C48E' }), fantasy: look('Galleon'), sci_fi: swap('Supply hover-skiff', 'ship', { style: 'skiff', material: 'metal' }, { accent: '#9AE6E0', glow: '#9AE6E0' }) },
  },
  {
    id: 'harbor_bell', label: 'Harbor bell', category: 'landmark', scope: 'monument', status: 'draft',
    description: 'Ring the bell at the end of the pier and the ship will come.',
    links: [link('specialObjects', 'harbor_bell')], monument: { monumentId: 'the_harbor', role: 'support', scenarioIds: ['harbor_empty_berth'] },
    size: { w: 1, d: 1, h: 3 }, biomes: ['forest'],
    source: proc('bell', { style: 'bell', material: 'brass' }), palette: { accent: '#5E8FA8' },
    states: [{ id: 'idle', label: 'Idle' }, { id: 'ringing', label: 'Ringing', params: { ringing: 1 } }],
    epochs: { stone_age: swap('Conch post', 'bell', { style: 'conch', material: 'driftwood' }), fantasy: look('Harbor bell'), sci_fi: swap('Beacon mast', 'bell', { style: 'beacon', material: 'metal', glow: 0.4 }, { glow: '#9AE6E0' }) },
  },
  {
    id: 'harbor_pier', label: 'The long pier', category: 'structure', scope: 'monument', status: 'draft',
    description: 'Planks on posts running out to the berth.',
    links: [link('specialObjects', 'harbor_pier')], monument: { monumentId: 'the_harbor', role: 'support', scenarioIds: ['harbor_ship_in_port'] },
    size: { w: 2, d: 6, h: 1 }, biomes: ['forest'],
    source: proc('pier', { style: 'jetty', material: 'planks', posts: 5 }),
    epochs: { stone_age: swap('Driftwood jetty', 'pier', { style: 'jetty', material: 'driftwood', posts: 4 }), fantasy: swap('Stone quay', 'pier', { style: 'quay', material: 'stone' }), sci_fi: swap('Rusting pier', 'pier', { style: 'catwalk', material: 'metal', posts: 5 }) },
  },
  // town monuments
  {
    id: 'statue_of_val', label: 'Statue of Val', category: 'landmark', scope: 'town_monument', status: 'draft',
    description: 'The statue of Val at the foot of the canopy (Canopy Hearth).',
    links: [link('specialObjects', 'statue_of_val')], size: { w: 2, d: 2, h: 5 }, biomes: ['forest'],
    source: proc('statue', { style: 'hero', material: 'stone', moss: 0.2 }), palette: { accent: '#C9A24D' },
    epochs: { stone_age: swap('Carved idol of Val', 'statue', { style: 'idol', material: 'sandstone', moss: 0.3 }), fantasy: look('Statue of Val'), sci_fi: swap('Val memorial android', 'statue', { style: 'android', material: 'metal', glow: 0.6 }) },
  },
  {
    id: 'trigs_fountain_of_yufe', label: 'Trig’s Fountain of Yufe', category: 'landmark', scope: 'town_monument', status: 'draft',
    description: 'Built where the first caravan found water; it has not run dry in any epoch.',
    links: [link('specialObjects', 'trigs_fountain_of_yufe')], size: { w: 3, d: 3, h: 2.5 }, biomes: ['desert'],
    source: proc('fountain', { style: 'stone', material: 'sandstone', tiers: 2, glow: 0.3 }),
    epochs: { stone_age: swap('Oasis spring', 'fountain', { style: 'spring', material: 'sandstone' }), fantasy: look('Fountain of Yufe'), sci_fi: swap('Water reclaimer', 'fountain', { style: 'tech', material: 'metal', tiers: 2, glow: 0.8 }) },
  },
  {
    id: 'ember_anvil', label: 'The Great Anvil', category: 'landmark', scope: 'town_monument', status: 'draft',
    description: 'Cinder Watch’s anvil, where the first smiths forged the town.',
    links: [link('specialObjects', 'ember_anvil')], size: { w: 2, d: 2, h: 2 }, biomes: ['fire_mountain'],
    source: proc('anvil', { style: 'anvil', material: 'iron', embers: 0.8 }), motion: { flicker: 0.5 },
    epochs: { stone_age: swap('Striking stone', 'anvil', { style: 'stone', material: 'basalt', embers: 0.6 }), fantasy: look('The Great Anvil'), sci_fi: swap('Forge press', 'anvil', { style: 'press', material: 'metal', embers: 0.7 }, { glow: '#FF9A3A' }) },
  },
  {
    id: 'frost_bell', label: 'The Frost Bell', category: 'landmark', scope: 'town_monument', status: 'draft',
    description: 'Rime Outpost’s bell of frostglass that rings before storms.',
    links: [link('specialObjects', 'frost_bell')], size: { w: 2, d: 2, h: 6 }, biomes: ['tundra'],
    source: proc('bell', { style: 'frost', material: 'frostglass', glow: 0.4 }),
    states: [{ id: 'still', label: 'Still' }, { id: 'ringing', label: 'Ringing (storm coming)', params: { ringing: 1, glow: 0.9 } }],
  },
  // epoch landmarks (epochs.json)
  {
    id: 'desert_boulder', label: 'Desert boulder', category: 'landmark', scope: 'epoch_landmark', status: 'draft',
    description: 'Clearing the boulder in the Stone Age exposes an aquifer: a steam geyser in Fantasy, a geothermal turbine in Sci-Fi.',
    links: [link('landmarks', 'desert_boulder')], size: { w: 2, d: 2, h: 2.5 }, biomes: ['desert'],
    source: proc('stone', { shape: 'boulder', material: 'sandstone', taper: 0 }),
    states: [
      { id: 'intact_boulder', label: 'Intact boulder' },
      { id: 'steam_geyser', label: 'Steam geyser', source: proc('vent', { style: 'geyser', material: 'sandstone', strength: 0.9 }) },
      { id: 'geothermal_turbine', label: 'Geothermal turbine', source: proc('vent', { style: 'turbine', material: 'metal', strength: 0.8 }) },
    ],
  },
  { id: 'ancient_hollow_tree', label: 'Ancient hollow tree', category: 'landmark', scope: 'epoch_landmark', status: 'draft', links: [link('landmarks', 'ancient_hollow_tree')], size: { w: 3, d: 3, h: 7 }, biomes: ['forest'], source: proc('bigtree', { style: 'hollow', material: 'leaf' }), motion: { sway: 0.3 } },
  { id: 'magma_vent', label: 'Magma vent', category: 'landmark', scope: 'epoch_landmark', status: 'draft', links: [link('landmarks', 'magma_vent')], size: { w: 2, d: 2, h: 2 }, biomes: ['fire_mountain'], source: proc('vent', { style: 'magma', material: 'basalt', strength: 0.8 }), motion: { flicker: 0.6 } },
  { id: 'glacial_monolith', label: 'Glacial monolith', category: 'landmark', scope: 'epoch_landmark', status: 'draft', links: [link('landmarks', 'glacial_monolith')], size: { w: 2, d: 2, h: 5 }, biomes: ['tundra'], source: proc('stone', { shape: 'menhir', material: 'ice', carve: 'runes', glow: 0.5, taper: 0.4 }), palette: { glow: '#BFF4FF' }, emission: { color: '#BFF4FF', amount: 0.5 } },
];

const existing: any = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { schemaVersion: 1, objects: [] };
const byId = new Map<string, any>((existing.objects ?? []).map((o: any) => [o.id, o]));
let added = 0;
for (const o of objects) {
  if (byId.has(o.id) && !force) continue;
  byId.set(o.id, o);
  added++;
}
fs.writeFileSync(file, formatWorldObjectsJson({ schemaVersion: 1, objects: Array.from(byId.values()) }), 'utf8');
console.log(`world-objects.json: ${byId.size} objects (${added} written)`);
