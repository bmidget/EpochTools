import { SeedUtility } from '../../../shared/src/loader.ts';
import type {
  BossPhaseThreshold,
  CampaignBundle,
  CardDefinition,
  CardEffect,
  ComboDefinition,
  DeckMode,
  EnemyDefinition,
  EnemyIntent,
  ExecutionMode,
  GameTrigger,
  ItemDefinition,
  NextCardModifiers,
  SequenceRulesFile,
  StatusDefinition,
  TriggerAction,
} from '../../../shared/src/schemas.ts';

export type HandSide = 'left' | 'right' | 'utility';

export interface CombatCardInstance {
  instanceId: string;
  card: CardDefinition;
  handSide: HandSide;
  sourceItemId?: string;
  upgraded: boolean;
  cooldownRemaining: number;
  playsThisBattle: number;
  consumed: boolean;
}

export interface CombatActorState {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  block: number;
  statuses: Record<string, number>;
  position: number;
}

export interface CombatEnemyState extends CombatActorState {
  definition: EnemyDefinition;
  stagger: number;
  staggerThreshold: number;
  staggeredThisTurn: boolean;
  intentIndex: number;
  activePhaseId: string;
  triggeredPhases: string[];
  extraTags: string[];
}

export interface SequenceChainState {
  active: boolean;
  stepsInChain: number;
  lastSide: HandSide | null;
  flowStreak: number;
  lastCardTags: string[];
  tagHistory: string[];
  allowsNext: boolean;
  pendingModifiers: NextCardModifiers;
  promptsSucceeded: number;
}

export interface CombatPlayValidation {
  allowed: boolean;
  reason?: string;
  resetsChain: boolean;
  triggersFlowBonus: boolean;
  nextFlowStreak: number;
}

export interface CombatConfig {
  executionMode: ExecutionMode;
  deckMode: DeckMode;
  startingHp: number;
  startingEnergy: number;
  drawPerTurn: number;
  maxTurns: number;
  actionCommandSuccessRate: number;
}

export interface CombatLogEntry {
  turn: number;
  phase: 'turn_start' | 'player_play' | 'combo' | 'enemy_intent' | 'turn_end' | 'phase_shift' | 'result';
  message: string;
  damageDealt?: number;
  blockGained?: number;
  cardId?: string;
  actorId?: string;
}

export interface CombatSummary {
  victory: boolean;
  stalemate: boolean;
  infiniteLoopDetected: boolean;
  turns: number;
  playerHpRemaining: number;
  totalDamageDealt: number;
  totalBlockGained: number;
  cardsPlayed: number;
  combosTriggered: number;
  cardPlayCounts: Record<string, number>;
  cardDamageContributions: Record<string, number>;
  log: CombatLogEntry[];
}

export interface CombatState {
  turn: number;
  config: CombatConfig;
  player: CombatActorState;
  energy: number;
  maxEnergy: number;
  equippedItems: ItemDefinition[];
  allCards: CombatCardInstance[];
  drawPile: CombatCardInstance[];
  hand: CombatCardInstance[];
  discardPile: CombatCardInstance[];
  enemies: CombatEnemyState[];
  chain: SequenceChainState;
  totalDamageDealt: number;
  totalBlockGained: number;
  cardsPlayed: number;
  combosTriggered: number;
  cardPlayCounts: Record<string, number>;
  cardDamageContributions: Record<string, number>;
  finished: boolean;
  victory: boolean;
  stalemate: boolean;
  infiniteLoopDetected: boolean;
  log: CombatLogEntry[];
}

const DEFAULT_RULES: SequenceRulesFile = {
  defaultItemCooldown: 1,
  emptyHandCardId: 'punch',
  handFlow: {
    enabled: true,
    bonusPerStep: 0.2,
    maxStreak: 0,
    oneOffsKeepStreak: true,
  },
  maxPlaysPerCard: 6,
  maxStepsPerSequence: 40,
  applyCombos: true,
  defaultTiming: {
    type: 'press',
    duration: 0.6,
    window: [0.55, 0.8],
    onSuccess: { damageMult: 1.25, blockMult: 1.25, statusAdd: 1 },
  },
  perfectSequence: {
    minPrompts: 3,
    label: 'PERFECT SEQUENCE!',
    actions: [{ type: 'Block', value: 4, target: 'Self' }],
  },
  flee: {
    dice: '2d6',
    target: 7,
    eliteTarget: 9,
    bossTarget: 12,
    bossAllowed: false,
    bonusPerDefeatedEnemy: 1,
    failEndsTurn: true,
    corruptionOnSuccess: 2,
  },
};

export class CombatEngine {
  private readonly bundle: CampaignBundle;
  private readonly rules: SequenceRulesFile;
  private readonly statusMap: Map<string, StatusDefinition>;
  private readonly cardMap: Map<string, CardDefinition>;
  private readonly itemMap: Map<string, ItemDefinition>;
  private readonly combos: ComboDefinition[];

  constructor(bundle: CampaignBundle) {
    this.bundle = bundle;
    this.rules = bundle.sequenceRules ?? DEFAULT_RULES;
    this.statusMap = new Map(bundle.statuses.statuses.map((s) => [s.id, s]));
    this.cardMap = new Map(bundle.cards.cards.map((c) => [c.id, c]));
    this.itemMap = new Map(bundle.items.items.map((i) => [i.id, i]));
    this.combos = bundle.combos.combos;
  }

  public createBattle(params: {
    leftItemId?: string;
    rightItemId?: string;
    utilityCardIds?: string[];
    enemyIds: string[];
    enemiesOverride?: EnemyDefinition[];
    seed: string | number;
    config?: Partial<CombatConfig>;
  }): { state: CombatState; rng: SeedUtility } {
    const rng = new SeedUtility(params.seed);
    const config: CombatConfig = {
      executionMode: params.config?.executionMode ?? this.bundle.manifest.executionMode ?? 'sequence',
      deckMode:
        params.config?.deckMode ??
        this.bundle.manifest.deckMode ??
        (params.config?.executionMode === 'energy' ? 'shuffled' : 'all_available'),
      startingHp: params.config?.startingHp ?? 60,
      startingEnergy: params.config?.startingEnergy ?? 3,
      drawPerTurn: params.config?.drawPerTurn ?? 5,
      maxTurns: params.config?.maxTurns ?? 40,
      actionCommandSuccessRate: params.config?.actionCommandSuccessRate ?? 0.75,
    };

    const equippedItems: ItemDefinition[] = [];
    const allCards: CombatCardInstance[] = [];
    let instanceSeq = 1;

    const addItemCards = (itemId: string | undefined, side: HandSide) => {
      if (!itemId) return;
      const item = this.itemMap.get(itemId);
      if (!item) return;
      equippedItems.push(item);
      for (const cardId of item.cardPackIds) {
        const card = this.cardMap.get(cardId);
        if (!card) continue;
        allCards.push({
          instanceId: `c_${instanceSeq++}_${card.id}`,
          card,
          handSide: side,
          sourceItemId: item.id,
          upgraded: false,
          cooldownRemaining: 0,
          playsThisBattle: 0,
          consumed: false,
        });
      }
    };

    addItemCards(params.leftItemId, 'left');
    addItemCards(params.rightItemId, 'right');

    const utilIds =
      params.utilityCardIds ?? this.bundle.manifest.startingSeedRules.startingUtilityCardIds;
    for (const cardId of utilIds) {
      const card = this.cardMap.get(cardId);
      if (!card) continue;
      allCards.push({
        instanceId: `c_${instanceSeq++}_${card.id}`,
        card,
        handSide: 'utility',
        upgraded: false,
        cooldownRemaining: 0,
        playsThisBattle: 0,
        consumed: false,
      });
    }

    const enemyLookup = new Map<string, EnemyDefinition>();
    for (const faction of this.bundle.factions.factions) {
      enemyLookup.set(faction.boss.id, faction.boss);
      for (const m of faction.minions) {
        enemyLookup.set(m.id, m);
      }
    }
    for (const e of this.bundle.sequenceEnemies?.enemies ?? []) {
      const existing = enemyLookup.get(e.id);
      if (existing) {
        const rawPhases = (e as unknown as { phases?: Array<{ hpPercent: number; name?: string; block?: number; intents?: EnemyIntent[] }> }).phases;
        const mergedPhases: BossPhaseThreshold[] | undefined =
          existing.phaseThresholds ??
          rawPhases?.map((p, i) => ({
            hpPercent: p.hpPercent,
            phaseId: `seq_phase_${i}`,
            name: p.name,
            intentOverride: p.intents,
            triggerActions: p.block ? [{ type: 'GainBlock', value: p.block }] : undefined,
          }));
        enemyLookup.set(e.id, {
          ...existing,
          phaseThresholds: mergedPhases,
        });
      } else if (typeof e.maxHp === 'number') {
        enemyLookup.set(e.id, e);
      }
    }

    const enemyDefs: EnemyDefinition[] = params.enemiesOverride
      ? params.enemiesOverride
      : params.enemyIds
          .map((id) => enemyLookup.get(id))
          .filter((e): e is EnemyDefinition => e !== undefined);

    const enemies: CombatEnemyState[] = enemyDefs.map((def, idx) => ({
      id: `${def.id}_${idx}`,
      name: def.name,
      hp: def.maxHp,
      maxHp: def.maxHp,
      block: 0,
      statuses: {},
      position: idx + 1,
      definition: def,
      stagger: 0,
      staggerThreshold: def.staggerThreshold,
      staggeredThisTurn: false,
      intentIndex: 0,
      activePhaseId: 'phase_0',
      triggeredPhases: [],
      extraTags: [],
    }));

    const state: CombatState = {
      turn: 0,
      config,
      player: {
        id: 'player',
        name: 'Chrono-Looper',
        hp: config.startingHp,
        maxHp: config.startingHp,
        block: 0,
        statuses: {},
        position: 0,
      },
      energy: config.startingEnergy,
      maxEnergy: config.startingEnergy,
      equippedItems,
      allCards,
      drawPile: config.deckMode === 'shuffled' ? rng.shuffle(allCards) : [],
      hand: config.deckMode === 'all_available' ? [...allCards] : [],
      discardPile: [],
      enemies,
      chain: this.createFreshChain(),
      totalDamageDealt: 0,
      totalBlockGained: 0,
      cardsPlayed: 0,
      combosTriggered: 0,
      cardPlayCounts: {},
      cardDamageContributions: {},
      finished: false,
      victory: false,
      stalemate: false,
      infiniteLoopDetected: false,
      log: [],
    };

    return { state, rng };
  }

  private createFreshChain(): SequenceChainState {
    return {
      active: false,
      stepsInChain: 0,
      lastSide: null,
      flowStreak: 0,
      lastCardTags: [],
      tagHistory: [],
      allowsNext: true,
      pendingModifiers: {},
      promptsSucceeded: 0,
    };
  }

  public startTurn(state: CombatState, rng: SeedUtility): void {
    if (state.finished) return;
    state.turn += 1;
    state.player.block = 0;
    state.energy = state.maxEnergy;
    state.chain = this.createFreshChain();

    // Tick down cooldowns in all_available mode
    for (const inst of state.allCards) {
      if (inst.cooldownRemaining > 0) {
        inst.cooldownRemaining -= 1;
      }
    }

    // Draw cards if shuffled deckMode
    if (state.config.deckMode === 'shuffled') {
      this.drawCards(state, state.config.drawPerTurn, rng);
    }

    // Fire OnTurnStart item triggers
    for (const item of state.equippedItems) {
      for (const trig of item.triggers) {
        if (trig.event === 'OnTurnStart') {
          this.executeTriggerActions(state, trig.actions, 'player', undefined, rng);
        }
      }
    }

    // Fire OnTurnStart status triggers on player & enemies
    this.fireStatusEvent(state, state.player, 'OnTurnStart', undefined, rng);
    for (const enemy of state.enemies) {
      if (enemy.hp > 0) {
        enemy.staggeredThisTurn = false;
        this.fireStatusEvent(state, enemy, 'OnTurnStart', undefined, rng);
      }
    }

    state.log.push({
      turn: state.turn,
      phase: 'turn_start',
      message: `Turn ${state.turn} started (HP ${state.player.hp}/${state.player.maxHp}, Energy ${state.energy})`,
    });

    this.checkBattleEnd(state);
  }

  public validateCardPlay(state: CombatState, inst: CombatCardInstance): CombatPlayValidation {
    if (state.finished) {
      return { allowed: false, reason: 'Battle finished', resetsChain: false, triggersFlowBonus: false, nextFlowStreak: 0 };
    }
    if (inst.consumed) {
      return { allowed: false, reason: 'Card consumed', resetsChain: false, triggersFlowBonus: false, nextFlowStreak: 0 };
    }

    if (state.config.deckMode === 'all_available') {
      if (inst.cooldownRemaining > 0 && state.chain.pendingModifiers.overrideCooldown === undefined) {
        return {
          allowed: false,
          reason: `On cooldown (${inst.cooldownRemaining})`,
          resetsChain: false,
          triggersFlowBonus: false,
          nextFlowStreak: 0,
        };
      }
      if (inst.playsThisBattle >= this.rules.maxPlaysPerCard) {
        return {
          allowed: false,
          reason: 'Max plays per battle reached',
          resetsChain: false,
          triggersFlowBonus: false,
          nextFlowStreak: 0,
        };
      }
    } else {
      if (!state.hand.some((c) => c.instanceId === inst.instanceId)) {
        return { allowed: false, reason: 'Card not in hand', resetsChain: false, triggersFlowBonus: false, nextFlowStreak: 0 };
      }
    }

    // Energy check in energy or hybrid mode
    if (state.config.executionMode === 'energy' || state.config.executionMode === 'hybrid') {
      if (state.energy < inst.card.cost) {
        return { allowed: false, reason: 'Insufficient energy', resetsChain: false, triggersFlowBonus: false, nextFlowStreak: 0 };
      }
    }

    // Sequence Grammar checks in sequence or hybrid mode
    let resetsChain = false;
    let triggersFlowBonus = false;
    let nextFlowStreak = state.chain.flowStreak;

    if (state.config.executionMode === 'sequence' || state.config.executionMode === 'hybrid') {
      if (state.chain.stepsInChain >= this.rules.maxStepsPerSequence) {
        return {
          allowed: false,
          reason: 'Max steps per sequence reached (loop guard)',
          resetsChain: false,
          triggersFlowBonus: false,
          nextFlowStreak: 0,
        };
      }

      const seq = inst.card.sequence;
      const role = seq?.link ?? 'Linker';
      const isNonBreaking = Boolean(state.chain.pendingModifiers.makesNextCardNonBreaking);

      if (!state.chain.active) {
        const canStart = seq?.canStartChain ?? role !== 'Finisher';
        if (!canStart && !isNonBreaking) {
          return {
            allowed: false,
            reason: `Card '${inst.card.id}' (${role}) cannot start a sequence chain`,
            resetsChain: false,
            triggersFlowBonus: false,
            nextFlowStreak: 0,
          };
        }
      } else {
        if (!state.chain.allowsNext && !seq?.canSpliceAfterAny && !isNonBreaking) {
          return {
            allowed: false,
            reason: 'Previous card closed the sequence chain',
            resetsChain: false,
            triggersFlowBonus: false,
            nextFlowStreak: 0,
          };
        }
        if (seq?.canFollowTags && seq.canFollowTags.length > 0 && !isNonBreaking) {
          const matchesTag = seq.canFollowTags.some((t) => state.chain.lastCardTags.includes(t));
          if (!matchesTag) {
            return {
              allowed: false,
              reason: `Requires previous card to have one of tags: ${seq.canFollowTags.join(', ')}`,
              resetsChain: false,
              triggersFlowBonus: false,
              nextFlowStreak: 0,
            };
          }
        }
      }

      // Left <-> Right Hand Flow calculation
      if (this.rules.handFlow.enabled) {
        if (inst.handSide === 'utility') {
          if (!this.rules.handFlow.oneOffsKeepStreak) {
            nextFlowStreak = 0;
          }
        } else if (state.chain.lastSide === null) {
          nextFlowStreak = 1;
        } else if (state.chain.lastSide !== 'utility' && state.chain.lastSide !== inst.handSide) {
          nextFlowStreak =
            this.rules.handFlow.maxStreak > 0
              ? Math.min(this.rules.handFlow.maxStreak, state.chain.flowStreak + 1)
              : state.chain.flowStreak + 1;
          triggersFlowBonus = true;
        } else if (state.chain.lastSide === inst.handSide) {
          nextFlowStreak = 1;
        }
      }

      if (role === 'Finisher' && !isNonBreaking) {
        resetsChain = true;
      }
    }

    return {
      allowed: true,
      resetsChain,
      triggersFlowBonus,
      nextFlowStreak,
    };
  }

  public playCard(
    state: CombatState,
    instanceId: string,
    rng: SeedUtility,
    targetEnemyIndex = 0
  ): boolean {
    const inst = state.allCards.find((c) => c.instanceId === instanceId);
    if (!inst) return false;

    const validation = this.validateCardPlay(state, inst);
    if (!validation.allowed) return false;

    if (state.config.executionMode === 'energy' || state.config.executionMode === 'hybrid') {
      state.energy = Math.max(0, state.energy - inst.card.cost);
    }

    const modifiers = { ...state.chain.pendingModifiers };
    state.chain.pendingModifiers = {};

    const flowBonusMult =
      validation.triggersFlowBonus && this.rules.handFlow.enabled
        ? 1 + this.rules.handFlow.bonusPerStep * Math.max(1, validation.nextFlowStreak - 1)
        : 1;

    // Action command timing roll
    let timingMult = 1.0;
    let statusBonus = 0;
    if (this.bundle.manifest.actionCommandsEnabled && inst.card.sequence?.timing) {
      if (rng.nextFloat() < state.config.actionCommandSuccessRate) {
        const onSucc = inst.card.sequence.timing.onSuccess;
        timingMult = onSucc.damageMult ?? 1.0;
        statusBonus = onSucc.statusAdd ?? 0;
        state.chain.promptsSucceeded += 1;
      }
    }

    const repeatCount = modifiers.repeatCount ?? 1;
    const effects =
      inst.upgraded && inst.card.upgradedEffects
        ? inst.card.upgradedEffects
        : inst.card.effects;

    let dmgThisPlay = 0;
    let blockThisPlay = 0;

    for (let rep = 0; rep < repeatCount; rep++) {
      for (const eff of effects) {
        const res = this.resolveCardEffect(
          state,
          eff,
          targetEnemyIndex,
          modifiers,
          flowBonusMult,
          timingMult,
          statusBonus,
          inst.card.tags,
          rng
        );
        dmgThisPlay += res.damage;
        blockThisPlay += res.block;
      }
    }

    // Track stats
    state.cardsPlayed += 1;
    state.cardPlayCounts[inst.card.id] = (state.cardPlayCounts[inst.card.id] ?? 0) + 1;
    state.cardDamageContributions[inst.card.id] =
      (state.cardDamageContributions[inst.card.id] ?? 0) + dmgThisPlay;

    // Fire OnCardPlayed item triggers
    for (const item of state.equippedItems) {
      for (const trig of item.triggers) {
        if (trig.event === 'OnCardPlayed') {
          if (trig.conditions?.cardHasTag && !inst.card.tags.includes(trig.conditions.cardHasTag)) {
            continue;
          }
          this.executeTriggerActions(state, trig.actions, 'player', undefined, rng);
        }
      }
    }

    // Update chain state
    const seq = inst.card.sequence;
    if (state.config.executionMode === 'sequence' || state.config.executionMode === 'hybrid') {
      state.chain.active = !validation.resetsChain;
      state.chain.stepsInChain += 1;
      if (inst.handSide !== 'utility') {
        state.chain.lastSide = inst.handSide;
      }
      state.chain.flowStreak = validation.nextFlowStreak;
      state.chain.lastCardTags = [...inst.card.tags];
      state.chain.tagHistory.push(...inst.card.tags);
      state.chain.allowsNext = seq?.allowsNextCard ?? seq?.link !== 'Finisher';
      if (seq?.nextCard) {
        state.chain.pendingModifiers = { ...seq.nextCard };
      }

      // Check combos
      if (this.rules.applyCombos) {
        this.checkAndApplyCombos(state, rng);
      }

      // Perfect sequence check on finisher
      if (
        validation.resetsChain &&
        state.chain.promptsSucceeded >= this.rules.perfectSequence.minPrompts
      ) {
        this.executeTriggerActions(state, this.rules.perfectSequence.actions, 'player', undefined, rng);
      }
      if (validation.resetsChain) {
        state.chain = this.createFreshChain();
      }
    }

    // Cooldown / discard / consume handling
    inst.playsThisBattle += 1;
    if (inst.card.consumeOnPlay && !modifiers.preventConsume) {
      inst.consumed = true;
    }
    if (state.config.deckMode === 'all_available') {
      const cd =
        modifiers.overrideCooldown !== undefined
          ? modifiers.overrideCooldown
          : (seq?.cooldown ?? this.rules.defaultItemCooldown);
      inst.cooldownRemaining = cd;
    } else {
      state.hand = state.hand.filter((c) => c.instanceId !== inst.instanceId);
      if (!inst.consumed) {
        state.discardPile.push(inst);
      }
    }

    state.log.push({
      turn: state.turn,
      phase: 'player_play',
      cardId: inst.card.id,
      damageDealt: dmgThisPlay,
      blockGained: blockThisPlay,
      message: `Played ${inst.card.name} (${inst.handSide}) -> ${dmgThisPlay} dmg, ${blockThisPlay} blk`,
    });

    this.evaluateBossPhases(state, rng);
    this.checkBattleEnd(state);
    return true;
  }

  private resolveCardEffect(
    state: CombatState,
    eff: CardEffect,
    targetEnemyIndex: number,
    modifiers: NextCardModifiers,
    flowBonusMult: number,
    timingMult: number,
    statusBonus: number,
    cardTags: string[],
    rng: SeedUtility
  ): { damage: number; block: number } {
    const repeats = eff.repeat ?? 1;
    let totalDmg = 0;
    let totalBlk = 0;

    for (let r = 0; r < repeats; r++) {
      if (eff.type === 'Damage') {
        const targets = this.resolveEnemyTargets(state, eff.target, targetEnemyIndex, rng);
        for (const enemy of targets) {
          let raw = eff.value + (modifiers.damageAdd ?? 0);
          raw = raw * (modifiers.damageMult ?? 1) * flowBonusMult * timingMult;
          const dealt = this.applyDamage(state, state.player, enemy, Math.round(raw), cardTags, rng);
          totalDmg += dealt;
        }
      } else if (eff.type === 'Block') {
        let blk = eff.value + (modifiers.blockAdd ?? 0);
        blk = Math.round(blk * flowBonusMult);
        state.player.block += blk;
        state.totalBlockGained += blk;
        totalBlk += blk;
      } else if (eff.type === 'Draw') {
        if (state.config.deckMode === 'shuffled') {
          this.drawCards(state, eff.value, rng);
        }
      } else if (eff.type === 'StaggerDamage' || eff.type === 'Push' || eff.type === 'Displace') {
        const targets = this.resolveEnemyTargets(state, eff.target, targetEnemyIndex, rng);
        for (const enemy of targets) {
          if (eff.type === 'Push' || eff.type === 'Displace') {
            enemy.position += eff.value;
          }
          const staggerAdd = eff.type === 'StaggerDamage' ? eff.value : 1;
          this.addStagger(state, enemy, staggerAdd, rng);
        }
      } else if (eff.type === 'Heal') {
        state.player.hp = Math.min(state.player.maxHp, state.player.hp + eff.value);
      } else if (eff.type === 'GainEnergy') {
        state.energy += eff.value;
      } else {
        const statusKey = eff.statusId ?? eff.type.toLowerCase();
        if (this.statusMap.has(statusKey)) {
          const amt = eff.value + statusBonus;
          if (eff.target === 'Self') {
            this.addStatus(state.player, statusKey, amt);
          } else {
            for (const enemy of this.resolveEnemyTargets(state, eff.target, targetEnemyIndex, rng)) {
              this.addStatus(enemy, statusKey, amt);
            }
          }
        }
      }
    }

    return { damage: totalDmg, block: totalBlk };
  }

  private resolveEnemyTargets(
    state: CombatState,
    target: string,
    preferredIdx: number,
    rng: SeedUtility
  ): CombatEnemyState[] {
    const alive = state.enemies.filter((e) => e.hp > 0);
    if (alive.length === 0) return [];
    if (target === 'AllEnemies') return alive;
    if (target === 'RandomEnemy') {
      const pick = rng.pick(alive);
      return pick ? [pick] : [];
    }
    const preferred = state.enemies[preferredIdx];
    if (preferred && preferred.hp > 0) return [preferred];
    return [alive[0]!];
  }

  private applyDamage(
    state: CombatState,
    attacker: CombatActorState,
    defender: CombatActorState,
    baseAmount: number,
    _tags: string[],
    rng: SeedUtility
  ): number {
    let pending = baseAmount;

    // OnBeforeDamageDealt (statuses + items if attacker is player)
    pending = this.modifyPendingValueForStatuses(attacker, 'OnBeforeDamageDealt', pending, true);
    if (attacker.id === 'player') {
      for (const item of state.equippedItems) {
        for (const trig of item.triggers) {
          if (trig.event === 'OnBeforeDamageDealt') {
            pending = this.applyPendingMods(pending, 0, trig.actions);
          }
        }
      }
    }

    // OnBeforeDamageTaken on defender
    pending = this.modifyPendingValueForStatuses(defender, 'OnBeforeDamageTaken', pending, false);

    const finalDmg = Math.max(0, Math.round(pending));
    const absorbed = Math.min(defender.block, finalDmg);
    defender.block -= absorbed;
    const hpLoss = finalDmg - absorbed;
    defender.hp = Math.max(0, defender.hp - hpLoss);

    if (attacker.id === 'player') {
      state.totalDamageDealt += finalDmg;
    }

    // OnAfterDamageTaken (e.g. Thorns)
    if (finalDmg > 0) {
      this.fireStatusEvent(state, defender, 'OnAfterDamageTaken', attacker, rng);
    }

    return finalDmg;
  }

  private modifyPendingValueForStatuses(
    actor: CombatActorState,
    eventName: string,
    initial: number,
    sourceIsSelf: boolean
  ): number {
    let value = initial;
    for (const [statusId, stacks] of Object.entries(actor.statuses)) {
      if (stacks <= 0) continue;
      const def = this.statusMap.get(statusId);
      if (!def) continue;
      for (const trig of def.triggers) {
        if (trig.event !== eventName) continue;
        if (trig.conditions?.sourceIsSelf && !sourceIsSelf) continue;
        value = this.applyPendingMods(value, stacks, trig.actions);
      }
    }
    return value;
  }

  private applyPendingMods(value: number, stacks: number, actions: TriggerAction[]): number {
    let out = value;
    for (const act of actions) {
      if (act.type !== 'ModifyPendingValue') continue;
      const operand =
        act.valueSource === 'stacks' ? stacks : (act.floatValue ?? act.value ?? 0);
      if (act.modifyMode === 'add') {
        out += operand;
      } else if (act.modifyMode === 'multiply') {
        out *= operand;
      } else if (act.modifyMode === 'set') {
        out = operand;
      }
    }
    return out;
  }

  private fireStatusEvent(
    state: CombatState,
    owner: CombatActorState,
    eventName: string,
    attacker: CombatActorState | undefined,
    rng: SeedUtility
  ): void {
    for (const [statusId, stacks] of Object.entries(owner.statuses)) {
      if (stacks <= 0) continue;
      const def = this.statusMap.get(statusId);
      if (!def) continue;
      for (const trig of def.triggers) {
        if (trig.event !== eventName) continue;
        for (const act of trig.actions) {
          const val = act.valueSource === 'stacks' ? stacks : (act.value ?? 0);
          if (act.type === 'DealDamage') {
            const target = act.target === 'Attacker' && attacker ? attacker : owner;
            const absorbed = Math.min(target.block, val);
            target.block -= absorbed;
            target.hp = Math.max(0, target.hp - (val - absorbed));
            if (target.id !== 'player') {
              state.totalDamageDealt += val;
            }
          } else if (act.type === 'AddStacks' && act.statusId) {
            this.addStatus(owner, act.statusId, val);
          } else if (act.type === 'GainBlock') {
            owner.block += val;
          }
        }
      }
    }
    void rng;
  }

  private executeTriggerActions(
    state: CombatState,
    actions: TriggerAction[],
    _sourceId: string,
    targetEnemy: CombatEnemyState | undefined,
    rng: SeedUtility
  ): void {
    const alive = state.enemies.filter((e) => e.hp > 0);
    const enemy = targetEnemy ?? alive[0];

    for (const act of actions) {
      const val = act.value ?? 0;
      if (act.type === 'DealDamage' && enemy) {
        this.applyDamage(state, state.player, enemy, val, [], rng);
      } else if (act.type === 'GainBlock') {
        state.player.block += val;
        state.totalBlockGained += val;
      } else if (act.type === 'Displace' && enemy) {
        enemy.position += val;
        this.addStagger(state, enemy, 1, rng);
      } else if (act.type === 'ReduceCooldowns') {
        for (const c of state.allCards) {
          c.cooldownRemaining = Math.max(0, c.cooldownRemaining - val);
        }
      }
    }
  }

  private addStagger(
    state: CombatState,
    enemy: CombatEnemyState,
    amount: number,
    rng: SeedUtility
  ): void {
    if (enemy.hp <= 0 || enemy.staggerThreshold <= 0) return;
    enemy.stagger += amount;
    if (enemy.stagger >= enemy.staggerThreshold && !enemy.staggeredThisTurn) {
      enemy.stagger = 0;
      enemy.staggeredThisTurn = true;
      this.addStatus(enemy, 'vulnerable', 1);
      for (const item of state.equippedItems) {
        for (const trig of item.triggers) {
          if (trig.event === 'OnStagger') {
            this.executeTriggerActions(state, trig.actions, 'player', enemy, rng);
          }
        }
      }
    }
  }

  private addStatus(actor: CombatActorState, statusId: string, delta: number): void {
    const next = (actor.statuses[statusId] ?? 0) + delta;
    if (next <= 0) {
      delete actor.statuses[statusId];
    } else {
      actor.statuses[statusId] = next;
    }
  }

  private checkAndApplyCombos(state: CombatState, rng: SeedUtility): void {
    const hist = state.chain.tagHistory;
    for (const combo of this.combos) {
      const req = combo.requiredTagSequence;
      if (req.length === 0 || hist.length < req.length) continue;
      const slice = hist.slice(hist.length - req.length);
      let match = true;
      for (let i = 0; i < req.length; i++) {
        if (slice[i] !== req[i]) {
          match = false;
          break;
        }
      }
      if (match) {
        state.combosTriggered += 1;
        this.executeTriggerActions(state, combo.bonusActions, 'player', undefined, rng);
        state.log.push({
          turn: state.turn,
          phase: 'combo',
          message: `Combo triggered: ${combo.name}`,
        });
      }
    }
  }

  private evaluateBossPhases(state: CombatState, rng: SeedUtility): void {
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0 || !enemy.definition.phaseThresholds) continue;
      const hpPct = (enemy.hp / enemy.maxHp) * 100;
      for (const phase of enemy.definition.phaseThresholds) {
        if (hpPct <= phase.hpPercent && !enemy.triggeredPhases.includes(phase.phaseId)) {
          this.activateBossPhase(state, enemy, phase, rng);
        }
      }
    }
  }

  private activateBossPhase(
    state: CombatState,
    enemy: CombatEnemyState,
    phase: BossPhaseThreshold,
    rng: SeedUtility
  ): void {
    enemy.triggeredPhases.push(phase.phaseId);
    enemy.activePhaseId = phase.phaseId;
    if (phase.addTags) {
      enemy.extraTags.push(...phase.addTags);
    }
    if (phase.triggerActions) {
      for (const act of phase.triggerActions) {
        if (act.type === 'GainBlock') {
          enemy.block += act.value ?? 0;
        } else if (act.type === 'AddStacks' && act.statusId) {
          this.addStatus(enemy, act.statusId, act.value ?? 1);
        }
      }
    }
    state.log.push({
      turn: state.turn,
      phase: 'phase_shift',
      actorId: enemy.id,
      message: `${enemy.name} entered phase '${phase.name ?? phase.phaseId}'`,
    });
    void rng;
  }

  public endTurn(state: CombatState, rng: SeedUtility): void {
    if (state.finished) return;

    // Discard remaining hand in shuffled mode
    if (state.config.deckMode === 'shuffled') {
      while (state.hand.length > 0) {
        const c = state.hand.pop()!;
        if (!c.consumed) {
          state.discardPile.push(c);
        }
      }
    }

    // Enemy intents
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0) continue;
      enemy.block = 0;
      if (enemy.staggeredThisTurn) {
        state.log.push({
          turn: state.turn,
          phase: 'enemy_intent',
          actorId: enemy.id,
          message: `${enemy.name} is Staggered and skips its action.`,
        });
        continue;
      }

      const activePhase = enemy.definition.phaseThresholds?.find(
        (p) => p.phaseId === enemy.activePhaseId
      );
      const intents: EnemyIntent[] =
        activePhase?.intentOverride && activePhase.intentOverride.length > 0
          ? activePhase.intentOverride
          : enemy.definition.intents;

      if (intents.length > 0) {
        const intent = intents[enemy.intentIndex % intents.length]!;
        enemy.intentIndex += 1;
        this.executeEnemyIntent(state, enemy, intent, rng);
      }
      this.fireStatusEvent(state, enemy, 'OnTurnEnd', undefined, rng);
    }

    this.fireStatusEvent(state, state.player, 'OnTurnEnd', undefined, rng);
    state.log.push({
      turn: state.turn,
      phase: 'turn_end',
      message: `Turn ${state.turn} ended.`,
    });

    if (state.turn >= state.config.maxTurns && !this.isBattleOver(state)) {
      state.finished = true;
      state.stalemate = true;
      state.infiniteLoopDetected = true;
      state.log.push({
        turn: state.turn,
        phase: 'result',
        message: `Stalemate / Turn cap (${state.config.maxTurns}) reached.`,
      });
      return;
    }

    this.checkBattleEnd(state);
  }

  private executeEnemyIntent(
    state: CombatState,
    enemy: CombatEnemyState,
    intent: EnemyIntent,
    rng: SeedUtility
  ): void {
    if (intent.type === 'Attack') {
      const dmg = this.applyDamage(state, enemy, state.player, intent.value, [], rng);
      state.log.push({
        turn: state.turn,
        phase: 'enemy_intent',
        actorId: enemy.id,
        damageDealt: dmg,
        message: `${enemy.name} used ${intent.id} for ${dmg} damage.`,
      });
    } else if (intent.type === 'Defend') {
      enemy.block += intent.value;
      state.log.push({
        turn: state.turn,
        phase: 'enemy_intent',
        actorId: enemy.id,
        blockGained: intent.value,
        message: `${enemy.name} gained ${intent.value} block.`,
      });
    } else if (intent.type === 'Buff') {
      this.addStatus(enemy, intent.statusId ?? 'strength', intent.value);
      state.log.push({
        turn: state.turn,
        phase: 'enemy_intent',
        actorId: enemy.id,
        message: `${enemy.name} buffed (+${intent.value} ${intent.statusId ?? 'strength'}).`,
      });
    }
  }

  private drawCards(state: CombatState, count: number, rng: SeedUtility): void {
    for (let i = 0; i < count; i++) {
      if (state.drawPile.length === 0) {
        if (state.discardPile.length === 0) break;
        state.drawPile = rng.shuffle(state.discardPile);
        state.discardPile = [];
      }
      const next = state.drawPile.pop();
      if (next) {
        state.hand.push(next);
      }
    }
  }

  private isBattleOver(state: CombatState): boolean {
    const anyEnemyAlive = state.enemies.some((e) => e.hp > 0);
    return state.player.hp <= 0 || !anyEnemyAlive;
  }

  private checkBattleEnd(state: CombatState): void {
    if (state.finished) return;
    if (state.player.hp <= 0) {
      state.finished = true;
      state.victory = false;
      state.log.push({ turn: state.turn, phase: 'result', message: 'Defeat: Player HP reached 0.' });
    } else if (!state.enemies.some((e) => e.hp > 0)) {
      state.finished = true;
      state.victory = true;
      state.log.push({ turn: state.turn, phase: 'result', message: 'Victory: All enemies defeated.' });
    }
  }

  /**
   * Runs a full automated battle using a greedy Flow-aware policy.
   */
  public autoPlayBattle(
    state: CombatState,
    rng: SeedUtility
  ): CombatSummary {
    while (!state.finished) {
      this.startTurn(state, rng);
      if (state.finished) break;

      let safetySteps = 0;
      while (!state.finished && safetySteps < this.rules.maxStepsPerSequence) {
        safetySteps += 1;
        const candidates = (state.config.deckMode === 'all_available' ? state.allCards : state.hand)
          .map((inst) => ({ inst, val: this.validateCardPlay(state, inst) }))
          .filter((x) => x.val.allowed);

        if (candidates.length === 0) break;

        // Score candidates: prefer alternating Flow bonus, combos, and damage
        candidates.sort((a, b) => {
          const scoreA = this.scoreCandidate(state, a.inst, a.val);
          const scoreB = this.scoreCandidate(state, b.inst, b.val);
          return scoreB - scoreA;
        });

        const best = candidates[0]!;
        this.playCard(state, best.inst.instanceId, rng, 0);
      }

      if (safetySteps >= this.rules.maxStepsPerSequence) {
        state.infiniteLoopDetected = true;
      }

      if (!state.finished) {
        this.endTurn(state, rng);
      }
    }

    return {
      victory: state.victory,
      stalemate: state.stalemate,
      infiniteLoopDetected: state.infiniteLoopDetected,
      turns: state.turn,
      playerHpRemaining: state.player.hp,
      totalDamageDealt: state.totalDamageDealt,
      totalBlockGained: state.totalBlockGained,
      cardsPlayed: state.cardsPlayed,
      combosTriggered: state.combosTriggered,
      cardPlayCounts: { ...state.cardPlayCounts },
      cardDamageContributions: { ...state.cardDamageContributions },
      log: state.log,
    };
  }

  private scoreCandidate(
    state: CombatState,
    inst: CombatCardInstance,
    val: CombatPlayValidation
  ): number {
    let score = 0;
    if (val.triggersFlowBonus) score += 15;
    if (inst.card.sequence?.link === 'Opener' && !state.chain.active) score += 10;
    if (inst.card.sequence?.link === 'Linker' && state.chain.active) score += 8;
    if (inst.card.sequence?.link === 'Finisher' && state.chain.stepsInChain >= 2) score += 12;
    for (const eff of inst.card.effects) {
      if (eff.type === 'Damage') score += eff.value * (eff.repeat ?? 1);
      if (eff.type === 'Block') score += eff.value * 0.7;
      if (eff.type === 'Draw') score += eff.value * 5;
    }
    return score;
  }
}
