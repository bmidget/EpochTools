import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DialogueResolver } from '../../packages/narrative-sim/src/dialogueResolver.ts';
import { generateWorld } from '../../packages/world-gen/src/worldGen.ts';
import { seqBuildTree } from '../../packages/narrative-sim/src/clientLogic.ts';
import {
  applyPlayAction,
  auditWorldPlay,
  evaluatePlay,
  initialPlayState,
  playChanges,
  playDialogue,
  playLandmarks,
  satisfyPlayRequirement,
  setPlayFlag,
  worldActions,
  worldBehindObstacles,
  worldCriticalPath,
  worldSequenceGraph,
} from '../../packages/world-gen/src/worldPlay.ts';
import { WorldStore } from '../../packages/world-gen/src/worldStore.ts';

/**
 * "What can I do now" (worldPlay.ts): NPC lines match the narrative sim's DialogueResolver exactly, actions open up
 * in the order the rules say (key → obstacle → branch; visit → town; bell → ship), presence (`when`) hides things,
 * quests point at their setters, and a greedy play-through reaches every room.
 */

const store = new WorldStore(process.cwd());
const input = store.buildInputs();
const rules = store.loadRules();
const ctx = store.playContext();
const gen = (seed: string) => generateWorld(input, rules, seed, {});

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Does every available action that gives something new, until nothing new is possible. */
function greedy(world: any, state: any, limit = 400) {
  let s = state;
  for (let i = 0; i < limit; i++) {
    const ev = evaluatePlay(world, ctx, s);
    const next = ev.actions.find((a: any) => a.status === 'available' && (a.gives.flags.length || a.gives.keyTags.length || a.gives.landmark));
    if (!next) return { state: s, ev };
    s = applyPlayAction(world, ctx, s, next.id);
  }
  throw new Error('no fixed point');
}

describe('world play — What can I do now', () => {
  it('picks NPC lines exactly like the narrative sim (3 tiers) on random states', () => {
    const resolver = new DialogueResolver({ towns: { towns: [] } } as any);
    const r = rng(7);
    const epochs = ctx.epochs.map((e: any) => e.id);
    let checked = 0;
    for (const npc of Object.values(ctx.npcs) as any[]) {
      const d = npc.dialogue;
      const flags = [...new Set([...d.tier1Personal.flatMap((e: any) => [...e.requiredFlags, ...e.forbiddenFlags, ...e.setsFlags]), 'other_flag'])];
      const tags = [...new Set([...d.tier2Trait.flatMap((e: any) => e.requiredItemTags), 'clear_sand'])];
      const traits = [...new Set([...d.tier2Trait.flatMap((e: any) => e.requiredTraits), ...ctx.traits])];
      for (let i = 0; i < 300; i++) {
        const state = {
          epochId: r() < 0.15 ? 'no_such_epoch' : epochs[Math.floor(r() * epochs.length)],
          loop: 1 + Math.floor(r() * 4),
          flags: Object.fromEntries(flags.filter(() => r() < 0.4).map((f) => [f, true])),
          keyTags: tags.filter(() => r() < 0.4),
          traits: traits.filter(() => r() < 0.3),
        };
        const chronicle: any = {
          loopCount: state.loop, currentEpochId: state.epochId, corruption: 0, globalFlags: { ...state.flags }, scopedFlags: {},
          playerTraits: state.traits, ownedItemTags: state.keyTags, landmarkStates: {},
        };
        const mine = playDialogue(npc, state);
        const real = resolver.resolveNpcDialogue(npc, chronicle, false);
        const trace = resolver.explainNpcDialogue(npc, chronicle);
        assert.equal(mine.tier, real.tierUsed, `${npc.id} tier`);
        assert.equal(mine.entryId, real.entryId, `${npc.id} entry`);
        assert.deepEqual(mine.lines, real.lines);
        assert.deepEqual(mine.setsFlags, real.flagsSet);
        assert.equal(trace.entryId, mine.entryId);
        for (const e of trace.entries) {
          const m = mine.entries.find((x: any) => x.entryId === e.entryId && x.tier === e.tier);
          assert.ok(m, `${e.entryId} explained`);
          assert.equal(m.matched, e.matched, `${npc.id}/${e.entryId} matched`);
        }
        checked++;
      }
    }
    assert.ok(checked >= 4 * 300);
  });

  it('lists every rule-defined action once, at a room of this world', () => {
    const w = gen('PLAY_1');
    const actions = worldActions(w, ctx);
    const ids = actions.map((a: any) => a.id);
    assert.equal(new Set(ids).size, ids.length, 'unique action ids');
    const zones = new Set(w.zones.map((z: any) => z.id));
    for (const a of actions) {
      assert.ok(zones.has(a.place.zoneId), `${a.id} is in a room`);
      assert.ok(a.requires.some((q: any) => q.kind === 'reach' && q.zoneId === a.place.zoneId), `${a.id} needs to reach its room`);
      assert.ok(a.label && a.icon && a.source);
    }
    const kinds = new Set(actions.map((a: any) => a.kind));
    for (const k of ['pickup_key', 'visit_town', 'talk', 'visit_monument', 'scenario', 'enter', 'transform']) assert.ok(kinds.has(k), `has ${k}`);
    for (const n of w.npcs) assert.ok(ids.includes('talk:' + n.id), `${n.id} can be talked to`);
    for (const it of w.items) assert.ok(ids.includes('item:' + it.itemId));
    for (const o of w.obstacles) assert.ok(ids.includes('obstacle:' + o.edgeId));
  });

  it('starts at Start: the town must be visited before its people and doors', () => {
    const w = gen('PLAY_1');
    const s0 = initialPlayState(w, ctx);
    assert.equal(s0.epochId, 'stone_age');
    assert.equal(s0.loop, 1);
    assert.deepEqual(s0.keyTags, []);
    const ev0 = evaluatePlay(w, ctx, s0);
    assert.ok(ev0.reach[w.anchors.start]);
    const start = w.towns.find((t: any) => t.role === 'start');
    const talk = ev0.actions.find((a: any) => a.kind === 'talk' && a.place.townGateId === start.id && a.npcId);
    assert.equal(talk.status, 'one_away');
    assert.deepEqual(talk.missing, [{ kind: 'flag', id: 'visited:' + start.townId }]);
    const s1 = applyPlayAction(w, ctx, s0, 'town:' + start.id);
    assert.equal(s1.flags['visited:' + start.townId], true);
    assert.equal(s0.flags['visited:' + start.townId], undefined, 'the old state is untouched');
    const ev1 = evaluatePlay(w, ctx, s1);
    assert.equal(ev1.actions.find((a: any) => a.id === talk.id).status, 'available');
    const changes = playChanges(ev0, ev1);
    assert.ok(changes.some((c: any) => c.id === talk.id && c.from === 'one_away' && c.to === 'available'));
    assert.equal(ev1.actions.find((a: any) => a.id === 'town:' + start.id).status, 'done');
    assert.throws(() => applyPlayAction(w, ctx, s0, talk.id), /not possible now/);
    const forced = applyPlayAction(w, ctx, s0, talk.id, true);
    assert.equal(forced.history[0].forced, true);
  });

  it('talking plays the line the rules pick and sets its flags; setting a flag changes the line', () => {
    const w = gen('PLAY_1');
    const start = w.towns.find((t: any) => t.townId === 'town_oasis_camp');
    assert.ok(start, 'PLAY_1 has the oasis');
    const kaelen = w.npcs.find((n: any) => n.npcId === 'npc_dune_tinker');
    let s = applyPlayAction(w, ctx, initialPlayState(w, ctx), 'town:' + start.id);
    let a = evaluatePlay(w, ctx, s).actions.find((x: any) => x.id === 'talk:' + kaelen.id);
    assert.equal(a.line.tier, 3);
    assert.deepEqual(a.effects.setsFlags, ['talked_to_dune_tinker']);
    assert.ok(a.line.oneAway.some((o: any) => o.missing.id === 'cleared_oasis_mill_sand'));
    s = applyPlayAction(w, ctx, s, a.id);
    assert.equal(s.flags['talked_to_dune_tinker'], true);
    assert.match(s.history[1].line, /mill intake/);
    const quest = evaluatePlay(w, ctx, s).quests.find((q: any) => q.id === 'quest_windmill_restoration');
    assert.equal(quest.next.flag, 'cleared_oasis_mill_sand');
    assert.deepEqual(quest.next.setters, [], 'nothing in the world sets it — set it by hand');
    s = setPlayFlag(s, 'cleared_oasis_mill_sand', true);
    a = evaluatePlay(w, ctx, s).actions.find((x: any) => x.id === 'talk:' + kaelen.id);
    assert.equal(a.line.entryId, 'tinker_hist_mill');
    assert.equal(a.status, 'available', 'a new flag to gain (tinker_grateful)');
    assert.deepEqual(a.gives.flags, ['tinker_grateful']);
    assert.ok(evaluatePlay(w, ctx, s).quests.find((q: any) => q.id === 'quest_windmill_restoration').done);
    const cleared = setPlayFlag(s, 'cleared_oasis_mill_sand', false);
    assert.equal(cleared.flags['cleared_oasis_mill_sand'], undefined);
    assert.equal(cleared.history[cleared.history.length - 1].manual, true);
  });

  it('a key opens its obstacle and the branch behind it', () => {
    let checked = 0;
    for (let i = 1; i <= 40 && checked < 5; i++) {
      const w = gen('KEYS_' + i);
      if (!w.obstacles.length) continue;
      const o = w.obstacles[0];
      let s = initialPlayState(w, ctx);
      let ev = evaluatePlay(w, ctx, s);
      assert.ok(!ev.reach[o.zoneId], 'the branch is shut');
      const clear = ev.actions.find((a: any) => a.id === 'obstacle:' + o.edgeId);
      assert.ok(clear.missing.some((m: any) => m.kind === 'keyTag' && m.id === o.keyTag));
      // fetch the key wherever it is (clearing other obstacles on the way by hand)
      s = satisfyPlayRequirement(w, s, { kind: 'reach', zoneId: o.keyZoneId });
      s = applyPlayAction(w, ctx, s, 'item:' + o.itemId);
      assert.ok(s.keyTags.includes(o.keyTag));
      ev = evaluatePlay(w, ctx, s);
      const clear2 = ev.actions.find((a: any) => a.id === 'obstacle:' + o.edgeId);
      if (!ev.reach[clear2.place.zoneId]) s = satisfyPlayRequirement(w, s, { kind: 'reach', zoneId: clear2.place.zoneId });
      s = applyPlayAction(w, ctx, s, 'obstacle:' + o.edgeId);
      ev = evaluatePlay(w, ctx, s);
      assert.ok(ev.reach[o.zoneId], 'the branch is open');
      checked++;
    }
    assert.ok(checked > 0);
  });

  it('hides things until their flags hold (the harbor bell calls the ship)', () => {
    let w: any = null;
    for (let i = 1; i <= 40 && !w; i++) {
      const g = gen('PLAY_' + i);
      if (g.clusters.some((c: any) => c.authored && c.authored.stageId === 'the_harbor')) w = g;
    }
    assert.ok(w, 'a world with the harbor');
    const cl = w.clusters.find((c: any) => c.authored && c.authored.stageId === 'the_harbor');
    let s = satisfyPlayRequirement(w, initialPlayState(w, ctx), { kind: 'reach', zoneId: cl.zones[0] });
    let ev = evaluatePlay(w, ctx, s);
    const bell = () => ev.actions.find((a: any) => a.id === 'hotspot:' + cl.id + ':harbor_bell');
    const ship = () => ev.actions.find((a: any) => a.id === 'object:' + cl.id + ':harbor_ship');
    assert.equal(bell().status, 'available');
    assert.equal(ship().status, 'hidden');
    assert.deepEqual(ship().hiddenBy, ['flag harbor:ship_docked']);
    const before = ev;
    s = applyPlayAction(w, ctx, s, bell().id);
    ev = evaluatePlay(w, ctx, s);
    assert.equal(bell().status, 'hidden', 'the bell hot spot is gone once the ship is in');
    assert.equal(ship().status, 'available');
    const ch = playChanges(before, ev);
    assert.ok(ch.some((c: any) => c.id === ship().id && c.from === 'hidden' && c.to === 'available'));
    const flag = ev.flags.find((f: any) => f.id === 'harbor:ship_docked');
    assert.ok(flag.value && flag.setters.includes(bell().id) && flag.readers.includes(ship().id));
  });

  it('landmarks change state with the right key tag in the trigger epoch', () => {
    const w = gen('PLAY_1');
    const lm = playLandmarks(w, ctx).find((l: any) => l.id === 'desert_boulder');
    assert.ok(lm, 'the desert biome brings its landmark');
    let s = initialPlayState(w, ctx);
    assert.equal(s.landmarks.desert_boulder, 'intact_boulder');
    s = satisfyPlayRequirement(w, s, { kind: 'reach', zoneId: lm.zoneId });
    let a = evaluatePlay(w, ctx, s).actions.find((x: any) => x.id === 'landmark:boulder_to_geyser');
    assert.deepEqual(a.missing, [{ kind: 'keyTag', id: 'clear_sand' }]);
    s = satisfyPlayRequirement(w, s, a.missing[0]);
    s = applyPlayAction(w, ctx, s, a.id);
    assert.equal(s.landmarks.desert_boulder, 'steam_geyser');
    assert.equal(s.flags['desert_boulder:steam_geyser'], true);
    a = evaluatePlay(w, ctx, s).actions.find((x: any) => x.id === 'landmark:geyser_to_turbine');
    assert.ok(a.missing.some((m: any) => m.kind === 'epoch' && m.id === 'fantasy'));
    const q = evaluatePlay(w, ctx, s).quests.find((x: any) => x.id === 'quest_chronos_anchor');
    assert.ok(q.steps[0].done, 'the quest step reads the landmark flag');
  });

  it('a greedy play-through reaches every room and collects every key', () => {
    for (let i = 1; i <= 15; i++) {
      const w = gen('GREEDY_' + i);
      const { state, ev } = greedy(w, initialPlayState(w, ctx));
      assert.equal(ev.reachedRooms, w.zones.length, `GREEDY_${i}: every room`);
      for (const it of w.items) assert.ok(state.keyTags.includes(it.keyTag), `GREEDY_${i}: ${it.keyTag}`);
      assert.equal(ev.actions.filter((a: any) => a.status === 'available' && (a.gives.flags.length || a.gives.keyTags.length)).length, 0);
    }
  });

  it('fixes a requirement by hand', () => {
    const w = gen('PLAY_1');
    const s0 = initialPlayState(w, ctx);
    assert.equal(satisfyPlayRequirement(w, s0, { kind: 'epoch', id: 'sci_fi' }).epochId, 'sci_fi');
    assert.equal(satisfyPlayRequirement(w, s0, { kind: 'loop', min: 3 }).loop, 3);
    assert.ok(satisfyPlayRequirement(w, s0, { kind: 'trait', anyOf: ['stoic'] }).traits.includes('stoic'));
    assert.ok(satisfyPlayRequirement(w, s0, { kind: 'keyTag', id: 'x' }).keyTags.includes('x'));
    assert.equal(satisfyPlayRequirement(w, setPlayFlag(s0, 'f', true), { kind: 'notFlag', id: 'f' }).flags['f'], undefined);
    for (const z of w.zones) assert.ok(evaluatePlay(w, ctx, satisfyPlayRequirement(w, s0, { kind: 'reach', zoneId: z.id })).reach[z.id], `reach ${z.id}`);
  });

  it('builds the cause → effect graph the narrative sequencer walks', () => {
    const w = store.generate({ seed: 'LOOP_1' });
    const g = worldSequenceGraph(w, ctx);
    const ids = new Set(g.nodes.map((n: any) => n.id));
    assert.equal(ids.size, g.nodes.length, 'unique nodes');
    for (const e of g.edges) assert.ok(ids.has(e.from) && ids.has(e.to), `${e.from} → ${e.to}`);
    for (const a of worldActions(w, ctx)) assert.ok(ids.has('a:' + a.id), a.id);
    const N = { graph: g, nodeById: new Map(g.nodes.map((n: any) => [n.id, n])) };
    const tree = (root: string, dir = 'next') => seqBuildTree(N, root, { dir, expanded: new Set(), more: new Set(), limit: 50 });
    // visiting a town opens what is inside
    const start = w.towns.find((t: any) => t.role === 'start');
    const visit = tree('node:a:town:' + start.id);
    assert.ok(visit.children.some((c: any) => c.rel === 'opens' && c.via.includes('visited:' + start.townId)));
    // talking to an NPC: every line they can say
    const kaelen = w.npcs.find((n: any) => n.npcId === 'npc_dune_tinker');
    const talk = tree('node:a:talk:' + kaelen.id);
    assert.equal(talk.children.filter((c: any) => c.rel === 'can say').length, Object.values(ctx.npcs['npc_dune_tinker'].dialogue).flat().length);
    // a key opens its obstacle, the obstacle opens the branch behind it
    const o = w.obstacles[0];
    const key = tree('node:a:item:' + o.itemId);
    assert.ok(key.children.some((c: any) => c.ref.id === 'a:obstacle:' + o.edgeId && c.via.includes('key:' + o.keyTag)));
    const behind = worldBehindObstacles(w)[o.edgeId];
    assert.ok(behind.includes(o.zoneId));
    const inside = worldActions(w, ctx).find((a: any) => a.place.zoneId === o.zoneId);
    const back = tree('node:a:' + inside.id, 'back');
    assert.ok(back.children.some((c: any) => c.ref.id === 'a:obstacle:' + o.edgeId && c.via.includes('world:cleared:' + o.edgeId)), 'what leads here: clearing the obstacle');
    // a place lists what can be done there
    const place = tree('node:place:town:' + start.id);
    assert.ok(place.children.length > 2 && place.children.every((c: any) => c.rel === 'here'));
  });

  it('walks the critical and the completion path with plain actions', () => {
    for (let i = 1; i <= 25; i++) {
      const w = gen('PATH_' + i);
      const crit = worldCriticalPath(w);
      assert.ok(crit, 'the Boss is reachable');
      assert.deepEqual(crit[crit.length - 1], { actionId: null, kind: 'reach', zoneId: w.anchors.boss, label: crit[crit.length - 1].label });
      const all = worldCriticalPath(w, { all: true });
      let s = initialPlayState(w, ctx);
      for (const step of all) {
        if (step.kind === 'reach') {
          assert.ok(evaluatePlay(w, ctx, s).reach[step.zoneId], `PATH_${i}: ${step.zoneId} is reachable when the path says`);
          continue;
        }
        const a = evaluatePlay(w, ctx, s).actions.find((x: any) => x.id === step.actionId);
        assert.equal(a.status, 'available', `PATH_${i}: ${step.actionId} is possible in order`);
        s = applyPlayAction(w, ctx, s, step.actionId);
      }
      const ev = evaluatePlay(w, ctx, s);
      assert.equal(ev.reachedRooms, w.zones.length, `PATH_${i}: the completion path opens every room`);
      for (const it of w.items) assert.ok(s.keyTags.includes(it.keyTag));
    }
  });

  it('plays a world to the end and reports what no play-through can do', () => {
    const w = store.generate({ seed: 'LOOP_1' });
    const a = auditWorldPlay(w, ctx);
    assert.equal(a.bossReached, true);
    assert.equal(a.reachedRooms, a.rooms);
    assert.deepEqual(a.keysMissing, []);
    assert.deepEqual(a.quests.map((q: any) => q.id).sort(), ctx.quests.map((q: any) => q.id).sort());
    const ev = evaluatePlay(w, ctx, a.state);
    for (const f of a.neverSet) {
      const info = ev.flags.find((x: any) => x.id === f.id);
      assert.deepEqual(info.setters, [], `${f.id}: nothing sets it`);
      assert.ok(info.readers.length > 0, `${f.id}: something reads it`);
    }
    for (const q of a.quests.filter((x: any) => !x.done)) assert.ok(q.missing.length > 0);
    assert.ok(a.steps > 5 && a.history.length === a.steps);
    // every epoch was visited: the landmark changed in its trigger epochs
    assert.equal(a.state.landmarks.desert_boulder, 'geothermal_turbine', 'Stone Age boulder → Fantasy geyser → Sci-Fi turbine');
  });
});
