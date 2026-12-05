import fs from 'node:fs';
import path from 'node:path';
import type { DataRepository } from './repository.ts';

/**
 * Read-only access to sprite assets under `data/master/Sprites` and `data/playground/sprites`,
 * shared by the studios that preview puppets (Combat Studio arena, Stage Studio props).
 */

export const SPRITE_CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

/** Resolves `rel` under `root`, rejecting anything that escapes the root. */
export function resolveInside(root: string, rel: string): string | null {
  const absRoot = path.resolve(root);
  const candidate = path.resolve(absRoot, rel.replace(/^[/\\]+/, ''));
  const inside = candidate.startsWith(absRoot + '/') || candidate.startsWith(absRoot + '\\');
  return inside ? candidate : null;
}

/** Sprite roots searched in order (master first, then playground). */
export function spriteRoots(repo: DataRepository): string[] {
  return [repo.masterSpritesDir, path.join(repo.playgroundDir, 'sprites')];
}

/**
 * Resolves a sprite-relative path to an absolute file inside one of the allowed sprite roots.
 * Returns null for traversal attempts, unknown extensions, directories or missing files.
 */
export function resolveSpriteFile(
  repo: DataRepository,
  relPath: string
): { filePath: string; contentType: string } | null {
  const dot = relPath.lastIndexOf('.');
  const ext = dot >= 0 ? relPath.slice(dot).toLowerCase() : '';
  const contentType = SPRITE_CONTENT_TYPES[ext];
  if (!contentType || relPath.includes('\0')) return null;
  for (const root of spriteRoots(repo)) {
    const candidate = resolveInside(root, relPath);
    if (!candidate || !fs.existsSync(candidate)) continue;
    try {
      if (!fs.statSync(candidate).isFile()) continue;
      return { filePath: candidate, contentType };
    } catch {
      continue;
    }
  }
  return null;
}

/** Reads a rig.json (path relative to the master sprite root); null when missing or invalid. */
export function readRigJson(repo: DataRepository, rigPath: string): unknown | null {
  const abs = resolveInside(repo.masterSpritesDir, rigPath);
  if (!abs || !fs.existsSync(abs)) return null;
  try {
    return JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch {
    return null;
  }
}

/** Width/height from a PNG's IHDR chunk, or null when the buffer is not a PNG. */
export function pngDimensions(buf: Uint8Array): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i++) if (buf[i] !== sig[i]) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}
