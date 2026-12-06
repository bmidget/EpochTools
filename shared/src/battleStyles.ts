import type {
  BattleStyleSetup,
  CardDefinition,
  CardEffect,
  CombosFile,
  ItemDefinition,
  SequenceRulesFile,
  StatusDefinition,
} from './schemas.ts';

function spireCard(
  id: string,
  name: string,
  cost: number,
  tags: string[],
  effects: CardEffect[],
  upgradedEffects: CardEffect[],
  opts: {
    oneOff?: boolean;
    category?: CardDefinition['category'];
    link?: 'Opener' | 'Linker' | 'Finisher';
    cooldown?: number;
    targetType?: string;
  } = {}
): CardDefinition {
  return {
    id,
    name,
    cost,
    energyCost: cost,
    category: opts.category ?? 'ItemCard',
    ...(opts.oneOff ? { cardLifecycle: 'OneOff', consumeOnPlay: true } : {}),
    ...(opts.targetType ? { targetType: opts.targetType } : {}),
    tags,
    effects,
    xpToUpgrade: 3,
    upgradedEffects,
    sequence: {
      link: opts.link ?? (opts.oneOff ? 'Finisher' : 'Linker'),
      cooldown: opts.cooldown ?? 1,
    },
  };
}

/**
 * 40 Ironclad-inspired cards for the `spire` battle style using original, non-proprietary names.
 */
export const SPIRE_CARDS: CardDefinition[] = [
  // Starter / Basic equivalents
  spireCard(
    'spire_crimson_slash',
    'Crimson Slash',
    1,
    ['Attack'],
    [{ type: 'Damage', value: 6, target: 'SingleEnemy' }],
    [{ type: 'Damage', value: 9, target: 'SingleEnemy' }],
    { category: 'BasicCard', link: 'Linker', cooldown: 0 }
  ),
  spireCard(
    'spire_guard_stance',
    'Guard Stance',
    1,
    ['Defense'],
    [{ type: 'Block', value: 5, target: 'Self' }],
    [{ type: 'Block', value: 8, target: 'Self' }],
    { category: 'BasicCard', link: 'Opener', cooldown: 0 }
  ),
  spireCard(
    'spire_sunder_blow',
    'Sunder Blow',
    2,
    ['Attack', 'Debuff'],
    [
      { type: 'Damage', value: 8, target: 'SingleEnemy' },
      { type: 'ApplyStatus', statusId: 'vulnerable', value: 2, target: 'SingleEnemy' },
    ],
    [
      { type: 'Damage', value: 10, target: 'SingleEnemy' },
      { type: 'ApplyStatus', statusId: 'vulnerable', value: 3, target: 'SingleEnemy' },
    ],
    { link: 'Opener' }
  ),

  // Common & Core Attacks
  spireCard(
    'spire_iron_cleave',
    'Iron Cleave',
    1,
    ['Attack', 'AoE'],
    [{ type: 'Damage', value: 8, target: 'AllEnemies' }],
    [{ type: 'Damage', value: 11, target: 'AllEnemies' }],
    { targetType: 'AllEnemies' }
  ),
  spireCard(
    'spire_hilt_blow',
    'Hilt Blow',
    1,
    ['Attack', 'Draw'],
    [
      { type: 'Damage', value: 9, target: 'SingleEnemy' },
      { type: 'Draw', value: 1, target: 'Self' },
    ],
    [
      { type: 'Damage', value: 10, target: 'SingleEnemy' },
      { type: 'Draw', value: 2, target: 'Self' },
    ]
  ),
  spireCard(
    'spire_twin_arc',
    'Twin Arc',
    1,
    ['Attack'],
    [{ type: 'Damage', value: 5, repeat: 2, target: 'SingleEnemy' }],
    [{ type: 'Damage', value: 7, repeat: 2, target: 'SingleEnemy' }]
  ),
  spireCard(
    'spire_heedless_swing',
    'Heedless Swing',
    1,
    ['Attack'],
    [{ type: 'Damage', value: 12, target: 'SingleEnemy' }],
    [{ type: 'Damage', value: 17, target: 'SingleEnemy' }]
  ),
  spireCard(
    'spire_heavy_impact',
    'Heavy Impact',
    2,
    ['Attack'],
    [{ type: 'Damage', value: 14, target: 'SingleEnemy' }],
    [{ type: 'Damage', value: 20, target: 'SingleEnemy' }],
    { link: 'Finisher' }
  ),
  spireCard(
    'spire_shield_slam',
    'Shield Slam',
    1,
    ['Attack', 'Defense'],
    [
      { type: 'Damage', value: 8, target: 'SingleEnemy' },
      { type: 'Block', value: 4, target: 'Self' },
    ],
    [
      { type: 'Damage', value: 12, target: 'SingleEnemy' },
      { type: 'Block', value: 6, target: 'Self' },
    ]
  ),
  spireCard(
    'spire_helm_smash',
    'Helm Smash',
    1,
    ['Attack', 'Stagger'],
    [
      { type: 'Damage', value: 9, target: 'SingleEnemy' },
      { type: 'StaggerDamage', value: 2, target: 'SingleEnemy' },
    ],
    [
      { type: 'Damage', value: 12, target: 'SingleEnemy' },
      { type: 'StaggerDamage', value: 3, target: 'SingleEnemy' },
    ]
  ),
  spireCard(
    'spire_shoulder_charge',
    'Shoulder Charge',
    2,
    ['Attack', 'Debuff'],
    [
      { type: 'Damage', value: 12, target: 'SingleEnemy' },
      { type: 'ApplyStatus', statusId: 'weak', value: 2, target: 'SingleEnemy' },
    ],
    [
      { type: 'Damage', value: 14, target: 'SingleEnemy' },
      { type: 'ApplyStatus', statusId: 'weak', value: 3, target: 'SingleEnemy' },
    ]
  ),
  spireCard(
    'spire_iron_bastion',
    'Iron Bastion',
    1,
    ['Attack', 'Defense'],
    [
      { type: 'Damage', value: 5, target: 'SingleEnemy' },
      { type: 'Block', value: 5, target: 'Self' },
    ],
    [
      { type: 'Damage', value: 7, target: 'SingleEnemy' },
      { type: 'Block', value: 7, target: 'Self' },
    ]
  ),
  spireCard(
    'spire_whirling_edge',
    'Whirling Edge',
    1,
    ['Attack'],
    [{ type: 'Damage', value: 3, repeat: 3, target: 'SingleEnemy' }],
    [{ type: 'Damage', value: 3, repeat: 4, target: 'SingleEnemy' }]
  ),
  spireCard(
    'spire_thunderous_clap',
    'Thunderous Clap',
    1,
    ['Attack', 'AoE', 'Debuff'],
    [
      { type: 'Damage', value: 4, target: 'AllEnemies' },
      { type: 'ApplyStatus', statusId: 'vulnerable', value: 1, target: 'AllEnemies' },
    ],
    [
      { type: 'Damage', value: 7, target: 'AllEnemies' },
      { type: 'ApplyStatus', statusId: 'vulnerable', value: 1, target: 'AllEnemies' },
    ],
    { targetType: 'AllEnemies' }
  ),
  spireCard(
    'spire_reckless_rush',
    'Reckless Rush',
    0,
    ['Attack'],
    [{ type: 'Damage', value: 7, target: 'SingleEnemy' }],
    [{ type: 'Damage', value: 10, target: 'SingleEnemy' }],
    { link: 'Opener' }
  ),
  spireCard(
    'spire_rising_blow',
    'Rising Blow',
    2,
    ['Attack', 'Debuff'],
    [
      { type: 'Damage', value: 13, target: 'SingleEnemy' },
      { type: 'ApplyStatus', statusId: 'weak', value: 1, target: 'SingleEnemy' },
      { type: 'ApplyStatus', statusId: 'vulnerable', value: 1, target: 'SingleEnemy' },
    ],
    [
      { type: 'Damage', value: 13, target: 'SingleEnemy' },
      { type: 'ApplyStatus', statusId: 'weak', value: 2, target: 'SingleEnemy' },
      { type: 'ApplyStatus', statusId: 'vulnerable', value: 2, target: 'SingleEnemy' },
    ]
  ),
  spireCard(
    'spire_carnage_cleaver',
    'Carnage Cleaver',
    2,
    ['Attack'],
    [{ type: 'Damage', value: 20, target: 'SingleEnemy' }],
    [{ type: 'Damage', value: 28, target: 'SingleEnemy' }],
    { link: 'Finisher' }
  ),
  spireCard(
    'spire_crushing_maul',
    'Crushing Maul',
    3,
    ['Attack'],
    [{ type: 'Damage', value: 32, target: 'SingleEnemy' }],
    [{ type: 'Damage', value: 42, target: 'SingleEnemy' }],
    { link: 'Finisher' }
  ),
  spireCard(
    'spire_sweeping_arc',
    'Sweeping Arc',
    2,
    ['Attack', 'AoE'],
    [{ type: 'Damage', value: 6, repeat: 2, target: 'AllEnemies' }],
    [{ type: 'Damage', value: 9, repeat: 2, target: 'AllEnemies' }],
    { targetType: 'AllEnemies', link: 'Finisher' }
  ),
  spireCard(
    'spire_bloodthirster',
    'Bloodthirster',
    1,
    ['Attack'],
    [
      { type: 'Damage', value: 2, target: 'Self' },
      { type: 'Damage', value: 15, target: 'SingleEnemy' },
    ],
    [
      { type: 'Damage', value: 2, target: 'Self' },
      { type: 'Damage', value: 20, target: 'SingleEnemy' },
    ]
  ),
  spireCard(
    'spire_rampaging_charge',
    'Rampaging Charge',
    1,
    ['Attack', 'Buff'],
    [
      { type: 'Damage', value: 8, target: 'SingleEnemy' },
      { type: 'ApplyStatus', statusId: 'strength', value: 1, target: 'Self' },
    ],
    [
      { type: 'Damage', value: 11, target: 'SingleEnemy' },
      { type: 'ApplyStatus', statusId: 'strength', value: 2, target: 'Self' },
    ]
  ),
  spireCard(
    'spire_severing_cut',
    'Severing Cut',
    2,
    ['Attack'],
    [{ type: 'Damage', value: 16, target: 'SingleEnemy' }],
    [{ type: 'Damage', value: 22, target: 'SingleEnemy' }]
  ),
  spireCard(
    'spire_scorched_earth',
    'Scorched Earth',
    2,
    ['Attack', 'AoE'],
    [{ type: 'Damage', value: 21, target: 'AllEnemies' }],
    [{ type: 'Damage', value: 28, target: 'AllEnemies' }],
    { targetType: 'AllEnemies', link: 'Finisher' }
  ),
  spireCard(
    'spire_reaping_scythe',
    'Reaping Scythe',
    2,
    ['Attack', 'AoE', 'Heal'],
    [
      { type: 'Damage', value: 4, target: 'AllEnemies' },
      { type: 'Heal', value: 4, target: 'Self' },
    ],
    [
      { type: 'Damage', value: 6, target: 'AllEnemies' },
      { type: 'Heal', value: 6, target: 'Self' },
    ],
    { oneOff: true, targetType: 'AllEnemies' }
  ),
  spireCard(
    'spire_pummel_flurry',
    'Pummel Flurry',
    1,
    ['Attack'],
    [{ type: 'Damage', value: 2, repeat: 4, target: 'SingleEnemy' }],
    [{ type: 'Damage', value: 2, repeat: 5, target: 'SingleEnemy' }],
    { oneOff: true }
  ),

  // Defense, Draw, Energy & Buffs
  spireCard(
    'spire_brace_up',
    'Brace Up',
    1,
    ['Defense', 'Draw'],
    [
      { type: 'Block', value: 8, target: 'Self' },
      { type: 'Draw', value: 1, target: 'Self' },
    ],
    [
      { type: 'Block', value: 11, target: 'Self' },
      { type: 'Draw', value: 1, target: 'Self' },
    ]
  ),
  spireCard(
    'spire_true_grit',
    'True Grit',
    1,
    ['Defense'],
    [{ type: 'Block', value: 7, target: 'Self' }],
    [{ type: 'Block', value: 9, target: 'Self' }]
  ),
  spireCard(
    'spire_ghostly_bulwark',
    'Ghostly Bulwark',
    1,
    ['Defense'],
    [{ type: 'Block', value: 10, target: 'Self' }],
    [{ type: 'Block', value: 13, target: 'Self' }]
  ),
  spireCard(
    'spire_power_through',
    'Power Through',
    1,
    ['Defense'],
    [{ type: 'Block', value: 15, target: 'Self' }],
    [{ type: 'Block', value: 20, target: 'Self' }]
  ),
  spireCard(
    'spire_entrench_wall',
    'Entrench Wall',
    2,
    ['Defense'],
    [{ type: 'Block', value: 14, target: 'Self' }],
    [{ type: 'Block', value: 20, target: 'Self' }]
  ),
  spireCard(
    'spire_adamant_ward',
    'Adamant Ward',
    2,
    ['Defense'],
    [{ type: 'Block', value: 30, target: 'Self' }],
    [{ type: 'Block', value: 40, target: 'Self' }],
    { oneOff: true }
  ),
  spireCard(
    'spire_cinder_ward',
    'Cinder Ward',
    2,
    ['Defense', 'Buff'],
    [
      { type: 'Block', value: 12, target: 'Self' },
      { type: 'ApplyStatus', statusId: 'thorns', value: 4, target: 'Self' },
    ],
    [
      { type: 'Block', value: 16, target: 'Self' },
      { type: 'ApplyStatus', statusId: 'thorns', value: 6, target: 'Self' },
    ]
  ),
  spireCard(
    'spire_battle_shout',
    'Battle Shout',
    0,
    ['Utility', 'Draw'],
    [{ type: 'Draw', value: 1, target: 'Self' }],
    [{ type: 'Draw', value: 2, target: 'Self' }],
    { oneOff: true, category: 'UtilityCard', link: 'Opener' }
  ),
  spireCard(
    'spire_war_cry',
    'War Cry',
    0,
    ['Utility', 'Draw'],
    [{ type: 'Draw', value: 3, target: 'Self' }],
    [{ type: 'Draw', value: 4, target: 'Self' }],
    { oneOff: true, category: 'UtilityCard', link: 'Opener' }
  ),
  spireCard(
    'spire_adrenaline_surge',
    'Adrenaline Surge',
    0,
    ['Utility', 'Energy'],
    [
      { type: 'Damage', value: 3, target: 'Self' },
      { type: 'GainEnergy', value: 2, target: 'Self' },
    ],
    [
      { type: 'Damage', value: 3, target: 'Self' },
      { type: 'GainEnergy', value: 3, target: 'Self' },
    ],
    { category: 'UtilityCard', link: 'Opener' }
  ),
  spireCard(
    'spire_seeing_crimson',
    'Seeing Crimson',
    1,
    ['Utility', 'Energy'],
    [{ type: 'GainEnergy', value: 2, target: 'Self' }],
    [{ type: 'GainEnergy', value: 3, target: 'Self' }],
    { oneOff: true, category: 'UtilityCard', link: 'Opener' }
  ),
  spireCard(
    'spire_offering_pact',
    'Offering Pact',
    0,
    ['Utility', 'Energy', 'Draw'],
    [
      { type: 'Damage', value: 6, target: 'Self' },
      { type: 'GainEnergy', value: 2, target: 'Self' },
      { type: 'Draw', value: 3, target: 'Self' },
    ],
    [
      { type: 'Damage', value: 6, target: 'Self' },
      { type: 'GainEnergy', value: 2, target: 'Self' },
      { type: 'Draw', value: 5, target: 'Self' },
    ],
    { oneOff: true, category: 'UtilityCard', link: 'Opener' }
  ),
  spireCard(
    'spire_burning_rage',
    'Burning Rage',
    1,
    ['Buff'],
    [{ type: 'ApplyStatus', statusId: 'strength', value: 2, target: 'Self' }],
    [{ type: 'ApplyStatus', statusId: 'strength', value: 3, target: 'Self' }],
    { oneOff: true, link: 'Opener' }
  ),
  spireCard(
    'spire_tempered_plating',
    'Tempered Plating',
    1,
    ['Defense', 'Buff'],
    [
      { type: 'Block', value: 4, target: 'Self' },
      { type: 'ApplyStatus', statusId: 'thorns', value: 2, target: 'Self' },
    ],
    [
      { type: 'Block', value: 6, target: 'Self' },
      { type: 'ApplyStatus', statusId: 'thorns', value: 3, target: 'Self' },
    ],
    { oneOff: true }
  ),
  spireCard(
    'spire_disarming_blow',
    'Disarming Blow',
    1,
    ['Debuff'],
    [{ type: 'ApplyStatus', statusId: 'weak', value: 2, target: 'SingleEnemy' }],
    [{ type: 'ApplyStatus', statusId: 'weak', value: 3, target: 'SingleEnemy' }],
    { oneOff: true }
  ),
  spireCard(
    'spire_spot_opening',
    'Spot Opening',
    1,
    ['Buff'],
    [{ type: 'ApplyStatus', statusId: 'strength', value: 3, target: 'Self' }],
    [{ type: 'ApplyStatus', statusId: 'strength', value: 4, target: 'Self' }]
  ),
  spireCard(
    'spire_limit_shatter',
    'Limit Shatter',
    1,
    ['Buff'],
    [{ type: 'ApplyStatus', statusId: 'strength', value: 3, target: 'Self' }],
    [{ type: 'ApplyStatus', statusId: 'strength', value: 5, target: 'Self' }],
    { oneOff: true }
  ),
];

export const SPIRE_ITEMS: ItemDefinition[] = [
  {
    id: 'spire_crimson_blade',
    name: 'Crimson Greatsword',
    description: 'Heavy ironblade built for relentless strikes and momentum.',
    durability: 20,
    handsRequired: 1,
    visualSprite: 'attack',
    triggers: [],
    cardPackIds: [
      'spire_crimson_slash',
      'spire_sunder_blow',
      'spire_iron_cleave',
      'spire_hilt_blow',
      'spire_twin_arc',
      'spire_heavy_impact',
      'spire_rising_blow',
      'spire_crushing_maul',
      'spire_rampaging_charge',
      'spire_reaping_scythe',
    ],
  },
  {
    id: 'spire_iron_buckler',
    name: 'Vanguard Buckler',
    description: 'Riveted tower shield that turns defense into crushing counter-blows.',
    durability: 20,
    handsRequired: 1,
    visualSprite: 'defend',
    triggers: [],
    cardPackIds: [
      'spire_guard_stance',
      'spire_brace_up',
      'spire_shield_slam',
      'spire_iron_bastion',
      'spire_true_grit',
      'spire_power_through',
      'spire_cinder_ward',
      'spire_adamant_ward',
      'spire_disarming_blow',
      'spire_tempered_plating',
    ],
  },
  {
    id: 'spire_ember_sigil',
    name: 'Ember Sigil',
    description: 'Scorched battle charm that trades vitality for explosive strength and energy.',
    durability: 15,
    handsRequired: 1,
    visualSprite: 'buff',
    triggers: [],
    cardPackIds: [
      'spire_burning_rage',
      'spire_spot_opening',
      'spire_limit_shatter',
      'spire_bloodthirster',
      'spire_adrenaline_surge',
      'spire_seeing_crimson',
      'spire_offering_pact',
      'spire_war_cry',
      'spire_scorched_earth',
      'spire_pummel_flurry',
    ],
  },
];

export const SPIRE_STATUSES: StatusDefinition[] = [
  {
    id: 'strength',
    name: 'Strength',
    description: 'Increases all attack damage dealt by +1 per stack.',
    icon: 'attack',
    colorHex: '#FF7043',
    isDebuff: false,
    triggers: [
      {
        id: 'strength_dmg_boost',
        event: 'OnBeforeDamageDealt',
        conditions: { sourceIsSelf: true },
        actions: [{ type: 'ModifyPendingValue', valueSource: 'stacks', modifyMode: 'add' }],
      },
    ],
  },
  {
    id: 'vulnerable',
    name: 'Vulnerable',
    description: 'Increases incoming damage taken by 50%. Decays by 1 at Turn End.',
    icon: 'stagger',
    colorHex: '#FFCA28',
    isDebuff: true,
    triggers: [
      {
        id: 'vulnerable_dmg_mult',
        event: 'OnBeforeDamageTaken',
        actions: [{ type: 'ModifyPendingValue', floatValue: 1.5, modifyMode: 'multiply' }],
      },
      {
        id: 'vulnerable_decay',
        event: 'OnTurnEnd',
        actions: [{ type: 'AddStacks', statusId: 'vulnerable', value: -1, target: 'Owner' }],
      },
    ],
  },
  {
    id: 'weak',
    name: 'Weak',
    description: 'Reduces outgoing damage dealt by 25%. Decays by 1 at Turn End.',
    icon: 'displace',
    colorHex: '#90A4AE',
    isDebuff: true,
    triggers: [
      {
        id: 'weak_dmg_mult',
        event: 'OnBeforeDamageDealt',
        conditions: { sourceIsSelf: true },
        actions: [{ type: 'ModifyPendingValue', floatValue: 0.75, modifyMode: 'multiply' }],
      },
      {
        id: 'weak_decay',
        event: 'OnTurnEnd',
        actions: [{ type: 'AddStacks', statusId: 'weak', value: -1, target: 'Owner' }],
      },
    ],
  },
  {
    id: 'thorns',
    name: 'Thorns',
    description: 'Deals damage back to attackers when hit.',
    icon: 'defend',
    colorHex: '#AB47BC',
    isDebuff: false,
    triggers: [
      {
        id: 'thorns_reflect',
        event: 'OnDamaged',
        actions: [{ type: 'DamageAttacker', valueSource: 'stacks' }],
      },
    ],
  },
];

export const SPIRE_COMBOS: CombosFile = { combos: [] };

export const SPIRE_RULES: SequenceRulesFile = {
  defaultItemCooldown: 1,
  emptyHandCardId: 'spire_crimson_slash',
  handFlow: {
    enabled: false,
    bonusPerStep: 0,
    maxStreak: 0,
    oneOffsKeepStreak: true,
  },
  maxPlaysPerCard: 10,
  curses: { max: 1 },
  maxStepsPerSequence: 40,
  applyCombos: false,
};

export function buildSpireBattleStyleSetup(): BattleStyleSetup {
  return {
    manifest: {
      id: 'spire',
      name: 'Spire (Ironclad-Inspired)',
      description: 'Energy-based deckbuilder battle style with 42 original Ironclad-inspired cards.',
      executionMode: 'energy',
      deckMode: 'shuffled',
      energyPerTurn: 3,
    },
    items: { items: SPIRE_ITEMS },
    cards: { cards: SPIRE_CARDS },
    combos: SPIRE_COMBOS,
    statuses: { statuses: SPIRE_STATUSES },
    sequenceRules: SPIRE_RULES,
    sequenceEnemies: { enemies: [] },
    enemyCards: { cards: [] },
  };
}
