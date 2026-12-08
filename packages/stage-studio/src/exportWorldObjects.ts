/**
 * Exports world objects (world-objects.json + art) for EpochDeckbuilder's Unity project:
 *
 *   <resourcesRoot>/WorldObjects/world-objects.json      manifest (definitions resolved per epoch × state)
 *   <resourcesRoot>/WorldObjects/<id>/<epoch>__<state>.png
 *   <resourcesRoot>/WorldObjects/<id>/<epoch>__<state>__live.png   (animated objects: the base the fx play over)
 *
 * Art per epoch × state: image art (imports / AI) is copied as is; procedural art is copied from its
 * bake (`WorldObjects/<id>/bake__<epoch>__<state>.png`, made with "Bake PNGs" in Stage Studio →
 * World Objects — the browser renders the cardboard). Missing bakes are listed, not fatal.
 *
 * Run: node packages/stage-studio/src/exportWorldObjects.ts <resourcesRoot> [--scope master|merged] [--production-only]
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DataScope, WorldObjectDefinition } from '../../../shared/src/schemas.ts';
import { resolveSpriteFile } from '../../../shared/src/sprites.ts';
import { buildWorldObject, resolveWorldObject, worldObjectEpochs, worldObjectStates } from './worldObjects.ts';
import { WorldObjectStore } from './worldObjectStore.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Sprite path of the browser bake of one epoch × state. */
export function bakedSpritePath(id: string, epoch: string, state: string): string {
  return `WorldObjects/${id}/bake__${epoch}__${state}`;
}

/** The framing sidecar of a baked PNG (`<png>.json`: pivot + unitsPerImage), or null. */
export function readFrame(pngPath: string): { pivot: [number, number]; unitsPerImage: number } | null {
  try {
    const meta = JSON.parse(fs.readFileSync(pngPath.replace(/\.png$/i, '.json'), 'utf8'));
    if (Array.isArray(meta.pivot) && meta.pivot.length === 2 && Number(meta.unitsPerImage) > 0) return { pivot: [Number(meta.pivot[0]), Number(meta.pivot[1])], unitsPerImage: Number(meta.unitsPerImage) };
  } catch {
    // no sidecar (an older bake): the importer falls back to the anchor and size
  }
  return null;
}

export interface WorldObjectExportSummary {
  dir: string;
  objects: number;
  images: number;
  /** `<id> <epoch>/<state>` entries without art (no bake yet, or a missing sprite). */
  missing: string[];
}

export function exportWorldObjects(repoRoot: string, resourcesRoot: string, opts: { scope?: DataScope; productionOnly?: boolean } = {}): WorldObjectExportSummary {
  const store = new WorldObjectStore(repoRoot);
  const file = store.load(opts.scope ?? 'master').file;
  const dir = path.join(path.resolve(resourcesRoot), 'WorldObjects');
  fs.mkdirSync(dir, { recursive: true });
  const epochs = worldObjectEpochs();
  const missing: string[] = [];
  let images = 0;
  const out: any[] = [];
  for (const def of file.objects as WorldObjectDefinition[]) {
    if (opts.productionOnly && def.status !== 'production') continue;
    const entry: any = {
      id: def.id, label: def.label, category: def.category, scope: def.scope, status: def.status,
      links: def.links, monument: def.monument ?? null, size: def.size, biomes: def.biomes ?? ['*'],
      motion: def.motion ?? {}, emission: def.emission ?? null, anchor: def.anchor ?? [0.5, 1],
      states: worldObjectStates(def).map((s: any) => ({ id: s.id, label: s.label ?? s.id, when: s.when ?? null, hidden: !!s.hidden })),
      epochs: {} as Record<string, any>,
    };
    for (const ep of epochs) {
      const e: any = {
        mode: 'look', label: def.label, art: {} as Record<string, string | null>, frames: {} as Record<string, unknown>,
        liveArt: {} as Record<string, string>, liveFrames: {} as Record<string, unknown>, lights: {} as Record<string, unknown>, fx: {} as Record<string, unknown>,
      };
      for (const st of worldObjectStates(def)) {
        const r = resolveWorldObject(def, ep, st.id);
        e.mode = r.mode;
        e.label = r.label;
        if (r.hidden) {
          e.art[st.id] = null;
          continue;
        }
        const sprite = r.sourceType === 'sprite' ? r.sprite : r.sourceType === 'procedural' ? bakedSpritePath(def.id, ep, st.id) : '';
        const found = sprite ? resolveSpriteFile(store.repo, sprite + '.png') : null;
        const rel = `WorldObjects/${def.id}/${ep}__${st.id}`;
        if (found) {
          fs.mkdirSync(path.join(dir, def.id), { recursive: true });
          fs.copyFileSync(found.filePath, path.join(dir, def.id, `${ep}__${st.id}.png`));
          e.art[st.id] = rel;
          images++;
          // framing: image art stands on its anchor and is size.h tall; bakes carry their own (sidecar)
          e.frames[st.id] = r.sourceType === 'sprite' ? { pivot: r.anchor, unitsPerImage: r.size.h } : readFrame(found.filePath);
        } else {
          e.art[st.id] = null;
          missing.push(`${def.id} ${ep}/${st.id}`);
        }
        try {
          const b: any = buildWorldObject(def, ep, st.id);
          e.lights[st.id] = b.lights;
          // animated effects: port worldObjectFxFrame (packages/stage-studio/src/worldObjects.ts) to play them
          if (Array.isArray(b.fx) && b.fx.length) {
            e.fx[st.id] = b.fx;
            // …over the live base (without what the effects draw themselves); the still art is the fallback
            const liveFound = r.sourceType === 'procedural' ? resolveSpriteFile(store.repo, bakedSpritePath(def.id, ep, st.id) + '__live.png') : null;
            if (liveFound) {
              fs.copyFileSync(liveFound.filePath, path.join(dir, def.id, `${ep}__${st.id}__live.png`));
              e.liveArt[st.id] = rel + '__live';
              e.liveFrames[st.id] = readFrame(liveFound.filePath);
              images++;
            } else if (found) missing.push(`${def.id} ${ep}/${st.id} (live base for its animation)`);
          }
        } catch {
          e.lights[st.id] = [];
        }
      }
      entry.epochs[ep] = e;
    }
    out.push(entry);
  }
  fs.writeFileSync(path.join(dir, 'world-objects.json'), JSON.stringify({ schemaVersion: 1, generatedBy: 'EpochTools/stage-studio', objects: out }, null, 2) + '\n', 'utf8');
  return { dir, objects: out.length, images, missing };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const target = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--scope');
  if (!target) {
    throw new Error('Usage: node packages/stage-studio/src/exportWorldObjects.ts <resourcesRoot> [--scope master|merged] [--production-only]');
  }
  const scopeArg = args.indexOf('--scope') >= 0 ? args[args.indexOf('--scope') + 1] : undefined;
  const summary = exportWorldObjects(process.cwd(), target, { scope: scopeArg === 'merged' ? 'merged' : 'master', productionOnly: args.includes('--production-only') });
  console.log(`Exported ${summary.objects} world objects and ${summary.images} images to ${summary.dir}`);
  if (summary.missing.length) console.log(`${summary.missing.length} without art (bake them in Stage Studio → World Objects → Bake PNGs):\n  ` + summary.missing.slice(0, 40).join('\n  '));
}
