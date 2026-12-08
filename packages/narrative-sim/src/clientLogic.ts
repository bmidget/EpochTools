/**
 * Pure (DOM-free) logic used by the Narrative Sim browser UI.
 *
 * These functions are unit-tested in Node AND shipped to the browser: `clientLogicSource()`
 * serialises them with Function.prototype.toString() and ui.ts inlines the result into the page,
 * so the browser runs exactly the code the tests exercise.
 *
 * Rules for anything added here:
 *  - plain `function` declarations only, no closures over module state (each is serialised alone);
 *  - only call other functions listed in CLIENT_LOGIC_FUNCTIONS (or browser/JS built-ins);
 *  - erasable TypeScript only (the repo enforces `erasableSyntaxOnly`), no imports at runtime.
 *
 * The data they operate on is the loosely-typed JSON of /api/narrative, /api/world etc., augmented
 * in the browser with lookup maps, hence the deliberate use of `any`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

export function pretty(id: Loose): string {
  if (!id) return '';
  return String(id).replace(/^(character|npc|town|quest|scenario)_/, '').split('_')
    .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

export function firstName(n: Loose): string { return String(n).split(/[ ,]/)[0] ?? ''; }

export function pct(x: number): string { return Math.round(x * 100) + '%'; }

export function clip(text: Loose, maxChars: number): string { text = String(text); return text.length > maxChars ? text.slice(0, maxChars - 1) + '…' : text; }

export function clone(x: Loose): Loose { return JSON.parse(JSON.stringify(x)); }

export function tierName(tier: number): string {
  return tier === 1 ? 'Personal history' : tier === 2 ? 'Trait / item' : 'Local crisis';
}

/** Adds lookup maps to the /api/narrative payload (mutates and returns it). */
export function indexNarrative(N: Loose): Loose {
  N.epochOrder = N.epochs.slice().sort((a: Loose, b: Loose) => a.order - b.order);
  N.epochById = new Map(N.epochs.map((e: Loose) => [e.id, e]));
  N.epochName = (id: Loose) => (N.epochById.get(id) || {}).name || id || 'any epoch';
  N.biomeById = new Map(N.biomes.map((b: Loose) => [b.id, b]));
  N.townById = new Map(N.towns.map((t: Loose) => [t.id, t]));
  N.npcById = new Map();
  for (const t of N.towns) for (const npc of t.npcs) N.npcById.set(npc.id, { npc, town: t });
  N.interById = new Map(N.interactables.map((i: Loose) => [i.id, i]));
  N.questById = new Map(N.quests.map((q: Loose) => [q.id, q]));
  const cards = new Map(N.cards.map((c: Loose) => [c.id, c.name]));
  N.cardName = (id: Loose) => cards.get(id) || id;
  N.itemsForTag = (tag: Loose) => N.keyItems.filter((i: Loose) => i.overworldKeyTag === tag).map((i: Loose) => i.name);
  N.nodeById = new Map(N.graph.nodes.map((n: Loose) => [n.id, n]));
  N.setters = new Map();
  N.readers = new Map();
  for (const e of N.graph.edges) {
    if (e.kind === 'sets') { if (!N.setters.has(e.to)) N.setters.set(e.to, []); N.setters.get(e.to).push(e.from); }
    if (e.kind === 'requires' || e.kind === 'blocks') { if (!N.readers.has(e.from)) N.readers.set(e.from, []); N.readers.get(e.from).push(e.to); }
  }
  return N;
}

export function graphAdjacency(N: Loose): void {
  if (N.adjOut) return;
  N.adjOut = new Map(); N.adjIn = new Map();
  for (const e of N.graph.edges) {
    if (!N.adjOut.has(e.from)) N.adjOut.set(e.from, []);
    if (!N.adjIn.has(e.to)) N.adjIn.set(e.to, []);
    N.adjOut.get(e.from).push(e.to);
    N.adjIn.get(e.to).push(e.from);
  }
}

/** Graph nodes that represent an entity key ('item:tag', 'place:monId', 'person:npcId', ...). */
export function entityNodes(N: Loose, key: string): string[] {
  const i = key.indexOf(':');
  const kind = key.slice(0, i), id = key.slice(i + 1);
  const g = N.graph.nodes;
  if (kind === 'item') return N.nodeById.has('tag:' + id) ? ['tag:' + id] : [];
  if (kind === 'flag') return N.nodeById.has('flag:' + id) ? ['flag:' + id] : [];
  if (kind === 'place') return g.filter((n: Loose) => n.interactableId === id).map((n: Loose) => n.id);
  if (kind === 'person') return g.filter((n: Loose) => n.npcId === id).map((n: Loose) => n.id);
  if (kind === 'town') return g.filter((n: Loose) => n.townId === id).map((n: Loose) => n.id);
  if (kind === 'goal') return g.filter((n: Loose) => n.questId === id).map((n: Loose) => n.id);
  if (kind === 'node') return N.nodeById.has(id) ? [id] : [];
  return [];
}

/** Seeds plus everything upstream (what causes them) and downstream (what they cause). */
export function causalClosure(N: Loose, seeds: string[]): Set<string> {
  graphAdjacency(N);
  const out = new Set<string>(seeds);
  for (const adj of [N.adjIn, N.adjOut]) {
    const stack = seeds.slice();
    const seen = new Set<string>(seeds);
    while (stack.length) {
      for (const nx of adj.get(stack.pop()) || []) if (!seen.has(nx)) { seen.add(nx); out.add(nx); stack.push(nx); }
    }
  }
  return out;
}

/**
 * The focus lens: does something involve the pinned things? No pins = keep everything.
 * mode 'any' keeps what involves any pin; 'all' only what links every pin.
 * keep(bool) also counts what was hidden so each section can say so.
 */
export function buildLens(N: Loose, pinList: string[], mode: string): Loose {
  const pins = pinList.slice();
  const lens: Loose = { active: pins.length > 0, pins: new Set(pins), hidden: 0 };
  if (lens.active) {
    const sets = pins.map((k) => causalClosure(N, entityNodes(N, k)));
    let R: Set<string> = sets[0]!;
    for (const S of sets.slice(1)) R = mode === 'all' ? new Set([...R].filter((x) => S.has(x))) : new Set([...R, ...S]);
    for (const k of pins) for (const n of entityNodes(N, k)) R.add(n);
    lens.R = R;
  }
  lens.node = (id: string) => !lens.active || lens.R.has(id);
  lens.ent = (key: string) => !lens.active || lens.pins.has(key) || entityNodes(N, key).some((n) => lens.R.has(n));
  lens.keep = (ok: boolean) => { if (!ok) lens.hidden++; return ok; };
  lens.take = () => { const h = lens.hidden; lens.hidden = 0; return h; };
  return lens;
}

/** Entity key (for inspecting / focusing) of an interaction-graph node. */
export function nodeFocusKey(n: Loose): string | null {
  if (n.kind === 'keyTag') return 'item:' + n.label;
  if (n.kind === 'flag') return 'flag:' + n.label;
  if (n.kind === 'dialogue') return 'person:' + n.npcId;
  if (n.kind === 'questStep') return 'goal:' + n.questId;
  if (n.interactableId) return 'place:' + n.interactableId;
  if (n.townId) return 'town:' + n.townId;
  return null;
}

/* ----- Sequencer ----- */

/** Root entity key -> tree reference. */
export function seqRootRef(key: string): Loose {
  const i = key.indexOf(':');
  const kind = key.slice(0, i), id = key.slice(i + 1);
  if (kind === 'item') return { t: 'g', id: 'tag:' + id };
  if (kind === 'place') return { t: 'g', id: 'mon:' + id };
  if (kind === 'flag') return { t: 'g', id: 'flag:' + id };
  if (kind === 'person') return { t: 'person', id };
  if (kind === 'town') return { t: 'town', id };
  if (kind === 'goal') return { t: 'quest', id };
  return { t: 'g', id };
}

export function refId(r: Loose): string { return r.t + ':' + r.id; }

export function seqIndex(N: Loose): Loose {
  if (N.seqIdx) return N.seqIdx;
  const outE = new Map(), inE = new Map();
  for (const e of N.graph.edges) {
    if (!outE.has(e.from)) outE.set(e.from, []);
    if (!inE.has(e.to)) inE.set(e.to, []);
    outE.get(e.from).push(e); inE.get(e.to).push(e);
  }
  N.seqIdx = { outE, inE };
  return N.seqIdx;
}

/**
 * What a graph event directly causes. Flags are folded into the link ("via"). An edge may carry its own `rel` (the
 * World Generator's graph does: `here`, `can say`, `enters`); the narrative graph's edges do not.
 */
export function seqEffects(N: Loose, gid: string, skipTo?: string | null, skipFlags?: string[]): Loose[] {
  const { outE } = seqIndex(N);
  const res: Loose[] = [];
  for (const e of outE.get(gid) || []) {
    const to = N.nodeById.get(e.to);
    if (!to || e.to === skipTo) continue;
    if (to.kind === 'flag' && skipFlags && skipFlags.includes(to.label)) continue;
    if (to.kind === 'flag') {
      const readers = outE.get(to.id) || [];
      if (!readers.length) res.push({ ref: { t: 'flag', id: to.label }, rel: 'remembers', via: [] });
      for (const r of readers) res.push({ ref: { t: 'g', id: r.to }, rel: r.kind === 'blocks' ? 'blocks' : 'opens', via: [to.label] });
    } else {
      res.push({ ref: { t: 'g', id: e.to }, rel: e.rel || (e.kind === 'requires' ? 'unlocks' : e.kind === 'state' ? 'then' : 'also fires'), via: [] });
    }
  }
  return res;
}

/** What a graph event directly depends on (one step back). */
export function seqCauses(N: Loose, gid: string): Loose[] {
  const { inE } = seqIndex(N);
  const res: Loose[] = [];
  for (const e of inE.get(gid) || []) {
    const from = N.nodeById.get(e.from);
    if (!from) continue;
    if (from.kind === 'flag') {
      if (e.kind === 'blocks') { res.push({ ref: { t: 'flag', id: from.label, neg: true }, rel: 'blocked if set', via: [] }); continue; }
      const setters = (inE.get(from.id) || []).filter((x: Loose) => x.kind === 'sets');
      if (!setters.length) res.push({ ref: { t: 'flag', id: from.label, missing: true }, rel: 'needs', via: [] });
      for (const st of setters) res.push({ ref: { t: 'g', id: st.from }, rel: setters.length > 1 ? 'any of · sets' : 'sets', via: [from.label] });
    } else if (e.kind === 'sets') {
      const all = (inE.get(gid) || []).filter((x: Loose) => x.kind === 'sets');
      res.push({ ref: { t: 'g', id: e.from }, rel: all.length > 1 ? 'any of · sets' : 'sets', via: [(N.nodeById.get(gid) || {}).label] });
    } else {
      res.push({ ref: { t: 'g', id: e.from }, rel: e.rel || (e.kind === 'requires' ? 'needs' : e.kind === 'triggers' ? (from.kind === 'scenario' ? 'if rolled' : 'on interaction') : 'after'), via: [] });
    }
  }
  return res;
}

/** Merges links to the same target (combining their "via" flags) and orders them by relation. */
export function mergeKids(kids: Loose[]): Loose[] {
  const by = new Map<string, Loose>();
  for (const k of kids) {
    const id = refId(k.ref) + (k.rel === 'blocks' ? '!' : '');
    if (!by.has(id)) by.set(id, { ref: k.ref, rel: k.rel, via: k.via.slice() });
    else { const m = by.get(id); for (const v of k.via) if (!m.via.includes(v)) m.via.push(v); }
  }
  const order = ['any line', 'unlocks', 'also fires', 'then', 'if rolled', 'opens', 'sets', 'any of · sets', 'needs', 'line', 'step', 'person', 'blocks', 'blocked if set', 'remembers'];
  return Array.from(by.values()).sort((a, b) => order.indexOf(a.rel) - order.indexOf(b.rel));
}

/** Flags set by every one of an NPC's lines (i.e. by talking to them at all). */
export function personCommonFlags(N: Loose, npcId: string): string[] {
  const info = N.npcById.get(npcId);
  if (!info) return [];
  const all = ['tier1Personal', 'tier2Trait', 'tier3Crisis'].flatMap((f) => info.npc.dialogue[f]);
  if (all.length < 2) return [];
  return all[0].setsFlags.filter((f: string) => all.every((e: Loose) => e.setsFlags.includes(f)));
}

/** One step of the tree: what follows (dir 'next') or what leads to (dir 'back') a reference. */
export function seqChildren(N: Loose, ref: Loose, dir: string, isRoot: boolean): Loose[] {
  const g = ref.t === 'g' ? N.nodeById.get(ref.id) : null;
  if (ref.t === 'flag') return [];
  if (ref.t === 'person') {
    const lines = N.graph.nodes.filter((n: Loose) => n.kind === 'dialogue' && n.npcId === ref.id);
    if (dir === 'back') return lines.map((n: Loose) => ({ ref: { t: 'g', id: n.id }, rel: 'line', via: [] }));
    // What every line does = what "talking to them" does; each line then shows only what it adds.
    const common = personCommonFlags(N, ref.id);
    const out: Loose[] = common.length ? [{ ref: { t: 'talk', id: ref.id, flags: common }, rel: 'any line', via: [] }] : [];
    return out.concat(lines.map((n: Loose) => ({ ref: { t: 'g', id: n.id, skipFlags: common }, rel: 'line', via: [] })));
  }
  if (ref.t === 'talk') {
    return mergeKids(ref.flags.flatMap((f: string) => {
      const readers = seqIndex(N).outE.get('flag:' + f) || [];
      return readers.length ? readers.map((r: Loose) => ({ ref: { t: 'g', id: r.to }, rel: r.kind === 'blocks' ? 'blocks' : 'opens', via: [f] }))
        : [{ ref: { t: 'flag', id: f }, rel: 'remembers', via: [] }];
    }));
  }
  if (ref.t === 'town') {
    const t = N.townById.get(ref.id);
    return (t ? t.npcs.map((p: Loose) => ({ ref: { t: 'person', id: p.id }, rel: 'person', via: [] })) : [])
      .concat(N.graph.nodes.filter((n: Loose) => n.kind === 'perch' && n.townId === ref.id).map((n: Loose) => ({ ref: { t: 'g', id: n.id }, rel: 'also', via: [] })));
  }
  if (ref.t === 'quest') return N.graph.nodes.filter((n: Loose) => n.kind === 'questStep' && n.questId === ref.id)
    .sort((a: Loose, b: Loose) => a.stepIndex - b.stepIndex).map((n: Loose) => ({ ref: { t: 'g', id: n.id }, rel: 'step', via: [] }));
  if (!g) return [];
  if (dir === 'back') return mergeKids(seqCauses(N, g.id));
  if (g.kind === 'flag') return mergeKids((seqIndex(N).outE.get(g.id) || []).map((r: Loose) => ({ ref: { t: 'g', id: r.to }, rel: r.kind === 'blocks' ? 'blocks' : 'opens', via: [] })));
  if (g.kind === 'monument') {
    const scns = N.graph.nodes.filter((n: Loose) => n.kind === 'scenario' && n.interactableId === g.interactableId);
    if (isRoot && scns.length) return scns.map((n: Loose) => ({ ref: { t: 'g', id: n.id }, rel: 'if rolled', via: [] }));
    return mergeKids(seqEffects(N, g.id));
  }
  if (g.kind === 'scenario') {
    // A resolved scenario also fires everything its monument does on any success.
    const mon = 'mon:' + g.interactableId;
    return mergeKids(seqEffects(N, g.id, mon).concat(seqEffects(N, mon)));
  }
  return mergeKids(seqEffects(N, g.id, null, ref.skipFlags));
}

/**
 * Builds the visible tree from a root entity key. opts: { dir, expanded: Set<pathKey>,
 * more: Set<pathKey>, limit }. The root always shows its direct branches; a reference that is
 * already an ancestor is marked `cycle` and not expanded.
 */
export function seqBuildTree(N: Loose, rootKey: string, opts: Loose): Loose {
  const rootRef = seqRootRef(rootKey);
  const build = (ref: Loose, rel: Loose, via: string[], pathKey: string, depth: number, ancestors: Set<string>): Loose => {
    const node: Loose = { ref, rel, via, pathKey, depth, children: [], kidCount: 0, cycle: ancestors.has(refId(ref)), more: 0 };
    if (node.cycle) return node;
    const kids = seqChildren(N, ref, opts.dir, depth === 0);
    node.kidCount = kids.length;
    if (depth === 0 || opts.expanded.has(pathKey)) {
      const next = new Set(ancestors); next.add(refId(ref));
      const shown = opts.more.has(pathKey) ? kids : kids.slice(0, opts.limit);
      node.more = kids.length - shown.length;
      node.children = shown.map((k: Loose) => build(k.ref, k.rel, k.via, pathKey + '>' + refId(k.ref) + (k.rel === 'blocks' ? '!' : ''), depth + 1, next));
    }
    return node;
  };
  return build(rootRef, null, [], rootKey, 0, new Set());
}

/**
 * Tidy left-to-right tree layout. dims: { W, H, COL, GAP }. With `back`, the root is placed in
 * the right-most column and causes grow to the left.
 */
export function seqLayout(root: Loose, back: boolean, dims: Loose): Loose {
  let y = 0;
  const all: Loose[] = [];
  const place = (n: Loose) => {
    n.x = n.depth * (dims.W + dims.COL);
    all.push(n);
    if (n.children.length) {
      n.children.forEach(place);
      if (n.more) { n.moreY = y; y += 34 + dims.GAP; }
      n.y = (n.children[0].y + n.children[n.children.length - 1].y) / 2;
    } else { n.y = y; y += dims.H + dims.GAP; }
  };
  place(root);
  const maxDepth = Math.max(...all.map((n) => n.depth));
  if (back) for (const n of all) n.x = (maxDepth - n.depth) * (dims.W + dims.COL); // causes grow to the left
  return { all, maxDepth, width: (maxDepth + 1) * (dims.W + dims.COL), height: Math.max(y, dims.H) };
}

/** Boxes that could still be opened (the "More" button is done when there are none). */
export function seqOpenable(L: Loose): Loose[] { return L.all.filter((n: Loose) => n.kidCount && !n.cycle && !n.children.length); }

/* ----- Playthrough context & change detection ----- */

/** Lookups and provenance (where each flag / item / landmark state came from) for a /api/world result. */
export function worldContext(resp: Loose, N: Loose): Loose {
  void N;
  const W = resp.world;
  const timeline = resp.timeline && resp.timeline.length ? resp.timeline
    : [{ index: 0, epochId: W.chronicle.currentEpochId, loopCount: W.chronicle.loopCount, dialogues: resp.dialogues, interactions: [], acquired: [], flagsSet: [], questStepsCompleted: [], landmarkStates: W.chronicle.landmarkStates }];
  const flags = W.chronicle.globalFlags;
  const ctx: Loose = {
    W, timeline, visit: timeline[timeline.length - 1], eNow: timeline.length,
    presentTowns: new Set(W.towns.map((t: Loose) => t.townId)),
    presentMonuments: new Set(W.monuments.map((m: Loose) => m.interactableId)),
    rolled: new Map(W.monuments.map((m: Loose) => [m.interactableId, m.rolledScenario ? m.rolledScenario.id : null])),
    dialogueByNpc: new Map(resp.dialogues.map((d: Loose) => [d.npcId, d])),
    flagOn: (f: string) => !!flags[f],
    startItems: new Set(resp.ownedItemTags || []),
  };
  ctx.flagOrigin = new Map();
  ctx.itemOrigin = new Map();
  ctx.stateOrigin = new Map();
  for (const t of ctx.startItems) ctx.itemOrigin.set(t, { start: true });
  for (const v of timeline) {
    for (const d of v.dialogues) for (const f of d.flagsSet) if (!ctx.flagOrigin.has(f)) ctx.flagOrigin.set(f, { v, d });
    for (const t of v.acquired || []) if (!ctx.itemOrigin.has(t)) ctx.itemOrigin.set(t, { v });
    for (const x of v.interactions) {
      if (!x.success) continue;
      for (const f of x.flagsSet) if (!ctx.flagOrigin.has(f)) ctx.flagOrigin.set(f, { v, x });
      if (x.newState && x.newState !== x.stateBefore) ctx.stateOrigin.set(x.interactableId + ':' + x.newState, { v, x });
    }
  }
  return ctx;
}

/** What changed between two results of the same run (drives the "changed" highlights). */
export function worldDiff(resp: Loose, prev: Loose, N: Loose): Loose {
  const notes = new Map<string, string[]>();
  const add = (k: string, n: string) => { if (!notes.has(k)) notes.set(k, []); notes.get(k)!.push(n); };
  const out: Loose = { notes, newFlags: new Set(), epochChanged: false, prevQuest: new Map(), visitNotes: new Map() };
  if (!prev || !prev.world || !prev.timeline) return out;
  const W = resp.world, P = prev.world;
  const epochNow = W.chronicle.currentEpochId, epochPrev = P.chronicle.currentEpochId;
  out.epochChanged = epochNow !== epochPrev || W.chronicle.loopCount !== P.chronicle.loopCount;
  const prevD = new Map(prev.dialogues.map((d: Loose) => [d.npcId, d]));
  for (const d of resp.dialogues) {
    const p: Loose = prevD.get(d.npcId);
    if (!p || p.entryId === d.entryId) continue;
    add('npc:' + d.npcId, 'new line: ' + tierName(d.tierUsed).toLowerCase());
    const info = N.npcById.get(d.npcId);
    if (info) add('town:' + info.town.id, firstName(d.npcName) + ' has a new line');
  }
  const cur = resp.timeline[resp.timeline.length - 1];
  const pv = prev.timeline[prev.timeline.length - 1];
  for (const m of W.monuments) {
    const id = m.interactableId;
    const a = P.chronicle.landmarkStates[id], b = W.chronicle.landmarkStates[id];
    if (a !== b) add('mon:' + id, a + ' → ' + b);
    if (!pv || pv.index !== cur.index) continue;
    const now = cur.interactions.filter((x: Loose) => x.interactableId === id);
    const was = pv.interactions.filter((x: Loose) => x.interactableId === id);
    if (now.length > was.length) add('mon:' + id, now[now.length - 1].success ? 'interacted' : 'interaction failed');
    else if (now.length < was.length) add('mon:' + id, 'interaction undone');
  }
  for (const q of prev.quests.quests) out.prevQuest.set(q.questId, q);
  for (const q of resp.quests.quests) {
    const p = out.prevQuest.get(q.questId);
    if (!p) continue;
    for (const st of q.steps) {
      const ps = p.steps.find((x: Loose) => x.stepIndex === st.stepIndex);
      if (ps && ps.completed !== st.completed) add('quest:' + q.questId, 'step ' + (st.stepIndex + 1) + (st.completed ? ' done' : ' undone'));
    }
  }
  for (const f of Object.keys(W.chronicle.globalFlags)) if (W.chronicle.globalFlags[f] && !P.chronicle.globalFlags[f]) out.newFlags.add(f);
  for (const v of resp.timeline) {
    const old = prev.timeline[v.index];
    if (!old) out.visitNotes.set(v.index, ['new epoch']);
    else if (JSON.stringify(old) !== JSON.stringify(v)) out.visitNotes.set(v.index, ['updated']);
  }
  out.any = notes.size > 0 || out.newFlags.size > 0 || out.visitNotes.size > 0;
  return out;
}

/* ----- Editors ----- */

/** The record sent to the server for preview / save (for a line edit: the whole town). */
export function editRecord(N: Loose, ed: Loose, remove: boolean): Loose {
  if (ed.type === 'line') {
    const field = ed.tier === 1 ? 'tier1Personal' : ed.tier === 2 ? 'tier2Trait' : 'tier3Crisis';
    const town = clone(N.townById.get(ed.townId));
    delete town.origin;
    const npc = town.npcs.find((n: Loose) => n.id === ed.npcId);
    const list = npc.dialogue[field];
    const i = ed.originalId ? list.findIndex((x: Loose) => x.id === ed.originalId) : -1;
    const entry = clone(ed.draft);
    entry.lines = entry.lines.map((l: string) => l.trim()).filter(Boolean);
    if (ed.tier === 3 && !entry.epochId) delete entry.epochId;
    if (remove) { if (i >= 0) list.splice(i, 1); } else if (i >= 0) list[i] = entry; else list.push(entry);
    return town;
  }
  const rec = clone(ed.draft);
  if (ed.type === 'monument') for (const s of rec.scenarios) { if (!s.rewardCardId) delete s.rewardCardId; delete s.origin; }
  if (ed.type === 'quest') rec.steps.forEach((s: Loose, i: number) => { s.stepIndex = i; });
  return rec;
}

/** Why Save is disabled (null = ok). */
export function editProblem(N: Loose, ed: Loose): string | null {
  void N;
  const d = ed.draft;
  if (ed.type === 'line') return !d.id ? 'Needs an id.' : !d.lines.some((l: string) => l.trim()) ? 'Needs at least one line.' : null;
  if (ed.type === 'monument') {
    if (!d.name.trim()) return 'Needs a name.';
    const ids = d.scenarios.map((s: Loose) => s.id);
    if (new Set(ids).size !== ids.length) return 'Two scenarios share an id.';
    if (d.scenarios.some((s: Loose) => !s.title.trim())) return 'Every scenario needs a title.';
    return null;
  }
  if (ed.type === 'quest') {
    if (!d.title.trim()) return 'Needs a title.';
    if (d.steps.some((s: Loose) => !s.requiredFlag.trim())) return 'Every step needs a flag that completes it.';
    const needsId = (s: Loose) => s.rewardType === 'UtilityCard' || s.rewardType === 'ItemUnlock' || s.rewardType === 'ItemDurability';
    if (d.steps.some((s: Loose) => needsId(s) && !String(s.rewardId || '').trim())) return 'Pick the card or item each reward gives.';
    return null;
  }
  if (ed.type === 'shift') return !d.id || !d.fromState || !d.toState ? 'Needs an id, a from-state and a to-state.' : d.fromState === d.toState ? 'From and to states must differ.' : null;
  return null;
}

export function uniqueId(base: string, taken: Set<string>): string {
  let n = 1;
  while (taken.has(base + '_' + n)) n++;
  return base + '_' + n;
}

/* ----- Situation ----- */

export function defaultSituation(N: Loose): Loose {
  return { epochId: N.epochOrder[0].id, loopCount: 1, flags: [], itemTags: [], traits: ['curious', 'observant'], landmarkStates: {} };
}

/** A situation request that mirrors where a playthrough currently is. */
export function situationFromPlay(N: Loose, play: Loose): Loose {
  if (!play) return defaultSituation(N);
  const c = play.world.chronicle;
  return { epochId: c.currentEpochId, loopCount: c.loopCount, flags: Object.keys(c.globalFlags).filter((f) => c.globalFlags[f]),
    itemTags: c.ownedItemTags.slice(), traits: c.playerTraits.slice(), landmarkStates: Object.assign({}, c.landmarkStates) };
}

/** Everything shipped to the browser, in dependency-free order. */
export const CLIENT_LOGIC_FUNCTIONS = [
  pretty, firstName, pct, clip, clone, tierName, indexNarrative, graphAdjacency, entityNodes, causalClosure, buildLens,
  nodeFocusKey, seqRootRef, refId, seqIndex, seqEffects, seqCauses, mergeKids, personCommonFlags, seqChildren,
  seqBuildTree, seqLayout, seqOpenable, worldContext, worldDiff, editRecord, editProblem, uniqueId, defaultSituation,
  situationFromPlay,
] as const;

/** Browser source for CLIENT_LOGIC_FUNCTIONS (types are already stripped at runtime). */
export function clientLogicSource(): string {
  return CLIENT_LOGIC_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
