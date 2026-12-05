import type { CampaignBundle, DataOrigin } from '../../../shared/src/schemas.ts';

/**
 * Cause -> effect graph of every narrative interaction in a campaign bundle:
 *
 *   item key tag -> interaction (monument / scenario / landmark shift / perch / dialogue)
 *                -> chronicle flag -> dialogue line / quest step -> ...
 *
 * The graph mirrors the runtime rules in `WorldSimulator.interactWithMonument` and
 * `DialogueResolver`, so designers can trace "what do I need for X?" (upstream) and
 * "what does doing Y unlock?" (downstream) without reading the JSON by hand.
 */

export type InteractionNodeKind =
  | 'keyTag'
  | 'monument'
  | 'scenario'
  | 'transform'
  | 'perch'
  | 'dialogue'
  | 'combat'
  | 'questStep'
  | 'flag';

export type InteractionEdgeKind =
  /** Source (key tag / flag) must be present for the target to happen. */
  | 'requires'
  /** Source must NOT be present (dialogue forbiddenFlags). */
  | 'blocks'
  /** Source sets the target flag on success. */
  | 'sets'
  /** Completing the source also fires the target (scenario -> monument, monument -> landmark shift). */
  | 'triggers'
  /** Landmark state chain: the target shift needs the state produced by the source shift. */
  | 'state';

export interface InteractionNode {
  id: string;
  kind: InteractionNodeKind;
  label: string;
  sublabel?: string;
  origin?: DataOrigin;
  biomeId?: string;
  townId?: string;
  npcId?: string;
  interactableId?: string;
  scenarioId?: string;
  entryId?: string;
  tier?: 1 | 2 | 3;
  epochId?: string;
  questId?: string;
  stepIndex?: number;
  /** For scenarios: chance of being rolled on its monument (0..1). */
  rollChance?: number;
  /** Free-form human-readable details (descriptions, dialogue lines, ...). */
  details?: string[];
}

export interface InteractionEdge {
  from: string;
  to: string;
  kind: InteractionEdgeKind;
}

export type InteractionWarningKind =
  /** A flag is required by dialogue/quests but nothing in the narrative data sets it. */
  | 'flagNeverSet'
  /** A flag is expected to come from combat (defeated_<faction>) rather than narrative data. */
  | 'flagFromCombat'
  /** A key tag is required but no item grants it. */
  | 'keyTagUnavailable';

export interface InteractionWarning {
  kind: InteractionWarningKind;
  nodeId: string;
  message: string;
}

export interface InteractionGraph {
  nodes: InteractionNode[];
  edges: InteractionEdge[];
  warnings: InteractionWarning[];
}

export const nodeId = {
  keyTag: (tag: string) => `tag:${tag}`,
  flag: (flag: string) => `flag:${flag}`,
  monument: (interactableId: string) => `mon:${interactableId}`,
  scenario: (interactableId: string, scenarioId: string) => `scn:${interactableId}/${scenarioId}`,
  transform: (transformId: string) => `xf:${transformId}`,
  perch: (townId: string, perchId: string) => `perch:${townId}/${perchId}`,
  dialogue: (npcId: string, entryId: string) => `dlg:${npcId}/${entryId}`,
  combat: (factionId: string) => `combat:${factionId}`,
  questStep: (questId: string, stepIndex: number) => `quest:${questId}/${stepIndex}`,
};

export function buildInteractionGraph(bundle: CampaignBundle): InteractionGraph {
  const nodes = new Map<string, InteractionNode>();
  const edges: InteractionEdge[] = [];
  const edgeKeys = new Set<string>();

  const addNode = (node: InteractionNode): string => {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
    return node.id;
  };
  const addEdge = (from: string, to: string, kind: InteractionEdgeKind): void => {
    const key = `${from}|${to}|${kind}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ from, to, kind });
  };

  const itemsByTag = new Map<string, string[]>();
  for (const item of bundle.items.items) {
    if (!item.overworldKeyTag) continue;
    const names = itemsByTag.get(item.overworldKeyTag) ?? [];
    names.push(item.name);
    itemsByTag.set(item.overworldKeyTag, names);
  }
  const keyTag = (tag: string): string =>
    addNode({
      id: nodeId.keyTag(tag),
      kind: 'keyTag',
      label: tag,
      sublabel: itemsByTag.get(tag)?.join(', ') ?? 'no item grants this',
    });
  const flag = (name: string): string => addNode({ id: nodeId.flag(name), kind: 'flag', label: name });

  // Item key tags first so they always exist (and sort) even if unused.
  for (const tag of itemsByTag.keys()) keyTag(tag);

  const epochName = new Map(bundle.epochs.epochs.map((e) => [e.id, e.name]));
  const cardName = new Map(bundle.cards.cards.map((c) => [c.id, c.name]));

  // Monuments & their rollable scenarios. Runtime rule: if a scenario was rolled, its
  // requiredKeyTag replaces the monument's; on success the monument's own flags AND the
  // scenario's flags are set.
  for (const inter of bundle.interactables.interactables) {
    const monId = addNode({
      id: nodeId.monument(inter.id),
      kind: 'monument',
      label: inter.name,
      sublabel: `${inter.kind} · starts ${inter.initialState}`,
      origin: inter.origin,
      biomeId: inter.biomeId,
      interactableId: inter.id,
    });
    if (inter.scenarios.length === 0 && inter.requiredKeyTag) {
      addEdge(keyTag(inter.requiredKeyTag), monId, 'requires');
    }
    for (const f of inter.setsFlags) addEdge(monId, flag(f), 'sets');

    const totalWeight = inter.scenarios.reduce((sum, s) => sum + Math.max(0, s.weight), 0);
    for (const scn of inter.scenarios) {
      const chance = totalWeight > 0 ? Math.max(0, scn.weight) / totalWeight : 0;
      const details = [scn.description];
      if (scn.rewardCardId) details.push(`Reward: ${cardName.get(scn.rewardCardId) ?? scn.rewardCardId}`);
      const scnId = addNode({
        id: nodeId.scenario(inter.id, scn.id),
        kind: 'scenario',
        label: scn.title,
        sublabel: `${Math.round(chance * 100)}% roll on ${inter.name}`,
        origin: scn.origin ?? inter.origin,
        biomeId: inter.biomeId,
        interactableId: inter.id,
        scenarioId: scn.id,
        rollChance: chance,
        details,
      });
      if (scn.requiredKeyTag) addEdge(keyTag(scn.requiredKeyTag), scnId, 'requires');
      addEdge(scnId, monId, 'triggers');
      for (const f of scn.setsFlags) addEdge(scnId, flag(f), 'sets');
    }
  }

  // Landmark transformations fire during a successful monument interaction when the epoch,
  // current landmark state and action tag all line up.
  const interactableById = new Map(bundle.interactables.interactables.map((i) => [i.id, i]));
  const transforms = bundle.epochs.landmarkTransformations;
  for (const xf of transforms) {
    const landmark = interactableById.get(xf.landmarkId);
    const xfId = addNode({
      id: nodeId.transform(xf.id),
      kind: 'transform',
      label: `${xf.fromState} → ${xf.toState}`,
      sublabel: `${landmark?.name ?? xf.landmarkId} · in ${epochName.get(xf.triggerEpochId) ?? xf.triggerEpochId}`,
      biomeId: landmark?.biomeId,
      interactableId: xf.landmarkId,
      epochId: xf.triggerEpochId,
      details: [xf.description],
    });
    addEdge(keyTag(xf.requiredActionTag), xfId, 'requires');
    if (landmark) addEdge(nodeId.monument(xf.landmarkId), xfId, 'triggers');
    addEdge(xfId, flag(`${xf.landmarkId}:${xf.toState}`), 'sets');
    for (const prev of transforms) {
      if (prev !== xf && prev.landmarkId === xf.landmarkId && prev.toState === xf.fromState) {
        addEdge(nodeId.transform(prev.id), xfId, 'state');
      }
    }
  }

  // Towns: eavesdrop perches and NPC dialogue.
  for (const town of bundle.towns.towns) {
    for (const perch of town.eavesdropPerches ?? []) {
      const perchId = addNode({
        id: nodeId.perch(town.id, perch.id),
        kind: 'perch',
        label: `Eavesdrop: ${perch.id}`,
        sublabel: town.name,
        origin: town.origin,
        biomeId: town.biomeId,
        townId: town.id,
        details: [`“${perch.overheardLine}”`],
      });
      if (perch.requiredKeyTag) addEdge(keyTag(perch.requiredKeyTag), perchId, 'requires');
      if (perch.setsFlag) addEdge(perchId, flag(perch.setsFlag), 'sets');
    }

    for (const npc of town.npcs) {
      const base = { kind: 'dialogue' as const, origin: town.origin, biomeId: town.biomeId, townId: town.id, npcId: npc.id };
      const d = npc.dialogue;

      for (const e of d.tier1Personal) {
        if (e.requiredFlags.length + e.forbiddenFlags.length + e.setsFlags.length === 0) continue;
        const id = addNode({
          ...base,
          id: nodeId.dialogue(npc.id, e.id),
          label: `${npc.name}: ${e.id}`,
          sublabel: `Tier 1 · personal history${e.minLoop > 1 ? ` · loop ≥ ${e.minLoop}` : ''}`,
          entryId: e.id,
          tier: 1,
          details: e.lines,
        });
        for (const f of e.requiredFlags) addEdge(flag(f), id, 'requires');
        for (const f of e.forbiddenFlags) addEdge(flag(f), id, 'blocks');
        for (const f of e.setsFlags) addEdge(id, flag(f), 'sets');
      }

      for (const e of d.tier2Trait) {
        if (e.requiredItemTags.length + e.setsFlags.length === 0) continue;
        const traits = e.requiredTraits.length > 0 ? ` · any trait: ${e.requiredTraits.join('/')}` : '';
        const id = addNode({
          ...base,
          id: nodeId.dialogue(npc.id, e.id),
          label: `${npc.name}: ${e.id}`,
          sublabel: `Tier 2 · trait/item${traits}`,
          entryId: e.id,
          tier: 2,
          details: e.lines,
        });
        for (const t of e.requiredItemTags) addEdge(keyTag(t), id, 'requires');
        for (const f of e.setsFlags) addEdge(id, flag(f), 'sets');
      }

      for (const e of d.tier3Crisis) {
        if (e.setsFlags.length === 0) continue;
        const id = addNode({
          ...base,
          id: nodeId.dialogue(npc.id, e.id),
          label: `${npc.name}: ${e.id}`,
          sublabel: `Tier 3 · local crisis · ${e.epochId ? (epochName.get(e.epochId) ?? e.epochId) : 'any epoch'}`,
          entryId: e.id,
          tier: 3,
          epochId: e.epochId,
          details: e.lines,
        });
        for (const f of e.setsFlags) addEdge(id, flag(f), 'sets');
      }
    }
  }

  // Quest steps are the goals at the end of every chain.
  for (const quest of bundle.quests.quests) {
    for (const step of [...quest.steps].sort((a, b) => a.stepIndex - b.stepIndex)) {
      const id = addNode({
        id: nodeId.questStep(quest.id, step.stepIndex),
        kind: 'questStep',
        label: `${quest.title} · step ${step.stepIndex + 1}`,
        sublabel: `${epochName.get(step.epochId) ?? step.epochId} · reward ${step.rewardType}: ${step.rewardId}`,
        questId: quest.id,
        stepIndex: step.stepIndex,
        epochId: step.epochId,
        details: [step.description],
      });
      addEdge(flag(step.requiredFlag), id, 'requires');
    }
  }

  // Flags that are read but never set by narrative data.
  const warnings: InteractionWarning[] = [];
  const factionById = new Map(bundle.factions.factions.map((f) => [f.id, f]));
  const setFlags = new Set(edges.filter((e) => e.kind === 'sets').map((e) => e.to));
  const readFlags = new Set(
    edges.filter((e) => e.kind === 'requires' && e.from.startsWith('flag:')).map((e) => e.from)
  );
  for (const fid of readFlags) {
    if (setFlags.has(fid)) continue;
    const name = fid.slice('flag:'.length);
    const faction = name.startsWith('defeated_') ? factionById.get(name.slice('defeated_'.length)) : undefined;
    if (faction) {
      const combatId = addNode({
        id: nodeId.combat(faction.id),
        kind: 'combat',
        label: `Defeat ${faction.name}`,
        sublabel: 'combat outcome (outside narrative data)',
      });
      addEdge(combatId, fid, 'sets');
      warnings.push({
        kind: 'flagFromCombat',
        nodeId: fid,
        message: `'${name}' is only expected from combat (defeating ${faction.name}); no narrative data sets it.`,
      });
    } else {
      warnings.push({
        kind: 'flagNeverSet',
        nodeId: fid,
        message: `'${name}' is required but nothing in the narrative data sets it.`,
      });
    }
  }

  for (const [id, node] of nodes) {
    if (node.kind === 'keyTag' && !itemsByTag.has(node.label)) {
      warnings.push({
        kind: 'keyTagUnavailable',
        nodeId: id,
        message: `Key tag '${node.label}' is required but no item grants it.`,
      });
    }
  }

  return { nodes: Array.from(nodes.values()), edges, warnings };
}
