import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { startStudioHub } from '../../packages/studio-hub/src/server.ts';

describe('Studio Hub — Single-Entry Launcher', () => {
  it('starts the hub and all four studio tools on ephemeral ports', async () => {
    const hub = await startStudioHub({
      hubPort: 0,
      toolPorts: { combat: 0, puppets: 0, scenarios: 0, stage: 0 },
      watchHotReload: false,
    });

    try {
      const indexRes = await fetch(`${hub.hubUrl}/`);
      assert.equal(indexRes.status, 200);
      const html = await indexRes.text();
      assert.match(html, /EpochDeckbuilder Studio/);
      assert.match(html, /\/ui\/styles\.css/);
      assert.match(html, /window\.__STUDIO_HUB_CONFIG__/);

      const cssRes = await fetch(`${hub.hubUrl}/ui/styles.css`);
      assert.equal(cssRes.status, 200);
      assert.match(cssRes.headers.get('content-type') ?? '', /text\/css/);
      const css = await cssRes.text();
      assert.ok(css.length > 100, 'compiled Tailwind CSS should be non-empty');

      const healthRes = await fetch(`${hub.hubUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as {
        ok: boolean;
        service: string;
        tools: Array<{ id: string; url: string; port: number }>;
      };
      assert.equal(health.ok, true);
      assert.equal(health.service, 'studio-hub');
      assert.deepEqual(
        health.tools.map((t) => t.id),
        ['combat', 'puppets', 'scenarios', 'stage']
      );

      for (const tool of health.tools) {
        const toolRes = await fetch(`${tool.url}/`);
        assert.equal(toolRes.status, 200, `${tool.id} should respond 200 on /`);
      }
    } finally {
      await hub.close();
    }
  });
});
