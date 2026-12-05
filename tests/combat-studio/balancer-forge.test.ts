import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadCampaign, resolveDefaultCampaignDir } from '../../shared/src/loader.ts';
import { DataRepository } from '../../shared/src/repository.ts';
import { CombatEngine } from '../../packages/combat-studio/src/engine.ts';
import { validateCardDraft } from '../../packages/combat-studio/src/forge.ts';
import { createCombatStudioServer } from '../../packages/combat-studio/src/server.ts';

describe('Auto-play follows the sequence rules (balancer + auto-runs)', () => {
  const engine = new CombatEngine(loadCampaign(resolveDefaultCampaignDir()));
  const grammarOf = (id: string) => {
    const card = loadCampaign(resolveDefaultCampaignDir()).cards.cards.find((c) => c.id === id)!;
    return engine.describeSequenceGrammar(card);
  };
  const battle = (utilityCardIds?: string[]) => {
    const { state, rng } = engine.createBattle({
      leftItemId: 'wind_bellows',
      rightItemId: 'ricochet_shield',
      utilityCardIds,
      enemyIds: ['boss_tusk_titan'],
      seed: 'RULES_AUTOPLAY',
    });
    return engine.autoPlayBattle(state, rng, { timeline: true });
  };

  it('turns both rules on by default', () => {
    const { state } = engine.createBattle({ enemyIds: ['minion_crag_crawler'], seed: 'X' });
    assert.equal(state.config.finisherEndsSequence, true);
    assert.equal(state.config.consumeOneOffs, true);
  });

  it('never plays a card after a Finisher unless it can follow one', () => {
    const summary = battle();
    assert.ok(summary.timeline && summary.timeline.length > 0);
    for (const turn of summary.timeline!) {
      const end = turn.plays.findIndex((p) => p.chainEnded);
      if (end < 0) continue;
      for (const p of turn.plays.slice(end + 1)) {
        assert.equal(grammarOf(p.cardId).before, 'double', `turn ${turn.turn}: ${p.cardId} after a Finisher`);
      }
    }
  });

  it('respects cooldowns across turns (no cooldown-breakers in this loadout)', () => {
    const summary = battle([]); // no one-offs -> nothing can break a cooldown
    const playedOn = new Map<string, number[]>();
    for (const turn of summary.timeline!) {
      for (const p of turn.plays) playedOn.set(p.cardId, [...(playedOn.get(p.cardId) ?? []), turn.turn]);
    }
    for (const [cardId, turns] of playedOn) {
      const cd = grammarOf(cardId).cooldown;
      const unique = [...new Set(turns)];
      assert.equal(unique.length, turns.length, `${cardId} played twice in one turn`);
      for (let i = 1; i < unique.length; i++) {
        assert.ok(unique[i]! - unique[i - 1]! > cd, `${cardId} (cooldown ${cd}) replayed on turns ${unique[i - 1]} and ${unique[i]}`);
      }
    }
  });

  it('uses each one-off at most once per battle', () => {
    const summary = battle();
    const counts: Record<string, number> = {};
    for (const turn of summary.timeline!) for (const p of turn.plays) if (p.side === 'utility') counts[p.cardId] = (counts[p.cardId] ?? 0) + 1;
    for (const [id, n] of Object.entries(counts)) assert.equal(n, 1, `${id} used ${n} times`);
  });
});

describe('Card Forge validation', () => {
  const good = {
    id: 'pg_ok', name: 'Ok', cost: 1, category: 'ItemCard', tags: ['Attack'], xpToUpgrade: 3,
    effects: [{ type: 'Damage', value: 5, target: 'SingleEnemy' }], sequence: { link: 'Linker', cooldown: 1 },
  };
  it('accepts a complete card', () => assert.deepEqual(validateCardDraft(good), []));
  it('reports bad ids, missing names, bad effects and roles', () => {
    const issues = validateCardDraft({
      ...good, id: 'Bad Id', name: '', effects: [{ type: '', value: 'x' }], sequence: { link: 'Closer', cooldown: -1 },
    });
    assert.ok(issues.some((i) => i.startsWith('id must')));
    assert.ok(issues.some((i) => i.startsWith('name is required')));
    assert.ok(issues.some((i) => i.startsWith('effects[0].type')));
    assert.ok(issues.some((i) => i.startsWith('effects[0].value')));
    assert.ok(issues.some((i) => i.startsWith('effects[0].target')));
    assert.ok(issues.some((i) => i.startsWith('sequence.link')));
    assert.ok(issues.some((i) => i.startsWith('sequence.cooldown')));
    assert.deepEqual(validateCardDraft([]), ['Card must be a JSON object.']);
  });
});

describe('Combat Studio — Balancer & Forge HTTP API', () => {
  async function withServer(root: string, fn: (baseUrl: string) => Promise<void>) {
    const warn = console.warn;
    console.warn = () => {}; // temp roots have no node_modules (icon fallback warning)
    const server = createCombatStudioServer(root);
    console.warn = warn;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    try {
      await fn(`http://127.0.0.1:${addr.port}`);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  }
  const post = (url: string, body: unknown) =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('serves the studio catalog with sequence grammar and enemies by faction', async () => {
    await withServer(process.cwd(), async (base) => {
      const cat = (await (await fetch(`${base}/api/studio`)).json()) as {
        cards: Array<{ id: string; grammar: { after: string }; origin: string }>;
        factions: Array<{ enemies: Array<{ id: string; boss: boolean }> }>;
        utilityCardIds: string[];
      };
      assert.equal(cat.cards.find((c) => c.id === 'updraft_burst')?.grammar.after, 'prohibit');
      assert.ok(cat.cards.some((c) => c.origin === 'playground'));
      assert.ok(cat.factions.every((f) => f.enemies.some((e) => e.boss)));
      assert.ok(cat.utilityCardIds.length > 0);
    });
  });

  it('previews a card draft with grammar and issues', async () => {
    await withServer(process.cwd(), async (base) => {
      const ok = (await (await post(`${base}/api/card-preview`, {
        id: 'pg_x', name: 'X', cost: 0, category: 'ItemCard', tags: [], xpToUpgrade: 1,
        effects: [{ type: 'Damage', value: 3, target: 'SingleEnemy' }], sequence: { link: 'Opener', cooldown: 2 },
      })).json()) as { issues: string[]; grammar: { before: string; cooldown: number }; needsTarget: boolean };
      assert.deepEqual(ok.issues, []);
      assert.equal(ok.grammar.before, 'prohibit');
      assert.equal(ok.grammar.cooldown, 2);
      assert.equal(ok.needsTarget, true);
      const bad = (await (await post(`${base}/api/card-preview`, { id: 'NOPE' })).json()) as { issues: string[] };
      assert.ok(bad.issues.length > 0);
    });
  });

  it('returns an auto-play timeline for the battle replay', async () => {
    await withServer(process.cwd(), async (base) => {
      const sim = (await (await post(`${base}/api/simulate`, {
        leftItemId: 'wind_bellows', rightItemId: 'clockwork_spinner', enemyIds: ['minion_crag_crawler'], seed: 'TL',
      })).json()) as { turns: number; timeline: Array<{ turn: number; plays: unknown[]; after: { player: { hp: number } } }> };
      assert.equal(sim.timeline.length, sim.turns);
      assert.ok(sim.timeline[0]!.plays.length > 0);
    });
  });

  it('validates before saving and writes valid playground cards (temp data root)', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-forge-'));
    try {
      new DataRepository(process.cwd()).exportMasterToUnity(path.join(root, 'data', 'master', 'BaseCampaign'));
      await withServer(root, async (base) => {
        const bad = await post(`${base}/api/cards?target=playground`, { id: 'Bad Id', name: '' });
        assert.equal(bad.status, 400);
        const badJson = (await bad.json()) as { issues: string[] };
        assert.ok(badJson.issues.length > 0);
        assert.equal(fs.existsSync(path.join(root, 'data', 'playground', 'combat', 'cards.json')), false);

        const good = await post(`${base}/api/cards?target=playground`, {
          id: 'pg_forge_ok', name: 'Forge Ok', cost: 1, category: 'ItemCard', tags: ['Attack'], xpToUpgrade: 3,
          effects: [{ type: 'Damage', value: 4, target: 'SingleEnemy' }],
        });
        assert.equal(good.status, 200);
        const saved = JSON.parse(fs.readFileSync(path.join(root, 'data', 'playground', 'combat', 'cards.json'), 'utf8')) as {
          cards: Array<{ id: string; origin: string }>;
        };
        assert.deepEqual(saved.cards.map((c) => [c.id, c.origin]), [['pg_forge_ok', 'playground']]);
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
