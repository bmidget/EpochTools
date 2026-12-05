/**
 * Test helpers for the data-file tests: a tiny contract checker for JSON
 * structures, a shape extractor for golden snapshots, and a temp copy of the
 * data folder so write tests never touch the real files.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCombatStudioServer } from '../../packages/combat-studio/src/server.ts';

// ---------------------------------------------------------------------------
// Contract checker
// ---------------------------------------------------------------------------

/**
 * A check for one value. Object specs use `key` (required) and `key?`
 * (optional). `closed: true` rejects keys the spec doesn't list — used for the
 * structures where a typo would silently do nothing (curse, pattern, level…).
 */
export type Check =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'object'
  | 'array'
  | 'string[]'
  | { oneOf: readonly unknown[] }
  | { arrayOf: Check; nonEmpty?: boolean }
  | { shape: Spec; closed?: boolean }
  | { anyOf: Check[] }
  | ((value: unknown) => string | null);

export type Spec = Record<string, Check>;

export function validate(value: unknown, check: Check, at = '$'): string[] {
  const fail = (msg: string) => [`${at}: ${msg}`];
  if (typeof check === 'function') {
    const msg = check(value);
    return msg ? fail(msg) : [];
  }
  if (typeof check === 'string') {
    switch (check) {
      case 'string': return typeof value === 'string' ? [] : fail(`expected string, got ${describe(value)}`);
      case 'number': return typeof value === 'number' && Number.isFinite(value) ? [] : fail(`expected number, got ${describe(value)}`);
      case 'integer': return Number.isInteger(value) ? [] : fail(`expected integer, got ${describe(value)}`);
      case 'boolean': return typeof value === 'boolean' ? [] : fail(`expected boolean, got ${describe(value)}`);
      case 'object': return isObject(value) ? [] : fail(`expected object, got ${describe(value)}`);
      case 'array': return Array.isArray(value) ? [] : fail(`expected array, got ${describe(value)}`);
      case 'string[]':
        return Array.isArray(value) && value.every((v) => typeof v === 'string') ? [] : fail(`expected string[], got ${describe(value)}`);
    }
  }
  if ('oneOf' in check) {
    return check.oneOf.includes(value) ? [] : fail(`expected one of ${JSON.stringify(check.oneOf)}, got ${JSON.stringify(value)}`);
  }
  if ('anyOf' in check) {
    const results = check.anyOf.map((c) => validate(value, c, at));
    return results.some((r) => r.length === 0) ? [] : results[0]!;
  }
  if ('arrayOf' in check) {
    if (!Array.isArray(value)) return fail(`expected array, got ${describe(value)}`);
    if (check.nonEmpty && value.length === 0) return fail('expected a non-empty array');
    return value.flatMap((v, i) => validate(v, check.arrayOf, `${at}[${i}]`));
  }
  // shape
  if (!isObject(value)) return fail(`expected object, got ${describe(value)}`);
  const errors: string[] = [];
  const known = new Set<string>();
  for (const [rawKey, sub] of Object.entries(check.shape)) {
    const optional = rawKey.endsWith('?');
    const key = optional ? rawKey.slice(0, -1) : rawKey;
    known.add(key);
    if (!(key in value)) {
      if (!optional) errors.push(`${at}.${key}: missing required field`);
      continue;
    }
    errors.push(...validate(value[key], sub, `${at}.${key}`));
  }
  if (check.closed) {
    for (const key of Object.keys(value)) {
      if (!known.has(key)) errors.push(`${at}.${key}: unknown field (allowed: ${[...known].join(', ')})`);
    }
  }
  return errors;
}

export function assertValid(value: unknown, check: Check, label: string): void {
  const errors = validate(value, check);
  assert.equal(errors.length, 0, `${label} does not match its contract:\n  ${errors.slice(0, 25).join('\n  ')}`);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function describe(v: unknown): string {
  return v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
}

// Reusable checks
export const nonNegative: Check = (v) => (typeof v === 'number' && v >= 0 ? null : `expected a number >= 0, got ${JSON.stringify(v)}`);
export const positiveInt: Check = (v) => (Number.isInteger(v) && (v as number) >= 1 ? null : `expected an integer >= 1, got ${JSON.stringify(v)}`);
export const dataId: Check = (v) =>
  typeof v === 'string' && /^[a-z0-9_]+$/.test(v) ? null : `expected an id of lowercase letters, digits and underscores, got ${JSON.stringify(v)}`;

// ---------------------------------------------------------------------------
// Shapes (golden snapshots)
// ---------------------------------------------------------------------------

/**
 * Flattens a JSON value into sorted "path: type" lines. Arrays merge their
 * elements under `path[]`, so adding content doesn't change the shape but
 * adding/renaming/removing a field or changing its type does.
 */
export function shapeLines(value: unknown, ignore: (p: string) => boolean = () => false): string[] {
  const seen = new Map<string, Set<string>>();
  const walk = (v: unknown, p: string) => {
    if (ignore(p)) return;
    const type = v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
    if (!seen.has(p)) seen.set(p, new Set());
    seen.get(p)!.add(type);
    if (Array.isArray(v)) v.forEach((item) => walk(item, `${p}[]`));
    else if (isObject(v)) for (const [k, child] of Object.entries(v)) walk(child, p === '$' ? k : `${p}.${k}`);
  };
  walk(value, '$');
  return [...seen.entries()].map(([p, types]) => `${p}: ${[...types].sort().join('|')}`).sort();
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export const REPO_ROOT = process.cwd();
export const MASTER_DIR = path.join(REPO_ROOT, 'data', 'master', 'BaseCampaign');
export const PLAYGROUND_DIR = path.join(REPO_ROOT, 'data', 'playground');

export function readJson<T = unknown>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

/** Copies data/master/BaseCampaign and data/playground into a temp repo root (sprites are not copied). */
export function makeTempDataRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epoch-data-'));
  fs.cpSync(MASTER_DIR, path.join(root, 'data', 'master', 'BaseCampaign'), { recursive: true });
  fs.cpSync(PLAYGROUND_DIR, path.join(root, 'data', 'playground'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data', 'master', 'Sprites'), { recursive: true });
  return root;
}

export function removeTempDataRoot(root: string): void {
  fs.rmSync(root, { recursive: true, force: true });
}

/** Runs a Combat Studio server on a data root for the duration of `fn`. */
export async function withStudioServer(root: string, fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const warn = console.warn;
  console.warn = () => {}; // temp roots have no node_modules (icon fallback warning)
  const server = createCombatStudioServer(root);
  console.warn = warn;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

export function postJson(url: string, body: unknown): Promise<Response> {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
