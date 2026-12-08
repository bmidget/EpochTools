/**
 * One-time migration of clip `item` angles to the hand frame (docs/puppets/decisions.md D34):
 * legacy angles (item sprite upright at 0, + = clockwise facing right) become angles from the hand's
 * axis (0 = continuing the hand, + = forward) via `legacyItemToHand` — exact for hands hanging
 * straight down, the pose the legacy values were authored on — and the clip gets
 * `itemFrame: "hand"`. A clip whose first stop inherited the legacy rest (upright) gets that
 * explicitly. Clips that never set `item` only get the flag. Idempotent.
 *
 *   node packages/puppet-maker/scripts/migrate-clip-items.ts [repoRoot]
 *
 * Master clips are shipped data: run this deliberately (it was run once when the hand frame was
 * introduced); playground clips are migrated too.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AnimationClip } from '../../../shared/src/schemas.ts';
import { legacyItemToHand } from '../src/engine/held.ts';

export function migrateClip(clip: AnimationClip): AnimationClip {
  if (clip.itemFrame === 'hand') return clip;
  const out: AnimationClip = JSON.parse(JSON.stringify(clip));
  const uses = out.stops.some((s) => s.pose?.item !== undefined || s.pose?.offItem !== undefined);
  if (uses) {
    out.stops.forEach((s, i) => {
      s.pose ??= {};
      if (s.pose.item !== undefined) s.pose.item = legacyItemToHand(s.pose.item);
      else if (i === 0) s.pose.item = legacyItemToHand(0);
      if (s.pose.offItem !== undefined) s.pose.offItem = legacyItemToHand(s.pose.offItem);
    });
  }
  // keep the key order readable: itemFrame next to the other clip settings
  const { stops, markers, ...rest } = out;
  return { ...rest, itemFrame: 'hand', stops, ...(markers ? { markers } : {}) } as AnimationClip;
}

/** Migrates the clip files of a repo in place; returns the number of clips changed per file. */
export function migrateRepo(root: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const file of ['data/master/Sprites/Animations/clips.json', 'data/playground/sprites/Animations/clips.json']) {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) continue;
    const doc = JSON.parse(fs.readFileSync(full, 'utf8')) as { clips: AnimationClip[] };
    let n = 0;
    doc.clips = doc.clips.map((c) => {
      const m = migrateClip(c);
      if (m !== c) n++;
      return m;
    });
    if (n) fs.writeFileSync(full, JSON.stringify(doc, null, file.includes('master') ? 1 : 2) + '\n', 'utf8');
    out[file] = n;
  }
  return out;
}

// run only when executed directly (tests import `migrateClip`)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [file, n] of Object.entries(migrateRepo(path.resolve(process.argv[2] ?? process.cwd())))) {
    console.log(`${file}: ${n} clip(s) migrated to the hand frame`);
  }
}
