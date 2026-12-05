import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FoliageStore } from '../../packages/stage-studio/src/foliageStore.ts';
import { createStageStudioServer } from '../../packages/stage-studio/src/server.ts';
import {
  generateLayerInstances,
  resolveEpochLook,
  sampleWindOffset,
  validateFoliageConfig,
} from '../../packages/stage-studio/src/stageEngine.ts';
import type { FoliageConfig } from '../../shared/src/schemas.ts';

describe('Stage Studio — Smoke Tests', () => {
  it('loads Master foliage.json matching FoliageConfig types', () => {
    const store = new FoliageStore(process.cwd());
    const config: FoliageConfig = store.load('master');

    assert.equal(typeof config.cardTilt, 'number');
    assert.ok(Array.isArray(config.wind.direction));
    assert.ok(config.epochLooks['stone_age'] !== undefined);
    assert.ok(config.epochLooks['fantasy'] !== undefined);
    assert.ok(config.epochLooks['sci_fi'] !== undefined);
    assert.ok(config.biomes['forest'] !== undefined);
    assert.ok(config.biomes['desert'] !== undefined);
    assert.ok(config.biomes['fire_mountain'] !== undefined);
    assert.ok(config.biomes['tundra'] !== undefined);
    assert.ok(config.cutouts.length > 0);

    // Engine entry points work on the real data (detailed coverage in stage-engine.test.ts)
    assert.equal(validateFoliageConfig(config).valid, true);
    assert.deepEqual(sampleWindOffset(config.wind, 0, 0), { offsetX: 0, offsetY: 0, tiltDeg: 0 });
    assert.ok(Math.abs(sampleWindOffset(config.wind, 0.5, 1).offsetX) > 0);
    assert.equal(resolveEpochLook(config, 'forest', 'stone_age')?.overlay.type, 'moss');
    const instances = generateLayerInstances(config, 'forest', 'SEED_1');
    assert.ok(instances.length > 0);
    assert.deepEqual(new Set(instances.map((i) => i.layer)), new Set(['back', 'mid', 'ground']));
  });

  it('serves HTML with hot-reload script, /api/health, /api/foliage, and /api/cutouts', async () => {
    const server = createStageStudioServer(process.cwd());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const htmlRes = await fetch(`${baseUrl}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.match(html, /Stage &amp; Biome Foliage Workbench/);
      assert.match(html, /\/api\/hot-reload/);

      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.deepEqual(await healthRes.json(), { ok: true, service: 'stage-studio' });

      const foliageRes = await fetch(`${baseUrl}/api/foliage`);
      assert.equal(foliageRes.status, 200);
      const foliageJson = (await foliageRes.json()) as {
        biomes: string[];
        epochs: string[];
        cutoutIds: string[];
      };
      assert.ok(foliageJson.biomes.includes('forest'));
      assert.ok(foliageJson.epochs.includes('stone_age'));
      assert.ok(foliageJson.cutoutIds.length > 0);

      const cutoutsRes = await fetch(`${baseUrl}/api/cutouts`);
      assert.equal(cutoutsRes.status, 200);
      const cutoutsJson = (await cutoutsRes.json()) as { cutouts: Array<{ id: string }> };
      assert.ok(cutoutsJson.cutouts.length > 0);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });
});
