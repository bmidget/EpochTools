import fs from 'node:fs';
import type http from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Shared modules that studio pages import directly as ES modules (`/shared/src/<file>.ts`),
 * served with their TypeScript types stripped. Only the files listed here are served — never the
 * server-side helpers.
 */
export const SHARED_BROWSER_MODULES = ['gemini.ts'] as const;

const SHARED_DIR = path.dirname(fileURLToPath(import.meta.url));
const cache = new Map<string, { mtime: number; code: string }>();

/** Type-stripped source of a shared browser module, or null when `name` is not one. */
export function sharedModuleSource(name: string): string | null {
  if (!(SHARED_BROWSER_MODULES as readonly string[]).includes(name)) return null;
  const file = path.join(SHARED_DIR, name);
  if (!fs.existsSync(file)) return null;
  const mtime = fs.statSync(file).mtimeMs;
  let hit = cache.get(file);
  if (!hit || hit.mtime !== mtime) {
    hit = { mtime, code: stripTypeScriptTypes(fs.readFileSync(file, 'utf8'), { mode: 'strip' }) };
    cache.set(file, hit);
  }
  return hit.code;
}

/** Serves `GET /shared/src/<name>.ts`; returns false when the path is not a shared browser module. */
export function serveSharedModule(res: http.ServerResponse, urlPath: string): boolean {
  const m = /^\/shared\/src\/([a-zA-Z0-9_-]+\.ts)$/.exec(urlPath);
  if (!m) return false;
  const code = sharedModuleSource(m[1] as string);
  if (code === null) return false;
  res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(code);
  return true;
}
