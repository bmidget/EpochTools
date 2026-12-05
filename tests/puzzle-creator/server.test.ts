import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPuzzleCreatorServer } from '../../packages/puzzle-creator/src/server.ts';

describe('puzzle-creator server', () => {
  it('serves health endpoint and stub UI', async () => {
    const server = createPuzzleCreatorServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { ok: boolean; service: string };
      assert.equal(health.ok, true);
      assert.equal(health.service, 'puzzle-creator');

      const htmlRes = await fetch(`${baseUrl}/`);
      assert.equal(htmlRes.status, 200);
      assert.match(await htmlRes.text(), /Puzzle Creator/);

      const cssRes = await fetch(`${baseUrl}/ui/app.css`);
      assert.equal(cssRes.status, 200);

      const jsRes = await fetch(`${baseUrl}/ui/app.js`);
      assert.equal(jsRes.status, 200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
