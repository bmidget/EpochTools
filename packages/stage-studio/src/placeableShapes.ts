import { circlePoly, leafPoly, limbPoly, starPoly, type CardDesign, type CardPart } from './cardboardShapes.ts';
import { createRng, isHexColor, mixColor } from './stageEngine.ts';

/**
 * Procedural placeables (Stage Studio → Items): the archetypes an item can be built from on the spot, each a
 * die-cut cardboard card design in the same format as the foliage cutouts (cardboardShapes.ts), so the preview
 * bakes, bends and lights them with the same code.
 *
 *  - `placeableArchetypes()` is the registry: label, contexts, default size / motion / footprint / side view,
 *    the states it draws, a suggested interaction, placement hints, slider params and a palette per epoch style.
 *  - `buildPlaceableDesign({ archetype, params, style, state, aspect, seed })` draws one card. Card space is the
 *    foliage one: y runs 0 (base) → 1 (top) and x spans [-aspect/2, aspect/2], both in card heights.
 *  - `placeablePalette(archetype, style, overrides, state)` resolves the paint (missing roles come from the
 *    archetype's palette for the epoch style; dark / light shades are derived).
 *
 * Shipped to the browser alongside stageEngine (same rules: plain functions, no module state, erasable TS only,
 * only calls to shipped functions or built-ins).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;
type Pt = [number, number];

export interface PlaceableArchetypeParam {
  id: string;
  label: string;
  type: 'range' | 'int' | 'bool' | 'select';
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  default: number | string | boolean;
}

export interface PlaceableArchetype {
  id: string;
  label: string;
  icon: string;
  category: string;
  contexts: string[];
  description: string;
  tags: string[];
  size: { height: [number, number]; width: number };
  visual: { form: string; cards: [number, number]; flex: number; trunk: number; flip: boolean };
  footprint: { w: number; d: number; blocksMovement: boolean };
  sideView: { w: number; h: number; mount: string };
  /** Interaction states this archetype draws differently. */
  states: string[];
  /** States whose accent parts glow (lit lamps, fires). */
  glowStates: string[];
  /** Accent always glows in these epoch styles (sci-fi neon). */
  glowStyles: string[];
  interaction: { kind: string; params: Loose } | null;
  placement: { bands: string[]; slots: string[]; near: string[]; frequency: number; cluster: [number, number] };
  params: PlaceableArchetypeParam[];
  palettes: Record<string, { main: string; trim: string; accent: string; detail: string }>;
}

/** Epoch styles an archetype knows how to draw (anything else falls back to `fantasy`). */
export function placeableStyles(): string[] {
  return ['stone_age', 'fantasy', 'sci_fi'];
}

/** The archetype registry (a fresh copy on every call). */
export function placeableArchetypes(): PlaceableArchetype[] {
  function pal(main: string, trim: string, accent: string, detail: string) {
    return { main, trim, accent, detail };
  }
  function a(spec: Loose): PlaceableArchetype {
    return Object.assign(
      {
        icon: '📦', tags: [], states: [], glowStates: [], glowStyles: [], interaction: null,
        visual: { form: 'standee', cards: [1, 1], flex: 0.04, trunk: 0.9, flip: true },
        footprint: { w: 1, d: 1, blocksMovement: true },
        sideView: { w: 1, h: 1, mount: 'ground' },
        placement: { bands: ['mid', 'ground'], slots: ['street'], near: [], frequency: 0.5, cluster: [1, 1] },
        params: [],
      },
      spec
    );
  }
  const wear = { id: 'wear', label: 'Wear & damage', type: 'range', min: 0, max: 1, step: 0.05, default: 0.2 };
  const lean = { id: 'lean', label: 'Lean (°)', type: 'range', min: -12, max: 12, step: 1, default: 0 };
  return [
    // ------------------------------------------------------------------ town
    a({
      id: 'lamp_post', label: 'Lamp post', icon: '💡', category: 'light', contexts: ['town', 'world'],
      description: 'A street lamp on a post with one or two lanterns.',
      tags: ['street', 'night'], size: { height: [2.5, 2.9], width: 0.95 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.03, trunk: 0.95, flip: true },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 3, mount: 'ground' },
      states: ['lit', 'unlit'], glowStates: ['lit'], glowStyles: ['sci_fi'],
      interaction: { kind: 'light', params: { litWhenFlag: 'night', toggle: false } },
      placement: { bands: ['mid', 'ground'], slots: ['street', 'beside_door', 'terrace'], near: ['path', 'door'], frequency: 0.7, cluster: [1, 1] },
      params: [
        { id: 'arms', label: 'Lanterns', type: 'int', min: 1, max: 2, step: 1, default: 1 },
        { id: 'lantern', label: 'Lantern size', type: 'range', min: 0.6, max: 1.4, step: 0.05, default: 1 },
        { id: 'ornate', label: 'Ornate', type: 'bool', default: true },
        lean, wear,
      ],
      palettes: {
        stone_age: pal('#8A6440', '#5E4128', '#FFB23F', '#FFE08A'),
        fantasy: pal('#3F454E', '#2A2E35', '#FFD27A', '#FFF2C4'),
        sci_fi: pal('#B8C4CC', '#66737E', '#3EF2FF', '#C9FBFF'),
      },
    }),
    a({
      id: 'market_stall', label: 'Market stall', icon: '🛒', category: 'market', contexts: ['town'],
      description: 'A counter under a striped awning, with goods on display.',
      tags: ['market', 'vendor'], size: { height: [2.3, 2.6], width: 2.6 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.05, trunk: 0.7, flip: true },
      footprint: { w: 2, d: 1, blocksMovement: true }, sideView: { w: 3, h: 2, mount: 'ground' },
      interaction: { kind: 'shop', params: { note: 'Fruit and spices' } },
      placement: { bands: ['mid'], slots: ['street'], near: ['path'], frequency: 0.6, cluster: [1, 2] },
      params: [
        { id: 'stripes', label: 'Awning stripes', type: 'int', min: 3, max: 11, step: 1, default: 7 },
        { id: 'scallops', label: 'Scalloped hem', type: 'bool', default: true },
        { id: 'goods', label: 'Goods', type: 'range', min: 0, max: 1, step: 0.05, default: 0.7 },
        wear,
      ],
      palettes: {
        stone_age: pal('#9A6B3F', '#6E4A2A', '#C98A4B', '#E8D3A8'),
        fantasy: pal('#A8743F', '#6B4A2B', '#D9534F', '#F2E6C8'),
        sci_fi: pal('#8E9BA6', '#4C5862', '#3EF2FF', '#E6F7FF'),
      },
    }),
    a({
      id: 'bench', label: 'Bench', icon: '🪑', category: 'furniture', contexts: ['town', 'world'],
      description: 'A bench to sit on — a good eavesdropping perch.',
      tags: ['street', 'rest'], size: { height: [0.95, 1.05], width: 1.9 },
      footprint: { w: 2, d: 1, blocksMovement: false }, sideView: { w: 2, h: 1, mount: 'ground' },
      interaction: { kind: 'perch', params: { overhears: '' } },
      placement: { bands: ['mid', 'ground'], slots: ['street', 'beside_door', 'terrace'], near: ['path', 'building'], frequency: 0.5, cluster: [1, 1] },
      params: [
        { id: 'backrest', label: 'Backrest', type: 'bool', default: true },
        { id: 'armrests', label: 'Armrests', type: 'bool', default: false },
        { id: 'slats', label: 'Slats', type: 'int', min: 1, max: 4, step: 1, default: 3 },
        wear,
      ],
      palettes: {
        stone_age: pal('#9A6B3F', '#6E4A2A', '#C9A36A', '#E0C490'),
        fantasy: pal('#B07A44', '#3F454E', '#D9A441', '#E8C98F'),
        sci_fi: pal('#C7D0D6', '#55626C', '#3EF2FF', '#9FB3C0'),
      },
    }),
    a({
      id: 'planter', label: 'Planter', icon: '🌷', category: 'decor', contexts: ['town'],
      description: 'A flower box full of cardboard flowers.',
      tags: ['street', 'flowers'], size: { height: [0.8, 1.0], width: 1.1 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.3, trunk: 0.45, flip: true },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 1, mount: 'ground' },
      placement: { bands: ['ground', 'mid'], slots: ['beside_door', 'street', 'foreground', 'terrace'], near: ['door'], frequency: 0.6, cluster: [1, 2] },
      params: [
        { id: 'flowers', label: 'Flowers', type: 'int', min: 2, max: 8, step: 1, default: 5 },
        { id: 'box', label: 'Box', type: 'select', options: ['planks', 'pot', 'stone'], default: 'planks' },
        { id: 'leaves', label: 'Leafiness', type: 'range', min: 0, max: 1, step: 0.05, default: 0.6 },
      ],
      palettes: {
        stone_age: pal('#6FA05A', '#9A6B3F', '#F07AA6', '#FFD23F'),
        fantasy: pal('#5FAE4A', '#B5835A', '#FF5A6E', '#FFD23F'),
        sci_fi: pal('#4FA68A', '#C7D0D6', '#C9A0FF', '#3EF2FF'),
      },
    }),
    a({
      id: 'notice_board', label: 'Notice board', icon: '📋', category: 'sign', contexts: ['town', 'world'],
      description: 'A board on two posts covered in notices, rumours and bounties.',
      tags: ['street', 'quests'], size: { height: [1.9, 2.1], width: 1.4 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.03, trunk: 0.9, flip: false },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 2, h: 2, mount: 'ground' },
      interaction: { kind: 'readable', params: { text: '' } },
      placement: { bands: ['mid'], slots: ['street', 'beside_door'], near: ['path', 'door'], frequency: 0.4, cluster: [1, 1] },
      params: [
        { id: 'papers', label: 'Notices', type: 'int', min: 0, max: 7, step: 1, default: 4 },
        { id: 'roof', label: 'Little roof', type: 'bool', default: true },
        wear,
      ],
      palettes: {
        stone_age: pal('#9A6B3F', '#6E4A2A', '#E8DCC0', '#B98B5E'),
        fantasy: pal('#A8743F', '#6B4A2B', '#F6EFD9', '#C8553D'),
        sci_fi: pal('#55626C', '#2E3840', '#3EF2FF', '#C9FBFF'),
      },
    }),
    a({
      id: 'hanging_sign', label: 'Hanging sign', icon: '🪧', category: 'sign', contexts: ['town'],
      description: 'A shop sign swinging from a wall bracket (mug = tavern, bed = inn, anvil = smithy…).',
      tags: ['shop', 'facade'], size: { height: [1.1, 1.2], width: 1.3 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.25, trunk: 0.75, flip: false },
      footprint: { w: 1, d: 1, blocksMovement: false }, sideView: { w: 1, h: 1, mount: 'wall' },
      interaction: { kind: 'readable', params: { text: '' } },
      placement: { bands: ['mid'], slots: ['facade'], near: ['door'], frequency: 0.6, cluster: [1, 1] },
      params: [
        { id: 'icon', label: 'Icon', type: 'select', options: ['mug', 'bed', 'anvil', 'coin', 'boot', 'potion', 'none'], default: 'mug' },
        { id: 'shape', label: 'Board', type: 'select', options: ['round', 'square', 'shield'], default: 'shield' },
        wear,
      ],
      palettes: {
        stone_age: pal('#9A6B3F', '#5E4128', '#E8DCC0', '#C98A4B'),
        fantasy: pal('#B07A44', '#2A2E35', '#F2D36B', '#7A4A2A'),
        sci_fi: pal('#2E3840', '#8E9BA6', '#3EF2FF', '#C9FBFF'),
      },
    }),
    a({
      id: 'bunting', label: 'Bunting', icon: '🎏', category: 'decor', contexts: ['town'],
      description: 'A line of little flags strung between two buildings.',
      tags: ['festival', 'hang'], size: { height: [0.9, 1.0], width: 3.6 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.5, trunk: 0.0, flip: true },
      footprint: { w: 3, d: 1, blocksMovement: false }, sideView: { w: 3, h: 1, mount: 'hang' },
      placement: { bands: ['mid'], slots: ['between_buildings', 'facade'], near: ['building'], frequency: 0.5, cluster: [1, 1] },
      params: [
        { id: 'flags', label: 'Flags', type: 'int', min: 4, max: 16, step: 1, default: 9 },
        { id: 'sag', label: 'Sag', type: 'range', min: 0, max: 0.6, step: 0.02, default: 0.3 },
      ],
      palettes: {
        stone_age: pal('#C98A4B', '#6E4A2A', '#E8DCC0', '#8A6440'),
        fantasy: pal('#D9534F', '#6B4A2B', '#F2D36B', '#4F7CC4'),
        sci_fi: pal('#3EF2FF', '#55626C', '#C9A0FF', '#E6F7FF'),
      },
    }),
    a({
      id: 'water_pump', label: 'Water pump', icon: '🚰', category: 'water', contexts: ['town', 'world'],
      description: 'A hand pump with a bucket under the spout.',
      tags: ['water', 'square'], size: { height: [1.5, 1.7], width: 1.2 },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 2, mount: 'ground' },
      interaction: { kind: 'trigger', params: {} },
      placement: { bands: ['mid'], slots: ['street'], near: ['building'], frequency: 0.3, cluster: [1, 1] },
      params: [
        { id: 'bucket', label: 'Bucket', type: 'bool', default: true },
        { id: 'handle', label: 'Handle up', type: 'range', min: 0, max: 1, step: 0.05, default: 0.6 },
        wear,
      ],
      palettes: {
        stone_age: pal('#8A6440', '#5E4128', '#7FB7D9', '#A39E93'),
        fantasy: pal('#3F5A4E', '#2A2E35', '#7FB7D9', '#A8743F'),
        sci_fi: pal('#B8C4CC', '#55626C', '#3EF2FF', '#7C8A96'),
      },
    }),
    a({
      id: 'laundry_line', label: 'Laundry line', icon: '👕', category: 'decor', contexts: ['town'],
      description: 'Washing pegged on a line between two posts.',
      tags: ['home', 'hang'], size: { height: [1.9, 2.1], width: 3.0 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.35, trunk: 0.55, flip: true },
      footprint: { w: 3, d: 1, blocksMovement: true }, sideView: { w: 3, h: 2, mount: 'ground' },
      placement: { bands: ['mid'], slots: ['between_buildings', 'terrace'], near: ['building'], frequency: 0.35, cluster: [1, 1] },
      params: [
        { id: 'cloths', label: 'Washing', type: 'int', min: 1, max: 7, step: 1, default: 4 },
        { id: 'sag', label: 'Sag', type: 'range', min: 0, max: 0.3, step: 0.02, default: 0.1 },
      ],
      palettes: {
        stone_age: pal('#E8DCC0', '#6E4A2A', '#B98B5E', '#C98A4B'),
        fantasy: pal('#F6EFD9', '#6B4A2B', '#4F7CC4', '#D9534F'),
        sci_fi: pal('#E6F7FF', '#55626C', '#3EF2FF', '#C9A0FF'),
      },
    }),
    a({
      id: 'well', label: 'Well', icon: '🪣', category: 'water', contexts: ['town', 'world'],
      description: 'A round stone well with a little roof and a bucket on a rope.',
      tags: ['water', 'square'], size: { height: [2.1, 2.4], width: 1.7 },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 2, h: 2, mount: 'ground' },
      interaction: { kind: 'trigger', params: {} },
      placement: { bands: ['mid'], slots: ['street'], near: ['building', 'path'], frequency: 0.25, cluster: [1, 1] },
      params: [
        { id: 'roof', label: 'Roof', type: 'bool', default: true },
        { id: 'courses', label: 'Stone courses', type: 'int', min: 2, max: 5, step: 1, default: 3 },
        wear,
      ],
      palettes: {
        stone_age: pal('#A39E93', '#8A6440', '#C9A36A', '#6E4A2A'),
        fantasy: pal('#B9B2A3', '#7A5232', '#C8553D', '#6B4A2B'),
        sci_fi: pal('#C7D0D6', '#55626C', '#3EF2FF', '#2E3840'),
      },
    }),
    // ------------------------------------------------------------------ world + town containers
    a({
      id: 'barrel', label: 'Barrel', icon: '🛢', category: 'container', contexts: ['world', 'town'],
      description: 'Wooden barrels bound with hoops (one, a pair or a little stack).',
      tags: ['storage'], size: { height: [1.0, 1.15], width: 0.85 },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 1, mount: 'ground' },
      states: ['closed', 'open'],
      placement: { bands: ['mid', 'ground'], slots: ['beside_door', 'street', 'between_buildings'], near: ['building', 'camp'], frequency: 0.7, cluster: [1, 3] },
      params: [
        { id: 'count', label: 'Barrels', type: 'int', min: 1, max: 3, step: 1, default: 1 },
        { id: 'hoops', label: 'Hoops', type: 'int', min: 2, max: 4, step: 1, default: 3 },
        { id: 'bulge', label: 'Bulge', type: 'range', min: 0, max: 1, step: 0.05, default: 0.5 },
        wear,
      ],
      palettes: {
        stone_age: pal('#B98B5E', '#6E4A2A', '#E2C46B', '#8A6440'),
        fantasy: pal('#A8743F', '#3F454E', '#E2C46B', '#6B4A2B'),
        sci_fi: pal('#7C8A96', '#3A4650', '#3EF2FF', '#C7D0D6'),
      },
    }),
    a({
      id: 'crate', label: 'Crate', icon: '📦', category: 'container', contexts: ['world', 'town'],
      description: 'Plank crates, alone or stacked.',
      tags: ['storage'], size: { height: [1.0, 1.1], width: 1.0 },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 1, mount: 'ground' },
      states: ['closed', 'open'],
      placement: { bands: ['mid', 'ground'], slots: ['beside_door', 'street', 'between_buildings'], near: ['building', 'camp'], frequency: 0.7, cluster: [1, 3] },
      params: [
        { id: 'stack', label: 'Stack', type: 'int', min: 1, max: 3, step: 1, default: 1 },
        { id: 'planks', label: 'Planks', type: 'int', min: 2, max: 5, step: 1, default: 3 },
        { id: 'brace', label: 'Brace', type: 'select', options: ['x', 'slash', 'none'], default: 'x' },
        wear,
      ],
      palettes: {
        stone_age: pal('#C49358', '#7A5232', '#E8DCC0', '#9A6B3F'),
        fantasy: pal('#C49358', '#8A5A34', '#E2C46B', '#6B4A2B'),
        sci_fi: pal('#8E9BA6', '#4C5862', '#FFB23F', '#C7D0D6'),
      },
    }),
    a({
      id: 'sack_pile', label: 'Sack pile', icon: '🧺', category: 'container', contexts: ['world', 'town'],
      description: 'Grain sacks slumped in a pile.',
      tags: ['storage', 'market'], size: { height: [0.8, 0.95], width: 1.2 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.06, trunk: 0.6, flip: true },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 1, mount: 'ground' },
      placement: { bands: ['ground', 'mid'], slots: ['beside_door', 'street', 'between_buildings'], near: ['building', 'camp'], frequency: 0.5, cluster: [1, 2] },
      params: [
        { id: 'sacks', label: 'Sacks', type: 'int', min: 1, max: 5, step: 1, default: 3 },
        { id: 'patches', label: 'Patches', type: 'bool', default: true },
      ],
      palettes: {
        stone_age: pal('#C9A36A', '#6E4A2A', '#8A6440', '#E8DCC0'),
        fantasy: pal('#D8BC86', '#7A5232', '#A8743F', '#F2E6C8'),
        sci_fi: pal('#C7D0D6', '#55626C', '#3EF2FF', '#8E9BA6'),
      },
    }),
    a({
      id: 'chest', label: 'Treasure chest', icon: '🎁', category: 'container', contexts: ['world', 'town'],
      description: 'A banded chest that opens once (loot).',
      tags: ['loot'], size: { height: [0.85, 0.95], width: 1.1 },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 1, mount: 'ground' },
      states: ['closed', 'open'],
      interaction: { kind: 'loot', params: { tier: 1 } },
      placement: { bands: ['mid', 'ground'], slots: ['terrace', 'between_buildings'], near: ['wall', 'camp'], frequency: 0.15, cluster: [1, 1] },
      params: [
        { id: 'bands', label: 'Bands', type: 'int', min: 1, max: 3, step: 1, default: 2 },
        { id: 'lock', label: 'Lock', type: 'bool', default: true },
        { id: 'rounded', label: 'Rounded lid', type: 'bool', default: true },
        wear,
      ],
      palettes: {
        stone_age: pal('#9A6B3F', '#5E4128', '#F2D36B', '#E8DCC0'),
        fantasy: pal('#A8743F', '#C9A24A', '#FFD34D', '#6B4A2B'),
        sci_fi: pal('#55626C', '#B8C4CC', '#3EF2FF', '#FFD34D'),
      },
    }),
    // ------------------------------------------------------------------ world
    a({
      id: 'signpost', label: 'Signpost', icon: '🪧', category: 'sign', contexts: ['world'],
      description: 'A post with arrow boards pointing the way.',
      tags: ['road', 'crossing'], size: { height: [2.0, 2.3], width: 1.3 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.04, trunk: 0.9, flip: false },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 2, mount: 'ground' },
      interaction: { kind: 'readable', params: { text: '' } },
      placement: { bands: ['mid', 'ground'], slots: ['street'], near: ['path', 'entrance'], frequency: 0.4, cluster: [1, 1] },
      params: [
        { id: 'boards', label: 'Arrow boards', type: 'int', min: 1, max: 3, step: 1, default: 2 },
        lean, wear,
      ],
      palettes: {
        stone_age: pal('#8A6440', '#5E4128', '#E8DCC0', '#B98B5E'),
        fantasy: pal('#A8743F', '#6B4A2B', '#E2C078', '#7A5232'),
        sci_fi: pal('#66737E', '#2E3840', '#3EF2FF', '#C9FBFF'),
      },
    }),
    a({
      id: 'fence', label: 'Fence run', icon: '🚧', category: 'fence', contexts: ['world', 'town'],
      description: 'A stretch of fence: posts and rails, pickets or stakes.',
      tags: ['farm', 'edge'], size: { height: [0.95, 1.1], width: 2.6 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.02, trunk: 0.95, flip: true },
      footprint: { w: 2, d: 1, blocksMovement: true }, sideView: { w: 2, h: 1, mount: 'ground' },
      placement: { bands: ['mid', 'front'], slots: ['foreground', 'street'], near: ['path'], frequency: 0.5, cluster: [1, 3] },
      params: [
        { id: 'posts', label: 'Posts', type: 'int', min: 2, max: 7, step: 1, default: 4 },
        { id: 'rails', label: 'Rails', type: 'int', min: 1, max: 3, step: 1, default: 2 },
        { id: 'pickets', label: 'Pickets', type: 'bool', default: false },
        wear,
      ],
      palettes: {
        stone_age: pal('#8A6440', '#5E4128', '#C9A36A', '#6E4A2A'),
        fantasy: pal('#B07A44', '#7A5232', '#E0C490', '#6B4A2B'),
        sci_fi: pal('#8E9BA6', '#4C5862', '#3EF2FF', '#C7D0D6'),
      },
    }),
    a({
      id: 'campfire', label: 'Campfire', icon: '🔥', category: 'camp', contexts: ['world'],
      description: 'Crossed logs in a ring of stones. Lit, it is a rest point.',
      tags: ['camp', 'rest'], size: { height: [0.9, 1.1], width: 1.2 },
      visual: { form: 'standee', cards: [1, 2], flex: 0.25, trunk: 0.3, flip: true },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 1, mount: 'ground' },
      states: ['lit', 'unlit'], glowStates: ['lit'],
      interaction: { kind: 'rest', params: { restoresHp: true, scrubsCorruption: false } },
      placement: { bands: ['mid', 'ground'], slots: ['street'], near: ['camp'], frequency: 0.2, cluster: [1, 1] },
      params: [
        { id: 'logs', label: 'Logs', type: 'int', min: 2, max: 5, step: 1, default: 3 },
        { id: 'flame', label: 'Flame', type: 'range', min: 0.3, max: 1, step: 0.05, default: 0.8 },
        { id: 'stones', label: 'Stone ring', type: 'bool', default: true },
      ],
      palettes: {
        stone_age: pal('#8A6440', '#8F8A80', '#FF8A2A', '#FFD34D'),
        fantasy: pal('#8A6440', '#A39E93', '#FF7A2A', '#FFE07A'),
        sci_fi: pal('#55626C', '#8E9BA6', '#3EF2FF', '#C9FBFF'),
      },
    }),
    a({
      id: 'tent', label: 'Tent', icon: '⛺', category: 'camp', contexts: ['world'],
      description: 'A travellers\' tent with a door flap.',
      tags: ['camp'], size: { height: [1.8, 2.1], width: 2.2 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.06, trunk: 0.5, flip: true },
      footprint: { w: 2, d: 2, blocksMovement: true }, sideView: { w: 2, h: 2, mount: 'ground' },
      placement: { bands: ['mid', 'back'], slots: ['street'], near: ['camp'], frequency: 0.25, cluster: [1, 2] },
      params: [
        { id: 'flap', label: 'Flap open', type: 'range', min: 0, max: 1, step: 0.05, default: 0.5 },
        { id: 'stripes', label: 'Stripes', type: 'int', min: 0, max: 5, step: 1, default: 2 },
        { id: 'pennant', label: 'Pennant', type: 'bool', default: true },
      ],
      palettes: {
        stone_age: pal('#B98B5E', '#6E4A2A', '#E8DCC0', '#8A6440'),
        fantasy: pal('#E6D3A8', '#6B4A2B', '#D9534F', '#4F7CC4'),
        sci_fi: pal('#C7D0D6', '#55626C', '#3EF2FF', '#2E3840'),
      },
    }),
    a({
      id: 'log_pile', label: 'Log pile', icon: '🪵', category: 'camp', contexts: ['world', 'town'],
      description: 'Firewood stacked in a pyramid.',
      tags: ['camp', 'farm'], size: { height: [0.75, 0.9], width: 1.3 },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 1, mount: 'ground' },
      placement: { bands: ['mid', 'ground'], slots: ['between_buildings', 'beside_door'], near: ['camp', 'building'], frequency: 0.4, cluster: [1, 2] },
      params: [
        { id: 'rows', label: 'Rows', type: 'int', min: 1, max: 4, step: 1, default: 3 },
        { id: 'axe', label: 'Axe in a log', type: 'bool', default: false },
      ],
      palettes: {
        stone_age: pal('#8A6440', '#E0C490', '#A39E93', '#5E4128'),
        fantasy: pal('#9A6B3F', '#E8C98F', '#8E9BA6', '#6B4A2B'),
        sci_fi: pal('#7C8A96', '#C7D0D6', '#3EF2FF', '#3A4650'),
      },
    }),
    a({
      id: 'hay_bale', label: 'Hay bales', icon: '🌾', category: 'decor', contexts: ['world', 'town'],
      description: 'Square hay bales, alone or stacked.',
      tags: ['farm'], size: { height: [0.8, 0.95], width: 1.3 },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 1, mount: 'ground' },
      placement: { bands: ['mid', 'ground'], slots: ['street', 'between_buildings'], near: ['path'], frequency: 0.4, cluster: [1, 3] },
      params: [
        { id: 'stack', label: 'Stack', type: 'int', min: 1, max: 3, step: 1, default: 1 },
        { id: 'bands', label: 'Twine bands', type: 'int', min: 0, max: 3, step: 1, default: 2 },
      ],
      palettes: {
        stone_age: pal('#E2C46B', '#B98B3A', '#8A6440', '#F2DC8A'),
        fantasy: pal('#E8C65A', '#B28B2E', '#C8553D', '#F7E08A'),
        sci_fi: pal('#C9D86B', '#8E9B3A', '#3EF2FF', '#E6F0A8'),
      },
    }),
    a({
      id: 'cart', label: 'Cart', icon: '🛞', category: 'vehicle', contexts: ['world', 'town'],
      description: 'A two-wheeled hand cart, maybe loaded with sacks and crates.',
      tags: ['road', 'market'], size: { height: [1.2, 1.4], width: 2.2 },
      footprint: { w: 2, d: 1, blocksMovement: true }, sideView: { w: 2, h: 1, mount: 'ground' },
      placement: { bands: ['mid'], slots: ['street'], near: ['path'], frequency: 0.3, cluster: [1, 1] },
      params: [
        { id: 'load', label: 'Load', type: 'range', min: 0, max: 1, step: 0.05, default: 0.6 },
        { id: 'spokes', label: 'Spokes', type: 'int', min: 4, max: 8, step: 1, default: 6 },
        wear,
      ],
      palettes: {
        stone_age: pal('#9A6B3F', '#6E4A2A', '#E8DCC0', '#C9A36A'),
        fantasy: pal('#B07A44', '#6B4A2B', '#D9534F', '#D8BC86'),
        sci_fi: pal('#8E9BA6', '#3A4650', '#3EF2FF', '#C7D0D6'),
      },
    }),
    a({
      id: 'standing_stone', label: 'Standing stone', icon: '🗿', category: 'marker', contexts: ['world'],
      description: 'A carved monolith or a cairn of stacked stones marking the way.',
      tags: ['ruin', 'marker'], size: { height: [1.6, 2.2], width: 1.0 },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 2, mount: 'ground' },
      placement: { bands: ['mid', 'back'], slots: ['street'], near: ['path', 'entrance'], frequency: 0.25, cluster: [1, 2] },
      params: [
        { id: 'form', label: 'Form', type: 'select', options: ['monolith', 'cairn'], default: 'monolith' },
        { id: 'runes', label: 'Runes', type: 'bool', default: true },
        { id: 'stones', label: 'Cairn stones', type: 'int', min: 3, max: 7, step: 1, default: 5 },
        wear,
      ],
      palettes: {
        stone_age: pal('#9C978C', '#6F6A60', '#6FA86A', '#C9C1B0'),
        fantasy: pal('#A9A4B8', '#6E6880', '#8FE3FF', '#D6D0E6'),
        sci_fi: pal('#7C8A96', '#3A4650', '#3EF2FF', '#B8C4CC'),
      },
      glowStyles: ['sci_fi'],
    }),
    a({
      id: 'gravestone', label: 'Gravestone', icon: '🪦', category: 'marker', contexts: ['world'],
      description: 'A headstone with an inscription.',
      tags: ['grave', 'haunted'], size: { height: [0.9, 1.2], width: 0.75 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.02, trunk: 0.95, flip: false },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 1, mount: 'ground' },
      interaction: { kind: 'readable', params: { text: '' } },
      placement: { bands: ['mid', 'ground'], slots: ['street'], near: ['path'], frequency: 0.3, cluster: [1, 4] },
      params: [
        { id: 'shape', label: 'Shape', type: 'select', options: ['round', 'cross', 'slab'], default: 'round' },
        { id: 'tilt', label: 'Tilt (°)', type: 'range', min: -14, max: 14, step: 1, default: 3 },
        wear,
      ],
      palettes: {
        stone_age: pal('#9C978C', '#6F6A60', '#6FA86A', '#C9C1B0'),
        fantasy: pal('#A9A49A', '#6E6960', '#5E8A3C', '#D6D0C6'),
        sci_fi: pal('#7C8A96', '#3A4650', '#3EF2FF', '#B8C4CC'),
      },
    }),
    a({
      id: 'obstacle_pile', label: 'Obstacle pile', icon: '🪨', category: 'obstacle', contexts: ['world', 'town'],
      description: 'Sand, rubble, ice or brambles blocking the way until an item clears them.',
      tags: ['blocker', 'puzzle'], size: { height: [1.1, 1.3], width: 1.8 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.03, trunk: 0.8, flip: true },
      footprint: { w: 2, d: 1, blocksMovement: true }, sideView: { w: 2, h: 1, mount: 'ground' },
      states: ['blocked', 'cleared'],
      interaction: { kind: 'obstacle', params: { requiredKeyTag: 'clear_sand', blocks: 'path' } },
      placement: { bands: ['mid'], slots: ['street'], near: ['path', 'door'], frequency: 0.1, cluster: [1, 1] },
      params: [
        { id: 'variant', label: 'Blocker', type: 'select', options: ['sand', 'rubble', 'ice', 'brambles'], default: 'sand' },
        { id: 'lumps', label: 'Lumps', type: 'int', min: 2, max: 7, step: 1, default: 4 },
      ],
      palettes: {
        stone_age: pal('#E0B274', '#B08850', '#F2D8A8', '#8A6440'),
        fantasy: pal('#E0B274', '#B08850', '#F2D8A8', '#8A6440'),
        sci_fi: pal('#D9C08A', '#A0864F', '#3EF2FF', '#6F6A60'),
      },
    }),
    a({
      id: 'lever', label: 'Lever', icon: '🎚', category: 'mechanism', contexts: ['world', 'town'],
      description: 'A floor lever that flips between up and down.',
      tags: ['puzzle', 'switch'], size: { height: [1.0, 1.1], width: 0.8 },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 1, mount: 'ground' },
      states: ['up', 'down'],
      interaction: { kind: 'switch', params: { reach: 'hand' } },
      placement: { bands: ['mid', 'ground'], slots: ['street', 'terrace'], near: ['door', 'wall'], frequency: 0.1, cluster: [1, 1] },
      params: [
        { id: 'knob', label: 'Knob size', type: 'range', min: 0.5, max: 1.5, step: 0.05, default: 1 },
        { id: 'base', label: 'Base', type: 'select', options: ['box', 'stone', 'gear'], default: 'box' },
      ],
      palettes: {
        stone_age: pal('#8A6440', '#9C978C', '#C98A4B', '#5E4128'),
        fantasy: pal('#6B5B52', '#3F454E', '#D9534F', '#C9A24A'),
        sci_fi: pal('#55626C', '#B8C4CC', '#3EF2FF', '#FF5A6E'),
      },
      glowStyles: ['sci_fi'],
    }),
    a({
      id: 'torch', label: 'Torch / brazier', icon: '🔦', category: 'light', contexts: ['world'],
      description: 'A fire bowl on a pole — lights paths and camps.',
      tags: ['night', 'path'], size: { height: [1.7, 2.0], width: 0.6 },
      visual: { form: 'standee', cards: [1, 1], flex: 0.08, trunk: 0.75, flip: true },
      footprint: { w: 1, d: 1, blocksMovement: true }, sideView: { w: 1, h: 2, mount: 'ground' },
      states: ['lit', 'unlit'], glowStates: ['lit'],
      interaction: { kind: 'light', params: { litWhenFlag: 'night', toggle: true } },
      placement: { bands: ['mid', 'ground'], slots: ['street', 'beside_door'], near: ['path', 'entrance'], frequency: 0.4, cluster: [1, 2] },
      params: [
        { id: 'flame', label: 'Flame', type: 'range', min: 0.3, max: 1, step: 0.05, default: 0.75 },
        { id: 'bowl', label: 'Bowl', type: 'select', options: ['bowl', 'cage', 'wrap'], default: 'bowl' },
        lean,
      ],
      palettes: {
        stone_age: pal('#8A6440', '#5E4128', '#FF8A2A', '#FFD34D'),
        fantasy: pal('#3F454E', '#C9A24A', '#FF7A2A', '#FFE07A'),
        sci_fi: pal('#B8C4CC', '#55626C', '#3EF2FF', '#C9FBFF'),
      },
    }),
  ];
}

export function placeableArchetype(id: string): PlaceableArchetype | null {
  const all = placeableArchetypes();
  for (const spec of all) if (spec.id === id) return spec;
  return null;
}

/** Archetype params with defaults filled in (unknown keys are dropped, values clamped / validated). */
export function placeableParams(archetypeId: string, params: Loose): Loose {
  const spec = placeableArchetype(archetypeId);
  const out: Loose = {};
  if (!spec) return out;
  const src = params && typeof params === 'object' ? params : {};
  for (const p of spec.params) {
    let v = src[p.id];
    if (p.type === 'bool') v = typeof v === 'boolean' ? v : p.default;
    else if (p.type === 'select') v = p.options && p.options.indexOf(v) >= 0 ? v : p.default;
    else {
      v = typeof v === 'number' && isFinite(v) ? v : (p.default as number);
      if (typeof p.min === 'number') v = Math.max(p.min, v);
      if (typeof p.max === 'number') v = Math.min(p.max, v);
      if (p.type === 'int') v = Math.round(v);
    }
    out[p.id] = v;
  }
  return out;
}

/**
 * The paint of a procedural placeable in the cutout palette format (main / dark / light / trunk / trunkDark /
 * accent / center / white / blush / accentGlow). Roles map: main = body, trunk = trim, accent = accent,
 * center = detail. Overrides win over the archetype's palette for the epoch style.
 */
export function placeablePalette(archetypeId: string, style: string, overrides: Loose, state: string): Loose {
  const spec = placeableArchetype(archetypeId);
  const styles = placeableStyles();
  const st = styles.indexOf(style) >= 0 ? style : 'fantasy';
  const base = spec && spec.palettes ? spec.palettes[st] || spec.palettes['fantasy'] : null;
  const o = overrides && typeof overrides === 'object' ? overrides : {};
  function pick(role: string, fallback: string): string {
    return isHexColor(o[role]) ? String(o[role]) : base && isHexColor((base as Loose)[role]) ? (base as Loose)[role] : fallback;
  }
  const main = pick('main', '#A8743F');
  const trim = pick('trim', '#6B4A2B');
  const accent = pick('accent', '#FFD27A');
  const detail = pick('detail', '#F2E6C8');
  const glow = !!spec && (spec.glowStates.indexOf(state) >= 0 || (spec.glowStyles.indexOf(st) >= 0 && state !== 'unlit'));
  return {
    main,
    dark: mixColor(main, '#1a120a', 0.3),
    light: mixColor(main, '#ffffff', 0.3),
    trunk: trim,
    trunkDark: mixColor(trim, '#1a120a', 0.35),
    accent,
    center: detail,
    white: '#fffaf0',
    blush: '#ff8fb1',
    accentGlow: glow,
  };
}

// ---------------------------------------------------------------------------------------------
// Geometry helpers (card space)
// ---------------------------------------------------------------------------------------------

export function psRect(x0: number, y0: number, x1: number, y1: number): Pt[] {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** Rounded rectangle; r is clamped to half the shorter side. */
export function psRound(x0: number, y0: number, x1: number, y1: number, r: number, seg: number): Pt[] {
  const rr = Math.max(0, Math.min(r, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2));
  const n = Math.max(1, seg || 3);
  const pts: Pt[] = [];
  const corners: Array<[number, number, number]> = [[x1 - rr, y0 + rr, -Math.PI / 2], [x1 - rr, y1 - rr, 0], [x0 + rr, y1 - rr, Math.PI / 2], [x0 + rr, y0 + rr, Math.PI]];
  for (const c of corners) {
    for (let i = 0; i <= n; i++) {
      const ang = c[2] + (i / n) * (Math.PI / 2);
      pts.push([c[0] + Math.cos(ang) * rr, c[1] + Math.sin(ang) * rr]);
    }
  }
  return pts;
}

export function psEllipse(cx: number, cy: number, rx: number, ry: number, n: number): Pt[] {
  const pts: Pt[] = [];
  const k = Math.max(6, n || 16);
  for (let i = 0; i < k; i++) {
    const ang = (i / k) * Math.PI * 2;
    pts.push([cx + Math.cos(ang) * rx, cy + Math.sin(ang) * ry]);
  }
  return pts;
}

/** Points along an elliptical arc from angle a0 to a1 (radians, inclusive). */
export function psArc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n: number): Pt[] {
  const pts: Pt[] = [];
  const k = Math.max(2, n || 8);
  for (let i = 0; i <= k; i++) {
    const ang = a0 + ((a1 - a0) * i) / k;
    pts.push([cx + Math.cos(ang) * rx, cy + Math.sin(ang) * ry]);
  }
  return pts;
}

/** Rotates points about (cx, cy) by `deg` degrees (positive = counter-clockwise). */
export function psRotate(pts: Pt[], cx: number, cy: number, deg: number): Pt[] {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return pts.map((p) => [cx + (p[0] - cx) * c - (p[1] - cy) * s, cy + (p[0] - cx) * s + (p[1] - cy) * c] as Pt);
}

/** A sagging rope from a to b (parabola), `sag` as a fraction of the span. */
export function psSag(ax: number, ay: number, bx: number, by: number, sag: number, n: number): Pt[] {
  const pts: Pt[] = [];
  const k = Math.max(2, n || 12);
  const span = Math.hypot(bx - ax, by - ay);
  for (let i = 0; i <= k; i++) {
    const t = i / k;
    pts.push([ax + (bx - ax) * t, ay + (by - ay) * t - 4 * sag * span * t * (1 - t)]);
  }
  return pts;
}

/** Collects card parts: body parts form the die-cut silhouette, paint parts are printed on the face. */
export function psCanvas(): Loose {
  const parts: CardPart[] = [];
  return {
    parts,
    body(role: string, poly: Pt[]) {
      parts.push({ layer: 'body', role: role as CardPart['role'], poly });
    },
    paint(role: string, poly: Pt[]) {
      parts.push({ layer: 'paint', role: role as CardPart['role'], poly });
    },
    line(role: string, pts: Pt[], width: number) {
      parts.push({ layer: 'paint', role: role as CardPart['role'], line: pts, width });
    },
  };
}

/** Cracks and chips printed inside a box (wear 0..1). */
export function psWear(d: Loose, x0: number, y0: number, x1: number, y1: number, amount: number, rng: Loose): void {
  const n = Math.round(Math.max(0, Math.min(1, amount)) * 5);
  for (let i = 0; i < n; i++) {
    let x = x0 + (x1 - x0) * (0.15 + 0.7 * rng.next());
    let y = y0 + (y1 - y0) * (0.2 + 0.6 * rng.next());
    const pts: Pt[] = [[x, y]];
    const steps = 2 + Math.floor(rng.next() * 3);
    for (let k = 0; k < steps; k++) {
      x += rng.signed() * (x1 - x0) * 0.08;
      y -= (y1 - y0) * (0.05 + 0.07 * rng.next());
      pts.push([x, y]);
    }
    d.line('dark', pts, 0.007);
  }
}

// ---------------------------------------------------------------------------------------------
// Archetype designs — each draws into `d` for aspect `a`, params `p` (defaults filled in), epoch style `st`
// ---------------------------------------------------------------------------------------------

export function paLampPost(d: Loose, a: number, p: Loose, st: string, state: string, rng: Loose): void {
  const h = a / 2;
  const lit = state !== 'unlit';
  const L = 0.16 * p.lantern;
  const postW = st === 'sci_fi' ? 0.035 : 0.05;
  const topY = p.arms === 2 ? 0.78 : 0.7;
  const lanternRole = lit ? 'accent' : 'dark';
  if (st === 'stone_age') {
    // wooden pole, cross bar, fire bowls
    d.body('main', limbPoly(0, 0, 0.01, topY + 0.06, 0.07, 0.05));
    d.body('trunk', psRect(-0.09, 0, 0.09, 0.05));
    const xs = p.arms === 2 ? [-Math.min(h - L * 0.7, 0.24), Math.min(h - L * 0.7, 0.24)] : [0];
    if (p.arms === 2) d.body('main', limbPoly(xs[0] as number, topY, xs[1] as number, topY, 0.035, 0.035));
    for (const x of xs) {
      d.body('trunk', [[x - L * 0.55, topY], [x + L * 0.55, topY], [x + L * 0.4, topY - L * 0.35], [x - L * 0.4, topY - L * 0.35]]);
      if (lit) {
        d.body('accent', [[x - L * 0.45, topY], [x - L * 0.2, topY + L * 0.9], [x, topY + L * 0.6], [x + L * 0.15, topY + L * 1.2], [x + L * 0.45, topY]]);
        d.paint('center', [[x - L * 0.2, topY], [x, topY + L * 0.55], [x + L * 0.2, topY]]);
      }
      d.line('trunkDark', [[x - L * 0.4, topY - L * 0.15], [x + L * 0.4, topY - L * 0.15]], 0.008);
    }
    d.line('dark', [[0.0, 0.1], [0.01, 0.6]], 0.008);
    psWear(d, -0.04, 0.05, 0.04, 0.7, p.wear, rng);
    return;
  }
  // base plinth + post
  if (st === 'sci_fi') {
    d.body('trunk', psRound(-0.08, 0, 0.08, 0.06, 0.02, 2));
    d.body('main', [[-postW, 0.05], [postW, 0.05], [postW * 0.7, topY + 0.09], [-postW * 0.7, topY + 0.09]]);
    d.paint('accent', psRect(-0.012, 0.12, 0.012, 0.5));
  } else {
    d.body('trunk', [[-0.1, 0], [0.1, 0], [0.08, 0.05], [0.06, 0.08], [-0.06, 0.08], [-0.08, 0.05]]);
    d.body('main', psRect(-postW / 2, 0.07, postW / 2, topY + 0.09));
    if (p.ornate) {
      d.body('main', psEllipse(0, 0.3, postW * 0.85, 0.02, 10));
      d.body('main', psEllipse(0, topY - 0.02, postW * 0.85, 0.02, 10));
      d.line('light', [[-postW * 0.2, 0.1], [-postW * 0.2, topY]], 0.006);
    }
  }
  const LL = 0.2 * p.lantern;
  const hw = LL * 0.5;
  const lantern = (x: number, bot: number, top: number) => {
    if (st === 'sci_fi') {
      d.body('trunk', psRound(x - hw * 1.3, bot, x + hw * 1.3, top, hw * 0.35, 2));
      d.paint(lanternRole, psRound(x - hw * 1.05, bot + (top - bot) * 0.18, x + hw * 1.05, top - (top - bot) * 0.3, hw * 0.25, 2));
      if (lit) d.paint('center', psRound(x - hw * 0.6, bot + (top - bot) * 0.3, x + hw * 0.6, top - (top - bot) * 0.42, hw * 0.15, 2));
      return;
    }
    const capY = top - (top - bot) * 0.22;
    d.body('main', [[x - hw * 1.25, capY], [x + hw * 1.25, capY], [x + hw * 0.35, top - (top - bot) * 0.04], [x, top], [x - hw * 0.35, top - (top - bot) * 0.04]]);
    d.body('main', [[x - hw * 0.8, bot], [x + hw * 0.8, bot], [x + hw, capY], [x - hw, capY]]);
    d.paint(lanternRole, [[x - hw * 0.6, bot + (top - bot) * 0.1], [x + hw * 0.6, bot + (top - bot) * 0.1], [x + hw * 0.76, capY - (top - bot) * 0.06], [x - hw * 0.76, capY - (top - bot) * 0.06]]);
    if (lit) d.paint('center', psEllipse(x, bot + (top - bot) * 0.42, hw * 0.28, (top - bot) * 0.16, 8));
    d.line('main', [[x, bot + (top - bot) * 0.08], [x, capY - (top - bot) * 0.05]], 0.008);
    d.body('main', psRect(x - hw * 0.5, bot - 0.015, x + hw * 0.5, bot + 0.005));
  };
  if (p.arms === 2) {
    const reach = Math.max(LL * 0.8, h - hw * 1.35);
    const armY = topY + 0.06;
    d.body('main', psRect(-postW * 0.4, topY, postW * 0.4, Math.min(0.99, armY + 0.08)));
    d.body('main', circlePoly(0, Math.min(0.965, armY + 0.09), postW * 0.6, 8, null, 0));
    for (const sx of [-1, 1]) {
      const x = sx * reach;
      d.body('main', limbPoly(0, armY, x, armY, 0.025, 0.022));
      if (p.ornate && st !== 'sci_fi') d.line('main', psArc(sx * reach * 0.45, armY - 0.045, reach * 0.3, 0.04, sx > 0 ? Math.PI : 0, sx > 0 ? Math.PI * 1.9 : -Math.PI * 0.9, 10), 0.01);
      d.line('main', [[x, armY], [x, armY - 0.03]], 0.01);
      lantern(x, Math.max(0.3, armY - 0.03 - LL * 1.35), armY - 0.03);
    }
  } else {
    lantern(0, topY + 0.08, Math.min(1, topY + 0.08 + LL * 1.35));
  }
  psWear(d, -postW, 0.1, postW, topY, p.wear, rng);
  if (p.lean) {
    for (const part of d.parts) {
      if (part.poly) part.poly = psRotate(part.poly, 0, 0, -p.lean);
      if (part.line) part.line = psRotate(part.line, 0, 0, -p.lean);
    }
  }
}

export function paMarketStall(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  const counterTop = 0.42;
  const awnBot = 0.72;
  const postX = h - 0.06;
  // posts
  for (const sx of [-1, 1]) d.body('trunk', psRect(sx * postX - 0.025, counterTop - 0.02, sx * postX + 0.025, awnBot + 0.02));
  // counter
  if (st === 'sci_fi') {
    d.body('main', psRound(-h + 0.02, 0, h - 0.02, counterTop, 0.03, 2));
    d.paint('accent', psRect(-h + 0.06, counterTop - 0.06, h - 0.06, counterTop - 0.04));
  } else if (st === 'stone_age') {
    d.body('main', [[-h + 0.04, 0], [h - 0.04, 0], [h, counterTop], [-h, counterTop]]);
    for (let i = 1; i < 4; i++) d.line('dark', [[-h + 0.02, (counterTop * i) / 4], [h - 0.02, (counterTop * i) / 4 + 0.01]], 0.008);
  } else {
    d.body('main', psRect(-h + 0.03, 0, h - 0.03, counterTop));
    d.body('trunk', psRect(-h, counterTop - 0.04, h, counterTop));
    const planks = 4;
    for (let i = 1; i < planks; i++) d.line('dark', [[-h + 0.03 + ((2 * h - 0.06) * i) / planks, 0.02], [-h + 0.03 + ((2 * h - 0.06) * i) / planks, counterTop - 0.05]], 0.008);
  }
  // goods on the counter
  const g = Math.round(p.goods * 9);
  for (let i = 0; i < g; i++) {
    const x = -h + 0.12 + ((2 * h - 0.24) * (i + 0.5)) / Math.max(1, g) + rng.signed() * 0.015;
    const r = 0.035 + 0.015 * rng.next();
    const row = i % 2;
    d.body(row ? 'accent' : 'center', circlePoly(x, counterTop + r * 0.9 + row * 0.02, r, 10, rng, 0.08));
  }
  // awning
  const top = 0.97;
  const aw: Pt[] = [[-h, awnBot], [h, awnBot], [h - 0.08, top], [-h + 0.08, top]];
  d.body('accent', aw);
  const n = Math.max(3, p.stripes);
  for (let i = 0; i < n; i++) {
    if (i % 2 === 1) continue;
    const t0 = i / n;
    const t1 = (i + 1) / n;
    const xb0 = -h + 2 * h * t0;
    const xb1 = -h + 2 * h * t1;
    const xt0 = -h + 0.08 + (2 * h - 0.16) * t0;
    const xt1 = -h + 0.08 + (2 * h - 0.16) * t1;
    d.paint(st === 'stone_age' ? 'light' : 'center', [[xb0, awnBot], [xb1, awnBot], [xt1, top], [xt0, top]]);
  }
  if (p.scallops) {
    const k = n;
    for (let i = 0; i < k; i++) {
      const x0 = -h + (2 * h * i) / k;
      const x1 = -h + (2 * h * (i + 1)) / k;
      d.body(i % 2 ? 'accent' : st === 'stone_age' ? 'light' : 'center', psArc((x0 + x1) / 2, awnBot, (x1 - x0) / 2, 0.05, Math.PI, Math.PI * 2, 8));
    }
  }
  d.line('dark', [[-h, awnBot], [h, awnBot]], 0.008);
  psWear(d, -h, 0.02, h, counterTop, p.wear, rng);
}

export function paBench(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  const seatY = 0.45;
  if (st === 'stone_age') {
    // split log on two stumps
    for (const sx of [-1, 1]) d.body('trunk', psRound(sx * (h * 0.62) - 0.1, 0, sx * (h * 0.62) + 0.1, seatY - 0.05, 0.02, 2));
    d.body('main', [[-h, seatY - 0.07], [h, seatY - 0.07], [h - 0.02, seatY + 0.08], [-h + 0.02, seatY + 0.08]]);
    d.line('dark', [[-h + 0.06, seatY + 0.02], [h - 0.08, seatY + 0.015]], 0.008);
    if (p.backrest) d.body('main', psRound(-h + 0.1, seatY + 0.18, h - 0.1, Math.min(0.98, seatY + 0.42), 0.05, 3));
    return;
  }
  const legW = st === 'sci_fi' ? 0.035 : 0.05;
  for (const sx of [-1, 1]) {
    d.body('trunk', psRect(sx * (h - 0.12) - legW / 2, 0, sx * (h - 0.12) + legW / 2, seatY));
    if (p.armrests) d.body('trunk', [[sx * (h - 0.02), seatY], [sx * (h - 0.02) - sx * 0.05, seatY], [sx * (h - 0.02) - sx * 0.05, seatY + 0.22], [sx * (h - 0.02), seatY + 0.22]]);
  }
  const slats = p.slats;
  const seatTh = 0.1;
  for (let i = 0; i < slats; i++) {
    const y0 = seatY - seatTh + (seatTh * i) / slats;
    d.body('main', psRect(-h + 0.03, y0, h - 0.03, y0 + seatTh / slats - 0.006));
  }
  if (p.backrest) {
    for (const sx of [-1, 1]) d.body('trunk', psRect(sx * (h - 0.12) - legW / 2, seatY, sx * (h - 0.12) + legW / 2, 0.97));
    for (let i = 0; i < 2; i++) {
      const y0 = 0.62 + i * 0.17;
      d.body('main', psRect(-h + 0.06, y0, h - 0.06, y0 + 0.11));
      d.line('dark', [[-h + 0.1, y0 + 0.055], [h - 0.1, y0 + 0.055]], 0.005);
    }
  }
  if (st === 'sci_fi') d.paint('accent', psRect(-h + 0.08, seatY - 0.012, h - 0.08, seatY - 0.004));
  psWear(d, -h, seatY - 0.1, h, seatY, p.wear, rng);
}

export function paPlanter(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  const boxTop = 0.42;
  // stems and flowers first (behind the box front)
  const n = p.flowers;
  for (let i = 0; i < n; i++) {
    const x = -h * 0.75 + (1.5 * h * (i + 0.5)) / n + rng.signed() * 0.02;
    const top = 0.7 + 0.25 * rng.next();
    d.body('main', limbPoly(x, boxTop - 0.02, x + rng.signed() * 0.03, top, 0.02, 0.014));
    if (rng.next() < p.leaves) d.body('main', leafPoly(x, boxTop + 0.04, -0.9 - 0.3 * rng.next(), 0.13, 0.06, 6));
    if (rng.next() < p.leaves) d.body('light', leafPoly(x, boxTop + 0.1, 0.9 + 0.3 * rng.next(), 0.12, 0.055, 6));
    const r = 0.06 + 0.02 * rng.next();
    d.body(i % 2 ? 'accent' : 'center', starPoly(x, top, r, r * 0.6, 5 + (i % 2), rng, rng.next()));
    d.paint(i % 2 ? 'center' : 'white', circlePoly(x, top, r * 0.35, 8, null, 0));
  }
  if (p.box === 'pot' || st === 'stone_age') {
    d.body('trunk', [[-h * 0.7, 0], [h * 0.7, 0], [h * 0.95, boxTop - 0.05], [h, boxTop], [-h, boxTop], [-h * 0.95, boxTop - 0.05]]);
    d.line('trunkDark', [[-h * 0.85, boxTop - 0.08], [h * 0.85, boxTop - 0.08]], 0.01);
  } else if (p.box === 'stone') {
    d.body('trunk', psRect(-h, 0, h, boxTop));
    for (let r = 0; r < 3; r++) {
      const y = (boxTop * (r + 1)) / 3;
      d.line('trunkDark', [[-h, y], [h, y]], 0.006);
      const off = r % 2 ? 0.1 : 0;
      for (let x = -h + 0.15 + off; x < h; x += 0.22) d.line('trunkDark', [[x, y - boxTop / 3], [x, y]], 0.006);
    }
  } else {
    d.body('trunk', psRect(-h, 0, h, boxTop));
    d.body('trunk', psRect(-h - 0.02, boxTop - 0.05, h + 0.02, boxTop));
    for (let i = 1; i < 3; i++) d.line('trunkDark', [[-h + 0.02, (boxTop * i) / 3], [h - 0.02, (boxTop * i) / 3]], 0.008);
    if (st === 'sci_fi') d.paint('center', psRect(-h + 0.05, 0.04, h - 0.05, 0.065));
  }
}

export function paNoticeBoard(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  const b0 = 0.3;
  const b1 = p.roof ? 0.82 : 0.95;
  for (const sx of [-1, 1]) d.body('trunk', psRect(sx * (h - 0.1) - 0.035, 0, sx * (h - 0.1) + 0.035, b1 + 0.02));
  if (st === 'sci_fi') {
    d.body('main', psRound(-h + 0.02, b0, h - 0.02, b1, 0.04, 2));
    d.paint('dark', psRound(-h + 0.06, b0 + 0.04, h - 0.06, b1 - 0.04, 0.03, 2));
  } else {
    d.body('main', psRect(-h + 0.02, b0, h - 0.02, b1));
    d.body('trunk', psRect(-h, b1 - 0.03, h, b1 + 0.01));
    d.body('trunk', psRect(-h, b0 - 0.01, h, b0 + 0.03));
    for (let i = 1; i < 4; i++) d.line('dark', [[-h + 0.04, b0 + ((b1 - b0) * i) / 4], [h - 0.04, b0 + ((b1 - b0) * i) / 4]], 0.005);
  }
  if (p.roof) {
    d.body('trunk', [[-h - 0.05, b1 + 0.01], [h + 0.05, b1 + 0.01], [0, 1]]);
    d.line('trunkDark', [[-h - 0.02, b1 + 0.03], [h + 0.02, b1 + 0.03]], 0.006);
  }
  for (let i = 0; i < p.papers; i++) {
    const cols = Math.min(3, Math.max(1, p.papers));
    const rowsN = Math.ceil(p.papers / cols);
    const cx = -h + 0.12 + ((2 * h - 0.24) * ((i % cols) + 0.5)) / cols + rng.signed() * 0.03;
    const cy = b0 + 0.04 + ((b1 - b0 - 0.08) * (Math.floor(i / cols) + 0.5)) / rowsN + rng.signed() * 0.02;
    const w = 0.1 + 0.04 * rng.next();
    const hh = 0.12 + 0.04 * rng.next();
    const paper = psRotate(psRect(cx - w / 2, cy - hh / 2, cx + w / 2, cy + hh / 2), cx, cy, rng.signed() * 8);
    d.paint(st === 'sci_fi' ? 'accent' : i === 0 ? 'center' : 'white', paper);
    for (let k = 0; k < 3; k++) d.line('ink', [[cx - w * 0.35, cy + hh * (0.25 - k * 0.22)], [cx + w * 0.3, cy + hh * (0.25 - k * 0.22)]], 0.004);
    d.paint('accent', circlePoly(cx, cy + hh * 0.42, 0.012, 6, null, 0));
  }
  psWear(d, -h, b0, h, b1, p.wear, rng);
}

export function paHangingSign(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  // bracket from the wall (left edge) across the top
  d.body('trunk', psRect(-h, 0.55, -h + 0.06, 1));
  d.body('trunk', limbPoly(-h, 0.95, h - 0.05, 0.95, 0.045, 0.035));
  d.body('trunk', limbPoly(-h + 0.04, 0.62, -h + 0.32, 0.93, 0.03, 0.025));
  const cx = 0.04;
  const cy = 0.42;
  const w = Math.min(h - 0.02, 0.42);
  const hh = 0.36;
  for (const sx of [-1, 1]) d.line('trunkDark', [[cx + sx * w * 0.6, cy + hh], [cx + sx * w * 0.6, 0.93]], 0.012);
  let board: Pt[];
  if (p.shape === 'round') board = psEllipse(cx, cy, w, hh, 24);
  else if (p.shape === 'square') board = psRound(cx - w, cy - hh, cx + w, cy + hh, 0.03, 2);
  else board = [[cx - w, cy + hh], [cx + w, cy + hh], [cx + w, cy - hh * 0.2], [cx, cy - hh], [cx - w, cy - hh * 0.2]];
  d.body('main', board);
  if (st !== 'sci_fi') for (let i = 1; i < 3; i++) d.line('dark', [[cx - w * 0.9, cy - hh + (2 * hh * i) / 3], [cx + w * 0.9, cy - hh + (2 * hh * i) / 3]], 0.005);
  const s = Math.min(w, hh) * 0.7;
  const ic = p.icon;
  if (ic === 'mug') {
    d.paint('accent', psRound(cx - s * 0.45, cy - s * 0.55, cx + s * 0.35, cy + s * 0.4, s * 0.08, 2));
    d.paint('white', psEllipse(cx - s * 0.05, cy + s * 0.45, s * 0.45, s * 0.15, 10));
    d.line('accent', psArc(cx + s * 0.35, cy - s * 0.05, s * 0.25, s * 0.25, -Math.PI / 2, Math.PI / 2, 8), 0.02);
  } else if (ic === 'bed') {
    d.paint('accent', psRect(cx - s * 0.7, cy - s * 0.2, cx + s * 0.7, cy + s * 0.1));
    d.paint('white', psRound(cx - s * 0.65, cy + s * 0.1, cx - s * 0.2, cy + s * 0.35, s * 0.08, 2));
    d.paint('accent', psRect(cx - s * 0.75, cy - s * 0.45, cx - s * 0.62, cy + s * 0.4));
  } else if (ic === 'anvil') {
    d.paint('accent', [[cx - s * 0.75, cy + s * 0.25], [cx + s * 0.75, cy + s * 0.25], [cx + s * 0.45, cy + s * 0.05], [cx + s * 0.2, cy - s * 0.05], [cx + s * 0.35, cy - s * 0.45], [cx - s * 0.35, cy - s * 0.45], [cx - s * 0.2, cy - s * 0.05], [cx - s * 0.5, cy + s * 0.1]]);
  } else if (ic === 'coin') {
    d.paint('accent', circlePoly(cx, cy, s * 0.6, 18, null, 0));
    d.line('dark', [[cx, cy - s * 0.35], [cx, cy + s * 0.35]], 0.01);
  } else if (ic === 'boot') {
    d.paint('accent', [[cx - s * 0.3, cy + s * 0.55], [cx + s * 0.15, cy + s * 0.55], [cx + s * 0.15, cy - s * 0.1], [cx + s * 0.65, cy - s * 0.25], [cx + s * 0.65, cy - s * 0.5], [cx - s * 0.3, cy - s * 0.5]]);
  } else if (ic === 'potion') {
    d.paint('accent', circlePoly(cx, cy - s * 0.2, s * 0.42, 16, null, 0));
    d.paint('accent', psRect(cx - s * 0.12, cy + s * 0.1, cx + s * 0.12, cy + s * 0.5));
    d.paint('white', circlePoly(cx - s * 0.15, cy - s * 0.1, s * 0.08, 8, null, 0));
  }
  psWear(d, cx - w, cy - hh, cx + w, cy + hh, p.wear, rng);
}

export function paBunting(d: Loose, a: number, p: Loose, _st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  const rope = psSag(-h + 0.02, 0.95, h - 0.02, 0.95, p.sag * 0.12, 24);
  // hooks at both ends
  d.body('trunk', circlePoly(-h + 0.02, 0.95, 0.025, 8, null, 0));
  d.body('trunk', circlePoly(h - 0.02, 0.95, 0.025, 8, null, 0));
  const n = p.flags;
  const roles = ['main', 'accent', 'center'];
  for (let i = 0; i < n; i++) {
    const t0 = (i + 0.15) / n;
    const t1 = (i + 0.85) / n;
    const at = (t: number): Pt => {
      const f = t * (rope.length - 1);
      const k = Math.min(rope.length - 2, Math.floor(f));
      const u = f - k;
      const A = rope[k] as Pt;
      const B = rope[k + 1] as Pt;
      return [A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u];
    };
    const A = at(t0);
    const B = at(t1);
    const tip: Pt = [(A[0] + B[0]) / 2 + rng.signed() * 0.01, Math.max(0.02, Math.min(A[1], B[1]) - 0.62 - rng.next() * 0.08)];
    d.body(roles[i % 3] as string, [A, B, tip]);
    d.line('dark', [[(A[0] * 2 + B[0]) / 3, A[1] - 0.1], [(A[0] + B[0]) / 2, tip[1] + 0.16]], 0.005);
  }
  for (let i = 0; i < rope.length - 1; i++) d.body('trunk', limbPoly((rope[i] as Pt)[0], (rope[i] as Pt)[1], (rope[i + 1] as Pt)[0], (rope[i + 1] as Pt)[1], 0.014, 0.014));
}

export function paWaterPump(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  if (st === 'stone_age') {
    // wooden trough with a hollow-log spout
    d.body('main', [[-h, 0.35], [h, 0.35], [h - 0.06, 0], [-h + 0.06, 0]]);
    d.paint('accent', psRect(-h + 0.05, 0.28, h - 0.05, 0.33));
    d.body('trunk', psRect(h * 0.3, 0.35, h * 0.3 + 0.09, 0.95));
    d.body('main', limbPoly(h * 0.3 + 0.05, 0.85, -h * 0.2, 0.78, 0.07, 0.06));
    d.body('accent', [[-h * 0.2 - 0.03, 0.76], [-h * 0.2 + 0.02, 0.76], [-h * 0.15, 0.36], [-h * 0.25, 0.36]]);
    return;
  }
  const bodyX = 0.04;
  const top = st === 'sci_fi' ? 0.78 : 0.72;
  // base + column
  d.body('trunk', psRect(bodyX - 0.16, 0, bodyX + 0.16, 0.08));
  if (st === 'sci_fi') d.body('main', psRound(bodyX - 0.1, 0.07, bodyX + 0.1, top, 0.05, 3));
  else {
    d.body('main', psRect(bodyX - 0.09, 0.07, bodyX + 0.09, top));
    d.body('main', psEllipse(bodyX, top, 0.1, 0.05, 12));
    d.body('main', psEllipse(bodyX, top + 0.06, 0.04, 0.03, 10));
  }
  // spout
  d.body('main', [[bodyX - 0.08, top - 0.16], [bodyX - 0.08, top - 0.08], [-h + 0.12, top - 0.1], [-h + 0.1, top - 0.2], [-h + 0.16, top - 0.2], [-h + 0.17, top - 0.15]]);
  // handle
  const ang = -20 + 55 * p.handle;
  const handle = psRotate(psRect(bodyX, top + 0.01, bodyX + 0.42, top + 0.05), bodyX + 0.02, top + 0.03, ang);
  d.body('trunk', handle);
  if (st === 'sci_fi') d.paint('accent', psRect(bodyX - 0.05, 0.3, bodyX + 0.05, 0.34));
  if (p.bucket) {
    const bx = -h + 0.16;
    d.body('trunk', [[bx - 0.12, 0.26], [bx + 0.12, 0.26], [bx + 0.09, 0], [bx - 0.09, 0]]);
    d.paint('accent', psEllipse(bx, 0.25, 0.1, 0.025, 10));
    d.line('trunkDark', [[bx - 0.11, 0.16], [bx + 0.11, 0.16]], 0.008);
    d.line('accent', [[bx + 0.005, top - 0.2], [bx + 0.005, 0.28]], 0.01);
  }
  psWear(d, bodyX - 0.09, 0.1, bodyX + 0.09, top, p.wear, rng);
}

export function paLaundryLine(d: Loose, a: number, p: Loose, _st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  const lineY = 0.88;
  for (const sx of [-1, 1]) {
    d.body('trunk', psRect(sx * (h - 0.03) - 0.03, 0, sx * (h - 0.03) + 0.03, 0.95));
    d.body('trunk', psRect(sx * (h - 0.03) - 0.08, lineY - 0.015, sx * (h - 0.03) + 0.08, lineY + 0.015));
  }
  const rope = psSag(-h + 0.05, lineY, h - 0.05, lineY, p.sag * 0.1, 20);
  for (let i = 0; i < rope.length - 1; i++) d.body('trunkDark', limbPoly((rope[i] as Pt)[0], (rope[i] as Pt)[1], (rope[i + 1] as Pt)[0], (rope[i + 1] as Pt)[1], 0.01, 0.01));
  const n = p.cloths;
  const roles = ['main', 'accent', 'center'];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const f = t * (rope.length - 1);
    const k = Math.min(rope.length - 2, Math.floor(f));
    const y = (rope[k] as Pt)[1] + ((rope[k + 1] as Pt)[1] - (rope[k] as Pt)[1]) * (f - k);
    const x = -h + 0.05 + (2 * h - 0.1) * t;
    const w = Math.min(0.3, ((2 * h - 0.1) / n) * 0.8);
    const role = roles[i % 3] as string;
    if (i % 2 === 0) {
      // shirt
      d.body(role, [[x - w / 2, y], [x + w / 2, y], [x + w / 2 + 0.06, y - 0.1], [x + w / 2 - 0.02, y - 0.13], [x + w / 2 - 0.03, y - 0.38], [x - w / 2 + 0.03, y - 0.38], [x - w / 2 + 0.02, y - 0.13], [x - w / 2 - 0.06, y - 0.1]]);
    } else {
      // sheet / cloth with a wavy hem
      const pts: Pt[] = [[x - w / 2, y], [x + w / 2, y]];
      const drop = 0.3 + 0.12 * rng.next();
      for (let j = 4; j >= 0; j--) pts.push([x - w / 2 + (w * j) / 4, y - drop - (j % 2 ? 0.03 : 0)]);
      d.body(role, pts);
      d.line('dark', [[x - w * 0.2, y - 0.05], [x - w * 0.15, y - drop + 0.04]], 0.005);
    }
    d.paint('trunkDark', psRect(x - w * 0.3 - 0.01, y - 0.03, x - w * 0.3 + 0.01, y + 0.02));
    d.paint('trunkDark', psRect(x + w * 0.3 - 0.01, y - 0.03, x + w * 0.3 + 0.01, y + 0.02));
  }
}

export function paWell(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  const rimY = 0.42;
  const roofY = 0.82;
  if (p.roof) {
    for (const sx of [-1, 1]) d.body('trunk', psRect(sx * (h - 0.16) - 0.03, rimY - 0.05, sx * (h - 0.16) + 0.03, roofY + 0.02));
    d.body('trunk', limbPoly(-h + 0.12, roofY - 0.1, h - 0.12, roofY - 0.1, 0.03, 0.03));
    d.body('accent', [[-h, roofY - 0.02], [h, roofY - 0.02], [0.0, 1]]);
    for (let i = 1; i < 4; i++) d.line('dark', [[-h + (h * i) / 4, roofY - 0.02 + (0.18 * i) / 4], [h - (h * i) / 4, roofY - 0.02 + (0.18 * i) / 4]], 0.006);
    d.line('trunkDark', [[0, roofY - 0.1], [0, 0.55]], 0.008);
    d.body('trunkDark', [[-0.07, 0.55], [0.07, 0.55], [0.06, 0.47], [-0.06, 0.47]]);
  }
  d.body('main', psRect(-h + 0.08, 0, h - 0.08, rimY));
  d.body('main', psRound(-h + 0.04, rimY - 0.06, h - 0.04, rimY + 0.02, 0.03, 2));
  if (st === 'sci_fi') {
    d.paint('accent', psRect(-h + 0.1, rimY - 0.045, h - 0.1, rimY - 0.03));
  } else {
    const courses = p.courses;
    for (let r = 0; r < courses; r++) {
      const y0 = ((rimY - 0.06) * r) / courses;
      const y1 = ((rimY - 0.06) * (r + 1)) / courses;
      d.line('dark', [[-h + 0.08, y1], [h - 0.08, y1]], 0.006);
      const off = r % 2 ? 0.09 : 0;
      for (let x = -h + 0.2 + off; x < h - 0.1; x += 0.19) d.line('dark', [[x, y0], [x, y1]], 0.006);
    }
  }
  psWear(d, -h + 0.08, 0, h - 0.08, rimY, p.wear, rng);
}

export function paBarrel(d: Loose, a: number, p: Loose, st: string, state: string, rng: Loose): void {
  const h = a / 2;
  const n = p.count;
  const spots: Array<[number, number, number]> = [];
  if (n === 1) spots.push([0, 0, h]);
  else if (n === 2) spots.push([-h / 2, 0, h / 2], [h / 2, 0, h / 2]);
  else spots.push([-h / 2, 0, h / 2], [h / 2, 0, h / 2], [0, 0.5, h / 2]);
  for (const s of spots) {
    const cx = s[0];
    const y0 = s[1];
    const hw = s[2] * 0.92;
    const ht = n === 3 ? 0.5 : 1;
    const y1 = y0 + ht * 0.97;
    const bulge = hw * (0.08 + 0.14 * p.bulge);
    const pts: Pt[] = [];
    const k = 8;
    for (let i = 0; i <= k; i++) {
      const t = i / k;
      pts.push([cx + hw - bulge + bulge * Math.sin(t * Math.PI) + 0, y0 + (y1 - y0) * t]);
    }
    for (let i = k; i >= 0; i--) {
      const t = i / k;
      pts.push([cx - hw + bulge - bulge * Math.sin(t * Math.PI), y0 + (y1 - y0) * t]);
    }
    d.body('main', pts);
    // staves
    for (let j = 1; j < 4; j++) {
      const xs = cx - hw * 0.75 + ((hw * 1.5) * j) / 4;
      d.line('dark', [[xs, y0 + 0.02 * ht], [xs + (xs - cx) * 0.12, y0 + (y1 - y0) / 2], [xs, y1 - 0.02 * ht]], 0.006);
    }
    // hoops
    const hoops = p.hoops;
    for (let j = 0; j < hoops; j++) {
      const t = hoops === 1 ? 0.5 : 0.12 + (0.76 * j) / (hoops - 1);
      const y = y0 + (y1 - y0) * t;
      const w = hw - bulge + bulge * Math.sin(t * Math.PI);
      d.paint('trunk', psRect(cx - w, y - 0.025 * ht, cx + w, y + 0.025 * ht));
    }
    if (st === 'sci_fi') d.paint('accent', psRect(cx - hw * 0.3, y0 + (y1 - y0) * 0.45, cx + hw * 0.3, y0 + (y1 - y0) * 0.52));
    if (state === 'open' && s === spots[spots.length - 1]) {
      d.body('accent', psEllipse(cx, y1, hw - bulge, 0.05 * ht, 12));
      d.paint('center', psEllipse(cx, y1 - 0.01, (hw - bulge) * 0.7, 0.03 * ht, 10));
    }
    psWear(d, cx - hw, y0, cx + hw, y1, p.wear * 0.6, rng);
  }
}

export function paCrate(d: Loose, a: number, p: Loose, st: string, state: string, rng: Loose): void {
  const h = a / 2;
  const boxes: Array<[number, number, number, number]> = [];
  if (p.stack === 1) boxes.push([-h, 0, h, 0.97]);
  else if (p.stack === 2) boxes.push([-h, 0, 0, 0.5], [0.01, 0, h, 0.5]);
  else boxes.push([-h, 0, -0.005, 0.49], [0.005, 0, h, 0.49], [-h / 2, 0.5, h / 2, 0.98]);
  boxes.forEach((b, bi) => {
    const [x0, y0, x1, y1] = b;
    const open = state === 'open' && bi === boxes.length - 1;
    d.body('main', psRect(x0, y0, x1, open ? y1 - (y1 - y0) * 0.05 : y1));
    const fw = Math.min(x1 - x0, y1 - y0) * 0.11;
    // frame
    d.paint('trunk', psRect(x0, y0, x1, y0 + fw));
    d.paint('trunk', psRect(x0, y1 - fw, x1, y1));
    d.paint('trunk', psRect(x0, y0, x0 + fw, y1));
    d.paint('trunk', psRect(x1 - fw, y0, x1, y1));
    const planks = p.planks;
    for (let i = 1; i < planks; i++) {
      const y = y0 + fw + ((y1 - y0 - 2 * fw) * i) / planks;
      d.line('dark', [[x0 + fw, y], [x1 - fw, y]], 0.006);
    }
    if (p.brace === 'x' || p.brace === 'slash') d.paint('trunk', limbPoly(x0 + fw, y0 + fw, x1 - fw, y1 - fw, fw * 0.9, fw * 0.9));
    if (p.brace === 'x') d.paint('trunk', limbPoly(x1 - fw, y0 + fw, x0 + fw, y1 - fw, fw * 0.9, fw * 0.9));
    if (st === 'sci_fi') d.paint('accent', psRect(x0 + fw * 1.5, y1 - fw * 2.2, x0 + fw * 3.5, y1 - fw * 1.6));
    if (open) {
      d.body('trunk', psRotate(psRect(x0 + (x1 - x0) * 0.1, y1 - fw * 0.2, x1 + 0.02, y1 + fw * 1.8), x1, y1, 24));
      d.paint('accent', psRect(x0 + fw * 1.2, y1 - fw * 2, x1 - fw * 1.2, y1 - fw));
    }
    psWear(d, x0, y0, x1, y1, p.wear * 0.5, rng);
  });
}

export function paSackPile(d: Loose, a: number, p: Loose, _st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  const n = p.sacks;
  const spots: Array<[number, number, number]> = [];
  const bottom = Math.min(3, n);
  for (let i = 0; i < bottom; i++) spots.push([-h + ((2 * h) * (i + 0.5)) / bottom, 0, (2 * h) / bottom / 2]);
  for (let i = 0; i < n - bottom; i++) spots.push([-h / 2 + h * i, 0.4, h / 2.2]);
  spots.forEach((s, i) => {
    const [cx, y0, r] = s;
    const top = y0 + (n > 3 ? 0.58 : 0.9) * (0.9 + 0.1 * rng.next());
    const w = r * 0.95;
    const sack: Pt[] = [[cx - w * 0.85, y0], [cx + w * 0.85, y0], [cx + w, y0 + (top - y0) * 0.35], [cx + w * 0.75, y0 + (top - y0) * 0.75], [cx + w * 0.25, top - (top - y0) * 0.1], [cx + w * 0.35, top], [cx - w * 0.35, top], [cx - w * 0.25, top - (top - y0) * 0.1], [cx - w * 0.75, y0 + (top - y0) * 0.75], [cx - w, y0 + (top - y0) * 0.35]];
    d.body('main', sack);
    d.paint('trunk', psRect(cx - w * 0.3, top - (top - y0) * 0.16, cx + w * 0.3, top - (top - y0) * 0.1));
    d.line('dark', [[cx - w * 0.5, y0 + (top - y0) * 0.6], [cx - w * 0.2, y0 + (top - y0) * 0.3]], 0.006);
    if (p.patches && i % 2 === 0) d.paint('center', psRotate(psRect(cx + w * 0.1, y0 + (top - y0) * 0.25, cx + w * 0.45, y0 + (top - y0) * 0.45), cx, y0, 8));
    if (i === 0) d.paint('accent', psEllipse(cx, y0 + (top - y0) * 0.5, w * 0.25, (top - y0) * 0.1, 10));
  });
}

export function paChest(d: Loose, a: number, p: Loose, st: string, state: string, rng: Loose): void {
  const h = a / 2;
  const open = state === 'open';
  const bodyTop = 0.55;
  d.body('main', psRect(-h, 0, h, bodyTop));
  // lid
  const lidH = 0.4;
  let lid: Pt[];
  if (p.rounded && st !== 'sci_fi') {
    lid = [[-h, bodyTop], [h, bodyTop]].concat(psArc(0, bodyTop, h, lidH, 0, Math.PI, 14).slice(1, -1)) as Pt[];
  } else {
    lid = psRect(-h, bodyTop, h, bodyTop + lidH * 0.6);
  }
  if (open) {
    // inside glow + lid tipped back
    // the lid stands open behind the chest: we see its dark inside above the body, treasure heaped in front
    const inside = p.rounded && st !== 'sci_fi'
      ? ([[-h + 0.03, bodyTop], [h - 0.03, bodyTop]].concat(psArc(0, bodyTop, h - 0.03, lidH * 0.85, 0, Math.PI, 12).slice(1, -1)) as Pt[])
      : psRect(-h + 0.03, bodyTop, h - 0.03, bodyTop + lidH * 0.7);
    d.body('trunkDark', inside);
    d.paint('dark', psRect(-h + 0.08, bodyTop, h - 0.08, bodyTop + 0.03));
    const heap: Pt[] = [[-h + 0.04, bodyTop - 0.02], [h - 0.04, bodyTop - 0.02]];
    for (let i = 8; i >= 0; i--) heap.push([-h + 0.04 + ((2 * h - 0.08) * i) / 8, bodyTop + 0.05 + 0.06 * Math.sin((i / 8) * Math.PI) + 0.015 * rng.next()]);
    d.body('accent', heap);
    for (let i = 0; i < 5; i++) d.paint('center', circlePoly(-h * 0.6 + h * 0.3 * i + rng.signed() * 0.02, bodyTop + 0.06 + 0.03 * rng.next(), 0.035, 8, rng, 0.1));
    d.paint('white', circlePoly(-h * 0.2, bodyTop + 0.1, 0.015, 6, null, 0));
  } else {
    d.body('main', lid);
    d.line('dark', [[-h + 0.02, bodyTop], [h - 0.02, bodyTop]], 0.01);
  }
  // bands
  const bands = p.bands;
  for (let i = 0; i < bands; i++) {
    const x = bands === 1 ? 0 : -h * 0.6 + (1.2 * h * i) / (bands - 1);
    d.paint('trunk', psRect(x - 0.035, 0, x + 0.035, bodyTop));
    if (!open) d.paint('trunk', psRect(x - 0.035, bodyTop, x + 0.035, bodyTop + (p.rounded ? lidH * 0.95 : lidH * 0.6)));
  }
  if (p.lock && !open) {
    d.paint('trunk', psRound(-0.07, bodyTop - 0.14, 0.07, bodyTop + 0.04, 0.02, 2));
    d.paint('ink', psRect(-0.012, bodyTop - 0.1, 0.012, bodyTop - 0.04));
  }
  if (st === 'sci_fi') d.paint('accent', psRect(-h + 0.06, 0.08, -h + 0.16, 0.12));
  psWear(d, -h, 0, h, bodyTop, p.wear, rng);
}

export function paSignpost(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  d.body('trunk', psRect(-0.04, 0, 0.04, 0.97));
  if (st === 'stone_age') d.body('trunk', circlePoly(0, 0.97, 0.05, 8, rng, 0.2));
  const n = p.boards;
  for (let i = 0; i < n; i++) {
    const y = 0.82 - i * 0.2;
    const dir = i % 2 === 0 ? 1 : -1;
    const len = h - 0.04;
    const th = 0.075;
    const x0 = dir > 0 ? -0.12 : 0.12;
    const x1 = dir * len;
    const board: Pt[] = dir > 0
      ? [[x0, y - th], [x1 - 0.08, y - th], [x1, y], [x1 - 0.08, y + th], [x0, y + th]]
      : [[x0, y - th], [x1 + 0.08, y - th], [x1, y], [x1 + 0.08, y + th], [x0, y + th]];
    const tilt = (rng.signed() * 3) + (i ? -2 * dir : 0);
    d.body(st === 'sci_fi' ? 'main' : i === 1 ? 'center' : 'main', psRotate(board, 0, y, tilt));
    if (st === 'sci_fi') d.paint('accent', psRotate(psRect(x0 + dir * 0.05, y - 0.012, x1 - dir * 0.12, y + 0.012), 0, y, tilt));
    else d.line('dark', psRotate([[x0 + dir * 0.05, y], [x1 - dir * 0.12, y]], 0, y, tilt), 0.006);
  }
  psWear(d, -h, 0.3, h, 0.9, p.wear, rng);
  if (p.lean) {
    for (const part of d.parts) {
      if (part.poly) part.poly = psRotate(part.poly, 0, 0, -p.lean);
      if (part.line) part.line = psRotate(part.line, 0, 0, -p.lean);
    }
  }
}

export function paFence(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  const n = p.posts;
  const broken = p.wear > 0.5;
  const xs: number[] = [];
  for (let i = 0; i < n; i++) xs.push(-h + 0.05 + ((2 * h - 0.1) * i) / (n - 1));
  if (st === 'stone_age') {
    // sharpened stakes lashed with rope
    const stakes = Math.round(n * 2.5);
    for (let i = 0; i < stakes; i++) {
      const x = -h + 0.04 + ((2 * h - 0.08) * i) / (stakes - 1);
      const top = 0.78 + rng.next() * 0.2;
      if (broken && rng.next() < 0.2) continue;
      d.body('main', [[x - 0.035, 0], [x + 0.035, 0], [x + 0.035, top - 0.06], [x, top], [x - 0.035, top - 0.06]]);
    }
    for (const y of [0.3, 0.6]) d.body('trunk', limbPoly(-h, y, h, y + 0.02, 0.025, 0.025));
    return;
  }
  for (let i = 0; i < p.rails; i++) {
    const y = p.rails === 1 ? 0.55 : 0.25 + (0.5 * i) / (p.rails - 1);
    if (broken && i === 0) {
      d.body('main', psRotate(psRect(-h, y - 0.04, 0, y + 0.04), -h, y, -6));
      continue;
    }
    d.body('main', psRect(-h, y - 0.04, h, y + 0.04));
  }
  if (p.pickets) {
    const k = Math.round(a / 0.14);
    for (let i = 0; i < k; i++) {
      const x = -h + 0.07 + ((2 * h - 0.14) * i) / Math.max(1, k - 1);
      d.body('main', [[x - 0.035, 0.05], [x + 0.035, 0.05], [x + 0.035, 0.82], [x, 0.9], [x - 0.035, 0.82]]);
    }
  }
  for (const x of xs) {
    d.body('trunk', st === 'sci_fi' ? psRound(x - 0.04, 0, x + 0.04, 0.96, 0.02, 2) : [[x - 0.05, 0], [x + 0.05, 0], [x + 0.05, 0.9], [x, 0.98], [x - 0.05, 0.9]]);
    if (st === 'sci_fi') d.paint('accent', psRect(x - 0.015, 0.75, x + 0.015, 0.9));
  }
  psWear(d, -h, 0.2, h, 0.8, p.wear, rng);
}

export function paCampfire(d: Loose, a: number, p: Loose, st: string, state: string, rng: Loose): void {
  const h = a / 2;
  const lit = state !== 'unlit';
  if (st === 'sci_fi') {
    // heat pod: a squat cylinder with a glowing core
    d.body('trunk', psRound(-h * 0.8, 0, h * 0.8, 0.32, 0.06, 3));
    d.body('main', psRound(-h * 0.55, 0.3, h * 0.55, 0.42, 0.03, 2));
    if (lit) {
      d.body('accent', psEllipse(0, 0.6 * p.flame + 0.2, h * 0.35, 0.3 * p.flame, 18));
      d.paint('center', psEllipse(0, 0.6 * p.flame + 0.2, h * 0.18, 0.16 * p.flame, 14));
    }
    d.paint('accent', psRect(-h * 0.6, 0.14, h * 0.6, 0.18));
    return;
  }
  // flames (behind the logs)
  if (lit) {
    const fh = 0.35 + 0.6 * p.flame;
    const outer: Pt[] = [[-h * 0.55, 0.12], [-h * 0.45, fh * 0.6], [-h * 0.2, fh * 0.5], [-h * 0.05, fh], [h * 0.12, fh * 0.62], [h * 0.3, fh * 0.8], [h * 0.52, 0.12]];
    d.body('accent', outer);
    d.paint('center', [[-h * 0.3, 0.12], [-h * 0.15, fh * 0.55], [0, fh * 0.72], [h * 0.15, fh * 0.45], [h * 0.3, 0.12]]);
  } else {
    for (let i = 0; i < 4; i++) d.body('dark', circlePoly(-h * 0.4 + (h * 0.8 * i) / 3, 0.2, 0.05 + 0.02 * rng.next(), 8, rng, 0.2));
  }
  // crossed logs
  const n = p.logs;
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const ang = -35 + 70 * t;
    const log = psRotate(psRound(-h * 0.75, 0.07, h * 0.75, 0.19, 0.05, 2), 0, 0.13, ang * 0.35);
    d.body(i % 2 ? 'main' : 'dark', log);
    d.paint('light', circlePoly((ang < 0 ? -1 : 1) * h * 0.68, 0.13 + Math.sin((ang * 0.35 * Math.PI) / 180) * h * 0.68 * (ang < 0 ? -1 : 1), 0.04, 8, null, 0));
  }
  if (p.stones) {
    const k = Math.max(4, Math.round(a / 0.18));
    for (let i = 0; i < k; i++) {
      const x = -h + 0.08 + ((2 * h - 0.16) * i) / (k - 1);
      d.body('trunk', circlePoly(x, 0.06, 0.075 + 0.02 * rng.next(), 9, rng, 0.12));
    }
  }
}

export function paTent(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  if (st === 'sci_fi') {
    d.body('main', [[-h, 0]].concat(psArc(0, 0, h, 0.92, Math.PI, 0, 24).slice(1, -1)).concat([[h, 0]]) as Pt[]);
    d.paint('dark', psRound(-h * 0.3, 0, h * 0.3, 0.45 + 0.2 * p.flap, 0.08, 3));
    d.line('accent', psArc(0, 0, h * 0.8, 0.74, Math.PI * 0.9, Math.PI * 0.1, 16), 0.012);
    for (const q of psArc(0, 0, h * 0.8, 0.74, Math.PI * 0.9, Math.PI * 0.1, 6)) d.paint('accent', circlePoly(q[0], q[1], 0.02, 6, null, 0));
    return;
  }
  const apex = 0.9;
  d.body('main', [[-h, 0], [h, 0], [0.03, apex], [-0.03, apex]]);
  // stripes
  for (let i = 0; i < p.stripes; i++) {
    const t = (i + 1) / (p.stripes + 1);
    const y = apex * t * 0.8;
    const w = h * (1 - y / apex);
    d.paint('accent', [[-w, y - 0.025], [w, y - 0.025], [w * 0.98, y + 0.025], [-w * 0.98, y + 0.025]]);
  }
  // door
  const dh = 0.55;
  const open = p.flap;
  d.paint('ink', [[-0.18, 0], [0.18, 0], [0, dh]]);
  if (open < 0.95) d.paint('light', [[-0.18 + 0.36 * open, 0], [0.18, 0], [0, dh]]);
  d.line('dark', [[0, apex], [0, dh]], 0.008);
  // pole / pennant / bones
  if (st === 'stone_age') {
    d.body('trunk', limbPoly(-0.12, apex - 0.08, 0.12, 1.0, 0.025, 0.02));
    d.body('trunk', limbPoly(0.12, apex - 0.08, -0.12, 1.0, 0.025, 0.02));
    d.paint('dark', circlePoly(0, apex - 0.02, 0.03, 6, rng, 0.2));
  } else {
    d.body('trunk', psRect(-0.012, apex - 0.02, 0.012, 0.995));
    if (p.pennant) d.body('center', [[0.012, 0.995], [0.16, 0.96], [0.012, 0.925]]);
  }
  // guy ropes
  d.line('trunkDark', [[-h * 0.55, apex * 0.45], [-h, 0.02]], 0.006);
  d.line('trunkDark', [[h * 0.55, apex * 0.45], [h, 0.02]], 0.006);
}

export function paLogPile(d: Loose, a: number, p: Loose, _st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  const rows = p.rows;
  const r = Math.min(0.5 / rows, h / rows) * 0.98;
  for (let row = 0; row < rows; row++) {
    const count = rows - row;
    const y = r + row * r * 1.72;
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * r * 2.02;
      d.body('main', circlePoly(x, y, r, 14, rng, 0.04));
      d.paint('trunk', circlePoly(x, y, r * 0.72, 12, rng, 0.05));
      d.line('dark', psArc(x, y, r * 0.4, r * 0.4, 0, Math.PI * 1.6, 8), 0.005);
      d.paint('dark', circlePoly(x + rng.signed() * r * 0.05, y, r * 0.1, 6, null, 0));
    }
  }
  if (p.axe) {
    const topY = r + (rows - 1) * r * 1.72;
    d.body('dark', limbPoly(0, topY + r * 0.4, r * 1.2, topY + r * 2.2, 0.03, 0.025));
    d.body('accent', [[-r * 0.1, topY + r * 0.2], [r * 0.45, topY + r * 0.55], [r * 0.35, topY + r * 0.95], [-r * 0.05, topY + r * 0.75]]);
  }
}

export function paHayBale(d: Loose, a: number, p: Loose, _st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  const boxes: Array<[number, number, number, number]> = [];
  if (p.stack === 1) boxes.push([-h, 0, h, 0.96]);
  else if (p.stack === 2) boxes.push([-h, 0, h, 0.48], [-h * 0.8, 0.49, h * 0.7, 0.97]);
  else boxes.push([-h, 0, -0.01, 0.48], [0.01, 0, h, 0.48], [-h * 0.5, 0.49, h * 0.5, 0.97]);
  for (const b of boxes) {
    const [x0, y0, x1, y1] = b;
    const r = Math.min(x1 - x0, y1 - y0) * 0.12;
    d.body('main', psRound(x0, y0, x1, y1, r, 3));
    for (let i = 0; i < 7; i++) {
      const y = y0 + (y1 - y0) * (0.1 + 0.8 * rng.next());
      const x = x0 + (x1 - x0) * (0.05 + 0.7 * rng.next());
      d.line(i % 2 ? 'dark' : 'light', [[x, y], [x + (x1 - x0) * 0.2, y + rng.signed() * 0.02]], 0.006);
    }
    for (let k = 0; k < p.bands; k++) {
      const x = p.bands === 1 ? (x0 + x1) / 2 : x0 + (x1 - x0) * (0.28 + (0.44 * k) / Math.max(1, p.bands - 1));
      d.paint('accent', psRect(x - 0.012, y0, x + 0.012, y1));
    }
    // straw poking out of the top
    for (let i = 0; i < 5; i++) {
      const x = x0 + r + (x1 - x0 - 2 * r) * rng.next();
      d.body('light', [[x - 0.01, y1 - 0.01], [x + 0.01, y1 - 0.01], [x + rng.signed() * 0.03, y1 + 0.03]]);
    }
  }
}

export function paCart(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  const bedY0 = 0.3;
  const bedY1 = 0.55;
  const wheelR = 0.27;
  const wx = -h * 0.15;
  // handle (towards the right)
  d.body('trunk', limbPoly(h * 0.45, bedY0 + 0.05, h, bedY0 - 0.12, 0.04, 0.035));
  // load
  const load = p.load;
  if (load > 0.05) {
    const n = Math.max(1, Math.round(load * 4));
    for (let i = 0; i < n; i++) {
      const x = -h * 0.8 + (h * 1.35 * (i + 0.5)) / n;
      const top = bedY1 + 0.12 + 0.28 * load * (0.6 + 0.4 * rng.next());
      if (i % 2) d.body('accent', psRect(x - 0.12, bedY1 - 0.02, x + 0.12, Math.min(0.98, top)));
      else d.body('center', psRound(x - 0.15, bedY1 - 0.02, x + 0.15, Math.min(0.98, top + 0.05), 0.07, 3));
    }
  }
  // bed
  d.body('main', [[-h * 0.92, bedY0], [h * 0.55, bedY0], [h * 0.6, bedY1], [-h, bedY1]]);
  for (let i = 1; i < 3; i++) d.line('dark', [[-h * 0.95, bedY0 + ((bedY1 - bedY0) * i) / 3], [h * 0.57, bedY0 + ((bedY1 - bedY0) * i) / 3]], 0.006);
  if (st === 'sci_fi') {
    d.body('trunk', psRound(-h * 0.7, bedY0 - 0.12, h * 0.35, bedY0, 0.04, 2));
    d.paint('accent', psRect(-h * 0.6, bedY0 - 0.1, h * 0.25, bedY0 - 0.07));
    d.body('accent', [[-h * 0.6, 0.02], [h * 0.25, 0.02], [h * 0.15, bedY0 - 0.12], [-h * 0.5, bedY0 - 0.12]]);
  } else {
    // wheel with spokes
    d.body('trunk', circlePoly(wx, wheelR, wheelR, 24, null, 0));
    d.paint('main', circlePoly(wx, wheelR, wheelR * 0.78, 20, null, 0));
    for (let i = 0; i < p.spokes; i++) {
      const ang = (i / p.spokes) * Math.PI * 2;
      d.paint('trunk', limbPoly(wx, wheelR, wx + Math.cos(ang) * wheelR * 0.8, wheelR + Math.sin(ang) * wheelR * 0.8, 0.025, 0.02));
    }
    d.paint('trunkDark', circlePoly(wx, wheelR, wheelR * 0.16, 10, null, 0));
    if (st === 'stone_age') d.paint('light', circlePoly(wx, wheelR, wheelR * 0.5, 12, rng, 0.1));
    // leg stand at the front
    d.body('trunk', psRect(h * 0.42, 0, h * 0.48, bedY0));
  }
  psWear(d, -h, bedY0, h * 0.6, bedY1, p.wear, rng);
}

export function paStandingStone(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  if (p.form === 'cairn') {
    const n = p.stones;
    let y = 0;
    for (let i = 0; i < n; i++) {
      const w = h * (1 - (i / n) * 0.7) * (0.85 + 0.15 * rng.next());
      const th = (1 / n) * (0.9 + 0.2 * rng.next());
      const cy = y + th / 2;
      d.body(i % 2 ? 'main' : 'trunk', circlePoly(rng.signed() * 0.03, cy, 1, 14, rng, 0.06).map((q) => [q[0] * w, cy + (q[1] - cy) * th * 0.55] as Pt));
      y += th * 0.95;
      if (y > 0.98) break;
    }
    return;
  }
  const stone: Pt[] = [[-h * 0.85, 0], [h * 0.9, 0], [h * 0.78, 0.55], [h * 0.62, 0.88], [h * 0.2, 0.99], [-h * 0.35, 0.95], [-h * 0.7, 0.7], [-h * 0.95, 0.3]];
  d.body('main', stone.map((q) => [q[0] + rng.signed() * 0.01, q[1]] as Pt));
  d.paint('light', [[-h * 0.6, 0.2], [-h * 0.35, 0.85], [-h * 0.55, 0.7], [-h * 0.75, 0.3]]);
  if (p.runes) {
    const role = st === 'fantasy' || st === 'sci_fi' ? 'accent' : 'dark';
    for (let i = 0; i < 4; i++) {
      const y = 0.25 + i * 0.15;
      const x = rng.signed() * h * 0.2;
      d.line(role, [[x - 0.05, y], [x, y + 0.06], [x + 0.05, y], [x, y - 0.04]], 0.012);
    }
  }
  if (st === 'stone_age') for (let i = 0; i < 3; i++) d.paint('accent', circlePoly(rng.signed() * h * 0.5, 0.1 + rng.next() * 0.2, 0.06, 9, rng, 0.2));
  psWear(d, -h * 0.7, 0.1, h * 0.7, 0.8, p.wear, rng);
}

export function paGravestone(d: Loose, a: number, p: Loose, st: string, _state: string, rng: Loose): void {
  const h = a / 2;
  let stone: Pt[];
  if (p.shape === 'cross') {
    const w = h * 0.32;
    stone = [[-w, 0], [w, 0], [w, 0.58], [h * 0.9, 0.58], [h * 0.9, 0.74], [w, 0.74], [w, 0.99], [-w, 0.99], [-w, 0.74], [-h * 0.9, 0.74], [-h * 0.9, 0.58], [-w, 0.58]];
  } else if (p.shape === 'slab') {
    stone = [[-h * 0.9, 0], [h * 0.9, 0], [h * 0.85, 0.97], [-h * 0.85, 0.99]];
  } else {
    stone = [[-h * 0.85, 0], [h * 0.85, 0]].concat(psArc(0, 0.62, h * 0.85, 0.37, 0, Math.PI, 14)) as Pt[];
  }
  d.body('main', psRotate(stone, 0, 0, -p.tilt));
  if (p.shape !== 'cross') {
    const lines = psRotate([[-h * 0.45, 0.62], [h * 0.45, 0.62], [-h * 0.35, 0.5], [h * 0.35, 0.5], [-h * 0.4, 0.38], [h * 0.4, 0.38]], 0, 0, -p.tilt);
    for (let i = 0; i < lines.length; i += 2) d.line('dark', [lines[i] as Pt, lines[i + 1] as Pt], 0.012);
  }
  d.paint(st === 'sci_fi' ? 'accent' : 'accent', psRotate([[-h * 0.9, 0], [h * 0.9, 0], [h * 0.7, 0.1], [h * 0.2, 0.05], [-h * 0.3, 0.12], [-h * 0.8, 0.07]], 0, 0, -p.tilt));
  psWear(d, -h * 0.6, 0.1, h * 0.6, 0.85, p.wear, rng);
}

export function paObstaclePile(d: Loose, a: number, p: Loose, _st: string, state: string, rng: Loose): void {
  const h = a / 2;
  const cleared = state === 'cleared';
  const v = p.variant;
  const top = cleared ? 0.22 : 0.97;
  const n = p.lumps;
  if (v === 'brambles') {
    for (let i = 0; i < n * 2; i++) {
      const x = -h + 0.1 + ((2 * h - 0.2) * (i + 0.5)) / (n * 2);
      const th = cleared ? top * (0.5 + 0.5 * rng.next()) : top * (0.55 + 0.45 * rng.next());
      d.body(i % 2 ? 'main' : 'trunk', starPoly(x, th * 0.55, th * 0.5, th * 0.25, 7, rng, rng.next()));
    }
    if (!cleared) for (let i = 0; i < 5; i++) d.paint('accent', circlePoly(-h * 0.7 + rng.next() * h * 1.4, 0.25 + rng.next() * 0.5, 0.03, 6, null, 0));
    return;
  }
  if (v === 'ice') {
    for (let i = 0; i < n; i++) {
      const x = -h + 0.12 + ((2 * h - 0.24) * (i + 0.5)) / n;
      const th = top * (0.55 + 0.45 * rng.next());
      const w = (h / n) * 1.3;
      d.body(i % 2 ? 'main' : 'light', [[x - w, 0], [x + w, 0], [x + w * 0.4, th], [x - w * 0.3, th * 0.85]]);
      d.line('white', [[x - w * 0.3, th * 0.2], [x - w * 0.1, th * 0.7]], 0.01);
    }
    return;
  }
  // sand / rubble: a mound of lumps
  const mound: Pt[] = [[-h, 0], [h, 0]];
  const k = 12;
  for (let i = k; i >= 0; i--) {
    const t = i / k;
    const x = -h + 2 * h * t;
    mound.push([x, Math.max(0.02, top * Math.pow(Math.sin(t * Math.PI), 0.8) * (0.9 + 0.1 * rng.next()))]);
  }
  d.body('main', mound);
  if (v === 'rubble') {
    for (let i = 0; i < n * 2; i++) {
      const x = -h * 0.8 + rng.next() * h * 1.6;
      const y = rng.next() * top * 0.75;
      d.paint(i % 2 ? 'dark' : 'light', circlePoly(x, y, 0.05 + rng.next() * 0.07, 6, rng, 0.25));
    }
  } else {
    for (let i = 0; i < n; i++) {
      const y = top * (0.2 + 0.15 * i);
      d.line('light', [[-h * 0.6 + rng.next() * 0.1, y], [h * 0.1 + rng.next() * h * 0.4, y + 0.02]], 0.01);
    }
    if (!cleared) d.paint('center', circlePoly(h * 0.25, top * 0.45, 0.08, 8, rng, 0.2));
  }
}

export function paLever(d: Loose, a: number, p: Loose, st: string, state: string, rng: Loose): void {
  const h = a / 2;
  const up = state !== 'down';
  const pivotY = 0.25;
  const ang = up ? 32 : -32;
  const len = 0.66;
  const tipX = Math.sin((ang * Math.PI) / 180) * len;
  const tipY = pivotY + Math.cos((ang * Math.PI) / 180) * len;
  d.body('trunk', limbPoly(0, pivotY, tipX, tipY, 0.05, 0.04));
  const kr = 0.08 * p.knob;
  d.body('accent', circlePoly(tipX, tipY, kr, 12, null, 0));
  d.paint('white', circlePoly(tipX - kr * 0.3, tipY + kr * 0.3, kr * 0.25, 6, null, 0));
  if (p.base === 'gear') {
    d.body('main', starPoly(0, pivotY * 0.9, h * 0.9, h * 0.7, 10, null, 0));
    d.paint('dark', circlePoly(0, pivotY * 0.9, h * 0.3, 10, null, 0));
  } else if (p.base === 'stone' || st === 'stone_age') {
    d.body('main', circlePoly(0, pivotY * 0.7, h, 12, rng, 0.1).map((q) => [q[0], Math.max(0, q[1])] as Pt));
  } else {
    d.body('main', psRound(-h, 0, h, pivotY + 0.06, 0.03, 2));
    d.paint('dark', psRect(-0.03, pivotY - 0.02, 0.03, pivotY + 0.06));
    d.paint('center', circlePoly(-h + 0.08, 0.08, 0.025, 6, null, 0));
    d.paint('center', circlePoly(h - 0.08, 0.08, 0.025, 6, null, 0));
  }
  d.paint(up ? 'center' : 'dark', psRect(-h * 0.6, 0.04, -h * 0.2, 0.09));
}

export function paTorch(d: Loose, a: number, p: Loose, st: string, state: string, rng: Loose): void {
  const h = a / 2;
  const lit = state !== 'unlit';
  const bowlY = 0.68;
  d.body('main', limbPoly(0, 0, 0, bowlY, 0.06, 0.045));
  if (st === 'sci_fi') {
    d.body('trunk', psRound(-h * 0.7, bowlY - 0.02, h * 0.7, bowlY + 0.08, 0.02, 2));
    if (lit) {
      d.body('accent', psEllipse(0, bowlY + 0.08 + 0.12 * p.flame, h * 0.5, 0.1 * p.flame + 0.04, 14));
      d.paint('center', psEllipse(0, bowlY + 0.08 + 0.12 * p.flame, h * 0.25, 0.05 * p.flame + 0.02, 10));
    }
  } else {
    if (lit) {
      const fh = bowlY + 0.08 + 0.28 * p.flame;
      d.body('accent', [[-h * 0.75, bowlY + 0.05], [-h * 0.55, fh - 0.1], [-h * 0.2, fh - 0.15], [0, Math.min(1, fh)], [h * 0.25, fh - 0.12], [h * 0.45, fh - 0.05], [h * 0.75, bowlY + 0.05]]);
      d.paint('center', [[-h * 0.35, bowlY + 0.05], [0, fh - 0.08], [h * 0.35, bowlY + 0.05]]);
    }
    if (p.bowl === 'cage') {
      d.body('trunk', psRect(-h * 0.7, bowlY - 0.08, h * 0.7, bowlY - 0.04));
      for (let i = 0; i < 4; i++) d.body('trunk', psRect(-h * 0.65 + (h * 1.3 * i) / 3 - 0.012, bowlY - 0.08, -h * 0.65 + (h * 1.3 * i) / 3 + 0.012, bowlY + 0.12));
    } else if (p.bowl === 'wrap') {
      d.body('trunk', psRound(-h * 0.35, bowlY - 0.12, h * 0.35, bowlY + 0.06, 0.04, 2));
      for (let i = 0; i < 3; i++) d.line('trunkDark', [[-h * 0.35, bowlY - 0.1 + i * 0.06], [h * 0.35, bowlY - 0.07 + i * 0.06]], 0.008);
    } else {
      d.body('trunk', [[-h, bowlY + 0.06], [h, bowlY + 0.06], [h * 0.45, bowlY - 0.08], [-h * 0.45, bowlY - 0.08]]);
    }
  }
  d.line('dark', [[0.01, 0.05], [0.01, bowlY - 0.1]], 0.008);
  if (p.lean) {
    for (const part of d.parts) {
      if (part.poly) part.poly = psRotate(part.poly, 0, 0, -p.lean);
      if (part.line) part.line = psRotate(part.line, 0, 0, -p.lean);
    }
  }
  void rng;
}

/**
 * Draws one card of a procedural placeable. `input` = { archetype, params, style, state, aspect, seed }.
 * Unknown archetypes give a labelled placeholder box (so a broken item still shows up on stage).
 */
export function buildPlaceableDesign(input: Loose): CardDesign {
  const i = input || {};
  const id = String(i.archetype || '');
  const aspect = Math.max(0.15, Math.min(6, Number(i.aspect) || 1));
  const style = placeableStyles().indexOf(i.style) >= 0 ? i.style : 'fantasy';
  const state = typeof i.state === 'string' ? i.state : '';
  const p = placeableParams(id, i.params);
  const rng = createRng('placeable|' + id + '|' + String(i.seed || '') + '|' + style);
  const d = psCanvas();
  switch (id) {
    case 'lamp_post': paLampPost(d, aspect, p, style, state, rng); break;
    case 'market_stall': paMarketStall(d, aspect, p, style, state, rng); break;
    case 'bench': paBench(d, aspect, p, style, state, rng); break;
    case 'planter': paPlanter(d, aspect, p, style, state, rng); break;
    case 'notice_board': paNoticeBoard(d, aspect, p, style, state, rng); break;
    case 'hanging_sign': paHangingSign(d, aspect, p, style, state, rng); break;
    case 'bunting': paBunting(d, aspect, p, style, state, rng); break;
    case 'water_pump': paWaterPump(d, aspect, p, style, state, rng); break;
    case 'laundry_line': paLaundryLine(d, aspect, p, style, state, rng); break;
    case 'well': paWell(d, aspect, p, style, state, rng); break;
    case 'barrel': paBarrel(d, aspect, p, style, state, rng); break;
    case 'crate': paCrate(d, aspect, p, style, state, rng); break;
    case 'sack_pile': paSackPile(d, aspect, p, style, state, rng); break;
    case 'chest': paChest(d, aspect, p, style, state, rng); break;
    case 'signpost': paSignpost(d, aspect, p, style, state, rng); break;
    case 'fence': paFence(d, aspect, p, style, state, rng); break;
    case 'campfire': paCampfire(d, aspect, p, style, state, rng); break;
    case 'tent': paTent(d, aspect, p, style, state, rng); break;
    case 'log_pile': paLogPile(d, aspect, p, style, state, rng); break;
    case 'hay_bale': paHayBale(d, aspect, p, style, state, rng); break;
    case 'cart': paCart(d, aspect, p, style, state, rng); break;
    case 'standing_stone': paStandingStone(d, aspect, p, style, state, rng); break;
    case 'gravestone': paGravestone(d, aspect, p, style, state, rng); break;
    case 'obstacle_pile': paObstaclePile(d, aspect, p, style, state, rng); break;
    case 'lever': paLever(d, aspect, p, style, state, rng); break;
    case 'torch': paTorch(d, aspect, p, style, state, rng); break;
    default: {
      const h = aspect / 2;
      d.body('main', psRect(-h, 0, h, 1));
      d.line('ink', [[-h, 0], [h, 1]], 0.02);
      d.line('ink', [[h, 0], [-h, 1]], 0.02);
    }
  }
  // keep everything inside the card (base on y = 0, nothing above the top)
  for (const part of d.parts as CardPart[]) {
    if (part.poly) part.poly = part.poly.map((q) => [Math.max(-aspect / 2 - 0.05, Math.min(aspect / 2 + 0.05, q[0])), Math.max(0, Math.min(1.02, q[1]))] as Pt);
  }
  return { archetype: id || 'placeholder', aspect, parts: d.parts };
}

export const PLACEABLE_SHAPE_FUNCTIONS = [
  placeableStyles, placeableArchetypes, placeableArchetype, placeableParams, placeablePalette,
  psRect, psRound, psEllipse, psArc, psRotate, psSag, psCanvas, psWear,
  paLampPost, paMarketStall, paBench, paPlanter, paNoticeBoard, paHangingSign, paBunting, paWaterPump, paLaundryLine,
  paWell, paBarrel, paCrate, paSackPile, paChest, paSignpost, paFence, paCampfire, paTent, paLogPile, paHayBale,
  paCart, paStandingStone, paGravestone, paObstaclePile, paLever, paTorch, buildPlaceableDesign,
] as const;

export function placeableShapesSource(): string {
  return PLACEABLE_SHAPE_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
