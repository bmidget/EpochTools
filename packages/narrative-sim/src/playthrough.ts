import type { CampaignBundle } from '../../../shared/src/schemas.ts';
import {
  DialogueResolver,
  type DialogueResolutionResult,
  type DialogueTrace,
} from './dialogueResolver.ts';
import { type CampaignQuestSummary, QuestTracker } from './questTracker.ts';
import { type GeneratedWorld, WorldSimulator } from './worldSim.ts';

/**
 * Deterministic playthrough of a seeded world across epochs.
 *
 * A playthrough is a seed plus an action log. It is always replayed from scratch, so the
 * same request always produces the same result (and the UI can undo by dropping the last
 * action). Per epoch the order is:
 *
 *   1. Arrival: every NPC in the rolled towns speaks once (flags apply immediately).
 *   2. The player's actions for that epoch, in order: `acquire` picks up an item's key tag
 *      (it counts from that moment on, never retroactively), `interact` uses a monument.
 *   3. `advance` closes the epoch and moves the Ouroboros cycle to the next one.
 */

export type PlaythroughAction =
  | { type: 'advance' }
  | { type: 'interact'; interactableId: string }
  | { type: 'acquire'; itemTag: string };

export interface PlaythroughRequest {
  seed: string;
  chosenCharacterId: string;
  /** Overworld key tags the player starts the run with (e.g. `clear_sand`). */
  ownedItemTags?: string[];
  actions?: PlaythroughAction[];
}

export interface EpochInteraction {
  interactableId: string;
  name: string;
  /** Key tag this interaction needed ('' = none). Rolled scenario tag overrides the monument's. */
  keyTag: string;
  success: boolean;
  reason?: string;
  stateBefore: string;
  newState?: string;
  flagsSet: string[];
  rewardCardId?: string;
}

export interface EpochVisit {
  /** 0-based position in the playthrough (keeps counting across loops). */
  index: number;
  epochId: string;
  loopCount: number;
  dialogues: DialogueResolutionResult[];
  interactions: EpochInteraction[];
  /** Key tags picked up during this visit. */
  acquired: string[];
  /** Flags that became set during this visit (arrival dialogue + interactions). */
  flagsSet: string[];
  /** Quest steps that became complete during this visit. */
  questStepsCompleted: Array<{ questId: string; stepIndex: number }>;
  /** Landmark states at the end of the visit. */
  landmarkStates: Record<string, string>;
}

export interface PlaythroughResult {
  world: GeneratedWorld;
  /** Arrival dialogue of the current (last) epoch. */
  dialogues: DialogueResolutionResult[];
  dialogueTraces: Array<DialogueTrace & { townId: string }>;
  quests: CampaignQuestSummary;
  timeline: EpochVisit[];
}

export const MAX_PLAYTHROUGH_ACTIONS = 500;

export class PlaythroughRequestError extends Error {}

/** Validates untrusted JSON into a playthrough request (throws PlaythroughRequestError). */
export function parsePlaythroughRequest(body: unknown): PlaythroughRequest {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b !== 'object' || Array.isArray(b)) {
    throw new PlaythroughRequestError('Request body must be a JSON object.');
  }
  const seed = b['seed'] ?? 'LOOP_ALPHA_42';
  const chosenCharacterId = b['chosenCharacterId'] ?? 'character_chronomancer';
  if (typeof seed !== 'string' && typeof seed !== 'number') {
    throw new PlaythroughRequestError('`seed` must be a string.');
  }
  if (typeof chosenCharacterId !== 'string') {
    throw new PlaythroughRequestError('`chosenCharacterId` must be a string.');
  }

  const rawTags = b['ownedItemTags'] ?? [];
  if (!Array.isArray(rawTags) || !rawTags.every((t) => typeof t === 'string')) {
    throw new PlaythroughRequestError('`ownedItemTags` must be an array of strings.');
  }

  const rawActions = b['actions'] ?? [];
  if (!Array.isArray(rawActions)) {
    throw new PlaythroughRequestError('`actions` must be an array.');
  }
  if (rawActions.length > MAX_PLAYTHROUGH_ACTIONS) {
    throw new PlaythroughRequestError(`At most ${MAX_PLAYTHROUGH_ACTIONS} actions are allowed.`);
  }
  const actions: PlaythroughAction[] = rawActions.map((a: unknown, i: number) => {
    const act = a as Record<string, unknown> | null;
    if (act && act['type'] === 'advance') return { type: 'advance' };
    if (act && act['type'] === 'acquire' && typeof act['itemTag'] === 'string' && act['itemTag']) {
      return { type: 'acquire', itemTag: act['itemTag'] };
    }
    if (act && act['type'] === 'interact' && typeof act['interactableId'] === 'string') {
      return { type: 'interact', interactableId: act['interactableId'] };
    }
    throw new PlaythroughRequestError(
      `actions[${i}] must be {"type":"advance"}, {"type":"interact","interactableId":"..."} or {"type":"acquire","itemTag":"..."}.`
    );
  });

  return { seed: String(seed), chosenCharacterId, ownedItemTags: [...new Set(rawTags as string[])], actions };
}

function setFlags(world: GeneratedWorld): Set<string> {
  return new Set(Object.keys(world.chronicle.globalFlags).filter((f) => world.chronicle.globalFlags[f]));
}

function completedSteps(tracker: QuestTracker, world: GeneratedWorld): Set<string> {
  const done = new Set<string>();
  for (const q of tracker.evaluateAllQuests(world.chronicle).quests) {
    for (const s of q.steps) if (s.completed) done.add(`${q.questId}\u0000${s.stepIndex}`);
  }
  return done;
}

export function runPlaythrough(bundle: CampaignBundle, request: PlaythroughRequest): PlaythroughResult {
  const sim = new WorldSimulator(bundle);
  const resolver = new DialogueResolver(bundle);
  const tracker = new QuestTracker(bundle);
  const world = sim.generateWorld(request.seed, request.chosenCharacterId);
  world.chronicle.ownedItemTags = [...new Set(request.ownedItemTags ?? [])];

  const timeline: EpochVisit[] = [];
  let dialogues: DialogueResolutionResult[] = [];
  let dialogueTraces: Array<DialogueTrace & { townId: string }> = [];
  let flagsAtStart = new Set<string>();
  let stepsAtStart = new Set<string>();

  const arrive = (): void => {
    flagsAtStart = setFlags(world);
    stepsAtStart = completedSteps(tracker, world);
    // NPCs are resolved in order and each line can set flags that later NPCs see, so
    // capture the explanation for each NPC right before it speaks.
    dialogueTraces = [];
    dialogues = world.towns.flatMap((tn) => {
      const townDef = bundle.towns.towns.find((t) => t.id === tn.townId);
      return (townDef?.npcs ?? []).map((npc) => {
        dialogueTraces.push({ townId: tn.townId, ...resolver.explainNpcDialogue(npc, world.chronicle) });
        return resolver.resolveNpcDialogue(npc, world.chronicle, true);
      });
    });
    timeline.push({
      index: timeline.length,
      epochId: world.chronicle.currentEpochId,
      loopCount: world.chronicle.loopCount,
      dialogues,
      interactions: [],
      acquired: [],
      flagsSet: [],
      questStepsCompleted: [],
      landmarkStates: {},
    });
  };

  const close = (visit: EpochVisit): void => {
    visit.flagsSet = [...setFlags(world)].filter((f) => !flagsAtStart.has(f));
    visit.questStepsCompleted = [...completedSteps(tracker, world)]
      .filter((k) => !stepsAtStart.has(k))
      .map((k) => {
        const [questId, step] = k.split('\u0000');
        return { questId: questId!, stepIndex: Number(step) };
      });
    visit.landmarkStates = { ...world.chronicle.landmarkStates };
  };

  arrive();
  for (const action of request.actions ?? []) {
    const visit = timeline[timeline.length - 1]!;
    if (action.type === 'advance') {
      close(visit);
      sim.advanceEpoch(world);
      arrive();
      continue;
    }
    if (action.type === 'acquire') {
      if (!world.chronicle.ownedItemTags.includes(action.itemTag)) {
        world.chronicle.ownedItemTags.push(action.itemTag);
        visit.acquired.push(action.itemTag);
      }
      continue;
    }
    const mon = world.monuments.find((m) => m.interactableId === action.interactableId);
    const stateBefore = world.chronicle.landmarkStates[action.interactableId] ?? mon?.currentState ?? '';
    const def = bundle.interactables.interactables.find((i) => i.id === action.interactableId);
    const keyTag = mon?.rolledScenario ? mon.rolledScenario.requiredKeyTag : (def?.requiredKeyTag ?? '');
    const res = sim.interactWithMonument(world, action.interactableId, world.chronicle.ownedItemTags);
    visit.interactions.push({
      interactableId: action.interactableId,
      name: mon?.physicalSetPiece ?? action.interactableId,
      keyTag,
      success: res.success,
      ...(res.reason ? { reason: res.reason } : {}),
      stateBefore,
      ...(res.newState !== undefined ? { newState: res.newState } : {}),
      flagsSet: [...new Set(res.flagsSet)],
      ...(res.rewardCardId ? { rewardCardId: res.rewardCardId } : {}),
    });
  }
  close(timeline[timeline.length - 1]!);

  return {
    world,
    dialogues,
    dialogueTraces,
    quests: tracker.evaluateAllQuests(world.chronicle),
    timeline,
  };
}

/* -------------------------------------------------------------------------------------------
 * Forecast: "if I do X in this epoch, what opens up?" -- answered by actually replaying the
 * playthrough with the extra action and comparing against simply advancing.
 * ----------------------------------------------------------------------------------------- */

export type UnlockKind = 'line' | 'quest' | 'shift' | 'state';

export interface UnlockReason {
  kind: 'flag' | 'item' | 'trait' | 'state';
  id: string;
}

export interface Unlock {
  /** Stable identity used for diffing (e.g. `line:npc_dune_tinker:tinker_hist_mill`). */
  key: string;
  kind: UnlockKind;
  /** `now` = happens in the current epoch; `next` = shows up on arrival in the next epoch. */
  when: 'now' | 'next';
  npcId?: string;
  npcName?: string;
  entryId?: string;
  tier?: 1 | 2 | 3;
  line?: string;
  questId?: string;
  questTitle?: string;
  stepIndex?: number;
  interactableId?: string;
  landmarkName?: string;
  fromState?: string;
  toState?: string;
  keyTag?: string;
  epochId?: string;
  because: UnlockReason[];
}

export interface ForecastOption {
  interactableId: string;
  name: string;
  /** Key tag required to interact here ('' = none). */
  keyTag: string;
  /** Key tags the player would pick up right now for this option (entry key and/or landmark-shift key). */
  acquire: string[];
  success: boolean;
  reason?: string;
  alreadyDoneThisEpoch: boolean;
  /** What this action opens compared with just advancing. */
  unlocks: Unlock[];
}

export interface Forecast {
  fromEpochId: string;
  nextEpochId: string;
  nextLoopCount: number;
  /** What opens on arrival in the next epoch if the player advances now. */
  onAdvance: Unlock[];
  options: ForecastOption[];
}

function unlockSnapshot(bundle: CampaignBundle, afterAdvance: PlaythroughResult): Map<string, Unlock> {
  const tl = afterAdvance.timeline;
  const next = tl[tl.length - 1]!;
  const cur = tl[tl.length - 2]!;
  const out = new Map<string, Unlock>();
  const traits = new Set(afterAdvance.world.chronicle.playerTraits);

  for (const d of next.dialogues) {
    if (d.tierUsed > 2) continue;
    const npc = bundle.towns.towns.flatMap((t) => t.npcs).find((n) => n.id === d.npcId);
    const because: UnlockReason[] = [];
    if (d.tierUsed === 1) {
      const e = npc?.dialogue.tier1Personal.find((x) => x.id === d.entryId);
      for (const f of e?.requiredFlags ?? []) because.push({ kind: 'flag', id: f });
    } else {
      const e = npc?.dialogue.tier2Trait.find((x) => x.id === d.entryId);
      for (const t of e?.requiredItemTags ?? []) because.push({ kind: 'item', id: t });
      for (const t of e?.requiredTraits ?? []) if (traits.has(t)) because.push({ kind: 'trait', id: t });
    }
    const key = `line:${d.npcId}:${d.entryId}`;
    out.set(key, {
      key, kind: 'line', when: 'next', npcId: d.npcId, npcName: d.npcName, entryId: d.entryId,
      tier: d.tierUsed, line: d.lines[0], epochId: next.epochId, because,
    });
  }

  const questTitle = new Map(bundle.quests.quests.map((q) => [q.id, q.title]));
  const questFlag = (questId: string, step: number) =>
    bundle.quests.quests.find((q) => q.id === questId)?.steps.find((s) => s.stepIndex === step)?.requiredFlag ?? '';
  for (const [visit, when] of [[cur, 'now'], [next, 'next']] as const) {
    for (const q of visit.questStepsCompleted) {
      const key = `quest:${q.questId}:${q.stepIndex}`;
      out.set(key, {
        key, kind: 'quest', when, questId: q.questId, questTitle: questTitle.get(q.questId) ?? q.questId,
        stepIndex: q.stepIndex, epochId: visit.epochId, because: [{ kind: 'flag', id: questFlag(q.questId, q.stepIndex) }],
      });
    }
  }

  const names = new Map(bundle.interactables.interactables.map((i) => [i.id, i]));
  for (const inter of cur.interactions) {
    if (!inter.success || !inter.newState || inter.newState === inter.stateBefore) continue;
    const key = `state:${inter.interactableId}:${inter.newState}`;
    out.set(key, {
      key, kind: 'state', when: 'now', interactableId: inter.interactableId, landmarkName: inter.name,
      fromState: inter.stateBefore, toState: inter.newState, keyTag: inter.keyTag, epochId: cur.epochId,
      because: inter.keyTag ? [{ kind: 'item', id: inter.keyTag }] : [],
    });
  }

  const present = new Set(afterAdvance.world.monuments.map((m) => m.interactableId));
  for (const xf of bundle.epochs.landmarkTransformations) {
    if (xf.triggerEpochId !== next.epochId || !present.has(xf.landmarkId)) continue;
    if (next.landmarkStates[xf.landmarkId] !== xf.fromState) continue;
    const key = `shift:${xf.id}`;
    out.set(key, {
      key, kind: 'shift', when: 'next', interactableId: xf.landmarkId, landmarkName: names.get(xf.landmarkId)?.name ?? xf.landmarkId,
      fromState: xf.fromState, toState: xf.toState, keyTag: xf.requiredActionTag, epochId: next.epochId,
      because: [{ kind: 'state', id: xf.fromState }, { kind: 'item', id: xf.requiredActionTag }],
    });
  }
  return out;
}

export function forecastNextEpoch(
  bundle: CampaignBundle,
  request: PlaythroughRequest,
  current: PlaythroughResult
): Forecast {
  const actions = request.actions ?? [];
  const owned = new Set(current.world.chronicle.ownedItemTags);
  const advance: PlaythroughAction = { type: 'advance' };
  const baseline = runPlaythrough(bundle, { ...request, actions: [...actions, advance] });
  const base = unlockSnapshot(bundle, baseline);
  const nextVisit = baseline.timeline[baseline.timeline.length - 1]!;

  // Opens on advance: unlocked lines that differ from what NPCs say now, arrival quest steps, new shift chances.
  const nowLine = new Map(current.dialogues.map((d) => [d.npcId, d.entryId]));
  const onAdvance = [...base.values()].filter((u) =>
    u.kind === 'line' ? nowLine.get(u.npcId!) !== u.entryId : u.when === 'next'
  );

  const visitNow = current.timeline[current.timeline.length - 1]!;
  const epochNow = current.world.chronicle.currentEpochId;
  const grantable = (tag: string) => bundle.items.items.some((i) => i.overworldKeyTag === tag);
  const missing = (tags: string[]) => [...new Set(tags.filter((t) => t && !owned.has(t) && grantable(t)))];
  const options: ForecastOption[] = [];

  for (const mon of current.world.monuments) {
    const def = bundle.interactables.interactables.find((i) => i.id === mon.interactableId);
    const keyTag = mon.rolledScenario ? mon.rolledScenario.requiredKeyTag : (def?.requiredKeyTag ?? '');
    const stateNow = current.world.chronicle.landmarkStates[mon.interactableId] ?? mon.currentState;
    // Landmark shifts that could fire here *this* epoch need their own action key.
    const shiftTags = bundle.epochs.landmarkTransformations
      .filter((x) => x.landmarkId === mon.interactableId && x.triggerEpochId === epochNow && x.fromState === stateNow)
      .map((x) => x.requiredActionTag);
    const variants = [missing([keyTag])];
    const full = missing([keyTag, ...shiftTags]);
    if (full.length > variants[0]!.length) variants.push(full);

    let previousKeys: string | null = null;
    for (const acquire of variants) {
      // Pick up missing keys *now* (never retroactively), interact, then advance.
      const res = runPlaythrough(bundle, {
        ...request,
        actions: [
          ...actions,
          ...acquire.map((itemTag): PlaythroughAction => ({ type: 'acquire', itemTag })),
          { type: 'interact', interactableId: mon.interactableId },
          advance,
        ],
      });
      const visit = res.timeline[res.timeline.length - 2]!;
      const attempt = visit.interactions[visit.interactions.length - 1];
      const unlocks = attempt?.success ? [...unlockSnapshot(bundle, res).values()].filter((u) => !base.has(u.key)) : [];
      const keys = unlocks.map((u) => u.key).sort().join('|');
      if (previousKeys !== null && keys === previousKeys) continue; // extra item changes nothing
      previousKeys = keys;
      options.push({
        interactableId: mon.interactableId,
        name: mon.physicalSetPiece,
        keyTag,
        acquire,
        success: attempt?.success ?? false,
        ...(attempt?.reason ? { reason: attempt.reason } : {}),
        alreadyDoneThisEpoch: visitNow.interactions.some((x) => x.interactableId === mon.interactableId && x.success),
        unlocks,
      });
    }
  }

  return {
    fromEpochId: current.world.chronicle.currentEpochId,
    nextEpochId: nextVisit.epochId,
    nextLoopCount: nextVisit.loopCount,
    onAdvance,
    options,
  };
}
