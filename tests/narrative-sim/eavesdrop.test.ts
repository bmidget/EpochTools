import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DialogueResolver } from '../../packages/narrative-sim/src/dialogueResolver.ts';
import { WorldSimulator } from '../../packages/narrative-sim/src/worldSim.ts';
import { DataRepository } from '../../shared/src/repository.ts';

describe('DialogueResolver — Gear-Gated Eavesdrop & 100-Seed Audit', () => {
  it('gates town eavesdrop perches by overworldKeyTag and sets ChronicleState flag', () => {
    const repo = new DataRepository(process.cwd());
    const merged = repo.loadScope('merged');
    const sim = new WorldSimulator(merged);
    const resolver = new DialogueResolver(merged);
    const world = sim.generateWorld('EAVESDROP_SEED_1');

    // Without clear_sand -> blocked
    const blocked = resolver.checkEavesdropPerch('pg_town_test_alley', 'pg_perch_awning', world.chronicle);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.requiredKeyTag, 'clear_sand');

    // With clear_sand -> allowed and sets flag
    world.chronicle.ownedItemTags.push('clear_sand');
    const ok = resolver.checkEavesdropPerch('pg_town_test_alley', 'pg_perch_awning', world.chronicle);
    assert.equal(ok.allowed, true);
    assert.equal(ok.flagSet, 'pg_eavesdropped_smugglers');
    assert.equal(world.chronicle.globalFlags['pg_eavesdropped_smugglers'], true);
  });

  it('audits 100 seeds on Master data with zero soft-locks', () => {
    const repo = new DataRepository(process.cwd());
    const master = repo.loadScope('master');
    const resolver = new DialogueResolver(master);
    const seeds = Array.from({ length: 100 }, (_, i) => `MASTER_100_${i + 1}`);
    const report = resolver.auditReachability(seeds);
    assert.equal(report.seedsTested, 100);
    assert.equal(report.allClear, true);
  });
});
