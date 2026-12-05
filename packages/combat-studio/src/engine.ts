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
  StructuralRule,
  TriggerAction,
} from '../../../shared/src/schemas.ts';
import { chooseEnemyPattern, telegraphHidden } from './enemyPlans.ts';

/** left/right/utility = the player's hands and one-offs; curse = a curse in a slot; enemy = an enemy's deck. */
export type HandSide = 'left' | 'right' | 'utility' | 'curse' | 'enemy';

export interface CombatCardInstance {
  instanceId: string;
  card: CardDefinition;
  handSide: HandSide;
  sourceItemId?: string;
  upgraded: boolean;
  /** Turns this card still has to sit out (0 = ready). */
  cooldownRemaining: number;
  /** Turn the card was last played; its cooldown starts ticking after that turn. */
  lastPlayedTurn?: number;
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
  /** Enemy level (sets slots, optionally HP). */
  level: number;
  /** Sequence slots this enemy fills per turn. */
  slots: number;
  /** The enemy's own deck (enemy_cards.json). Empty = legacy intents. */
  cards: CombatCardInstance[];
  /** The enemy's chain while it plays its sequence. */
  chain: SequenceChainState;
  /** This turn's planned sequence (telegraphed), or null. */
  plan: EnemyPlan | null;
}

/** A curse sitting in one of the player's sequence slots. */
export interface SlotCurse {
  instanceId: string;
  card: CardDefinition;
  /** 0-based slot index. */
  slot: number;
  movement: 'static' | 'advance';
  /** Player turns left (static curses); null = until cleansed. */
  turnsLeft: number | null;
  placedTurn: number;
  sourceName?: string;
}

/** A chain restriction in force, with where it comes from. */
export interface ActiveRestriction extends StructuralRule {
  source: string;
}

export interface EnemyPlanStep {
  instanceId: string;
  cardId: string;
  cardName: string;
  /** Not shown to the player (telegraph mode / a concealing card before it). */
  hidden: boolean;
  broken: boolean;
  brokenBy?: string;
  played: boolean;
}

export interface EnemyPlan {
  patternId: string | null;
  steps: EnemyPlanStep[];
}

export type SlotLayoutEntry =
  | { kind: 'free' }
  | { kind: 'locked'; label: string }
  | { kind: 'curse'; curseId: string; cardId: string; name: string; movement: 'static' | 'advance'; turnsLeft: number | null };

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
  /** A Finisher ended the sequence this turn (only with config.finisherEndsSequence). */
  closedByFinisher: boolean;
  /** Name of the card that ended the sequence (for break reasons), e.g. a Fear curse. */
  closedByName?: string;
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
  /**
   * When true (default), cards marked as one-offs (`sequence.kind: 'oneOff'` or
   * `cardLifecycle: 'OneOff'`) are used up when played.
   */
  consumeOneOffs: boolean;
  /**
   * When true, a Finisher ends the turn's sequence: afterwards only cards that
   * can follow a Finisher (`canSpliceAfterAny` / `canFollowFinisher`) may be
   * played. Default true; when false, the next card simply starts a new chain.
   */
  finisherEndsSequence: boolean;
  /** Sequence slots the player has (cards per turn, curses included). */
  playerSlots: number;
}

export interface CombatLogEntry {
  turn: number;
  phase: 'turn_start' | 'player_play' | 'combo' | 'enemy_intent' | 'turn_end' | 'phase_shift' | 'result' | 'curse';
  message: string;
  damageDealt?: number;
  blockGained?: number;
  cardId?: string;
  actorId?: string;
}

/** One auto-played turn, recorded when autoPlayBattle(..., { timeline: true }). */
export interface AutoPlayTurn {
  turn: number;
  plays: Array<{
    cardId: string;
    cardName: string;
    side: HandSide;
    damage: number;
    block: number;
    flowBonus: boolean;
    flowStreak: number;
    chainEnded: boolean;
    consumed: boolean;
    combos: string[];
  }>;
  enemyActions: string[];
  curses: CurseStepResult[];
  enemyPlays: EnemyPlayResult[];
  after: BattleSnapshot;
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
  timeline?: AutoPlayTurn[];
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
  /** Curses in the player's slots. */
  curses: SlotCurse[];
  /** Restrictions applied by enemy actions for a specific turn (e.g. a Chain Limit intent). */
  pendingRestrictions: Array<ActiveRestriction & { turn: number }>;
  /** 'inTurn' between startTurn and endTurn, otherwise 'between'. */
  phase: 'inTurn' | 'between';
  /** Counter for generated instances (curses, generated cards). */
  nextInstance: number;
  /** Enemy card plays recorded during the last endTurn (for UIs/timelines). */
  turnEnemyPlays?: EnemyPlayResult[];
}

/**
 * How a card connects inside a sequence chain, for UI display (card bands).
 * - before: 'prohibit' = nothing may precede it (Opener), 'caret' = can follow a card,
 *           'double' = breaks sequence rules and can even follow a Finisher.
 * - after:  'prohibit' = closes the chain (nothing may follow), 'caret' = allows a next card.
 */
export interface CardSequenceGrammar {
  role: string;
  before: 'prohibit' | 'caret' | 'double';
  after: 'prohibit' | 'caret';
  modifiesNext: boolean;
  cooldown: number;
  canStartChain: boolean;
  followTags: string[];
  oneOff: boolean;
}

/** One step of a player-authored sequence (e.g. the Interactive Arena track). */
export interface SequenceStepRequest {
  cardId: string;
  side: HandSide;
  targetIndex?: number;
}

export interface ActorSnapshot {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  block: number;
  statuses: Record<string, number>;
}

export interface EnemySnapshot extends ActorSnapshot {
  definitionId: string;
  stagger: number;
  staggerThreshold: number;
  staggered: boolean;
  /** Legacy intent (enemies without a deck). */
  nextIntent: EnemyIntent | null;
  level: number;
  slots: number;
  /** Planned sequence this turn (enemies with a deck), with hidden/broken/played flags. */
  plan: EnemyPlanStep[] | null;
}

export interface BattleSnapshot {
  turn: number;
  player: ActorSnapshot;
  enemies: EnemySnapshot[];
  finished: boolean;
  victory: boolean;
  /** Cooldowns keyed by `${side}:${cardId}` (0 = ready, -1 = used up). */
  cooldowns: Record<string, number>;
  /** Player sequence slots. */
  slots: number;
  /** Slot layout for the current turn (mid-turn) or the upcoming turn (between turns). */
  slotLayout: SlotLayoutEntry[];
  curses: Array<{ slot: number; cardId: string; name: string; movement: 'static' | 'advance'; turnsLeft: number | null }>;
  restrictions: ActiveRestriction[];
}

/** A curse resolving in its slot during the player's sequence. */
export interface CurseStepResult {
  slot: number;
  /** Index of the next player step (curses between player cards). */
  beforeStep: number;
  cardId: string;
  cardName: string;
  /** Damage the curse dealt to you. */
  damage: number;
  /** A "next card doesn't break chaining" effect absorbed it (chain kept). */
  nonBreaking: boolean;
  messages: string[];
  after: BattleSnapshot;
}

/** One card an enemy played (or failed to play) in the enemy phase. */
export interface EnemyPlayResult {
  enemyIndex: number;
  enemyName: string;
  cardId: string;
  cardName: string;
  played: boolean;
  reason?: string;
  damage: number;
  block: number;
  curse?: { cardId: string; placed: boolean; slot?: number; reason?: string };
  messages: string[];
  after: BattleSnapshot;
}

export interface SequenceStepResult {
  index: number;
  cardId: string;
  cardName: string;
  side: HandSide;
  played: boolean;
  reason?: string;
  damage: number;
  block: number;
  flowBonus: boolean;
  flowStreak: number;
  chainEnded: boolean;
  /** The card was used up (one-off / consume-on-play). */
  consumed: boolean;
  /** This step could not be played and broke the sequence. */
  broken?: boolean;
  /** Skipped because an earlier step broke the sequence. */
  afterBreak?: boolean;
  /** 0-based slot the card occupied (undefined when it had no free slot). */
  slot?: number;
  combos: string[];
  messages: string[];
  after: BattleSnapshot;
}

export interface CardAvailability {
  status: 'ready' | 'cooling' | 'used';
  /** Turns of cooldown left when cooling. */
  cooldown: number;
  /** Ready only because the previous card removed the next card's cooldown. */
  cooldownBroken?: boolean;
}

export interface SequenceTurnResult {
  turn: number;
  /** State after turn-start effects (cooldown ticks, item/status OnTurnStart triggers). */
  turnStart: { messages: string[]; after: BattleSnapshot };
  steps: SequenceStepResult[];
  /** Curses that resolved in their slots this turn, in slot order. */
  curses: CurseStepResult[];
  enemyPhase: { messages: string[]; plays: EnemyPlayResult[]; after: BattleSnapshot };
  finished: boolean;
  victory: boolean;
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
  /** Cards enemies play, including curses (enemy_cards.json). */
  private readonly enemyCardMap: Map<string, CardDefinition>;

  constructor(bundle: CampaignBundle) {
    this.bundle = bundle;
    this.rules = bundle.sequenceRules ?? DEFAULT_RULES;
    this.statusMap = new Map(bundle.statuses.statuses.map((s) => [s.id, s]));
    this.cardMap = new Map(bundle.cards.cards.map((c) => [c.id, c]));
    this.itemMap = new Map(bundle.items.items.map((i) => [i.id, i]));
    this.combos = bundle.combos.combos;
    this.enemyCardMap = new Map((bundle.enemyCards?.cards ?? []).map((c) => [c.id, c]));
  }

  /**
   * Effects a card has in this battle's mode. Cards may define `sequence.effects`
   * for sequence/hybrid play (e.g. Smelling Salts' Cleanse); otherwise `effects`.
   */
  public effectsFor(card: CardDefinition, mode: ExecutionMode = 'sequence'): CardEffect[] {
    const seqEffects = (card.sequence as { effects?: CardEffect[] } | undefined)?.effects;
    if ((mode === 'sequence' || mode === 'hybrid') && Array.isArray(seqEffects)) return seqEffects;
    return card.effects;
  }

  /** Enemy card (or curse) by id. */
  public enemyCard(id: string): CardDefinition | undefined {
    return this.enemyCardMap.get(id);
  }

  /** Player slots from the campaign when a simulation doesn't set them. */
  public defaultPlayerSlots(): number {
    return this.bundle.manifest.startingSeedRules.sequenceSlots ?? this.rules.maxStepsPerSequence;
  }

  public createBattle(params: {
    leftItemId?: string;
    rightItemId?: string;
    utilityCardIds?: string[];
    enemyIds: string[];
    enemiesOverride?: EnemyDefinition[];
    seed: string | number;
    config?: Partial<CombatConfig>;
    /** Level per enemy (same order as enemyIds); default 1. Levels set slots and optionally HP. */
    enemyLevels?: number[];
    /** Curse card ids the player starts the battle with (simulation option). */
    startingCurses?: string[];
    /**
     * Opt-in: when a hand has no (valid) item, give that hand the rules'
     * `emptyHandCardId` card (e.g. Punch). Off by default so existing
     * simulations and balancer runs are unchanged.
     */
    fillEmptyHands?: boolean;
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
      consumeOneOffs: params.config?.consumeOneOffs ?? true,
      finisherEndsSequence: params.config?.finisherEndsSequence ?? true,
      playerSlots: Math.max(1, Math.floor(params.config?.playerSlots ?? this.defaultPlayerSlots())),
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

    if (params.fillEmptyHands) {
      const fallback = this.cardMap.get(this.rules.emptyHandCardId);
      const sides: Array<[string | undefined, HandSide]> = [
        [params.leftItemId, 'left'],
        [params.rightItemId, 'right'],
      ];
      for (const [itemId, side] of sides) {
        if (fallback && !(itemId && this.itemMap.has(itemId))) {
          allCards.push({
            instanceId: `c_${instanceSeq++}_${fallback.id}`,
            card: fallback,
            handSide: side,
            upgraded: false,
            cooldownRemaining: 0,
            playsThisBattle: 0,
            consumed: false,
          });
        }
      }
    }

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
        const rawPhases = (e as unknown as {
          phases?: Array<{
            hpPercent: number;
            name?: string;
            block?: number;
            cleanseDebuffs?: boolean;
            intents?: EnemyIntent[];
            structural?: StructuralRule[];
          }>;
        }).phases;
        const mergedPhases: BossPhaseThreshold[] | undefined =
          existing.phaseThresholds ??
          rawPhases?.map((p, i) => {
            const actions: TriggerAction[] = [];
            if (p.block) actions.push({ type: 'GainBlock', value: p.block });
            if (p.cleanseDebuffs) actions.push({ type: 'CleanseDebuffs' });
            return {
              hpPercent: p.hpPercent,
              phaseId: `seq_phase_${i}`,
              name: p.name,
              intentOverride: p.intents,
              triggerActions: actions.length ? actions : undefined,
              structural: p.structural,
            };
          });
        // Sequence-battle config (decks, levels, patterns, restrictions) layers on top of the faction enemy.
        enemyLookup.set(e.id, {
          ...existing,
          phaseThresholds: mergedPhases,
          ...(e.levels ? { levels: e.levels } : {}),
          ...(e.telegraph ? { telegraph: e.telegraph } : {}),
          ...(e.deck ? { deck: e.deck } : {}),
          ...(e.patterns ? { patterns: e.patterns } : {}),
          ...(e.structural ? { structural: e.structural } : {}),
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

    const enemies: CombatEnemyState[] = enemyDefs.map((def, idx) => {
      const requested = params.enemyLevels?.[idx] ?? 1;
      const levelCfg =
        def.levels?.find((l) => l.level === requested) ??
        (def.levels && def.levels.length ? def.levels[0] : undefined);
      const maxHp = levelCfg?.maxHp ?? def.maxHp;
      const cards: CombatCardInstance[] = (def.deck ?? [])
        .map((cardId) => this.enemyCardMap.get(cardId))
        .filter((c): c is CardDefinition => c !== undefined)
        .map((card) => ({
          instanceId: `e${idx}_${instanceSeq++}_${card.id}`,
          card,
          handSide: 'enemy' as const,
          upgraded: false,
          cooldownRemaining: 0,
          playsThisBattle: 0,
          consumed: false,
        }));
      return {
        id: `${def.id}_${idx}`,
        name: def.name,
        hp: maxHp,
        maxHp,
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
        level: levelCfg?.level ?? 1,
        slots: Math.max(1, levelCfg?.slots ?? 1),
        cards,
        chain: this.createFreshChain(),
        plan: null,
      };
    });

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
      curses: [],
      pendingRestrictions: [],
      phase: 'between',
      nextInstance: instanceSeq,
    };

    for (const curseId of params.startingCurses ?? []) {
      this.placeCurse(state, curseId, 'Simulation');
    }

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
      closedByFinisher: false,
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

    state.phase = 'inTurn';
    state.log.push({
      turn: state.turn,
      phase: 'turn_start',
      message: `Turn ${state.turn} started (HP ${state.player.hp}/${state.player.maxHp}, Energy ${state.energy})`,
    });

    // Enemies with a deck plan (and telegraph) this turn's sequence now.
    for (const enemy of state.enemies) {
      enemy.plan = enemy.hp > 0 && enemy.cards.length > 0 ? this.planEnemyTurn(state, enemy, rng) : null;
    }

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

      // Restrictions imposed by enemies (Banned tags, No repeats).
      const restriction = this.restrictionBlocks(state, inst);
      if (restriction) {
        return { allowed: false, reason: restriction, resetsChain: false, triggersFlowBonus: false, nextFlowStreak: 0 };
      }

      const grammar = this.checkGrammar(state.chain, inst.card, state.config.finisherEndsSequence);
      if (!grammar.allowed) {
        return { allowed: false, reason: grammar.reason, resetsChain: false, triggersFlowBonus: false, nextFlowStreak: 0 };
      }
      resetsChain = grammar.resetsChain;

      // Left <-> Right Hand Flow calculation
      if (this.rules.handFlow.enabled) {
        if (inst.handSide !== 'left' && inst.handSide !== 'right') {
          if (!this.rules.handFlow.oneOffsKeepStreak) {
            nextFlowStreak = 0;
          }
        } else if (state.chain.lastSide === null) {
          nextFlowStreak = 1;
        } else if ((state.chain.lastSide === 'left' || state.chain.lastSide === 'right') && state.chain.lastSide !== inst.handSide) {
          nextFlowStreak =
            this.rules.handFlow.maxStreak > 0
              ? Math.min(this.rules.handFlow.maxStreak, state.chain.flowStreak + 1)
              : state.chain.flowStreak + 1;
          triggersFlowBonus = true;
        } else if (state.chain.lastSide === inst.handSide) {
          nextFlowStreak = 1;
        }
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
        : this.effectsFor(inst.card, state.config.executionMode);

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
    // "Next card doesn't break chaining": this card can't close or reset the chain.
    const nonBreaking = Boolean(modifiers.makesNextCardNonBreaking);
    if (state.config.executionMode === 'sequence' || state.config.executionMode === 'hybrid') {
      state.chain.active = !validation.resetsChain;
      state.chain.stepsInChain += 1;
      if (inst.handSide === 'left' || inst.handSide === 'right') {
        state.chain.lastSide = inst.handSide;
      }
      state.chain.flowStreak = validation.nextFlowStreak;
      if ((seq as { breaksFlow?: boolean } | undefined)?.breaksFlow && !nonBreaking) {
        state.chain.flowStreak = 0;
        state.chain.lastSide = null;
      }
      state.chain.lastCardTags = [...inst.card.tags];
      state.chain.tagHistory.push(...inst.card.tags);
      state.chain.allowsNext = nonBreaking ? true : (seq?.allowsNextCard ?? seq?.link !== 'Finisher');
      if (seq?.nextCard) {
        state.chain.pendingModifiers = this.normalizeNextCard(seq.nextCard);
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
      state.chain.closedByFinisher = false;
      if (validation.resetsChain) {
        state.chain = this.createFreshChain();
        state.chain.closedByFinisher = state.config.finisherEndsSequence;
      } else if ((seq as { breaksChain?: boolean } | undefined)?.breaksChain && !nonBreaking) {
        // Resets the chain but the sequence goes on: the next card must be able to start a chain.
        const pending = state.chain.pendingModifiers;
        state.chain = this.createFreshChain();
        state.chain.pendingModifiers = pending;
      }
    }

    // Cooldown / discard / consume handling
    inst.playsThisBattle += 1;
    inst.lastPlayedTurn = state.turn;
    const usedUp = inst.card.consumeOnPlay || (state.config.consumeOneOffs && this.isOneOffCard(inst.card));
    if (usedUp && !modifiers.preventConsume) {
      inst.consumed = true;
    }
    if (state.config.deckMode === 'all_available') {
      const cooldownDelta = (modifiers as { cooldownDelta?: number }).cooldownDelta ?? 0;
      const cd =
        modifiers.overrideCooldown !== undefined
          ? modifiers.overrideCooldown
          : Math.max(0, (seq?.cooldown ?? this.rules.defaultItemCooldown) + cooldownDelta) +
            this.cooldownTax(state);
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
            // Push/Displace N breaks the last N cards of the enemy's planned chain.
            this.disruptPlan(state, enemy, eff.value, eff.type === 'Push' ? 'Pushed' : 'Displaced');
          }
          const staggerAdd = eff.type === 'StaggerDamage' ? eff.value : 1;
          this.addStagger(state, enemy, staggerAdd, rng);
        }
      } else if (eff.type === 'Cleanse') {
        this.cleanse(state, state.player);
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
        this.disruptPlan(state, enemy, val, 'Displaced');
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
      this.disruptPlan(state, enemy, Number.POSITIVE_INFINITY, 'Staggered');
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
        } else if (act.type === 'CleanseDebuffs') {
          this.removeDebuffs(enemy);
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

    // Cooldowns tick at the end of each turn the card sat out — not the turn it
    // was played — so a card with cooldown N misses exactly the next N turns.
    // Enemy decks follow the same rule (their cards are played later in this endTurn).
    const everyCard = [...state.allCards, ...state.enemies.flatMap((e) => e.cards)];
    for (const inst of everyCard) {
      if (inst.cooldownRemaining > 0 && inst.lastPlayedTurn !== state.turn) {
        inst.cooldownRemaining -= 1;
      }
    }

    // Curses that were active this turn age: moving curses step along, timed curses fade.
    this.ageCurses(state);
    state.turnEnemyPlays = [];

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

      if (enemy.cards.length > 0) {
        // Enemies with a deck play their planned sequence under the same chain rules as the player.
        this.runEnemyPlan(state, enemy, rng);
      } else {
        const intents: EnemyIntent[] = this.activeIntents(enemy);
        if (intents.length > 0) {
          const intent = intents[enemy.intentIndex % intents.length]!;
          enemy.intentIndex += 1;
          this.executeEnemyIntent(state, enemy, intent, rng);
        }
      }
      this.fireStatusEvent(state, enemy, 'OnTurnEnd', undefined, rng);
    }

    this.fireStatusEvent(state, state.player, 'OnTurnEnd', undefined, rng);
    state.phase = 'between';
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
    } else if (intent.type === 'ChainLimit') {
      // e.g. "Fissures lock the timeline: Chain Limit 3" — applies to the player's next turn.
      state.pendingRestrictions.push({
        type: 'ChainLimit',
        value: intent.value,
        label: intent.description,
        source: enemy.name,
        turn: state.turn + 1,
      });
      state.log.push({
        turn: state.turn,
        phase: 'enemy_intent',
        actorId: enemy.id,
        message: `${enemy.name}: Chain Limit ${intent.value} next turn.`,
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

  // ===================================================================
  // Chain rules shared by the player and enemies
  // ===================================================================

  /**
   * Whether `card` may be played next on `chain` (roles, Finisher ends the
   * sequence, closed chains, tag requirements). Same rules for both sides.
   */
  private checkGrammar(
    chain: SequenceChainState,
    card: CardDefinition,
    finisherEndsSequence: boolean
  ): { allowed: boolean; reason?: string; resetsChain: boolean } {
    const seq = card.sequence;
    const role = seq?.link ?? 'Linker';
    const isNonBreaking = Boolean(chain.pendingModifiers.makesNextCardNonBreaking);
    const canFollowFinisher = Boolean(
      seq?.canSpliceAfterAny || (seq as { canFollowFinisher?: boolean } | undefined)?.canFollowFinisher
    );
    if (chain.closedByFinisher && !canFollowFinisher && !isNonBreaking) {
      return {
        allowed: false,
        reason: chain.closedByName ? `${chain.closedByName} ended this sequence` : 'A Finisher already ended this sequence',
        resetsChain: false,
      };
    }
    if (!chain.active) {
      const canStart = seq?.canStartChain ?? role !== 'Finisher';
      if (!canStart && !isNonBreaking) {
        return { allowed: false, reason: `Card '${card.id}' (${role}) cannot start a sequence chain`, resetsChain: false };
      }
    } else {
      if (!chain.allowsNext && !seq?.canSpliceAfterAny && !isNonBreaking) {
        return { allowed: false, reason: 'Previous card closed the sequence chain', resetsChain: false };
      }
      if (seq?.canFollowTags && seq.canFollowTags.length > 0 && !isNonBreaking) {
        if (!seq.canFollowTags.some((t) => chain.lastCardTags.includes(t))) {
          return {
            allowed: false,
            reason: `Requires previous card to have one of tags: ${seq.canFollowTags.join(', ')}`,
            resetsChain: false,
          };
        }
      }
    }
    void finisherEndsSequence;
    return { allowed: true, resetsChain: role === 'Finisher' && !isNonBreaking };
  }

  /** Restrictions in force for a turn: enemy-wide, active boss phase, and one-turn effects. */
  public activeRestrictions(state: CombatState, forTurn = this.layoutTurn(state)): ActiveRestriction[] {
    const out: ActiveRestriction[] = [];
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0) continue;
      for (const r of enemy.definition.structural ?? []) out.push({ ...r, source: enemy.name });
      const phase = enemy.definition.phaseThresholds?.find((p) => p.phaseId === enemy.activePhaseId);
      for (const r of phase?.structural ?? []) out.push({ ...r, source: `${enemy.name} (${phase?.name ?? 'phase'})` });
    }
    for (const r of state.pendingRestrictions) {
      if (r.turn === forTurn) out.push({ type: r.type, value: r.value, tag: r.tag, label: r.label, source: r.source });
    }
    return out;
  }

  /** Reason a restriction blocks this player card, or null. */
  private restrictionBlocks(state: CombatState, inst: CombatCardInstance): string | null {
    for (const r of this.activeRestrictions(state, state.turn)) {
      if (r.type === 'BanTag' && r.tag && inst.card.tags.includes(r.tag)) {
        return `Sealed: ${r.tag} cards (${r.label ?? r.source})`;
      }
      if (r.type === 'NoExtraPlays' && inst.lastPlayedTurn === state.turn) {
        return `No repeats (${r.label ?? r.source})`;
      }
    }
    return null;
  }

  private cooldownTax(state: CombatState): number {
    return this.activeRestrictions(state, state.turn)
      .filter((r) => r.type === 'CooldownTax')
      .reduce((sum, r) => sum + (r.value ?? 0), 0);
  }

  /** The turn a slot layout describes: the current turn mid-turn, the next one between turns. */
  private layoutTurn(state: CombatState): number {
    return state.phase === 'inTurn' ? state.turn : state.turn + 1;
  }

  /** The player's slots for a turn: free, locked (Chain Limit) or holding a curse. */
  public slotLayout(state: CombatState, forTurn = this.layoutTurn(state)): SlotLayoutEntry[] {
    const limits = this.activeRestrictions(state, forTurn)
      .filter((r) => r.type === 'ChainLimit' && typeof r.value === 'number')
      .map((r) => ({ value: r.value!, label: r.label ?? `Chain Limit ${r.value} (${r.source})` }));
    const tightest = limits.sort((a, b) => a.value - b.value)[0];
    const layout: SlotLayoutEntry[] = [];
    for (let i = 0; i < state.config.playerSlots; i++) {
      const curse = state.curses.find((c) => c.slot === i);
      if (curse) {
        layout.push({
          kind: 'curse',
          curseId: curse.instanceId,
          cardId: curse.card.id,
          name: curse.card.name,
          movement: curse.movement,
          turnsLeft: curse.turnsLeft,
        });
      } else if (tightest && i >= tightest.value) {
        layout.push({ kind: 'locked', label: tightest.label });
      } else {
        layout.push({ kind: 'free' });
      }
    }
    return layout;
  }

  // ===================================================================
  // Curses in the player's slots
  // ===================================================================

  private curseEntrySlot(enter: 'first' | 'last' | 'middle' | number, slots: number): number {
    if (enter === 'first') return 0;
    if (enter === 'last') return slots - 1;
    if (enter === 'middle') return Math.floor((slots - 1) / 2);
    return Math.max(0, Math.min(slots - 1, Math.floor(enter) - 1));
  }

  /** Whether any curse could be placed on the player right now (limit + never every slot). */
  public canPlaceCurse(state: CombatState): boolean {
    const max = this.rules.curses?.max ?? 1;
    return state.curses.length < max && state.config.playerSlots - (state.curses.length + 1) >= 1;
  }

  /**
   * Puts a curse into the player's slots at the slot baked into the card.
   * Limits: at most `rules.curses.max` (default 1) at once, and never every slot.
   */
  public placeCurse(
    state: CombatState,
    cardId: string,
    sourceName: string
  ): { placed: boolean; slot?: number; reason?: string } {
    const card = this.enemyCardMap.get(cardId) ?? this.cardMap.get(cardId);
    const fizzle = (reason: string) => {
      state.log.push({ turn: state.turn, phase: 'curse', cardId, message: `${sourceName}'s ${card?.name ?? cardId} fizzled: ${reason}.` });
      return { placed: false, reason };
    };
    if (!card || !card.curse) return fizzle('not a curse card');
    const max = this.rules.curses?.max ?? 1;
    if (state.curses.length >= max) return fizzle(max === 1 ? 'you can only carry one curse at a time' : `curse limit (${max}) reached`);
    if (state.config.playerSlots - (state.curses.length + 1) < 1) return fizzle('a curse may never fill every slot');
    const slot = this.curseEntrySlot(card.curse.enter, state.config.playerSlots);
    if (state.curses.some((c) => c.slot === slot)) return fizzle('that slot is already cursed');
    state.curses.push({
      instanceId: `curse_${state.nextInstance++}_${card.id}`,
      card,
      slot,
      movement: card.curse.movement ?? 'static',
      turnsLeft: card.curse.duration ?? null,
      placedTurn: state.turn,
      sourceName,
    });
    state.log.push({
      turn: state.turn,
      phase: 'curse',
      cardId,
      message: `${sourceName} curses you: ${card.name} fills slot ${slot + 1}.`,
    });
    return { placed: true, slot };
  }

  /**
   * A curse resolves in its slot: it always plays (forced), its effects hit you,
   * and its own chain rules apply — unless the previous card made the next card
   * non-breaking, in which case the chain passes through it untouched.
   */
  private resolveCurse(state: CombatState, curse: SlotCurse, rng: SeedUtility): Omit<CurseStepResult, 'slot' | 'beforeStep'> {
    const card = curse.card;
    const seq = card.sequence;
    const logStart = state.log.length;
    const modifiers = { ...state.chain.pendingModifiers };
    state.chain.pendingModifiers = {};
    const nonBreaking = Boolean(modifiers.makesNextCardNonBreaking);
    const hpBefore = state.player.hp;

    for (const eff of this.effectsFor(card, state.config.executionMode)) {
      for (let r = 0; r < (eff.repeat ?? 1); r++) {
        if (eff.type === 'Damage' && eff.target === 'Self') {
          if (eff.ignoresBlock) {
            state.player.hp = Math.max(0, state.player.hp - eff.value);
          } else {
            const absorbed = Math.min(state.player.block, eff.value);
            state.player.block -= absorbed;
            state.player.hp = Math.max(0, state.player.hp - (eff.value - absorbed));
          }
        } else {
          this.resolveCardEffect(state, { ...eff, repeat: 1 }, 0, {}, 1, 1, 0, card.tags, rng);
        }
      }
    }

    if (state.config.executionMode === 'sequence' || state.config.executionMode === 'hybrid') {
      if (nonBreaking) {
        state.log.push({ turn: state.turn, phase: 'curse', cardId: card.id, message: `${card.name} passes through — your chain holds.` });
      } else {
        const role = seq?.link ?? 'Linker';
        state.chain.active = true;
        state.chain.stepsInChain += 1;
        if ((seq as { breaksFlow?: boolean } | undefined)?.breaksFlow) {
          state.chain.flowStreak = 0;
          state.chain.lastSide = null;
        }
        state.chain.lastCardTags = [...card.tags];
        state.chain.tagHistory.push(...card.tags);
        state.chain.allowsNext = seq?.allowsNextCard ?? role !== 'Finisher';
        const pending = seq?.nextCard ? this.normalizeNextCard(seq.nextCard) : {};
        if (role === 'Finisher') {
          state.chain = this.createFreshChain();
          state.chain.closedByFinisher = state.config.finisherEndsSequence;
          state.chain.closedByName = card.name;
        } else if ((seq as { breaksChain?: boolean } | undefined)?.breaksChain) {
          state.chain = this.createFreshChain();
        }
        state.chain.pendingModifiers = pending;
      }
    }

    const damage = Math.max(0, hpBefore - state.player.hp);
    state.log.push({
      turn: state.turn,
      phase: 'curse',
      cardId: card.id,
      message: `${card.name} (slot ${curse.slot + 1})${damage ? ` hurts you for ${damage}` : ' takes hold'}.`,
    });
    this.checkBattleEnd(state);
    return {
      cardId: card.id,
      cardName: card.name,
      damage,
      nonBreaking,
      messages: state.log.slice(logStart).map((l) => l.message),
      after: this.snapshot(state),
    };
  }

  /** End of turn: moving curses step one slot along (and leave after the last); timed curses fade. */
  private ageCurses(state: CombatState): void {
    for (const curse of [...state.curses]) {
      if (curse.placedTurn >= state.turn) continue; // placed this turn — active from next turn
      let gone: string | null = null;
      if (curse.movement === 'advance') {
        curse.slot += 1;
        if (curse.slot >= state.config.playerSlots) gone = 'moves past your last slot and leaves';
      } else if (curse.turnsLeft !== null) {
        curse.turnsLeft -= 1;
        if (curse.turnsLeft <= 0) gone = 'fades';
      }
      if (gone) {
        state.curses = state.curses.filter((c) => c !== curse);
        state.log.push({ turn: state.turn, phase: 'curse', cardId: curse.card.id, message: `${curse.card.name} ${gone}.` });
      }
    }
  }

  /** Cleanse: removes the owner's debuffs, and for the player every curse in their slots. */
  private cleanse(state: CombatState, actor: CombatActorState): void {
    this.removeDebuffs(actor);
    if (actor === state.player && state.curses.length > 0) {
      const names = state.curses.map((c) => c.card.name).join(', ');
      state.curses = [];
      state.log.push({ turn: state.turn, phase: 'curse', message: `Cleansed: ${names} removed from your slots.` });
    }
  }

  private removeDebuffs(actor: CombatActorState): void {
    for (const statusId of Object.keys(actor.statuses)) {
      if (this.statusMap.get(statusId)?.isDebuff) delete actor.statuses[statusId];
    }
  }

  // ===================================================================
  // Enemy decks: planning, telegraph, disruption, playing
  // ===================================================================

  /** Picks this turn's sequence for an enemy (authored patterns, seeded) and telegraphs it. */
  private planEnemyTurn(state: CombatState, enemy: CombatEnemyState, rng: SeedUtility): EnemyPlan {
    const def = enemy.definition;
    const ready = (inst: CombatCardInstance) => !inst.consumed && inst.cooldownRemaining <= 0;
    /** Assigns a ready instance to each card id, or null if the deck can't cover it. */
    const allocate = (cardIds: string[]): CombatCardInstance[] | null => {
      const used = new Set<string>();
      const out: CombatCardInstance[] = [];
      for (const id of cardIds) {
        const inst = enemy.cards.find((c) => c.card.id === id && ready(c) && !used.has(c.instanceId));
        if (!inst) return null;
        used.add(inst.instanceId);
        out.push(inst);
      }
      return out;
    };
    const followsRules = (cards: CardDefinition[]) => this.sequenceFollowsRules(cards, state.config.finisherEndsSequence);

    const pattern = chooseEnemyPattern({
      patterns: def.patterns ?? [],
      slots: enemy.slots,
      hpPercent: (enemy.hp / enemy.maxHp) * 100,
      turn: state.turn,
      opponentCursed: state.curses.length > 0,
      canCurse: this.canPlaceCurse(state),
      fits: (p) => {
        const insts = allocate(p.cards);
        return insts !== null && followsRules(insts.map((i) => i.card));
      },
      random: () => rng.nextFloat(),
    });

    let insts: CombatCardInstance[] = pattern ? allocate(pattern.cards) ?? [] : [];
    if (!pattern) {
      // Fallback: the strongest ready card that can start a chain.
      const best = enemy.cards
        .filter((c) => ready(c) && !c.card.curse && (c.card.sequence?.canStartChain ?? (c.card.sequence?.link ?? 'Linker') !== 'Finisher'))
        .sort((a, b) => this.enemyCardValue(b.card) - this.enemyCardValue(a.card))[0];
      insts = best ? [best] : [];
    }
    const hidden = telegraphHidden(def.telegraph ?? 'full', insts.map((i) => Boolean(i.card.conceals)));
    return {
      patternId: pattern?.id ?? null,
      steps: insts.map((inst, i) => ({
        instanceId: inst.instanceId,
        cardId: inst.card.id,
        cardName: inst.card.name,
        hidden: hidden[i] ?? false,
        broken: false,
        played: false,
      })),
    };
  }

  /** Dry-run of the chain rules over a card list (used to validate enemy patterns). */
  public sequenceFollowsRules(cards: CardDefinition[], finisherEndsSequence = true): boolean {
    let chain = this.createFreshChain();
    for (const card of cards) {
      const check = this.checkGrammar(chain, card, finisherEndsSequence);
      if (!check.allowed) return false;
      chain = this.advanceChain(chain, card, check.resetsChain, finisherEndsSequence);
    }
    return true;
  }

  /** Chain state after `card` is played (no Flow/combos — used for enemies and dry-runs). */
  private advanceChain(
    chain: SequenceChainState,
    card: CardDefinition,
    resetsChain: boolean,
    finisherEndsSequence: boolean
  ): SequenceChainState {
    const seq = card.sequence;
    const nonBreaking = Boolean(chain.pendingModifiers.makesNextCardNonBreaking);
    const next: SequenceChainState = {
      ...chain,
      active: !resetsChain,
      stepsInChain: chain.stepsInChain + 1,
      lastCardTags: [...card.tags],
      tagHistory: [...chain.tagHistory, ...card.tags],
      allowsNext: nonBreaking ? true : (seq?.allowsNextCard ?? seq?.link !== 'Finisher'),
      closedByFinisher: false,
      pendingModifiers: seq?.nextCard ? this.normalizeNextCard(seq.nextCard) : {},
    };
    if (resetsChain) {
      const fresh = this.createFreshChain();
      fresh.closedByFinisher = finisherEndsSequence;
      fresh.closedByName = card.name;
      return fresh;
    }
    if ((seq as { breaksChain?: boolean } | undefined)?.breaksChain && !nonBreaking) {
      const fresh = this.createFreshChain();
      fresh.pendingModifiers = next.pendingModifiers;
      return fresh;
    }
    return next;
  }

  /**
   * The player disrupted an enemy: break the last `count` unplayed cards of its
   * planned chain (Infinity = the whole remaining chain, e.g. Stagger).
   */
  private disruptPlan(state: CombatState, enemy: CombatEnemyState, count: number, by: string): void {
    if (!enemy.plan || count <= 0) return;
    const open = enemy.plan.steps.filter((s) => !s.broken && !s.played);
    const toBreak = open.slice(Math.max(0, open.length - count));
    for (const step of toBreak) {
      step.broken = true;
      step.brokenBy = by;
    }
    if (toBreak.length) {
      state.log.push({
        turn: state.turn,
        phase: 'enemy_intent',
        actorId: enemy.id,
        message: `${by}! ${enemy.name} loses ${toBreak.map((s) => s.cardName).join(', ')} from its sequence.`,
      });
    }
  }

  /** Enemy phase for an enemy with a deck: plays what is left of its plan, stopping at the first break. */
  private runEnemyPlan(state: CombatState, enemy: CombatEnemyState, rng: SeedUtility): void {
    const enemyIndex = state.enemies.indexOf(enemy);
    enemy.chain = this.createFreshChain();
    const plan = enemy.plan;
    if (!plan || plan.steps.length === 0) {
      state.log.push({ turn: state.turn, phase: 'enemy_intent', actorId: enemy.id, message: `${enemy.name} waits.` });
      return;
    }
    let stopped: string | null = null;
    for (const step of plan.steps) {
      const logStart = state.log.length;
      const base = {
        enemyIndex,
        enemyName: enemy.name,
        cardId: step.cardId,
        cardName: step.cardName,
        damage: 0,
        block: 0,
      };
      const skip = (reason: string) => {
        state.turnEnemyPlays?.push({
          ...base,
          played: false,
          reason,
          messages: state.log.slice(logStart).map((l) => l.message),
          after: this.snapshot(state),
        });
      };
      if (state.finished || enemy.hp <= 0) break;
      if (stopped) { skip(stopped); continue; }
      if (step.broken) {
        stopped = `${step.brokenBy ?? 'Broken'}`;
        state.log.push({ turn: state.turn, phase: 'enemy_intent', actorId: enemy.id, message: `${enemy.name}'s ${step.cardName} was broken (${stopped}).` });
        skip(stopped);
        continue;
      }
      const inst = enemy.cards.find((c) => c.instanceId === step.instanceId);
      const problem = !inst
        ? 'Card missing'
        : inst.consumed
          ? 'Card consumed'
          : inst.cooldownRemaining > 0
            ? `On cooldown (${inst.cooldownRemaining})`
            : null;
      const grammar = inst ? this.checkGrammar(enemy.chain, inst.card, state.config.finisherEndsSequence) : null;
      if (problem || !grammar || !grammar.allowed) {
        stopped = problem ?? grammar?.reason ?? 'Not allowed';
        state.log.push({ turn: state.turn, phase: 'enemy_intent', actorId: enemy.id, message: `${enemy.name}'s sequence breaks at ${step.cardName}: ${stopped}.` });
        skip(stopped);
        continue;
      }
      const res = this.playEnemyCard(state, enemy, inst!, grammar.resetsChain, rng);
      step.played = true;
      state.turnEnemyPlays?.push({
        ...base,
        played: true,
        damage: res.damage,
        block: res.block,
        ...(res.curse ? { curse: res.curse } : {}),
        messages: state.log.slice(logStart).map((l) => l.message),
        after: this.snapshot(state),
      });
    }
  }

  /** Targets on enemy cards are relative to the enemy: "enemies" = the player, Self/allies = enemies. */
  private playEnemyCard(
    state: CombatState,
    enemy: CombatEnemyState,
    inst: CombatCardInstance,
    resetsChain: boolean,
    rng: SeedUtility
  ): { damage: number; block: number; curse?: { cardId: string; placed: boolean; slot?: number; reason?: string } } {
    const card = inst.card;
    const seq = card.sequence;
    const modifiers = { ...enemy.chain.pendingModifiers };
    enemy.chain.pendingModifiers = {};
    let damage = 0;
    let block = 0;
    let curse: { cardId: string; placed: boolean; slot?: number; reason?: string } | undefined;
    const allies = () => state.enemies.filter((e) => e.hp > 0);
    const selfTargets = (target: string): CombatEnemyState[] =>
      target === 'AllAllies' ? allies() : target === 'Ally' ? [allies().sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0] ?? enemy] : [enemy];
    const hitsOpponent = (target: string) => target === 'SingleEnemy' || target === 'AllEnemies' || target === 'RandomEnemy' || target === 'Opponent';

    for (let rep = 0; rep < (modifiers.repeatCount ?? 1); rep++) {
      for (const eff of this.effectsFor(card, state.config.executionMode)) {
        for (let r = 0; r < (eff.repeat ?? 1); r++) {
          if (eff.type === 'Damage' && hitsOpponent(eff.target)) {
            const raw = Math.round((eff.value + (modifiers.damageAdd ?? 0)) * (modifiers.damageMult ?? 1));
            if (eff.ignoresBlock) {
              state.player.hp = Math.max(0, state.player.hp - raw);
              damage += raw;
            } else {
              damage += this.applyDamage(state, enemy, state.player, raw, card.tags, rng);
            }
          } else if (eff.type === 'Block') {
            for (const t of selfTargets(eff.target)) {
              const amount = eff.value + (modifiers.blockAdd ?? 0);
              t.block += amount;
              if (t === enemy) block += amount;
            }
          } else if (eff.type === 'Heal') {
            for (const t of selfTargets(eff.target)) t.hp = Math.min(t.maxHp, t.hp + eff.value);
          } else if (eff.type === 'AddCard' && eff.cardId) {
            if ((eff.to ?? 'opponent') === 'opponent') {
              curse = { cardId: eff.cardId, ...this.placeCurse(state, eff.cardId, enemy.name) };
            } else {
              const gen = this.enemyCardMap.get(eff.cardId);
              if (gen) {
                enemy.cards.push({
                  instanceId: `gen_${state.nextInstance++}_${gen.id}`,
                  card: { ...gen, consumeOnPlay: true },
                  handSide: 'enemy',
                  upgraded: false,
                  cooldownRemaining: 0,
                  playsThisBattle: 0,
                  consumed: false,
                });
                state.log.push({ turn: state.turn, phase: 'enemy_intent', actorId: enemy.id, message: `${enemy.name} gains a one-off: ${gen.name}.` });
              }
            }
          } else if (eff.type === 'Cleanse') {
            for (const t of selfTargets(eff.target)) this.removeDebuffs(t);
          } else {
            const statusKey = eff.statusId ?? eff.type.toLowerCase();
            if (this.statusMap.has(statusKey)) {
              const targets: CombatActorState[] = hitsOpponent(eff.target) ? [state.player] : selfTargets(eff.target);
              for (const t of targets) this.addStatus(t, statusKey, eff.value);
            }
          }
        }
      }
    }

    enemy.chain = this.advanceChain(enemy.chain, card, resetsChain, state.config.finisherEndsSequence);

    inst.playsThisBattle += 1;
    inst.lastPlayedTurn = state.turn;
    if (card.consumeOnPlay || (state.config.consumeOneOffs && this.isOneOffCard(card))) {
      if (!modifiers.preventConsume) inst.consumed = true;
    }
    const cooldownDelta = (modifiers as { cooldownDelta?: number }).cooldownDelta ?? 0;
    inst.cooldownRemaining =
      modifiers.overrideCooldown !== undefined
        ? modifiers.overrideCooldown
        : Math.max(0, (seq?.cooldown ?? this.rules.defaultItemCooldown) + cooldownDelta);

    const bits = [damage ? `${damage} dmg` : '', block ? `${block} block` : ''].filter(Boolean).join(', ');
    state.log.push({
      turn: state.turn,
      phase: 'enemy_intent',
      actorId: enemy.id,
      cardId: card.id,
      damageDealt: damage,
      blockGained: block,
      message: `${enemy.name} played ${card.name}${bits ? ` (${bits})` : ''}.`,
    });
    this.checkBattleEnd(state);
    return { damage, block, ...(curse ? { curse } : {}) };
  }

  private enemyCardValue(card: CardDefinition): number {
    return this.effectsFor(card).reduce((v, e) => v + (e.type === 'Damage' ? e.value * (e.repeat ?? 1) : e.type === 'Block' ? e.value * 0.7 : 1), 0);
  }

  /**
   * Describes a card's sequence grammar using the same defaults as
   * validateCardPlay()/playCard(): missing link = Linker, Finishers cannot
   * start a chain and close it, cooldown falls back to the rules default.
   *
   * Note: 'before: prohibit' for Openers is the design intent ("starts a
   * sequence"); validateCardPlay() does not currently block an Opener mid-chain.
   */
  public isOneOffCard(card: CardDefinition): boolean {
    const kind = (card.sequence as { kind?: string } | undefined)?.kind;
    return kind === 'oneOff' || card.cardLifecycle === 'OneOff';
  }

  /**
   * Card data uses a few aliases for next-card modifiers; map them onto the
   * engine's names. `setCooldown` (e.g. Temporal Step) == `overrideCooldown`,
   * `ignoreLinkRules` (e.g. Knot of Fate) == `makesNextCardNonBreaking`.
   * `cooldownDelta` (e.g. Hourglass Sand) is kept and applied in playCard().
   */
  private normalizeNextCard(next: NextCardModifiers): NextCardModifiers {
    const out = { ...next } as NextCardModifiers & { setCooldown?: number; ignoreLinkRules?: boolean };
    if (out.overrideCooldown === undefined && typeof out.setCooldown === 'number') {
      out.overrideCooldown = out.setCooldown;
    }
    // `ignoreLinkRules` (e.g. Knot of Fate) == `makesNextCardNonBreaking`.
    if (out.ignoreLinkRules && out.makesNextCardNonBreaking === undefined) {
      out.makesNextCardNonBreaking = true;
    }
    return out;
  }

  public describeSequenceGrammar(card: CardDefinition): CardSequenceGrammar {
    const seq = card.sequence;
    const extra = (seq ?? {}) as { kind?: string; canFollowFinisher?: boolean };
    const role = seq?.link ?? 'Linker';
    const breaksSequence = Boolean(seq?.canSpliceAfterAny || extra.canFollowFinisher);
    const allowsNext = seq?.allowsNextCard ?? role !== 'Finisher';
    return {
      role,
      before: breaksSequence ? 'double' : role === 'Opener' ? 'prohibit' : 'caret',
      after: allowsNext ? 'caret' : 'prohibit',
      modifiesNext: Boolean(seq?.nextCard && Object.keys(seq.nextCard).length > 0),
      cooldown: seq?.cooldown ?? this.rules.defaultItemCooldown,
      canStartChain: seq?.canStartChain ?? role !== 'Finisher',
      followTags: seq?.canFollowTags ?? [],
      oneOff: this.isOneOffCard(card),
    };
  }

  /** Intent the enemy will use on its next action (respects boss phase overrides). */
  public peekEnemyIntent(enemy: CombatEnemyState): EnemyIntent | null {
    const intents = this.activeIntents(enemy);
    if (intents.length === 0) return null;
    return intents[enemy.intentIndex % intents.length] ?? null;
  }

  private activeIntents(enemy: CombatEnemyState): EnemyIntent[] {
    const activePhase = enemy.definition.phaseThresholds?.find(
      (p) => p.phaseId === enemy.activePhaseId
    );
    return activePhase?.intentOverride && activePhase.intentOverride.length > 0
      ? activePhase.intentOverride
      : enemy.definition.intents;
  }

  /** Lightweight, JSON-safe view of the battle for UIs. */
  public snapshot(state: CombatState): BattleSnapshot {
    const cooldowns: Record<string, number> = {};
    for (const inst of state.allCards) {
      const key = `${inst.handSide}:${inst.card.id}`;
      const cd = inst.consumed ? -1 : inst.cooldownRemaining;
      // If the same card exists twice on a side, report the most available copy.
      cooldowns[key] = key in cooldowns ? Math.min(cooldowns[key]!, cd) : cd;
    }
    return {
      turn: state.turn,
      player: {
        id: state.player.id,
        name: state.player.name,
        hp: state.player.hp,
        maxHp: state.player.maxHp,
        block: state.player.block,
        statuses: { ...state.player.statuses },
      },
      enemies: state.enemies.map((e) => ({
        id: e.id,
        definitionId: e.definition.id,
        name: e.name,
        hp: e.hp,
        maxHp: e.maxHp,
        block: e.block,
        statuses: { ...e.statuses },
        stagger: e.stagger,
        staggerThreshold: e.staggerThreshold,
        staggered: e.staggeredThisTurn,
        nextIntent: e.hp > 0 && e.cards.length === 0 ? this.peekEnemyIntent(e) : null,
        level: e.level,
        slots: e.slots,
        plan: e.plan ? e.plan.steps.map((st) => ({ ...st })) : null,
      })),
      finished: state.finished,
      victory: state.victory,
      cooldowns,
      slots: state.config.playerSlots,
      slotLayout: this.slotLayout(state),
      curses: state.curses.map((c) => ({
        slot: c.slot,
        cardId: c.card.id,
        name: c.card.name,
        movement: c.movement,
        turnsLeft: c.turnsLeft,
      })),
      restrictions: this.activeRestrictions(state),
    };
  }

  /**
   * Plays player-authored steps on an already-started turn (see runPlayerSequence).
   * Returns the player step results only; curse resolutions are in runPlayerSequence().
   */
  public runSequenceSteps(
    state: CombatState,
    rng: SeedUtility,
    steps: SequenceStepRequest[],
    opts: { stopOnBreak?: boolean } = {}
  ): SequenceStepResult[] {
    return this.runPlayerSequence(state, rng, steps, opts).steps;
  }

  /**
   * Resolves the player's slots in order. Curses resolve where they sit (and
   * always resolve); the player's cards fill the free slots left to right; cards
   * beyond the free slots have nowhere to go and break the sequence.
   * With `stopOnBreak` (default), the first card that can't be played breaks
   * the sequence: it is marked `broken` and every later card is skipped with
   * `afterBreak`. Without it, illegal cards are skipped and the rest continue.
   */
  public runPlayerSequence(
    state: CombatState,
    rng: SeedUtility,
    steps: SequenceStepRequest[],
    opts: { stopOnBreak?: boolean } = {}
  ): { steps: SequenceStepResult[]; curses: CurseStepResult[] } {
    const stopOnBreak = opts.stopOnBreak ?? true;
    const results: SequenceStepResult[] = [];
    const curseResults: CurseStepResult[] = [];
    let breakAt: number | null = null;
    const layout = this.slotLayout(state, state.turn);

    const playStep = (index: number, slot: number | undefined) => {
      const step = steps[index]!;
      const card = this.cardMap.get(step.cardId);
      const base = {
        index,
        cardId: step.cardId,
        cardName: card?.name ?? step.cardId,
        side: step.side,
        damage: 0,
        block: 0,
        flowBonus: false,
        flowStreak: state.chain.flowStreak,
        chainEnded: false,
        consumed: false,
        combos: [] as string[],
        messages: [] as string[],
        ...(slot !== undefined ? { slot } : {}),
      };

      if (state.finished) {
        results.push({ ...base, played: false, reason: 'Battle already over', after: this.snapshot(state) });
        return;
      }
      if (breakAt !== null) {
        results.push({
          ...base,
          played: false,
          afterBreak: true,
          reason: `Sequence broken at step ${breakAt + 1}`,
          after: this.snapshot(state),
        });
        return;
      }
      const broke = (reason: string | undefined) => {
        if (stopOnBreak) breakAt = index;
        results.push({ ...base, played: false, ...(stopOnBreak ? { broken: true } : {}), reason, after: this.snapshot(state) });
      };
      if (slot === undefined) {
        broke('No free slot');
        return;
      }

      const candidates = state.allCards.filter(
        (c) => c.card.id === step.cardId && c.handSide === step.side
      );
      const pick =
        candidates.length === 0
          ? null
          : (candidates
              .map((inst) => ({ inst, val: this.validateCardPlay(state, inst) }))
              .find((x) => x.val.allowed) ?? {
              inst: candidates[0]!,
              val: this.validateCardPlay(state, candidates[0]!),
            });

      if (!pick || !pick.val.allowed) {
        broke(pick ? pick.val.reason : `Card not in loadout (${step.side} hand)`);
        return;
      }

      const logStart = state.log.length;
      this.playCard(state, pick.inst.instanceId, rng, step.targetIndex ?? 0);
      const newLogs = state.log.slice(logStart);
      const playLog = newLogs.find((l) => l.phase === 'player_play');

      results.push({
        ...base,
        played: true,
        damage: playLog?.damageDealt ?? 0,
        block: playLog?.blockGained ?? 0,
        flowBonus: pick.val.triggersFlowBonus,
        flowStreak: pick.val.nextFlowStreak,
        chainEnded: pick.val.resetsChain,
        consumed: pick.inst.consumed,
        combos: newLogs.filter((l) => l.phase === 'combo').map((l) => l.message),
        messages: newLogs.map((l) => l.message),
        after: this.snapshot(state),
      });
    };

    let next = 0;
    layout.forEach((entry, slot) => {
      if (entry.kind === 'curse') {
        const curse = state.curses.find((c) => c.instanceId === entry.curseId);
        if (curse && !state.finished) {
          curseResults.push({ slot, beforeStep: next, ...this.resolveCurse(state, curse, rng) });
        }
      } else if (entry.kind === 'free' && next < steps.length) {
        playStep(next, slot);
        next += 1;
      }
    });
    // Anything left over had no free slot.
    for (; next < steps.length; next++) playStep(next, undefined);

    return { steps: results, curses: curseResults };
  }

  /**
   * Executes one full turn from a player-authored sequence: starts the turn,
   * plays the steps (see runSequenceSteps), then resolves the enemy phase.
   */
  public executeSequenceTurn(
    state: CombatState,
    rng: SeedUtility,
    steps: SequenceStepRequest[],
    opts: { stopOnBreak?: boolean } = {}
  ): SequenceTurnResult {
    const startLog = state.log.length;
    this.startTurn(state, rng);
    const turn = state.turn;
    const turnStart = {
      messages: state.log.slice(startLog).map((l) => l.message),
      after: this.snapshot(state),
    };

    const played = this.runPlayerSequence(state, rng, steps, opts);

    const enemyLogStart = state.log.length;
    state.turnEnemyPlays = [];
    if (!state.finished) {
      this.endTurn(state, rng);
    }

    return {
      turn,
      turnStart,
      steps: played.steps,
      curses: played.curses,
      enemyPhase: {
        messages: state.log.slice(enemyLogStart).map((l) => l.message),
        plays: state.turnEnemyPlays ?? [],
        after: this.snapshot(state),
      },
      finished: state.finished,
      victory: state.victory,
    };
  }

  /**
   * Dry-runs a planned turn WITHOUT the enemy phase: which steps would play,
   * where the sequence breaks, and which cards could still be added after it.
   * Mutates `state` — pass a throwaway battle.
   */
  public previewSequence(
    state: CombatState,
    rng: SeedUtility,
    steps: SequenceStepRequest[]
  ): {
    steps: SequenceStepResult[];
    curses: CurseStepResult[];
    availability: Record<string, CardAvailability>;
    slotLayout: SlotLayoutEntry[];
    enemyPlans: Array<EnemyPlanStep[] | null>;
  } {
    this.startTurn(state, rng);
    const layout = this.slotLayout(state, state.turn);
    const played = this.runPlayerSequence(state, rng, steps, { stopOnBreak: true });
    return {
      steps: played.steps,
      curses: played.curses,
      availability: this.cardAvailability(state),
      slotLayout: layout,
      // Enemy plans after the planned track (disruptions from Push/Displace/Stagger included).
      enemyPlans: state.enemies.map((e) => (e.plan ? e.plan.steps.map((st) => ({ ...st })) : null)),
    };
  }

  /**
   * Whether each card (keyed `${side}:${cardId}`) could be played next from the
   * current mid-turn state, considering only cooldown/consumption — not chain
   * grammar. A pending "next card has no cooldown" modifier (e.g. Temporal Step)
   * makes cooling cards playable again.
   */
  public cardAvailability(state: CombatState): Record<string, CardAvailability> {
    const cooldownBroken = state.chain.pendingModifiers.overrideCooldown !== undefined;
    const rank = { ready: 0, cooling: 1, used: 2 } as const;
    const out: Record<string, CardAvailability> = {};
    for (const inst of state.allCards) {
      const key = `${inst.handSide}:${inst.card.id}`;
      let next: CardAvailability;
      if (inst.consumed || inst.playsThisBattle >= this.rules.maxPlaysPerCard) {
        next = { status: 'used', cooldown: 0 };
      } else if (inst.cooldownRemaining > 0 && !cooldownBroken) {
        next = { status: 'cooling', cooldown: inst.cooldownRemaining };
      } else {
        next = { status: 'ready', cooldown: 0, cooldownBroken: inst.cooldownRemaining > 0 };
      }
      const prev = out[key];
      if (!prev || rank[next.status] < rank[prev.status]) out[key] = next;
    }
    return out;
  }

  /**
   * Runs a full automated battle using a greedy Flow-aware policy.
   */
  public autoPlayBattle(
    state: CombatState,
    rng: SeedUtility,
    opts: { timeline?: boolean } = {}
  ): CombatSummary {
    const timeline: AutoPlayTurn[] = [];
    while (!state.finished) {
      this.startTurn(state, rng);
      if (state.finished) break;
      const turnRec: AutoPlayTurn | null = opts.timeline
        ? { turn: state.turn, plays: [], enemyActions: [], curses: [], enemyPlays: [], after: this.snapshot(state) }
        : null;

      // Walk the slots like a player would: curses resolve where they sit, cards go in free slots.
      const layout = this.slotLayout(state, state.turn);
      const curseResults: CurseStepResult[] = [];
      let cursor = 0;
      let playsThisTurn = 0;
      const resolveCursesUpTo = (limit: number) => {
        for (; cursor < limit; cursor++) {
          const entry = layout[cursor];
          if (entry?.kind !== 'curse' || state.finished) continue;
          const curse = state.curses.find((c) => c.instanceId === entry.curseId);
          if (curse) curseResults.push({ slot: cursor, beforeStep: playsThisTurn, ...this.resolveCurse(state, curse, rng) });
        }
      };

      let safetySteps = 0;
      while (!state.finished && safetySteps < this.rules.maxStepsPerSequence) {
        safetySteps += 1;
        let freeSlot = -1;
        for (let i = cursor; i < layout.length; i++) {
          if (layout[i]!.kind === 'free') {
            freeSlot = i;
            break;
          }
        }
        if (freeSlot < 0) break;
        resolveCursesUpTo(freeSlot);
        if (state.finished) break;
        const candidates = (state.config.deckMode === 'all_available' ? state.allCards : state.hand)
          .map((inst) => ({ inst, val: this.validateCardPlay(state, inst) }))
          .filter((x) => x.val.allowed);

        // Only consider cards that actually do something (no burning one-offs for nothing).
        const useful = candidates
          .map((c) => ({ ...c, value: this.cardValue(state, c.inst), score: this.scoreCandidate(state, c.inst, c.val) }))
          .filter((c) => c.value > 0);
        if (useful.length === 0) break;

        // When a Finisher ends the sequence, play everything else first and finish last.
        let pool = useful;
        if (state.config.finisherEndsSequence) {
          const keepsGoing = useful.filter((c) => !c.val.resetsChain);
          if (keepsGoing.length > 0) pool = keepsGoing;
        }
        // Score candidates: prefer alternating Flow bonus, combos, and damage
        pool.sort((a, b) => b.score - a.score);

        const best = pool[0]!;
        const logStart = state.log.length;
        this.playCard(state, best.inst.instanceId, rng, 0);
        cursor = freeSlot + 1;
        playsThisTurn += 1;
        if (turnRec) {
          const newLogs = state.log.slice(logStart);
          const playLog = newLogs.find((l) => l.phase === 'player_play');
          turnRec.plays.push({
            cardId: best.inst.card.id,
            cardName: best.inst.card.name,
            side: best.inst.handSide,
            damage: playLog?.damageDealt ?? 0,
            block: playLog?.blockGained ?? 0,
            flowBonus: best.val.triggersFlowBonus,
            flowStreak: best.val.nextFlowStreak,
            chainEnded: best.val.resetsChain,
            consumed: best.inst.consumed,
            combos: newLogs.filter((l) => l.phase === 'combo').map((l) => l.message),
          });
        }
      }

      if (safetySteps >= this.rules.maxStepsPerSequence) {
        state.infiniteLoopDetected = true;
      }
      // Curses in slots after the last card still resolve.
      resolveCursesUpTo(layout.length);

      const enemyLogStart = state.log.length;
      state.turnEnemyPlays = [];
      if (!state.finished) {
        this.endTurn(state, rng);
      }
      if (turnRec) {
        turnRec.enemyActions = state.log
          .slice(enemyLogStart)
          .filter((l) => l.phase === 'enemy_intent' || l.phase === 'phase_shift' || l.phase === 'curse')
          .map((l) => l.message);
        turnRec.curses = curseResults;
        turnRec.enemyPlays = state.turnEnemyPlays ?? [];
        turnRec.after = this.snapshot(state);
        timeline.push(turnRec);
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
      ...(opts.timeline ? { timeline } : {}),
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
    return score + this.cardValue(state, inst);
  }

  /** What a card is worth on its own (effects + next-card boosts), ignoring chain bonuses. */
  private cardValue(state: CombatState, inst: CombatCardInstance): number {
    let value = 0;
    for (const eff of this.effectsFor(inst.card, state.config.executionMode)) {
      if (eff.type === 'Damage') value += eff.value * (eff.repeat ?? 1);
      if (eff.type === 'Block') value += eff.value * 0.7;
      if (eff.type === 'Draw') value += eff.value * 5;
      if (eff.type === 'Heal') value += Math.min(eff.value, state.player.maxHp - state.player.hp) * 0.8;
      if (eff.type === 'StaggerDamage' || eff.type === 'Push' || eff.type === 'Displace') value += eff.value;
      if (eff.type === 'Cleanse' && state.curses.length > 0) value += 12;
      if (eff.type === 'ApplyStatus' || this.statusMap.has(eff.statusId ?? eff.type.toLowerCase())) value += eff.value * 1.5;
    }
    const next = inst.card.sequence?.nextCard as (NextCardModifiers & { setCooldown?: number }) | undefined;
    if (next) {
      value += next.damageAdd ?? 0;
      if (next.damageMult) value += (next.damageMult - 1) * 8;
      if (next.repeatCount) value += 6;
      if (next.overrideCooldown !== undefined || next.setCooldown !== undefined) value += 4;
    }
    return value;
  }
}
