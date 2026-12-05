/**
 * Interactions that create and read the data files, run against a temporary
 * copy of data/ (never the real files): loader, repository merge, playground /
 * master saves, the Studio HTTP routes that save and read, the engine using
 * saved data, and the Unity export.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadCampaign } from '../../shared/src/loader.ts';
import { DataRepository, MasterOnlyExportError } from '../../shared/src/repository.ts';
import type { CardDefinition } from '../../shared/src/schemas.ts';
import { CombatEngine } from '../../packages/combat-studio/src/engine.ts';
import { MASTER_DIR, makeTempDataRoot, postJson, readJson, removeTempDataRoot, withStudioServer } from './helpers.ts';

type CardsFile = { cards: Array<CardDefinition & { [key: string]: unknown }> };

const paths = (root: string) => ({
  masterCards: path.join(root, 'data', 'master', 'BaseCampaign', 'cards.json'),
  masterDir: path.join(root, 'data', 'master', 'BaseCampaign'),
  seqDir: path.join(root, 'data', 'master', 'BaseCampaign', 'SequenceBattle'),
  pgCards: path.join(root, 'data', 'playground', 'combat', 'cards.json'),
  pgItems: path.join(root, 'data', 'playground', 'combat', 'items.json'),
  pgEnemyCards: path.join(root, 'data', 'playground', 'combat', 'enemy_cards.json'),
  pgEnemySequences: path.join(root, 'data', 'playground', 'combat', 'enemy_sequences.json'),
  pgDir: path.join(root, 'data', 'playground'),
});

/** Runs `fn` with a fresh temp data root, always cleaned up. */
async function withTempData(fn: (root: string) => void | Promise<void>): Promise<void> {
  const root = makeTempDataRoot();
  try {
    await fn(root);
  } finally {
    removeTempDataRoot(root);
  }
}
const newCard = (id: string, extra: Partial<CardDefinition> = {}): CardDefinition => ({
  id,
  name: id,
  cost: 1,
  category: 'ItemCard',
  tags: ['Attack'],
  effects: [{ type: 'Damage', value: 7, target: 'SingleEnemy' }],
  xpToUpgrade: 3,
  sequence: { link: 'Linker', cooldown: 1 },
  ...extra,
});
const writeJson = (file: string, data: unknown) => fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');

describe('Reading — loader and repository', () => {
  it('loads the optional SequenceBattle files and works without enemy_cards.json', async () => {
    await withTempData((root) => {
      const p = paths(root);
      const full = loadCampaign(p.masterDir);
      assert.ok(full.sequenceRules && full.sequenceEnemies && full.enemyCards);
      fs.rmSync(path.join(p.seqDir, 'enemy_cards.json'));
      const without = loadCampaign(p.masterDir);
      assert.equal(without.enemyCards, undefined);
      // The engine still runs a battle on data without enemy cards.
      const engine = new CombatEngine(without);
      const { state, rng } = engine.createBattle({ leftItemId: 'wind_bellows', enemyIds: ['minion_crag_crawler'], seed: 'NO_ENEMY_CARDS' });
      const turn = engine.executeSequenceTurn(state, rng, [{ cardId: 'gale_slash', side: 'left' }]);
      assert.equal(turn.steps[0]!.played, true);
    });
  });

  it('names the file when a data file contains invalid JSON', async () => {
    await withTempData((root) => {
      const p = paths(root);
      fs.writeFileSync(p.pgEnemyCards, '{ "cards": [ broken', 'utf8');
      assert.throws(() => new DataRepository(root).loadScope('merged'), /Invalid JSON in .*enemy_cards\.json/);
      fs.writeFileSync(p.masterCards, '{ nope', 'utf8');
      assert.throws(() => loadCampaign(p.masterDir), /Invalid JSON in .*cards\.json/);
    });
  });

  it('merged scope: playground overrides master by id and is tagged; master scope stays untouched', async () => {
    await withTempData((root) => {
      const p = paths(root);
      const pg = readJson<CardsFile>(p.pgCards);
      pg.cards.push(newCard('gale_slash', { name: 'Gale Slash (playground tweak)' }) as CardsFile['cards'][number]);
      writeJson(p.pgCards, pg);
      const repo = new DataRepository(root);
      const merged = repo.loadScope('merged').cards.cards.find((c) => c.id === 'gale_slash')!;
      assert.equal(merged.name, 'Gale Slash (playground tweak)');
      assert.equal(merged.origin, 'playground');
      const master = repo.loadScope('master').cards.cards.find((c) => c.id === 'gale_slash')!;
      assert.equal(master.name, 'Gale Slash');
      assert.equal(master.origin, undefined);
    });
  });

  it('merged scope: playground enemy cards are tagged and enemy_sequences entries replace master entries whole', async () => {
    await withTempData((root) => {
      const p = paths(root);
      const seqs = readJson<{ enemies: Array<Record<string, unknown>> }>(p.pgEnemySequences);
      seqs.enemies.push({ id: 'minion_spire_sentinel', telegraph: 'none' });
      writeJson(p.pgEnemySequences, seqs);
      const merged = new DataRepository(root).loadScope('merged');
      assert.ok(merged.enemyCards!.cards.filter((c) => c.id.startsWith('bear_')).every((c) => c.origin === 'playground'));
      const sentinel = merged.sequenceEnemies!.enemies.find((e) => e.id === 'minion_spire_sentinel')!;
      assert.equal(sentinel.telegraph, 'none');
      // No deep merge: the master entry's structural rules are replaced, not combined.
      assert.equal(sentinel.structural, undefined);
    });
  });

  it('works with no playground folder at all', async () => {
    await withTempData((root) => {
      fs.rmSync(paths(root).pgDir, { recursive: true, force: true });
      const repo = new DataRepository(root);
      const merged = repo.loadScope('merged');
      const master = repo.loadScope('master');
      assert.equal(merged.cards.cards.length, master.cards.cards.length);
      assert.deepEqual(merged.enemyCards!.cards.map((c) => c.id), (master.enemyCards?.cards ?? []).map((c) => c.id));
    });
  });
});

describe('Writing — repository saves', () => {
  it('savePlaygroundCard creates the file, formats it, tags origin and reads back', async () => {
    await withTempData((root) => {
      const p = paths(root);
      fs.rmSync(p.pgCards);
      const repo = new DataRepository(root);
      repo.savePlaygroundCard(newCard('pg_roundtrip'));
      const text = fs.readFileSync(p.pgCards, 'utf8');
      assert.ok(text.endsWith('}\n') && text.includes('\n  "cards": ['), 'written as 2-space JSON with a trailing newline');
      const file = JSON.parse(text) as CardsFile;
      assert.deepEqual(Object.keys(file), ['cards']);
      assert.deepEqual(file.cards, [{ ...newCard('pg_roundtrip'), origin: 'playground' }]);
      const merged = repo.loadScope('merged').cards.cards.find((c) => c.id === 'pg_roundtrip');
      assert.equal(merged?.origin, 'playground');
    });
  });

  it('savePlaygroundCard replaces by id in place and keeps other entries (including unknown fields) intact', async () => {
    await withTempData((root) => {
      const p = paths(root);
      const before = readJson<CardsFile>(p.pgCards);
      before.cards[0]!['designerNote'] = 'keep me';
      writeJson(p.pgCards, before);
      const repo = new DataRepository(root);
      const target = before.cards[1]!;
      repo.savePlaygroundCard({ ...target, name: 'Renamed' });
      const after = readJson<CardsFile>(p.pgCards);
      assert.deepEqual(after.cards.map((c) => c.id), before.cards.map((c) => c.id), 'order unchanged');
      assert.equal(after.cards[1]!.name, 'Renamed');
      assert.deepEqual(after.cards[0], before.cards[0], 'untouched entry kept byte-for-byte, incl. unknown fields');
      assert.deepEqual(after.cards.slice(2), before.cards.slice(2));
    });
  });

  it('savePlaygroundItem writes the playground items file', async () => {
    await withTempData((root) => {
      const p = paths(root);
      const repo = new DataRepository(root);
      const item = { ...repo.loadScope('master').items.items[0]!, id: 'pg_rt_item', name: 'Round Trip Item' };
      repo.savePlaygroundItem(item);
      const saved = readJson<{ items: Array<{ id: string; origin: string }> }>(p.pgItems).items.find((i) => i.id === 'pg_rt_item');
      assert.equal(saved?.origin, 'playground');
      assert.ok(repo.loadScope('merged').items.items.some((i) => i.id === 'pg_rt_item'));
    });
  });

  it('saveMasterCard: saving an unchanged card leaves cards.json identical; edits touch only that card; no origin is written', async () => {
    await withTempData((root) => {
      const p = paths(root);
      const original = readJson<CardsFile>(p.masterCards);
      const repo = new DataRepository(root);
      repo.saveMasterCard({ ...original.cards[0]!, origin: 'master' });
      assert.deepEqual(readJson<CardsFile>(p.masterCards), original);

      repo.saveMasterCard({ ...original.cards[2]!, name: 'Updraft Burst II' });
      const after = readJson<CardsFile>(p.masterCards);
      assert.equal(after.cards[2]!.name, 'Updraft Burst II');
      assert.deepEqual(after.cards.filter((_, i) => i !== 2), original.cards.filter((_, i) => i !== 2));
      assert.ok(after.cards.every((c) => !('origin' in c)));
    });
  });

  it('saveMasterCard refuses playground cards and leaves the file untouched', async () => {
    await withTempData((root) => {
      const p = paths(root);
      const before = fs.readFileSync(p.masterCards, 'utf8');
      assert.throws(() => new DataRepository(root).saveMasterCard(newCard('pg_x', { origin: 'playground' })), MasterOnlyExportError);
      assert.equal(fs.readFileSync(p.masterCards, 'utf8'), before);
    });
  });

  it('a saved playground card is playable by the engine', async () => {
    await withTempData((root) => {
      const repo = new DataRepository(root);
      repo.savePlaygroundCard(newCard('pg_engine_card', { sequence: { link: 'Opener', cooldown: 0 } }));
      const engine = new CombatEngine(repo.loadScope('merged'));
      const { state, rng } = engine.createBattle({
        utilityCardIds: ['pg_engine_card'],
        enemyIds: ['minion_crag_crawler'],
        seed: 'RT',
      });
      const turn = engine.executeSequenceTurn(state, rng, [{ cardId: 'pg_engine_card', side: 'utility' }]);
      assert.equal(turn.steps[0]!.played, true);
      assert.ok(turn.steps[0]!.damage >= 7);
    });
  });
});

describe('Studio HTTP routes that save and read the data', () => {
  it('Forge saves to playground, the studio catalog reads it back, master scope never sees it', async () => {
    await withTempData(async (root) => {
      const p = paths(root);
      await withStudioServer(root, async (base) => {
        const res = await postJson(`${base}/api/cards?target=playground`, newCard('pg_forge_rt', { name: 'Forge RT' }));
        assert.equal(res.status, 200);
        const onDisk = readJson<CardsFile>(p.pgCards).cards.find((c) => c.id === 'pg_forge_rt');
        assert.equal(onDisk?.origin, 'playground');
        const studio = (await (await fetch(`${base}/api/studio`)).json()) as { cards: Array<{ id: string; origin: string; grammar: unknown }> };
        const read = studio.cards.find((c) => c.id === 'pg_forge_rt');
        assert.equal(read?.origin, 'playground');
        assert.ok(read?.grammar);
        const master = (await (await fetch(`${base}/api/campaign?scope=master`)).json()) as { cards: { cards: Array<{ id: string }> } };
        assert.equal(master.cards.cards.some((c) => c.id === 'pg_forge_rt'), false);
      });
    });
  });

  it('Forge saves to master: only that card changes and master scope reads the edit', async () => {
    await withTempData(async (root) => {
      const p = paths(root);
      const original = readJson<CardsFile>(p.masterCards);
      await withStudioServer(root, async (base) => {
        const edited = { ...original.cards[0]!, name: 'Gale Slash (edited)' };
        assert.equal((await postJson(`${base}/api/cards?target=master`, edited)).status, 200);
        const master = (await (await fetch(`${base}/api/campaign?scope=master`)).json()) as { cards: { cards: Array<{ id: string; name: string }> } };
        assert.equal(master.cards.cards.find((c) => c.id === original.cards[0]!.id)?.name, 'Gale Slash (edited)');
      });
      const after = readJson<CardsFile>(p.masterCards);
      assert.deepEqual(after.cards.slice(1), original.cards.slice(1));
    });
  });

  it('rejected saves never touch the files (invalid card, playground card to master)', async () => {
    await withTempData(async (root) => {
      const p = paths(root);
      const masterBefore = fs.readFileSync(p.masterCards, 'utf8');
      const pgBefore = fs.readFileSync(p.pgCards, 'utf8');
      await withStudioServer(root, async (base) => {
        const invalid = await postJson(`${base}/api/cards?target=playground`, { id: 'Bad Id', name: '' });
        assert.equal(invalid.status, 400);
        assert.ok(((await invalid.json()) as { issues: string[] }).issues.length > 0);
        const pgToMaster = await postJson(`${base}/api/cards?target=master`, newCard('pg_sneaky', { origin: 'playground' }));
        assert.equal(pgToMaster.status, 400);
      });
      assert.equal(fs.readFileSync(p.masterCards, 'utf8'), masterBefore);
      assert.equal(fs.readFileSync(p.pgCards, 'utf8'), pgBefore);
    });
  });

  it('the items route writes playground items', async () => {
    await withTempData(async (root) => {
      const p = paths(root);
      await withStudioServer(root, async (base) => {
        const item = readJson<{ items: Array<Record<string, unknown>> }>(path.join(MASTER_DIR, 'items.json')).items[0]!;
        assert.equal((await postJson(`${base}/api/items`, { ...item, id: 'pg_http_item' })).status, 200);
      });
      assert.ok(readJson<{ items: Array<{ id: string }> }>(p.pgItems).items.some((i) => i.id === 'pg_http_item'));
    });
  });

  it('the battle area reads enemy decks, levels and enemy cards from the data files', async () => {
    await withTempData(async (root) => {
      const p = paths(root);
      const seqs = readJson<{ enemies: Array<{ id: string; levels: unknown[]; deck: string[]; patterns: unknown[] }> }>(p.pgEnemySequences);
      const bear = seqs.enemies.find((e) => e.id === 'pg_minion_bear')!;
      bear.levels.push({ level: 4, slots: 4, maxHp: 160 });
      bear.deck.push('bear_slam');
      bear.patterns.push({ id: 'slam', cards: ['bear_slam'], weight: 1 });
      writeJson(p.pgEnemySequences, seqs);
      const cards = readJson<CardsFile>(p.pgEnemyCards);
      cards.cards.push({ ...newCard('bear_slam'), name: 'Slam', sequence: { link: 'Opener', cooldown: 0 } } as CardsFile['cards'][number]);
      writeJson(p.pgEnemyCards, cards);

      await withStudioServer(root, async (base) => {
        const setup = (await (await fetch(`${base}/api/arena`)).json()) as {
          opponents: Array<{ id: string; levels: Array<{ level: number }> }>;
          enemyCards: Record<string, { name: string }>;
        };
        assert.deepEqual(setup.opponents.find((o) => o.id === 'bear')!.levels.map((l) => l.level), [1, 2, 3, 4]);
        assert.equal(setup.enemyCards['bear_slam']?.name, 'Slam');
        const turn = (await (await postJson(`${base}/api/arena/turn`, {
          opponentIds: ['bear'], enemyLevels: [4], playerSlots: 2, turns: [],
        })).json()) as { current: { enemies: Array<{ level: number; slots: number; maxHp: number }> } };
        assert.deepEqual(
          [turn.current.enemies[0]!.level, turn.current.enemies[0]!.slots, turn.current.enemies[0]!.maxHp],
          [4, 4, 160]
        );
      });
    });
  });
});

describe('Unity export', () => {
  const exportTo = () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-export-'));
    new DataRepository().exportMasterToUnity(out);
    return out;
  };
  const CORE = ['manifest.json', 'epochs.json', 'items.json', 'cards.json', 'combos.json', 'statuses.json', 'factions.json',
    'events.json', 'quests.json', 'towns.json', 'interactables.json'];

  it('writes each core master file with the same content and no origin tags', () => {
    const out = exportTo();
    try {
      for (const f of CORE) {
        const exported = readJson(path.join(out, f));
        assert.deepEqual(exported, readJson(path.join(MASTER_DIR, f)), `${f} differs from master`);
        assert.equal(JSON.stringify(exported).includes('"origin":"playground"'), false);
      }
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });

  it('puppets.json keeps every source field (the exporter also inlines each rig.json as `rig`)', () => {
    const out = exportTo();
    try {
      const source = readJson<{ puppets: Array<Record<string, unknown>> }>(path.join(MASTER_DIR, 'puppets.json')).puppets;
      const exported = readJson<{ puppets: Array<Record<string, unknown>> }>(path.join(out, 'puppets.json')).puppets;
      assert.deepEqual(exported.map((p) => p['id']), source.map((p) => p['id']));
      source.forEach((src, i) => {
        for (const [k, v] of Object.entries(src)) assert.deepEqual(exported[i]![k], v, `puppets[${src['id']}].${k}`);
      });
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });

  it('exports the SequenceBattle configs (rules, enemies, enemy cards)', { todo: 'exportMasterToUnity only writes the 12 core files today' }, () => {
    const out = exportTo();
    try {
      for (const f of ['rules.json', 'enemies.json', 'enemy_cards.json']) {
        assert.ok(fs.existsSync(path.join(out, 'SequenceBattle', f)), `SequenceBattle/${f} not exported`);
      }
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });
});
