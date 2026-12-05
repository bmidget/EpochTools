import fs from 'node:fs';
import path from 'node:path';
import { getArenaCast } from '../../combat-studio/src/arena.ts';
import type { DataRepository } from '../../../shared/src/repository.ts';
import type { FoliageConfig } from '../../../shared/src/schemas.ts';
import { pngDimensions, readRigJson, resolveSpriteFile, spriteRoots } from '../../../shared/src/sprites.ts';

/**
 * Props that can be stood on the Stage Studio preview to judge foliage "in the mix":
 * the Combat Studio arena cast (same puppets / sizes as the Interactive Battle) plus every
 * rig and standalone `front.png` sprite found under the sprite roots.
 */

export type StagePropVisual =
  | { kind: 'rig'; heightUnits: number; rig: unknown | null }
  | { kind: 'image'; heightUnits: number; sprite: string };

export interface StagePropEntry {
  id: string;
  label: string;
  group: string;
  visual: StagePropVisual;
}

function titleCase(id: string): string {
  return id.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Default world height for an image prop, by the sprite folder it lives in. */
function defaultHeight(group: string): number {
  if (group === 'Items') return 0.9;
  if (group === 'Enemies') return 2.2;
  if (group === 'Characters') return 2.4;
  return 1.5;
}

export function listStageProps(repo: DataRepository, puppetSizes: Record<string, number>): StagePropEntry[] {
  const out: StagePropEntry[] = [];
  const seen = new Set<string>();
  for (const root of spriteRoots(repo)) {
    if (!fs.existsSync(root)) continue;
    for (const dirName of fs.readdirSync(root)) {
      if (!fs.statSync(path.join(root, dirName)).isDirectory()) continue;
      const dir = { name: dirName };
      // Rigs: <root>/<id>/rig.json (master only, as in the arena).
      const rigRel = `${dir.name}/rig.json`;
      if (root === repo.masterSpritesDir && fs.existsSync(path.join(root, rigRel)) && !seen.has(`rig:${dir.name}`)) {
        seen.add(`rig:${dir.name}`);
        out.push({
          id: `rig:${dir.name}`,
          label: `${titleCase(dir.name)} (rig)`,
          group: 'Puppets',
          visual: { kind: 'rig', heightUnits: puppetSizes[dir.name] ?? 2.2, rig: readRigJson(repo, rigRel) },
        });
      }
      // Images: <root>/<Group>/<name>/front.png
      const groupDir = path.join(root, dir.name);
      for (const subName of fs.readdirSync(groupDir)) {
        if (!fs.statSync(path.join(groupDir, subName)).isDirectory()) continue;
        const sub = { name: subName };
        const rel = `${dir.name}/${sub.name}/front.png`;
        if (!fs.existsSync(path.join(root, rel)) || seen.has(`img:${rel}`)) continue;
        seen.add(`img:${rel}`);
        out.push({
          id: `img:${rel}`,
          label: titleCase(sub.name),
          group: dir.name,
          visual: { kind: 'image', heightUnits: puppetSizes[sub.name] ?? defaultHeight(dir.name), sprite: rel },
        });
      }
    }
  }
  return out.sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
}

export function getStageProps(repo: DataRepository) {
  const bundle = repo.loadScope('merged');
  const sizes: Record<string, number> = {};
  for (const p of bundle.puppets.puppets) {
    const h = p.size?.height;
    if (typeof h === 'number') sizes[p.id] = h;
  }
  return { cast: getArenaCast(repo, bundle), sprites: listStageProps(repo, sizes) };
}

/** Cutouts with on-disk sprite resolution (`<sprite>.png` under the sprite roots). */
export function describeCutoutSprites(repo: DataRepository, foliage: FoliageConfig) {
  return (foliage.cutouts ?? []).map((c) => {
    const rel = /\.(png|jpe?g)$/i.test(c.sprite) ? c.sprite : `${c.sprite}.png`;
    const found = resolveSpriteFile(repo, rel);
    let dims: { width: number; height: number } | null = null;
    if (found && found.contentType === 'image/png') {
      dims = pngDimensions(fs.readFileSync(found.filePath));
    }
    return {
      id: c.id,
      sprite: c.sprite,
      kind: c.kind,
      spritePath: rel,
      found: !!found,
      width: dims?.width ?? null,
      height: dims?.height ?? null,
    };
  });
}
