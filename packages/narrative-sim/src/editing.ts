import type {
  CampaignBundle,
  InteractableDefinition,
  LandmarkTransformation,
  QuestDefinition,
  TownDefinition,
} from '../../../shared/src/schemas.ts';
import { validateCampaign } from '../../../shared/src/validator.ts';
import { DialogueResolver } from './dialogueResolver.ts';
import { buildInteractionGraph } from './interactionGraph.ts';
import { type PlaythroughRequest, runPlaythrough } from './playthrough.ts';

/**
 * Editing support for the Narrative Sim inspector.
 *
 * Edits are always saved to the Playground layer (copy-on-write overrides by id); Master data
 * is never written here. Before saving, `previewTownEdit` shows the impact of an edit on the
 * current playthrough, the 100-seed reachability audit, the interaction graph and the validator.
 */

export class EditRequestError extends Error {}

/** Record kinds the inspector can edit (each maps to one Playground override file). */
export type EditKind = 'town' | 'interactable' | 'quest' | 'transform';
export type EditRecord = TownDefinition | InteractableDefinition | QuestDefinition | LandmarkTransformation;
export const EDIT_KINDS: readonly EditKind[] = ['town', 'interactable', 'quest', 'transform'];

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Validates an untrusted town payload before it is previewed or written to disk. */
export function parseTownEdit(body: unknown): TownDefinition {
  return validateTown((body as { town?: unknown } | null)?.town);
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (o: Record<string, unknown>, k: string, where: string, allowEmpty = false): string => {
  const v = o[k];
  if (typeof v !== 'string' || (!allowEmpty && !v)) throw new EditRequestError(`${where}.${k} must be a ${allowEmpty ? '' : 'non-empty '}string.`);
  return v;
};
const strs = (o: Record<string, unknown>, k: string, where: string): string[] => {
  if (!isStringArray(o[k])) throw new EditRequestError(`${where}.${k} must be an array of strings.`);
  return o[k] as string[];
};
const stripOrigin = <T extends { origin?: unknown }>(r: T): T => {
  const copy = { ...r };
  delete copy.origin;
  return copy;
};

/** Validates { kind, record } (or the legacy { town }) into a typed edit. */
export function parseEdit(body: unknown): { kind: EditKind; record: EditRecord } {
  if (!isObject(body)) throw new EditRequestError('Body must be a JSON object.');
  if (body['town'] !== undefined && body['kind'] === undefined) return { kind: 'town', record: validateTown(body['town']) };
  const kind = body['kind'];
  if (typeof kind !== 'string' || !EDIT_KINDS.includes(kind as EditKind)) {
    throw new EditRequestError(`kind must be one of ${EDIT_KINDS.join(', ')}.`);
  }
  const rec = body['record'];
  switch (kind as EditKind) {
    case 'town': return { kind: 'town', record: validateTown(rec) };
    case 'interactable': return { kind: 'interactable', record: validateInteractable(rec) };
    case 'quest': return { kind: 'quest', record: validateQuest(rec) };
    case 'transform': return { kind: 'transform', record: validateTransform(rec) };
  }
  throw new EditRequestError('Unknown kind.');
}

export function validateInteractable(raw: unknown): InteractableDefinition {
  if (!isObject(raw)) throw new EditRequestError('record must be an object.');
  const w = 'record';
  for (const k of ['id', 'name', 'kind', 'biomeId', 'initialState']) str(raw, k, w);
  str(raw, 'requiredKeyTag', w, true);
  strs(raw, 'setsFlags', w);
  if (!Array.isArray(raw['scenarios'])) throw new EditRequestError('record.scenarios must be an array.');
  const ids = new Set<string>();
  (raw['scenarios'] as unknown[]).forEach((s, i) => {
    const at = `record.scenarios[${i}]`;
    if (!isObject(s)) throw new EditRequestError(`${at} must be an object.`);
    const id = str(s, 'id', at);
    if (ids.has(id)) throw new EditRequestError(`${at}: duplicate scenario id '${id}'.`);
    ids.add(id);
    str(s, 'title', at);
    str(s, 'description', at, true);
    str(s, 'requiredKeyTag', at, true);
    strs(s, 'setsFlags', at);
    if (typeof s['weight'] !== 'number' || !Number.isFinite(s['weight']) || s['weight'] < 0) {
      throw new EditRequestError(`${at}.weight must be a number ≥ 0.`);
    }
    if (s['rewardCardId'] !== undefined && typeof s['rewardCardId'] !== 'string') throw new EditRequestError(`${at}.rewardCardId must be a string.`);
  });
  const rec = stripOrigin(raw as unknown as InteractableDefinition);
  return { ...rec, scenarios: rec.scenarios.map((s) => stripOrigin(s)) };
}

export function validateQuest(raw: unknown): QuestDefinition {
  if (!isObject(raw)) throw new EditRequestError('record must be an object.');
  const w = 'record';
  for (const k of ['id', 'title', 'questType']) str(raw, k, w);
  if (typeof raw['isMultiEpoch'] !== 'boolean') throw new EditRequestError('record.isMultiEpoch must be true or false.');
  if (!Array.isArray(raw['steps']) || raw['steps'].length === 0) throw new EditRequestError('record.steps needs at least one step.');
  const idx = new Set<number>();
  (raw['steps'] as unknown[]).forEach((s, i) => {
    const at = `record.steps[${i}]`;
    if (!isObject(s)) throw new EditRequestError(`${at} must be an object.`);
    if (typeof s['stepIndex'] !== 'number' || !Number.isInteger(s['stepIndex']) || s['stepIndex'] < 0) throw new EditRequestError(`${at}.stepIndex must be an integer ≥ 0.`);
    if (idx.has(s['stepIndex'] as number)) throw new EditRequestError(`${at}: duplicate stepIndex ${s['stepIndex']}.`);
    idx.add(s['stepIndex'] as number);
    for (const k of ['epochId', 'requiredFlag', 'rewardType']) str(s, k, at);
    str(s, 'description', at, true);
    str(s, 'rewardId', at, true);
  });
  return stripOrigin(raw as unknown as QuestDefinition);
}

export function validateTransform(raw: unknown): LandmarkTransformation {
  if (!isObject(raw)) throw new EditRequestError('record must be an object.');
  const w = 'record';
  for (const k of ['id', 'landmarkId', 'fromState', 'toState', 'triggerEpochId', 'targetEpochId', 'requiredActionTag']) str(raw, k, w);
  str(raw, 'description', w, true);
  if (raw['fromState'] === raw['toState']) throw new EditRequestError('record.toState must differ from fromState.');
  return stripOrigin(raw as unknown as LandmarkTransformation);
}

function validateTown(raw: unknown): TownDefinition {
  const t = raw as Record<string, unknown> | undefined;
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new EditRequestError('Body must be { "town": { ... } }.');
  if (typeof t['id'] !== 'string' || !t['id']) throw new EditRequestError('town.id must be a non-empty string.');
  if (typeof t['name'] !== 'string') throw new EditRequestError('town.name must be a string.');
  if (typeof t['biomeId'] !== 'string') throw new EditRequestError('town.biomeId must be a string.');
  if (!t['epochVariants'] || typeof t['epochVariants'] !== 'object') throw new EditRequestError('town.epochVariants must be an object.');
  if (!isStringArray(t['cameoPool'])) throw new EditRequestError('town.cameoPool must be an array of strings.');
  if (!Array.isArray(t['npcs'])) throw new EditRequestError('town.npcs must be an array.');

  const seenEntryIds = new Set<string>();
  (t['npcs'] as unknown[]).forEach((raw, i) => {
    const npc = raw as Record<string, unknown>;
    const where = `town.npcs[${i}]`;
    if (!npc || typeof npc['id'] !== 'string' || typeof npc['name'] !== 'string') throw new EditRequestError(`${where} needs string id and name.`);
    const d = npc['dialogue'] as Record<string, unknown> | undefined;
    if (!d || !Array.isArray(d['tier1Personal']) || !Array.isArray(d['tier2Trait']) || !Array.isArray(d['tier3Crisis'])) {
      throw new EditRequestError(`${where}.dialogue needs tier1Personal, tier2Trait and tier3Crisis arrays.`);
    }
    const check = (tier: string, fields: string[]) => {
      (d[tier] as unknown[]).forEach((rawE, j) => {
        const e = rawE as Record<string, unknown>;
        const at = `${where}.dialogue.${tier}[${j}]`;
        if (!e || typeof e['id'] !== 'string' || !e['id']) throw new EditRequestError(`${at}.id must be a non-empty string.`);
        if (seenEntryIds.has(`${npc['id']}/${e['id']}`)) throw new EditRequestError(`${at}: duplicate line id '${e['id']}'.`);
        seenEntryIds.add(`${npc['id']}/${e['id']}`);
        if (!isStringArray(e['lines']) || (e['lines'] as string[]).length === 0) throw new EditRequestError(`${at}.lines needs at least one line.`);
        if (!isStringArray(e['setsFlags'])) throw new EditRequestError(`${at}.setsFlags must be an array of strings.`);
        for (const f of fields) if (!isStringArray(e[f])) throw new EditRequestError(`${at}.${f} must be an array of strings.`);
      });
    };
    check('tier1Personal', ['requiredFlags', 'forbiddenFlags']);
    check('tier2Trait', ['requiredTraits', 'requiredItemTags']);
    check('tier3Crisis', []);
    for (const [j, e] of (d['tier1Personal'] as Array<Record<string, unknown>>).entries()) {
      if (typeof e['minLoop'] !== 'number' || !Number.isFinite(e['minLoop'])) {
        throw new EditRequestError(`${where}.dialogue.tier1Personal[${j}].minLoop must be a number.`);
      }
    }
  });
  const town = { ...(t as unknown as TownDefinition) };
  delete town.origin;
  return town;
}

/** Returns a copy of the bundle with the town added or replaced (as the Playground overlay would). */
export function applyTownEdit(bundle: CampaignBundle, town: TownDefinition): CampaignBundle {
  return applyEdit(bundle, 'town', town);
}

/** Returns a copy of the bundle with the record added or replaced, as the Playground overlay would. */
export function applyEdit(bundle: CampaignBundle, kind: EditKind, record: EditRecord): CampaignBundle {
  const clone = JSON.parse(JSON.stringify(bundle)) as CampaignBundle;
  const put = <T extends { id: string }>(list: T[], rec: T) => {
    const tagged = { ...rec, origin: 'playground' as const };
    const i = list.findIndex((x) => x.id === rec.id);
    if (i >= 0) list[i] = tagged;
    else list.push(tagged);
  };
  if (kind === 'town') put(clone.towns.towns, record as TownDefinition);
  else if (kind === 'interactable') put(clone.interactables.interactables, record as InteractableDefinition);
  else if (kind === 'quest') put(clone.quests.quests, record as QuestDefinition);
  else put(clone.epochs.landmarkTransformations, record as LandmarkTransformation);
  return clone;
}

export interface EditImpact {
  /** Validator issues that the edit introduces / resolves. */
  validation: { added: string[]; resolved: string[] };
  /** Interaction-graph warnings (e.g. a flag nothing sets) that appear / disappear. */
  graphWarnings: { added: string[]; resolved: string[] };
  /** 100-seed reachability audit before and after. */
  audit: { beforeClear: boolean; afterClear: boolean; added: string[]; resolved: string[] };
  /** Effect on the current playthrough, if one was supplied. */
  run: {
    lines: Array<{ visit: number; epochId: string; npcId: string; npcName: string; before: string; after: string }>;
    quests: Array<{ questId: string; title: string; stepIndex: number; before: boolean; after: boolean }>;
    landmarks: Array<{ interactableId: string; before: string; after: string }>;
    /** Monuments whose rolled scenario changes on this seed (e.g. after editing weights). */
    rolls: Array<{ interactableId: string; before: string; after: string }>;
  } | null;
  noEffect: boolean;
}

const AUDIT_SEEDS = Array.from({ length: 100 }, (_, i) => `AUDIT_SEED_${i + 1}`);

function diffLists(before: string[], after: string[]): { added: string[]; resolved: string[] } {
  const b = new Set(before);
  const a = new Set(after);
  return { added: after.filter((x) => !b.has(x)), resolved: before.filter((x) => !a.has(x)) };
}

function auditIssues(bundle: CampaignBundle): { clear: boolean; issues: string[] } {
  const r = new DialogueResolver(bundle).auditReachability(AUDIT_SEEDS);
  return {
    clear: r.allClear,
    issues: [
      ...r.softLocks.map((x) => `soft-lock: ${x}`),
      ...r.unreachableQuests.map((x) => `unreachable quest step: ${x}`),
      ...r.unreachableTier1Dialogues.map((x) => `unreachable personal line: ${x}`),
    ],
  };
}

export function previewTownEdit(bundle: CampaignBundle, town: TownDefinition, world: PlaythroughRequest | null): EditImpact {
  return previewEdit(bundle, 'town', town, world);
}

export function previewEdit(
  bundle: CampaignBundle,
  kind: EditKind,
  record: EditRecord,
  world: PlaythroughRequest | null
): EditImpact {
  const edited = applyEdit(bundle, kind, record);

  const v0 = validateCampaign(bundle);
  const v1 = validateCampaign(edited);
  const fmt = (i: { severity: string; message: string }) => `${i.severity}: ${i.message}`;
  const validation = diffLists([...v0.errors, ...v0.warnings].map(fmt), [...v1.errors, ...v1.warnings].map(fmt));

  const graphWarnings = diffLists(
    buildInteractionGraph(bundle).warnings.map((w) => w.message),
    buildInteractionGraph(edited).warnings.map((w) => w.message)
  );

  const a0 = auditIssues(bundle);
  const a1 = auditIssues(edited);
  const audit = { beforeClear: a0.clear, afterClear: a1.clear, ...diffLists(a0.issues, a1.issues) };

  let run: EditImpact['run'] = null;
  if (world) {
    const r0 = runPlaythrough(bundle, world);
    const r1 = runPlaythrough(edited, world);
    const lines: NonNullable<EditImpact['run']>['lines'] = [];
    r1.timeline.forEach((visit, vi) => {
      const before = r0.timeline[vi];
      for (const d of visit.dialogues) {
        const old = before?.dialogues.find((x) => x.npcId === d.npcId);
        const was = old ? `T${old.tierUsed} ${old.entryId}` : '(not present)';
        const now = `T${d.tierUsed} ${d.entryId}`;
        if (was !== now) lines.push({ visit: vi, epochId: visit.epochId, npcId: d.npcId, npcName: d.npcName, before: was, after: now });
      }
    });
    const quests: NonNullable<EditImpact['run']>['quests'] = [];
    for (const q of r1.quests.quests) {
      const old = r0.quests.quests.find((x) => x.questId === q.questId);
      for (const s of q.steps) {
        const was = old?.steps.find((x) => x.stepIndex === s.stepIndex)?.completed ?? false;
        if (was !== s.completed) quests.push({ questId: q.questId, title: q.title, stepIndex: s.stepIndex, before: was, after: s.completed });
      }
    }
    const landmarks: NonNullable<EditImpact['run']>['landmarks'] = [];
    for (const [id, st] of Object.entries(r1.world.chronicle.landmarkStates)) {
      const was = r0.world.chronicle.landmarkStates[id] ?? '';
      if (was !== st) landmarks.push({ interactableId: id, before: was, after: st });
    }
    const rolls: NonNullable<EditImpact['run']>['rolls'] = [];
    for (const m of r1.world.monuments) {
      const was = r0.world.monuments.find((x) => x.interactableId === m.interactableId)?.rolledScenario?.title ?? '(none)';
      const now = m.rolledScenario?.title ?? '(none)';
      if (was !== now) rolls.push({ interactableId: m.interactableId, before: was, after: now });
    }
    run = { lines, quests, landmarks, rolls };
  }

  const noEffect =
    validation.added.length + validation.resolved.length + graphWarnings.added.length + graphWarnings.resolved.length +
      audit.added.length + audit.resolved.length +
      (run ? run.lines.length + run.quests.length + run.landmarks.length + run.rolls.length : 0) === 0;
  return { validation, graphWarnings, audit, run, noEffect };
}
