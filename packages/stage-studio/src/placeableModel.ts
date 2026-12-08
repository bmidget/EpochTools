import { placeableArchetype, placeableArchetypes, placeablePalette, placeableParams, placeableStyles } from './placeableShapes.ts';
import { isHexColor } from './stageEngine.ts';

/**
 * Placeables model (Stage Studio → Items) — pure, deterministic, DOM-free; unit-tested in Node AND shipped to the
 * browser inside `/ui/engine.js` (same rules as stageEngine.ts: plain functions, no module state, erasable TS,
 * only calls to shipped functions or built-ins).
 *
 *  - defaults / creation from an archetype or an image, normalisation of partial (imported) JSON;
 *  - the look of an item for an epoch + interaction state (`resolvePlaceableLook`) and the cutout-like record the
 *    preview renders (`placeableCutout`);
 *  - validation against the catalogue (placeable-catalogue.json) and campaign references;
 *  - completeness: what is still missing before the item can ship (drives the production gate and the prompts);
 *  - import parsing (single items, lists, agent bundles with embedded images) and diffs;
 *  - prompt builders for other agents (art / data / Unity / batch briefs).
 *
 * `refs` (built by the server): { biomes, epochs, events, cards, items, keyTags, npcs, stages, flags,
 * sprites: { '<path>': true } } — lists of { id, name?, description? }.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

export interface PlaceableIssue {
  path: string;
  message: string;
  severity: 'error' | 'warning' | 'info';
}

export interface PlaceableCheck {
  id: string;
  kind: 'data' | 'art' | 'unity';
  label: string;
  ok: boolean;
  /** Blocks production when not ok. */
  blocking: boolean;
  detail?: string;
  /** Where to fix it (dotted path). */
  path?: string;
  epoch?: string;
  state?: string;
}

export function placeableSlug(id: unknown): boolean {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9_]{0,63}$/.test(id);
}

/** A slug from a display name (`Iron Lamp Post` → `iron_lamp_post`). */
export function placeableSlugify(name: unknown): string {
  const s = String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return s && /^[a-z0-9]/.test(s) ? s : 'item' + (s ? '_' + s : '');
}

/** `base` id with a numeric suffix that is not in `taken` (array or map). */
export function placeableUniqueId(base: string, taken: Loose): string {
  const has = (id: string) => (Array.isArray(taken) ? taken.indexOf(id) >= 0 : !!(taken && taken[id]));
  const root = placeableSlug(base) ? base : placeableSlugify(base);
  if (!has(root)) return root;
  let n = 2;
  while (has(root + '_' + n)) n++;
  return root + '_' + n;
}

function lookupList(list: Loose, id: unknown, key?: string): Loose {
  const k = key || 'id';
  if (!Array.isArray(list)) return null;
  for (const e of list) if (e && e[k] === id) return e;
  return null;
}

/** The interaction kind record from the catalogue (or null). */
export function placeableKind(catalogue: Loose, kindId: unknown): Loose {
  return lookupList(catalogue && catalogue.interactionKinds, kindId);
}

/** Every epoch id known to the refs (falls back to the three base epochs). */
export function placeableEpochIds(refs: Loose): string[] {
  const list = refs && Array.isArray(refs.epochs) && refs.epochs.length ? refs.epochs : [{ id: 'stone_age' }, { id: 'fantasy' }, { id: 'sci_fi' }];
  return list.map((e: Loose) => (e && typeof e === 'object' ? e.id : e)).filter((x: Loose) => typeof x === 'string');
}

/** A complete draft placeable built from an archetype (or a blank sprite item when `archetype` is omitted). */
export function createPlaceable(opts: Loose, refs?: Loose): Loose {
  const o = opts || {};
  const spec = o.archetype ? placeableArchetype(o.archetype) : null;
  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim() : spec ? spec.label : 'New item';
  const id = placeableSlug(o.id) ? o.id : placeableSlugify(name);
  const contexts = Array.isArray(o.contexts) && o.contexts.length ? o.contexts.slice() : spec ? spec.contexts.slice() : ['world'];
  const interaction = spec && spec.interaction ? { kind: spec.interaction.kind, params: JSON.parse(JSON.stringify(spec.interaction.params || {})) } : null;
  const item: Loose = {
    schemaVersion: 1,
    id,
    name,
    status: 'draft',
    contexts,
    category: o.category || (spec ? spec.category : 'decor'),
    tags: spec ? spec.tags.slice() : [],
    description: typeof o.description === 'string' ? o.description : spec ? spec.description : '',
    source: { kind: spec ? 'procedural' : o.sourceKind || 'image', createdAt: o.createdAt || '' },
    size: spec ? { height: [spec.size.height[0], spec.size.height[1]], width: spec.size.width } : { height: [1, 1.2], width: 1 },
    visual: spec
      ? {
          mode: 'procedural',
          form: spec.visual.form === 'slotted' || spec.visual.form === 'stacked' ? spec.visual.form : 'standee',
          cards: [spec.visual.cards[0], spec.visual.cards[1]],
          flex: spec.visual.flex,
          trunk: spec.visual.trunk,
          flip: spec.visual.flip,
          procedural: { archetype: spec.id, params: placeableParams(spec.id, o.params || {}), palette: {}, seed: id },
        }
      : { mode: 'sprite', form: 'standee', cards: [1, 1], flex: 0.05, trunk: 0.85, flip: true, sprite: o.sprite || '', stateSprites: {}, pivot: [0.5, 1] },
    footprint: spec ? { w: spec.footprint.w, d: spec.footprint.d, blocksMovement: spec.footprint.blocksMovement } : { w: 1, d: 1, blocksMovement: true },
    sideView: spec ? { w: spec.sideView.w, h: spec.sideView.h, mount: spec.sideView.mount } : { w: 1, h: 1, mount: 'ground' },
    placement: {
      biomes: 'any',
      epochs: placeableEpochIds(refs),
      frequency: spec ? spec.placement.frequency : 0.5,
      bands: spec ? spec.placement.bands.slice() : ['mid', 'ground'],
      cluster: spec ? [spec.placement.cluster[0], spec.placement.cluster[1]] : [1, 1],
      spacing: 2,
      maxPerStage: 0,
      near: spec ? spec.placement.near.slice() : [],
      avoid: ['action_zone', 'entrance'],
      town: { slots: spec ? spec.placement.slots.slice() : ['street'] },
    },
    interaction,
    requests: [],
  };
  if (contexts.indexOf('world') < 0) delete item.footprint;
  if (contexts.indexOf('town') < 0) delete item.sideView;
  return item;
}

/**
 * Fills missing structure of a (possibly partial, imported) placeable without touching what is there.
 * Returns the same object.
 */
export function normalizePlaceable(item: Loose, refs?: Loose): Loose {
  const t = item;
  if (!t || typeof t !== 'object') return t;
  const arch = t.visual && t.visual.procedural && t.visual.procedural.archetype;
  const base = createPlaceable({ id: t.id, name: t.name, archetype: arch && placeableArchetype(arch) ? arch : undefined, contexts: t.contexts }, refs);
  if (typeof t.schemaVersion !== 'number') t.schemaVersion = 1;
  if (t.status !== 'production') t.status = 'draft';
  if (!Array.isArray(t.contexts) || !t.contexts.length) t.contexts = base.contexts;
  for (const k of ['tags', 'requests']) if (!Array.isArray(t[k])) t[k] = [];
  if (typeof t.description !== 'string') t.description = '';
  if (typeof t.category !== 'string' || !t.category) t.category = base.category;
  if (!t.source || typeof t.source !== 'object') t.source = { kind: arch ? 'procedural' : 'json' };
  if (!t.size || typeof t.size !== 'object') t.size = base.size;
  if (!Array.isArray(t.size.height)) t.size.height = typeof t.size.height === 'number' ? [t.size.height, t.size.height] : base.size.height;
  if (typeof t.size.width !== 'number') t.size.width = base.size.width;
  if (!t.visual || typeof t.visual !== 'object') t.visual = base.visual;
  const v = t.visual;
  if (v.mode !== 'sprite' && v.mode !== 'procedural') v.mode = v.procedural ? 'procedural' : 'sprite';
  if (['standee', 'slotted', 'stacked'].indexOf(v.form) < 0) v.form = 'standee';
  if (!Array.isArray(v.cards)) v.cards = [1, 1];
  if (typeof v.flex !== 'number') v.flex = base.visual.flex;
  if (typeof v.trunk !== 'number') v.trunk = base.visual.trunk;
  if (typeof v.flip !== 'boolean') v.flip = true;
  if (v.procedural && typeof v.procedural === 'object') {
    if (!v.procedural.params || typeof v.procedural.params !== 'object') v.procedural.params = {};
    if (!v.procedural.palette || typeof v.procedural.palette !== 'object') v.procedural.palette = {};
  }
  if (v.mode === 'sprite') {
    if (typeof v.sprite !== 'string') v.sprite = '';
    if (!v.stateSprites || typeof v.stateSprites !== 'object') v.stateSprites = {};
  }
  if (t.contexts.indexOf('world') >= 0 && (!t.footprint || typeof t.footprint !== 'object')) t.footprint = { w: 1, d: 1, blocksMovement: true };
  if (t.contexts.indexOf('town') >= 0 && (!t.sideView || typeof t.sideView !== 'object')) t.sideView = { w: 1, h: Math.max(1, Math.round(((t.size.height[1] || 1) as number) / 1.2)), mount: 'ground' };
  if (!t.placement || typeof t.placement !== 'object') t.placement = base.placement;
  const pl = t.placement;
  const bp = base.placement;
  if (pl.biomes !== 'any' && (!pl.biomes || typeof pl.biomes !== 'object')) pl.biomes = 'any';
  if (!Array.isArray(pl.epochs)) pl.epochs = bp.epochs;
  if (typeof pl.frequency !== 'number') pl.frequency = bp.frequency;
  if (!Array.isArray(pl.bands)) pl.bands = bp.bands;
  if (!Array.isArray(pl.cluster)) pl.cluster = bp.cluster;
  if (typeof pl.spacing !== 'number') pl.spacing = bp.spacing;
  if (typeof pl.maxPerStage !== 'number') pl.maxPerStage = 0;
  if (!Array.isArray(pl.near)) pl.near = [];
  if (!Array.isArray(pl.avoid)) pl.avoid = [];
  if (!pl.town || typeof pl.town !== 'object') pl.town = { slots: bp.town.slots };
  if (!Array.isArray(pl.town.slots)) pl.town.slots = [];
  if (t.interaction === undefined) t.interaction = null;
  if (t.interaction && typeof t.interaction === 'object' && (!t.interaction.params || typeof t.interaction.params !== 'object')) t.interaction.params = {};
  return t;
}

/** Card aspect (width / mid height). */
export function placeableAspect(item: Loose): number {
  const s = item && item.size ? item.size : {};
  const h = Array.isArray(s.height) ? ((Number(s.height[0]) || 1) + (Number(s.height[1]) || Number(s.height[0]) || 1)) / 2 : Number(s.height) || 1;
  return Math.max(0.1, Math.min(8, (Number(s.width) || 1) / Math.max(0.05, h)));
}

/** The states an item moves through: its interaction kind's states, else the states its archetype draws. */
export function placeableStates(item: Loose, catalogue: Loose): string[] {
  const kind = item && item.interaction ? placeableKind(catalogue, item.interaction.kind) : null;
  if (kind && Array.isArray(kind.states) && kind.states.length) return kind.states.slice();
  const arch = item && item.visual && item.visual.procedural ? placeableArchetype(item.visual.procedural.archetype) : null;
  return arch ? arch.states.slice() : [];
}

/** The initial state (interaction.initialState, else the first state, else ''). */
export function placeableInitialState(item: Loose, catalogue: Loose): string {
  const states = placeableStates(item, catalogue);
  const want = item && item.interaction ? item.interaction.initialState : undefined;
  if (typeof want === 'string' && states.indexOf(want) >= 0) return want;
  return states[0] || '';
}

/**
 * What an item looks like in `epoch` and interaction `state`:
 * { mode, archetype, params, palette, style, seed, sprite, aspect, height, width, cards, flex, trunk, form, flip, key }.
 * Epoch overrides (visual.epochs[epoch]) are merged over the base; sprites fall back from state → base.
 */
export function resolvePlaceableLook(item: Loose, epoch: string, state: string): Loose {
  const v = (item && item.visual) || {};
  const ov = v.epochs && epoch && v.epochs[epoch] && typeof v.epochs[epoch] === 'object' ? v.epochs[epoch] : {};
  const mode = ov.mode === 'sprite' || ov.mode === 'procedural' ? ov.mode : v.mode === 'sprite' ? 'sprite' : 'procedural';
  const baseProc = v.procedural || {};
  const ovProc = ov.procedural || {};
  const archetype = ovProc.archetype || baseProc.archetype || '';
  const params = Object.assign({}, baseProc.params || {}, ovProc.params || {});
  const paletteOv = Object.assign({}, baseProc.palette || {}, ovProc.palette || {});
  const styles = placeableStyles();
  const style = typeof ovProc.style === 'string' && styles.indexOf(ovProc.style) >= 0 ? ovProc.style : styles.indexOf(epoch) >= 0 ? epoch : 'fantasy';
  let sprite = '';
  if (mode === 'sprite') {
    const st = state || '';
    const ovStates = ov.stateSprites || {};
    const baseStates = v.stateSprites || {};
    sprite = (st && ovStates[st]) || ov.sprite || (st && baseStates[st]) || v.sprite || '';
  }
  const sz = (item && item.size) || {};
  const height: number[] = Array.isArray(sz.height) ? [Number(sz.height[0]) || 1, Number(sz.height[1]) || Number(sz.height[0]) || 1] : [1, 1];
  const aspect = placeableAspect(item);
  const seed = String(baseProc.seed || (item && item.id) || '');
  const cards: number[] = Array.isArray(v.cards) ? [Math.max(1, Math.round(v.cards[0]) || 1), Math.max(1, Math.round(v.cards[1]) || 1)] : [1, 1];
  return {
    mode,
    archetype,
    params: mode === 'procedural' ? placeableParams(archetype, params) : {},
    palette: mode === 'procedural' ? placeablePalette(archetype, style, paletteOv, state) : null,
    paletteOverrides: paletteOv,
    style,
    seed,
    sprite,
    aspect,
    height,
    width: Number(sz.width) || 1,
    cards: v.form === 'standee' ? [1, 1] : cards,
    flex: Math.max(0, Math.min(1, Number(v.flex) || 0)),
    trunk: Math.max(0, Math.min(1, Number(v.trunk) || 0)),
    form: v.form === 'stacked' ? 'stacked' : v.form === 'slotted' ? 'slotted' : 'standee',
    flip: v.flip !== false,
    key: [mode, archetype, JSON.stringify(params), JSON.stringify(paletteOv), style, state, sprite, aspect.toFixed(3), seed].join('|'),
  };
}

/**
 * The cutout-like record the preview renders for an item (same fields as a foliage cutout, plus `palette`,
 * `design` input and `sprite`). `id` is unique per item / epoch / state so textures cache separately.
 */
export function placeableCutout(item: Loose, epoch: string, state: string): Loose {
  const look = resolvePlaceableLook(item, epoch, state);
  return {
    id: 'placeable:' + String(item && item.id) + '|' + epoch + '|' + state + '|' + look.key.length + ':' + hashLook(look.key),
    placeableId: item && item.id,
    kind: 'placeable',
    tint: 'rock',
    overlayAffinity: 0.55,
    sprite: look.sprite,
    mode: look.mode,
    height: look.height,
    cards: look.cards,
    flex: look.flex,
    trunk: look.trunk,
    form: look.form === 'standee' ? 'slotted' : look.form,
    flip: look.flip,
    palette: look.palette,
    design: look.mode === 'procedural' ? { archetype: look.archetype, params: look.params, style: look.style, state, aspect: look.aspect, seed: look.seed } : null,
    aspect: look.aspect,
  };
}

function hashLook(s: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
}

/** Every sprite path an item references (base, states, epoch overrides). */
export function placeableSpritePaths(item: Loose): string[] {
  const out: string[] = [];
  const add = (p: unknown) => {
    if (typeof p === 'string' && p && out.indexOf(p) < 0) out.push(p);
  };
  const v = (item && item.visual) || {};
  add(v.sprite);
  for (const k of Object.keys(v.stateSprites || {})) add(v.stateSprites[k]);
  for (const e of Object.keys(v.epochs || {})) {
    const ov = v.epochs[e] || {};
    add(ov.sprite);
    for (const k of Object.keys(ov.stateSprites || {})) add(ov.stateSprites[k]);
  }
  return out;
}

/** The sprite path a slot should be written to: Placeables/<id>/<slot file>. */
export function placeableSlotPath(itemId: string, slot: Loose): string {
  const s = slot || {};
  const parts: string[] = [];
  if (s.epoch) parts.push(String(s.epoch));
  parts.push(s.state ? String(s.state) : 'base');
  return 'Placeables/' + itemId + '/' + parts.join('_');
}

/** Sets the sprite of a slot `{ epoch?, state? }` on the item (switching that look to sprite mode). */
export function setPlaceableSlotSprite(item: Loose, slot: Loose, spritePath: string): Loose {
  const s = slot || {};
  const v = item.visual || (item.visual = {});
  if (s.epoch) {
    v.epochs = v.epochs || {};
    const ov = v.epochs[s.epoch] || (v.epochs[s.epoch] = {});
    ov.mode = 'sprite';
    if (s.state) (ov.stateSprites = ov.stateSprites || {})[s.state] = spritePath;
    else ov.sprite = spritePath;
  } else {
    if (v.mode !== 'sprite') {
      v.mode = 'sprite';
      if (!v.flex && v.flex !== 0) v.flex = 0.05;
    }
    if (s.state) (v.stateSprites = v.stateSprites || {})[s.state] = spritePath;
    else v.sprite = spritePath;
  }
  return item;
}

/** Art slots an item needs: the base look for every listed epoch, plus each visual state. */
export function placeableArtSlots(item: Loose, catalogue: Loose): Loose[] {
  const epochs: string[] = item && item.placement && Array.isArray(item.placement.epochs) ? item.placement.epochs : [];
  const kind = item && item.interaction ? placeableKind(catalogue, item.interaction.kind) : null;
  const states: string[] = placeableStates(item, catalogue);
  const visual = !!(kind ? kind.visualStates : states.length);
  const initial = placeableInitialState(item, catalogue);
  const out: Loose[] = [];
  for (const e of epochs) {
    out.push({ epoch: e, state: '', label: 'Base look · ' + e });
    if (visual) for (const s of states) if (s !== initial) out.push({ epoch: e, state: s, label: s + ' · ' + e });
  }
  return out;
}

/** Whether a slot has art: procedural archetypes that draw the state, or an existing sprite. */
export function placeableSlotHasArt(item: Loose, slot: Loose, refs: Loose): Loose {
  const look = resolvePlaceableLook(item, slot.epoch, slot.state);
  if (look.mode === 'procedural') {
    const arch = placeableArchetype(look.archetype);
    if (!arch) return { ok: false, why: 'unknown archetype "' + look.archetype + '"' };
    if (slot.state && arch.states.indexOf(slot.state) < 0) return { ok: false, why: 'the ' + arch.label.toLowerCase() + ' archetype does not draw "' + slot.state + '"; add an image for it' };
    return { ok: true, why: 'procedural (' + arch.label + ')' };
  }
  if (!look.sprite) return { ok: false, why: 'no image yet' };
  // a state that falls back to the base sprite does not count as its own art
  const v = item.visual || {};
  const ov = (v.epochs && v.epochs[slot.epoch]) || {};
  if (slot.state) {
    const own = (ov.stateSprites && ov.stateSprites[slot.state]) || (v.stateSprites && v.stateSprites[slot.state]);
    if (!own) return { ok: false, why: 'no image for "' + slot.state + '"' };
  }
  const sprites = refs && refs.sprites;
  if (sprites && !sprites[look.sprite]) return { ok: false, why: 'image ' + look.sprite + '.png is missing' };
  return { ok: true, why: look.sprite + '.png' };
}

function paramRequired(spec: Loose, params: Loose): boolean {
  if (!spec) return false;
  if (spec.required) return true;
  if (spec.requiredWhen && typeof spec.requiredWhen === 'object') {
    for (const k of Object.keys(spec.requiredWhen)) {
      const want = spec.requiredWhen[k];
      const have = params && params[k] !== undefined ? params[k] : undefined;
      if (have !== want) return false;
    }
    return true;
  }
  return false;
}

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);
}

/** What is still missing before the item can ship. `ready` = no blocking check fails. */
export function placeableCompleteness(item: Loose, catalogue: Loose, refs: Loose): Loose {
  const checks: PlaceableCheck[] = [];
  const add = (c: PlaceableCheck) => checks.push(c);
  const t = item || {};
  const contexts: string[] = Array.isArray(t.contexts) ? t.contexts : [];
  add({ id: 'data:name', kind: 'data', label: 'Name', ok: typeof t.name === 'string' && !!t.name.trim(), blocking: true, path: 'name' });
  add({ id: 'data:description', kind: 'data', label: 'Description (used by prompts and tooltips)', ok: typeof t.description === 'string' && t.description.trim().length >= 12, blocking: true, path: 'description', detail: 'at least a short sentence' });
  if (contexts.indexOf('world') >= 0) {
    const f = t.footprint;
    add({ id: 'data:footprint', kind: 'data', label: 'Grid footprint (world)', ok: !!f && Number.isInteger(f.w) && Number.isInteger(f.d) && f.w > 0 && f.d > 0, blocking: true, path: 'footprint' });
  }
  if (contexts.indexOf('town') >= 0) {
    const s = t.sideView;
    add({ id: 'data:sideView', kind: 'data', label: 'Side-view size & mount (town)', ok: !!s && Number.isInteger(s.w) && Number.isInteger(s.h) && s.w > 0 && s.h > 0 && !!s.mount, blocking: true, path: 'sideView' });
  }
  const pl = t.placement || {};
  add({ id: 'data:epochs', kind: 'data', label: 'Epochs it appears in', ok: Array.isArray(pl.epochs) && pl.epochs.length > 0, blocking: true, path: 'placement.epochs' });
  const biomesOk = pl.biomes === 'any' || (!!pl.biomes && typeof pl.biomes === 'object' && Object.keys(pl.biomes).some((k) => Number(pl.biomes[k]) > 0));
  add({ id: 'data:biomes', kind: 'data', label: 'Biomes it appears in', ok: biomesOk, blocking: true, path: 'placement.biomes' });
  if (contexts.indexOf('world') >= 0) add({ id: 'data:bands', kind: 'data', label: 'Stage bands (where it scatters in the wild)', ok: Array.isArray(pl.bands) && pl.bands.length > 0, blocking: true, path: 'placement.bands' });
  if (contexts.indexOf('town') >= 0) add({ id: 'data:slots', kind: 'data', label: 'Town slots (where it goes in a town)', ok: !!pl.town && Array.isArray(pl.town.slots) && pl.town.slots.length > 0, blocking: true, path: 'placement.town.slots' });
  // interaction
  const inter = t.interaction;
  if (inter && typeof inter === 'object') {
    const kind = placeableKind(catalogue, inter.kind);
    if (!kind) add({ id: 'data:interaction', kind: 'data', label: 'Interaction kind', ok: false, blocking: true, path: 'interaction.kind', detail: 'unknown kind "' + inter.kind + '"' });
    else {
      const params = inter.params || {};
      for (const pid of Object.keys(kind.params || {})) {
        const spec = kind.params[pid];
        if (!paramRequired(spec, params)) continue;
        add({ id: 'data:interaction.' + pid, kind: 'data', label: kind.label + ': ' + (spec.label || pid), ok: !isBlank(params[pid]), blocking: true, path: 'interaction.params.' + pid });
      }
      if (kind.needsTrigger) {
        const tr = inter.trigger || {};
        add({ id: 'data:trigger', kind: 'data', label: kind.label + ': trigger (event, flags or note)', ok: !isBlank(tr.eventId) || !isBlank(tr.setsFlags) || !isBlank(tr.note), blocking: true, path: 'interaction.trigger' });
      }
      const unityDone = (t.requests || []).some((r: Loose) => r && r.kind === 'unity' && r.status === 'done');
      const handoff = kind.handoff || {};
      const known = [handoff.hotspot && 'hot spot ' + handoff.hotspot, handoff.prefab && 'prefab ' + handoff.prefab, handoff.puppetProp && 'puppet prop ' + handoff.puppetProp, handoff.townSpot && 'town spot ' + handoff.townSpot].filter(Boolean).join(', ');
      add({ id: 'unity:handler', kind: 'unity', label: 'Unity handler for "' + kind.label + '"', ok: unityDone, blocking: false, path: 'interaction', detail: unityDone ? 'marked done' : 'hand it off with a Unity prompt' + (known ? ' (the game already knows: ' + known + ')' : '') });
    }
  }
  // art
  for (const slot of placeableArtSlots(t, catalogue)) {
    const has = placeableSlotHasArt(t, slot, refs);
    add({ id: 'art:' + slot.epoch + ':' + (slot.state || 'base'), kind: 'art', label: 'Art — ' + slot.label, ok: !!has.ok, blocking: true, detail: has.why, path: 'visual', epoch: slot.epoch, state: slot.state });
  }
  const open = (t.requests || []).filter((r: Loose) => r && r.status === 'open');
  if (open.length) add({ id: 'requests:open', kind: 'data', label: open.length + ' open request' + (open.length === 1 ? '' : 's') + ' to other agents', ok: false, blocking: false, path: 'requests' });
  const blockingFailed = checks.filter((c) => c.blocking && !c.ok);
  const done = checks.filter((c) => c.ok).length;
  return { checks, ready: blockingFailed.length === 0, done, total: checks.length, missing: blockingFailed.map((c) => c.label) };
}

/** Validates an item (never throws). Errors block saving as production. */
export function validatePlaceable(item: Loose, catalogue: Loose, refs: Loose): Loose {
  const issues: PlaceableIssue[] = [];
  const err = (p: string, m: string) => issues.push({ path: p, message: m, severity: 'error' });
  const warn = (p: string, m: string) => issues.push({ path: p, message: m, severity: 'warning' });
  const info = (p: string, m: string) => issues.push({ path: p, message: m, severity: 'info' });
  const finish = () => {
    const errors = issues.filter((i) => i.severity === 'error');
    return { valid: errors.length === 0, errors, warnings: issues.filter((i) => i.severity === 'warning'), infos: issues.filter((i) => i.severity === 'info'), issues };
  };
  const t = item;
  if (!t || typeof t !== 'object' || Array.isArray(t)) {
    err('', 'a placeable must be an object');
    return finish();
  }
  const ids = (name: string): string[] | null => (refs && Array.isArray(refs[name]) ? refs[name].map((r: Loose) => (r && typeof r === 'object' ? r.id : r)) : null);
  if (typeof t.schemaVersion !== 'number') err('schemaVersion', 'schemaVersion must be a number');
  if (!placeableSlug(t.id)) err('id', 'id must be a slug (lowercase letters, digits and _, starting with a letter or digit)');
  if (typeof t.name !== 'string' || !t.name.trim()) warn('name', 'no name yet');
  if (t.status !== 'draft' && t.status !== 'production') err('status', 'status must be draft or production');
  const ctxs = catalogue && Array.isArray(catalogue.contexts) ? catalogue.contexts : [];
  if (!Array.isArray(t.contexts) || !t.contexts.length) err('contexts', 'pick at least one context (world, town)');
  else {
    t.contexts.forEach((c: Loose, i: number) => {
      const def = lookupList(ctxs, c);
      if (ctxs.length && !def) err('contexts[' + i + ']', 'unknown context "' + c + '"');
      else if (def && def.enabled === false) warn('contexts[' + i + ']', def.label + ' items are planned but not placed yet');
    });
  }
  if (catalogue && Array.isArray(catalogue.categories) && !lookupList(catalogue.categories, t.category)) err('category', 'unknown category "' + t.category + '"');
  if (!Array.isArray(t.tags) || t.tags.some((x: Loose) => typeof x !== 'string')) err('tags', 'tags must be a list of strings');
  if (typeof t.description !== 'string') err('description', 'description must be text');
  else if (!t.description.trim()) warn('description', 'no description yet (prompts and tooltips use it)');
  // size
  const sz = t.size;
  if (!sz || typeof sz !== 'object') err('size', 'size { height: [min, max], width } is required');
  else {
    const h = sz.height;
    if (!Array.isArray(h) || h.length !== 2 || !h.every((x: Loose) => typeof x === 'number' && x >= 0.05 && x <= 30)) err('size.height', 'height must be [min, max] between 0.05 and 30 units');
    else if (h[0] > h[1]) err('size.height', 'height min is above max');
    if (typeof sz.width !== 'number' || !(sz.width >= 0.05 && sz.width <= 40)) err('size.width', 'width must be 0.05–40 units');
  }
  // visual
  const v = t.visual;
  if (!v || typeof v !== 'object') err('visual', 'visual is required');
  else {
    if (v.mode !== 'procedural' && v.mode !== 'sprite') err('visual.mode', 'mode must be procedural or sprite');
    if (['standee', 'slotted', 'stacked'].indexOf(v.form) < 0) err('visual.form', 'form must be standee, slotted or stacked');
    if (!Array.isArray(v.cards) || v.cards.length !== 2 || !v.cards.every((x: Loose) => Number.isInteger(x) && x >= 1 && x <= 4) || v.cards[0] > v.cards[1]) err('visual.cards', 'cards must be [min, max] whole numbers 1–4');
    if (typeof v.flex !== 'number' || v.flex < 0 || v.flex > 1) err('visual.flex', 'flex must be 0–1');
    if (typeof v.trunk !== 'number' || v.trunk < 0 || v.trunk > 1) err('visual.trunk', 'trunk must be 0–1');
    const checkProc = (proc: Loose, path: string, partial: boolean) => {
      if (!proc || typeof proc !== 'object') {
        if (!partial) err(path, 'procedural look needs { archetype, params, palette }');
        return;
      }
      if (proc.archetype !== undefined || !partial) {
        const spec = placeableArchetype(proc.archetype);
        if (!spec) err(path + '.archetype', 'unknown archetype "' + proc.archetype + '"');
        else if (proc.params && typeof proc.params === 'object') {
          for (const k of Object.keys(proc.params)) if (!spec.params.some((p) => p.id === k)) warn(path + '.params.' + k, 'the ' + spec.label + ' archetype has no "' + k + '" setting');
        }
      }
      if (proc.style !== undefined && placeableStyles().indexOf(proc.style) < 0) err(path + '.style', 'style must be one of ' + placeableStyles().join(', '));
      if (proc.palette && typeof proc.palette === 'object') {
        for (const k of Object.keys(proc.palette)) {
          if (['main', 'trim', 'accent', 'detail'].indexOf(k) < 0) warn(path + '.palette.' + k, 'unknown palette role "' + k + '" (main, trim, accent, detail)');
          else if (!isHexColor(proc.palette[k]) || String(proc.palette[k]).length !== 7) err(path + '.palette.' + k, 'colour must be #RRGGBB');
        }
      }
    };
    if (v.mode === 'procedural') checkProc(v.procedural, 'visual.procedural', false);
    else if (v.procedural) checkProc(v.procedural, 'visual.procedural', true);
    const spritesIdx = refs && refs.sprites;
    const checkSprite = (p: unknown, path: string) => {
      if (p === undefined || p === '') return;
      if (typeof p !== 'string' || /\.\.|^[/\\]|\.png$/i.test(p)) err(path, 'sprite must be a path under the sprite roots without ".png" (e.g. Placeables/<id>/base)');
      else if (spritesIdx && !spritesIdx[p]) warn(path, p + '.png was not found');
    };
    if (v.mode === 'sprite') {
      if (!v.sprite) warn('visual.sprite', 'no image yet — import one or request art');
      checkSprite(v.sprite, 'visual.sprite');
    }
    for (const k of Object.keys(v.stateSprites || {})) checkSprite(v.stateSprites[k], 'visual.stateSprites.' + k);
    if (v.epochs !== undefined) {
      if (!v.epochs || typeof v.epochs !== 'object' || Array.isArray(v.epochs)) err('visual.epochs', 'epochs must be an object keyed by epoch id');
      else {
        const epochs = placeableEpochIds(refs);
        for (const e of Object.keys(v.epochs)) {
          const ov = v.epochs[e];
          if (epochs.indexOf(e) < 0) err('visual.epochs.' + e, 'unknown epoch "' + e + '"');
          if (!ov || typeof ov !== 'object') continue;
          if (ov.mode !== undefined && ov.mode !== 'sprite' && ov.mode !== 'procedural') err('visual.epochs.' + e + '.mode', 'mode must be procedural or sprite');
          if (ov.procedural) checkProc(ov.procedural, 'visual.epochs.' + e + '.procedural', true);
          checkSprite(ov.sprite, 'visual.epochs.' + e + '.sprite');
          for (const k of Object.keys(ov.stateSprites || {})) checkSprite(ov.stateSprites[k], 'visual.epochs.' + e + '.stateSprites.' + k);
        }
      }
    }
  }
  // footprint / side view
  const ctx: string[] = Array.isArray(t.contexts) ? t.contexts : [];
  if (t.footprint !== undefined) {
    const f = t.footprint;
    if (!f || !Number.isInteger(f.w) || !Number.isInteger(f.d) || f.w < 1 || f.w > 8 || f.d < 1 || f.d > 8) err('footprint', 'footprint w / d must be whole numbers 1–8 (bricks)');
    else if (typeof f.blocksMovement !== 'boolean') err('footprint.blocksMovement', 'blocksMovement must be true or false');
  } else if (ctx.indexOf('world') >= 0) warn('footprint', 'in-world items need a grid footprint');
  if (t.sideView !== undefined) {
    const s = t.sideView;
    const mounts = catalogue && Array.isArray(catalogue.mounts) ? catalogue.mounts : null;
    if (!s || !Number.isInteger(s.w) || !Number.isInteger(s.h) || s.w < 1 || s.w > 12 || s.h < 1 || s.h > 12) err('sideView', 'side view w / h must be whole numbers 1–12 (bricks)');
    else if (mounts && !lookupList(mounts, s.mount)) err('sideView.mount', 'unknown mount "' + s.mount + '"');
  } else if (ctx.indexOf('town') >= 0) warn('sideView', 'in-town items need a side-view size');
  // placement
  const pl = t.placement;
  if (!pl || typeof pl !== 'object') err('placement', 'placement is required');
  else {
    const biomes = ids('biomes');
    if (pl.biomes !== 'any') {
      if (!pl.biomes || typeof pl.biomes !== 'object' || Array.isArray(pl.biomes)) err('placement.biomes', 'biomes must be "any" or { biomeId: weight }');
      else {
        for (const b of Object.keys(pl.biomes)) {
          if (biomes && biomes.indexOf(b) < 0) err('placement.biomes.' + b, 'unknown biome "' + b + '"');
          const w = pl.biomes[b];
          if (typeof w !== 'number' || w < 0 || w > 10) err('placement.biomes.' + b, 'biome weight must be 0–10');
        }
      }
    }
    const epochs = placeableEpochIds(refs);
    if (!Array.isArray(pl.epochs)) err('placement.epochs', 'epochs must be a list');
    else pl.epochs.forEach((e: Loose, i: number) => { if (epochs.indexOf(e) < 0) err('placement.epochs[' + i + ']', 'unknown epoch "' + e + '"'); });
    if (typeof pl.frequency !== 'number' || pl.frequency < 0 || pl.frequency > 1) err('placement.frequency', 'frequency must be 0–1');
    const bands = ['back', 'mid', 'ground', 'front'];
    if (!Array.isArray(pl.bands)) err('placement.bands', 'bands must be a list');
    else pl.bands.forEach((b: Loose, i: number) => { if (bands.indexOf(b) < 0) err('placement.bands[' + i + ']', 'band must be back, mid, ground or front'); });
    if (!Array.isArray(pl.cluster) || pl.cluster.length !== 2 || !pl.cluster.every((x: Loose) => Number.isInteger(x) && x >= 1 && x <= 8) || pl.cluster[0] > pl.cluster[1]) err('placement.cluster', 'cluster must be [min, max] whole numbers 1–8');
    if (typeof pl.spacing !== 'number' || pl.spacing < 0 || pl.spacing > 40) err('placement.spacing', 'spacing must be 0–40 units');
    if (!Number.isInteger(pl.maxPerStage) || pl.maxPerStage < 0) err('placement.maxPerStage', 'maxPerStage must be a whole number (0 = no limit)');
    const near = catalogue && Array.isArray(catalogue.nearTags) ? catalogue.nearTags : null;
    const avoid = catalogue && Array.isArray(catalogue.avoidTags) ? catalogue.avoidTags : null;
    (Array.isArray(pl.near) ? pl.near : []).forEach((x: Loose, i: number) => { if (near && !lookupList(near, x)) warn('placement.near[' + i + ']', 'unknown near tag "' + x + '"'); });
    (Array.isArray(pl.avoid) ? pl.avoid : []).forEach((x: Loose, i: number) => { if (avoid && !lookupList(avoid, x)) warn('placement.avoid[' + i + ']', 'unknown avoid tag "' + x + '"'); });
    const slots = catalogue && Array.isArray(catalogue.townSlots) ? catalogue.townSlots : null;
    if (!pl.town || !Array.isArray(pl.town.slots)) err('placement.town.slots', 'town slots must be a list');
    else pl.town.slots.forEach((x: Loose, i: number) => { if (slots && !lookupList(slots, x)) err('placement.town.slots[' + i + ']', 'unknown town slot "' + x + '"'); });
    if (pl.when !== undefined) {
      const w = pl.when;
      if (!w || typeof w !== 'object' || !Array.isArray(w.flags || []) || !Array.isArray(w.notFlags || [])) err('placement.when', 'when must be { flags: [], notFlags: [] }');
    }
  }
  // interaction
  const inter = t.interaction;
  if (inter !== null && inter !== undefined) {
    if (typeof inter !== 'object') err('interaction', 'interaction must be an object or null');
    else {
      const kind = placeableKind(catalogue, inter.kind);
      if (!kind) err('interaction.kind', 'unknown interaction kind "' + inter.kind + '"');
      else {
        const params = inter.params && typeof inter.params === 'object' ? inter.params : {};
        for (const pid of Object.keys(params)) {
          const spec = kind.params ? kind.params[pid] : null;
          const path = 'interaction.params.' + pid;
          const val = params[pid];
          if (!spec) {
            warn(path, kind.label + ' has no "' + pid + '" setting');
            continue;
          }
          if (val === undefined || val === null || val === '') continue;
          if (spec.type === 'int' && (!Number.isInteger(val) || (typeof spec.min === 'number' && val < spec.min) || (typeof spec.max === 'number' && val > spec.max))) err(path, (spec.label || pid) + ' must be a whole number' + (typeof spec.min === 'number' ? ' ' + spec.min + '–' + spec.max : ''));
          else if (spec.type === 'number' && typeof val !== 'number') err(path, (spec.label || pid) + ' must be a number');
          else if (spec.type === 'bool' && typeof val !== 'boolean') err(path, (spec.label || pid) + ' must be true or false');
          else if ((spec.type === 'text' || spec.type === 'string' || spec.type === 'flag') && typeof val !== 'string') err(path, (spec.label || pid) + ' must be text');
          else if (spec.type === 'enum' && (spec.options || []).indexOf(val) < 0) err(path, (spec.label || pid) + ' must be one of ' + (spec.options || []).join(', '));
          else if (spec.type === 'ref') {
            const list = ids(spec.ref);
            if (list && list.indexOf(val) < 0) err(path, 'unknown ' + spec.ref.replace(/s$/, '') + ' "' + val + '"');
          }
        }
        const states = Array.isArray(kind.states) ? kind.states : [];
        if (inter.initialState !== undefined && inter.initialState !== '' && states.indexOf(inter.initialState) < 0) err('interaction.initialState', 'initial state must be one of ' + (states.join(', ') || '(none)'));
        const tr = inter.trigger;
        if (tr !== undefined && tr !== null) {
          if (typeof tr !== 'object') err('interaction.trigger', 'trigger must be { eventId?, setsFlags?, note? }');
          else {
            const events = ids('events');
            if (tr.eventId && events && events.indexOf(tr.eventId) < 0) err('interaction.trigger.eventId', 'unknown event "' + tr.eventId + '"');
            if (tr.setsFlags !== undefined && (!Array.isArray(tr.setsFlags) || tr.setsFlags.some((f: Loose) => typeof f !== 'string' || !f))) err('interaction.trigger.setsFlags', 'setsFlags must be a list of flag names');
          }
        }
      }
    }
  }
  if (!Array.isArray(t.requests)) err('requests', 'requests must be a list');
  else t.requests.forEach((r: Loose, i: number) => {
    if (!r || ['art', 'data', 'unity', 'batch'].indexOf(r.kind) < 0 || ['open', 'done'].indexOf(r.status) < 0) err('requests[' + i + ']', 'request needs kind (art, data, unity, batch) and status (open, done)');
  });
  if (t.status === 'production') {
    const c = placeableCompleteness(t, catalogue, refs);
    for (const check of c.checks) if (check.blocking && !check.ok) err(check.path || '', 'production items must be complete: ' + check.label + (check.detail ? ' (' + check.detail + ')' : ''));
  } else {
    info('status', 'draft — never exported or used by the world builder');
  }
  return finish();
}

/** Library row for an item. */
export function placeableSummary(item: Loose, validation: Loose, completeness: Loose): Loose {
  const t = item || {};
  const v = t.visual || {};
  return {
    id: t.id,
    name: t.name,
    status: t.status,
    contexts: Array.isArray(t.contexts) ? t.contexts.slice() : [],
    category: t.category,
    mode: v.mode,
    archetype: v.procedural ? v.procedural.archetype : null,
    interaction: t.interaction ? t.interaction.kind : null,
    errorCount: validation ? validation.errors.length : 0,
    warningCount: validation ? validation.warnings.length : 0,
    ready: completeness ? completeness.ready : false,
    done: completeness ? completeness.done : 0,
    total: completeness ? completeness.total : 0,
    needsArt: completeness ? completeness.checks.some((c: Loose) => c.kind === 'art' && !c.ok) : false,
    openRequests: (t.requests || []).filter((r: Loose) => r && r.status === 'open').length,
  };
}

/**
 * Which town layouts / dressing lists use each placeable: `{ id: ['town:<layout>', 'dressing:<biome>/<scene>'] }`.
 */
export function placeableUsage(towns: Loose[], dressing: Loose): Loose {
  const out: Loose = {};
  const add = (id: unknown, where: string) => {
    if (typeof id !== 'string' || !id) return;
    const list = out[id] || (out[id] = []);
    if (list.indexOf(where) < 0) list.push(where);
  };
  for (const t of Array.isArray(towns) ? towns : []) {
    if (!t || !Array.isArray(t.props)) continue;
    for (const p of t.props) if (p) add(p.placeableId, 'town:' + t.id);
  }
  const biomes = dressing && dressing.biomes ? dressing.biomes : {};
  for (const b of Object.keys(biomes)) {
    for (const scene of ['wild', 'town']) {
      const s = biomes[b] && biomes[b][scene];
      if (s && Array.isArray(s.entries)) for (const e of s.entries) if (e) add(e.id, 'dressing:' + b + '/' + scene);
    }
  }
  return out;
}

/** Paths (depth ≤ 3) whose values differ between two items — for import previews. */
export function placeableDiff(a: Loose, b: Loose): string[] {
  const out: string[] = [];
  function walk(x: Loose, y: Loose, path: string, depth: number) {
    const ox = x && typeof x === 'object' && !Array.isArray(x);
    const oy = y && typeof y === 'object' && !Array.isArray(y);
    if (depth < 3 && ox && oy) {
      const keys: string[] = [];
      for (const k of Object.keys(x)) if (keys.indexOf(k) < 0) keys.push(k);
      for (const k of Object.keys(y)) if (keys.indexOf(k) < 0) keys.push(k);
      for (const k of keys) walk(x[k], y[k], path ? path + '.' + k : k, depth + 1);
      return;
    }
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push(path || '(root)');
  }
  walk(a, b, '', 0);
  return out;
}

/**
 * Parses JSON text (or an already parsed value) into import entries `{ item, images }`. Accepts a single item,
 * a list, `{ placeables: [...] }` and agent bundles `{ placeable, images }` / `{ placeables, images: { id: {...} } }`.
 * Image keys: `base`, `state:<s>`, `epoch:<e>`, `epoch:<e>:state:<s>`; values are data URLs (PNG / JPEG).
 */
export function parsePlaceableImport(input: unknown): Loose {
  const errors: string[] = [];
  let data: Loose = input;
  if (typeof input === 'string') {
    const raw = input.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try {
      data = JSON.parse(raw);
    } catch (e) {
      const start = raw.indexOf('{');
      const end = raw.lastIndexOf('}');
      try {
        data = start >= 0 && end > start ? JSON.parse(raw.slice(start, end + 1)) : undefined;
      } catch (e2) {
        data = undefined;
      }
      if (data === undefined) {
        errors.push('Not valid JSON: ' + String((e as Loose) && (e as Loose).message ? (e as Loose).message : e));
        return { entries: [], errors };
      }
    }
  }
  const entries: Loose[] = [];
  const isItem = (x: Loose) => !!x && typeof x === 'object' && !Array.isArray(x) && (typeof x.id === 'string' || typeof x.name === 'string') && (x.visual !== undefined || x.contexts !== undefined || x.placement !== undefined || x.size !== undefined || x.description !== undefined || x.interaction !== undefined);
  const cleanImages = (imgs: Loose, path: string): Loose => {
    const out: Loose = {};
    if (!imgs || typeof imgs !== 'object') return out;
    for (const k of Object.keys(imgs)) {
      const val = imgs[k];
      if (!/^(base|state:[a-z0-9_]+|epoch:[a-z0-9_]+(:state:[a-z0-9_]+)?)$/.test(k)) {
        errors.push(path + ': unknown image slot "' + k + '" (use base, state:<s>, epoch:<e>, epoch:<e>:state:<s>)');
        continue;
      }
      if (typeof val !== 'string' || !/^data:image\/(png|jpe?g);base64,/i.test(val)) {
        errors.push(path + ': image "' + k + '" must be a data:image/png;base64,… URL');
        continue;
      }
      out[k] = val;
    }
    return out;
  };
  // inside an explicit wrapper ({ placeable } / { placeables }) an id is enough: agents may answer with a partial item
  const push = (x: Loose, images: Loose, path: string, wrapped?: boolean) => {
    const ok = wrapped ? !!x && typeof x === 'object' && !Array.isArray(x) && (typeof x.id === 'string' || typeof x.name === 'string') : isItem(x);
    if (!ok) {
      errors.push(path + ': not a placeable (needs an id or name plus some of visual / contexts / placement / size)');
      return;
    }
    entries.push({ item: x, images: cleanImages(images, path) });
  };
  const visit = (x: Loose, path: string) => {
    if (Array.isArray(x)) {
      x.forEach((y, i) => visit(y, path + '[' + i + ']'));
      return;
    }
    if (!x || typeof x !== 'object') {
      errors.push(path + ': expected an object');
      return;
    }
    if (x.placeable && typeof x.placeable === 'object') {
      push(x.placeable, x.images, path + '.placeable', true);
      return;
    }
    if (Array.isArray(x.placeables)) {
      const imgs = x.images && typeof x.images === 'object' ? x.images : {};
      x.placeables.forEach((p: Loose, i: number) => {
        if (p && p.placeable) visit(p, path + '.placeables[' + i + ']');
        else push(p, p && typeof p.id === 'string' ? imgs[p.id] : null, path + '.placeables[' + i + ']', true);
      });
      return;
    }
    push(x, x.images, path);
  };
  visit(data, '$');
  if (!entries.length && !errors.length) errors.push('Nothing to import.');
  return { entries, errors };
}

/** Splits an image slot key into { epoch?, state? }. */
export function parseImageSlot(key: string): Loose {
  const m = /^(?:epoch:([a-z0-9_]+))?:?(?:state:([a-z0-9_]+))?$/.exec(key === 'base' ? '' : key);
  if (!m) return null;
  const out: Loose = {};
  if (m[1]) out.epoch = m[1];
  if (m[2]) out.state = m[2];
  return out;
}

// ---------------------------------------------------------------------------------------------
// Prompts for other agents
// ---------------------------------------------------------------------------------------------

function promptNameOf(list: Loose, id: string): string {
  const e = lookupList(list, id);
  return e && (e.name || e.label) ? String(e.name || e.label) : id;
}

/** Short description of how an epoch style looks (used by art prompts). */
export function placeableEpochArtNote(epoch: string, refs: Loose): string {
  const e = lookupList(refs && refs.epochs, epoch);
  const name = e && e.name ? e.name + ' (' + epoch + ')' : epoch;
  const looks: Loose = {
    stone_age: 'Stone Age: hand-made from wood, hide, bone, rope and rough stone; chunky, lashed, irregular.',
    fantasy: 'Fantasy: storybook medieval craft — planks, wrought iron, brass fittings, painted cloth, warm lantern light.',
    sci_fi: 'Sci-Fi: clean moulded panels, brushed metal, rounded corners, thin glowing cyan light strips.',
  };
  return name + ' — ' + (looks[epoch] || 'match the epoch: ' + (e && e.description ? e.description : epoch));
}

/**
 * Art prompt (image-generation agent or artist). `opts.slots` limits it to some art slots (default: every
 * missing one, or the base look of every epoch when nothing is missing).
 */
export function placeableArtPrompt(item: Loose, catalogue: Loose, refs: Loose, opts?: Loose): string {
  const o = opts || {};
  const t = item || {};
  const comp = placeableCompleteness(t, catalogue, refs);
  let slots: Loose[] = Array.isArray(o.slots) && o.slots.length ? o.slots : comp.checks.filter((c: Loose) => c.kind === 'art' && !c.ok).map((c: Loose) => ({ epoch: c.epoch, state: c.state }));
  if (!slots.length) slots = placeableArtSlots(t, catalogue).map((s: Loose) => ({ epoch: s.epoch, state: s.state }));
  const style = catalogue && catalogue.artStyle ? catalogue.artStyle : { summary: '', rules: [] };
  const kind = t.interaction ? placeableKind(catalogue, t.interaction.kind) : null;
  const h = Array.isArray(t.size && t.size.height) ? t.size.height : [1, 1];
  const hMid = (h[0] + h[1]) / 2;
  const w = t.size ? t.size.width : 1;
  const px = Math.max(256, Math.min(1024, Math.round(o.pixelHeight || 768)));
  const pxW = Math.round((px * w) / hMid);
  const lines: string[] = [];
  lines.push('Draw game art for "' + (t.name || t.id) + '" — a ' + (t.category || 'prop') + ' for EpochDeckbuilder, a papercraft adventure.');
  if (t.description) lines.push('What it is: ' + t.description);
  if (o.single) lines.push('Draw exactly ONE image: the slot listed under DELIVERABLES.');
  lines.push('');
  lines.push('STYLE');
  if (style.summary) lines.push(style.summary);
  for (const r of style.rules || []) lines.push('- ' + r);
  lines.push('');
  lines.push('SIZE & FRAMING');
  lines.push('- Real size in the game: about ' + w.toFixed(2) + ' units wide × ' + hMid.toFixed(2) + ' units tall (the player character is 2.4 units tall).');
  lines.push('- Draw it ' + pxW + ' × ' + px + ' px (width × height), filling the frame edge to edge; the base sits on the bottom edge.');
  if (t.sideView && t.sideView.mount && t.sideView.mount !== 'ground') lines.push('- Mount: ' + t.sideView.mount + ' (' + (lookupList(catalogue && catalogue.mounts, t.sideView.mount) || { description: '' }).description + ')');
  lines.push('');
  lines.push('LOOK PER EPOCH');
  const epochs: string[] = [];
  for (const s of slots) if (s.epoch && epochs.indexOf(s.epoch) < 0) epochs.push(s.epoch);
  for (const e of epochs) {
    const look = resolvePlaceableLook(t, e, '');
    let pal = '';
    if (look.mode === 'procedural' && look.palette) pal = ' Colours: body ' + look.palette.main + ', trim ' + look.palette.trunk + ', accent ' + look.palette.accent + ', detail ' + look.palette.center + '.';
    lines.push('- ' + placeableEpochArtNote(e, refs) + pal);
  }
  if (kind && kind.states && kind.states.length) {
    lines.push('');
    lines.push('STATES (' + kind.label + ')');
    lines.push('The object changes between these states: ' + kind.states.join(' → ') + '. Keep the silhouette, size and position identical between states; only change what the state changes (e.g. the lid, the flame, the lever).');
  }
  if (o.hasReference) {
    lines.push('');
    lines.push('REFERENCE');
    lines.push('The attached image is a rough procedural mock-up: keep its shape, proportions and colour layout, but draw it as finished, detailed art.');
  }
  lines.push('');
  lines.push('DELIVERABLES');
  slots.forEach((s: Loose, i: number) => {
    const file = placeableSlotPath(t.id, { epoch: s.epoch, state: s.state }) + '.png';
    lines.push(i + 1 + '. ' + file + ' — ' + (s.state ? 'state "' + s.state + '"' : 'base look' + (kind && kind.states && kind.states.length ? ' (state "' + placeableInitialState(t, catalogue) + '")' : '')) + ', ' + (s.epoch || 'all epochs'));
  });
  lines.push('');
  lines.push('Each file is one PNG with a transparent background, the object alone, front view, nothing cropped.');
  if (!o.single) lines.push('If you return them as JSON instead, use: {"placeable": {"id": "' + t.id + '"}, "images": {"epoch:<epoch>": "data:image/png;base64,…", "epoch:<epoch>:state:<state>": "data:image/png;base64,…"}}');
  return lines.join('\n');
}

/** Compact field reference for data prompts. */
export function placeableSchemaNotes(catalogue: Loose): string {
  const c = catalogue || {};
  const ids = (list: Loose) => (Array.isArray(list) ? list.map((x: Loose) => x.id).join(', ') : '');
  return [
    'id: slug (lowercase, digits, _). name: display name. status: always "draft".',
    'contexts: any of world (overworld stages), town (side-view town layouts).',
    'category: one of ' + ids(c.categories) + '.',
    'description: one or two sentences — what it is and why it is there.',
    'size: { height: [min, max] units, width: units } — 1 unit ≈ 1 m; the player is 2.4 units tall.',
    'visual: { mode: "procedural" | "sprite", form: "standee" | "slotted" | "stacked", cards: [min, max], flex 0–1 (how much it bends in the wind), trunk 0–1 (rigid share at the base), flip: may be mirrored, procedural: { archetype, params, palette: { main, trim, accent, detail } as #RRGGBB }, epochs: { <epoch>: overrides } }.',
    'footprint (world): { w, d bricks 1–8, blocksMovement }. sideView (town): { w, h bricks 1–12, mount: ' + ids(c.mounts) + ' }. 1 brick = ' + (c.brickUnits || 1.2) + ' units.',
    'placement: { biomes: "any" | { biomeId: weight 0–10 }, epochs: [epoch ids], frequency 0–1, bands (world): back | mid | ground | front, cluster: [min, max] copies together, spacing units, maxPerStage (0 = no limit), near: ' + ids(c.nearTags) + ', avoid: ' + ids(c.avoidTags) + ', town: { slots: ' + ids(c.townSlots) + ' }, when?: { flags: [], notFlags: [] } }.',
    'interaction: null or { kind, params, initialState?, trigger?: { eventId?, setsFlags?: [], note? } }.',
  ].join('\n');
}

/** Interaction kinds as prompt text. */
export function placeableKindNotes(catalogue: Loose): string {
  const out: string[] = [];
  for (const k of (catalogue && catalogue.interactionKinds) || []) {
    const params = Object.keys(k.params || {}).map((pid) => {
      const s = k.params[pid];
      return pid + ' (' + s.type + (s.ref ? ' → ' + s.ref : '') + (s.options ? ': ' + s.options.join('|') : '') + (s.required ? ', required' : '') + ')';
    });
    out.push('- ' + k.id + ': ' + k.description + (params.length ? ' Params: ' + params.join(', ') + '.' : '') + (k.states && k.states.length ? ' States: ' + k.states.join(' → ') + '.' : '') + (k.needsTrigger ? ' Needs a trigger.' : ''));
  }
  return out.join('\n');
}

/** Archetypes as prompt text (for agents that design procedural items). */
export function placeableArchetypeNotes(context?: string): string {
  const out: string[] = [];
  for (const a of placeableArchetypes()) {
    if (context && a.contexts.indexOf(context) < 0) continue;
    const params = a.params.map((p) => p.id + (p.type === 'select' ? ' (' + (p.options || []).join('|') + ')' : p.type === 'bool' ? ' (true|false)' : ' (' + p.min + '–' + p.max + ')'));
    out.push('- ' + a.id + ' [' + a.contexts.join(', ') + ']: ' + a.description + ' Params: ' + params.join(', ') + '.' + (a.states.length ? ' Draws states: ' + a.states.join(', ') + '.' : ''));
  }
  return out.join('\n');
}

/** Reference lists as prompt text. */
export function placeableRefNotes(refs: Loose): string {
  const r = refs || {};
  const list = (name: string, label: string) => {
    const l = Array.isArray(r[name]) ? r[name] : [];
    if (!l.length) return '';
    return label + ': ' + l.map((x: Loose) => (typeof x === 'object' ? x.id + (x.name && x.name !== x.id ? ' (' + x.name + ')' : '') : x)).join(', ');
  };
  return [
    list('epochs', 'Epochs'),
    list('biomes', 'Biomes'),
    list('keyTags', 'Item key tags'),
    list('events', 'Events'),
    list('npcs', 'NPCs'),
    Array.isArray(r.flags) && r.flags.length ? 'Known flags (you may also invent new ones with a prefix:like_this): ' + r.flags.slice(0, 60).join(', ') : '',
  ].filter(Boolean).join('\n');
}

/** Data prompt (LLM agent): fill in / improve the item; it must answer with an agent bundle. */
export function placeableDataPrompt(item: Loose, catalogue: Loose, refs: Loose, opts?: Loose): string {
  const o = opts || {};
  const t = item || {};
  const comp = placeableCompleteness(t, catalogue, refs);
  const missing = comp.checks.filter((c: Loose) => !c.ok && c.kind === 'data');
  const lines: string[] = [];
  lines.push('You are helping build the world of EpochDeckbuilder, a papercraft time-loop adventure that cycles through three epochs (Stone Age, Fantasy, Sci-Fi) across biomes.');
  lines.push('Below is a "placeable" — an item that stands in the world (' + (t.contexts || []).join(' / ') + '). Complete it so it can be placed by the world generator.');
  lines.push('');
  lines.push('FILL IN');
  if (missing.length) for (const m of missing) lines.push('- ' + m.label + (m.detail ? ' (' + m.detail + ')' : '') + (m.path ? ' → ' + m.path : ''));
  else lines.push('- Nothing is missing. Improve the description, tags, placement rules and interaction where it helps the world feel alive.');
  if (o.notes) lines.push('- Notes from the designer: ' + o.notes);
  lines.push('');
  lines.push('RULES');
  lines.push('- Keep "id" exactly "' + t.id + '" and "status": "draft".');
  lines.push('- Do not change "visual" unless asked; never invent sprite paths.');
  lines.push('- Use only the ids listed below for biomes, epochs, events, NPCs, key tags, categories, slots and tags.');
  lines.push('- Answer with JSON only, exactly: {"placeable": { …the complete item… }}');
  lines.push('');
  lines.push('FIELDS');
  lines.push(placeableSchemaNotes(catalogue));
  lines.push('');
  lines.push('INTERACTION KINDS');
  lines.push(placeableKindNotes(catalogue));
  lines.push('');
  lines.push('REFERENCES');
  lines.push(placeableRefNotes(refs));
  lines.push('');
  lines.push('CURRENT ITEM');
  const clean = JSON.parse(JSON.stringify(t));
  delete clean.requests;
  lines.push(JSON.stringify(clean, null, 2));
  return lines.join('\n');
}

/** Unity prompt (coding agent): the prefab and behaviour the game needs for this item. */
export function placeableUnityPrompt(item: Loose, catalogue: Loose, refs: Loose): string {
  const t = item || {};
  const kind = t.interaction ? placeableKind(catalogue, t.interaction.kind) : null;
  const brick = (catalogue && catalogue.brickUnits) || 1.2;
  const lines: string[] = [];
  lines.push('You are working in the EpochDeckbuilder Unity project. Add support for the placeable "' + t.id + '" (' + (t.name || t.id) + ') exported by EpochTools (Stage Studio → Items, data/master/BaseCampaign/placeables/' + t.id + '.json).');
  lines.push('Read docs/unity-importer/STAGE_AGENT_INSTRUCTIONS.md first for the world frame (camera looks down +z, 2D paper-sprite characters, 1 brick = ' + brick + ' units in town layouts).');
  lines.push('');
  lines.push('WHAT IT IS');
  lines.push('- ' + (t.description || '(no description)'));
  lines.push('- Contexts: ' + (t.contexts || []).join(', ') + '. Category: ' + t.category + '.');
  lines.push('- Size: ' + (t.size ? t.size.height.join('–') + ' units tall, ' + t.size.width + ' wide' : '?') + '. Rendered as a die-cut cardboard standee (' + (t.visual ? t.visual.form : 'standee') + ', bends with flex ' + (t.visual ? t.visual.flex : 0) + ' above ' + Math.round((t.visual ? t.visual.trunk : 0) * 100) + '% of its height).');
  if (t.footprint) lines.push('- Stage grid footprint: ' + t.footprint.w + ' × ' + t.footprint.d + ' bricks, ' + (t.footprint.blocksMovement ? 'blocks movement' : 'walk-through') + '.');
  if (t.sideView) lines.push('- Town side view: ' + t.sideView.w + ' × ' + t.sideView.h + ' bricks, mount: ' + t.sideView.mount + '.');
  const sprites = placeableSpritePaths(t);
  lines.push('- Art: ' + (sprites.length ? sprites.map((s) => s + '.png').join(', ') : 'procedural (baked to Placeables/' + t.id + '/<epoch>_<state>.png on export)') + '; pivot = bottom centre.');
  lines.push('');
  if (kind) {
    lines.push('INTERACTION: ' + kind.label + ' (' + kind.id + ')');
    lines.push('- ' + kind.description);
    const params = t.interaction.params || {};
    for (const pid of Object.keys(kind.params || {})) lines.push('- ' + (kind.params[pid].label || pid) + ' (' + pid + '): ' + JSON.stringify(params[pid] !== undefined ? params[pid] : kind.params[pid].default));
    if (kind.states && kind.states.length) lines.push('- States: ' + kind.states.join(' → ') + ' (initial: ' + placeableInitialState(t, catalogue) + ')' + (kind.visualStates ? '; each state has its own sprite.' : '.') + (kind.oneShot ? ' One-shot: it stays in the last state for the rest of the loop.' : ''));
    if (kind.animation) lines.push('- Player animation slot: ' + kind.animation + ' (animation_set.json).');
    const tr = t.interaction.trigger;
    if (tr) lines.push('- Trigger: ' + JSON.stringify(tr) + ' — fire the event / set the flags when it is used.');
    const h = kind.handoff || {};
    if (h.hotspot || h.prefab || h.puppetProp || h.townSpot) lines.push('- Reuse what exists: ' + [h.hotspot && 'hot-spot type "' + h.hotspot + '"', h.prefab && 'puzzle prefab "' + h.prefab + '" (prefabs.json)', h.puppetProp && 'puppet prop "' + h.puppetProp + '" (Sprites/Props/props.json)', h.townSpot && 'town spot kind "' + h.townSpot + '"'].filter(Boolean).join(', ') + '.');
  } else {
    lines.push('INTERACTION: none (decoration only). It only needs a prefab that stands, bends in the wind and respects its footprint.');
  }
  if (t.placement && t.placement.when) lines.push('- Only present while flags ' + JSON.stringify(t.placement.when) + '.');
  lines.push('');
  lines.push('DELIVER');
  lines.push('1. A prefab (or a data-driven placeable renderer) that loads the sprites above per epoch and state.');
  if (kind) lines.push('2. A handler for the "' + kind.id + '" interaction that follows the states and params above and raises the game events / flags.');
  lines.push((kind ? '3' : '2') + '. A short test scene or play-mode test that spawns it in every listed epoch: ' + ((t.placement && t.placement.epochs) || []).join(', ') + '.');
  lines.push('Report back the prefab path so the team can mark the Unity request done.');
  void refs;
  return lines.join('\n');
}

/**
 * Batch brief (LLM agent): propose `count` new draft placeables that dress a place. `ctx` is built by the server:
 * { target: { kind: 'town' | 'monument' | 'biome', id, name, biomeId, epoch?, summary, lore[], details[] },
 *   existing: [{ id, name }] }.
 */
export function placeableBatchPrompt(ctx: Loose, catalogue: Loose, refs: Loose, opts?: Loose): string {
  const c = ctx || {};
  const o = opts || {};
  const target = c.target || {};
  const count = Math.max(1, Math.min(20, Math.round(o.count || 6)));
  const context = target.kind === 'town' ? 'town' : 'world';
  const lines: string[] = [];
  lines.push('You are a world designer for EpochDeckbuilder, a papercraft time-loop adventure through three epochs (Stone Age, Fantasy, Sci-Fi).');
  lines.push('Design ' + count + ' new placeables (' + (context === 'town' ? 'in-town items for a side-view town street' : 'in-world items for overworld stages') + ') that make this place feel lived-in and tell its story.');
  lines.push('');
  lines.push('THE PLACE');
  lines.push('- ' + (target.kind || 'place') + ': ' + (target.name || target.id || '?') + (target.biomeId ? ' (biome: ' + promptNameOf(refs && refs.biomes, target.biomeId) + ')' : '') + (o.epoch ? ' — focus on the ' + promptNameOf(refs && refs.epochs, o.epoch) + ' epoch' : ''));
  if (target.summary) lines.push('- ' + target.summary);
  for (const d of target.details || []) lines.push('- ' + d);
  for (const l of target.lore || []) lines.push('- Lore: ' + l);
  if (o.notes) lines.push('- Designer notes: ' + o.notes);
  lines.push('');
  lines.push('RULES');
  lines.push('- Prefer procedural archetypes (listed below) so items show up immediately; set "visual.mode": "procedural" and pick params / palette. Only use "sprite" mode for things no archetype can draw, and leave "sprite" empty.');
  lines.push('- Give each item a clear purpose. At least a third should have an interaction from the list (readable signs with real text, loot, rest points, obstacles that need an item key tag, switches that set flags…).');
  lines.push('- Use "placement.when" flags for things that only appear in a scenario state (e.g. a crisis).');
  lines.push('- Do not reuse these ids: ' + ((c.existing || []).map((e: Loose) => e.id).join(', ') || '(none)') + '.');
  lines.push('- Every item: "status": "draft", "contexts": ["' + context + '"' + (context === 'town' ? '' : '') + '], placement.biomes including "' + (target.biomeId || 'any') + '".');
  lines.push('- Answer with JSON only: {"placeables": [ …items… ]}');
  lines.push('');
  lines.push('ARCHETYPES (procedural)');
  lines.push(placeableArchetypeNotes(context));
  lines.push('');
  lines.push('FIELDS');
  lines.push(placeableSchemaNotes(catalogue));
  lines.push('');
  lines.push('INTERACTION KINDS');
  lines.push(placeableKindNotes(catalogue));
  lines.push('');
  lines.push('REFERENCES');
  lines.push(placeableRefNotes(refs));
  return lines.join('\n');
}

/** Missing-art / missing-data list recorded on a request. */
export function placeableRequestMissing(item: Loose, catalogue: Loose, refs: Loose, kind: string): string[] {
  const comp = placeableCompleteness(item, catalogue, refs);
  return comp.checks
    .filter((c: Loose) => !c.ok && (kind === 'art' ? c.kind === 'art' : kind === 'unity' ? c.kind === 'unity' : c.kind === 'data'))
    .map((c: Loose) => c.id);
}

export const PLACEABLE_MODEL_FUNCTIONS = [
  placeableSlug, placeableSlugify, placeableUniqueId, lookupList, placeableKind, placeableEpochIds, createPlaceable,
  normalizePlaceable, placeableAspect, placeableStates, placeableInitialState, resolvePlaceableLook, placeableCutout,
  hashLook, placeableSpritePaths, placeableSlotPath, setPlaceableSlotSprite, placeableArtSlots, placeableSlotHasArt,
  paramRequired, isBlank, placeableCompleteness, validatePlaceable, placeableSummary, placeableUsage, placeableDiff,
  parsePlaceableImport, parseImageSlot, promptNameOf, placeableEpochArtNote, placeableArtPrompt, placeableSchemaNotes,
  placeableKindNotes, placeableArchetypeNotes, placeableRefNotes, placeableDataPrompt, placeableUnityPrompt,
  placeableBatchPrompt, placeableRequestMissing,
] as const;

export function placeableModelSource(): string {
  return PLACEABLE_MODEL_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
