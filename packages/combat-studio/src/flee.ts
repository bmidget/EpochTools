import { SeedUtility } from '../../../shared/src/loader.ts';
import type { CampaignBundle, GameEventDefinition, EventChoice } from '../../../shared/src/schemas.ts';
import type { CombatState } from './engine.ts';

export interface FleeAttemptResult {
  allowed: boolean;
  succeeded: boolean;
  diceRoll: number;
  bonusApplied: number;
  totalScore: number;
  targetRequired: number;
  corruptionDelta: number;
  endsTurn: boolean;
  reason: string;
}

export interface EventResolutionResult {
  eventId: string;
  choiceId: string;
  corruptionDelta: number;
  triggerEliteWanderer: boolean;
  effectType: string;
  effectValue: number;
}

/**
 * Evaluates 2d6 flee attempts using SequenceRulesFile.flee and corruption-gated overworld events.
 */
export class FleeAndEventResolver {
  private readonly bundle: CampaignBundle;

  constructor(bundle: CampaignBundle) {
    this.bundle = bundle;
  }

  public attemptFlee(
    state: CombatState,
    rng: SeedUtility,
    encounterTier: 'normal' | 'elite' | 'boss'
  ): FleeAttemptResult {
    const fleeCfg = this.bundle.sequenceRules?.flee ?? {
      dice: '2d6',
      target: 7,
      eliteTarget: 9,
      bossTarget: 12,
      bossAllowed: false,
      bonusPerDefeatedEnemy: 1,
      failEndsTurn: true,
      corruptionOnSuccess: 2,
    };

    if (encounterTier === 'boss' && !fleeCfg.bossAllowed) {
      return {
        allowed: false,
        succeeded: false,
        diceRoll: 0,
        bonusApplied: 0,
        totalScore: 0,
        targetRequired: fleeCfg.bossTarget,
        corruptionDelta: 0,
        endsTurn: false,
        reason: 'Fleeing is disabled during boss encounters.',
      };
    }

    const defeatedCount = state.enemies.filter((e) => e.hp <= 0).length;
    const bonusApplied = defeatedCount * fleeCfg.bonusPerDefeatedEnemy;
    const diceRoll = rng.rollDice(fleeCfg.dice);
    const totalScore = diceRoll + bonusApplied;
    const targetRequired =
      encounterTier === 'boss'
        ? fleeCfg.bossTarget
        : encounterTier === 'elite'
          ? fleeCfg.eliteTarget
          : fleeCfg.target;

    const succeeded = totalScore >= targetRequired;
    return {
      allowed: true,
      succeeded,
      diceRoll,
      bonusApplied,
      totalScore,
      targetRequired,
      corruptionDelta: succeeded ? fleeCfg.corruptionOnSuccess : 0,
      endsTurn: !succeeded && fleeCfg.failEndsTurn,
      reason: succeeded
        ? `Escaped (${totalScore} >= ${targetRequired})`
        : `Flee failed (${totalScore} < ${targetRequired})`,
    };
  }

  public getEligibleEvents(biomeId: string, corruption: number): GameEventDefinition[] {
    return this.bundle.events.events.filter((ev) => {
      const biomeMatch = ev.biomeTags.length === 0 || ev.biomeTags.includes(biomeId);
      const corrMatch = corruption >= ev.minCorruption && corruption <= ev.maxCorruption;
      return biomeMatch && corrMatch;
    });
  }

  public resolveEventChoice(
    eventId: string,
    choiceId: string
  ): EventResolutionResult | null {
    const ev = this.bundle.events.events.find((e) => e.id === eventId);
    if (!ev) return null;
    const choice: EventChoice | undefined = ev.choices.find((c) => c.id === choiceId);
    if (!choice) return null;

    return {
      eventId: ev.id,
      choiceId: choice.id,
      corruptionDelta: choice.corruptionDelta,
      triggerEliteWanderer: choice.triggerEliteWanderer,
      effectType: choice.effectType,
      effectValue: choice.effectValue,
    };
  }
}
