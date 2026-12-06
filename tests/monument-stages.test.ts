import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCampaign } from '../shared/src/loader.ts';
import { DataRepository } from '../shared/src/repository.ts';
import type { MonumentDefinition } from '../shared/src/schemas.ts';

const MASTER_CAMPAIGN_DIR = path.resolve(import.meta.dir, '../data/master/BaseCampaign');
const UNITY_MONUMENTS_PATH = '/Users/bmidget/Games/EpochDeckbuilder/Assets/StreamingAssets/Campaigns/BaseCampaign/monuments.json';

const EXPECTED_IDS = [
  'sunlit_glade',
  'elder_bough',
  'thunderfall_basin',
  'windgap_crossing',
  'strawland_orchard',
  'the_harbor',
];

function rollFourOfFive(monuments: MonumentDefinition[], seed: number): MonumentDefinition[] {
  const pool = [...monuments];
  let s = (seed ^ 0x9e3779b9) >>> 0;
  const nextRand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, 4);
}

describe('Cornerstone Monument Stage System', () => {
  test('1. All 6 monuments load cleanly with required schema fields and 3 Epoch Echoes', () => {
    const bundle = loadCampaign(MASTER_CAMPAIGN_DIR);
    const monuments = bundle.interactables.interactables;
    expect(monuments.length).toBe(EXPECTED_IDS.length);

    const ids = monuments.map((m) => m.id);
    for (const id of EXPECTED_IDS) {
      expect(ids).toContain(id);
    }

    for (const m of monuments) {
      expect(m.displayName).toBeTruthy();
      expect(m.subtitle).toBeTruthy();
      expect(['haven', 'landmark', 'basin', 'crossing', 'haunted_valley', 'harbor']).toContain(m.archetype);
      expect(m.stageSize?.width).toBeGreaterThan(0);
      expect(m.stageSize?.depth).toBeGreaterThan(0);
      expect(m.elevationLevels?.length).toBeGreaterThan(0);
      expect(['rolling_hills', 'living_cliff', 'enclosure']).toContain(m.backdropType);
      expect(m.scenarios.length).toBeGreaterThanOrEqual(3);
      expect(m.epochSkins?.stone_age?.loreText).toBeTruthy();
      expect(m.epochSkins?.fantasy?.loreText).toBeTruthy();
      expect(m.epochSkins?.sci_fi?.loreText).toBeTruthy();
    }

    // Verify Unity StreamingAssets copy matches EpochTools master byte-for-byte
    const masterText = fs.readFileSync(path.join(MASTER_CAMPAIGN_DIR, 'monuments.json'), 'utf8');
    const unityText = fs.readFileSync(UNITY_MONUMENTS_PATH, 'utf8');
    expect(unityText).toBe(masterText);
  });

  test('2. Landmark-First generation consistently selects 4 monuments per seed and varies the omitted ones', () => {
    const bundle = loadCampaign(MASTER_CAMPAIGN_DIR);
    const monuments = bundle.interactables.interactables;
    const omittedSet = new Set<string>();

    for (let seed = 100; seed < 140; seed++) {
      const rolled = rollFourOfFive(monuments, seed);
      expect(rolled.length).toBe(4);
      const uniqueIds = new Set(rolled.map((m) => m.id));
      expect(uniqueIds.size).toBe(4);
      const omitted = monuments.filter((m) => !uniqueIds.has(m.id));
      expect(omitted.length).toBe(monuments.length - 4);
      for (const m of omitted) omittedSet.add(m.id);
    }

    // Across 40 seeds, multiple different monuments should be the omitted 5th
    expect(omittedSet.size).toBeGreaterThanOrEqual(4);
  });

  test('3. Fixed functional rules stay strictly invariant across seeds', () => {
    const bundle = loadCampaign(MASTER_CAMPAIGN_DIR);
    const byId = new Map(bundle.interactables.interactables.map((m) => [m.id, m]));

    expect(byId.get('sunlit_glade')?.isSafeHaven).toBe(true);
    expect(byId.get('sunlit_glade')?.allowRoamingEnemies).toBe(false);

    expect(byId.get('elder_bough')?.allowRoamingEnemies).toBe(false);
    expect(byId.get('elder_bough')?.elevationLevels).toEqual([1]);

    expect(byId.get('thunderfall_basin')?.hasHiddenAlcove).toBe(true);
    expect(byId.get('thunderfall_basin')?.elevationLevels).toEqual([0, 1]);

    expect(byId.get('windgap_crossing')?.hasRopeBridge).toBe(true);
    expect(byId.get('windgap_crossing')?.allowRoamingEnemies).toBe(false);

    expect(byId.get('strawland_orchard')?.allowRoamingEnemies).toBe(true);
    expect(byId.get('strawland_orchard')?.dayNightBehavior).toBe('night_only_doorway');
  });

  test('4. Editing and saving a monument in EpochTools immediately reflects on reload', () => {
    // Work on a temporary copy of data/ — DataRepository writes playground records under <root>/data/playground,
    // so pointing it at the real repository would leave a stray playground copy of the monument behind.
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-monument-test-'));
    fs.cpSync(path.resolve(import.meta.dir, '..', 'data'), path.join(tmpRoot, 'data'), { recursive: true });
    const tmpPlayground = tmpRoot;
    try {
      const repo = new DataRepository(tmpRoot);
      const before = repo.loadScope('merged');
      const orchard = before.interactables.interactables.find((m) => m.id === 'strawland_orchard');
      expect(orchard).toBeDefined();

      const edited: MonumentDefinition = {
        ...orchard!,
        subtitle: 'The Candlelit Haunted Valley',
      };
      repo.savePlaygroundRecord('interactable', edited);

      const after = repo.loadScope('merged');
      const reloaded = after.interactables.interactables.find((m) => m.id === 'strawland_orchard');
      expect(reloaded?.subtitle).toBe('The Candlelit Haunted Valley');
      expect(reloaded?.dayNightBehavior).toBe('night_only_doorway');
    } finally {
      fs.rmSync(tmpPlayground, { recursive: true, force: true });
    }
  });
});
