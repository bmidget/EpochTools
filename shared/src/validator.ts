import type { CampaignBundle } from './schemas.ts';

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
  severity: ValidationSeverity;
  code: string;
  file: string;
  message: string;
  referenceId?: string;
}

export interface CampaignStats {
  epochCount: number;
  biomeCount: number;
  itemCount: number;
  cardCount: number;
  comboCount: number;
  statusCount: number;
  factionCount: number;
  eventCount: number;
  questCount: number;
  townCount: number;
  interactableCount: number;
  puppetCount: number;
}

export interface ValidationReport {
  isValid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  stats: CampaignStats;
}

const KNOWN_CARD_STATUS_TYPES = new Set([
  'Damage',
  'Block',
  'Push',
  'Pull',
  'Draw',
  'StaggerDamage',
  'Heal',
  'Displace',
  'ReduceCooldowns',
  'GainEnergy',
]);

/**
 * Validates cross-file referential integrity across all 12 BaseCampaign files.
 */
export function validateCampaign(bundle: CampaignBundle): ValidationReport {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  const cardIds = new Set(bundle.cards.cards.map((c) => c.id));
  const itemIds = new Set(bundle.items.items.map((i) => i.id));
  const itemKeyTags = new Set(
    bundle.items.items.map((i) => i.overworldKeyTag).filter((t) => t.length > 0)
  );
  const statusIds = new Set(bundle.statuses.statuses.map((s) => s.id));
  const epochIds = new Set(bundle.epochs.epochs.map((e) => e.id));
  const biomeIds = new Set(bundle.epochs.biomes.map((b) => b.id));
  const factionIds = new Set(bundle.factions.factions.map((f) => f.id));
  const interactableIds = new Set(bundle.interactables.interactables.map((x) => x.id));
  const puppetIds = new Set(bundle.puppets.puppets.map((p) => p.id));

  const addIssue = (
    severity: ValidationSeverity,
    code: string,
    file: string,
    message: string,
    referenceId?: string
  ) => {
    const issue: ValidationIssue = { severity, code, file, message, referenceId };
    if (severity === 'error') {
      errors.push(issue);
    } else {
      warnings.push(issue);
    }
  };

  // 1. Manifest checks
  for (const cardId of bundle.manifest.startingSeedRules.startingUtilityCardIds) {
    if (!cardIds.has(cardId)) {
      addIssue(
        'error',
        'MANIFEST_MISSING_CARD',
        'manifest.json',
        `Starting utility card '${cardId}' does not exist in cards.json.`,
        cardId
      );
    }
  }
  for (const itemId of bundle.manifest.startingSeedRules.startingItemIds) {
    if (!itemIds.has(itemId)) {
      addIssue(
        'error',
        'MANIFEST_MISSING_ITEM',
        'manifest.json',
        `Starting item '${itemId}' does not exist in items.json.`,
        itemId
      );
    }
  }

  // 2. Epochs, Biomes & LandmarkTransformations
  for (const epoch of bundle.epochs.epochs) {
    if (!factionIds.has(epoch.bossFactionId)) {
      addIssue(
        'error',
        'EPOCH_MISSING_FACTION',
        'epochs.json',
        `Epoch '${epoch.id}' references missing bossFactionId '${epoch.bossFactionId}'.`,
        epoch.bossFactionId
      );
    }
  }
  for (const biome of bundle.epochs.biomes) {
    for (const landmarkId of biome.landmarkIds) {
      if (!interactableIds.has(landmarkId)) {
        addIssue(
          'warning',
          'BIOME_MISSING_LANDMARK',
          'epochs.json',
          `Biome '${biome.id}' lists landmark '${landmarkId}' not found in interactables.json.`,
          landmarkId
        );
      }
    }
  }
  for (const xform of bundle.epochs.landmarkTransformations) {
    if (!epochIds.has(xform.triggerEpochId)) {
      addIssue(
        'error',
        'XFORM_MISSING_EPOCH',
        'epochs.json',
        `Transformation '${xform.id}' references unknown triggerEpochId '${xform.triggerEpochId}'.`,
        xform.triggerEpochId
      );
    }
    if (!epochIds.has(xform.targetEpochId)) {
      addIssue(
        'error',
        'XFORM_MISSING_TARGET_EPOCH',
        'epochs.json',
        `Transformation '${xform.id}' references unknown targetEpochId '${xform.targetEpochId}'.`,
        xform.targetEpochId
      );
    }
    if (xform.requiredActionTag && !itemKeyTags.has(xform.requiredActionTag)) {
      addIssue(
        'warning',
        'XFORM_UNMATCHED_KEY_TAG',
        'epochs.json',
        `Transformation '${xform.id}' requires action tag '${xform.requiredActionTag}' not provided by any item.`,
        xform.requiredActionTag
      );
    }
  }

  // 3. Items -> CardPackIds & overworldKeyTag
  const seenItemIds = new Set<string>();
  for (const item of bundle.items.items) {
    if (seenItemIds.has(item.id)) {
      addIssue('error', 'DUPLICATE_ITEM_ID', 'items.json', `Duplicate item id '${item.id}'.`, item.id);
    }
    seenItemIds.add(item.id);
    for (const cardId of item.cardPackIds) {
      if (!cardIds.has(cardId)) {
        addIssue(
          'error',
          'ITEM_MISSING_CARD',
          'items.json',
          `Item '${item.id}' references missing cardPackId '${cardId}'.`,
          cardId
        );
      }
    }
    if (!item.overworldKeyTag) {
      addIssue(
        'warning',
        'ITEM_NO_KEY_TAG',
        'items.json',
        `Item '${item.id}' has an empty overworldKeyTag.`,
        item.id
      );
    }
  }

  // 4. Cards -> duplicate IDs, status references, sequence grammar sanity
  const seenCardIds = new Set<string>();
  for (const card of bundle.cards.cards) {
    if (seenCardIds.has(card.id)) {
      addIssue('error', 'DUPLICATE_CARD_ID', 'cards.json', `Duplicate card id '${card.id}'.`, card.id);
    }
    seenCardIds.add(card.id);
    for (const eff of card.effects) {
      const lowerType = eff.type.toLowerCase();
      if (!KNOWN_CARD_STATUS_TYPES.has(eff.type) && !statusIds.has(lowerType)) {
        if (eff.statusId && !statusIds.has(eff.statusId)) {
          addIssue(
            'error',
            'CARD_MISSING_STATUS',
            'cards.json',
            `Card '${card.id}' references unknown statusId '${eff.statusId}'.`,
            eff.statusId
          );
        } else if (!eff.statusId && !statusIds.has(lowerType)) {
          addIssue(
            'warning',
            'CARD_UNKNOWN_EFFECT_TYPE',
            'cards.json',
            `Card '${card.id}' uses custom/unregistered effect type '${eff.type}'.`,
            eff.type
          );
        }
      }
    }
    if (card.sequence && card.sequence.cooldown < 0) {
      addIssue(
        'error',
        'CARD_NEGATIVE_COOLDOWN',
        'cards.json',
        `Card '${card.id}' has negative sequence cooldown.`,
        card.id
      );
    }
  }

  // 5. Factions -> epochId
  for (const faction of bundle.factions.factions) {
    if (!epochIds.has(faction.epochId)) {
      addIssue(
        'error',
        'FACTION_MISSING_EPOCH',
        'factions.json',
        `Faction '${faction.id}' references missing epochId '${faction.epochId}'.`,
        faction.epochId
      );
    }
  }

  // 6. Quests -> epochId & rewards
  for (const quest of bundle.quests.quests) {
    for (const step of quest.steps) {
      if (!epochIds.has(step.epochId)) {
        addIssue(
          'error',
          'QUEST_MISSING_EPOCH',
          'quests.json',
          `Quest '${quest.id}' step ${step.stepIndex} references missing epochId '${step.epochId}'.`,
          step.epochId
        );
      }
      if (step.rewardType === 'UtilityCard' && !cardIds.has(step.rewardId)) {
        addIssue(
          'error',
          'QUEST_MISSING_CARD_REWARD',
          'quests.json',
          `Quest '${quest.id}' step ${step.stepIndex} rewards missing card '${step.rewardId}'.`,
          step.rewardId
        );
      }
      if (
        (step.rewardType === 'ItemDurability' || step.rewardType === 'ItemUnlock') &&
        !itemIds.has(step.rewardId)
      ) {
        addIssue(
          'error',
          'QUEST_MISSING_ITEM_REWARD',
          'quests.json',
          `Quest '${quest.id}' step ${step.stepIndex} rewards missing item '${step.rewardId}'.`,
          step.rewardId
        );
      }
    }
  }

  // 7. Towns -> biomeId, epochVariants, npc.puppetId
  for (const town of bundle.towns.towns) {
    if (!biomeIds.has(town.biomeId)) {
      addIssue(
        'error',
        'TOWN_MISSING_BIOME',
        'towns.json',
        `Town '${town.id}' references missing biomeId '${town.biomeId}'.`,
        town.biomeId
      );
    }
    for (const epochId of epochIds) {
      if (!town.epochVariants[epochId]) {
        addIssue(
          'warning',
          'TOWN_MISSING_EPOCH_VARIANT',
          'towns.json',
          `Town '${town.id}' has no variant for epoch '${epochId}'.`,
          epochId
        );
      }
    }
    for (const npc of town.npcs) {
      if (!puppetIds.has(npc.puppetId)) {
        addIssue(
          'error',
          'NPC_MISSING_PUPPET',
          'towns.json',
          `NPC '${npc.id}' in town '${town.id}' references missing puppetId '${npc.puppetId}'.`,
          npc.puppetId
        );
      }
    }
  }

  // 8. Interactables -> biomeId, keyTag, scenario rewardCardId
  for (const inter of bundle.interactables.interactables) {
    if (!biomeIds.has(inter.biomeId)) {
      addIssue(
        'error',
        'INTERACTABLE_MISSING_BIOME',
        'interactables.json',
        `Interactable '${inter.id}' references missing biomeId '${inter.biomeId}'.`,
        inter.biomeId
      );
    }
    if (inter.requiredKeyTag && !itemKeyTags.has(inter.requiredKeyTag)) {
      addIssue(
        'warning',
        'INTERACTABLE_UNMATCHED_KEY_TAG',
        'interactables.json',
        `Interactable '${inter.id}' requires key tag '${inter.requiredKeyTag}' not found on any item.`,
        inter.requiredKeyTag
      );
    }
    for (const scenario of inter.scenarios) {
      if (scenario.rewardCardId && !cardIds.has(scenario.rewardCardId)) {
        addIssue(
          'error',
          'SCENARIO_MISSING_REWARD_CARD',
          'interactables.json',
          `Scenario '${scenario.id}' on '${inter.id}' references missing card '${scenario.rewardCardId}'.`,
          scenario.rewardCardId
        );
      }
    }
  }

  // 9. Puppets -> face state inheritance cycles
  for (const puppet of bundle.puppets.puppets) {
    if (!puppet.face) {
      continue;
    }
    const states = puppet.face.states;
    for (const [stateName, stateDef] of Object.entries(states)) {
      const visited = new Set<string>([stateName]);
      let parent = stateDef.inherits;
      while (parent) {
        if (visited.has(parent)) {
          addIssue(
            'error',
            'PUPPET_FACE_CYCLE',
            'puppets.json',
            `Puppet '${puppet.id}' face state '${stateName}' has an inheritance cycle via '${parent}'.`,
            stateName
          );
          break;
        }
        if (!states[parent]) {
          addIssue(
            'error',
            'PUPPET_FACE_MISSING_PARENT',
            'puppets.json',
            `Puppet '${puppet.id}' face state '${stateName}' inherits unknown state '${parent}'.`,
            parent
          );
          break;
        }
        visited.add(parent);
        parent = states[parent]?.inherits;
      }
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    stats: {
      epochCount: bundle.epochs.epochs.length,
      biomeCount: bundle.epochs.biomes.length,
      itemCount: bundle.items.items.length,
      cardCount: bundle.cards.cards.length,
      comboCount: bundle.combos.combos.length,
      statusCount: bundle.statuses.statuses.length,
      factionCount: bundle.factions.factions.length,
      eventCount: bundle.events.events.length,
      questCount: bundle.quests.quests.length,
      townCount: bundle.towns.towns.length,
      interactableCount: bundle.interactables.interactables.length,
      puppetCount: bundle.puppets.puppets.length,
    },
  };
}
