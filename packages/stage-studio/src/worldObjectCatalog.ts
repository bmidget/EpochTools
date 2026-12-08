import fs from 'node:fs';
import path from 'node:path';
import type { WorldObjectsFile } from '../../../shared/src/schemas.ts';
import { StageStore } from '../../stage-creator/src/stageStore.ts';
import type { WorldObjectStore } from './worldObjectStore.ts';
import { resolveWorldObject, worldObjectEpochs } from './worldObjects.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * What world objects link to and who uses it: the Stage Creator catalogue (objects, overlay items,
 * special objects, town buildings, connectors, hot-spot types), puzzle prefabs (prefabs.json) and
 * epoch landmarks (epochs.json), with placement counts from stages, town layouts and puzzles.
 */

export interface CatalogueEntry {
  catalogue: string;
  key: string;
  label: string;
  /** Footprint / height in bricks when the catalogue has them. */
  footprint?: { w: number; d: number };
  height?: number;
  description?: string;
  color?: string;
  sideView?: { w: number; h: number };
}

export interface CoverageRow extends CatalogueEntry {
  /** How many times stages / towns / puzzles place it (cells for overlay items). */
  placements: number;
  /** Stage ids (towns as `town:<id>`, puzzles as `puzzle:<id>`, landmarks as `biome:<id>`). */
  usedBy: string[];
  /** World objects linked to this key. */
  objects: string[];
  defaultObject: string | null;
  /** Epochs the default object has art for. */
  art: Record<string, boolean>;
}

function readJson(file: string): any {
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

/** Every linkable catalogue entry, grouped by catalogue. */
export function catalogueEntries(repoRoot: string): Record<string, CatalogueEntry[]> {
  const stages = new StageStore(repoRoot);
  let defs: any = {};
  try {
    defs = stages.loadDefinitions();
  } catch {
    defs = {};
  }
  const dir = stages.campaignDir;
  const out: Record<string, CatalogueEntry[]> = {};
  const push = (catalogue: string, e: CatalogueEntry) => (out[catalogue] = out[catalogue] || []).push(e);
  for (const o of defs.objects ?? []) push('objects', { catalogue: 'objects', key: o.id, label: o.label || o.id, footprint: o.footprint, height: o.height, color: o.color });
  for (const o of defs.overlay ?? []) push('overlay', { catalogue: 'overlay', key: o.id, label: o.label || o.id, footprint: { w: 1, d: 1 }, height: o.height, color: o.color });
  for (const o of defs.specialObjects ?? []) push('specialObjects', { catalogue: 'specialObjects', key: o.key, label: o.label || o.key, footprint: o.footprint, height: o.height, description: o.description, color: o.color, sideView: o.sideView });
  for (const o of defs.townBuildings ?? []) push('townBuildings', { catalogue: 'townBuildings', key: o.id, label: o.label || o.id, footprint: { w: o.w, d: Math.max(2, Math.round(o.w * 0.6)) }, height: o.h, color: o.color });
  for (const o of defs.connectorTypes ?? []) push('connectorTypes', { catalogue: 'connectorTypes', key: o.id, label: o.label || o.id, color: o.color });
  for (const o of defs.hotspotTypes ?? []) push('hotspotTypes', { catalogue: 'hotspotTypes', key: o.id, label: o.label || o.id, description: o.description, color: o.color });
  const prefabs = readJson(path.join(dir, 'prefabs.json'));
  for (const p of prefabs.prefabs ?? []) {
    if (!p || !p.id) continue;
    const size = p.size || {};
    const cells = Array.isArray(size.cells) ? size.cells : null;
    const states = p.states && typeof p.states === 'object' ? Object.keys(p.states) : [];
    push('prefabs', {
      catalogue: 'prefabs', key: p.id, label: p.name || p.id,
      description: [p.notes, states.length ? 'States: ' + states.join(', ') : ''].filter(Boolean).join(' '),
      footprint: cells ? { w: Number(cells[0]) || 1, d: Number(cells[1]) || 1 } : undefined,
      height: typeof size.height === 'number' ? size.height : undefined,
    });
  }
  const epochs = readJson(path.join(dir, 'epochs.json'));
  const seen = new Set<string>();
  for (const b of epochs.biomes ?? []) {
    for (const id of b.landmarkIds ?? []) {
      if (seen.has(id)) continue;
      seen.add(id);
      const shifts = (epochs.landmarkTransformations ?? []).filter((t: any) => t.landmarkId === id);
      const desc = shifts.length ? shifts.map((t: any) => `${t.fromState} → ${t.toState}`).join(', ') : undefined;
      push('landmarks', { catalogue: 'landmarks', key: id, label: id.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()), description: desc ? `Epoch landmark of ${b.name || b.id}: ${desc}` : `Epoch landmark of ${b.name || b.id}` });
    }
  }
  return out;
}

/** Placement counts and users per `catalogue:key`. */
export function catalogueUsageCounts(repoRoot: string): Record<string, { placements: number; usedBy: string[] }> {
  const stages = new StageStore(repoRoot);
  const out: Record<string, { placements: number; usedBy: string[] }> = {};
  const add = (catalogue: string, key: unknown, by: string, n = 1) => {
    if (typeof key !== 'string' || !key) return;
    const k = catalogue + ':' + key;
    const row = out[k] || (out[k] = { placements: 0, usedBy: [] });
    row.placements += n;
    if (!row.usedBy.includes(by)) row.usedBy.push(by);
  };
  for (const s of stages.loadAll() as any[]) {
    const legend = s.legend?.overlay ?? {};
    const counts: Record<string, number> = {};
    for (const row of s.layers?.overlay ?? []) if (typeof row === 'string') for (const ch of row) if (legend[ch]) counts[legend[ch]] = (counts[legend[ch]] || 0) + 1;
    for (const [id, n] of Object.entries(counts)) add('overlay', id, s.id, n);
    for (const o of s.objects ?? []) add(o.type === 'special' ? 'specialObjects' : 'objects', o.type === 'special' ? o.key : o.type, s.id);
    for (const h of s.hotspots ?? []) add('hotspotTypes', h.type, s.id);
    for (const c of s.connectors ?? []) add('connectorTypes', c.type, s.id);
  }
  for (const id of stages.townIds()) {
    let t: any = null;
    try {
      t = stages.loadTown(id);
    } catch {
      continue;
    }
    for (const b of t.buildings ?? []) add('townBuildings', b.type, 'town:' + id);
    for (const l of t.landmarks ?? []) add('specialObjects', l.key, 'town:' + id);
  }
  const dir = stages.campaignDir;
  const prefabIds = new Set<string>(((readJson(path.join(dir, 'prefabs.json')).prefabs ?? []) as any[]).map((p) => p && p.id).filter(Boolean));
  const puzzles = readJson(path.join(dir, 'puzzles.json'));
  for (const pz of puzzles.puzzles ?? []) {
    const walk = (v: any) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') {
        for (const k of ['kind', 'object', 'look']) if (typeof v[k] === 'string' && prefabIds.has(v[k])) add('prefabs', v[k], 'puzzle:' + pz.id);
        Object.values(v).forEach(walk);
      }
    };
    walk(pz);
  }
  const epochs = readJson(path.join(dir, 'epochs.json'));
  for (const b of epochs.biomes ?? []) for (const id of b.landmarkIds ?? []) add('landmarks', id, 'biome:' + b.id);
  return out;
}

/** Reference lists for validateWorldObjects. */
export function worldObjectRefs(repoRoot: string, store: WorldObjectStore): Record<string, any> {
  const entries = catalogueEntries(repoRoot);
  const catalogues: Record<string, string[]> = {};
  for (const [k, list] of Object.entries(entries)) catalogues[k] = list.map((e) => e.key);
  for (const k of ['objects', 'overlay', 'specialObjects', 'townBuildings', 'connectorTypes', 'hotspotTypes', 'prefabs', 'landmarks']) catalogues[k] = catalogues[k] || [];
  const stages = new StageStore(repoRoot);
  const monuments: Record<string, string[]> = {};
  try {
    for (const m of stages.loadMonumentRecords()) monuments[m['id']] = (m['scenarios'] ?? []).map((s: any) => s.id);
  } catch {
    // no monuments
  }
  const epochsFile = readJson(path.join(stages.campaignDir, 'epochs.json'));
  const epochs = (epochsFile.epochs ?? []).map((e: any) => e.id).filter(Boolean);
  const biomes = (epochsFile.biomes ?? []).map((b: any) => b.id).filter(Boolean);
  const sprites: Record<string, boolean> = {};
  for (const k of Object.keys(store.listArt())) sprites[k] = true;
  return { catalogues, monuments, epochs: epochs.length ? epochs : worldObjectEpochs(), biomes, sprites };
}

/** One row per catalogue entry: placements, who uses it, which world objects draw it and their art. */
export function worldObjectCoverage(repoRoot: string, file: WorldObjectsFile, sprites: Record<string, boolean>): CoverageRow[] {
  const entries = catalogueEntries(repoRoot);
  const usage = catalogueUsageCounts(repoRoot);
  const byLink: Record<string, string[]> = {};
  const defaults: Record<string, string> = {};
  for (const def of file.objects ?? []) {
    for (const l of def.links ?? []) {
      const k = l.catalogue + ':' + l.key;
      (byLink[k] = byLink[k] || []).push(def.id);
      if (l.default && !defaults[k]) defaults[k] = def.id;
    }
  }
  const defsById = new Map((file.objects ?? []).map((d) => [d.id, d]));
  const rows: CoverageRow[] = [];
  for (const list of Object.values(entries)) {
    for (const e of list) {
      const k = e.catalogue + ':' + e.key;
      const u = usage[k] ?? { placements: 0, usedBy: [] };
      const objects = byLink[k] ?? [];
      const defaultObject = defaults[k] ?? objects[0] ?? null;
      const art: Record<string, boolean> = {};
      const def = defaultObject ? defsById.get(defaultObject) : undefined;
      for (const ep of worldObjectEpochs()) {
        if (!def) {
          art[ep] = false;
          continue;
        }
        const r = resolveWorldObject(def, ep);
        art[ep] = r.sourceType === 'procedural' ? !!r.generator : r.sourceType === 'sprite' ? !!sprites[r.sprite] : false;
      }
      rows.push({ ...e, placements: u.placements, usedBy: u.usedBy, objects, defaultObject, art });
    }
  }
  // hot-spot types and connectors only matter when something visual stands for them
  return rows.sort((a, b) => b.placements - a.placements || a.catalogue.localeCompare(b.catalogue) || a.key.localeCompare(b.key));
}
