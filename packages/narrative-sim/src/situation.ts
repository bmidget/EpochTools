import type { CampaignBundle, ChronicleState, DialogueTier1Entry, DialogueTier2Entry } from '../../../shared/src/schemas.ts';
import { DialogueResolver } from './dialogueResolver.ts';

/**
 * "What is available when these things are true?"
 *
 * A situation is a hand-picked chronicle: the current epoch and loop, the flags that are set,
 * the key items carried, the player's traits and the landmark states. It is evaluated against
 * the whole campaign (no seed), using the same dialogue rules as the simulator, and reports
 * what is open now plus what is exactly one missing piece away.
 */

export interface SituationRequest {
  epochId: string;
  loopCount: number;
  flags: string[];
  itemTags: string[];
  traits: string[];
  landmarkStates: Record<string, string>;
}

export type Missing =
  | { kind: 'flag'; id: string }
  | { kind: 'notFlag'; id: string }
  | { kind: 'item'; id: string }
  | { kind: 'trait'; id: string; anyOf: string[] }
  | { kind: 'loop'; id: string };

export interface SituationLine {
  entryId: string;
  tier: 1 | 2 | 3;
  line: string;
  setsFlags: string[];
}

export interface SituationPerson {
  npcId: string;
  npcName: string;
  townId: string;
  townName: string;
  says: SituationLine | null;
  /** Lines that need exactly one more thing. `wouldPlay` = it would then replace what they say. */
  oneAway: Array<SituationLine & { missing: Missing; wouldPlay: boolean }>;
}

export interface SituationPlace {
  interactableId: string;
  name: string;
  biomeId: string;
  state: string;
  /** Each way this monument can roll (or the monument itself when it has no scenarios). */
  options: Array<{ id: string; title: string; chance: number; keyTag: string; canDo: boolean; setsFlags: string[] }>;
  /** Landmark shifts that can happen in this epoch from the current state. */
  shiftsNow: Array<{ id: string; toState: string; actionTag: string; canDo: boolean }>;
  /** Shifts from the current state that belong to a different epoch. */
  shiftsLater: Array<{ id: string; toState: string; actionTag: string; epochId: string }>;
}

export interface SituationResult {
  situation: SituationRequest;
  people: SituationPerson[];
  places: SituationPlace[];
  perches: Array<{ townId: string; townName: string; perchId: string; keyTag: string; canDo: boolean; setsFlag: string; line: string }>;
  quests: Array<{ questId: string; title: string; steps: Array<{ stepIndex: number; epochId: string; description: string; requiredFlag: string; done: boolean }> }>;
}

export class SituationRequestError extends Error {}

const strList = (v: unknown, name: string): string[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw new SituationRequestError(`${name} must be an array of strings.`);
  return [...new Set(v as string[])];
};

export function parseSituationRequest(body: unknown, bundle: CampaignBundle): SituationRequest {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b !== 'object' || Array.isArray(b)) throw new SituationRequestError('Body must be a JSON object.');
  const epochs = [...bundle.epochs.epochs].sort((a, c) => a.order - c.order);
  const epochId = b['epochId'] === undefined ? (epochs[0]?.id ?? '') : b['epochId'];
  if (typeof epochId !== 'string' || !epochs.some((e) => e.id === epochId)) throw new SituationRequestError('epochId must be a known epoch.');
  const loopCount = b['loopCount'] === undefined ? 1 : b['loopCount'];
  if (typeof loopCount !== 'number' || !Number.isInteger(loopCount) || loopCount < 1) throw new SituationRequestError('loopCount must be an integer ≥ 1.');
  const ls = b['landmarkStates'] ?? {};
  if (typeof ls !== 'object' || Array.isArray(ls) || Object.values(ls as object).some((x) => typeof x !== 'string')) {
    throw new SituationRequestError('landmarkStates must map landmark ids to state names.');
  }
  return {
    epochId,
    loopCount,
    flags: strList(b['flags'], 'flags'),
    itemTags: strList(b['itemTags'], 'itemTags'),
    traits: strList(b['traits'], 'traits'),
    landmarkStates: ls as Record<string, string>,
  };
}

function chronicleFor(bundle: CampaignBundle, req: SituationRequest): ChronicleState {
  const landmarkStates: Record<string, string> = {};
  for (const i of bundle.interactables.interactables) landmarkStates[i.id] = req.landmarkStates[i.id] ?? i.initialState;
  return {
    loopCount: req.loopCount,
    currentEpochId: req.epochId,
    corruption: 0,
    globalFlags: Object.fromEntries(req.flags.map((f) => [f, true])),
    scopedFlags: {},
    playerTraits: [...req.traits],
    ownedItemTags: [...req.itemTags],
    landmarkStates,
  };
}

function missingFor1(e: DialogueTier1Entry, req: SituationRequest): Missing[] {
  const flags = new Set(req.flags);
  const out: Missing[] = [];
  for (const f of e.requiredFlags) if (!flags.has(f)) out.push({ kind: 'flag', id: f });
  for (const f of e.forbiddenFlags) if (flags.has(f)) out.push({ kind: 'notFlag', id: f });
  if (req.loopCount < e.minLoop) out.push({ kind: 'loop', id: String(e.minLoop) });
  return out;
}

function missingFor2(e: DialogueTier2Entry, req: SituationRequest): Missing[] {
  const out: Missing[] = [];
  if (e.requiredTraits.length && !e.requiredTraits.some((t) => req.traits.includes(t))) {
    out.push({ kind: 'trait', id: e.requiredTraits[0]!, anyOf: [...e.requiredTraits] });
  }
  for (const t of e.requiredItemTags) if (!req.itemTags.includes(t)) out.push({ kind: 'item', id: t });
  return out;
}

/** The situation with one missing piece supplied. */
function withPiece(req: SituationRequest, m: Missing): SituationRequest {
  switch (m.kind) {
    case 'flag': return { ...req, flags: [...req.flags, m.id] };
    case 'notFlag': return { ...req, flags: req.flags.filter((f) => f !== m.id) };
    case 'item': return { ...req, itemTags: [...req.itemTags, m.id] };
    case 'trait': return { ...req, traits: [...req.traits, m.id] };
    case 'loop': return { ...req, loopCount: Number(m.id) };
  }
}

export function evaluateSituation(bundle: CampaignBundle, req: SituationRequest): SituationResult {
  const resolver = new DialogueResolver(bundle);
  const chronicle = chronicleFor(bundle, req);
  const items = new Set(req.itemTags);

  const people: SituationPerson[] = [];
  for (const town of bundle.towns.towns) {
    for (const npc of town.npcs) {
      const trace = resolver.explainNpcDialogue(npc, chronicle);
      const all = [
        ...npc.dialogue.tier1Personal.map((e) => ({ e, tier: 1 as const, missing: missingFor1(e, req) })),
        ...npc.dialogue.tier2Trait.map((e) => ({ e, tier: 2 as const, missing: missingFor2(e, req) })),
      ];
      const used = [...npc.dialogue.tier1Personal, ...npc.dialogue.tier2Trait, ...npc.dialogue.tier3Crisis].find((e) => e.id === trace.entryId);
      const says = used ? { entryId: used.id, tier: trace.tierUsed, line: used.lines[0] ?? '', setsFlags: [...used.setsFlags] } : null;
      const oneAway = all
        .filter(({ missing }) => missing.length === 1)
        .map(({ e, tier, missing }) => {
          const next = resolver.explainNpcDialogue(npc, chronicleFor(bundle, withPiece(req, missing[0]!)));
          return { entryId: e.id, tier, line: e.lines[0] ?? '', setsFlags: [...e.setsFlags], missing: missing[0]!, wouldPlay: next.entryId === e.id };
        });
      people.push({ npcId: npc.id, npcName: npc.name, townId: town.id, townName: town.name, says, oneAway });
    }
  }

  const places: SituationPlace[] = bundle.interactables.interactables.map((inter) => {
    const state = chronicle.landmarkStates[inter.id] ?? inter.initialState;
    const total = inter.scenarios.reduce((s, x) => s + Math.max(0, x.weight), 0);
    const options = inter.scenarios.length
      ? inter.scenarios.map((s) => ({
          id: s.id, title: s.title, chance: total > 0 ? Math.max(0, s.weight) / total : 0, keyTag: s.requiredKeyTag,
          canDo: !s.requiredKeyTag || items.has(s.requiredKeyTag), setsFlags: [...new Set([...inter.setsFlags, ...s.setsFlags])],
        }))
      : [{ id: inter.id, title: inter.name, chance: 1, keyTag: inter.requiredKeyTag, canDo: !inter.requiredKeyTag || items.has(inter.requiredKeyTag), setsFlags: [...inter.setsFlags] }];
    const shifts = bundle.epochs.landmarkTransformations.filter((x) => x.landmarkId === inter.id && x.fromState === state);
    return {
      interactableId: inter.id, name: inter.name, biomeId: inter.biomeId, state, options,
      shiftsNow: shifts.filter((x) => x.triggerEpochId === req.epochId).map((x) => ({ id: x.id, toState: x.toState, actionTag: x.requiredActionTag, canDo: items.has(x.requiredActionTag) })),
      shiftsLater: shifts.filter((x) => x.triggerEpochId !== req.epochId).map((x) => ({ id: x.id, toState: x.toState, actionTag: x.requiredActionTag, epochId: x.triggerEpochId })),
    };
  });

  const perches = bundle.towns.towns.flatMap((t) => (t.eavesdropPerches ?? []).map((p) => ({
    townId: t.id, townName: t.name, perchId: p.id, keyTag: p.requiredKeyTag, canDo: !p.requiredKeyTag || items.has(p.requiredKeyTag), setsFlag: p.setsFlag, line: p.overheardLine,
  })));

  const flags = new Set(req.flags);
  const quests = bundle.quests.quests.map((q) => ({
    questId: q.id, title: q.title,
    steps: [...q.steps].sort((a, b) => a.stepIndex - b.stepIndex).map((s) => ({
      stepIndex: s.stepIndex, epochId: s.epochId, description: s.description, requiredFlag: s.requiredFlag, done: flags.has(s.requiredFlag),
    })),
  }));

  return { situation: req, people, places, perches, quests };
}
