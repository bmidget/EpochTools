import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createRng, hashSeed } from '../../packages/stage-studio/src/stageEngine.ts';
import { runWorldCli, worldExportFiles } from '../../packages/world-gen/src/cli.ts';
import { WORLD_GENERATOR_VERSION } from '../../packages/world-gen/src/worldGen.ts';
import {
  exportWorldPackage,
  validateWorldPackage,
  WORLD_PACKAGE_FORMAT,
  WORLD_PACKAGE_VERSION,
  worldPackageDigest,
  worldRngVectors,
} from '../../packages/world-gen/src/worldPackage.ts';
import { WorldStore } from '../../packages/world-gen/src/worldStore.ts';

/**
 * The World Generator as the source of truth for the game: the engine-facing package (epoch.world) is valid,
 * deterministic and described by its JSON Schema; the conformance vectors a port must reproduce are up to date; the
 * command line works.
 */

const root = process.cwd();
const store = new WorldStore(root);
const rules = store.loadRules();
const ctx = store.playContext();
const schema = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'unity-importer', 'schemas', 'world-package.schema.json'), 'utf8'));

describe('world package (epoch.world) and conformance', () => {
  it('exports a valid, self-consistent package for many seeds', () => {
    for (let i = 1; i <= 10; i++) {
      const w = store.generate({ seed: 'PKG_' + i });
      const pkg = exportWorldPackage(w, rules, ctx);
      assert.deepEqual(validateWorldPackage(pkg), [], `PKG_${i} is valid`);
      assert.equal(pkg.format, WORLD_PACKAGE_FORMAT);
      assert.equal(pkg.formatVersion, WORLD_PACKAGE_VERSION);
      assert.equal(pkg.generator.version, WORLD_GENERATOR_VERSION);
      assert.equal(pkg.seed, 'PKG_' + i);
      assert.equal(pkg.rulesHash, w.rulesHash);
      assert.equal(pkg.contentHash, w.contentHash);
      assert.equal(pkg.rooms.length, w.zones.length);
      assert.equal(pkg.spawns.player.roomId, w.anchors.start);
      assert.equal(pkg.spawns.boss.roomId, w.anchors.boss);
      assert.equal(pkg.npcs.length, w.npcs.length);
      assert.ok(pkg.clusters.every((c: any) => (c.stage.type === 'authored') === !!w.clusters.find((x: any) => x.id === c.id).authored));
      assert.equal(pkg.progression.criticalPath[pkg.progression.criticalPath.length - 1].roomId, w.anchors.boss);
      assert.ok(!('trace' in pkg) && !JSON.stringify(pkg).includes('"why"'), 'no debug data');
    }
  });

  it('is deterministic: the same seed, rules and content build the same package', () => {
    const a = store.exportPackage({ seed: 'SAME' });
    const b = store.exportPackage({ seed: 'SAME' });
    assert.equal(worldPackageDigest(a), worldPackageDigest(b));
    assert.notEqual(worldPackageDigest(a), worldPackageDigest(store.exportPackage({ seed: 'OTHER' })));
    const changed = JSON.parse(JSON.stringify(rules));
    changed.content.treasureChance = 0.9;
    assert.notEqual(store.exportPackage({ seed: 'SAME', rules: changed }).rulesHash, a.rulesHash, 'a rule change changes the identity');
  });

  it('finds broken packages', () => {
    const pkg = store.exportPackage({ seed: 'BROKEN' });
    const bad = JSON.parse(JSON.stringify(pkg));
    bad.rooms[1].id = bad.rooms[0].id;
    bad.connections[0].to = 'nowhere';
    bad.spawns.boss.roomId = 'nowhere';
    bad.clusters[0].stage = { type: 'weird' };
    bad.rooms[0].bounds.x1 = bad.rooms[0].bounds.x0;
    const problems = validateWorldPackage(bad).map((p: any) => p.path);
    for (const p of ['rooms[1].id', 'connections[0].to', 'spawns.boss.roomId', 'clusters[0].stage.type', 'rooms[0].bounds']) assert.ok(problems.includes(p), p);
    assert.ok(validateWorldPackage({}).some((p: any) => p.path === 'format'));
  });

  it('the JSON Schema describes every part of the package', () => {
    const pkg = store.exportPackage({ seed: 'SCHEMA' });
    for (const k of schema.required) assert.ok(k in pkg, `package has ${k}`);
    for (const k of Object.keys(pkg)) assert.ok(k in schema.properties, `schema documents ${k}`);
    for (const k of Object.keys(pkg.rooms[0])) assert.ok(k in schema.properties.rooms.items.properties, `rooms.${k}`);
    for (const k of Object.keys(pkg.connections[0])) assert.ok(k in schema.properties.connections.items.properties, `connections.${k}`);
    for (const k of Object.keys(pkg.npcs[0])) assert.ok(k in schema.properties.npcs.items.properties, `npcs.${k}`);
    for (const k of Object.keys(pkg.towns[0])) assert.ok(k in schema.properties.towns.items.properties, `towns.${k}`);
    const authored = pkg.clusters.find((c: any) => c.stage.type === 'authored');
    for (const k of Object.keys(authored.stage)) assert.ok(k in schema.properties.clusters.items.properties.stage.oneOf[1].properties, `stage.${k}`);
  });

  it('world_conformance.json and the example package are up to date (npm run world:export)', () => {
    for (const [file, text] of Object.entries(worldExportFiles(store, root))) {
      assert.ok(fs.existsSync(file), `${path.relative(root, file)} exists`);
      assert.equal(fs.readFileSync(file, 'utf8'), text, `${path.relative(root, file)} is up to date — run npm run world:export (and bump WORLD_GENERATOR_VERSION if the generator changed)`);
    }
    const conf = JSON.parse(fs.readFileSync(store.conformancePath, 'utf8'));
    assert.equal(conf.generatorVersion, WORLD_GENERATOR_VERSION);
    for (const v of conf.rng) {
      assert.equal(v.hash, hashSeed(v.seed));
      const r = createRng(v.seed);
      for (const x of v.first) assert.equal(r.next(), x);
    }
    assert.deepEqual(worldRngVectors(['LOOP_1']), conf.rng.slice(0, 1));
    for (const w of conf.worlds) assert.equal(w.digest, worldPackageDigest(store.exportPackage({ seed: w.seed })), `${w.seed} digest`);
  });

  it('runs on the command line', () => {
    const lines: string[] = [];
    assert.equal(runWorldCli(['generate', '--seed', 'CLI_1', '--package'], root, (s) => lines.push(s)), 0);
    const pkg = JSON.parse(lines.join('\n'));
    assert.equal(pkg.seed, 'CLI_1');
    assert.deepEqual(validateWorldPackage(pkg), []);
    lines.length = 0;
    assert.equal(runWorldCli(['play', '--seed', 'CLI_1'], root, (s) => lines.push(s)), 0);
    const play = JSON.parse(lines.join('\n'));
    assert.equal(play.bossReached, true);
    assert.ok(play.completionPath.length >= play.criticalPath.length);
    lines.length = 0;
    assert.equal(runWorldCli(['audit', '--count', '5'], root, (s) => lines.push(s)), 0);
    assert.ok(lines[0]!.startsWith('5 worlds'));
    lines.length = 0;
    assert.equal(runWorldCli(['check'], root, (s) => lines.push(s)), 0, lines.join('\n'));
    assert.equal(runWorldCli(['help'], root, () => undefined), 0);
    assert.equal(runWorldCli(['nope'], root, () => undefined), 1);
  });
});
