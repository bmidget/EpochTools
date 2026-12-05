import type {
  CampaignBundle,
  DeckMode,
  ExecutionMode,
} from '../../../shared/src/schemas.ts';
import { CombatEngine, type CombatConfig, type CombatSummary } from './engine.ts';

export interface LoadoutSpec {
  id: string;
  label: string;
  leftItemId?: string;
  rightItemId?: string;
  utilityCardIds?: string[];
}

export interface CardImpactMetric {
  cardId: string;
  totalPlays: number;
  avgPlaysPerBattle: number;
  totalDamage: number;
  avgDamagePerPlay: number;
}

export interface BalanceRunResult {
  loadoutId: string;
  factionId: string;
  enemyId: string;
  executionMode: ExecutionMode;
  deckMode: DeckMode;
  iterations: number;
  winRate: number;
  stalemateRate: number;
  infiniteLoopCount: number;
  avgTurns: number;
  avgTurnsToKill: number;
  avgPlayerHpRemaining: number;
  avgCombosPerFight: number;
  cardMetrics: CardImpactMetric[];
  warnings: string[];
}

export interface BalanceMatrixReport {
  generatedAt: string;
  campaignId: string;
  results: BalanceRunResult[];
  globalWarnings: string[];
}

export class CombatBalancer {
  private readonly bundle: CampaignBundle;
  private readonly engine: CombatEngine;

  constructor(bundle: CampaignBundle) {
    this.bundle = bundle;
    this.engine = new CombatEngine(bundle);
  }

  public runMonteCarlo(params: {
    loadout: LoadoutSpec;
    enemyIds: string[];
    factionId: string;
    iterations: number;
    baseSeed?: string;
    config?: Partial<CombatConfig>;
    /** Level per enemy (sets enemy slots / HP). */
    enemyLevels?: number[];
    /** Curses the player starts each battle with. */
    startingCurses?: string[];
  }): BalanceRunResult {
    const iterations = Math.max(1, params.iterations);
    const baseSeed = params.baseSeed ?? 'MC_BALANCER';
    const executionMode: ExecutionMode =
      params.config?.executionMode ?? this.bundle.manifest.executionMode ?? 'sequence';
    const deckMode: DeckMode =
      params.config?.deckMode ??
      this.bundle.manifest.deckMode ??
      (executionMode === 'energy' ? 'shuffled' : 'all_available');

    let wins = 0;
    let stalemates = 0;
    let infiniteLoops = 0;
    let totalTurns = 0;
    let totalKillTurns = 0;
    let totalHpRemaining = 0;
    let totalCombos = 0;
    const playTotals: Record<string, number> = {};
    const dmgTotals: Record<string, number> = {};

    for (let i = 0; i < iterations; i++) {
      const seed = `${baseSeed}:${params.loadout.id}:${params.factionId}:${i}`;
      const { state, rng } = this.engine.createBattle({
        leftItemId: params.loadout.leftItemId,
        rightItemId: params.loadout.rightItemId,
        utilityCardIds: params.loadout.utilityCardIds,
        enemyIds: params.enemyIds,
        enemyLevels: params.enemyLevels,
        startingCurses: params.startingCurses,
        seed,
        config: {
          ...params.config,
          executionMode,
          deckMode,
        },
      });

      const summary: CombatSummary = this.engine.autoPlayBattle(state, rng);
      if (summary.victory) {
        wins += 1;
        totalKillTurns += summary.turns;
      }
      if (summary.stalemate) stalemates += 1;
      if (summary.infiniteLoopDetected) infiniteLoops += 1;
      totalTurns += summary.turns;
      totalHpRemaining += summary.playerHpRemaining;
      totalCombos += summary.combosTriggered;

      for (const [cardId, count] of Object.entries(summary.cardPlayCounts)) {
        playTotals[cardId] = (playTotals[cardId] ?? 0) + count;
      }
      for (const [cardId, dmg] of Object.entries(summary.cardDamageContributions)) {
        dmgTotals[cardId] = (dmgTotals[cardId] ?? 0) + dmg;
      }
    }

    const cardMetrics: CardImpactMetric[] = Object.keys(playTotals)
      .sort()
      .map((cardId) => {
        const totalPlays = playTotals[cardId] ?? 0;
        const totalDamage = dmgTotals[cardId] ?? 0;
        return {
          cardId,
          totalPlays,
          avgPlaysPerBattle: Number((totalPlays / iterations).toFixed(2)),
          totalDamage,
          avgDamagePerPlay: totalPlays > 0 ? Number((totalDamage / totalPlays).toFixed(2)) : 0,
        };
      });

    const winRate = wins / iterations;
    const stalemateRate = stalemates / iterations;
    const warnings: string[] = [];

    if (infiniteLoops > 0) {
      warnings.push(
        `INFINITE_LOOP_RISK: ${infiniteLoops}/${iterations} runs hit sequence/turn cap.`
      );
    }
    if (winRate < 0.25) {
      warnings.push(
        `LOW_WIN_RATE: ${(winRate * 100).toFixed(1)}% win rate for loadout '${params.loadout.id}' vs '${params.enemyIds.join(',')}'.`
      );
    }
    if (winRate > 0.98 && params.enemyIds.some((id) => id.startsWith('boss_'))) {
      warnings.push(
        `TRIVIAL_BOSS: ${(winRate * 100).toFixed(1)}% win rate against boss '${params.enemyIds.join(',')}'.`
      );
    }

    return {
      loadoutId: params.loadout.id,
      factionId: params.factionId,
      enemyId: params.enemyIds.join('+'),
      executionMode,
      deckMode,
      iterations,
      winRate: Number(winRate.toFixed(4)),
      stalemateRate: Number(stalemateRate.toFixed(4)),
      infiniteLoopCount: infiniteLoops,
      avgTurns: Number((totalTurns / iterations).toFixed(2)),
      avgTurnsToKill: wins > 0 ? Number((totalKillTurns / wins).toFixed(2)) : 0,
      avgPlayerHpRemaining: Number((totalHpRemaining / iterations).toFixed(2)),
      avgCombosPerFight: Number((totalCombos / iterations).toFixed(2)),
      cardMetrics,
      warnings,
    };
  }

  public runDefaultMatrix(iterationsPerPair = 20): BalanceMatrixReport {
    const items = this.bundle.items.items;
    const loadouts: LoadoutSpec[] = [];
    if (items.length >= 2) {
      loadouts.push({
        id: `${items[0]!.id}+${items[1]!.id}`,
        label: `${items[0]!.name} + ${items[1]!.name}`,
        leftItemId: items[0]!.id,
        rightItemId: items[1]!.id,
      });
    } else if (items.length === 1) {
      loadouts.push({
        id: items[0]!.id,
        label: items[0]!.name,
        leftItemId: items[0]!.id,
      });
    }

    const results: BalanceRunResult[] = [];
    const globalWarnings: string[] = [];

    for (const loadout of loadouts) {
      for (const faction of this.bundle.factions.factions) {
        if (faction.minions.length > 0) {
          const minionRes = this.runMonteCarlo({
            loadout,
            factionId: faction.id,
            enemyIds: [faction.minions[0]!.id],
            iterations: iterationsPerPair,
          });
          results.push(minionRes);
          globalWarnings.push(...minionRes.warnings);
        }
        const bossRes = this.runMonteCarlo({
          loadout,
          factionId: faction.id,
          enemyIds: [faction.boss.id],
          iterations: iterationsPerPair,
        });
        results.push(bossRes);
        globalWarnings.push(...bossRes.warnings);
      }
    }

    return {
      generatedAt: new Date().toISOString(),
      campaignId: this.bundle.manifest.campaignId,
      results,
      globalWarnings,
    };
  }
}
