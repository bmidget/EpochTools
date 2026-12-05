import type {
  CampaignBundle,
  ChronicleState,
  DialogueTier1Entry,
  DialogueTier2Entry,
  DialogueTier3Entry,
  NpcDefinition,
} from '../../../shared/src/schemas.ts';
import { WorldSimulator } from './worldSim.ts';

export interface DialogueResolutionResult {
  npcId: string;
  npcName: string;
  tierUsed: 1 | 2 | 3;
  entryId: string;
  lines: string[];
  flagsSet: string[];
}

export interface ReachabilityAuditReport {
  seedsTested: number;
  softLocks: string[];
  unreachableQuests: string[];
  unreachableTier1Dialogues: string[];
  allClear: boolean;
}

export class ChronicleFlagEngine {
  public static setFlag(chronicle: ChronicleState, flag: string, value = true): void {
    chronicle.globalFlags[flag] = value;
  }

  public static hasFlag(chronicle: ChronicleState, flag: string): boolean {
    return Boolean(chronicle.globalFlags[flag]);
  }

  public static setScopedFlag(
    chronicle: ChronicleState,
    scope: string,
    flag: string,
    value = true
  ): void {
    if (!chronicle.scopedFlags[scope]) {
      chronicle.scopedFlags[scope] = {};
    }
    chronicle.scopedFlags[scope]![flag] = value;
  }

  public static getScopedFlag(
    chronicle: ChronicleState,
    scope: string,
    flag: string
  ): boolean {
    return Boolean(chronicle.scopedFlags[scope]?.[flag]);
  }
}

/**
 * 3-Tier Dialogue Resolution Engine:
 * Tier 1: Personal History (flags + loopCount)
 * Tier 2: Trait Tags & Owned Item Tags
 * Tier 3: Local Crisis (epoch-specific fallback)
 */
export interface EavesdropCheckResult {
  perchId: string;
  allowed: boolean;
  requiredKeyTag: string;
  overheardLine?: string;
  flagSet?: string;
}

export interface DialogueCondition {
  label: string;
  ok: boolean;
}

export interface DialogueEntryCheck {
  tier: 1 | 2 | 3;
  entryId: string;
  /** Whether this entry's own conditions are satisfied. */
  matched: boolean;
  /** Whether this is the entry the resolver actually uses (highest matching tier wins). */
  selected: boolean;
  conditions: DialogueCondition[];
  note?: string;
}

export interface DialogueTrace {
  npcId: string;
  npcName: string;
  tierUsed: 1 | 2 | 3;
  entryId: string;
  loopCount: number;
  epochId: string;
  entries: DialogueEntryCheck[];
}

function allOk(conditions: DialogueCondition[]): boolean {
  return conditions.every((c) => c.ok);
}

function tier1Conditions(entry: DialogueTier1Entry, chronicle: ChronicleState): DialogueCondition[] {
  const conditions: DialogueCondition[] = [];
  // Loops start at 1, so `minLoop: 1` is always satisfied and only shown if it somehow fails.
  const loopOk = chronicle.loopCount >= entry.minLoop;
  if (entry.minLoop > 1 || !loopOk) {
    conditions.push({ label: `loop ≥ ${entry.minLoop} (now ${chronicle.loopCount})`, ok: loopOk });
  }
  for (const req of entry.requiredFlags) {
    conditions.push({ label: `flag ${req}`, ok: ChronicleFlagEngine.hasFlag(chronicle, req) });
  }
  for (const forb of entry.forbiddenFlags) {
    conditions.push({ label: `NOT flag ${forb}`, ok: !ChronicleFlagEngine.hasFlag(chronicle, forb) });
  }
  return conditions;
}

function tier2Conditions(entry: DialogueTier2Entry, chronicle: ChronicleState): DialogueCondition[] {
  const conditions: DialogueCondition[] = [];
  if (entry.requiredTraits.length > 0) {
    conditions.push({
      label:
        entry.requiredTraits.length === 1
          ? `trait ${entry.requiredTraits[0]}`
          : `any trait of ${entry.requiredTraits.join(', ')}`,
      ok: entry.requiredTraits.some((t) => chronicle.playerTraits.includes(t)),
    });
  }
  for (const tag of entry.requiredItemTags) {
    conditions.push({ label: `item tag ${tag}`, ok: chronicle.ownedItemTags.includes(tag) });
  }
  return conditions;
}

type Tier3PickReason = 'epoch' | 'generic' | 'first';

const TIER3_PICK_NOTES: Record<Tier3PickReason, string> = {
  epoch: 'Exact match for the current epoch.',
  generic: 'No epoch-specific line; using the generic line.',
  first: 'No line for this epoch and no generic line; falling back to the first entry.',
};

function pickTier3(
  entries: DialogueTier3Entry[],
  chronicle: ChronicleState
): { entry: DialogueTier3Entry; reason: Tier3PickReason } | undefined {
  const exact = entries.find((e) => e.epochId === chronicle.currentEpochId);
  if (exact) return { entry: exact, reason: 'epoch' };
  const generic = entries.find((e) => !e.epochId);
  if (generic) return { entry: generic, reason: 'generic' };
  const first = entries[0];
  return first ? { entry: first, reason: 'first' } : undefined;
}

export class DialogueResolver {
  private readonly bundle: CampaignBundle;

  constructor(bundle: CampaignBundle) {
    this.bundle = bundle;
  }

  public checkEavesdropPerch(
    townId: string,
    perchId: string,
    chronicle: ChronicleState
  ): EavesdropCheckResult {
    const town = this.bundle.towns.towns.find((t) => t.id === townId);
    const perch = town?.eavesdropPerches?.find((p) => p.id === perchId);
    if (!perch) {
      return { perchId, allowed: false, requiredKeyTag: '' };
    }
    const allowed =
      !perch.requiredKeyTag || chronicle.ownedItemTags.includes(perch.requiredKeyTag);
    if (!allowed) {
      return { perchId, allowed: false, requiredKeyTag: perch.requiredKeyTag };
    }
    ChronicleFlagEngine.setFlag(chronicle, perch.setsFlag, true);
    return {
      perchId,
      allowed: true,
      requiredKeyTag: perch.requiredKeyTag,
      overheardLine: perch.overheardLine,
      flagSet: perch.setsFlag,
    };
  }

  public resolveNpcDialogue(
    npc: NpcDefinition,
    chronicle: ChronicleState,
    applyFlags = true
  ): DialogueResolutionResult {
    // Tier 1: Personal History
    const tier1Match = this.findTier1Match(npc.dialogue.tier1Personal, chronicle);
    if (tier1Match) {
      if (applyFlags) {
        for (const f of tier1Match.setsFlags) {
          ChronicleFlagEngine.setFlag(chronicle, f, true);
        }
      }
      return {
        npcId: npc.id,
        npcName: npc.name,
        tierUsed: 1,
        entryId: tier1Match.id,
        lines: [...tier1Match.lines],
        flagsSet: [...tier1Match.setsFlags],
      };
    }

    // Tier 2: Trait Tags & Item Tags
    const tier2Match = this.findTier2Match(npc.dialogue.tier2Trait, chronicle);
    if (tier2Match) {
      if (applyFlags) {
        for (const f of tier2Match.setsFlags) {
          ChronicleFlagEngine.setFlag(chronicle, f, true);
        }
      }
      return {
        npcId: npc.id,
        npcName: npc.name,
        tierUsed: 2,
        entryId: tier2Match.id,
        lines: [...tier2Match.lines],
        flagsSet: [...tier2Match.setsFlags],
      };
    }

    // Tier 3: Local Crisis
    const tier3Match = this.findTier3Match(npc.dialogue.tier3Crisis, chronicle);
    if (tier3Match) {
      if (applyFlags) {
        for (const f of tier3Match.setsFlags) {
          ChronicleFlagEngine.setFlag(chronicle, f, true);
        }
      }
      return {
        npcId: npc.id,
        npcName: npc.name,
        tierUsed: 3,
        entryId: tier3Match.id,
        lines: [...tier3Match.lines],
        flagsSet: [...tier3Match.setsFlags],
      };
    }

    return {
      npcId: npc.id,
      npcName: npc.name,
      tierUsed: 3,
      entryId: 'fallback_empty',
      lines: [`(${npc.name} nods silently.)`],
      flagsSet: [],
    };
  }

  /**
   * Side-effect-free explanation of how {@link resolveNpcDialogue} would pick a line
   * for this NPC against the given chronicle. Every entry in every tier is evaluated
   * using the exact same condition checks as the resolver, so the trace cannot drift
   * from the real selection logic.
   */
  public explainNpcDialogue(npc: NpcDefinition, chronicle: ChronicleState): DialogueTrace {
    const entries: DialogueEntryCheck[] = [];

    for (const entry of npc.dialogue.tier1Personal) {
      const conditions = tier1Conditions(entry, chronicle);
      entries.push({ tier: 1, entryId: entry.id, matched: allOk(conditions), conditions, selected: false });
    }
    for (const entry of npc.dialogue.tier2Trait) {
      const conditions = tier2Conditions(entry, chronicle);
      entries.push({ tier: 2, entryId: entry.id, matched: allOk(conditions), conditions, selected: false });
    }
    const tier3Pick = pickTier3(npc.dialogue.tier3Crisis, chronicle);
    for (const entry of npc.dialogue.tier3Crisis) {
      const isPick = tier3Pick?.entry === entry;
      entries.push({
        tier: 3,
        entryId: entry.id,
        matched: isPick,
        conditions: [
          entry.epochId
            ? { label: `epoch is ${entry.epochId}`, ok: entry.epochId === chronicle.currentEpochId }
            : { label: 'any epoch (generic line)', ok: true },
        ],
        selected: false,
        ...(isPick && tier3Pick ? { note: TIER3_PICK_NOTES[tier3Pick.reason] } : {}),
      });
    }

    const selected =
      entries.find((e) => e.tier === 1 && e.matched) ??
      entries.find((e) => e.tier === 2 && e.matched) ??
      entries.find((e) => e.tier === 3 && e.matched);
    if (selected) selected.selected = true;

    return {
      npcId: npc.id,
      npcName: npc.name,
      tierUsed: selected?.tier ?? 3,
      entryId: selected?.entryId ?? 'fallback_empty',
      loopCount: chronicle.loopCount,
      epochId: chronicle.currentEpochId,
      entries,
    };
  }

  private findTier1Match(
    entries: DialogueTier1Entry[],
    chronicle: ChronicleState
  ): DialogueTier1Entry | undefined {
    return entries.find((entry) => allOk(tier1Conditions(entry, chronicle)));
  }

  private findTier2Match(
    entries: DialogueTier2Entry[],
    chronicle: ChronicleState
  ): DialogueTier2Entry | undefined {
    return entries.find((entry) => allOk(tier2Conditions(entry, chronicle)));
  }

  private findTier3Match(
    entries: DialogueTier3Entry[],
    chronicle: ChronicleState
  ): DialogueTier3Entry | undefined {
    return pickTier3(entries, chronicle)?.entry;
  }

  /**
   * Audits campaign reachability across multiple seeds to detect soft-locks
   * (e.g. missing item key tags, unreachable quest flags, or towns without dialogue).
   */
  public auditReachability(seeds: string[]): ReachabilityAuditReport {
    const worldSim = new WorldSimulator(this.bundle);
    const softLocks: string[] = [];
    const allItemTags = this.bundle.items.items
      .map((i) => i.overworldKeyTag)
      .filter((t) => t.length > 0);

    const questFlagsReachable = new Set<string>();
    const tier1Reachable = new Set<string>();

    for (const seed of seeds) {
      const world = worldSim.generateWorld(seed, 'character_chronomancer', [
        'curious',
        'cautious',
        'observant',
        'stoic',
        'chronal',
        'wind_attuned',
      ]);
      world.chronicle.ownedItemTags = [...allItemTags];

      // Simulate visiting every epoch in the Ouroboros loop
      for (let e = 0; e < world.epochCycle.length; e++) {
        for (const townNode of world.towns) {
          const townDef = this.bundle.towns.towns.find((t) => t.id === townNode.townId);
          if (!townDef) continue;
          for (const npc of townDef.npcs) {
            const res = this.resolveNpcDialogue(npc, world.chronicle, true);
            if (res.tierUsed === 1) {
              tier1Reachable.add(res.entryId);
            }
          }
        }
        for (const mon of world.monuments) {
          const res = worldSim.interactWithMonument(world, mon.interactableId, allItemTags);
          for (const f of res.flagsSet) {
            questFlagsReachable.add(f);
          }
        }
        worldSim.advanceEpoch(world);
      }

      if (world.towns.filter((t) => t.visibility === 'visible').length === 0) {
        softLocks.push(`Seed '${seed}' generated zero visible towns.`);
      }
    }

    const unreachableQuests: string[] = [];
    for (const quest of this.bundle.quests.quests) {
      for (const step of quest.steps) {
        const coveredByEventOrTown =
          questFlagsReachable.has(step.requiredFlag) ||
          this.bundle.towns.towns.some((t) =>
            t.npcs.some((n) =>
              [...n.dialogue.tier1Personal, ...n.dialogue.tier2Trait, ...n.dialogue.tier3Crisis].some(
                (d) => d.setsFlags.includes(step.requiredFlag)
              )
            )
          ) ||
          this.bundle.interactables.interactables.some(
            (i) =>
              i.setsFlags.includes(step.requiredFlag) ||
              i.scenarios.some((s) => s.setsFlags.includes(step.requiredFlag))
          ) ||
          this.bundle.epochs.landmarkTransformations.some(
            (x) => `${x.landmarkId}:${x.toState}` === step.requiredFlag
          );

        if (!coveredByEventOrTown) {
          unreachableQuests.push(`${quest.id}:step_${step.stepIndex}(${step.requiredFlag})`);
        }
      }
    }

    const unreachableTier1Dialogues: string[] = [];
    for (const town of this.bundle.towns.towns) {
      for (const npc of town.npcs) {
        for (const t1 of npc.dialogue.tier1Personal) {
          if (!tier1Reachable.has(t1.id)) {
            // Check if required flags exist anywhere in campaign
            const allKnown = t1.requiredFlags.every(
              (f) =>
                questFlagsReachable.has(f) ||
                f.startsWith('defeated_') ||
                f.startsWith('sealed_') ||
                f.startsWith('chronos_')
            );
            if (!allKnown) {
              unreachableTier1Dialogues.push(`${npc.id}:${t1.id}`);
            }
          }
        }
      }
    }

    return {
      seedsTested: seeds.length,
      softLocks,
      unreachableQuests,
      unreachableTier1Dialogues,
      allClear:
        softLocks.length === 0 &&
        unreachableQuests.length === 0 &&
        unreachableTier1Dialogues.length === 0,
    };
  }
}
