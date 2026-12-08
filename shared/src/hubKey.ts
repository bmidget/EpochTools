import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';

/**
 * The "attached" Gemini key: when a studio runs inside EpochToolsHub, the hub keeps the user's key
 * in a gitignored `gemini-ai-key` file next to the EpochTools checkout. Studios expose it to the
 * page on `GET /api/hub-gemini-key` so the AI tools work without pasting the key; the page stores
 * it in localStorage and sends it only to Google. Nothing is ever written to data/.
 *
 * `EPOCH_HUB_DIR` overrides the hub folder (default: `<repoRoot>/../EpochToolsHub`).
 */

export interface HubKeyInfo {
  /** The hub folder exists. */
  inHub: boolean;
  /** A non-empty key file was found. */
  available: boolean;
  key?: string;
}

export function hubDir(repoRoot: string): string {
  return process.env['EPOCH_HUB_DIR'] ?? path.resolve(repoRoot, '..', 'EpochToolsHub');
}

export function readHubGeminiKey(repoRoot: string): HubKeyInfo {
  const dir = hubDir(repoRoot);
  const keyFile = path.join(dir, 'gemini-ai-key');
  let key = '';
  if (fs.existsSync(keyFile)) {
    try {
      key = fs.readFileSync(keyFile, 'utf8').trim();
    } catch {
      key = '';
    }
  }
  return key ? { inHub: true, available: true, key } : { inHub: fs.existsSync(dir), available: false };
}

/** Writes the `GET /api/hub-gemini-key` response (never cached). */
export function sendHubGeminiKey(res: http.ServerResponse, repoRoot: string): void {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(readHubGeminiKey(repoRoot)));
}
