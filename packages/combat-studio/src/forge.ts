/**
 * Balancer & Forge — server-side helpers for the Combat Studio's second tab:
 * the catalog the UI renders cards from, card-draft validation (used by the
 * live preview and before saving) and the live card preview.
 */
import type { CampaignBundle, CardDefinition } from '../../../shared/src/schemas.ts';
import { cardNeedsTarget } from './arena.ts';
import { CombatEngine } from './engine.ts';

const CARD_ID_PATTERN = /^[a-z0-9_]+$/;
const LINK_ROLES = ['Opener', 'Linker', 'Finisher', 'OneOff'];

/** `GET /api/studio`: cards (with sequence grammar), items, one-offs and enemies by faction. */
export function getStudioCatalog(bundle: CampaignBundle) {
  const engine = new CombatEngine(bundle);
  const seqConfig = (id: string) => bundle.sequenceEnemies?.enemies.find((e) => e.id === id);
  return {
    defaultSlots: engine.defaultPlayerSlots(),
    enemyCards: (bundle.enemyCards?.cards ?? []).map((card) => ({
      ...card,
      origin: card.origin ?? 'master',
      grammar: engine.describeSequenceGrammar(card),
      needsTarget: false,
    })),
    cards: bundle.cards.cards.map((card) => ({
      ...card,
      origin: card.origin ?? 'master',
      grammar: engine.describeSequenceGrammar(card),
      needsTarget: cardNeedsTarget(card),
    })),
    items: bundle.items.items.map((i) => ({
      id: i.id,
      name: i.name,
      origin: i.origin ?? 'master',
      description: i.description,
      cardPackIds: i.cardPackIds,
    })),
    utilityCardIds: bundle.manifest.startingSeedRules.startingUtilityCardIds,
    factions: bundle.factions.factions.map((f) => ({
      id: f.id,
      name: f.name,
      origin: f.origin ?? 'master',
      enemies: [...f.minions.map((m) => ({ ...m, boss: false })), { ...f.boss, boss: true }].map((e) => ({
        id: e.id,
        name: e.name,
        maxHp: e.maxHp,
        boss: e.boss,
        intents: e.intents,
        levels: seqConfig(e.id)?.levels ?? [],
        hasDeck: (seqConfig(e.id)?.deck ?? []).length > 0,
      })),
    })),
  };
}

/** Structural checks for a card draft. Returns human-readable issues (empty = OK). */
export function validateCardDraft(raw: unknown): string[] {
  const issues: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['Card must be a JSON object.'];
  const c = raw as Record<string, unknown>;
  if (typeof c['id'] !== 'string' || !CARD_ID_PATTERN.test(c['id'])) {
    issues.push('id must use lowercase letters, digits and underscores (e.g. pg_my_card).');
  }
  if (typeof c['name'] !== 'string' || c['name'].trim() === '') issues.push('name is required.');
  for (const key of ['cost', 'xpToUpgrade']) {
    if (typeof c[key] !== 'number' || !Number.isFinite(c[key] as number)) issues.push(`${key} must be a number.`);
  }
  if (typeof c['category'] !== 'string' || c['category'] === '') issues.push('category is required.');
  if (!Array.isArray(c['tags']) || !(c['tags'] as unknown[]).every((t) => typeof t === 'string')) {
    issues.push('tags must be a list of strings.');
  }
  if (!Array.isArray(c['effects'])) {
    issues.push('effects must be a list.');
  } else {
    (c['effects'] as unknown[]).forEach((e, i) => {
      const eff = e as Record<string, unknown> | null;
      if (!eff || typeof eff['type'] !== 'string' || eff['type'] === '') issues.push(`effects[${i}].type is required.`);
      if (!eff || typeof eff['value'] !== 'number') issues.push(`effects[${i}].value must be a number.`);
      if (!eff || typeof eff['target'] !== 'string') issues.push(`effects[${i}].target is required.`);
    });
  }
  const seq = c['sequence'] as Record<string, unknown> | undefined;
  if (seq !== undefined) {
    if (!seq || typeof seq !== 'object') {
      issues.push('sequence must be an object.');
    } else {
      if (seq['link'] !== undefined && !LINK_ROLES.includes(seq['link'] as string)) {
        issues.push(`sequence.link must be one of ${LINK_ROLES.join(', ')}.`);
      }
      if (seq['cooldown'] !== undefined && !(typeof seq['cooldown'] === 'number' && seq['cooldown'] >= 0)) {
        issues.push('sequence.cooldown must be 0 or more.');
      }
    }
  }
  return issues;
}

/** `POST /api/card-preview`: grammar (for the bands) + validation issues for a draft. */
export function previewCardDraft(bundle: CampaignBundle, raw: unknown) {
  const issues = validateCardDraft(raw);
  const card = raw as CardDefinition;
  const safe: CardDefinition = {
    ...card,
    tags: Array.isArray(card?.tags) ? card.tags : [],
    effects: Array.isArray(card?.effects) ? card.effects : [],
  };
  const engine = new CombatEngine(bundle);
  return {
    issues,
    grammar: engine.describeSequenceGrammar(safe),
    needsTarget: cardNeedsTarget(safe),
    exists: bundle.cards.cards.some((c) => c.id === card?.id),
  };
}
