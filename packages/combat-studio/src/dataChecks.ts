/**
 * Cross-reference integrity checks for sequence-battle data (player cards,
 * items, enemy decks/patterns/levels, enemy cards and curses, restrictions,
 * slot/curse settings). Complements shared/src/validator.ts, which covers the
 * campaign-wide references (epochs, quests, towns, puppets…).
 *
 * Uses the combat engine's own chain rules, so a pattern that the engine would
 * refuse to play is reported here too.
 */
import type { CampaignBundle, CardDefinition, CardEffect } from '../../../shared/src/schemas.ts';
import { CombatEngine } from './engine.ts';

export interface DataIssue {
  file: string;
  id?: string;
  message: string;
}

export const LINK_ROLES = ['Opener', 'Linker', 'Finisher', 'OneOff'] as const;
export const TELEGRAPH_MODES = ['full', 'next', 'final', 'none'] as const;
export const STRUCTURAL_TYPES = ['ChainLimit', 'CooldownTax', 'NoExtraPlays', 'BanTag'] as const;
export const CURSE_ENTRIES = ['first', 'last', 'middle'] as const;
export const CURSE_MOVEMENTS = ['static', 'advance'] as const;
export const PATTERN_CONDITIONS = ['hpBelowPercent', 'hpAbovePercent', 'everyNTurns', 'opponentCursed', 'canCurse', 'minSlots'] as const;

const ENEMY_SEQUENCES_FILE = 'SequenceBattle/enemies.json (+ playground enemy_sequences.json)';
const ENEMY_CARDS_FILE = 'SequenceBattle/enemy_cards.json (+ playground enemy_cards.json)';

export function checkSequenceData(bundle: CampaignBundle): DataIssue[] {
  const issues: DataIssue[] = [];
  const add = (file: string, message: string, id?: string) => issues.push({ file, message, ...(id ? { id } : {}) });
  const engine = new CombatEngine(bundle);

  const playerCards = new Map(bundle.cards.cards.map((c) => [c.id, c]));
  const enemyCards = new Map((bundle.enemyCards?.cards ?? []).map((c) => [c.id, c]));
  const factionEnemies = new Map<string, { maxHp: number }>();
  for (const f of bundle.factions.factions) {
    factionEnemies.set(f.boss.id, f.boss);
    for (const m of f.minions) factionEnemies.set(m.id, m);
  }

  // ---- settings ----
  const slots = bundle.manifest.startingSeedRules.sequenceSlots;
  if (slots !== undefined && !(Number.isInteger(slots) && slots >= 1)) {
    add('manifest.json', `startingSeedRules.sequenceSlots must be an integer >= 1 (got ${slots}).`);
  }
  const curseMax = bundle.sequenceRules?.curses?.max;
  if (curseMax !== undefined && !(Number.isInteger(curseMax) && curseMax >= 1)) {
    add('SequenceBattle/rules.json', `curses.max must be an integer >= 1 (got ${curseMax}).`);
  }

  // ---- effects that reference other cards ----
  const checkEffects = (file: string, card: CardDefinition, effects: CardEffect[] | undefined, where: string) => {
    for (const [i, eff] of (effects ?? []).entries()) {
      if (eff.type !== 'AddCard') continue;
      const target = eff.cardId ? enemyCards.get(eff.cardId) ?? playerCards.get(eff.cardId) : undefined;
      if (!eff.cardId || !target) {
        add(file, `${where}[${i}] AddCard references missing card '${eff.cardId ?? ''}'.`, card.id);
      } else if ((eff.to ?? 'opponent') === 'opponent' && !target.curse) {
        add(file, `${where}[${i}] AddCard to opponent must reference a curse card ('${eff.cardId}' has no curse config).`, card.id);
      }
    }
  };
  const checkCard = (file: string, card: CardDefinition) => {
    const seq = card.sequence as (CardDefinition['sequence'] & { effects?: CardEffect[] }) | undefined;
    if (seq?.link !== undefined && !(LINK_ROLES as readonly string[]).includes(seq.link)) {
      add(file, `sequence.link '${seq.link}' is not one of ${LINK_ROLES.join(', ')}.`, card.id);
    }
    if (seq?.cooldown !== undefined && !(typeof seq.cooldown === 'number' && seq.cooldown >= 0)) {
      add(file, `sequence.cooldown must be >= 0.`, card.id);
    }
    checkEffects(file, card, card.effects, 'effects');
    checkEffects(file, card, seq?.effects, 'sequence.effects');
    if (card.curse) {
      const c = card.curse;
      if (card.category !== 'CurseCard') add(file, `has a curse config but category is '${card.category}' (expected CurseCard).`, card.id);
      const enterOk =
        (CURSE_ENTRIES as readonly unknown[]).includes(c.enter) || (Number.isInteger(c.enter) && (c.enter as number) >= 1);
      if (!enterOk) add(file, `curse.enter must be first, last, middle or a slot number >= 1.`, card.id);
      if (c.movement !== undefined && !(CURSE_MOVEMENTS as readonly string[]).includes(c.movement)) {
        add(file, `curse.movement must be static or advance.`, card.id);
      }
      if (c.duration !== undefined && c.duration !== null && !(Number.isInteger(c.duration) && c.duration >= 1)) {
        add(file, `curse.duration must be null or an integer >= 1.`, card.id);
      }
    } else if (card.category === 'CurseCard') {
      add(file, `is a CurseCard without a curse config (enter slot).`, card.id);
    }
  };
  for (const card of bundle.cards.cards) checkCard('cards.json', card);
  for (const card of enemyCards.values()) checkCard(ENEMY_CARDS_FILE, card);

  // Ids must not collide between player and enemy cards (AddCard resolves both).
  for (const id of enemyCards.keys()) {
    if (playerCards.has(id)) add(ENEMY_CARDS_FILE, `enemy card id '${id}' also exists in cards.json.`, id);
  }

  // ---- items ----
  for (const item of bundle.items.items) {
    for (const cardId of item.cardPackIds) {
      if (!playerCards.has(cardId)) add('items.json', `cardPackIds references missing card '${cardId}'.`, item.id);
    }
  }

  // ---- enemy sequence configs ----
  for (const e of bundle.sequenceEnemies?.enemies ?? []) {
    if (!factionEnemies.has(e.id) && typeof e.maxHp !== 'number') {
      add(ENEMY_SEQUENCES_FILE, `'${e.id}' is not an enemy in any faction.`, e.id);
    }
    if (e.telegraph !== undefined && !(TELEGRAPH_MODES as readonly string[]).includes(e.telegraph)) {
      add(ENEMY_SEQUENCES_FILE, `telegraph '${e.telegraph}' is not one of ${TELEGRAPH_MODES.join(', ')}.`, e.id);
    }

    const levels = e.levels ?? [];
    const seen = new Set<number>();
    let last = 0;
    for (const lv of levels) {
      if (!(Number.isInteger(lv.level) && lv.level >= 1)) add(ENEMY_SEQUENCES_FILE, `level must be an integer >= 1.`, e.id);
      if (!(Number.isInteger(lv.slots) && lv.slots >= 1)) add(ENEMY_SEQUENCES_FILE, `level ${lv.level}: slots must be an integer >= 1.`, e.id);
      if (lv.maxHp !== undefined && !(Number.isInteger(lv.maxHp) && lv.maxHp > 0)) add(ENEMY_SEQUENCES_FILE, `level ${lv.level}: maxHp must be > 0.`, e.id);
      if (seen.has(lv.level)) add(ENEMY_SEQUENCES_FILE, `level ${lv.level} is listed twice.`, e.id);
      if (lv.level < last) add(ENEMY_SEQUENCES_FILE, `levels should be listed in ascending order.`, e.id);
      seen.add(lv.level);
      last = lv.level;
    }
    const maxSlots = levels.length ? Math.max(...levels.map((l) => l.slots)) : 1;

    const deckCounts = new Map<string, number>();
    for (const cardId of e.deck ?? []) {
      deckCounts.set(cardId, (deckCounts.get(cardId) ?? 0) + 1);
      if (!enemyCards.has(cardId)) add(ENEMY_SEQUENCES_FILE, `deck references missing enemy card '${cardId}'.`, e.id);
      else if (enemyCards.get(cardId)!.curse) add(ENEMY_SEQUENCES_FILE, `deck contains curse '${cardId}' (curses go to the opponent via AddCard).`, e.id);
    }

    const patternIds = new Set<string>();
    for (const p of e.patterns ?? []) {
      const where = `pattern '${p.id}'`;
      if (patternIds.has(p.id)) add(ENEMY_SEQUENCES_FILE, `${where} id is used twice.`, e.id);
      patternIds.add(p.id);
      if (!p.cards.length) add(ENEMY_SEQUENCES_FILE, `${where} has no cards.`, e.id);
      if (p.weight !== undefined && !(typeof p.weight === 'number' && p.weight >= 0)) add(ENEMY_SEQUENCES_FILE, `${where} weight must be >= 0.`, e.id);
      for (const key of Object.keys(p.when ?? {})) {
        if (!(PATTERN_CONDITIONS as readonly string[]).includes(key)) add(ENEMY_SEQUENCES_FILE, `${where} has unknown condition '${key}'.`, e.id);
      }
      const need = new Map<string, number>();
      for (const cardId of p.cards) need.set(cardId, (need.get(cardId) ?? 0) + 1);
      for (const [cardId, n] of need) {
        if ((deckCounts.get(cardId) ?? 0) < n) add(ENEMY_SEQUENCES_FILE, `${where} uses '${cardId}' ${n}x but the deck has ${deckCounts.get(cardId) ?? 0}.`, e.id);
      }
      const minSlots = p.when?.minSlots ?? 1;
      if (p.cards.length > maxSlots) add(ENEMY_SEQUENCES_FILE, `${where} needs ${p.cards.length} slots but the highest level has ${maxSlots} — it can never be played.`, e.id);
      if (minSlots > maxSlots) add(ENEMY_SEQUENCES_FILE, `${where} requires ${minSlots} slots but the highest level has ${maxSlots}.`, e.id);
      const cards = p.cards.map((id) => enemyCards.get(id)).filter((c): c is CardDefinition => c !== undefined);
      if (cards.length === p.cards.length && !engine.sequenceFollowsRules(cards)) {
        add(ENEMY_SEQUENCES_FILE, `${where} breaks the chain rules (${p.cards.join(' → ')}).`, e.id);
      }
    }

    const rules = [
      ...(e.structural ?? []),
      ...((e as { phases?: Array<{ structural?: Array<{ type: string; value?: number; tag?: string }> }> }).phases ?? []).flatMap((ph) => ph.structural ?? []),
    ];
    for (const r of rules) {
      if (!(STRUCTURAL_TYPES as readonly string[]).includes(r.type)) add(ENEMY_SEQUENCES_FILE, `unknown restriction type '${r.type}'.`, e.id);
      if ((r.type === 'ChainLimit' || r.type === 'CooldownTax') && !(typeof r.value === 'number' && r.value >= 0)) {
        add(ENEMY_SEQUENCES_FILE, `${r.type} needs a numeric value.`, e.id);
      }
      if (r.type === 'BanTag' && !r.tag) add(ENEMY_SEQUENCES_FILE, `BanTag needs a tag.`, e.id);
    }
  }
  return issues;
}
