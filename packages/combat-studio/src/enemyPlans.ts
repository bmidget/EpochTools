/**
 * Enemy sequence planning helpers (pure, deterministic given `random`).
 *
 * Enemies pick one authored pattern per turn. A pattern is eligible when its
 * `when` conditions hold, it fits in the enemy's slots, and `fits` says the
 * deck can play it under the chain rules (ready cards, valid order). The pick
 * is a seeded weighted choice.
 */
import type { EnemyPatternConfig, EnemyTelegraphMode } from '../../../shared/src/schemas.ts';

export interface PatternContext {
  patterns: EnemyPatternConfig[];
  slots: number;
  hpPercent: number;
  turn: number;
  opponentCursed: boolean;
  /** A curse could be placed on the opponent now. */
  canCurse: boolean;
  /** Deck can play these cards now (cooldowns, used-up) in a rule-valid order. */
  fits: (pattern: EnemyPatternConfig) => boolean;
  /** Uniform [0, 1). */
  random: () => number;
}

export function patternConditionsHold(p: EnemyPatternConfig, ctx: PatternContext): boolean {
  const w = p.when ?? {};
  if (w.hpBelowPercent !== undefined && !(ctx.hpPercent < w.hpBelowPercent)) return false;
  if (w.hpAbovePercent !== undefined && !(ctx.hpPercent > w.hpAbovePercent)) return false;
  if (w.everyNTurns !== undefined && w.everyNTurns > 0 && ctx.turn % w.everyNTurns !== 0) return false;
  if (w.opponentCursed !== undefined && w.opponentCursed !== ctx.opponentCursed) return false;
  if (w.canCurse !== undefined && w.canCurse !== ctx.canCurse) return false;
  if (w.minSlots !== undefined && ctx.slots < w.minSlots) return false;
  return true;
}

/** Seeded weighted pick among eligible patterns; null when none fits. */
export function chooseEnemyPattern(ctx: PatternContext): EnemyPatternConfig | null {
  const eligible = ctx.patterns.filter(
    (p) => p.cards.length > 0 && p.cards.length <= ctx.slots && patternConditionsHold(p, ctx) && ctx.fits(p)
  );
  if (eligible.length === 0) return null;
  const total = eligible.reduce((sum, p) => sum + Math.max(0, p.weight ?? 1), 0);
  if (total <= 0) return eligible[0]!;
  let roll = ctx.random() * total;
  for (const p of eligible) {
    roll -= Math.max(0, p.weight ?? 1);
    if (roll < 0) return p;
  }
  return eligible[eligible.length - 1]!;
}

/**
 * Which planned cards the player can't see.
 * Modes: 'full' (all), 'next' (first only), 'final' (last only), 'none' (no card faces).
 * A card with `conceals` hides everything after it, whatever the mode.
 */
export function telegraphHidden(mode: EnemyTelegraphMode, conceals: boolean[]): boolean[] {
  const n = conceals.length;
  const firstConcealer = conceals.findIndex(Boolean);
  return conceals.map((_, i) => {
    if (firstConcealer >= 0 && i > firstConcealer) return true;
    if (mode === 'none') return true;
    if (mode === 'next') return i > 0;
    if (mode === 'final') return i < n - 1;
    return false;
  });
}
