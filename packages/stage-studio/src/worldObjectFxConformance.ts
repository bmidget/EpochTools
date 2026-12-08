/**
 * Conformance vectors for the animated world-object effects (`worldObjectFxFrame`), for the Unity
 * port: inputs taken from the real master objects and the frames they must produce.
 *
 *   docs/unity-importer/world-object-fx-conformance.json
 *
 * A port passes when, for every case, `frame(fx, t)` gives the same items in the same order with
 * every number within `tolerance` (numbers here are rounded to 3 decimals). `hash` checks the
 * integer hash (`woRand`) everything is seeded by, and `step` the stop-motion clock (`woFxStep`).
 *
 * Regenerate after changing an effect or the master objects: npm run world-objects:vectors
 * (the test suite fails while the file is out of date).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildWorldObject, woFxStep, woRand, worldObjectFxFrame, worldObjectFxInStill, worldObjectStates } from './worldObjects.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const FX_CONFORMANCE_PATH = path.join('docs', 'unity-importer', 'world-object-fx-conformance.json');
const TIMES = [0, 1.35, 3.7];
/** Effects whose sample is trimmed (fewer sheets / puffs) so the file stays readable. */
const TRIM: Record<string, Record<string, number>> = { cascade: { count: 4 }, smoke: { count: 3 }, leaves: { count: 3 }, splash: { count: 3 }, pool: { count: 3 }, mist: { count: 3 }, jets: { n: 3 } };

function round(v: unknown): unknown {
  if (typeof v === 'number') return Math.round(v * 1000) / 1000;
  if (Array.isArray(v)) return v.map(round);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = round(x);
    return out;
  }
  return v;
}

/** Builds the vectors from the master world objects (first object that uses each effect, per variant). */
export function buildFxConformance(campaignDir: string): any {
  const file = JSON.parse(fs.readFileSync(path.join(campaignDir, 'world-objects.json'), 'utf8'));
  const cases: any[] = [];
  const seen = new Set<string>();
  for (const def of file.objects) {
    for (const epoch of ['stone_age', 'fantasy', 'sci_fi']) {
      for (const st of worldObjectStates(def)) {
        let b: any;
        try {
          b = buildWorldObject(def, epoch, st.id);
        } catch {
          continue;
        }
        for (const fx of b && Array.isArray(b.fx) ? b.fx : []) {
          // one case per effect type and variant (mode / shape / burst / full rings…)
          const variant = [fx.type, fx.mode, fx.shape, fx.burst ? 'burst' : '', fx.full ? 'full' : ''].filter(Boolean).join(':');
          if (seen.has(variant)) continue;
          seen.add(variant);
          const input = Object.assign({}, fx, TRIM[fx.type] || {});
          cases.push({
            id: variant,
            source: `${def.id} ${epoch}/${st.id}`,
            inStill: worldObjectFxInStill(input),
            fx: round(input),
            frames: TIMES.map((t) => ({ t, items: round(worldObjectFxFrame([round(input)], t)) })),
          });
        }
      }
    }
  }
  cases.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const hash: any[] = [];
  for (const [a, b, c] of [[0, 0, 0], [1, 2, 3], [-7, 99, 12], [123456, 7, 4], [2147483647, -2147483648, 5]] as Array<[number, number, number]>) hash.push({ args: [a, b, c], value: woRand(a, b, c) });
  const step: any[] = [];
  for (const [t, fps] of [[0, 12], [1.001, 12], [1.08, 12], [2.5, 8], [0.4, 0]] as Array<[number, number]>) step.push({ t, fps, value: round(woFxStep(t, fps)) });
  return {
    schemaVersion: 1,
    generatedBy: 'EpochTools/stage-studio (npm run world-objects:vectors)',
    reference: 'packages/stage-studio/src/worldObjects.ts — worldObjectFxFrame(fxList, t)',
    tolerance: 0.002,
    notes: [
      'Items are listed back to front (descending sortZ); draw them in this order.',
      'kind "card": a filled polygon (pts: [x, y, z] in object space, world units); ink = dark cut outline, edge = kraft edge offset down-right, glow = additive halo, soft = blurred puff (mist), stripe = glowing seam across a split-flap.',
      'kind "line": a polyline of `width` world units.',
      'light (optional): a point light this frame, in object space.',
      'Inputs of effects with many elements are trimmed (count) here; the algorithm is the same.',
    ],
    hash,
    step,
    cases,
  };
}

/** The vectors as file text: readable head, one case per line. */
export function formatFxConformance(doc: any): string {
  const head = Object.assign({}, doc, { cases: undefined });
  const text = JSON.stringify(head, null, 2).replace(/\n}$/, '');
  return text + ',\n  "cases": [\n' + doc.cases.map((c: any) => '    ' + JSON.stringify(c)).join(',\n') + '\n  ]\n}\n';
}

/** Writes the vectors next to the Unity hand-off docs; returns the path. */
export function writeFxConformance(repoRoot: string): string {
  const out = path.join(repoRoot, FX_CONFORMANCE_PATH);
  fs.writeFileSync(out, formatFxConformance(buildFxConformance(path.join(repoRoot, 'data', 'master', 'BaseCampaign'))), 'utf8');
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = writeFxConformance(process.cwd());
  const n = JSON.parse(fs.readFileSync(out, 'utf8')).cases.length;
  console.log(`Wrote ${n} effect cases to ${out}`);
}
