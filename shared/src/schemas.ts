/**
 * Complete TypeScript interfaces matching all 12 BaseCampaign JSON schemas,
 * Hybrid Combat (Sequence + Energy), PuppetRig2D, and Narrative/ChronicleState.
 */

export type DataOrigin = 'master' | 'playground';
export type DataScope = 'master' | 'merged';

export type ExecutionMode = 'sequence' | 'energy' | 'hybrid';
export type DeckMode = 'all_available' | 'shuffled';
export type CardLifecycle = 'Persistent' | 'OneOff';

export type SequenceLinkRole = 'Opener' | 'Linker' | 'Finisher' | 'OneOff';

export type TargetScope =
  | 'Self'
  | 'SingleEnemy'
  | 'AllEnemies'
  | 'RandomEnemy'
  | 'Owner'
  | 'Attacker';

export type CardCategory = 'ItemCard' | 'UtilityCard' | 'BasicCard' | 'CurseCard';

export interface Vec2 {
  x: number;
  y: number;
}

export interface StartingSeedRules {
  allowCustomSeed: boolean;
  defaultSeedPrefix: string;
  startingCorruption: number;
  maxCorruption: number;
  activeBiomeCount: number;
  combatSlotCount: number;
  maxHandSlots: number;
  startingItemIds: string[];
  startingUtilityCardIds: string[];
  sequenceSlots?: number;
}

export interface CampaignManifest {
  campaignId: string;
  title: string;
  author: string;
  version: string;
  description: string;
  executionMode: ExecutionMode;
  deckMode?: DeckMode;
  energyPerTurn?: number;
  actionCommandsEnabled: boolean;
  startingSeedRules: StartingSeedRules;
}

export interface EpochDefinition {
  id: string;
  order: number;
  name: string;
  description: string;
  bossFactionId: string;
  cataclysmModifierId: string;
}

export interface BiomeDefinition {
  id: string;
  name: string;
  themeColorHex: string;
  tags: string[];
  landmarkIds: string[];
}

export interface LandmarkTransformation {
  id: string;
  origin?: DataOrigin;
  landmarkId: string;
  fromState: string;
  toState: string;
  triggerEpochId: string;
  targetEpochId: string;
  requiredActionTag: string;
  description: string;
}

export interface EpochsFile {
  epochs: EpochDefinition[];
  biomes: BiomeDefinition[];
  landmarkTransformations: LandmarkTransformation[];
}

export interface NextCardModifiers {
  damageAdd?: number;
  damageMult?: number;
  blockAdd?: number;
  makesNextCardNonBreaking?: boolean;
  preventConsume?: boolean;
  overrideCooldown?: number;
  repeatCount?: number;
}

export interface ActionCommandOutcome {
  damageMult?: number;
  blockMult?: number;
  statusAdd?: number;
}

export interface ActionCommandTiming {
  type: 'press' | 'stomp' | 'hold' | 'mash' | string;
  hits?: number;
  duration: number;
  window: [number, number];
  onSuccess: ActionCommandOutcome;
}

export interface CardEffect {
  type: string;
  value: number;
  target: TargetScope | string;
  repeat?: number;
  statusId?: string;
  ignoresBlock?: boolean;
  cardId?: string;
  to?: 'self' | 'opponent';
}

export interface CurseConfig {
  enter: 'first' | 'last' | 'middle' | number;
  movement?: 'static' | 'advance';
  duration?: number | null;
}

export interface SequenceCardConfig {
  link: SequenceLinkRole;
  cooldown: number;
  canStartChain?: boolean;
  canFollowTags?: string[];
  allowsNextCard?: boolean;
  canSpliceAfterAny?: boolean;
  nextCard?: NextCardModifiers;
  upgradedEffects?: CardEffect[];
  timing?: ActionCommandTiming;
}

export interface CardDefinition {
  id: string;
  origin?: DataOrigin;
  name: string;
  cost: number;
  energyCost?: number;
  cooldownTurns?: number;
  cardLifecycle?: CardLifecycle;
  targetType?: TargetScope | string;
  category: CardCategory | string;
  tags: string[];
  effects: CardEffect[];
  xpToUpgrade: number;
  upgradedEffects?: CardEffect[];
  sequence?: SequenceCardConfig;
  consumeOnPlay?: boolean;
  curse?: CurseConfig;
  conceals?: boolean;
}

export interface CardsFile {
  cards: CardDefinition[];
}

export interface TriggerCondition {
  sourceIsSelf?: boolean;
  cardHasTag?: string;
  minStacks?: number;
}

export interface TriggerAction {
  type: string;
  value?: number;
  floatValue?: number;
  valueSource?: 'stacks' | 'constant';
  modifyMode?: 'add' | 'multiply' | 'set';
  statusId?: string;
  target?: TargetScope | string;
}

export interface GameTrigger {
  id: string;
  event:
    | 'OnTurnStart'
    | 'OnTurnEnd'
    | 'OnCardPlayed'
    | 'OnBeforeDamageDealt'
    | 'OnBeforeDamageTaken'
    | 'OnAfterDamageTaken'
    | 'OnStagger'
    | string;
  conditions?: TriggerCondition;
  actions: TriggerAction[];
}

export interface HeldViewConfig {
  sprite: string;
  grip: [number, number];
}

export interface HeldActionKeyframe {
  t: number;
  swing?: number;
  elbow?: number;
  item?: number;
  itemScale?: [number, number];
  itemOffset?: [number, number];
  lean?: number;
  crouch?: number;
  shake?: number;
}

export interface HeldActionConfig {
  duration: number;
  contact: number;
  lunge?: number;
  layer?: 'front' | 'back' | string;
  keys: HeldActionKeyframe[];
}

export interface HeldItemConfig {
  height: number;
  hold: 'hang' | 'raise' | 'thrust' | string;
  views?: Record<string, HeldViewConfig>;
  actions?: Record<string, HeldActionConfig>;
}

export interface ItemDefinition {
  id: string;
  origin?: DataOrigin;
  name: string;
  description: string;
  overworldKeyTag: string;
  passiveRuleId?: string;
  durability: number;
  handsRequired: number;
  visualSprite: string;
  visualScale: Vec2;
  visualOffset: Vec2;
  gripPivot: Vec2;
  held?: HeldItemConfig;
  vfxTags: string[];
  triggers: GameTrigger[];
  cardPackIds: string[];
}

export interface ItemsFile {
  items: ItemDefinition[];
}

export interface ComboDefinition {
  id: string;
  origin?: DataOrigin;
  name: string;
  requiredTagSequence: string[];
  bonusActions: TriggerAction[];
}

export interface CombosFile {
  combos: ComboDefinition[];
}

export interface StatusDefinition {
  id: string;
  name: string;
  description: string;
  icon: string;
  colorHex: string;
  isDebuff: boolean;
  triggers: GameTrigger[];
}

export interface StatusesFile {
  statuses: StatusDefinition[];
}

export interface EnemyIntent {
  id: string;
  type: 'Attack' | 'Defend' | 'Buff' | 'Debuff' | string;
  value: number;
  description: string;
  statusId?: string;
}

export interface BossPhaseThreshold {
  hpPercent: number;
  phaseId: string;
  name?: string;
  addTags?: string[];
  intentOverride?: EnemyIntent[];
  triggerActions?: TriggerAction[];
  structural?: StructuralRule[];
}

export interface EnemyDefinition {
  id: string;
  name: string;
  maxHp: number;
  staggerThreshold: number;
  staggerCondition: string;
  intents: EnemyIntent[];
  phaseThresholds?: BossPhaseThreshold[];
  levels?: EnemyLevelConfig[];
  telegraph?: EnemyTelegraphMode;
  deck?: string[];
  patterns?: EnemyPatternConfig[];
  structural?: StructuralRule[];
}

export type EnemyTelegraphMode = 'full' | 'next' | 'final' | 'none';

export interface EnemyLevelConfig {
  level: number;
  slots: number;
  maxHp?: number;
}

export interface EnemyPatternConfig {
  id: string;
  cards: string[];
  weight?: number;
  when?: {
    hpBelowPercent?: number;
    hpAbovePercent?: number;
    everyNTurns?: number;
    opponentCursed?: boolean;
    canCurse?: boolean;
    minSlots?: number;
  };
}

export interface StructuralRule {
  type: 'ChainLimit' | 'CooldownTax' | 'NoExtraPlays' | 'BanTag' | string;
  value?: number;
  tag?: string;
  label?: string;
}

export interface FactionDefinition {
  id: string;
  origin?: DataOrigin;
  name: string;
  epochId: string;
  fleeDifficulty?: number;
  boss: EnemyDefinition;
  minions: EnemyDefinition[];
}

export interface FactionsFile {
  factions: FactionDefinition[];
}

export interface EventChoice {
  id: string;
  label: string;
  effectType: string;
  effectValue: number;
  corruptionDelta: number;
  triggerEliteWanderer: boolean;
}

export interface GameEventDefinition {
  id: string;
  title: string;
  description: string;
  biomeTags: string[];
  minCorruption: number;
  maxCorruption: number;
  choices: EventChoice[];
}

export interface EventsFile {
  events: GameEventDefinition[];
}

export interface QuestStep {
  stepIndex: number;
  epochId: string;
  description: string;
  requiredFlag: string;
  rewardType: string;
  rewardId: string;
}

export interface QuestDefinition {
  id: string;
  origin?: DataOrigin;
  title: string;
  questType: string;
  isMultiEpoch: boolean;
  steps: QuestStep[];
}

export interface QuestsFile {
  quests: QuestDefinition[];
}

export interface SequenceRulesFile {
  defaultItemCooldown: number;
  emptyHandCardId: string;
  handFlow: {
    enabled: boolean;
    bonusPerStep: number;
    maxStreak: number;
    oneOffsKeepStreak: boolean;
  };
  maxPlaysPerCard: number;
  maxStepsPerSequence: number;
  applyCombos: boolean;
  defaultTiming: ActionCommandTiming;
  perfectSequence: {
    minPrompts: number;
    label: string;
    actions: TriggerAction[];
  };
  flee: {
    dice: string;
    target: number;
    eliteTarget: number;
    bossTarget: number;
    bossAllowed: boolean;
    bonusPerDefeatedEnemy: number;
    failEndsTurn: boolean;
    corruptionOnSuccess: number;
  };
  curses?: { max: number };
}

export interface SequenceEnemiesFile {
  enemies: EnemyDefinition[];
}

/** PuppetRig2D & Choreography Schemas */

export type PuppetStateName =
  | 'Idle'
  | 'Walk'
  | 'Jump'
  | 'Attack'
  | 'Defend'
  | 'Hit'
  | 'Staggered'
  | 'InteractChest'
  | 'CutsceneEmote';

export interface PuppetSize {
  /** World height of the whole rig (units; 1 unit = 1 m). Derived from `PuppetDefinition.height` when set. */
  height: number;
  footprint: number;
}

/** Standing height from the soles to the top of the head (docs/puppets/format.md#height). */
export interface PuppetStature {
  feet: number;
  /** 0 ≤ inches < 12 (halves allowed). */
  inches: number;
}

export interface PuppetActionKeyframe {
  t: number;
  swing?: number;
  elbow?: number;
  lean?: number;
  crouch?: number;
  head?: number;
  item?: number;
  itemScale?: [number, number];
  itemOffset?: [number, number];
  shake?: number;
}

export interface PuppetActionDefinition {
  duration: number;
  contact?: number;
  lunge?: number;
  arm?: 'lead' | 'off' | 'both' | string;
  layer?: 'front' | 'back' | string;
  face?: string;
  keys: PuppetActionKeyframe[];
}

export interface PuppetFaceSlot {
  id: string;
  x: number;
  y: number;
  look?: number;
  pivotY?: number;
}

export interface PuppetFaceLayerSpec {
  sprite: string | null;
  tint?: string;
  scale?: number;
  worldScale?: number;
  motion?: 'pulse' | 'bob' | 'shake' | string;
  motionSpeed?: number;
  motionAmount?: number;
}

export interface PuppetFaceState {
  inherits?: string;
  priority?: number;
  duration?: number;
  blinkable?: boolean;
  headShake?: number;
  headTilt?: number;
  layers: Record<string, string | null | PuppetFaceLayerSpec>;
}

export interface ExpressionConditionData {
  hpBelow?: number;
  hpAbove?: number;
  isStaggered?: boolean;
  isDead?: boolean;
  /** Legacy spelling of `flag`. */
  hasFlag?: string;
  /** A named flag of the subject must be set (e.g. `playerNear`). */
  flag?: string;
  /** Game context the subject is in. */
  context?: 'combat' | 'exploration' | 'cutscene' | string;
  /** Combat intent the subject shows (e.g. `Attack`, `Defend`). */
  intent?: string;
}

export interface ExpressionMoodData {
  state: string;
  when?: ExpressionConditionData;
}

/** Conditions on the event that triggered a reaction. */
export interface ExpressionEventCondition {
  /** At least this much HP lost by the event. */
  minHpLost?: number;
  /** At most this much HP lost (0 = the hit missed / was blocked). */
  maxHpLost?: number;
  /** HP lost as a fraction (0..1) of max HP, at least. */
  minHpLostPercent?: number;
}

export interface ExpressionReactionData {
  event: string;
  state: string;
  duration?: number;
  /** Which side of the event the puppet must be on. */
  role?: 'source' | 'target';
  when?: ExpressionEventCondition;
  /** Legacy forms of `role` / `when.minHpLost`. */
  isSource?: boolean;
  isTarget?: boolean;
  minHpLost?: number;
}

export interface FaceModifierData {
  when?: ExpressionConditionData;
  layers: Record<string, string | null | PuppetFaceLayerSpec>;
}

export interface AmbientEntryData {
  state: string;
  weight?: number;
  duration?: number;
}

export interface AmbientExpressionData {
  minInterval?: number;
  maxInterval?: number;
  entries: AmbientEntryData[];
}

export interface PuppetFaceConfig {
  headSprite: string;
  partOverrides?: Record<string, string>;
  partScale?: number;
  defaultState: string;
  blinkState: string;
  blink?: {
    minInterval: number;
    maxInterval: number;
    duration: number;
    doubleBlinkChance: number;
  };
  glance?: {
    minInterval: number;
    maxInterval: number;
    duration: number;
    strength: number;
  };
  slots: PuppetFaceSlot[];
  states: Record<string, PuppetFaceState>;
  modifiers?: FaceModifierData[];
}

export interface SpringDamperParams {
  stiffness: number;
  damping: number;
  mass: number;
  maxAngleDeg: number;
}

export interface ClothingSlotConfig {
  slotId: string;
  partName: string;
  sprite: string;
  tintHex?: string;
  spring?: SpringDamperParams;
}

export interface PaperFlipConfig {
  duration: number;
  axis: 'y' | 'x';
  midpointSwap: boolean;
}

export type PuppetPartKey =
  | 'head'
  | 'torso'
  | 'left_hand'
  | 'right_hand'
  | 'left_foot'
  | 'right_foot'
  | 'held_item';

export interface PuppetPartSpec {
  sprite: string;
  pivot: [number, number];
  scale: number;
  offset: [number, number];
  uprightAngleDeg: number;
}

export interface PuppetInternalJoint {
  id: string;
  role: string;
  x: number;
  y: number;
}

export interface PuppetGripData {
  angle?: number;
}

export interface PuppetRigNodeData {
  id: string;
  role?: string;
  parent: string;
  x: number;
  y: number;
  sprite?: string;
  facelessSprite?: string;
  holdSprite?: string;
  pivotX?: number;
  pivotY?: number;
  order?: number;
  axis?: number;
  length?: number;
  bendStart?: number;
  /** Softness of the joint at this node's pivot (blend radius = bend × joint width); used when `rig.skin` > 0. */
  bend?: number;
  segments?: number;
  joints?: PuppetInternalJoint[];
  grip?: PuppetGripData;
  jointOverlap?: number;
  kind?: string;
  label?: string;
  side?: 'l' | 'r';
  motion?: { type: string; [key: string]: unknown };
  sole?: Array<[number, number]>;
  /** Clothing layer of the node (`base` for the body itself). */
  layer?: LayerSlot;
  /** Rest thickness across the bone (rig px) — used to resize garments to this body. */
  width?: number;
}

export interface PuppetRigViewData {
  nodes: PuppetRigNodeData[];
}

export interface PuppetRigData {
  pixelsPerUnit?: number;
  height?: number;
  spriteRoot: string;
  autoMask?: boolean;
  frontArms?: boolean;
  /**
   * Soft joints (docs/puppets/layers-and-outfits.md#soft-joints): global softness multiplier
   * (1 = as authored per node in `bend`, 0 / missing = rigid paper hinges, the legacy look).
   */
  skin?: number;
  /**
   * Top of the head (rig px above the ground) — where the puppet's `height` is measured to; hair,
   * hats and ears may stick out above it. Default `height` (right for bald layered base bodies).
   */
  crown?: number;
  views: Record<string, PuppetRigViewData>;
}

export interface PuppetDefinition {
  id: string;
  origin?: DataOrigin;
  /** Display name (optional; the id is used when missing). */
  name?: string;
  base?: string;
  spriteRoot: string;
  size: PuppetSize;
  rig?: PuppetRigData;
  rigFile?: string;
  parts?: Partial<Record<PuppetPartKey, PuppetPartSpec>>;
  actions?: Record<string, PuppetActionDefinition | string>;
  face?: PuppetFaceConfig;
  moods?: ExpressionMoodData[];
  reactions?: ExpressionReactionData[];
  ambient?: AmbientExpressionData;
  clothingSlots?: ClothingSlotConfig[];
  secondarySprings?: Record<string, SpringDamperParams>;
  paperFlip?: PaperFlipConfig;
  /**
   * How the sprite art is composed (docs/puppets/layers-and-outfits.md):
   *  - `layered`: the rig is a bare base body; clothing comes from wardrobe garments (`outfit`).
   *  - `single_image`: everything (clothes, hair) is baked into the body sprites — the game must
   *    never draw outfit garments on top. Missing = legacy puppet, treated as `single_image`.
   */
  composition?: PuppetComposition;
  /** Body shape tag used to pick garment variants (`slim`, `curvy`, `stout`, or any custom tag). */
  bodyType?: string;
  /** Garments worn by default, per layer slot (value = garment family or id; null = nothing). */
  outfit?: PuppetOutfit;
  /** Feature face: eye / nose / mouth sets placed on the faceless head (docs/puppets/face.md). */
  features?: FeatureFaceConfig;
  /** Master puppet id this (playground) puppet replaces wherever the game asks for that id. */
  replaces?: string;
  /**
   * Standing height in feet & inches (soles → top of the head, `rig.crown`). When set, `size.height`,
   * `size.footprint` and `rig.pixelsPerUnit` are derived from it (1 world unit = 1 m) so characters
   * and props stand next to each other at true relative sizes.
   */
  height?: PuppetStature;
  /** Per-puppet animation choices: animation-set slot id → clip id (overrides the library default). */
  animations?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Layers, wardrobe & outfits (docs/puppets/layers-and-outfits.md)
// ---------------------------------------------------------------------------

export type PuppetComposition = 'layered' | 'single_image';

/** Clothing layer slots, bottom (drawn first) to top. `base` is the bare body itself. */
export type LayerSlot = 'base' | 'pants' | 'shoes' | 'shirt' | 'jacket' | 'gloves' | 'hair' | 'hat';

/**
 * Draw zone of a garment piece (docs/puppets/layers-and-outfits.md#zones):
 *  - `behind`: behind the whole body (a cape, long hair down the back)
 *  - `under`:  with its part, but beneath the part's own body art (the inside of the hair behind the
 *              face, a cuff's opening behind the hand, a boot's opening behind the shin)
 *  - `body`:   with its part, over the body art (the default)
 *  - `front`:  over the whole body
 */
export type LayerBand = 'behind' | 'under' | 'body' | 'front';

export type PuppetOutfit = Partial<Record<Exclude<LayerSlot, 'base'>, string | null>>;

export interface GarmentBoneMetrics {
  /** Rest length of the bone along its axis (rig px). */
  length: number;
  /** Rest thickness across the bone (rig px). */
  width: number;
  /** Rest direction of the bone (degrees, math convention: 0 = +x, 90 = up). */
  axis: number;
}

export interface GarmentPieceData {
  /** Rig node id of the bone this piece rides on (torso, arm_l, forearm_l, shin_r …). */
  bone: string;
  /** Sprite file name (no extension) under the garment's spriteRoot. */
  sprite: string;
  /** Pivot inside the sprite (fractions; y measured up from the bottom, as rig nodes). */
  pivotX: number;
  pivotY: number;
  band: LayerBand;
  /**
   * Offset of the piece pivot from the bone pivot (reference rig px, y up). Absent = the piece
   * pivots exactly at the bone pivot and moves rigidly with it (the common case).
   */
  at?: [number, number];
  /** Own motion (e.g. a cloak's back panel swinging on a spring). Absent = moves with its bone. */
  motion?: { type: string; [key: string]: unknown };
  /** Bone metrics of the body the piece was cut on (for resizing to other bodies). */
  ref?: GarmentBoneMetrics;
  /** Fine draw-order adjustment inside its band. */
  orderBias?: number;
}

export interface GarmentViewData {
  pieces: GarmentPieceData[];
}

export interface GarmentDefinition {
  id: string;
  origin?: DataOrigin;
  name: string;
  slot: Exclude<LayerSlot, 'base'>;
  /** Variants of the same garment for different body types share a family (default: id). */
  family?: string;
  /** Body type this variant was drawn for (absent = any body). */
  bodyType?: string;
  /** Sub-kind of the slot, e.g. `cloak` vs a sleeved `jacket`. */
  style?: string;
  /**
   * Stiff material (boots, bracers, armour): hinges rigidly at joints instead of bending with soft
   * joints (docs/puppets/layers-and-outfits.md#soft-joints).
   */
  stiff?: boolean;
  spriteRoot: string;
  /** Body the garment was cut on. */
  reference?: { puppet: string; rigHeight: number; pixelsPerUnit: number };
  tint?: string;
  views: Partial<Record<'front' | 'back', GarmentViewData>>;
}

export interface WardrobeFile {
  garments: GarmentDefinition[];
}

// ---------------------------------------------------------------------------
// Feature faces (docs/puppets/face.md)
// ---------------------------------------------------------------------------

export type FaceFeature = 'eyes' | 'nose' | 'mouth';

export interface FaceSetDefinition {
  id: string;
  origin?: DataOrigin;
  feature: FaceFeature;
  name: string;
  spriteRoot: string;
  /** Expression → sprite file name (no extension). `idle` is required. */
  variants: Record<string, string>;
  /** Eyes: the art is the screen-left eye; the other eye is drawn mirrored. */
  mirror?: boolean;
  /** Default drawn width as a fraction of the head sprite width. */
  size: number;
  /** Sprite height / width (lets engines lay out without loading the image). */
  aspect: number;
  tags?: string[];
}

export interface FaceSetsFile {
  sets: FaceSetDefinition[];
}

export interface FeaturePlacement {
  /** Face set id. */
  set: string;
  /** Centre, as fractions of the faceless head sprite (0,0 = top-left). */
  x: number;
  y: number;
  /** Uniform size multiplier (1 = the set's default size). */
  size: number;
  /** Horizontal stretch (>1 wider, <1 narrower). */
  width: number;
  /** Eyes only: distance between the eye centres as a fraction of the head width. */
  spacing?: number;
  /** Degrees; eyes tilt mirrored. */
  rotation?: number;
}

export interface FeatureFaceConfig {
  eyes?: FeaturePlacement;
  nose?: FeaturePlacement;
  mouth?: FeaturePlacement;
  /** Optional per-puppet remap: expression → variant per feature. */
  expressions?: Record<string, Partial<Record<FaceFeature, string>>>;
}

// ---------------------------------------------------------------------------
// Clips: pose-to-pose animation with stops & holds (docs/puppets/animation-clips.md)
// ---------------------------------------------------------------------------

export type ClipEase = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'snap' | 'overshoot';

/** [shoulder|hip, elbow|knee, wrist|ankle] in anatomical degrees (see docs). */
export type ClipLimbAngles = [number, number, number];

/**
 * Where a limb is drawn relative to the body, in the character's own terms
 * (docs/puppets/animation-clips.md#limb-depth):
 *  - `auto`  — from the pose: a limb raised / bent forward is in front of the body, one swung back
 *              is behind it, otherwise as rigged;
 *  - `rig`   — the rig's own draw order (our rigs tuck arms behind the torso);
 *  - `front` — in front of the chest (between the body and the viewer in the front view);
 *  - `face`  — in front of the face too (hand to the chin, covering the eyes);
 *  - `back`  — behind the back.
 * The renderer maps these per view: from behind, "in front of the chest" is hidden by the back.
 */
export type ClipDepth = 'auto' | 'rig' | 'front' | 'face' | 'back';

export type ClipLimbId = 'arm_l' | 'arm_r' | 'leg_l' | 'leg_r';

export interface ClipPose {
  /** Whole-body offset (rig px at a 550 px tall rig; scaled to the puppet) and forward lean. */
  body?: { x?: number; y?: number; rot?: number };
  /** Torso forward lean (deg). */
  torso?: number;
  /** Head forward tilt (deg, nod = positive). */
  head?: number;
  arm_l?: ClipLimbAngles;
  arm_r?: ClipLimbAngles;
  leg_l?: ClipLimbAngles;
  leg_r?: ClipLimbAngles;
  /** Held item angle relative to the hand (deg, forward = positive). */
  item?: number;
  /** Prop progress 0..1 (door open, chest lid open). */
  prop?: number;
  /** Expression set when the move into this stop starts. */
  face?: string;
  /** Limb depth from the start of the move into this stop (carries forward like `face`). */
  depth?: Partial<Record<ClipLimbId, ClipDepth>>;
  /**
   * Hand reach targets (docs/puppets/animation-clips.md#reach-targets): `[forward, up, weight]` in
   * world units from the clip's reach anchor (the prop's handle, or the ground under the
   * character); weight 0..1 blends from the authored arm angles to two-bone IK on the target.
   */
  reach?: Partial<Record<'arm_l' | 'arm_r', [number, number, number]>>;
}

export interface ClipStop {
  label?: string;
  /** Seconds travelling from the previous stop's pose to this one (0 for the first stop). */
  move: number;
  /** Seconds the pose is held once reached. */
  hold: number;
  ease?: ClipEase;
  /** Moving hold: fraction (0..0.5) of the way to the next pose drifted during the hold. */
  drift?: number;
  pose: ClipPose;
}

export type ClipMarkerType = 'contact' | 'sfx' | 'vfx' | 'grab' | 'release' | 'prop' | 'event';

export interface ClipMarker {
  /** Stop index the marker belongs to; it fires `offset` seconds after that stop is reached. */
  stop: number;
  offset?: number;
  type: ClipMarkerType;
  value?: string;
}

export interface AnimationClip {
  id: string;
  origin?: DataOrigin;
  name: string;
  category: 'core' | 'emote' | 'interact' | 'item' | 'combat' | string;
  loop: boolean;
  /** View the clip is authored for (`any` = both). */
  view?: 'front' | 'back' | 'any';
  /** Amount of idle breathing layered under the clip (0..1, default 1). */
  idle?: number;
  /** Plant the lowest foot on the ground (default true). */
  grounded?: boolean;
  requires?: { item?: string; prop?: string };
  /** Hand holding the item (`r` = the facing-side hand). */
  hand?: 'l' | 'r';
  /** Item visibility when the clip starts; `grab` / `release` markers toggle it. */
  itemStart?: 'held' | 'hidden';
  /** Where the prop stands, in puppet heights from the character's origin (forward, up). */
  propAt?: [number, number];
  /**
   * Overlapping action 0..0.5 (docs/puppets/animation-clips.md#overlap): joints further down a
   * chain start their move later and catch up (hand trails shoulder, head trails torso). Default 0.
   */
  overlap?: number;
  /**
   * What `reach` targets are measured from (default: `handle` when the clip uses a prop, else
   * `ground`). `head` = from the head's pivot (the neck) — hand to the brow, to the chin.
   */
  reachAnchor?: 'handle' | 'prop' | 'ground' | 'head';
  /** Default limb depth for the whole clip (missing limbs = `auto`); stops can override it. */
  depth?: Partial<Record<ClipLimbId, ClipDepth>>;
  stops: ClipStop[];
  markers?: ClipMarker[];
}

export interface ClipsFile {
  clips: AnimationClip[];
}

export interface AnimationSetSlot {
  id: string;
  name: string;
  category: string;
  required: boolean;
  loop: boolean;
  /** `clip` = authored clip; `procedural` = generated by the rig (walk / run gait). */
  source: 'clip' | 'procedural';
  /** Default clip (source clip) or procedural preset id. */
  default: string;
  view?: 'front' | 'back' | 'any';
  requires?: { item?: string; prop?: string };
  /** Marker types the clip must contain for the game to sync with it. */
  markers?: ClipMarkerType[];
  /** Slot used when this one has nothing. */
  fallback?: string;
  description: string;
  why: string;
}

export interface AnimationSetFile {
  version: number;
  slots: AnimationSetSlot[];
}

export interface PropDefinition {
  id: string;
  name: string;
  kind: 'door' | 'chest' | string;
  /** Size in world units (width, height). */
  size: [number, number];
  /** Sprites (relative to the sprite root) for closed / open, per view. */
  sprites: Record<string, string>;
  /** Hand target in prop-local units (from the prop's bottom-centre, y up). */
  handle: [number, number];
  /** Where the handle has moved to when the prop is fully open (default = `handle`); reach targets follow it. */
  handleOpen?: [number, number];
  /**
   * Drawn behind the puppet (`behind`: a door it walks through), in front of it (`front`), or
   * `between` the body and the hands in front of the body (a chest the hands open).
   */
  layer: 'front' | 'behind' | 'between';
}

export interface PropsFile {
  props: PropDefinition[];
}

export interface PuppetsFile {
  puppets: PuppetDefinition[];
}

/** Narrative, Towns, Interactables & ChronicleState Schemas */

export interface EpochTownVariant {
  name: string;
  description: string;
  crisisFlag: string;
  crisisSummary: string;
}

export interface DialogueTier1Entry {
  id: string;
  requiredFlags: string[];
  forbiddenFlags: string[];
  minLoop: number;
  lines: string[];
  setsFlags: string[];
}

export interface DialogueTier2Entry {
  id: string;
  requiredTraits: string[];
  requiredItemTags: string[];
  lines: string[];
  setsFlags: string[];
}

export interface DialogueTier3Entry {
  id: string;
  epochId?: string;
  lines: string[];
  setsFlags: string[];
}

export interface NpcDialogueBundle {
  tier1Personal: DialogueTier1Entry[];
  tier2Trait: DialogueTier2Entry[];
  tier3Crisis: DialogueTier3Entry[];
}

export interface NpcDefinition {
  id: string;
  name: string;
  puppetId: string;
  role: string;
  traitTags: string[];
  homeTownId: string;
  dialogue: NpcDialogueBundle;
}

export interface EavesdropPerch {
  id: string;
  requiredKeyTag: string;
  setsFlag: string;
  overheardLine: string;
}

export interface TownDefinition {
  id: string;
  origin?: DataOrigin;
  name: string;
  biomeId: string;
  streetStrips?: string[];
  eavesdropPerches?: EavesdropPerch[];
  epochVariants: Record<string, EpochTownVariant>;
  npcs: NpcDefinition[];
  cameoPool: string[];
}

export interface TownsFile {
  towns: TownDefinition[];
}

export interface MonumentScenario {
  id: string;
  origin?: DataOrigin;
  title: string;
  weight: number;
  kind?: string;
  description: string;
  requiredKeyTag: string;
  rewardCardId?: string;
  npcId?: string;
  encounterId?: string;
  rumorText?: string;
  setsFlags: string[];
}

export interface StageSizeData {
  width: number;
  depth: number;
}

export interface MonumentVisualVariantPool {
  entrySides: string[];
  paletteTints: string[];
  mistDensityRange: number[];
  foliageJitter: number;
  allowSlopeFlip: boolean;
}

export interface MonumentEpochSkin {
  paletteHex: string;
  accentHex: string;
  propTheme: string;
  loreText: string;
}

export interface InteractableDefinition {
  id: string;
  origin?: DataOrigin;
  displayName?: string;
  name: string;
  subtitle?: string;
  kind: 'Monument' | 'Chest' | 'Perch' | 'Shrine' | string;
  biomeId: string;
  initialState: string;
  archetype?: 'haven' | 'landmark' | 'basin' | 'crossing' | 'haunted_valley' | string;
  stageSize?: StageSizeData;
  elevationLevels?: number[];
  backdropType?: 'rolling_hills' | 'living_cliff' | 'enclosure' | string;
  isSafeHaven?: boolean;
  allowRoamingEnemies?: boolean;
  dayNightBehavior?: string;
  hasHiddenAlcove?: boolean;
  hasRopeBridge?: boolean;
  requiredKeyTag?: string;
  requiredKeyTags?: string[];
  setsFlags: string[];
  visualVariantPools?: MonumentVisualVariantPool;
  scenarios: MonumentScenario[];
  epochSkins?: Record<string, MonumentEpochSkin>;
}

export type MonumentDefinition = InteractableDefinition;

export interface MonumentsFile {
  monuments: MonumentDefinition[];
}

export interface CharacterDefinition {
  id: string;
  origin?: DataOrigin;
  name: string;
  puppetId: string;
  traits: string[];
  startingItemId: string;
}

export interface CharactersFile {
  characters: CharacterDefinition[];
}

export interface ScenariosFile {
  scenarios: MonumentScenario[];
}

export interface InteractablesFile {
  interactables: InteractableDefinition[];
}

export interface ChronicleState {
  loopCount: number;
  currentEpochId: string;
  corruption: number;
  globalFlags: Record<string, boolean>;
  scopedFlags: Record<string, Record<string, boolean>>;
  playerTraits: string[];
  ownedItemTags: string[];
  landmarkStates: Record<string, string>;
}

export interface BattleStyleManifest {
  id: string;
  name: string;
  description: string;
  executionMode?: ExecutionMode;
  deckMode?: DeckMode;
  energyPerTurn?: number;
  origin?: DataOrigin;
}

export interface BattleStyleSetup {
  manifest: BattleStyleManifest;
  items: ItemsFile;
  cards: CardsFile;
  combos: CombosFile;
  statuses: StatusesFile;
  sequenceRules?: SequenceRulesFile;
  sequenceEnemies?: SequenceEnemiesFile;
  enemyCards?: CardsFile;
}

export interface BattleStyleSummary extends BattleStyleManifest {
  cardCount: number;
  itemCount: number;
  active: boolean;
}

export interface CampaignBundle {
  campaignDir: string;
  battleStyleId?: string;
  manifest: CampaignManifest;
  epochs: EpochsFile;
  items: ItemsFile;
  cards: CardsFile;
  combos: CombosFile;
  statuses: StatusesFile;
  factions: FactionsFile;
  events: EventsFile;
  quests: QuestsFile;
  towns: TownsFile;
  interactables: InteractablesFile;
  puppets: PuppetsFile;
  sequenceRules?: SequenceRulesFile;
  sequenceEnemies?: SequenceEnemiesFile;
  enemyCards?: CardsFile;
  foliage?: FoliageConfig;
  puzzles?: PuzzlesFile;
}

/** Stage & Biome Foliage Workbench (`foliage.json`) Schemas */

export interface FoliageWindConfig {
  direction: [number, number];
  strength: number;
  speed: number;
  gustScale: number;
  gustStrength: number;
}

export interface FoliageInteractionConfig {
  radius: number;
  strength: number;
}

export interface FoliageVariationConfig {
  hueDegrees: number;
  saturation: number;
  value: number;
  scale: number;
  skew: number;
  flipChance: number;
  jitter: number;
  cardSpread: number;
}

export interface FoliageEpochOverlay {
  type: 'moss' | 'snow' | 'circuits' | string;
  amount: number;
}

export interface FoliageEpochSilhouette {
  mode: 'rough' | 'soft' | 'quantize' | string;
  amount: number;
}

export interface FoliageEpochRim {
  color: string;
  width: number;
  emission: number;
}

export interface FoliageEpochLook {
  plantTint: string;
  rockTint: string;
  hueShift: number;
  saturation: number;
  value: number;
  overlay: FoliageEpochOverlay;
  silhouette: FoliageEpochSilhouette;
  rim: FoliageEpochRim;
  mossColor: string;
  snowColor: string;
  circuitColor: string;
  overlayEmission: number;
}

export interface FoliageCutoutWeight {
  id: string;
  weight: number;
}

export interface FoliageLayerBand {
  cutouts: FoliageCutoutWeight[];
  density: number;
  satellites: [number, number];
  scale?: [number, number];
  depth?: [number, number];
  spacing?: number;
}

export interface FoliageOverlayOverride {
  type: string;
  amount: number;
  epochs: string[];
}

/** Ground texture of a biome's stage floor (defaults come from the biome when omitted). */
export interface FoliageFloorConfig {
  texture: 'grass' | 'dirt' | 'sand' | 'snow' | 'stone' | 'cobble' | 'boards' | 'checker' | 'ash' | 'none' | string;
  color: string;
  accent: string;
  /** Pattern size multiplier (1 = default tile size). */
  scale: number;
  /** Amount of painted detail (blades, pebbles, ripples…), 0..1. */
  detail: number;
}

export type FoliageSetPieceType = 'cliff' | 'tallCliff' | 'stairs' | 'house' | 'village' | 'castle' | 'castleWall';

/**
 * A hand-placed cardboard set piece (3D crafted box / extrusion) standing on the stage floor.
 * x / z is the centre of its footprint; width runs along x, depth along z, height is up.
 */
export interface FoliageSetPiece {
  id: string;
  type: FoliageSetPieceType | string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  /** Cliffs: material laid over the top and lipping over the front edge. */
  covering?: 'grass' | 'moss' | 'snow' | 'sand' | 'dirt' | 'stone' | 'none' | string;
  /** Cliffs: attached cardboard-brick stairs up to the top. */
  stairs?: 'none' | 'front' | 'left' | 'right' | string;
  /** Stairs: the direction they climb towards. */
  facing?: 'back' | 'left' | 'right' | string;
  /** Main material colour (walls / rock / bricks). */
  color?: string;
  /** Secondary colour (roofs / trim / covering tint). */
  accent?: string;
  /** Villages: number of houses. */
  count?: number;
  /** Castle walls: end towers. */
  towers?: boolean;
  /** Variation seed for procedural details (village layout, cliff outline). */
  seed?: string;
}

/**
 * How cardboard cards respond to wind and the cursor. Omitted fields use engine defaults.
 * A damped spring drives every card towards (wind × windResponse + cursor × cursorResponse).
 */
export interface FoliageBendConfig {
  /** Spring stiffness — higher snaps back faster. */
  stiffness: number;
  /** Damping ratio — 1 = no wobble (critically damped), lower = springier. */
  damping: number;
  /** 0 = smooth rubbery curve, 1 = folds only at the base and the trunk crease (rigid panels). */
  hinge: number;
  windResponse: number;
  cursorResponse: number;
  /** Largest lean of the card tip, in degrees. */
  maxBend: number;
}

export interface FoliageBiomeLayers {
  back: FoliageLayerBand;
  mid: FoliageLayerBand;
  ground: FoliageLayerBand;
  front?: FoliageLayerBand;
  overlayScale: number;
  overlayOverride?: FoliageOverlayOverride;
  floor?: FoliageFloorConfig;
  setPieces?: FoliageSetPiece[];
}

export interface FoliageCutoutDef {
  id: string;
  origin?: DataOrigin;
  sprite: string;
  kind: 'tree' | 'bush' | 'rock' | 'grass' | 'flower' | string;
  height: [number, number];
  cards: [number, number];
  flex: number;
  trunk: number;
  /** 'slotted' (default): cards cross on their centre line; 'stacked': parallel layers in depth. */
  form?: 'slotted' | 'stacked' | string;
  /** Stacked form: distance between the front and back layer, in units. */
  stackDepth?: number;
  /** Flowers: print a cute face on the flower head (default true). */
  face?: boolean;
}

export interface FoliageConfig {
  cardTilt: number;
  wind: FoliageWindConfig;
  interaction: FoliageInteractionConfig;
  variation: FoliageVariationConfig;
  bend?: FoliageBendConfig;
  epochLooks: Record<string, FoliageEpochLook>;
  biomes: Record<string, FoliageBiomeLayers>;
  cutouts: FoliageCutoutDef[];
}

/**
 * Puzzle Builder (`puzzles.json`) Schemas
 *
 * An environmental puzzle is a small rules world: zones the player can stand in, elements with
 * states, and actions that need abilities / item key tags / element states and change them.
 * Declared solutions are alternative routes through it; a solver proves each one works.
 * Layout hints and placement rules let a game generator decide where the puzzle fits and
 * which set pieces (e.g. a tall cliff) it must add to host it.
 */

/** A movement verb. Baseline abilities are always available; others are granted by item key tags. */
export interface PuzzleAbilityDefinition {
  id: string;
  origin?: DataOrigin;
  name: string;
  description?: string;
  /** true = every character can do it (jump, push). */
  baseline: boolean;
  /** Holding an item whose `overworldKeyTag` is listed here grants the ability. */
  grantedByKeyTags?: string[];
}

/** What a player brings into a puzzle. Baseline abilities are always added. */
export interface PuzzleLoadout {
  /** Item key tags (`ItemDefinition.overworldKeyTag`) the player holds. */
  keyTags?: string[];
  /** Abilities granted directly (design-time: "assume some item grants climb"). */
  abilities?: string[];
}

export interface PuzzleNeeds {
  abilities?: string[];
  keyTags?: string[];
  /** Element id -> required state (or any of a list of states). */
  states?: Record<string, string | string[]>;
  /** Only possible in these epochs (multi-epoch puzzles). */
  epochs?: string[];
}

/** Optional spatial hints, in stage units (1 unit ≈ 1 m), x measured from the footprint centre. */
export interface PuzzleZoneLayout {
  x: number;
  width: number;
  /** Depth placement in the 3D world (centre along z, units); omitted = worked out by the world bake. */
  z?: number;
  depth?: number;
}

export interface PuzzleZone {
  id: string;
  name?: string;
  /** Height level (0 = ground). Matches `InteractableDefinition.elevationLevels`. */
  elevation: number;
  layout?: PuzzleZoneLayout;
}

export interface PuzzleElementLayout {
  /** Side-view position (omitted = placed automatically). */
  x?: number;
  z?: number;
  width?: number;
  height?: number;
  /** Per-state overrides, e.g. where a pushed boulder ends up. */
  byState?: Record<string, { x?: number; z?: number; width?: number; height?: number }>;
  /** Grid zones: the cell the element is drawn on in the top-down view. */
  cell?: [number, number];
}

/** A shift applied to an element when the puzzle advances into the next epoch. */
export interface PuzzleEpochShift {
  from: string;
  to: string;
  /** Only when entering this epoch (default: any advance). */
  toEpoch?: string;
}

export interface PuzzleElement {
  id: string;
  name?: string;
  /** Prefab / visual family: boulder, crate, stairs, lift, vines, ladder, lever, chest, gate, sand, ... */
  kind: string;
  zone: string;
  states: string[];
  initial: string;
  epochShifts?: PuzzleEpochShift[];
  layout?: PuzzleElementLayout;
  /** Optional sprite per state (path under the sprite roots, without .png). */
  sprites?: Record<string, string>;
  /** Prefab variant choices (see PrefabDefinition.variants), e.g. { "blocker": "sand" }. */
  variant?: Record<string, string>;
}

export interface PuzzleAction {
  id: string;
  label?: string;
  /** Zone the player must stand in (required for moves; omitted = anywhere). */
  at?: string;
  /** Destination zone: present = a move, absent = an interaction. */
  to?: string;
  /** Element acted on. The action only exists while that element is part of the puzzle. */
  target?: string;
  needs?: PuzzleNeeds;
  /** Element id -> new state. */
  sets?: Record<string, string>;
  /** Moves only: the reverse move is allowed with the same needs. */
  twoWay?: boolean;
  /** Preview animation hint: walk, jump, climb, ride, drop, push, use. */
  animation?: string;
  /** Grid zones: the cell the player must stand on ([x, y]). */
  atCell?: [number, number];
  /** Grid zones: the cell a move into the grid lands on (default: grid.entry). */
  toCell?: [number, number];
}

/**
 * Automatic rule checked after every move: when every listed id is in the given state
 * (elements, grid blocks "x,y" / "sunk:x,y", grid plates "up" / "pressed"), apply `sets`.
 */
export interface PuzzleTrigger {
  id: string;
  when: Record<string, string | string[]>;
  sets: Record<string, string>;
}

export interface PuzzleGridBlock {
  id: string;
  name?: string;
  /** Start cell [x, y]. */
  at: [number, number];
}

export interface PuzzleGridPlate {
  id: string;
  name?: string;
  at: [number, number];
  /** true = only a block is heavy enough; false (default) = the player presses it too. */
  heavy?: boolean;
}

/** A beam emitter on a room cell (usually set into a wall), shining in one direction. */
export interface PuzzleGridLaser {
  id: string;
  name?: string;
  at: [number, number];
  dir: 'N' | 'E' | 'S' | 'W' | string;
  /** A beam that comes back into the emitter breaks it (state "broken"). */
  breakable?: boolean;
}

/**
 * A mirror standing on a room cell. Angles: '/' and '\\' turn a beam 90°, '|' sends east/west beams straight
 * back (blocks north/south), '-' sends north/south beams straight back (blocks east/west).
 */
export interface PuzzleGridMirror {
  id: string;
  name?: string;
  at: [number, number];
  angle: string;
  /** Angles the player can turn it through (when standing next to it); omitted / one entry = fixed. */
  angles?: string[];
}

/** A light switch (crystal) that is "lit" while a beam reaches it. */
export interface PuzzleGridSensor {
  id: string;
  name?: string;
  at: [number, number];
}

/**
 * A top-down push-block room inside one zone. Blocks move exactly one cell per push, cannot be
 * pulled, stop at walls / other blocks, and a block pushed into a pit sinks and fills it.
 */
export interface PuzzleGrid {
  zone: string;
  /** Rows from the far (north, y = 0) edge to the near edge: '#' wall, '.' floor, '~' pit. */
  map: string[];
  /** Cell the player stands on when entering the zone. */
  entry: [number, number];
  blocks: PuzzleGridBlock[];
  plates?: PuzzleGridPlate[];
  /** Leaving and re-entering the room puts the blocks back (offered as a reset move). */
  resettable?: boolean;
  /** Units per cell (default 1.2). */
  cellSize?: number;
  lasers?: PuzzleGridLaser[];
  mirrors?: PuzzleGridMirror[];
  sensors?: PuzzleGridSensor[];
  /** The player can angle a held item as a mirror (state "@shield": "down" or an angle). */
  shield?: { keyTag: string; angles?: string[] };
}

export interface PuzzleGoal {
  zone?: string;
  states?: Record<string, string | string[]>;
}

export interface PuzzleSolution {
  id: string;
  name: string;
  description?: string;
  /** The smallest loadout this route is meant to need (baseline abilities may be listed for clarity). */
  loadout: PuzzleLoadout;
  /**
   * Route-specific element and feature ids. A part listed by any solution is only built when at
   * least one solution listing it is kept; parts listed by no solution are core (always built).
   */
  parts?: string[];
  /** Optional expected action sequence (documentation; checked by the validator). */
  steps?: string[];
}

/** A static set piece the puzzle needs the host stage to have (or the generator to add). */
export interface PuzzleFeature {
  id: string;
  /** Stage set piece type: cliff, tallCliff, stairs, ... (FoliageSetPieceType). */
  type: string;
  /** Zone that stands on top of this feature. */
  zone?: string;
  /** Minimum height in units (default: zone elevation × levelHeight). */
  minHeight?: number;
  layout?: { x: number; z?: number; width?: number; depth?: number };
  note?: string;
}

export interface PuzzlePlacement {
  /** Site kinds that can host it: overworld, cave, house, monument (omitted = any that fits). */
  sites?: string[];
  /** Allowed biomes (empty / omitted = any). */
  biomeIds?: string[];
  archetypes?: string[];
  backdropTypes?: string[];
  excludeSafeHavens?: boolean;
}

/** A spot the generator may fill with a reward (e.g. a treasure chest on the cliff top). */
export interface PuzzleRewardSlot {
  id: string;
  zone: string;
  accepts?: string[];
  note?: string;
}

export interface PuzzleDefinition {
  id: string;
  origin?: DataOrigin;
  name: string;
  description?: string;
  tags?: string[];
  /** Zone the player enters in. */
  start: string;
  goal: PuzzleGoal;
  /** Flags set when the goal is reached. */
  setsFlags?: string[];
  /** Ordered epoch ids for puzzles that span the time loop (omitted = single epoch). */
  epochs?: string[];
  zones: PuzzleZone[];
  elements: PuzzleElement[];
  actions: PuzzleAction[];
  solutions: PuzzleSolution[];
  variation?: { minSolutions?: number; maxSolutions?: number };
  layout?: { width: number; depth: number; levelHeight?: number };
  /** Automatic rules (pressure plates opening gates, …). */
  triggers?: PuzzleTrigger[];
  /** Optional push-block room. */
  grid?: PuzzleGrid;
  features?: PuzzleFeature[];
  placement?: PuzzlePlacement;
  rewardSlots?: PuzzleRewardSlot[];
}

export interface PuzzlesFile {
  /** Units per elevation level (default 1.2 = one mini cliff = one jump). */
  levelHeight?: number;
  /** Grid and player constants shared with the game (see PuzzleWorldRules). */
  world?: PuzzleWorldRules;
  abilities: PuzzleAbilityDefinition[];
  puzzles: PuzzleDefinition[];
}

/**
 * 3D world translation (`puzzles.json` › world, `prefabs.json`, `sites.json`)
 *
 * The game world is 3D with paper-sprite characters, a fixed front camera and side-scrolling parallax
 * (x right, y up, z away from the camera, 1 unit ≈ 1 m — the Stage Studio frame). Movement between puzzle
 * areas is gated: the player only crosses an area edge at a traversal link. Moving objects snap to a grid.
 */
export interface PuzzleWorldRules {
  /** Grid cell size in units: moving objects, rooms and baked areas snap to it. */
  cellSize: number;
  /** Levels the player can jump (1 level = levelHeight units). */
  jumpLevels: number;
  playerHeight: number;
  playerRadius: number;
  /** Height of light beams above the floor. */
  beamHeight: number;
  /** Default depth (cells) of ground areas in front of raised areas, and of each raised band. */
  groundDepthCells: number;
  bandDepthCells: number;
}

/** A production object: every object a puzzle uses needs one (Unity prefab definitions). */
export interface PrefabDefinition {
  /** = element kind / grid object type used in puzzles. */
  id: string;
  origin?: DataOrigin;
  name: string;
  category: 'pushable' | 'traversal' | 'door' | 'mechanism' | 'switch' | 'beam' | 'room' | 'terrain' | 'boundary' | 'reward' | string;
  /** needed → in_progress → ready (procedural = built by Stage Studio set-piece code). */
  status: 'needed' | 'in_progress' | 'ready' | 'procedural' | string;
  /** Filled in by the Unity team: prefab path / addressable key. */
  unity?: { prefab?: string; notes?: string };
  /** Footprint in grid cells [along x, along z] and height in units (`parametric` = set per instance). */
  size: { cells: [number, number]; height: number | 'parametric' };
  /** solid | walkable_top (can be stood on) | trigger | none */
  collision: string;
  /** Moves along the locked grid (pushed one cell at a time). */
  gridMover?: boolean;
  /** Every state the object can be in, with what it looks like. */
  states: Record<string, string>;
  /** Visual variants selected per instance (e.g. blocker: sand / rubble). */
  variants?: Record<string, string[]>;
  notes?: string;
}

/** An animation the player needs for a puzzle action, mapped to a puppet state. */
export interface PuzzleAnimationDefinition {
  id: string;
  origin?: DataOrigin;
  name: string;
  puppetState: string;
  /** Held-item action played with it (ItemDefinition.held.actions key), if the action uses an item. */
  itemAction?: string;
  status: 'needed' | 'in_progress' | 'ready' | string;
  notes?: string;
}

export interface PrefabsFile {
  prefabs: PrefabDefinition[];
  animations: PuzzleAnimationDefinition[];
}

/** A kind of location a puzzle can be placed in. */
export interface SiteKindDefinition {
  id: 'overworld' | 'cave' | 'house' | 'monument' | string;
  name: string;
  interior: boolean;
  /** Ceiling height in units (null = open sky). */
  ceiling: number | null;
  /** Set-piece types the generator may add in this kind of site. */
  canAdd: string[];
  notes?: string;
}

export interface SiteExample {
  id: string;
  name: string;
  kind: string;
  biomeId: string;
  width: number;
  depth: number;
  ceiling?: number | null;
}

export interface SitesFile {
  siteKinds: SiteKindDefinition[];
  /** Sample sites for previewing placement in the tools (real sites come from the game's world generator). */
  examples: SiteExample[];
}

/* ------------------------------------------------------------------------------------------------
 * Stage Creator (`stage-definitions.json` + `stages/<id>.json`) Schemas
 *
 * Grid space: cell (x, y) — x runs west→east, y runs north→south (row 0 is the north edge).
 * One cell is one cube brick; one height level is one brick (= one jump). 3 bricks ≈ one story.
 * ---------------------------------------------------------------------------------------------- */

export type StageStatus = 'draft' | 'production';
export type StageSide = 'north' | 'east' | 'south' | 'west';

/** Global brick scale shared by every stage. */
export interface StageGridConfig {
  /** In-game size of one brick edge, in pixels (bricks are cubes). */
  brickPx: number;
  bricksPerStory: number;
  maxStories: number;
  minSize: number;
  maxSize: number;
}

/** Natural movement without a connector. */
export interface StageTraversalConfig {
  /** Highest step up a player can jump (bricks). */
  maxJumpUp: number;
  /** Highest ledge a player can drop down (bricks). */
  maxDropDown: number;
}

export interface StageTerrainDef {
  id: string;
  label: string;
  color: string;
  walkable: boolean;
  liquid?: boolean;
}

export interface StageOverlayDef {
  id: string;
  label: string;
  color: string;
  blocksMovement: boolean;
  /** Drawn height in the brick view (bricks, may be fractional). */
  height: number;
  glyph?: string;
}

export interface StageObjectTypeDef {
  id: string;
  label: string;
  color: string;
  footprint: { w: number; d: number };
  height: number;
  blocksMovement: boolean;
}

/** A special object: labelled and keyed here, custom-defined elsewhere in the game (e.g. a big talking tree). */
export interface StageSpecialObjectDef {
  key: string;
  label: string;
  description?: string;
  color: string;
  footprint: { w: number; d: number };
  height: number;
  blocksMovement: boolean;
}

export interface StageParamSpec {
  type: 'int' | 'number' | 'string' | 'bool' | 'enum' | 'ref';
  /** For `ref`: which reference list (`factions`, `events`, `biomes`, `epochs`, `monuments`). */
  ref?: string;
  values?: string[];
  min?: number;
  max?: number;
  default?: unknown;
  optional?: boolean;
}

export interface StageHotspotTypeDef {
  id: string;
  label: string;
  color: string;
  description?: string;
  params: Record<string, StageParamSpec>;
}

export interface StageConnectorTypeDef {
  id: string;
  label: string;
  color: string;
  /** How the brick view draws it. */
  style: 'steps' | 'slope' | 'ladder' | 'planks' | 'rope' | string;
  adjacentOnly?: boolean;
  minRise?: number;
  maxRise?: number;
  maxRisePerCell?: number;
  minRun?: number;
  maxSpan?: number;
  sameLevel?: boolean;
  crossesGap?: boolean;
  /** The cells between the landings need walkable ground (stairs / ramps). */
  needsGround?: boolean;
  /** Placing it auto-fills stepped heights on the cells between the landings. */
  fillBetween?: boolean;
}

export interface StageDefinitionsFile {
  schemaVersion: number;
  grid: StageGridConfig;
  traversal: StageTraversalConfig;
  terrain: StageTerrainDef[];
  overlay: StageOverlayDef[];
  objects: StageObjectTypeDef[];
  specialObjects: StageSpecialObjectDef[];
  hotspotTypes: StageHotspotTypeDef[];
  connectorTypes: StageConnectorTypeDef[];
}

export interface StageCell {
  x: number;
  y: number;
}

export interface StageRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StageLoreFact {
  id: string;
  text: string;
  /** Only true in these epochs (omit = every epoch). */
  epochs?: string[];
}

export interface StageObject {
  id: string;
  /** An object type id from the catalogue, or `special`. */
  type: string;
  /** Special objects: the game-wide key (must exist in `specialObjects`). */
  key?: string;
  label?: string;
  x: number;
  y: number;
  w: number;
  d: number;
  height: number;
  facing: StageSide;
  blocksMovement?: boolean;
  /** The generator must keep this exactly as authored. */
  locked: boolean;
  when?: StageCondition;
  trigger?: StageTrigger;
}

/** The element only exists / is active while every flag is set and none of the notFlags is. */
export interface StageCondition {
  flags?: string[];
  notFlags?: string[];
}

/** What happens when the player interacts with an object / enters a hot spot. */
export interface StageTrigger {
  eventId?: string;
  setsFlags?: string[];
  /** What the game should do (for game-defined behaviour). */
  note?: string;
}

export interface StageHotspot {
  id: string;
  type: string;
  label?: string;
  rects: StageRect[];
  params: Record<string, unknown>;
  locked: boolean;
  when?: StageCondition;
  trigger?: StageTrigger;
}

export interface StageEntrance {
  id: string;
  side: StageSide | 'interior';
  /** Edge entrances: offset along the edge (x for north/south, y for east/west). */
  start?: number;
  width?: number;
  /** Interior entrances (cave mouth, door, portal). */
  at?: StageCell;
  facing?: StageSide;
  tags: string[];
  required: boolean;
  locked: boolean;
  /** both (default), entry (players arrive here) or exit (players leave here). */
  role?: 'both' | 'entry' | 'exit';
  /** Where this way leads: another stage (a cave below a castle …) or a building door in a town layout. */
  leadsTo?: { stageId?: string; townId?: string; buildingId?: string } | null;
}

export interface StageConnector {
  id: string;
  type: string;
  from: StageCell;
  to: StageCell;
  /** Parallel lanes (stairs 3 wide …), extending +x for north/south runs and +y for east/west runs. */
  width?: number;
  locked: boolean;
}

export interface StageVariationConfig {
  /** Which aspects the generator may vary outside locked cells / elements. */
  allow: Record<'terrain' | 'overlay' | 'height' | 'objects' | 'hotspots' | 'entrances' | 'connectors', boolean>;
  /** How strongly the world builder varies the stage, 0…1 (default 0.35). */
  strength?: number;
}

/**
 * The authored part of a monument. A monument stage is the source of truth for its monuments.json record:
 * these fields plus the ones derived from the layout (stageSize, elevationLevels, entrySides, isSafeHaven,
 * allowRoamingEnemies, hasRopeBridge) are published when the stage is saved as production ready.
 */
export interface StageMonumentData {
  subtitle: string;
  kind: string;
  initialState: string;
  archetype: string;
  backdropType: string;
  dayNightBehavior: string;
  hasHiddenAlcove: boolean;
  requiredKeyTags: string[];
  setsFlags: string[];
  visualVariantPools: Omit<MonumentVisualVariantPool, 'entrySides'>;
  scenarios: MonumentScenario[];
  epochSkins: Record<string, MonumentEpochSkin>;
}

/** A copied region / prefab: a mini stage in its own coordinates (void cells are transparent when pasted). */
export interface StageClip {
  schemaVersion: number;
  size: { width: number; depth: number };
  legend: StageDefinition['legend'];
  layers: StageDefinition['layers'];
  objects: StageObject[];
  hotspots: StageHotspot[];
  connectors: StageConnector[];
  entrances: StageEntrance[];
}

export interface StagePrefab {
  id: string;
  name: string;
  tags?: string[];
  clip: StageClip;
}

export interface StagePrefabsFile {
  schemaVersion: number;
  prefabs: StagePrefab[];
}

export interface StageDefinition {
  schemaVersion: number;
  id: string;
  name: string;
  /** area (overworld, default), interior (inside a building) or cave (underground; no random foliage). */
  kind?: 'area' | 'interior' | 'cave';
  status: StageStatus;
  isMonument: boolean;
  /** The monument's id in monuments.json (this stage publishes that record). */
  monumentId: string | null;
  /** Monument details (present when isMonument). */
  monument?: StageMonumentData;
  /** The monument id this stage last published (maintained by the server; a different monumentId renames it). */
  publishedMonumentId?: string | null;
  biomeId: string;
  tags: string[];
  lore: StageLoreFact[];
  size: { width: number; depth: number };
  traversal?: Partial<StageTraversalConfig>;
  legend: { base: Record<string, string | null>; overlay: Record<string, string | null> };
  layers: {
    /** `depth` strings of `width` chars; `_` = void (outside the stage). */
    base: string[];
    /** `depth` strings of `width` chars; `.` = nothing. */
    overlay: string[];
    /** `depth` rows of `width` integer levels (bricks). */
    height: number[][];
    /** `depth` strings of `width` chars; `#` = locked (generator may not vary this cell). */
    locks: string[];
  };
  objects: StageObject[];
  hotspots: StageHotspot[];
  entrances: StageEntrance[];
  connectors: StageConnector[];
  variation: StageVariationConfig;
}

/**
 * Placeables (`placeables/<id>.json`, Stage Studio → Items)
 *
 * Items that fill the world: in-world (overworld stages / monuments) and in-town (2D side-view town layouts) now,
 * in-building and in-cave later. Named "placeables" so they never clash with equipment (`items.json`) or the
 * puppet-interaction props (`Sprites/Props/props.json`). Design notes: packages/stage-studio/ITEMS_PLAN.md.
 */

export type PlaceableStatus = 'draft' | 'production';
export type PlaceableContext = 'world' | 'town' | 'building' | 'cave';

/** Palette roles of a procedural placeable (missing roles come from the archetype's epoch palette). */
export interface PlaceablePalette {
  main?: string;
  trim?: string;
  accent?: string;
  detail?: string;
}

export interface PlaceableProcedural {
  /** Archetype id (packages/stage-studio/src/placeableShapes.ts → placeableArchetypes()). */
  archetype: string;
  params: Record<string, number | string | boolean>;
  palette: PlaceablePalette;
  seed?: string;
}

/** Per-epoch override of the look (only what differs from the base). */
export interface PlaceableEpochVisual {
  mode?: 'procedural' | 'sprite';
  procedural?: Partial<PlaceableProcedural>;
  sprite?: string;
  stateSprites?: Record<string, string>;
}

export interface PlaceableVisual {
  mode: 'procedural' | 'sprite';
  /** standee = one card on a slotted foot; slotted = cards crossing on the centre line; stacked = parallel layers. */
  form: 'standee' | 'slotted' | 'stacked';
  cards: [number, number];
  /** Same meaning as foliage cutouts: how far the card bends (0 = rigid) and the rigid share at the base. */
  flex: number;
  trunk: number;
  /** Whether the world builder may mirror it (signs with text should not). */
  flip: boolean;
  procedural?: PlaceableProcedural;
  /** Sprite mode: base image, path under the sprite roots without `.png`. */
  sprite?: string;
  /** Sprite mode: one image per interaction state that looks different (e.g. `open`). */
  stateSprites?: Record<string, string>;
  /** Base centre of the image (0..1, y down from the top). */
  pivot?: [number, number];
  epochs?: Record<string, PlaceableEpochVisual>;
}

export interface PlaceablePlacement {
  /** `any`, or a weight per biome id. */
  biomes: 'any' | Record<string, number>;
  /** Epochs it appears in (art is required for these only). */
  epochs: string[];
  /** Relative weight among eligible items, 0..1. */
  frequency: number;
  /** Stage Studio bands it may scatter into (wild scene). */
  bands: string[];
  cluster: [number, number];
  /** Minimum distance to another copy, in units. */
  spacing: number;
  maxPerStage: number;
  near: string[];
  avoid: string[];
  town: { slots: string[] };
  /** Only present while these scenario flags hold (same shape as Stage Creator `when`). */
  when?: { flags: string[]; notFlags: string[] };
}

export interface PlaceableTrigger {
  eventId?: string;
  setsFlags?: string[];
  note?: string;
}

export interface PlaceableInteraction {
  /** Interaction kind id (placeable-catalogue.json → interactionKinds). */
  kind: string;
  params: Record<string, unknown>;
  initialState?: string;
  trigger?: PlaceableTrigger;
}

export interface PlaceableRequest {
  id: string;
  kind: 'art' | 'data' | 'unity' | 'batch';
  status: 'open' | 'done';
  createdAt: string;
  missing: string[];
  /** The prompt as sent (possibly edited). */
  prompt?: string;
  via?: 'copy' | 'download' | 'gemini';
  closedAt?: string;
  note?: string;
}

export interface PlaceableDefinition {
  schemaVersion: number;
  id: string;
  name: string;
  status: PlaceableStatus;
  contexts: PlaceableContext[];
  category: string;
  tags: string[];
  description: string;
  source: { kind: 'procedural' | 'image' | 'json' | 'agent' | 'foliage' | 'prop' | string; importedFrom?: string; createdAt?: string; requestId?: string };
  /** World units (1 u ≈ 1 m; Mortimer is 2.43 u). Width is the card width at mid height. */
  size: { height: [number, number]; width: number };
  visual: PlaceableVisual;
  /** Stage Creator grid (bricks) — world context. */
  footprint?: { w: number; d: number; blocksMovement: boolean };
  /** Town layouts (bricks) — town context. */
  sideView?: { w: number; h: number; mount: 'ground' | 'wall' | 'hang' | 'roof' | string };
  placement: PlaceablePlacement;
  interaction: PlaceableInteraction | null;
  requests: PlaceableRequest[];
  notes?: string;
}

export interface PlaceableParamSpec {
  type: 'int' | 'number' | 'bool' | 'text' | 'string' | 'enum' | 'ref' | 'flag';
  label?: string;
  min?: number;
  max?: number;
  default?: unknown;
  options?: string[];
  /** ref: events | cards | items | keyTags | npcs | stages | epochs */
  ref?: string;
  /** Needed before the item can go to production. */
  required?: boolean;
  /** Only required when another param has a value, e.g. `{ "reach": "item" }`. */
  requiredWhen?: Record<string, unknown>;
  hint?: string;
}

export interface PlaceableInteractionKind {
  id: string;
  label: string;
  icon?: string;
  description: string;
  params: Record<string, PlaceableParamSpec>;
  /** States the interaction moves through (first = initial). */
  states: string[];
  /** True when each state must look different (sprite items need an image per state). */
  visualStates: boolean;
  /** Puppet animation slot (animation_set.json). */
  animation?: string;
  /** What the game already has for it: a hot-spot type, a puzzle prefab, a puppet prop. */
  handoff?: { hotspot?: string; prefab?: string; puppetProp?: string; townSpot?: string };
  /** A `trigger` (event / flags / note) is required. */
  needsTrigger?: boolean;
  oneShot?: boolean;
}

export interface PlaceableCatalogueFile {
  schemaVersion: number;
  /** 1 brick in world units (town layouts and Stage Creator grids). */
  brickUnits: number;
  contexts: Array<{ id: string; label: string; enabled: boolean; description?: string }>;
  categories: Array<{ id: string; label: string; icon?: string }>;
  interactionKinds: PlaceableInteractionKind[];
  townSlots: Array<{ id: string; label: string; description: string }>;
  mounts: Array<{ id: string; label: string; description: string }>;
  nearTags: Array<{ id: string; label: string }>;
  avoidTags: Array<{ id: string; label: string }>;
  artStyle: { summary: string; rules: string[] };
}

/** Scatter settings per biome × scene (Stage Studio → Items → Dressing). */
export interface DressingScene {
  /** Chance that a placement slot gets an item, 0..1. */
  density: number;
  /** Distance between placement slots, in units (wild) or bricks (town). */
  spacing: number;
  /** Explicit weights; empty = every eligible item by its own placement rules. */
  entries: Array<{ id: string; weight: number }>;
}

export interface DressingFile {
  schemaVersion: number;
  biomes: Record<string, { wild?: DressingScene; town?: DressingScene }>;
}

/** A placeable put into a town layout by hand (`towns/<id>.json → props`). */
export interface TownLayoutProp {
  id: string;
  placeableId: string;
  /** Bricks from the left edge (continuous; the column is floor(x)). */
  x: number;
  /** Standing height (a surface at that column). */
  y: number;
  /** back = against the facades, street = behind the walking lane, front = foreground. */
  depth?: 'back' | 'street' | 'front';
  /** Wall / hanging mounts: bricks above the surface. */
  lift?: number;
  flip?: boolean;
  required?: boolean;
  chance?: number;
  state?: string;
}

// ---------------------------------------------------------------------------------------------
// World objects (Stage Studio → World Objects maker; data/master/BaseCampaign/world-objects.json,
// playground overlay data/playground/stage/world-objects.json). See
// packages/stage-studio/WORLD_OBJECTS_PLAN.md.
// ---------------------------------------------------------------------------------------------

/** Scale: 1 Stage Creator brick = 1 world unit. */
export type WorldObjectCategory =
  | 'container'
  | 'fence'
  | 'light'
  | 'marker'
  | 'clutter'
  | 'furniture'
  | 'structure'
  | 'mechanism'
  | 'landmark';

export type WorldObjectScope = 'generic' | 'monument' | 'town_monument' | 'epoch_landmark' | 'puzzle';

/** Catalogue the link points into: Stage Creator's stage-definitions.json groups, prefabs.json, or epochs.json landmarks. */
export type WorldObjectLinkCatalogue =
  | 'objects'
  | 'overlay'
  | 'specialObjects'
  | 'townBuildings'
  | 'connectorTypes'
  | 'hotspotTypes'
  | 'prefabs'
  | 'landmarks';

export interface WorldObjectLink {
  catalogue: WorldObjectLinkCatalogue;
  key: string;
  /** This object is the default visual for the key (one per key). */
  default?: boolean;
}

export interface WorldObjectMonumentLink {
  monumentId: string;
  role: 'hero' | 'support';
  scenarioIds?: string[];
}

/** Where a sprite came from (never contains an API key). */
export interface WorldObjectArtProvenance {
  origin: 'import' | 'ai' | 'bake';
  file?: string;
  model?: string;
  prompt?: string;
  promptVersion?: number;
  referenceImage?: string;
  createdAt?: string;
}

export interface WorldObjectProceduralSource {
  type: 'procedural';
  generator: string;
  params?: Record<string, unknown>;
  seed?: string;
}

export interface WorldObjectSpriteSource {
  type: 'sprite';
  /** Sprite path (without .png) under a sprite root, e.g. `WorldObjects/crate/base__default__1a2b3c4d`. */
  sprite: string;
  /** Per-state sprites (state id → sprite path); states without one use `sprite`. */
  states?: Record<string, string>;
  provenance?: WorldObjectArtProvenance;
}

export type WorldObjectSource = WorldObjectProceduralSource | WorldObjectSpriteSource;

export interface WorldObjectPalette {
  main?: string;
  dark?: string;
  light?: string;
  accent?: string;
  trim?: string;
  glow?: string;
}

export interface WorldObjectEpochVariant {
  /** `look` = base art + the epoch look (tint / overlay / rim); `swap` = its own art. */
  mode: 'look' | 'swap';
  label?: string;
  source?: WorldObjectSource;
  palette?: WorldObjectPalette;
}

export interface WorldObjectCondition {
  flags?: string[];
  notFlags?: string[];
}

export interface WorldObjectState {
  id: string;
  label?: string;
  /** Stage `when` flags that select this state in the game. */
  when?: WorldObjectCondition | null;
  /** Generator param overrides (procedural art), e.g. `{ open: 1 }`. */
  params?: Record<string, unknown>;
  /** The object is not there in this state (e.g. the harbor ship while the berth is empty). */
  hidden?: boolean;
}

export interface WorldObjectMotion {
  /** Bends with the wind / cursor (0…1). */
  sway?: number;
  /** Flame flicker (0…1). */
  flicker?: number;
  /** Bobbing on water (0…1). */
  bob?: number;
}

export interface WorldObjectEmission {
  color: string;
  /** 0…2. */
  amount: number;
}

export interface WorldObjectDefinition {
  id: string;
  label: string;
  category: WorldObjectCategory;
  scope: WorldObjectScope;
  status: 'draft' | 'production';
  description?: string;
  tags?: string[];
  links: WorldObjectLink[];
  monument?: WorldObjectMonumentLink | null;
  /** Bricks (= world units): w across, d in depth, h tall. */
  size: { w: number; d: number; h: number };
  /** Biome ids the object suits (`*` = any). */
  biomes?: string[];
  /** Fallback form; procedural generators decide their own form. Sprites are always standees. */
  form?: 'standee' | 'folded';
  source: WorldObjectSource;
  palette?: WorldObjectPalette;
  epochs?: Record<string, WorldObjectEpochVariant>;
  states?: WorldObjectState[];
  motion?: WorldObjectMotion;
  emission?: WorldObjectEmission | null;
  /** Standee base point as a fraction of the image ([0.5, 1] = bottom centre). */
  anchor?: [number, number];
  /** Set on merged loads: which file the definition came from. */
  origin?: DataOrigin;
}

export interface WorldObjectsFile {
  schemaVersion: 1;
  objects: WorldObjectDefinition[];
}
