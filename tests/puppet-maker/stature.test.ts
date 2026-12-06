import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DataRepository } from '../../shared/src/repository.ts';
import type { PuppetDefinition } from '../../shared/src/schemas.ts';
import { validateCampaign } from '../../shared/src/validator.ts';
import {
  UNITS_PER_FOOT,
  applyStature,
  crownOf,
  formatStature,
  parseStature,
  statureFromInches,
  statureInches,
  statureOf,
  validateStature,
  worldHeightForStature,
} from '../../packages/puppet-maker/src/engine/stature.ts';
import { applyMeta } from '../../packages/puppet-maker/src/spriteImport/pipeline.ts';

/** Character height in feet & inches → world size (docs/puppets/format.md#height). */

const puppet = (over: Partial<PuppetDefinition> = {}): PuppetDefinition => ({
  id: 'p',
  spriteRoot: 'x',
  size: { height: 2.2, footprint: 1.1 },
  rig: { height: 550, pixelsPerUnit: 250, spriteRoot: 'x', views: {} } as never,
  ...over,
});

describe('Height in feet & inches', () => {
  it('parses and formats the ways people write heights', () => {
    const ok: Array<[string, number]> = [
      [`5'4"`, 64], ['5′ 4″', 64], ['5 ft 4 in', 64], ['5-4', 64], ['64in', 64], ['64"', 64], [`6'`, 72], ['5.5ft', 66], ['163cm', 64.17], ['1.83m', 72.05],
    ];
    for (const [t, inches] of ok) {
      const h = parseStature(t);
      assert.ok(h, t);
      assert.ok(Math.abs(statureInches(h!) - Math.round(inches * 2) / 2) < 1e-9, `${t} → ${statureInches(h!)}`);
    }
    for (const t of ['tall', '', '5 apples']) assert.equal(parseStature(t), null, t);
    assert.equal(formatStature({ feet: 5, inches: 4 }), '5′ 4″');
    assert.deepEqual(statureFromInches(71.5), { feet: 5, inches: 11.5 });
    assert.deepEqual(validateStature({ feet: 5, inches: 4 }), []);
    assert.equal(validateStature({ feet: 5, inches: 12 }).length, 1);
    assert.equal(validateStature({ feet: 14, inches: 0 }).length, 1);
  });

  it('1 world unit = 1 metre: the height sets size.height (measured to the crown), pixels per unit and footprint', () => {
    assert.equal(UNITS_PER_FOOT, 0.3048);
    const six = { feet: 6, inches: 0 };
    assert.ok(Math.abs(worldHeightForStature(six, { height: 550 }) - 1.8288) < 1e-9);
    // hair above the crown: the whole sprite is taller than the height
    assert.ok(Math.abs(worldHeightForStature(six, { height: 550, crown: 500 }) - 1.8288 * 1.1) < 1e-9);
    assert.equal(crownOf({ height: 550 }), 550);
    const p = applyStature(puppet({ height: six }));
    assert.equal(p.size.height, 1.829);
    assert.equal(p.rig!.pixelsPerUnit, Math.round((550 / 1.829) * 10) / 10);
    assert.equal(p.size.footprint, Math.round(1.1 * (1.829 / 2.2) * 100) / 100, 'footprint scales with the height');
    assert.equal(applyStature(puppet()).size.height, 2.2, 'no height: unchanged');
  });

  it('two puppets stand at exactly their height ratio, whatever their art resolution', () => {
    const a = applyStature(puppet({ height: { feet: 6, inches: 0 } }));
    const b = applyStature(puppet({ height: { feet: 5, inches: 4 }, rig: { height: 900, spriteRoot: 'y', views: {} } as never }));
    assert.ok(Math.abs(a.size.height / b.size.height - 72 / 64) < 0.002);
  });

  it('puppets without a height report a derived one from their old world size', () => {
    const s = statureOf(puppet());
    assert.equal(s.derived, true);
    assert.equal(formatStature(s.height), '7′ 2.5″');
    assert.deepEqual(statureOf(puppet({ height: { feet: 5, inches: 1 } })), { height: { feet: 5, inches: 1 }, derived: false });
  });

  it('import meta applies height and crown to the built puppet', () => {
    const out = applyMeta(puppet(), { height: { feet: 5, inches: 6 }, crown: 500 });
    assert.deepEqual(out.height, { feet: 5, inches: 6 });
    assert.equal(out.rig!.crown, 500);
    assert.ok(Math.abs(out.size.height - 66 * 0.0254 * 1.1) < 0.001);
  });

  it('validation: bad heights are errors, sizes out of sync are warnings; the example heroes are in sync', () => {
    const bundle = new DataRepository(process.cwd()).loadScope('merged');
    const heroes = bundle.puppets.puppets.filter((p) => p.id.startsWith('pg_hero_'));
    assert.ok(heroes.length >= 2);
    for (const h of heroes) assert.ok(h.height, `${h.id} has a height`);
    assert.deepEqual(validateCampaign(bundle).errors.filter((e) => e.code.startsWith('PUPPET_')), []);
    assert.deepEqual((validateCampaign(bundle).warnings ?? []).filter((e: { code: string }) => e.code === 'PUPPET_HEIGHT_MISMATCH'), []);
    const man = heroes.find((h) => h.id === 'pg_hero_man')!;
    bundle.puppets.puppets.push({ ...man, id: 'x_bad', replaces: undefined, height: { feet: 5, inches: 13 } }, { ...man, id: 'x_off', replaces: undefined, size: { ...man.size, height: 3 } });
    const res = validateCampaign(bundle);
    assert.ok(res.errors.some((e) => e.code === 'PUPPET_BAD_HEIGHT'));
    assert.ok((res.warnings ?? []).some((e: { code: string }) => e.code === 'PUPPET_HEIGHT_MISMATCH'));
  });

  it('documents the height field', () => {
    const doc = fs.readFileSync(path.resolve('docs/puppets/format.md'), 'utf8');
    assert.match(doc, /## Height/);
    assert.match(doc, /0\.3048/);
  });
});

describe('Mortimer rebuilt as a replacement puppet', () => {
  it('pg_mortimer replaces the master, has a height and a whole right forearm (bracer + fist)', async () => {
    const { decodePng } = await import('../../packages/puppet-maker/src/spriteImport/raster.ts');
    const bundle = new DataRepository(process.cwd()).loadScope('merged');
    const pm = bundle.puppets.puppets.find((p) => p.id === 'pg_mortimer');
    assert.ok(pm, 'pg_mortimer exists in the playground');
    assert.equal(pm.replaces, 'mortimer');
    assert.deepEqual(pm.height, { feet: 5, inches: 9 });
    assert.ok(pm.rig?.crown && pm.rig.crown < (pm.rig.height ?? 0), 'top of the head is below the hair');
    const recipe = JSON.parse(fs.readFileSync(path.resolve('data/playground/sprites/Imported/pg_mortimer/import.json'), 'utf8'));
    assert.ok(recipe.settings.cut.front.paint.some((s: { role: string }) => s.role === 'forearm_r'), 'the forearm is painted out of the torso in the recipe');
    const opaque = (file: string) => {
      const img = decodePng(new Uint8Array(fs.readFileSync(path.resolve(file))));
      let n = 0;
      for (let i = 3; i < img.data.length; i += 4) if (img.data[i]! > 128) n++;
      return n;
    };
    // the master's right arm sprite is only a shoulder pad and a fist; the rebuild's forearm is the whole bracer
    assert.ok(opaque('data/playground/sprites/Imported/pg_mortimer/rig/front_forearm_r.png') > 6000);
    const nodes = pm.rig!.views['front']!.nodes;
    assert.ok(nodes.some((n) => n.id === 'forearm_r' && n.parent === 'arm_r'), 'segmented right arm');
    assert.ok(pm.features?.eyes && pm.features.mouth, 'feature face on the faceless head');
  });
});
