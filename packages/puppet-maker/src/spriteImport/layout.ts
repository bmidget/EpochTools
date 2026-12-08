import { type Mask, type Point, type Rect, labelComponents } from './raster.ts';

/**
 * Sheet layout analysis: finds the islands of a background-removed sheet,
 * recognises captions ("FRONT VIEW") and specks, groups islands into views
 * and proposes part roles for pre-separated parts (e.g. detached arms/feet).
 */

export type ViewName = 'front' | 'back';
/** The six classic part ids plus detached neck (any other part id is allowed too). */
export type PartRole = 'head' | 'neck' | 'torso' | 'arm_l' | 'arm_r' | 'leg_l' | 'leg_r';
/** `figure` = a connected body that still has to be cut into parts; otherwise a part id. */
export type IslandRole = 'figure' | PartRole | (string & {});
export type IslandKind = 'major' | 'caption' | 'speck';

export const PART_ROLES: PartRole[] = ['head', 'neck', 'torso', 'arm_l', 'arm_r', 'leg_l', 'leg_r'];

export interface Island {
  id: number;
  bounds: Rect;
  area: number;
  centroid: Point;
  kind: IslandKind;
  /** Specks close to a major island are merged into it. */
  attachTo: number | null;
}

export interface IslandAssignment {
  islandId: number;
  view: ViewName | 'ignore';
  role: IslandRole;
}

export interface LayoutResult {
  width: number;
  height: number;
  /** Island label per pixel (0 = background). Attached specks carry their host's id. */
  labels: Int32Array;
  islands: Island[];
  assignments: IslandAssignment[];
  notes: string[];
}

function rectGap(a: Rect, b: Rect): number {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height));
  return Math.hypot(dx, dy);
}

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** Detects caption text: rows of similar-height small islands, or wide short blobs. */
function findCaptions(islands: Island[], imgH: number, maxFigureH: number): Set<number> {
  const captions = new Set<number>();
  const small = islands.filter((i) => i.bounds.height < Math.max(imgH * 0.08, maxFigureH * 0.15));
  // Wide, short blobs (letters fused by a sticker border)
  for (const i of small) {
    if (i.bounds.width / Math.max(1, i.bounds.height) >= 3 && i.bounds.height <= imgH * 0.07) captions.add(i.id);
  }
  // Rows of letter-like islands
  for (const a of small) {
    const row = small.filter((b) => {
      const hRatio = Math.max(a.bounds.height, b.bounds.height) / Math.max(1, Math.min(a.bounds.height, b.bounds.height));
      const aMid = a.bounds.y + a.bounds.height / 2;
      const bMid = b.bounds.y + b.bounds.height / 2;
      return hRatio <= 2.5 && Math.abs(aMid - bMid) <= Math.max(a.bounds.height, b.bounds.height) * 0.6;
    });
    if (row.length < 3) continue;
    // chain by horizontal adjacency starting from a
    row.sort((p, q) => p.bounds.x - q.bounds.x);
    const chains: Island[][] = [];
    for (const r of row) {
      const last = chains[chains.length - 1];
      const prev = last?.[last.length - 1];
      const gap = prev ? r.bounds.x - (prev.bounds.x + prev.bounds.width) : Infinity;
      if (last && prev && gap <= Math.max(prev.bounds.height, r.bounds.height) * 1.6) last.push(r);
      else chains.push([r]);
    }
    for (const chain of chains) {
      if (chain.length >= 3 && chain.some((c) => c.id === a.id)) for (const c of chain) captions.add(c.id);
    }
  }
  return captions;
}

/**
 * Multi-source BFS: every pixel of `region` takes the label of the nearest
 * (geodesic, 8-connected) labelled seed pixel. Used to hand each sticker-border
 * pixel to the art island it surrounds.
 */
export function growLabels(labels: Int32Array, w: number, h: number, region: Uint8Array): Int32Array {
  const out = new Int32Array(labels);
  const q = new Int32Array(w * h);
  let tail = 0;
  for (let i = 0; i < out.length; i++) if (out[i] !== 0) q[tail++] = i;
  let head = 0;
  while (head < tail) {
    const i = q[head++]!;
    const x = i % w;
    const y = (i - x) / w;
    const lab = out[i]!;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= w) continue;
        const j = ny * w + nx;
        if (out[j] === 0 && region[j]) {
          out[j] = lab;
          q[tail++] = j;
        }
      }
    }
  }
  return out;
}

/**
 * Analyzes the islands of a background-removed sheet and proposes view/role
 * assignments. Islands are detected on the art `core` (no sticker border);
 * `mask` pixels (incl. sticker) are then handed to the nearest island.
 */
export function analyzeLayout(core: Mask, mask: Mask = core): LayoutResult {
  const { width: w, height: h } = core;
  const on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) on[i] = core.data[i]! >= 128 ? 1 : 0;
  const comps = labelComponents(w, h, on, 8);
  const notes: string[] = [];

  const islands: Island[] = comps.components.map((c) => ({
    id: c.label,
    bounds: c.bounds,
    area: c.area,
    centroid: c.centroid,
    kind: 'major' as IslandKind,
    attachTo: null,
  }));
  const largest = islands.reduce((m, i) => Math.max(m, i.area), 0);
  const maxH = islands.reduce((m, i) => Math.max(m, i.area >= largest * 0.2 ? i.bounds.height : 0), 0);

  // Captions first (letters can be bigger than specks)
  const captions = findCaptions(
    islands.filter((i) => i.area < largest * 0.05),
    h,
    maxH
  );
  for (const i of islands) if (captions.has(i.id)) i.kind = 'caption';

  // Specks: tiny islands. Attach to a nearby major island, else ignore.
  const majors = () => islands.filter((i) => i.kind === 'major' && i.area >= largest * 0.01);
  for (const i of islands) {
    if (i.kind !== 'major' || i.area >= largest * 0.01) continue;
    i.kind = 'speck';
    let best: Island | null = null;
    let bestGap = Infinity;
    for (const m of majors()) {
      const g = rectGap(i.bounds, m.bounds);
      if (g < bestGap) {
        bestGap = g;
        best = m;
      }
    }
    if (best && bestGap <= Math.max(6, Math.min(w, h) * 0.02)) i.attachTo = best.id;
  }

  // Relabel attached specks with their host id so later stages see one island.
  const remap = new Int32Array(comps.components.length + 1);
  for (const i of islands) remap[i.id] = i.attachTo ?? i.id;
  const coreLabels = new Int32Array(w * h);
  for (let p = 0; p < coreLabels.length; p++) coreLabels[p] = remap[comps.labels[p]!]!;
  const region = new Uint8Array(w * h);
  for (let p = 0; p < region.length; p++) region[p] = mask.data[p]! > 0 ? 1 : 0;
  const labels = growLabels(coreLabels, w, h, region);
  for (const i of islands) {
    if (i.attachTo == null) continue;
    const host = islands.find((x) => x.id === i.attachTo)!;
    host.bounds = union(host.bounds, i.bounds);
    host.area += i.area;
  }

  const assignments = proposeAssignments(islands, notes);
  return { width: w, height: h, labels, islands, assignments, notes };
}

/**
 * Groups major islands into views and proposes roles.
 *  - "Anchors" are tall islands (whole figures or torsos).
 *  - Every other major island joins its nearest anchor.
 *  - Two anchors on the same row → left = front, right = back.
 *  - Extra anchors (e.g. a hero-pose reference drawing) are ignored.
 */
export function proposeAssignments(islands: Island[], notes: string[] = []): IslandAssignment[] {
  const majors = islands.filter((i) => i.kind === 'major' && i.attachTo == null);
  const out: IslandAssignment[] = [];
  for (const i of islands) {
    if (i.attachTo != null) continue;
    if (i.kind !== 'major') out.push({ islandId: i.id, view: 'ignore', role: 'figure' });
  }
  if (majors.length === 0) {
    notes.push('No figure found — check the background step.');
    return out;
  }
  const tallest = Math.max(...majors.map((m) => m.bounds.height));
  const anchors = majors.filter((m) => m.bounds.height >= tallest * 0.5);
  const others = majors.filter((m) => !anchors.includes(m));

  // Pick the view pair: the two anchors most alike in height and sharing a row.
  let front: Island | null = null;
  let back: Island | null = null;
  if (anchors.length === 1) {
    front = anchors[0]!;
    notes.push('Only one view found — the back view can be mirrored from the front.');
  } else {
    let bestScore = Infinity;
    for (let a = 0; a < anchors.length; a++) {
      for (let b = a + 1; b < anchors.length; b++) {
        const A = anchors[a]!;
        const B = anchors[b]!;
        const hDiff = Math.abs(A.bounds.height - B.bounds.height) / Math.max(A.bounds.height, B.bounds.height);
        const rowDiff = Math.abs(A.centroid.y - B.centroid.y) / Math.max(A.bounds.height, B.bounds.height);
        const aDiff = Math.abs(A.area - B.area) / Math.max(A.area, B.area);
        const score = hDiff + rowDiff + aDiff * 0.5;
        if (score < bestScore) {
          bestScore = score;
          const sameRow = rowDiff < 0.35;
          const [first, second] = sameRow
            ? A.centroid.x <= B.centroid.x ? [A, B] : [B, A]
            : A.centroid.y <= B.centroid.y ? [A, B] : [B, A];
          front = first;
          back = second;
        }
      }
    }
    const ignored = anchors.filter((a) => a !== front && a !== back);
    if (ignored.length > 0) {
      notes.push(
        `Ignored ${ignored.length} extra drawing${ignored.length > 1 ? 's' : ''} (e.g. a reference pose). Reassign if needed.`
      );
    }
  }

  const viewAnchors: Array<[ViewName, Island]> = [];
  if (front) viewAnchors.push(['front', front]);
  if (back) viewAnchors.push(['back', back]);

  for (const a of anchors) {
    const v = viewAnchors.find(([, isl]) => isl === a);
    out.push({ islandId: a.id, view: v ? v[0] : 'ignore', role: 'figure' });
  }

  // Attach other majors to the nearest anchor (of any kind), then give roles.
  const members = new Map<Island, Island[]>();
  for (const o of others) {
    let best: Island | null = null;
    let bestGap = Infinity;
    for (const a of anchors) {
      const g = rectGap(o.bounds, a.bounds);
      if (g < bestGap) {
        bestGap = g;
        best = a;
      }
    }
    const view = viewAnchors.find(([, isl]) => isl === best);
    if (!best || !view || bestGap > best.bounds.height * 0.5) {
      out.push({ islandId: o.id, view: 'ignore', role: 'figure' });
      continue;
    }
    const list = members.get(best) ?? [];
    list.push(o);
    members.set(best, list);
  }

  for (const [viewName, anchor] of viewAnchors) {
    const list = members.get(anchor) ?? [];
    const taken = new Map<PartRole, { island: Island; dist: number }>();
    const ab = anchor.bounds;
    const acx = ab.x + ab.width / 2;
    for (const o of list) {
      const c = o.centroid;
      let role: PartRole;
      if (c.y < ab.y + ab.height * 0.15 && o.bounds.y + o.bounds.height <= ab.y + ab.height * 0.35) role = 'head';
      else if (c.y > ab.y + ab.height * 0.85) role = c.x < acx ? 'leg_l' : 'leg_r';
      else role = c.x < acx ? 'arm_l' : 'arm_r';
      const dist = rectGap(o.bounds, ab);
      const prev = taken.get(role);
      if (!prev || dist < prev.dist) {
        if (prev) out.push({ islandId: prev.island.id, view: 'ignore', role: 'figure' });
        taken.set(role, { island: o, dist });
      } else {
        out.push({ islandId: o.id, view: 'ignore', role: 'figure' });
      }
    }
    for (const [role, { island }] of taken) out.push({ islandId: island.id, view: viewName, role });
    if (taken.size > 0) {
      notes.push(
        `${viewName} view: found separate ${[...taken.keys()].join(', ')} drawn apart from the body.`
      );
    }
  }
  out.sort((a, b) => a.islandId - b.islandId);
  return out;
}

/**
 * Island ids are numbered in reading order, so a background change that moves an island's top
 * edge by a pixel can renumber neighbours on the same row. This maps old ids to new ones by
 * matching bounds (best overlap, ≥ 50 % IoU) so tags, fits and assignments keep pointing at the
 * same drawings.
 */
export function matchIslands(before: Island[], after: Island[]): Map<number, number> {
  const iou = (a: Rect, b: Rect) => {
    const x0 = Math.max(a.x, b.x);
    const y0 = Math.max(a.y, b.y);
    const x1 = Math.min(a.x + a.width, b.x + b.width);
    const y1 = Math.min(a.y + a.height, b.y + b.height);
    const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
    return inter / Math.max(1, a.width * a.height + b.width * b.height - inter);
  };
  const out = new Map<number, number>();
  for (const o of before) {
    let best: Island | null = null;
    let bestScore = 0.5;
    for (const n of after) {
      const s = iou(o.bounds, n.bounds);
      if (s > bestScore) {
        bestScore = s;
        best = n;
      }
    }
    if (best) out.set(o.id, best.id);
  }
  return out;
}
