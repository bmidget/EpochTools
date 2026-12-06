import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

/** The puppet docs are the source of truth for engines and agents: keep them in sync with the data. */

const DOCS = path.resolve('docs/puppets');

describe('Puppet docs', () => {
  it('document every slot of the ideal animation set', () => {
    const set = JSON.parse(fs.readFileSync(path.resolve('data/master/Sprites/Animations/animation_set.json'), 'utf8')) as { slots: Array<{ id: string }> };
    const doc = fs.readFileSync(path.join(DOCS, 'animation-set.md'), 'utf8');
    for (const s of set.slots) assert.ok(doc.includes('`' + s.id + '`'), `animation-set.md misses ${s.id} (regenerate the table)`);
  });

  it('link only to documents that exist', () => {
    for (const f of fs.readdirSync(DOCS).filter((n) => n.endsWith('.md'))) {
      const text = fs.readFileSync(path.join(DOCS, f), 'utf8');
      for (const m of text.matchAll(/\]\(([a-z0-9-]+\.md)(#[^)]*)?\)/g)) {
        assert.ok(fs.existsSync(path.join(DOCS, m[1]!)), `${f} links to missing ${m[1]}`);
      }
    }
  });
});
