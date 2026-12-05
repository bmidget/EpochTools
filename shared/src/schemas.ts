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
  height: number;
  footprint: number;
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
  hasFlag?: string;
}

export interface ExpressionMoodData {
  state: string;
  when?: ExpressionConditionData;
}

export interface ExpressionReactionData {
  event: string;
  state: string;
  duration?: number;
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
  views: Record<string, PuppetRigViewData>;
}

export interface PuppetDefinition {
  id: string;
  origin?: DataOrigin;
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

export interface CampaignBundle {
  campaignDir: string;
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
