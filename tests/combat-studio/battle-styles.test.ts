import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { SPIRE_CARDS, buildSpireBattleStyleSetup } from '../../shared/src/battleStyles.ts';
import { DataRepository } from '../../shared/src/repository.ts';
import { CombatEngine } from '../../packages/combat-studio/src/engine.ts';
import { createCombatStudioServer } from '../../packages/combat-studio/src/server.ts';

function copyDir(src: string, dst: string): void {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

describe('Battle Styles (separate saveable setups: main & spire)', () => {
  it('references main as the active setup and ships spire with 42 energy-deck cards', () => {
    const repo = new DataRepository(process.cwd());
    assert.equal(repo.getActiveBattleStyleId(), 'main');

    const styles = repo.listBattleStyles();
    const main = styles.find((s) => s.id === 'main');
    const spire = styles.find((s) => s.id === 'spire');
    assert.ok(main && main.active, 'main is active');
    assert.ok(spire && !spire.active, 'spire is available');
    assert.equal(spire.cardCount, SPIRE_CARDS.length);
    assert.ok(spire.cardCount >= 40);

    // Ensure every spire card has a unique, non-empty name
    const seen = new Set<string>();
    for (const c of SPIRE_CARDS) {
      assert.ok(c.name.trim().length > 0, `Card "${c.id}" should have a non-empty name`);
      assert.equal(seen.has(c.name.toLowerCase()), false, `Card name "${c.name}" should be unique`);
      seen.add(c.name.toLowerCase());
    }
  });

  it('loads spire and runs a full battle in CombatEngine', () => {
    const repo = new DataRepository(process.cwd());
    const spireBundle = repo.loadScope('merged', 'spire');
    assert.equal(spireBundle.battleStyleId, 'spire');
    assert.equal(spireBundle.manifest.executionMode, 'energy');
    assert.equal(spireBundle.cards.cards.length, SPIRE_CARDS.length);

    const engine = new CombatEngine(spireBundle);
    const { state, rng } = engine.createBattle({
      leftItemId: 'spire_crimson_blade',
      rightItemId: 'spire_iron_buckler',
      enemyIds: ['minion_crag_crawler'],
      seed: 'SPIRE_01',
      config: { executionMode: 'energy', deckMode: 'shuffled' },
    });
    const result = engine.autoPlayBattle(state, rng, { timeline: true });
    assert.ok(result.turns >= 1);
    assert.equal(typeof result.victory, 'boolean');
  });

  it('saves, lists, and switches battle styles via DataRepository and HTTP API', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-battle-styles-'));
    try {
      copyDir(path.resolve('data/master'), path.join(tmp, 'data', 'master'));
      const repo = new DataRepository(tmp);
      const server = createCombatStudioServer(tmp);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      try {
        const listRes = await (await fetch(`${base}/api/battle-styles`)).json();
        assert.equal(listRes.activeStyleId, 'main');
        assert.ok(listRes.styles.some((s: { id: string }) => s.id === 'spire'));

        const custom = buildSpireBattleStyleSetup();
        custom.manifest = { ...custom.manifest, id: 'custom_spire', name: 'Custom Spire Variant' };
        const putRes = await fetch(`${base}/api/battle-styles/custom_spire`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(custom),
        });
        assert.equal(putRes.status, 200);

        const campSpire = await (await fetch(`${base}/api/campaign?style=custom_spire`)).json();
        assert.equal(campSpire.battleStyleId, 'custom_spire');
        assert.equal(campSpire.cards.cards.length, SPIRE_CARDS.length);

        const actRes = await fetch(`${base}/api/battle-styles/active`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ styleId: 'spire', target: 'playground' }),
        });
        assert.equal(actRes.status, 200);
        assert.equal(repo.getActiveBattleStyleId(), 'spire');
      } finally {
        server.closeAllConnections?.();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
