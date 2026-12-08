/**
 * "What can I do now?" — the play layer of the world generator (`npm run dev:world-gen` → ▶ What can I do now).
 *
 * Given a generated world (worldGen.ts) and the campaign rules (`ctx`, built by worldStore.playContext), it lists every
 * action the rules define, where it is, what it needs and what it does, and evaluates them against a play state:
 *
 *   state = { epochId, loop, flags: { flag: true }, keyTags: [tag], traits: [trait], landmarks: { id: state }, history }
 *
 * Sources of actions (all existing rules — nothing is invented here):
 *  - world: key items in rooms (pick up → key tag), key-gated obstacles (clear → the branch opens), towns (visit);
 *  - stages (Stage Creator): hot spots and objects with `when` (present while flags hold) and `trigger`
 *    (`setsFlags`, `eventId`, `note`), rest points, loot, enemy spawns, entrances that lead elsewhere;
 *  - monuments: visiting sets the monument's flags; the rolled scenario (needs its key tag) sets its flags;
 *  - towns (town layouts): building doors, eavesdrop perches, placed items (placeable interactions: readable, loot,
 *    switch, obstacle, light, rest, shop, transform…, with their `placement.when`);
 *  - NPCs (placed by worldGen from town / stage / scenario rules): talking plays the line the narrative sim's 3-tier
 *    dialogue rules pick (tier 1 flags + loop, tier 2 traits + item tags, tier 3 epoch crisis) and sets its flags;
 *  - landmarks (epochs.json landmarkTransformations): act with a key tag in the trigger epoch to change state.
 * Quests are progress, not actions: each step needs a flag; the list says which actions can set it.
 *
 * Status of an action: available · one_away (exactly one thing missing) · blocked · done (one-shot done, or nothing
 * new would happen) · hidden (not in the world right now — its `when` flags do not hold).
 *
 * Pure and DOM-free; shipped to the browser so toggling a flag re-evaluates instantly.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

/** A fresh play state: first epoch, loop 1, no flags, no key tags, the default traits, landmarks in their first state. */
export function initialPlayState(world: Loose, ctx: Loose): Loose {
  const c = ctx || {};
  const epochs = (c.epochs || []).slice().sort((a: Loose, b: Loose) => (a.order || 0) - (b.order || 0));
  const landmarks: Loose = {};
  for (const l of playLandmarks(world, c)) landmarks[l.id] = l.initial;
  return { epochId: epochs[0] ? epochs[0].id : 'stone_age', loop: 1, flags: {}, keyTags: [], traits: (c.defaultTraits || ['curious', 'observant']).slice(), landmarks, history: [] };
}

/** Landmarks of the world's biomes (epochs.json biomes[].landmarkIds), each placed in its biome's first spine zone. */
export function playLandmarks(world: Loose, ctx: Loose): Loose[] {
  const out: Loose[] = [];
  const c = ctx || {};
  const zones = (world && world.zones) || [];
  for (const b of (world && world.biomes) || []) {
    const ids = (c.biomeLandmarks && c.biomeLandmarks[b.id]) || [];
    const zone = ((world && world.spine) || []).map((id: string) => zones.find((z: Loose) => z.id === id)).find((z: Loose) => z && z.biomeId === b.id);
    for (const id of ids) {
      const tr = (c.transformations || []).filter((t: Loose) => t.landmarkId === id);
      if (!zone || !tr.length) continue;
      out.push({ id, biomeId: b.id, zoneId: zone.id, initial: tr[0].fromState, transformations: tr });
    }
  }
  return out;
}

function playTitle(id: string): string {
  return String(id || '').replace(/^npc_/, '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

/**
 * Every action the rules define in this world (static: requirements, presence and effects; talk effects are decided
 * at evaluation time by the dialogue rules).
 */
export function worldActions(world: Loose, ctx: Loose): Loose[] {
  const c = ctx || {};
  const w = world || {};
  const out: Loose[] = [];
  const zone = (id: string) => (w.zones || []).find((z: Loose) => z.id === id);
  const add = (a: Loose) => {
    a.requires = a.requires || [];
    a.effects = Object.assign({ setsFlags: [], grantsKeyTags: [] }, a.effects || {});
    out.push(a);
  };
  const reach = (zoneId: string): Loose => ({ kind: 'reach', zoneId });
  const whenReq = (when: Loose) => (when && typeof when === 'object' ? { flags: when.flags || [], notFlags: when.notFlags || [] } : null);
  // ---------------------------------------------------------------- world: key items and obstacles
  for (const it of w.items || []) {
    add({
      id: 'item:' + it.itemId, kind: 'pickup_key', icon: '🔑', source: 'world', label: 'Pick up ' + it.name, detail: 'Key item — gives the key tag ' + it.keyTag + '.',
      place: { kind: 'zone', zoneId: it.zoneId, label: it.zoneId }, requires: [reach(it.zoneId)],
      effects: { grantsKeyTags: [it.keyTag], setsFlags: ['item:' + it.itemId] }, oneShot: true, doneFlag: 'item:' + it.itemId,
    });
  }
  for (const o of w.obstacles || []) {
    const e = (w.edges || []).find((x: Loose) => x.id === o.edgeId);
    if (!e) continue;
    const from = e.to === o.zoneId ? e.from : e.to;
    const vis = o.placeableId && c.placeables ? c.placeables[o.placeableId] : null;
    add({
      id: 'obstacle:' + o.edgeId, kind: 'clear_obstacle', icon: '🪨', source: 'world', label: 'Clear the ' + (vis ? vis.name : 'obstacle') + ' into ' + o.zoneId,
      detail: 'A key-gated obstacle across the branch entrance (needs ' + o.keyTag + ').', place: { kind: 'zone', zoneId: from, label: from, edgeId: o.edgeId },
      requires: [reach(from), { kind: 'keyTag', id: o.keyTag }], effects: { setsFlags: ['world:cleared:' + o.edgeId] }, oneShot: true, doneFlag: 'world:cleared:' + o.edgeId,
    });
  }
  // ---------------------------------------------------------------- towns
  for (const t of w.towns || []) {
    const r = t.resolved;
    if (!r) continue;
    const tplace = (extra: Loose) => Object.assign({ kind: 'town', zoneId: t.zoneId, townGateId: t.id, label: (t.townName || t.layoutId) }, extra || {});
    add({
      id: 'town:' + t.id, kind: 'visit_town', icon: '🏘', source: 'town', label: 'Visit ' + (t.townName || t.layoutId) + (t.state === 'ruined' ? ' (ruined)' : ''),
      detail: 'Enter the town through its gate in ' + t.zoneId + '.', place: tplace(null), requires: [reach(t.zoneId)],
      effects: { setsFlags: ['visited:' + (t.townId || t.id)] }, oneShot: true, doneFlag: 'visited:' + (t.townId || t.id),
    });
    const inTown = { kind: 'flag', id: 'visited:' + (t.townId || t.id) };
    for (const b of r.buildings || []) {
      if (!b.interiorStageId) continue;
      add({
        id: 'enter:' + t.id + ':' + b.id, kind: 'enter', icon: '🚪', source: 'town', label: 'Enter ' + (b.label || b.type), detail: 'Opens the interior stage ' + b.interiorStageId + '.',
        place: tplace({ buildingId: b.id, x: b.x, y: b.y }), requires: [reach(t.zoneId), inTown], effects: { note: 'interior ' + b.interiorStageId }, info: true,
      });
    }
    const rec = c.townRecords && t.townId ? c.townRecords[t.townId] : null;
    for (const s of r.spots || []) {
      if (s.kind !== 'perch') continue;
      const perch = rec && Array.isArray(rec.eavesdropPerches) ? rec.eavesdropPerches.find((p: Loose) => p.id === s.id) : null;
      add({
        id: 'perch:' + t.id + ':' + s.id, kind: 'eavesdrop', icon: '👂', source: 'town', label: 'Eavesdrop: ' + (s.label || s.id),
        detail: perch ? perch.overheardLine : 'An eavesdrop perch (the conversation is defined by the game).',
        place: tplace({ spotId: s.id, x: s.x, y: s.y }), requires: [reach(t.zoneId), inTown].concat(perch && perch.requiredKeyTag ? [{ kind: 'keyTag', id: perch.requiredKeyTag }] : []),
        effects: { setsFlags: perch && perch.setsFlag ? [perch.setsFlag] : [] }, info: !perch,
      });
    }
    for (const p of r.props || []) {
      const item = c.placeables ? c.placeables[p.placeableId] : null;
      if (!item) continue;
      const a = placeableAction(item, c, 'town:' + t.id + ':' + p.id, tplace({ propId: p.id, x: p.x, y: p.y, lift: p.lift || 0 }), [reach(t.zoneId), inTown], p.state);
      if (a) add(a);
    }
  }
  // ---------------------------------------------------------------- authored stages and monuments
  for (const cl of w.clusters || []) {
    const au = cl.authored;
    if (!au) continue;
    const st = c.stages ? c.stages[au.stageId] : null;
    const z0 = cl.zones[0];
    const splace = (extra: Loose) => Object.assign({ kind: 'stage', zoneId: z0, clusterId: cl.id, stageId: au.stageId, label: au.name }, extra || {});
    const there: Loose[] = [reach(z0)];
    const mon = au.isMonument && c.monuments ? c.monuments[au.monumentId] : null;
    if (mon) {
      add({
        id: 'monument:' + cl.id, kind: 'visit_monument', icon: '★', source: 'monument', label: 'Visit ' + au.name, detail: mon.subtitle || 'A monument stage.',
        place: splace(null), requires: there, effects: { setsFlags: (mon.setsFlags || []).slice() }, oneShot: true, doneFlag: 'visited:' + au.monumentId,
      });
      out[out.length - 1].effects.setsFlags.push('visited:' + au.monumentId);
    }
    if (au.scenario) {
      const sc = au.scenario;
      add({
        id: 'scenario:' + cl.id, kind: 'scenario', icon: '✦', source: 'monument', label: sc.title, detail: sc.description + (sc.rewardCardId ? ' Reward: ' + sc.rewardCardId + '.' : ''),
        place: splace(null), requires: there.concat(sc.requiredKeyTag ? [{ kind: 'keyTag', id: sc.requiredKeyTag }] : []),
        effects: { setsFlags: (sc.setsFlags || []).slice() }, oneShot: true, doneFlag: 'scenario:' + sc.id,
      });
      out[out.length - 1].effects.setsFlags.push('scenario:' + sc.id);
    }
    if (!st) continue;
    for (const h of st.hotspots || []) {
      const hp = splace({ hotspotId: h.id, rects: h.rects || [] });
      const label = h.label || playTitle(h.id);
      const presence = whenReq(h.when);
      if (h.trigger && (h.type === 'trigger_zone' || h.type === 'event_trigger' || h.trigger.setsFlags || h.trigger.eventId)) {
        const ev = h.trigger.eventId || (h.params && h.params.eventId);
        add({
          id: 'hotspot:' + cl.id + ':' + h.id, kind: 'trigger', icon: '⚡', source: 'stage', label, detail: (h.trigger.note || '') + (ev ? ' Fires event ' + ev + '.' : ''),
          place: hp, presence, requires: there, effects: { setsFlags: (h.trigger.setsFlags || []).slice(), eventId: ev || null },
        });
      } else if (h.type === 'event_trigger' && h.params && h.params.eventId) {
        add({ id: 'hotspot:' + cl.id + ':' + h.id, kind: 'event', icon: '⚡', source: 'stage', label, detail: 'Entering fires event ' + h.params.eventId + '.', place: hp, presence, requires: there, effects: { eventId: h.params.eventId } });
      } else if (h.type === 'safe_rest') {
        add({ id: 'hotspot:' + cl.id + ':' + h.id, kind: 'rest', icon: '🔥', source: 'stage', label: 'Rest: ' + label, detail: 'A rest point.', place: hp, presence, requires: there, effects: {}, info: true });
      } else if (h.type === 'loot') {
        add({
          id: 'hotspot:' + cl.id + ':' + h.id, kind: 'loot', icon: '🎁', source: 'stage', label: 'Open ' + label + ' (tier ' + ((h.params && h.params.tier) || 1) + ')', detail: 'Loot: the game picks the contents by tier.',
          place: hp, presence, requires: there, effects: { setsFlags: ['opened:' + au.stageId + ':' + h.id] }, oneShot: true, doneFlag: 'opened:' + au.stageId + ':' + h.id,
        });
      } else if (h.type === 'enemy_spawn' && presence) {
        add({ id: 'hotspot:' + cl.id + ':' + h.id, kind: 'danger', icon: '⚔', source: 'stage', label: 'Enemies appear: ' + label, detail: 'An enemy spawn that only exists while its flags hold.', place: hp, presence, requires: there, effects: {}, info: true });
      }
    }
    for (const o of st.objects || []) {
      if (!o.trigger && !o.when) continue;
      const label = o.label || playTitle(o.key || o.type || o.id);
      add({
        id: 'object:' + cl.id + ':' + o.id, kind: o.trigger ? 'use_object' : 'see_object', icon: o.trigger ? '⚙' : '👁', source: 'stage', label: (o.trigger ? 'Use ' : 'See ') + label,
        detail: (o.trigger && o.trigger.note) || (o.key ? 'Special object ' + o.key + '.' : ''), place: splace({ objectId: o.id, rect: { x: o.x, y: o.y, w: o.w, h: o.d } }),
        presence: whenReq(o.when), requires: there, effects: { setsFlags: o.trigger && o.trigger.setsFlags ? o.trigger.setsFlags.slice() : [], eventId: o.trigger ? o.trigger.eventId || null : null }, info: !o.trigger,
      });
    }
    for (const e of st.entrances || []) {
      if (!e.leadsTo) continue;
      add({
        id: 'travel:' + cl.id + ':' + e.id, kind: 'travel', icon: '➜', source: 'stage', label: 'Take ' + playTitle(e.id) + ' to ' + (e.leadsTo.stageId || e.leadsTo.townId),
        detail: 'An entrance that leads to another place.', place: splace({ entranceId: e.id }), presence: whenReq(e.when), requires: there, effects: { note: JSON.stringify(e.leadsTo) }, info: true,
      });
    }
  }
  // ---------------------------------------------------------------- NPCs
  for (const n of w.npcs || []) {
    const npc = n.npcId && c.npcs ? c.npcs[n.npcId] : null;
    const scenario = n.scenarioId ? (w.clusters || []).map((x: Loose) => x.authored && x.authored.scenario).find((s: Loose) => s && s.id === n.scenarioId) : null;
    add({
      id: 'talk:' + n.id, kind: 'talk', icon: '💬', source: 'npc', label: 'Talk to ' + (npc ? npc.name : n.name || 'someone'),
      detail: npc ? (npc.role || '') + (n.wanderer ? ' (wandering far from home)' : '') : scenario ? scenario.description : 'Any NPC the game picks for ' + n.place.label + '.',
      place: Object.assign({}, n.place), npcId: n.npcId, presence: whenReq(n.when),
      requires: [reach(n.place.zoneId)].concat(n.place.townGateId ? [{ kind: 'flag', id: 'visited:' + (((w.towns || []).find((t: Loose) => t.id === n.place.townGateId) || {}).townId || n.place.townGateId) }] : []),
      effects: {}, dialogue: !!npc, info: !npc,
    });
  }
  // ---------------------------------------------------------------- landmarks (epoch transformations)
  for (const l of playLandmarks(w, c)) {
    for (const tr of l.transformations) {
      add({
        id: 'landmark:' + tr.id, kind: 'transform', icon: '⏳', source: 'landmark', label: playTitle(l.id) + ': ' + playTitle(tr.fromState) + ' → ' + playTitle(tr.toState), detail: tr.description,
        place: { kind: 'zone', zoneId: l.zoneId, label: playTitle(l.id) + ' in ' + l.zoneId, landmarkId: l.id },
        requires: [reach(l.zoneId), { kind: 'epoch', id: tr.triggerEpochId }, { kind: 'keyTag', id: tr.requiredActionTag }, { kind: 'landmark', id: l.id, state: tr.fromState }],
        effects: { landmark: { id: l.id, state: tr.toState }, setsFlags: [l.id + ':' + tr.toState] }, oneShot: true, doneFlag: l.id + ':' + tr.toState,
      });
    }
  }
  return out;
}

/** The action a placed item offers (placeable interaction kinds from placeable-catalogue.json). */
export function placeableAction(item: Loose, ctx: Loose, id: string, place: Loose, requires: Loose[], state: string): Loose {
  const inter = item.interaction;
  const pl = item.placement || {};
  const presence = pl.when ? { flags: pl.when.flags || [], notFlags: pl.when.notFlags || [] } : null;
  const base: Loose = { id: 'prop:' + id, source: 'placeable', placeableId: item.id, place, presence, requires: requires.slice(), effects: { setsFlags: [] } };
  const tr = inter && inter.trigger ? inter.trigger : null;
  const trFlags = tr && Array.isArray(tr.setsFlags) ? tr.setsFlags.slice() : [];
  if (!inter) return Object.assign(base, { kind: 'see', icon: '👁', label: item.name, detail: item.description || '', info: true });
  const p = inter.params || {};
  const kinds: Loose = ctx && ctx.interactionKinds ? ctx.interactionKinds : {};
  const k = kinds[inter.kind] || { label: inter.kind, icon: '•' };
  const done = 'used:' + id;
  const out: Loose = Object.assign(base, { kind: 'prop_' + inter.kind, icon: k.icon || '•', label: (k.label || inter.kind) + ': ' + item.name, detail: item.description || '' });
  if (inter.kind === 'readable') Object.assign(out, { label: 'Read ' + item.name, detail: p.text ? '“' + p.text + '”' : item.description, effects: { setsFlags: trFlags } });
  else if (inter.kind === 'loot') Object.assign(out, { label: 'Open ' + item.name + ' (tier ' + (p.tier || 1) + ')', effects: { setsFlags: trFlags.concat([done]) }, oneShot: true, doneFlag: done });
  else if (inter.kind === 'pickup') Object.assign(out, { label: 'Take ' + item.name, effects: { setsFlags: trFlags.concat([done]) }, oneShot: true, doneFlag: done });
  else if (inter.kind === 'switch') {
    if (p.reach === 'item' && p.requiredKeyTag) out.requires.push({ kind: 'keyTag', id: p.requiredKeyTag });
    Object.assign(out, { label: 'Pull ' + item.name, effects: { setsFlags: trFlags.concat([done]), eventId: tr ? tr.eventId || null : null }, oneShot: true, doneFlag: done });
  } else if (inter.kind === 'trigger') Object.assign(out, { label: 'Use ' + item.name, detail: (tr && tr.note) || item.description, effects: { setsFlags: trFlags, eventId: tr ? tr.eventId || null : null } });
  else if (inter.kind === 'obstacle') {
    if (p.requiredKeyTag) out.requires.push({ kind: 'keyTag', id: p.requiredKeyTag });
    Object.assign(out, { label: 'Clear ' + item.name, effects: { setsFlags: trFlags.concat([done]) }, oneShot: true, doneFlag: done });
  } else if (inter.kind === 'transform') {
    if (p.requiredKeyTag) out.requires.push({ kind: 'keyTag', id: p.requiredKeyTag });
    Object.assign(out, { label: 'Transform ' + item.name + ' → ' + (p.toState || '?'), effects: { setsFlags: trFlags.concat([done, item.id + ':' + (p.toState || 'after')]) }, oneShot: true, doneFlag: done });
  } else if (inter.kind === 'door') {
    if (p.locked && p.requiredKeyTag) out.requires.push({ kind: 'keyTag', id: p.requiredKeyTag });
    Object.assign(out, { label: 'Open ' + item.name, effects: { setsFlags: trFlags, note: p.leadsTo ? 'leads to ' + p.leadsTo : '' } });
  } else if (inter.kind === 'light') {
    Object.assign(out, { label: (p.toggle ? 'Light ' : 'See ') + item.name, detail: 'Lit while ' + (p.litWhenFlag || 'the game says') + (p.toggle ? '; the player can toggle it.' : '.'), effects: { setsFlags: p.toggle ? trFlags.concat(['lit:' + id]) : trFlags }, info: !p.toggle });
  } else if (inter.kind === 'rest') Object.assign(out, { label: 'Rest at ' + item.name, effects: { setsFlags: trFlags }, info: !trFlags.length });
  else if (inter.kind === 'perch') Object.assign(out, { label: 'Sit at ' + item.name + ' and listen', detail: p.overhears || 'Overhears a nearby conversation.', effects: { setsFlags: trFlags }, info: !trFlags.length });
  else if (inter.kind === 'shop') Object.assign(out, { label: 'Trade at ' + item.name, detail: p.note || 'A shop.', effects: { setsFlags: trFlags }, info: !trFlags.length });
  else Object.assign(out, { effects: { setsFlags: trFlags }, info: !trFlags.length });
  void state;
  return out;
}

/** Rooms reachable from Start in a play state (obstacles stay shut until their `world:cleared:<edge>` flag is set). */
export function playReach(world: Loose, state: Loose): Loose {
  const w = world || {};
  const flags = (state && state.flags) || {};
  const adj: Loose = {};
  for (const z of w.zones || []) adj[z.id] = [];
  for (const e of w.edges || []) {
    if (!adj[e.from] || !adj[e.to]) continue;
    adj[e.from].push(e);
    adj[e.to].push(e);
  }
  const start = w.anchors ? w.anchors.start : null;
  const seen: Loose = {};
  if (!start) return seen;
  const queue = [start];
  seen[start] = true;
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i] as string;
    for (const e of adj[id] || []) {
      const other = e.from === id ? e.to : e.from;
      if (seen[other]) continue;
      if (e.obstacle && !flags['world:cleared:' + e.id]) continue;
      seen[other] = true;
      queue.push(other);
    }
  }
  return seen;
}

/**
 * The line an NPC would say now — the narrative sim's 3-tier rules (DialogueResolver.explainNpcDialogue): tier 1 =
 * first entry whose flags / forbidden flags / min loop hold; tier 2 = first entry with any required trait and every
 * required item tag; tier 3 = the crisis line for the epoch, else the generic one, else the first.
 */
export function playDialogue(npc: Loose, state: Loose): Loose {
  const s = state || {};
  const flags = s.flags || {};
  const entries: Loose[] = [];
  const d = (npc && npc.dialogue) || {};
  for (const e of d.tier1Personal || []) {
    const cond: Loose[] = [];
    const loopOk = (s.loop || 1) >= (e.minLoop || 0);
    if ((e.minLoop || 0) > 1 || !loopOk) cond.push({ kind: 'loop', min: e.minLoop, ok: loopOk });
    for (const f of e.requiredFlags || []) cond.push({ kind: 'flag', id: f, ok: !!flags[f] });
    for (const f of e.forbiddenFlags || []) cond.push({ kind: 'notFlag', id: f, ok: !flags[f] });
    entries.push({ tier: 1, entry: e, cond, matched: cond.every((x: Loose) => x.ok) });
  }
  for (const e of d.tier2Trait || []) {
    const cond: Loose[] = [];
    if ((e.requiredTraits || []).length) cond.push({ kind: 'trait', anyOf: e.requiredTraits, ok: e.requiredTraits.some((t: string) => (s.traits || []).indexOf(t) >= 0) });
    for (const tag of e.requiredItemTags || []) cond.push({ kind: 'keyTag', id: tag, ok: (s.keyTags || []).indexOf(tag) >= 0 });
    entries.push({ tier: 2, entry: e, cond, matched: cond.every((x: Loose) => x.ok) });
  }
  const t3 = d.tier3Crisis || [];
  const pick3 = t3.find((e: Loose) => e.epochId === s.epochId) || t3.find((e: Loose) => !e.epochId) || t3[0];
  for (const e of t3) entries.push({ tier: 3, entry: e, cond: [{ kind: 'epoch', id: e.epochId || 'any', ok: e === pick3 }], matched: e === pick3 });
  const chosen = entries.find((x) => x.tier === 1 && x.matched) || entries.find((x) => x.tier === 2 && x.matched) || entries.find((x) => x.tier === 3 && x.matched) || null;
  return {
    npcId: npc ? npc.id : null,
    tier: chosen ? chosen.tier : 3,
    entryId: chosen ? chosen.entry.id : 'fallback_empty',
    lines: chosen ? chosen.entry.lines.slice() : ['(' + (npc ? npc.name : 'They') + ' nod silently.)'],
    setsFlags: chosen ? (chosen.entry.setsFlags || []).slice() : [],
    entries: entries.map((x) => ({ tier: x.tier, entryId: x.entry.id, matched: x.matched, selected: x === chosen, cond: x.cond, lines: (x.entry.lines || []).slice(), setsFlags: (x.entry.setsFlags || []).slice() })),
    // lines that need exactly one more thing (and would then be said instead)
    oneAway: entries.filter((x) => x.tier < 3 && !x.matched && x.cond.filter((y: Loose) => !y.ok).length === 1).map((x) => ({
      tier: x.tier, entryId: x.entry.id, missing: x.cond.find((y: Loose) => !y.ok), lines: x.entry.lines.slice(), setsFlags: (x.entry.setsFlags || []).slice(),
      wouldPlay: !chosen || x.tier < chosen.tier || (x.tier === chosen.tier && entries.indexOf(x) < entries.indexOf(chosen)),
    })),
  };
}

/** Is one requirement met in a state? */
export function playRequirementOk(req: Loose, state: Loose, reach: Loose): boolean {
  const s = state || {};
  if (req.kind === 'reach') return !!reach[req.zoneId];
  if (req.kind === 'flag') return !!(s.flags || {})[req.id];
  if (req.kind === 'notFlag') return !(s.flags || {})[req.id];
  if (req.kind === 'keyTag') return (s.keyTags || []).indexOf(req.id) >= 0;
  if (req.kind === 'epoch') return s.epochId === req.id;
  if (req.kind === 'loop') return (s.loop || 1) >= req.min;
  if (req.kind === 'landmark') return (s.landmarks || {})[req.id] === req.state;
  if (req.kind === 'trait') return (req.anyOf || []).some((t: string) => (s.traits || []).indexOf(t) >= 0);
  return false;
}

/** Human text for a requirement. */
export function playRequirementText(req: Loose): string {
  if (req.kind === 'reach') return 'reach ' + req.zoneId;
  if (req.kind === 'flag') return 'flag ' + req.id;
  if (req.kind === 'notFlag') return 'NOT flag ' + req.id;
  if (req.kind === 'keyTag') return 'key tag ' + req.id;
  if (req.kind === 'epoch') return 'epoch ' + req.id;
  if (req.kind === 'loop') return 'loop ≥ ' + req.min;
  if (req.kind === 'landmark') return req.id + ' is ' + req.state;
  if (req.kind === 'trait') return 'a trait of ' + (req.anyOf || []).join(', ');
  return JSON.stringify(req);
}

/**
 * Evaluates every action in a state: { reach, actions: [{ …action, status, missing, hiddenBy, effects, dialogue? }],
 * counts, quests, flags: [{ id, value, setBy, setters, readers }], keyTags, landmarks }.
 */
export function evaluatePlay(world: Loose, ctx: Loose, state: Loose): Loose {
  const c = ctx || {};
  const s = state || {};
  const flags = s.flags || {};
  const reach = playReach(world, s);
  const actions = worldActions(world, c);
  const out: Loose[] = [];
  const counts: Loose = { available: 0, one_away: 0, blocked: 0, done: 0, hidden: 0 };
  for (const a0 of actions) {
    const a: Loose = Object.assign({}, a0);
    a.effects = Object.assign({}, a0.effects);
    if (a.dialogue && c.npcs && c.npcs[a.npcId]) {
      const d = playDialogue(c.npcs[a.npcId], s);
      a.line = d;
      a.baseDetail = a.detail || '';
      a.effects.setsFlags = d.setsFlags;
      a.detail = (a.detail ? a.detail + ' — ' : '') + 'says (tier ' + d.tier + '): “' + d.lines.join(' ') + '”';
    }
    if (a.presence) {
      const hiddenBy: string[] = [];
      for (const f of a.presence.flags || []) if (!flags[f]) hiddenBy.push('flag ' + f);
      for (const f of a.presence.notFlags || []) if (flags[f]) hiddenBy.push('NOT flag ' + f);
      if (hiddenBy.length) {
        a.status = 'hidden';
        a.hiddenBy = hiddenBy;
        a.missing = [];
        counts.hidden++;
        out.push(a);
        continue;
      }
    }
    a.missing = a.requires.filter((r: Loose) => !playRequirementOk(r, s, reach));
    const newFlags = (a.effects.setsFlags || []).filter((f: string) => !flags[f]);
    const newTags = (a.effects.grantsKeyTags || []).filter((t: string) => (s.keyTags || []).indexOf(t) < 0);
    const newLandmark = a.effects.landmark && (s.landmarks || {})[a.effects.landmark.id] !== a.effects.landmark.state;
    a.gives = { flags: newFlags, keyTags: newTags, landmark: newLandmark ? a.effects.landmark : null };
    if (a.oneShot && a.doneFlag && flags[a.doneFlag]) a.status = 'done';
    else if (a.missing.length === 0) a.status = !a.info && !newFlags.length && !newTags.length && !newLandmark && (a.effects.setsFlags || []).length ? 'done' : 'available';
    else a.status = a.missing.length === 1 ? 'one_away' : 'blocked';
    counts[a.status]++;
    out.push(a);
  }
  // flags: every flag the rules mention in this world, with who sets / reads it
  const info: Loose = {};
  const note = (id: string) => info[id] || (info[id] = { id, value: !!flags[id], setters: [], readers: [] });
  for (const a of out) {
    for (const f of a.effects.setsFlags || []) if (note(f).setters.indexOf(a.id) < 0) note(f).setters.push(a.id);
    for (const r of a.requires) if (r.kind === 'flag' || r.kind === 'notFlag') note(r.id).readers.push(a.id);
    if (a.presence) for (const f of (a.presence.flags || []).concat(a.presence.notFlags || [])) note(f).readers.push(a.id);
    if (a.dialogue && c.npcs && c.npcs[a.npcId]) {
      const d = c.npcs[a.npcId].dialogue || {};
      for (const e of (d.tier1Personal || []).concat(d.tier2Trait || [], d.tier3Crisis || [])) {
        for (const f of e.setsFlags || []) if (note(f).setters.indexOf(a.id) < 0) note(f).setters.push(a.id);
        for (const f of (e.requiredFlags || []).concat(e.forbiddenFlags || [])) if (note(f).readers.indexOf(a.id) < 0) note(f).readers.push(a.id);
      }
    }
  }
  const quests = (c.quests || []).map((q: Loose) => {
    const steps = (q.steps || []).map((st: Loose) => {
      note(st.requiredFlag).readers.push('quest:' + q.id);
      return { index: st.stepIndex, epochId: st.epochId, description: st.description, flag: st.requiredFlag, done: !!flags[st.requiredFlag], reward: st.rewardType + (st.rewardId ? ' ' + st.rewardId : '') };
    });
    const next = steps.find((x: Loose) => !x.done) || null;
    return { id: q.id, title: q.title, type: q.questType, steps, next, done: !next };
  });
  for (const q of quests) if (q.next) q.next.setters = (info[q.next.flag] || { setters: [] }).setters.slice();
  for (const f of Object.keys(flags)) if (flags[f]) note(f).value = true;
  const setBy: Loose = {};
  for (const h of s.history || []) for (const f of h.setsFlags || []) setBy[f] = h.manual ? 'set by hand' : h.label;
  const flagList = Object.keys(info).sort().map((id) => Object.assign(info[id], { setBy: setBy[id] || null }));
  return {
    reach, actions: out, counts, quests, flags: flagList,
    reachedRooms: Object.keys(reach).length, rooms: ((world && world.zones) || []).length,
    keyTags: (s.keyTags || []).slice(), landmarks: Object.assign({}, s.landmarks || {}), epochId: s.epochId, loop: s.loop,
  };
}

/** Does an action (available, or forced) and returns the new state (the old one is untouched). */
export function applyPlayAction(world: Loose, ctx: Loose, state: Loose, actionId: string, force?: boolean): Loose {
  const ev = evaluatePlay(world, ctx, state);
  const a = ev.actions.find((x: Loose) => x.id === actionId);
  if (!a) throw new Error('Unknown action ' + actionId);
  if (!force && a.status !== 'available' && a.status !== 'done') throw new Error(a.label + ' is not possible now (' + (a.status === 'hidden' ? 'hidden: ' + a.hiddenBy.join(', ') : a.missing.map(playRequirementText).join(', ')) + ')');
  const next = JSON.parse(JSON.stringify(state));
  const setsFlags = (a.effects.setsFlags || []).slice();
  if (a.oneShot && a.doneFlag && setsFlags.indexOf(a.doneFlag) < 0) setsFlags.push(a.doneFlag);
  for (const f of setsFlags) next.flags[f] = true;
  for (const t of a.effects.grantsKeyTags || []) if (next.keyTags.indexOf(t) < 0) next.keyTags.push(t);
  if (a.effects.landmark) next.landmarks[a.effects.landmark.id] = a.effects.landmark.state;
  next.history.push({ actionId: a.id, label: a.label, setsFlags, keyTags: (a.effects.grantsKeyTags || []).slice(), landmark: a.effects.landmark || null, line: a.line ? a.line.lines.join(' ') : null, forced: !!force && a.status !== 'available' });
  return next;
}

/** Sets (or clears) a flag by hand. */
export function setPlayFlag(state: Loose, flag: string, value: boolean): Loose {
  const next = JSON.parse(JSON.stringify(state));
  if (value) next.flags[flag] = true;
  else delete next.flags[flag];
  next.history.push({ manual: true, label: (value ? 'Set ' : 'Cleared ') + flag, setsFlags: value ? [flag] : [], cleared: value ? [] : [flag] });
  return next;
}

/**
 * Makes one requirement true by hand and returns the new state (the "fix it" buttons): sets / clears a flag, gives a
 * key tag, switches epoch, raises the loop, sets a landmark state, adds a trait, or — for `reach` — clears every
 * key-gated obstacle on the way from Start (their `world:cleared:<edge>` flags).
 */
export function satisfyPlayRequirement(world: Loose, state: Loose, req: Loose): Loose {
  const next = JSON.parse(JSON.stringify(state || {}));
  next.flags = next.flags || {};
  next.keyTags = next.keyTags || [];
  next.traits = next.traits || [];
  next.landmarks = next.landmarks || {};
  next.history = next.history || [];
  const entry: Loose = { manual: true, label: '', setsFlags: [], cleared: [], keyTags: [] };
  if (req.kind === 'flag') {
    next.flags[req.id] = true;
    entry.label = 'Set ' + req.id;
    entry.setsFlags.push(req.id);
  } else if (req.kind === 'notFlag') {
    delete next.flags[req.id];
    entry.label = 'Cleared ' + req.id;
    entry.cleared.push(req.id);
  } else if (req.kind === 'keyTag') {
    if (next.keyTags.indexOf(req.id) < 0) next.keyTags.push(req.id);
    entry.label = 'Gave key tag ' + req.id;
    entry.keyTags.push(req.id);
  } else if (req.kind === 'epoch') {
    next.epochId = req.id;
    entry.label = 'Epoch → ' + req.id;
  } else if (req.kind === 'loop') {
    next.loop = Math.max(next.loop || 1, req.min || 1);
    entry.label = 'Loop → ' + next.loop;
  } else if (req.kind === 'landmark') {
    next.landmarks[req.id] = req.state;
    entry.label = req.id + ' → ' + req.state;
  } else if (req.kind === 'trait') {
    const t = (req.anyOf || [])[0];
    if (t && next.traits.indexOf(t) < 0) next.traits.push(t);
    entry.label = 'Trait + ' + t;
  } else if (req.kind === 'reach') {
    const w = world || {};
    const adj: Loose = {};
    for (const e of w.edges || []) {
      (adj[e.from] = adj[e.from] || []).push(e);
      (adj[e.to] = adj[e.to] || []).push(e);
    }
    const start = w.anchors ? w.anchors.start : null;
    const prev: Loose = {};
    const seen: Loose = {};
    if (start) {
      seen[start] = true;
      const queue = [start];
      for (let i = 0; i < queue.length; i++) {
        const id = queue[i] as string;
        for (const e of adj[id] || []) {
          const o = e.from === id ? e.to : e.from;
          if (seen[o]) continue;
          seen[o] = true;
          prev[o] = e;
          queue.push(o);
        }
      }
    }
    let at = req.zoneId;
    while (prev[at]) {
      const e = prev[at];
      if (e.obstacle && !next.flags['world:cleared:' + e.id]) {
        next.flags['world:cleared:' + e.id] = true;
        entry.setsFlags.push('world:cleared:' + e.id);
      }
      at = e.from === at ? e.to : e.from;
    }
    entry.label = 'Opened the way to ' + req.zoneId;
  } else return next;
  next.history.push(entry);
  return next;
}

/** Actions whose status changed between two evaluations (e.g. what an action just opened up). */
export function playChanges(before: Loose, after: Loose): Loose[] {
  const prev: Loose = {};
  for (const a of (before && before.actions) || []) prev[a.id] = a.status;
  return ((after && after.actions) || []).filter((a: Loose) => prev[a.id] !== undefined && prev[a.id] !== a.status).map((a: Loose) => ({ id: a.id, label: a.label, from: prev[a.id], to: a.status }));
}

/** For each key-gated obstacle: the rooms that are only reachable through it ({ edgeId: [zoneIds] }). */
export function worldBehindObstacles(world: Loose): Loose {
  const w = world || {};
  const out: Loose = {};
  const start = w.anchors ? w.anchors.start : null;
  const locked = (w.edges || []).filter((e: Loose) => e.obstacle);
  for (const lock of locked) {
    const seen: Loose = {};
    if (start) {
      seen[start] = true;
      const queue = [start];
      for (let i = 0; i < queue.length; i++) {
        const id = queue[i];
        for (const e of w.edges || []) {
          if (e === lock || (e.from !== id && e.to !== id)) continue;
          const o = e.from === id ? e.to : e.from;
          if (seen[o]) continue;
          seen[o] = true;
          queue.push(o);
        }
      }
    }
    out[lock.id] = (w.zones || []).filter((z: Loose) => !seen[z.id]).map((z: Loose) => z.id);
  }
  return out;
}

/**
 * The world as a cause → effect graph for the sequencer (the narrative sim's format: { nodes, edges }, edge kinds
 * `sets` / `requires` / `blocks` / `state`, plus an optional `rel`). Nodes:
 *  - `a:<actionId>` (kind `action`) — every action of worldActions;
 *  - `flag:<flag>` (kind `flag`) — flags; key tags are flags named `key:<tag>` (keyTag set);
 *  - `line:<actionId>/<entryId>` (kind `line`) — each line an NPC placed in this world can say;
 *  - `qs:<questId>/<step>` (kind `questStep`);
 *  - `place:town:<gateId>` / `place:zone:<zoneId>` (kind `place`) — where actions are (`here` edges; scenery you can
 *    only look at is left out).
 * Reach is folded in: the rooms behind a key-gated obstacle require its `world:cleared:<edge>` flag.
 */
export function worldSequenceGraph(world: Loose, ctx: Loose): Loose {
  const w = world || {};
  const c = ctx || {};
  const nodes: Loose[] = [];
  const edges: Loose[] = [];
  const have: Loose = {};
  const node = (n: Loose) => {
    if (!have[n.id]) {
      have[n.id] = n;
      nodes.push(n);
    }
    return have[n.id];
  };
  const flag = (f: string) => node({ id: 'flag:' + f, kind: 'flag', label: f }).id;
  const key = (t: string) => node({ id: 'flag:key:' + t, kind: 'flag', label: 'key:' + t, keyTag: t }).id;
  const bookkeeping = /^(item|used|opened|lit|scenario):/;
  const actions = worldActions(w, c);
  const behind = worldBehindObstacles(w);
  const readsFlag: Loose = {};
  const noteRead = (f: string) => { readsFlag[f] = true; };
  for (const a of actions) {
    for (const r of a.requires) if (r.kind === 'flag' || r.kind === 'notFlag') noteRead(r.id);
    if (a.presence) for (const f of (a.presence.flags || []).concat(a.presence.notFlags || [])) noteRead(f);
  }
  for (const q of c.quests || []) for (const st of q.steps || []) noteRead(st.requiredFlag);
  for (const id of Object.keys(behind)) noteRead('world:cleared:' + id);
  for (const n of w.npcs || []) {
    const npc = n.npcId && c.npcs ? c.npcs[n.npcId] : null;
    const d = (npc && npc.dialogue) || {};
    for (const e of (d.tier1Personal || [])) for (const f of (e.requiredFlags || []).concat(e.forbiddenFlags || [])) noteRead(f);
  }
  for (const a of actions) {
    const an = node({ id: 'a:' + a.id, kind: 'action', actionId: a.id, label: a.label, icon: a.icon });
    const p = a.place || {};
    const placeId = p.townGateId ? 'place:town:' + p.townGateId : 'place:zone:' + p.zoneId;
    node({ id: placeId, kind: 'place', label: p.townGateId ? p.label : p.zoneId, townGateId: p.townGateId || null, zoneId: p.zoneId });
    const scenery = a.info && !(a.effects.setsFlags || []).length && !(a.effects.grantsKeyTags || []).length && a.kind !== 'talk' && a.kind !== 'enter' && a.kind !== 'travel';
    if (a.kind === 'visit_town') {
      node({ id: 'place:zone:' + p.zoneId, kind: 'place', label: p.zoneId, zoneId: p.zoneId, townGateId: null });
      edges.push({ from: 'place:zone:' + p.zoneId, to: an.id, kind: 'state', rel: 'here' });
    } else if (scenery) continue;
    else edges.push({ from: placeId, to: an.id, kind: 'state', rel: 'here' });
    for (const r of a.requires) {
      if (r.kind === 'flag') edges.push({ from: flag(r.id), to: an.id, kind: 'requires' });
      else if (r.kind === 'notFlag') edges.push({ from: flag(r.id), to: an.id, kind: 'blocks' });
      else if (r.kind === 'keyTag') edges.push({ from: key(r.id), to: an.id, kind: 'requires' });
      else if (r.kind === 'landmark') {
        const f = r.id + ':' + r.state;
        if (actions.some((x: Loose) => (x.effects.setsFlags || []).indexOf(f) >= 0)) edges.push({ from: flag(f), to: an.id, kind: 'requires' });
      }
    }
    if (a.presence) {
      for (const f of a.presence.flags || []) edges.push({ from: flag(f), to: an.id, kind: 'requires' });
      for (const f of a.presence.notFlags || []) edges.push({ from: flag(f), to: an.id, kind: 'blocks' });
    }
    for (const id of Object.keys(behind)) if (behind[id].indexOf(p.zoneId) >= 0) edges.push({ from: flag('world:cleared:' + id), to: an.id, kind: 'requires' });
    for (const t of a.effects.grantsKeyTags || []) edges.push({ from: an.id, to: key(t), kind: 'sets' });
    const sets = (a.effects.setsFlags || []).slice();
    if (a.oneShot && a.doneFlag && sets.indexOf(a.doneFlag) < 0) sets.push(a.doneFlag);
    if (!a.dialogue) for (const f of sets) if (!bookkeeping.test(f) || readsFlag[f]) edges.push({ from: an.id, to: flag(f), kind: 'sets' });
    if (a.dialogue && c.npcs && c.npcs[a.npcId]) {
      const d = c.npcs[a.npcId].dialogue || {};
      const lines = (d.tier1Personal || []).map((e: Loose) => ({ e, tier: 1 })).concat((d.tier2Trait || []).map((e: Loose) => ({ e, tier: 2 })), (d.tier3Crisis || []).map((e: Loose) => ({ e, tier: 3 })));
      for (const l of lines) {
        const e = l.e;
        const ln = node({ id: 'line:' + a.id + '/' + e.id, kind: 'line', actionId: a.id, npcId: a.npcId, entryId: e.id, tier: l.tier, label: (e.lines || [])[0] || e.id, epochId: e.epochId || null, minLoop: e.minLoop || 0, requiredTraits: e.requiredTraits || [] });
        edges.push({ from: an.id, to: ln.id, kind: 'state', rel: 'can say' });
        for (const f of e.requiredFlags || []) edges.push({ from: flag(f), to: ln.id, kind: 'requires' });
        for (const f of e.forbiddenFlags || []) edges.push({ from: flag(f), to: ln.id, kind: 'blocks' });
        for (const t of e.requiredItemTags || []) edges.push({ from: key(t), to: ln.id, kind: 'requires' });
        for (const f of e.setsFlags || []) edges.push({ from: ln.id, to: flag(f), kind: 'sets' });
      }
    }
  }
  for (const q of c.quests || []) {
    for (const st of q.steps || []) {
      const qn = node({ id: 'qs:' + q.id + '/' + st.stepIndex, kind: 'questStep', questId: q.id, stepIndex: st.stepIndex, label: 'Step ' + (st.stepIndex + 1) + ' · ' + q.title, description: st.description, epochId: st.epochId });
      edges.push({ from: flag(st.requiredFlag), to: qn.id, kind: 'requires' });
    }
  }
  return { nodes, edges };
}

/**
 * The critical path: the fewest key pickups and obstacle clears that get the player from Start to the Boss room, in
 * order ([{ actionId, kind, zoneId, label }], ending with { kind: 'reach' } at the Boss). With `{ all: true }` it is
 * the completion path instead: every key item and every branch room (in spine order), then the Boss. null when a
 * target cannot be reached at all (a soft-lock).
 */
export function worldCriticalPath(world: Loose, opts?: Loose): Loose {
  const w = world || {};
  const zones = w.zones || [];
  const start = w.anchors ? w.anchors.start : null;
  const boss = w.anchors ? w.anchors.boss : null;
  if (!start || !boss) return null;
  const steps: Loose[] = [];
  const cleared: Loose = {};
  const have: Loose = {};
  const busy: Loose = {};
  let ok = true;
  // 0-1 BFS: the route to a room through the fewest uncleared obstacles
  const route = (target: string): Loose[] | null => {
    const dist: Loose = {};
    const prev: Loose = {};
    for (const z of zones) dist[z.id] = Infinity;
    dist[start] = 0;
    const dq: string[] = [start];
    while (dq.length) {
      const id = dq.shift() as string;
      for (const e of w.edges || []) {
        if (e.from !== id && e.to !== id) continue;
        const o = e.from === id ? e.to : e.from;
        const cost = e.obstacle && !cleared[e.id] ? 1 : 0;
        if (dist[id] + cost < dist[o]) {
          dist[o] = dist[id] + cost;
          prev[o] = { e, from: id };
          if (cost) dq.push(o);
          else dq.unshift(o);
        }
      }
    }
    if (dist[target] === Infinity) return null;
    const path: Loose[] = [];
    let at = target;
    while (prev[at]) {
      path.unshift(prev[at]);
      at = prev[at].from;
    }
    return path;
  };
  const zoneOf = (id: string) => zones.find((z: Loose) => z.id === id) || {};
  const needKey = (tag: string) => {
    if (have[tag] || !ok) return;
    const it = (w.items || []).find((x: Loose) => x.keyTag === tag);
    if (!it || busy[tag]) {
      ok = false;
      return;
    }
    busy[tag] = true;
    goTo(it.zoneId);
    steps.push({ actionId: 'item:' + it.itemId, kind: 'pickup_key', zoneId: it.zoneId, keyTag: tag, label: 'Pick up ' + it.name + ' (' + tag + ') in ' + it.zoneId });
    have[tag] = true;
  };
  const goTo = (target: string) => {
    const path = route(target);
    if (!path) {
      ok = false;
      return;
    }
    for (const hop of path) {
      const e = hop.e;
      if (!e.obstacle || cleared[e.id]) continue;
      needKey(e.obstacle.keyTag);
      if (!ok) return;
      steps.push({ actionId: 'obstacle:' + e.id, kind: 'clear_obstacle', zoneId: hop.from, keyTag: e.obstacle.keyTag, label: 'Clear the obstacle ' + e.id + ' with ' + e.obstacle.keyTag + ' (into ' + (e.from === hop.from ? e.to : e.from) + ')' });
      cleared[e.id] = true;
    }
  };
  if (opts && opts.all) {
    const spineAt = (id: string) => {
      const z = zoneOf(id);
      const host = z.onSpine ? z : zoneOf(z.attachedTo);
      return host.spineIndex === undefined ? 0 : host.spineIndex;
    };
    const targets: Loose[] = [];
    for (const it of w.items || []) targets.push({ kind: 'key', zoneId: it.zoneId, tag: it.keyTag, at: spineAt(it.zoneId) });
    for (const z of zones) if (z.role === 'pocket' || z.role === 'dead_end') targets.push({ kind: 'room', zoneId: z.id, at: spineAt(z.id) });
    targets.sort((a, b) => a.at - b.at || (a.kind === 'key' ? -1 : 1));
    for (const t of targets) {
      if (!ok) break;
      if (t.kind === 'key') needKey(t.tag);
      else if (!steps.some((x) => x.kind === 'reach' && x.zoneId === t.zoneId)) {
        goTo(t.zoneId);
        if (ok) steps.push({ actionId: null, kind: 'reach', zoneId: t.zoneId, label: 'Explore ' + t.zoneId + ' (' + (zoneOf(t.zoneId).role || '').replace('_', ' ') + ')' });
      }
    }
  }
  goTo(boss);
  if (!ok) return null;
  steps.push({ actionId: null, kind: 'reach', zoneId: boss, label: 'Reach the Boss room ' + boss + ' (' + (zoneOf(boss).biomeId || '') + ')' });
  return steps;
}

/**
 * Plays a world to a fixed point — every epoch, every loop up to the highest `minLoop` a line needs — doing each
 * available action that gives something new. Reports what a player can achieve and what no play-through can:
 * { steps, bossReached, rooms, reachedRooms, keysMissing, quests: [{ id, title, done, missing }], neverSet (flags
 * something reads but nothing in this world sets), neverAvailable (actions no play-through can do), history }.
 */
export function auditWorldPlay(world: Loose, ctx: Loose, opts?: Loose): Loose {
  const c = ctx || {};
  const o = opts || {};
  const epochs = (c.epochs || []).slice().sort((a: Loose, b: Loose) => (a.order || 0) - (b.order || 0)).map((e: Loose) => e.id);
  let maxLoop = 1;
  for (const id of Object.keys(c.npcs || {})) for (const e of ((c.npcs[id].dialogue || {}).tier1Personal || [])) maxLoop = Math.max(maxLoop, e.minLoop || 1);
  maxLoop = Math.min(5, maxLoop);
  let s = initialPlayState(world, c);
  const everPossible: Loose = {};
  let steps = 0;
  const limit = o.limit || 600;
  for (let cycle = 0; cycle < 4; cycle++) {
    let changed = false;
    for (let loop = 1; loop <= maxLoop; loop++) {
      for (const ep of epochs.length ? epochs : [s.epochId]) {
        s.epochId = ep;
        s.loop = loop;
        for (let guard = 0; guard < 200 && steps < limit; guard++) {
          const ev = evaluatePlay(world, c, s);
          for (const a of ev.actions) if (a.status === 'available' || a.status === 'done') everPossible[a.id] = true;
          const next = ev.actions.find((a: Loose) => a.status === 'available' && (a.gives.flags.length || a.gives.keyTags.length || a.gives.landmark));
          if (!next) break;
          s = applyPlayAction(world, c, s, next.id);
          steps++;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  const ev = evaluatePlay(world, c, s);
  const boss = world && world.anchors ? world.anchors.boss : null;
  const neverSet = ev.flags.filter((f: Loose) => !f.setters.length && f.readers.length && !s.flags[f.id]).map((f: Loose) => ({ id: f.id, readers: f.readers.slice() }));
  return {
    steps,
    bossReached: !!(boss && ev.reach[boss]),
    rooms: ev.rooms,
    reachedRooms: ev.reachedRooms,
    keysMissing: ((world && world.items) || []).filter((i: Loose) => s.keyTags.indexOf(i.keyTag) < 0).map((i: Loose) => i.keyTag),
    quests: ev.quests.map((q: Loose) => ({ id: q.id, title: q.title, done: q.done, missing: q.steps.filter((st: Loose) => !st.done).map((st: Loose) => st.flag) })),
    neverSet,
    neverAvailable: ev.actions.filter((a: Loose) => !everPossible[a.id]).map((a: Loose) => ({ id: a.id, label: a.label, missing: a.status === 'hidden' ? a.hiddenBy : a.missing.map(playRequirementText) })),
    history: s.history.map((h: Loose) => h.label),
    state: s,
  };
}

export const WORLD_PLAY_FUNCTIONS = [
  initialPlayState, playLandmarks, playTitle, worldActions, placeableAction, playReach, playDialogue, playRequirementOk,
  playRequirementText, evaluatePlay, applyPlayAction, setPlayFlag, satisfyPlayRequirement, playChanges,
  worldBehindObstacles, worldSequenceGraph, worldCriticalPath, auditWorldPlay,
] as const;

export function worldPlaySource(): string {
  return WORLD_PLAY_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
