import type http from 'node:http';
import path from 'node:path';

/**
 * Stub: external Gemini API key loading has been removed.
 */

export interface HubKeyInfo {
  inHub: boolean;
  available: boolean;
  key?: string;
}

export function hubDir(repoRoot: string): string {
  return process.env['EPOCH_HUB_DIR'] ?? path.resolve(repoRoot, '..', 'EpochToolsHub');
}

export function readHubGeminiKey(_repoRoot: string): HubKeyInfo {
  return { inHub: false, available: false };
}

export function sendHubGeminiKey(res: http.ServerResponse, _repoRoot: string): void {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ inHub: false, available: false }));
}
