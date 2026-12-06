import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PrefabsFile, PuzzlesFile } from '../../../shared/src/schemas.ts';
import { compilePuzzle } from './puzzleEngine.ts';
import { bakeWorldKit, conformanceVectors } from './worldKit.ts';

/**
 * Game-side exports generated from master `puzzles.json` (run `npm run puzzles:export` after changing puzzles):
 *  - puzzle_kits.json        — every puzzle baked into a World Kit (the 3D layout a game importer instantiates);
 *  - puzzle_conformance.json — exact rule runs a game-side interpreter must reproduce.
 * Both are deterministic (no timestamps), so tests can check they are up to date.
 */
export interface UnityExports {
  kits: unknown;
  conformance: unknown;
}

export function buildUnityExports(campaignDir: string): UnityExports {
  const file = JSON.parse(fs.readFileSync(path.join(campaignDir, 'puzzles.json'), 'utf8')) as PuzzlesFile;
  const prefabsPath = path.join(campaignDir, 'prefabs.json');
  const prefabs = fs.existsSync(prefabsPath) ? (JSON.parse(fs.readFileSync(prefabsPath, 'utf8')) as PrefabsFile) : null;
  const puzzles = file.puzzles.map((p) => compilePuzzle(p).puzzle);
  const header = { generatedBy: 'EpochTools puzzle-creator (npm run puzzles:export)', source: 'puzzles.json', formatVersion: 1 };
  return {
    kits: {
      ...header,
      world: file.world ?? null,
      levelHeight: file.levelHeight ?? 1.2,
      kits: puzzles.map((p) => bakeWorldKit(p, {
        world: file.world, levelHeight: file.levelHeight,
        ...(prefabs ? { prefabs: prefabs.prefabs, animations: prefabs.animations } : {}),
      })),
    },
    conformance: {
      ...header,
      abilities: file.abilities,
      puzzles: puzzles.map((p) => conformanceVectors(p, { abilities: file.abilities })),
    },
  };
}

export function writeUnityExports(campaignDir: string): string[] {
  const out = buildUnityExports(campaignDir);
  const written: string[] = [];
  for (const [name, data] of [['puzzle_kits.json', out.kits], ['puzzle_conformance.json', out.conformance]] as const) {
    const target = path.join(campaignDir, name);
    fs.writeFileSync(target, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    written.push(target);
  }
  return written;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = path.resolve(process.argv[2] ?? path.join(process.cwd(), 'data', 'master', 'BaseCampaign'));
  for (const f of writeUnityExports(dir)) console.log(`wrote ${path.relative(process.cwd(), f)}`);
}
