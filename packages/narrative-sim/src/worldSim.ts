import { SeedUtility } from '../../../shared/src/loader.ts';
import type {
  BiomeDefinition,
  CampaignBundle,
  ChronicleState,
  EpochDefinition,
  InteractableDefinition,
  MonumentScenario,
  TownDefinition,
} from '../../../shared/src/schemas.ts';

export interface RolledTownNode {
  townId: string;
  biomeId: string;
  visibility: 'visible' | 'fog';
  cameoCharacterId: string | null;
  epochNames: Record<string, string>;
}

export interface RolledMonumentNode {
  interactableId: string;
  biomeId: string;
  physicalSetPiece: string;
  rolledScenario: MonumentScenario | null;
  currentState: string;
}

export interface GeneratedWorld {
  seed: string;
  chosenCharacterId: string;
  activeBiomes: BiomeDefinition[];
  epochCycle: EpochDefinition[];
  towns: RolledTownNode[];
  monuments: RolledMonumentNode[];
  chronicle: ChronicleState;
}

export class WorldSimulator {
  private readonly bundle: CampaignBundle;

  constructor(bundle: CampaignBundle) {
    this.bundle = bundle;
  }

  public generateWorld(
    seed: string | number,
    chosenCharacterId = 'character_chronomancer',
    playerTraits: string[] = ['curious', 'observant']
  ): GeneratedWorld {
    const rng = new SeedUtility(seed);
    const seedStr = String(seed);

    const epochCycle = [...this.bundle.epochs.epochs].sort((a, b) => a.order - b.order);
    const activeCount = Math.min(
      this.bundle.epochs.biomes.length,
      Math.max(1, this.bundle.manifest.startingSeedRules.activeBiomeCount || 3)
    );
    const shuffledBiomes = rng.shuffle(this.bundle.epochs.biomes);
    const activeBiomes = shuffledBiomes.slice(0, activeCount);
    const activeBiomeIds = new Set(activeBiomes.map((b) => b.id));

    // Roll visible vs fog towns for active biomes
    const townsInBiomes = this.bundle.towns.towns.filter((t) => activeBiomeIds.has(t.biomeId));
    const towns: RolledTownNode[] = townsInBiomes.map((town: TownDefinition, idx: number) => {
      const visibility: 'visible' | 'fog' = idx === 0 ? 'visible' : rng.nextBool(0.55) ? 'visible' : 'fog';
      const cameoCandidates = town.cameoPool.filter((id) => id !== chosenCharacterId);
      const cameoCharacterId = cameoCandidates.length > 0 ? (rng.pick(cameoCandidates) ?? null) : null;
      const epochNames: Record<string, string> = {};
      for (const [epId, variant] of Object.entries(town.epochVariants)) {
        epochNames[epId] = variant.name;
      }
      return {
        townId: town.id,
        biomeId: town.biomeId,
        visibility,
        cameoCharacterId,
        epochNames,
      };
    });

    // Roll monument set-pieces & scenarios for active biomes
    const landmarkStates: Record<string, string> = {};
    const monuments: RolledMonumentNode[] = this.bundle.interactables.interactables
      .filter((inter: InteractableDefinition) => activeBiomeIds.has(inter.biomeId))
      .map((inter: InteractableDefinition) => {
        landmarkStates[inter.id] = inter.initialState;
        const rolledScenario =
          inter.scenarios.length > 0
            ? (rng.weightedPick(inter.scenarios, (s) => s.weight) ?? null)
            : null;
        return {
          interactableId: inter.id,
          biomeId: inter.biomeId,
          physicalSetPiece: inter.name,
          rolledScenario,
          currentState: inter.initialState,
        };
      });

    const firstEpoch = epochCycle[0]?.id ?? 'stone_age';
    const chronicle: ChronicleState = {
      loopCount: 1,
      currentEpochId: firstEpoch,
      corruption: this.bundle.manifest.startingSeedRules.startingCorruption,
      globalFlags: {},
      scopedFlags: {},
      playerTraits: [...playerTraits],
      ownedItemTags: [],
      landmarkStates,
    };

    return {
      seed: seedStr,
      chosenCharacterId,
      activeBiomes,
      epochCycle,
      towns,
      monuments,
      chronicle,
    };
  }

  /**
   * Advances the Ouroboros cycle: Epoch 1 -> 2 -> 3 -> 1 (incrementing loopCount on wrap).
   */
  public advanceEpoch(world: GeneratedWorld): {
    previousEpochId: string;
    currentEpochId: string;
    wrappedLoop: boolean;
  } {
    const cycle = world.epochCycle;
    const prevId = world.chronicle.currentEpochId;
    const idx = cycle.findIndex((e) => e.id === prevId);
    const nextIdx = idx >= 0 ? (idx + 1) % cycle.length : 0;
    const wrappedLoop = idx >= 0 && nextIdx === 0;

    const nextEpoch = cycle[nextIdx]?.id ?? prevId;
    world.chronicle.currentEpochId = nextEpoch;
    if (wrappedLoop) {
      world.chronicle.loopCount += 1;
    }

    return {
      previousEpochId: prevId,
      currentEpochId: nextEpoch,
      wrappedLoop,
    };
  }

  /**
   * Applies an overworld item key tag to a landmark/monument, updating ChronicleState
   * and triggering any matching LandmarkTransformations across epochs.
   */
  public interactWithMonument(
    world: GeneratedWorld,
    interactableId: string,
    availableKeyTags: string[]
  ): {
    success: boolean;
    reason?: string;
    flagsSet: string[];
    newState?: string;
    rewardCardId?: string;
  } {
    const monument = world.monuments.find((m) => m.interactableId === interactableId);
    if (!monument) {
      return { success: false, reason: 'Monument not present in active biomes', flagsSet: [] };
    }
    const def = this.bundle.interactables.interactables.find((i) => i.id === interactableId);
    if (!def) {
      return { success: false, reason: 'Interactable definition missing', flagsSet: [] };
    }

    const reqTag = monument.rolledScenario?.requiredKeyTag ?? def.requiredKeyTag;
    if (reqTag && !availableKeyTags.includes(reqTag)) {
      return {
        success: false,
        reason: `Requires item key tag '${reqTag}'`,
        flagsSet: [],
      };
    }

    const flagsSet: string[] = [];
    for (const f of def.setsFlags) {
      world.chronicle.globalFlags[f] = true;
      flagsSet.push(f);
    }
    if (monument.rolledScenario) {
      for (const f of monument.rolledScenario.setsFlags) {
        world.chronicle.globalFlags[f] = true;
        flagsSet.push(f);
      }
    }

    // Check landmark transformations for current epoch
    const currentState = world.chronicle.landmarkStates[interactableId] ?? monument.currentState;
    for (const xform of this.bundle.epochs.landmarkTransformations) {
      if (
        xform.landmarkId === interactableId &&
        xform.triggerEpochId === world.chronicle.currentEpochId &&
        xform.fromState === currentState &&
        availableKeyTags.includes(xform.requiredActionTag)
      ) {
        world.chronicle.landmarkStates[interactableId] = xform.toState;
        monument.currentState = xform.toState;
        const stateFlag = `${interactableId}:${xform.toState}`;
        world.chronicle.globalFlags[stateFlag] = true;
        flagsSet.push(stateFlag);
      }
    }

    return {
      success: true,
      flagsSet,
      newState: world.chronicle.landmarkStates[interactableId],
      rewardCardId: monument.rolledScenario?.rewardCardId,
    };
  }
}
