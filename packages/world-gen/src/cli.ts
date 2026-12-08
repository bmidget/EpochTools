import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateWorldPackage } from './worldPackage.ts';
import { auditWorldPlay, worldCriticalPath } from './worldPlay.ts';
import { WorldStore } from './worldStore.ts';

/**
 * World generator on the command line (pipelines, CI, the game's build):
 *
 *   npm run world -- generate --seed LOOP_1 [--package] [--draft] [--out file.json]
 *       the world JSON (with its trace), or with --package the engine-facing package (epoch.world)
 *   npm run world -- play --seed LOOP_1
 *       plays the world to a fixed point: critical / completion path, quests, flags nothing sets
 *   npm run world -- audit [--count 100] [--play]
 *       spec-check pass rates over many seeds (and, with --play, how far a play-through gets)
 *   npm run world:export
 *       writes docs/unity-importer/conformance/world_conformance.json and docs/unity-importer/examples/world-LOOP_1.json
 *   npm run world -- check
 *       exits 1 when those files are out of date (the generator, the rules or the content changed)
 */

export function worldExampleSeed(): string {
  return 'LOOP_1';
}

export function worldExampleFile(repoRoot: string): string {
  return path.join(repoRoot, 'docs', 'unity-importer', 'examples', 'world-' + worldExampleSeed() + '.json');
}

/** The files `world:export` writes, as { path: contents }. */
export function worldExportFiles(store: WorldStore, repoRoot: string): Record<string, string> {
  return {
    [store.conformancePath]: JSON.stringify(store.conformance(), null, 2) + '\n',
    [worldExampleFile(repoRoot)]: JSON.stringify(store.exportPackage({ seed: worldExampleSeed() }), null, 2) + '\n',
  };
}

function arg(args: string[], name: string, fallback?: string): string | undefined {
  const i = args.indexOf('--' + name);
  if (i < 0) return fallback;
  const v = args[i + 1];
  return v === undefined || v.startsWith('--') ? 'true' : v;
}

export function runWorldCli(argv: string[], repoRoot = process.cwd(), log: (s: string) => void = (s) => console.log(s)): number {
  const [cmd = 'help', ...args] = argv;
  const store = new WorldStore(repoRoot);
  const out = (data: unknown) => {
    const file = arg(args, 'out');
    const text = JSON.stringify(data, null, 2) + '\n';
    if (file && file !== 'true') {
      fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
      fs.writeFileSync(file, text, 'utf8');
      log('wrote ' + file);
    } else log(text.trimEnd());
  };
  if (cmd === 'generate') {
    const body = { seed: arg(args, 'seed', 'LOOP_1'), includeDraftStages: arg(args, 'draft') === 'true' };
    if (arg(args, 'package') === 'true') {
      const pkg = store.exportPackage(body);
      const problems = validateWorldPackage(pkg);
      if (problems.length) {
        log('invalid package: ' + JSON.stringify(problems));
        return 1;
      }
      out(pkg);
    } else out(store.generate(body));
    return 0;
  }
  if (cmd === 'play') {
    const w = store.generate({ seed: arg(args, 'seed', 'LOOP_1') });
    const a = auditWorldPlay(w, store.playContext());
    out({
      seed: w.seed,
      criticalPath: (worldCriticalPath(w) || []).map((s: any) => s.label),
      completionPath: (worldCriticalPath(w, { all: true }) || []).map((s: any) => s.label),
      bossReached: a.bossReached, rooms: a.reachedRooms + '/' + a.rooms, keysMissing: a.keysMissing, quests: a.quests,
      neverSet: a.neverSet, neverAvailable: a.neverAvailable, steps: a.history,
    });
    return 0;
  }
  if (cmd === 'audit') {
    const r = store.audit({ count: Number(arg(args, 'count', '100')), play: arg(args, 'play') === 'true' });
    if (arg(args, 'out')) out(r);
    else {
      log(r.count + ' worlds in ' + r.ms + ' ms · ' + r.softLocks + ' soft-locks');
      for (const c of r.checks) log((c.rate === 1 ? '✓ ' : '✗ ') + c.label + ' — ' + Math.round(c.rate * 1000) / 10 + '%' + (c.failSeeds.length ? ' (e.g. ' + c.failSeeds.slice(0, 3).join(', ') + ')' : ''));
      if (r.play) {
        log('play: boss reached ' + Math.round(r.play.bossReached * 100) + '% · all keys ' + Math.round(r.play.allKeys * 100) + '% · all rooms ' + Math.round(r.play.allRooms * 100) + '%');
        for (const q of r.play.quests) log('  quest ' + q.title + ': completable in ' + Math.round(q.rate * 100) + '%');
        for (const f of r.play.neverSet) log('  flag nothing sets: ' + f.id + ' (' + Math.round(f.rate * 100) + '% of worlds)');
      }
    }
    return r.softLocks || r.checks.some((c: any) => c.rate < 1) ? 1 : 0;
  }
  if (cmd === 'export' || cmd === 'check') {
    const files = worldExportFiles(store, repoRoot);
    let stale = 0;
    for (const [file, text] of Object.entries(files)) {
      const now = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      if (now === text) continue;
      stale++;
      if (cmd === 'export') {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text, 'utf8');
        log('wrote ' + path.relative(repoRoot, file));
      } else log('out of date: ' + path.relative(repoRoot, file) + ' (run npm run world:export)');
    }
    if (!stale) log('world conformance files are up to date');
    return cmd === 'check' && stale ? 1 : 0;
  }
  log('usage: npm run world -- generate|play|audit|export|check [--seed S] [--package] [--out file] [--count N] [--play] [--draft]');
  return cmd === 'help' ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runWorldCli(process.argv.slice(2));
}
