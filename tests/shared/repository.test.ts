import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DataRepository, MasterOnlyExportError } from '../../shared/src/repository.ts';

describe('DataRepository — Master vs. Playground Separation & Export Guard', () => {
  it('loads Master Only without any playground entries', () => {
    const repo = new DataRepository(process.cwd());
    const master = repo.loadScope('master');
    assert.equal(
      master.items.items.some((i) => i.origin === 'playground'),
      false
    );
    assert.equal(
      master.cards.cards.some((c) => c.origin === 'playground'),
      false
    );
    assert.equal(
      master.puppets.puppets.some((p) => p.origin === 'playground'),
      false
    );
  });

  it('merges Master + Playground entries when loading merged scope', () => {
    const repo = new DataRepository(process.cwd());
    const merged = repo.loadScope('merged');
    assert.ok(merged.items.items.some((i) => i.id === 'pg_rocket_umbrella' && i.origin === 'playground'));
    assert.ok(merged.cards.cards.some((c) => c.id === 'pg_turbo_twirl' && c.origin === 'playground'));
    assert.ok(merged.puppets.puppets.some((p) => p.id === 'pg_clockwork_knight' && p.origin === 'playground'));
    assert.ok(merged.towns.towns.some((t) => t.id === 'pg_town_test_alley' && t.origin === 'playground'));
  });

  it('exports Master cleanly to a target Unity directory', () => {
    const repo = new DataRepository(process.cwd());
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-unity-export-'));
    try {
      const result = repo.exportMasterToUnity(outDir);
      // 12 core campaign files + puzzles.json + the puzzle world files (prefabs, sites, kits, conformance).
      assert.equal(result.exportedFiles.length, 17);
      assert.ok(fs.existsSync(path.join(outDir, 'puzzle_kits.json')));
      assert.ok(fs.existsSync(path.join(outDir, 'puzzles.json')));
      assert.ok(fs.existsSync(path.join(outDir, 'manifest.json')));
      assert.ok(fs.existsSync(path.join(outDir, 'cards.json')));
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  it('throws MasterOnlyExportError if any playground-origin entry is passed to exportMasterToUnity', () => {
    const repo = new DataRepository(process.cwd());
    const merged = repo.loadScope('merged');
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-blocked-export-'));
    try {
      assert.throws(
        () => repo.exportMasterToUnity(outDir, merged),
        (err: unknown) => err instanceof MasterOnlyExportError && err.offendingIds.length > 0
      );
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  it('blocks saving playground-origin cards into Master', () => {
    const repo = new DataRepository(process.cwd());
    const merged = repo.loadScope('merged');
    const pgCard = merged.cards.cards.find((c) => c.id === 'pg_turbo_twirl')!;
    assert.throws(() => repo.saveMasterCard(pgCard), MasterOnlyExportError);
  });
});
