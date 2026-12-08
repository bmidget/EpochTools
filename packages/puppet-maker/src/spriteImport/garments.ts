import type { LayerBand, LayerSlot } from '../../../../shared/src/schemas.ts';
import { LAYER_SLOTS } from '../engine/layers.ts';
import type { BuiltPart, BuiltView } from './assemble.ts';
import { type Island, type IslandAssignment, type LayoutResult, type ViewName, growLabels } from './layout.ts';
import { mirrorId } from './parts.ts';
import { type Point, type Rect, type RgbaImage, createImage, distanceFromSeeds, flipImageX, pointInPolygon, resizeImage, rotateImageExpand } from './raster.ts';

/**
 * Layered sheets: a bare base body (front + back) drawn next to separate garments (hair, shirt,
 * jacket / cloak, pants, shoes, gloves, hat). This module
 *  1. recognises such sheets and proposes what every island is (`autoLayerTags`),
 *  2. places each garment on the body (`autoFit`: slot anchor + overlap search; user-adjustable),
 *  3. cuts each placed garment along the body's own bone regions (nearest bone the slot may
 *     cover), with a little overlap at joints so bending never opens gaps,
 *  4. splits garments into draw bands (hair above the fringe line over the head, the rest behind
 *     it; a cloak's collar in front, its cape behind the body) — docs/puppets/layers-and-outfits.md.
 */

export type GarmentSlot = Exclude<LayerSlot, 'base'>;

export interface IslandLayerTag {
  islandId: number;
  slot: GarmentSlot;
  view: ViewName | 'ignore';
  /** Garment key: islands with the same key form one garment (default: the slot). */
  garment?: string;
  /** Sub-kind, e.g. `cloak` for the jacket slot. */
  style?: string;
  /** Explicit side for paired garments (`shoes`, `gloves`): `'l'` = left, `'r'` = right. */
  side?: 'l' | 'r';
}

export interface GarmentFit {
  /** Translation of the island (sheet px) after scaling / rotating about its centre. */
  dx: number;
  dy: number;
  /** Uniform size. */
  scale: number;
  /** Extra horizontal / vertical size (multiplied with `scale`; default 1). */
  sx?: number;
  sy?: number;
  /** Rotation about the island centre (degrees, clockwise; default 0). */
  rot?: number;
}

/**
 * A zone stroke painted on a placed garment (sheet / body coordinates): a lasso `polygon` or a
 * brush (`points` + `radius`). It sets the zone (`band`), the body part the pixels ride (`bone`),
 * or both. Later strokes win.
 */
export interface BandStroke {
  band?: LayerBand;
  bone?: string;
  polygon?: Point[];
  points?: Point[];
  radius?: number;
}

function strokeHits(st: BandStroke, x: number, y: number): boolean {
  if (st.polygon && st.polygon.length >= 3) return pointInPolygon({ x, y }, st.polygon);
  const pts = st.points ?? [];
  const r = st.radius ?? 8;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1] ?? a;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2)) : 0;
    if (Math.hypot(a.x + dx * t - x, a.y + dy * t - y) <= r) return true;
  }
  return false;
}

export interface BandSettings {
  /**
   * `split`: above `line` → `above`, below → `below`.
   * `face` (hair, front view): hair lying on the head below a curved hairline (`line` at the
   * middle, dipping `dip` × head height at the temples) goes `below` (behind the head, so the face
   * shows); so does hair hanging below the chin. Everything else stays `above` (on the head).
   */
  mode: 'auto' | LayerBand | 'split' | 'face';
  /** Split line / hairline (sheet y, body coordinates); default depends on the slot. */
  line?: number;
  /** Hairline dip at the temples as a fraction of the head height (mode `face`, default 0.14). */
  dip?: number;
  above?: LayerBand;
  below?: LayerBand;
  /** Mode `face`: zone of hair hanging below the chin behind the neck (default `behind` the body). */
  longBelow?: LayerBand;
  /**
   * Mode `face`: half-width of that behind-the-neck strip as a fraction of the half head width
   * (default 0.55). Hair below the chin outside it drapes over the shoulders (`above`).
   */
  neck?: number;
  /**
   * Mode `face`: where long hair below the chin goes. `over` (default): only the strip behind the
   * neck goes behind, the rest drapes over the shoulders. `behind`: all of it hangs behind the body
   * (long hair the arms are drawn in front of).
   */
  drape?: 'over' | 'behind';
  /**
   * Mode `face`: where "below the chin" starts, as a fraction of the head height from its top
   * (default 0.92; 0.8 with `drape: 'behind'`, so a hood or collar around the neck shows whole).
   */
  chin?: number;
  strokes?: BandStroke[];
}

export interface LayerSettings {
  /** undefined = automatic (layered when the sheet looks layered / garments are tagged). */
  composition?: 'layered' | 'single_image';
  /** null/undefined = automatic tags. */
  tags?: IslandLayerTag[] | null;
  /** Placement per island id (missing = automatic). */
  fit?: Record<string, GarmentFit>;
  /** Band settings per garment key and view (`<key>:<view>`). */
  bands?: Record<string, BandSettings>;
  /** Display names per garment key. */
  names?: Record<string, string>;
  /** Stiff material per garment key (default: shoes and gloves are stiff). */
  stiff?: Record<string, boolean>;
  /**
   * Per garment key: the garment replaces the body parts it covers (default true) — it takes over
   * their hidden extensions and the bare part is not drawn under it (`coverBase`).
   */
  replace?: Record<string, boolean>;
}

export interface BuiltGarmentPiece {
  bone: string;
  band: LayerBand;
  sprite: RgbaImage;
  origin: Point;
  /** Bone pivot (sheet coords) — where the piece pivots unless `own` is set. */
  pivot: Point;
  /** Own pivot + motion (cloak panel on a spring). */
  own?: { pivot: Point; motion: { type: string; [k: string]: unknown } };
  /** Finger overlay of a glove (drawn over a held item's handle). */
  overItem?: boolean;
  /**
   * The piece covers its bone's whole base art (after `coverBase` grew it over the base part's hidden
   * extensions): while the garment is worn the bare part is not drawn at all.
   */
  replaces?: boolean;
}

export interface BuiltGarmentView {
  view: ViewName;
  pieces: BuiltGarmentPiece[];
  islands: number[];
  mirroredFrom?: ViewName;
  /** The resolved split line (sheet y) when the band mode is split. */
  splitLine?: number;
  /** How much of each base part the garment covers / replaces (`coverBase`). */
  cover?: CoverStats[];
}

export interface BuiltGarment {
  key: string;
  slot: GarmentSlot;
  style?: string;
  name: string;
  stiff: boolean;
  views: Partial<Record<ViewName, BuiltGarmentView>>;
  notes: string[];
}

// ---------------------------------------------------------------------------
// Sheet recognition & auto tags
// ---------------------------------------------------------------------------

function majors(layout: LayoutResult): Island[] {
  return layout.islands.filter((i) => i.kind === 'major' && i.attachTo == null);
}

/** Two full figures of similar height plus at least three clearly smaller drawings. */
export function detectLayeredSheet(layout: LayoutResult): boolean {
  const m = majors(layout);
  if (m.length < 5) return false;
  const byH = [...m].sort((a, b) => b.bounds.height - a.bounds.height);
  const [a, b, c] = byH;
  if (!a || !b || !c) return false;
  const similar = b.bounds.height > 0.85 * a.bounds.height;
  const gap = c.bounds.height < 0.75 * b.bounds.height;
  return similar && gap;
}

/** The two base figures (front = left one) of a layered sheet. */
export function baseFigures(layout: LayoutResult): { front: Island; back: Island | null } | null {
  const m = majors(layout);
  if (!m.length) return null;
  const byH = [...m].sort((a, b) => b.bounds.height - a.bounds.height);
  const a = byH[0]!;
  const b = byH[1] && byH[1].bounds.height > 0.85 * a.bounds.height ? byH[1] : null;
  if (!b) return { front: a, back: null };
  const cx = (i: Island) => i.bounds.x + i.bounds.width / 2;
  return cx(a) <= cx(b) ? { front: a, back: b } : { front: b, back: a };
}

function bottomRuns(layout: LayoutResult, isl: Island): number {
  // count separate runs in a band near the bottom (two trouser legs → 2)
  const b = isl.bounds;
  let best = 0;
  for (const f of [0.08, 0.14, 0.2]) {
    const y = Math.round(b.y + b.height * (1 - f));
    let runs = 0;
    let on = false;
    for (let x = b.x; x < b.x + b.width; x++) {
      const hit = layout.labels[y * layout.width + x] === isl.id;
      if (hit && !on) runs++;
      on = hit;
    }
    best = Math.max(best, runs);
  }
  return best;
}

/**
 * True when a base figure island appears headless (narrow neck stump at the very top that flares
 * straight into shoulders, rather than a wide round head above a narrower neck).
 */
function isHeadlessFigure(layout: LayoutResult, fig: Island): boolean {
  const b = fig.bounds;
  if (b.height < 24 || b.width < 16) return false;
  const rowSpan = (frac: number): number => {
    const y = Math.max(b.y, Math.min(b.y + b.height - 1, Math.round(b.y + b.height * frac)));
    let x0 = b.x + b.width;
    let x1 = -1;
    for (let x = b.x; x < b.x + b.width; x++) {
      if (layout.labels[y * layout.width + x] === fig.id) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
    }
    return x1 >= x0 ? x1 - x0 + 1 : 0;
  };
  let topPeak = 0;
  let topPeakFrac = 0.04;
  for (const f of [0.03, 0.06, 0.09, 0.12, 0.16, 0.2]) {
    const w = rowSpan(f);
    if (w > topPeak) {
      topPeak = w;
      topPeakFrac = f;
    }
  }
  const neckTop = rowSpan(0.03);
  const shoulders = Math.max(rowSpan(0.14), rowSpan(0.18), rowSpan(0.22));
  // Headless body: narrow neck at the very top flaring out directly into wider shoulders
  if (neckTop > 0 && shoulders > neckTop * 1.65 && topPeakFrac >= 0.12) return true;
  // Full body with head has a clear inward neck pinch below topPeak
  let minBelow = Infinity;
  for (const f of [0.22, 0.26, 0.3, 0.34, 0.38]) {
    const w = rowSpan(f);
    if (w > 0 && w < minBelow) minBelow = w;
  }
  return !(topPeak > 0 && minBelow < topPeak * 0.85);
}

/**
 * Maps a 2×2 grid of 4 paired islands (boots or gloves) deterministically:
 *   Top-Left = Left Front, Top-Right = Right Front,
 *   Bottom-Left = Left Back, Bottom-Right = Right Back.
 */
export function assignFourPieceGridTags(islands: Island[], slot: 'shoes' | 'gloves'): IslandLayerTag[] {
  if (islands.length !== 4) return [];
  const cy = (i: Island) => i.bounds.y + i.bounds.height / 2;
  const cx = (i: Island) => i.bounds.x + i.bounds.width / 2;
  const byY = [...islands].sort((a, b) => cy(a) - cy(b));
  const top = byY.slice(0, 2).sort((a, b) => cx(a) - cx(b));
  const bottom = byY.slice(2, 4).sort((a, b) => cx(a) - cx(b));
  return [
    { islandId: top[0]!.id, slot, view: 'front', side: 'l' },
    { islandId: top[1]!.id, slot, view: 'front', side: 'r' },
    { islandId: bottom[0]!.id, slot, view: 'back', side: 'l' },
    { islandId: bottom[1]!.id, slot, view: 'back', side: 'r' },
  ];
}

/**
 * Proposes base-figure assignments and garment tags for a layered sheet. Heuristics (shape
 * relative to the body; vertical order in each view's column), always user-correctable:
 *  - when the base body is headless, the most compact oval head-sized island near the top of each
 *    view is assigned to the base puppet as `role: 'head'` (detached head);
 *  - small drawings (< 32 % of body height): shoes when about as wide as tall, else gloves;
 *  - large ones (> 56 %): jacket (a wide one is a `cloak`);
 *  - medium ones: the top-most near the head line is hair; two legs at the bottom = pants; else shirt.
 */
export function autoLayerTags(layout: LayoutResult): { base: IslandAssignment[]; tags: IslandLayerTag[] } {
  const figs = baseFigures(layout);
  const base: IslandAssignment[] = [];
  const tags: IslandLayerTag[] = [];
  if (!figs) return { base, tags };
  base.push({ islandId: figs.front.id, view: 'front', role: 'figure' });
  if (figs.back) base.push({ islandId: figs.back.id, view: 'back', role: 'figure' });
  const bodyH = figs.back ? (figs.front.bounds.height + figs.back.bounds.height) / 2 : figs.front.bounds.height;
  const bodyW = figs.back ? (figs.front.bounds.width + figs.back.bounds.width) / 2 : figs.front.bounds.width;
  const cx = (i: Island) => i.bounds.x + i.bounds.width / 2;
  const allOthers = majors(layout).filter((i) => i.id !== figs.front.id && i.id !== figs.back?.id);
  const viewOf = (i: Island): ViewName => {
    if (!figs.back) return 'front';
    return Math.abs(cx(i) - cx(figs.front)) <= Math.abs(cx(i) - cx(figs.back)) ? 'front' : 'back';
  };

  // Detect detached bald head (and optional detached neck) islands when the base figure(s) are headless
  const detachedBaseIds = new Set<number>();
  const headless = isHeadlessFigure(layout, figs.front) || (figs.back ? isHeadlessFigure(layout, figs.back) : false);
  if (headless) {
    for (const view of ['front', 'back'] as ViewName[]) {
      const fig = view === 'front' ? figs.front : figs.back;
      if (!fig) continue;
      const candidates = allOthers
        .filter((isl) => viewOf(isl) === view)
        .filter((isl) => {
          const h = isl.bounds.height / bodyH;
          const aspect = isl.bounds.width / Math.max(1, isl.bounds.height);
          const fill = isl.area / Math.max(1, isl.bounds.width * isl.bounds.height);
          return h >= 0.16 && h <= 0.55 && aspect >= 0.65 && aspect <= 1.35 && fill >= 0.55 && bottomRuns(layout, isl) <= 1;
        })
        .sort((a, b) => {
          // Prefer islands near the top of the sheet with higher oval solidity (bald head > spiky hair)
          const topA = a.bounds.y < fig.bounds.y + 0.35 * bodyH ? 0 : 1;
          const topB = b.bounds.y < fig.bounds.y + 0.35 * bodyH ? 0 : 1;
          if (topA !== topB) return topA - topB;
          const fillA = a.area / Math.max(1, a.bounds.width * a.bounds.height);
          const fillB = b.area / Math.max(1, b.bounds.width * b.bounds.height);
          return fillB - fillA;
        });
      const best = candidates[0];
      if (best) {
        detachedBaseIds.add(best.id);
        base.push({ islandId: best.id, view, role: 'head' });
      }
      // Detached neck: compact vertical cylinder near the top/head region, smaller than the head
      const neckCandidates = allOthers
        .filter((isl) => viewOf(isl) === view && !detachedBaseIds.has(isl.id))
        .filter((isl) => {
          const h = isl.bounds.height / bodyH;
          const aspect = isl.bounds.width / Math.max(1, isl.bounds.height);
          const fill = isl.area / Math.max(1, isl.bounds.width * isl.bounds.height);
          const nearTop = isl.bounds.y < fig.bounds.y + 0.35 * bodyH;
          return nearTop && h >= 0.04 && h < 0.16 && aspect >= 0.45 && aspect <= 1.8 && fill >= 0.55 && bottomRuns(layout, isl) <= 1;
        })
        .sort((a, b) => a.bounds.y - b.bounds.y);
      const neckBest = neckCandidates[0];
      if (neckBest) {
        detachedBaseIds.add(neckBest.id);
        base.push({ islandId: neckBest.id, view, role: 'neck' });
      }
    }
  }

  const others = allOthers.filter((i) => !detachedBaseIds.has(i.id));
  const medium: Array<{ isl: Island; view: ViewName }> = [];
  for (const isl of others) {
    const h = isl.bounds.height / bodyH;
    const w = isl.bounds.width / bodyW;
    const view = viewOf(isl);
    if (h < 0.32) {
      const slot: GarmentSlot = isl.bounds.width / isl.bounds.height > 0.8 ? 'shoes' : 'gloves';
      tags.push({ islandId: isl.id, slot, view });
    } else if (h > 0.56) {
      tags.push({ islandId: isl.id, slot: 'jacket', view, ...(w > 0.85 ? { style: 'cloak' } : {}) });
    } else {
      medium.push({ isl, view });
    }
  }
  // paired garments: if 4 islands form a 2×2 grid (not already 2 front + 2 back), map deterministically;
  // otherwise keep at most two drawings per view (the two nearest the figure).
  for (const slot of ['shoes', 'gloves'] as GarmentSlot[]) {
    const allSlot = tags.filter((t) => t.slot === slot);
    const frontCount = allSlot.filter((t) => t.view === 'front').length;
    const backCount = allSlot.filter((t) => t.view === 'back').length;
    if (allSlot.length === 4 && !(frontCount === 2 && backCount === 2)) {
      const slotIslands = allSlot.map((t) => others.find((i) => i.id === t.islandId)!);
      const mapped = assignFourPieceGridTags(slotIslands, slot);
      for (const m of mapped) {
        const target = allSlot.find((t) => t.islandId === m.islandId);
        if (target) {
          target.view = m.view;
          target.side = m.side;
        }
      }
      continue;
    }
    for (const view of ['front', 'back'] as ViewName[]) {
      const fig = view === 'front' ? figs.front : figs.back;
      const mine = tags.filter((t) => t.slot === slot && t.view === view);
      if (!fig || !mine.length) continue;
      const isl = (t: IslandLayerTag) => others.find((i) => i.id === t.islandId)!;
      mine.sort((a, b) => Math.abs(cx(isl(a)) - cx(fig)) - Math.abs(cx(isl(b)) - cx(fig)));
      for (const t of mine.slice(2)) t.view = 'ignore';
      const kept = mine.slice(0, 2);
      if (kept.length === 2) {
        kept.sort((a, b) => cx(isl(a)) - cx(isl(b)));
        kept[0]!.side = 'l';
        kept[1]!.side = 'r';
      } else if (kept.length === 1) {
        kept[0]!.side = cx(isl(kept[0]!)) < cx(fig) ? 'l' : 'r';
      }
    }
  }
  for (const view of ['front', 'back'] as ViewName[]) {
    const fig = view === 'front' ? figs.front : figs.back;
    if (!fig) continue;
    const col = medium.filter((m) => m.view === view).sort((a, b) => a.isl.bounds.y - b.isl.bounds.y);
    col.forEach(({ isl }, k) => {
      const nearTop = isl.bounds.y < fig.bounds.y + 0.2 * bodyH;
      let slot: GarmentSlot;
      if (k === 0 && nearTop) slot = 'hair';
      else if (bottomRuns(layout, isl) >= 2 && isl.bounds.height / isl.bounds.width > 0.9) slot = 'pants';
      else slot = 'shirt';
      tags.push({ islandId: isl.id, slot, view });
    });
  }
  return { base, tags };
}

// ---------------------------------------------------------------------------
// Bone map of a built base view
// ---------------------------------------------------------------------------

export interface BoneMap {
  /** Bone index + 1 per sheet pixel inside `rect` (0 = no body). */
  labels: Int32Array;
  rect: Rect;
  bones: string[];
  parts: Map<string, BuiltPart>;
  bbox: Map<string, Rect>;
}

/** Which bone shows at each pixel of the view at rest (later / higher-order parts win). */
export function boneMap(view: BuiltView, sheetW: number, sheetH: number): BoneMap {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of view.parts) {
    x0 = Math.min(x0, p.origin.x);
    y0 = Math.min(y0, p.origin.y);
    x1 = Math.max(x1, p.origin.x + p.sprite.width);
    y1 = Math.max(y1, p.origin.y + p.sprite.height);
  }
  const rect = { x: Math.max(0, Math.floor(x0)), y: Math.max(0, Math.floor(y0)), width: 0, height: 0 };
  rect.width = Math.max(1, Math.min(sheetW, Math.ceil(x1)) - rect.x);
  rect.height = Math.max(1, Math.min(sheetH, Math.ceil(y1)) - rect.y);
  const labels = new Int32Array(rect.width * rect.height);
  const bones: string[] = [];
  const parts = new Map<string, BuiltPart>();
  const bbox = new Map<string, Rect>();
  const sorted = [...view.parts].sort((a, b) => a.order - b.order);
  for (const p of sorted) {
    bones.push(p.role);
    parts.set(p.role, p);
    const k = bones.length;
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = -Infinity;
    let by1 = -Infinity;
    const s = p.sprite;
    for (let y = 0; y < s.height; y++) {
      const sy = Math.round(p.origin.y) + y - rect.y;
      if (sy < 0 || sy >= rect.height) continue;
      for (let x = 0; x < s.width; x++) {
        if (s.data[(y * s.width + x) * 4 + 3]! < 128) continue;
        const sx = Math.round(p.origin.x) + x - rect.x;
        if (sx < 0 || sx >= rect.width) continue;
        labels[sy * rect.width + sx] = k;
        bx0 = Math.min(bx0, sx + rect.x);
        by0 = Math.min(by0, sy + rect.y);
        bx1 = Math.max(bx1, sx + rect.x);
        by1 = Math.max(by1, sy + rect.y);
      }
    }
    if (bx1 >= bx0) bbox.set(p.role, { x: bx0, y: by0, width: bx1 - bx0 + 1, height: by1 - by0 + 1 });
  }
  return { labels, rect, bones, parts, bbox };
}

function unionRects(rects: Array<Rect | undefined>): Rect | null {
  const rs = rects.filter((r): r is Rect => !!r);
  if (!rs.length) return null;
  const x = Math.min(...rs.map((r) => r.x));
  const y = Math.min(...rs.map((r) => r.y));
  return { x, y, width: Math.max(...rs.map((r) => r.x + r.width)) - x, height: Math.max(...rs.map((r) => r.y + r.height)) - y };
}

// ---------------------------------------------------------------------------
// Island pixels & placement
// ---------------------------------------------------------------------------

export interface IslandImage {
  image: RgbaImage;
  bounds: Rect;
}

/** The island's own pixels (attached specks included), cropped to its bounds. */
export function islandImage(layout: LayoutResult, cutout: RgbaImage, isl: Island): IslandImage {
  const b = isl.bounds;
  const img = createImage(b.width, b.height);
  for (let y = 0; y < b.height; y++) {
    for (let x = 0; x < b.width; x++) {
      const si = (b.y + y) * layout.width + b.x + x;
      if (layout.labels[si] !== isl.id) continue;
      const di = (y * b.width + x) * 4;
      for (let k = 0; k < 4; k++) img.data[di + k] = cutout.data[si * 4 + k]!;
    }
  }
  return { image: img, bounds: b };
}

/** Island pixels after a fit: image (scaled) and its sheet-space origin. */
export function placeIsland(src: IslandImage, fit: GarmentFit): { image: RgbaImage; origin: Point } {
  const b = src.bounds;
  const s = fit.scale > 0 ? fit.scale : 1;
  const kx = s * (fit.sx && fit.sx > 0 ? fit.sx : 1);
  const ky = s * (fit.sy && fit.sy > 0 ? fit.sy : 1);
  const w = Math.max(1, Math.round(b.width * kx));
  const h = Math.max(1, Math.round(b.height * ky));
  let image = Math.abs(kx - 1) < 1e-3 && Math.abs(ky - 1) < 1e-3 ? src.image : resizeImage(src.image, w, h);
  const cx = b.x + b.width / 2 + fit.dx;
  const cy = b.y + b.height / 2 + fit.dy;
  if (fit.rot && Math.abs(fit.rot) > 0.01) {
    const r = rotateImageExpand(image, fit.rot, { x: image.width / 2, y: image.height / 2 });
    image = r.image;
    return { image, origin: { x: Math.round(cx - r.pivot.x), y: Math.round(cy - r.pivot.y) } };
  }
  return { image, origin: { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2) } };
}

const SLOT_TARGET: Record<GarmentSlot, string[]> = {
  hair: ['head'],
  hat: ['head'],
  shirt: ['torso', 'arm_l', 'arm_r', 'forearm_l', 'forearm_r'],
  jacket: ['torso', 'arm_l', 'arm_r'],
  pants: ['leg_l', 'leg_r', 'shin_l', 'shin_r'],
  shoes: ['foot_l', 'foot_r'],
  gloves: ['forearm_l', 'forearm_r', 'palm_l', 'palm_r'],
};

/**
 * Automatic placement of a garment island on a base view: an anchor per slot (hair on the head
 * top, pants from the hips, shoes on the feet …), refined by maximising the overlap with the
 * bones the slot covers, with a soft pull toward the anchor.
 * `side` picks one foot / hand for paired garments (-1 = screen left, +1 = screen right).
 */
export function autoFit(slot: GarmentSlot, src: IslandImage, map: BoneMap, side: -1 | 0 | 1 = 0, style?: string): GarmentFit {
  const bb = (ids: string[]) => unionRects(ids.map((id) => map.bbox.get(id)));
  const b = src.bounds;
  const sideIds = (ids: string[]) => (side === 0 ? ids : ids.filter((id) => id.endsWith(side < 0 ? '_l' : '_r')));
  let target = sideIds(SLOT_TARGET[slot]).filter((id) => map.bbox.has(id));
  if (!target.length && slot === 'gloves') target = sideIds(['arm_l', 'arm_r']).filter((id) => map.bbox.has(id));
  if (!target.length && slot === 'shoes') target = sideIds(['shin_l', 'shin_r', 'leg_l', 'leg_r']).filter((id) => map.bbox.has(id));
  const tb = bb(target) ?? map.rect;
  const head = map.bbox.get('head');
  const torso = map.bbox.get('torso');
  // anchor: where the island's bounds centre should go
  let ax = tb.x + tb.width / 2;
  let ay = tb.y + tb.height / 2;
  if ((slot === 'hair' || slot === 'hat') && head) {
    ax = head.x + head.width / 2;
    ay = slot === 'hair' ? head.y - head.height * 0.06 + b.height / 2 : head.y + head.height * 0.35 - b.height / 2;
  } else if ((slot === 'shirt' || slot === 'jacket') && torso) {
    ax = torso.x + torso.width / 2;
    ay = torso.y - torso.height * (style === 'cloak' ? 0.12 : 0.05) + b.height / 2;
  } else if (slot === 'pants') {
    const legs = bb(['leg_l', 'leg_r']) ?? tb;
    ay = legs.y - legs.height * 0.15 + b.height / 2;
  } else if (slot === 'shoes') {
    ay = tb.y + tb.height + 2 - b.height / 2;
  } else if (slot === 'gloves') {
    ay = tb.y + tb.height + 2 - b.height / 2;
  }
  const base = { dx: ax - (b.x + b.width / 2), dy: ay - (b.y + b.height / 2) };

  // overlap search around the anchor (garment pixels sub-sampled)
  const targetIdx = new Set(target.map((id) => map.bones.indexOf(id) + 1).filter((k) => k > 0));
  const pts: Array<[number, number]> = [];
  const step = Math.max(1, Math.round(Math.sqrt((b.width * b.height) / 4000)));
  for (let y = 0; y < b.height; y += step) {
    for (let x = 0; x < b.width; x += step) if (src.image.data[(y * b.width + x) * 4 + 3]! >= 128) pts.push([x + b.x, y + b.y]);
  }
  if (!pts.length || !targetIdx.size) return { dx: Math.round(base.dx), dy: Math.round(base.dy), scale: 1 };
  const R = Math.round(Math.max(8, Math.min(map.rect.height * 0.08, 40)));
  const score = (dx: number, dy: number) => {
    let hit = 0;
    for (const [x, y] of pts) {
      const mx = Math.round(x + dx) - map.rect.x;
      const my = Math.round(y + dy) - map.rect.y;
      if (mx < 0 || my < 0 || mx >= map.rect.width || my >= map.rect.height) continue;
      if (targetIdx.has(map.labels[my * map.rect.width + mx]!)) hit++;
    }
    const ddx = (dx - base.dx) / R;
    const ddy = (dy - base.dy) / R;
    return hit - pts.length * 0.04 * (ddx * ddx + ddy * ddy);
  };
  let best = { dx: base.dx, dy: base.dy, s: score(base.dx, base.dy) };
  for (let oy = -R; oy <= R; oy += 3) {
    for (let ox = -R; ox <= R; ox += 3) {
      const s = score(base.dx + ox, base.dy + oy);
      if (s > best.s) best = { dx: base.dx + ox, dy: base.dy + oy, s };
    }
  }
  const c = { ...best };
  for (let oy = -2; oy <= 2; oy++) {
    for (let ox = -2; ox <= 2; ox++) {
      const s = score(c.dx + ox, c.dy + oy);
      if (s > best.s) best = { dx: c.dx + ox, dy: c.dy + oy, s };
    }
  }
  return { dx: Math.round(best.dx), dy: Math.round(best.dy), scale: 1 };
}

/** Opaque extent of an island image (its own pixels), in sheet coordinates. */
function opaqueRows(src: IslandImage, y0: number, y1: number): { x0: number; x1: number } | null {
  const b = src.bounds;
  let x0 = Infinity;
  let x1 = -Infinity;
  for (let y = Math.max(0, y0); y < Math.min(b.height, y1); y++) {
    for (let x = 0; x < b.width; x++) {
      if (src.image.data[(y * b.width + x) * 4 + 3]! < 128) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
    }
  }
  return x1 >= x0 ? { x0: b.x + x0, x1: b.x + x1 } : null;
}

/**
 * Snap a placed garment drawing to the body (docs/puppets/layers-and-outfits.md#placement): keeps
 * the user's size, stretch and rotation and moves the drawing so the slot's anchor lands on the
 * body — boot soles on the ground under their foot, a glove's fist over its hand, hair on the head
 * top, a shirt's collar at the neck, a hooded cloak's hood around the neck, pants at the hips.
 * `side` picks the foot / hand of paired garments (-1 = screen left, +1 = screen right).
 */
export function snapFit(slot: GarmentSlot, src: IslandImage, map: BoneMap, fit: GarmentFit, side: -1 | 0 | 1 = 0, style?: string): GarmentFit {
  const bb = (ids: string[]) => unionRects(ids.map((id) => map.bbox.get(id)));
  const b = src.bounds;
  const s = fit.scale > 0 ? fit.scale : 1;
  const hw = (b.width * s * (fit.sx ?? 1)) / 2;
  const hh = (b.height * s * (fit.sy ?? 1)) / 2;
  const sideIds = (ids: string[]) => (side === 0 ? ids : ids.filter((id) => id.endsWith(side < 0 ? '_l' : '_r')));
  const head = map.bbox.get('head');
  const torso = map.bbox.get('torso');
  let cx: number | null = null;
  let cy: number | null = null;
  if (slot === 'shoes') {
    const foot = bb(sideIds(['foot_l', 'foot_r'])) ?? bb(sideIds(['shin_l', 'shin_r']));
    if (foot) {
      // the sole on the ground line, the boot's foot (its lowest rows) centred on the foot
      const low = opaqueRows(src, Math.round(b.height * 0.8), b.height);
      const lowCx = low ? (low.x0 + low.x1) / 2 : b.x + b.width / 2;
      cx = foot.x + foot.width / 2 - (lowCx - (b.x + b.width / 2)) * s * (fit.sx ?? 1);
      cy = foot.y + foot.height + 1 - hh;
    }
  } else if (slot === 'gloves') {
    const hand = bb(sideIds(['palm_l', 'palm_r'])) ?? bb(sideIds(['forearm_l', 'forearm_r']));
    if (hand) {
      cx = hand.x + hand.width / 2;
      cy = hand.y + hand.height + 2 - hh;
    }
  } else if ((slot === 'hair' || slot === 'hat') && head) {
    cx = head.x + head.width / 2;
    cy = slot === 'hair' ? head.y - head.height * 0.06 + hh : head.y + head.height * 0.35 - hh;
  } else if (slot === 'jacket' && style === 'cloak' && torso) {
    cx = torso.x + torso.width / 2;
    // the hood sits around the neck: its top a little above the chin
    cy = (head ? head.y + head.height * 0.78 : torso.y - torso.height * 0.12) + hh;
  } else if ((slot === 'shirt' || slot === 'jacket') && torso) {
    cx = torso.x + torso.width / 2;
    cy = torso.y - torso.height * 0.05 + hh;
  } else if (slot === 'pants') {
    const legs = bb(['leg_l', 'leg_r']);
    if (legs) {
      cx = legs.x + legs.width / 2;
      cy = legs.y - legs.height * 0.15 + hh;
    }
  }
  if (cx === null || cy === null) return fit;
  return { ...fit, dx: Math.round(cx - (b.x + b.width / 2)), dy: Math.round(cy - (b.y + b.height / 2)) };
}

/** Body parts a slot is expected to hide, and how much may show before it is reported. */
const COVER_BONES: Partial<Record<GarmentSlot, { bones: string[]; allow: number; what: string }>> = {
  shoes: { bones: ['foot_l', 'foot_r'], allow: 0.1, what: 'bare foot' },
  gloves: { bones: ['palm_l', 'palm_r'], allow: 0.25, what: 'bare hand' },
  pants: { bones: ['leg_l', 'leg_r'], allow: 0.15, what: 'bare leg' },
};

export interface CoverageIssue {
  garment: string;
  view: ViewName;
  bone: string;
  /** Share of the bone's visible pixels not covered by the garment (0..1). */
  showing: number;
  text: string;
}

/**
 * "Skin showing" check of a placed garment: the share of each body part the slot should hide that
 * is still visible at rest (bare toes under a boot placed too high, a hand sticking out of a glove).
 */
export function coverageIssues(gk: string, slot: GarmentSlot, view: ViewName, placed: Array<{ image: RgbaImage; origin: Point }>, map: BoneMap): CoverageIssue[] {
  const rule = COVER_BONES[slot];
  if (!rule) return [];
  const out: CoverageIssue[] = [];
  const covered = (x: number, y: number) =>
    placed.some((pl) => {
      const lx = x - pl.origin.x;
      const ly = y - pl.origin.y;
      if (lx < 0 || ly < 0 || lx >= pl.image.width || ly >= pl.image.height) return false;
      return pl.image.data[(ly * pl.image.width + lx) * 4 + 3]! >= 96;
    });
  for (const bone of rule.bones) {
    const k = map.bones.indexOf(bone) + 1;
    if (!k) continue;
    let total = 0;
    let bare = 0;
    for (let y = 0; y < map.rect.height; y++) {
      for (let x = 0; x < map.rect.width; x++) {
        if (map.labels[y * map.rect.width + x] !== k) continue;
        total++;
        if (!covered(x + map.rect.x, y + map.rect.y)) bare++;
      }
    }
    if (total < 20) continue;
    const showing = bare / total;
    if (showing > rule.allow) {
      out.push({ garment: gk, view, bone, showing: Math.round(showing * 100) / 100, text: `${Math.round(showing * 100)}% of ${bone} shows outside the ${slot} (${rule.what}) in the ${view} view — move or resize the drawing, or use Snap.` });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Bands
// ---------------------------------------------------------------------------

/** Default band behaviour per slot / style / view. */
export function defaultBands(slot: GarmentSlot, style: string | undefined, view: ViewName, map: BoneMap, placed?: Rect | null): BandSettings {
  const head = map.bbox.get('head');
  const torso = map.bbox.get('torso');
  if (slot === 'hair' && view === 'front' && head) {
    // fringe and sides over the head; the inside of the hair under the head (the face shows), long hair behind the body
    return { mode: 'face', line: Math.round(head.y + head.height * 0.34), dip: 0.14, above: 'body', below: 'under', longBelow: 'behind', neck: 0.55 };
  }
  if (slot === 'jacket' && style === 'cloak') {
    // hood / collar over the shoulders, the cape behind: the hood is the top ~16 % of the drawing
    if (view === 'front' && torso) {
      const line = Math.max(torso.y + torso.height * 0.14, placed ? placed.y + placed.height * 0.16 : -Infinity);
      return { mode: 'split', line: Math.round(line), above: 'body', below: 'behind' };
    }
    // back view: over the back on the torso (the head & hair still go on top of it)
    return { mode: 'body' };
  }
  const info = LAYER_SLOTS.find((s) => s.id === slot);
  return { mode: info?.band[view] ?? 'body' };
}

function bandAt(b: BandSettings, x: number, y: number, head: Rect | undefined, onHead: (x: number, y: number) => boolean): LayerBand {
  for (let k = (b.strokes?.length ?? 0) - 1; k >= 0; k--) {
    const s = b.strokes![k]!;
    if (s.band && strokeHits(s, x, y)) return s.band;
  }
  if (b.mode === 'split') return y < (b.line ?? 0) ? (b.above ?? 'body') : (b.below ?? 'behind');
  if (b.mode === 'face') {
    if (!head) return b.above ?? 'body';
    const mid = b.line ?? head.y + head.height * 0.34;
    const u = (x - (head.x + head.width / 2)) / (head.width / 2);
    const hairline = mid + (b.dip ?? 0.14) * head.height * Math.min(1, u * u);
    if (y > hairline && onHead(x, y)) return b.below ?? 'under';
    const chin = b.chin ?? (b.drape === 'behind' ? 0.8 : 0.92);
    if (y > head.y + head.height * chin && (b.drape === 'behind' || Math.abs(u) < (b.neck ?? 0.55))) return b.longBelow ?? 'behind';
    return b.above ?? 'body';
  }
  return b.mode === 'auto' ? 'body' : b.mode;
}

// ---------------------------------------------------------------------------
// Cutting garments into bone pieces
// ---------------------------------------------------------------------------

/** Bones a slot may use on this body (missing ones fall back up the chain). */
function allowedBones(slot: GarmentSlot, map: BoneMap, style?: string): string[] {
  const info = LAYER_SLOTS.find((s) => s.id === slot)!;
  const have = new Set(map.bones);
  // a cloak hangs from the shoulders: it rides the torso, never the arms
  if (slot === 'jacket' && style === 'cloak' && have.has('torso')) return ['torso'];
  const out = info.bones.filter((b) => have.has(b));
  // no forearm segments: sleeves / gloves ride the whole arm
  if (slot === 'gloves' && !out.length) out.push(...['arm_l', 'arm_r'].filter((b) => have.has(b)));
  if (slot === 'shoes' && !out.some((b) => b.startsWith('foot'))) out.push(...['leg_l', 'leg_r'].filter((b) => have.has(b) && !out.includes(b)));
  if ((slot === 'shirt' || slot === 'jacket') && !have.has('forearm_l')) out.push(...['arm_l', 'arm_r'].filter((b) => have.has(b) && !out.includes(b)));
  if (!out.length && have.has('torso')) out.push('torso');
  return out;
}

const CLOAK_SPRING = { type: 'spring', stiffness: 55, damping: 7, gravity: 0.55, inertia: 0.045, maxAngle: 16, sway: 1.2 };

export interface PlacedIsland {
  islandId: number;
  image: RgbaImage;
  origin: Point;
  side?: 'l' | 'r';
}

/** Zone colours of the zone map (`garmentZones`): behind / under / over the part / in front. */
export const ZONE_COLORS: Record<LayerBand, [number, number, number]> = {
  behind: [59, 130, 246],
  under: [249, 115, 22],
  body: [34, 197, 94],
  front: [217, 70, 239],
};

export interface ZoneMap {
  /** Garment pixels tinted by zone, with a dark line where the body part changes (sheet coords). */
  image: RgbaImage;
  origin: Point;
  /** Body part per piece key, for the legend. */
  bones: string[];
}

/**
 * Wrap test for one arm part: cross-sections (perpendicular to the part's long axis) where the
 * garment does not reach the arm's outer edge are not sleeve — their seeds go to the torso.
 */
function unwrapSeeds(
  seeds: Int32Array,
  rgba: Uint8Array,
  W: number,
  H: number,
  ox: number,
  oy: number,
  map: BoneMap,
  bone: string,
  k: number,
  torsoK: number
): void {
  const pts: Array<[number, number, boolean]> = [];
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < W * H; i++) {
    if (seeds[i] !== k) continue;
    const x = (i % W) + ox;
    const y = Math.floor(i / W) + oy;
    pts.push([x, y, rgba[i * 4 + 3]! >= 40]);
    cx += x;
    cy += y;
  }
  if (pts.length < 20) return;
  cx /= pts.length;
  cy /= pts.length;
  // principal axis
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const [x, y] of pts) {
    sxx += (x - cx) ** 2;
    syy += (y - cy) ** 2;
    sxy += (x - cx) * (y - cy);
  }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ax = Math.cos(ang);
  const ay = Math.sin(ang);
  // outer side: away from the torso
  const tb = map.bbox.get('torso');
  const tcx = tb ? tb.x + tb.width / 2 : cx;
  const tcy = tb ? tb.y + tb.height / 2 : cy;
  const nx = -ay;
  const ny = ax;
  const outer = (cx - tcx) * nx + (cy - tcy) * ny >= 0 ? 1 : -1;
  const bins = new Map<number, { aMin: number; aMax: number; gMin: number; gMax: number; n: number; g: number }>();
  const binOf = (x: number, y: number) => Math.floor(((x - cx) * ax + (y - cy) * ay) / 3);
  for (const [x, y, g] of pts) {
    const b = binOf(x, y);
    const d = ((x - cx) * nx + (y - cy) * ny) * outer;
    let e = bins.get(b);
    if (!e) bins.set(b, (e = { aMin: Infinity, aMax: -Infinity, gMin: Infinity, gMax: -Infinity, n: 0, g: 0 }));
    e.aMin = Math.min(e.aMin, d);
    e.aMax = Math.max(e.aMax, d);
    e.n++;
    if (g) {
      e.g++;
      e.gMin = Math.min(e.gMin, d);
      e.gMax = Math.max(e.gMax, d);
    }
  }
  const wrapped = new Set<number>();
  for (const [b, e] of bins) {
    const w = Math.max(1, e.aMax - e.aMin);
    if (e.g && e.gMax >= e.aMax - w * 0.2 && e.gMin <= e.aMin + w * 0.2) wrapped.add(b);
  }
  // a few stray sections are not a sleeve
  let wrappedPx = 0;
  for (const b of wrapped) wrappedPx += bins.get(b)!.n;
  if (wrappedPx < pts.length * 0.15) wrapped.clear();
  for (let i = 0; i < W * H; i++) {
    if (seeds[i] !== k || rgba[i * 4 + 3]! < 40) continue;
    const x = (i % W) + ox;
    const y = Math.floor(i / W) + oy;
    if (!wrapped.has(binOf(x, y))) seeds[i] = torsoK;
  }
}

/**
 * Cuts placed garment islands into pieces per (bone, band). Each garment pixel rides the body
 * part it connects to through the garment (sleeves only where they wrap the arm, see
 * `unwrapSeeds`); zone strokes can override the zone or the part; pieces of a limb chain overlap
 * about half a limb width across each joint.
 */
export function cutGarment(
  slot: GarmentSlot,
  style: string | undefined,
  placed: PlacedIsland[],
  map: BoneMap,
  bands: BandSettings,
  parents: Map<string, string>,
  out?: { zones?: ZoneMap }
): BuiltGarmentPiece[] {
  const allBones = allowedBones(slot, map, style);
  // parts named by zone strokes are allowed too (a glove's fist painted onto the hand …)
  for (const st of bands.strokes ?? []) if (st.bone && map.bones.includes(st.bone) && !allBones.includes(st.bone)) allBones.push(st.bone);
  if (!placed.length || !allBones.length) return [];

  // When paired islands (left/right shoes or gloves) carry an explicit side, cut each side
  // against only that side's bones so a left shoe never bleeds onto the right foot.
  const sides = new Set(placed.map((p) => p.side ?? ''));
  if (sides.size > 1) {
    const pieces: BuiltGarmentPiece[] = [];
    for (const s of ['l', 'r', ''] as const) {
      const sub = placed.filter((p) => (p.side ?? '') === s);
      if (!sub.length) continue;
      pieces.push(...cutGarment(slot, style, sub, map, bands, parents, s === 'l' || !out?.zones ? out : undefined));
    }
    return pieces;
  }
  const onlySide = placed[0]?.side;
  const bones = onlySide ? allBones.filter((b) => b.endsWith('_' + onlySide)) : allBones;
  if (!bones.length) return [];
  // working window: garments ∪ allowed bones
  let wx0 = Infinity;
  let wy0 = Infinity;
  let wx1 = -Infinity;
  let wy1 = -Infinity;
  for (const p of placed) {
    wx0 = Math.min(wx0, p.origin.x);
    wy0 = Math.min(wy0, p.origin.y);
    wx1 = Math.max(wx1, p.origin.x + p.image.width);
    wy1 = Math.max(wy1, p.origin.y + p.image.height);
  }
  for (const id of bones) {
    const r = map.bbox.get(id);
    if (!r) continue;
    wx0 = Math.min(wx0, r.x);
    wy0 = Math.min(wy0, r.y);
    wx1 = Math.max(wx1, r.x + r.width);
    wy1 = Math.max(wy1, r.y + r.height);
  }
  const W = Math.ceil(wx1 - wx0) + 2;
  const H = Math.ceil(wy1 - wy0) + 2;
  const ox = Math.floor(wx0) - 1;
  const oy = Math.floor(wy0) - 1;
  // seeds: pixels of allowed bones
  const seeds = new Int32Array(W * H);
  const allowedIdx = new Map<number, number>();
  bones.forEach((id, k) => allowedIdx.set(map.bones.indexOf(id) + 1, k + 1));
  for (let y = 0; y < H; y++) {
    const my = y + oy - map.rect.y;
    if (my < 0 || my >= map.rect.height) continue;
    for (let x = 0; x < W; x++) {
      const mx = x + ox - map.rect.x;
      if (mx < 0 || mx >= map.rect.width) continue;
      const k = allowedIdx.get(map.labels[my * map.rect.width + mx]!);
      if (k) seeds[y * W + x] = k;
    }
  }
  // garment pixels (later islands on top)
  const rgba = new Uint8Array(W * H * 4);
  for (const p of placed) {
    const s = p.image;
    for (let y = 0; y < s.height; y++) {
      for (let x = 0; x < s.width; x++) {
        const si = (y * s.width + x) * 4;
        const a = s.data[si + 3]!;
        if (!a) continue;
        const wx = p.origin.x + x - ox;
        const wy = p.origin.y + y - oy;
        if (wx < 0 || wy < 0 || wx >= W || wy >= H) continue;
        const di = (wy * W + wx) * 4;
        const da = rgba[di + 3]! / 255;
        const sa = a / 255;
        const oa = sa + da * (1 - sa);
        for (let k = 0; k < 3; k++) rgba[di + k] = Math.round((s.data[si + k]! * sa + rgba[di + k]! * da * (1 - sa)) / Math.max(1e-6, oa));
        rgba[di + 3] = Math.round(oa * 255);
      }
    }
  }
  // a body garment only rides an arm where it wraps it (a sleeve); where it merely overlaps the
  // arm's inner edge (a vest's side, a sash end beside the hanging hand) it stays on the torso
  if ((slot === 'shirt' || slot === 'jacket') && bones.includes('torso')) {
    const torsoK = bones.indexOf('torso') + 1;
    for (const arm of ['arm_l', 'arm_r', 'forearm_l', 'forearm_r']) {
      const k = bones.indexOf(arm) + 1;
      if (k) unwrapSeeds(seeds, rgba, W, H, ox, oy, map, arm, k, torsoK);
    }
  }
  const region = new Uint8Array(W * H).fill(1);
  const nearest = growLabels(seeds, W, H, region);
  const headRect = map.bbox.get('head');
  const headLabel = map.bones.indexOf('head') + 1;
  const onHead = (x: number, y: number) => {
    const mx = x - map.rect.x;
    const my = y - map.rect.y;
    if (mx < 0 || my < 0 || mx >= map.rect.width || my >= map.rect.height) return false;
    return headLabel > 0 && map.labels[my * map.rect.width + mx] === headLabel;
  };
  // assign (bone, band) per pixel
  const keyOf = new Int32Array(W * H).fill(-1);
  const keys: Array<{ bone: string; band: LayerBand }> = [];
  const keyIdx = new Map<string, number>();
  const key = (bone: string, band: LayerBand) => {
    const k = `${bone}|${band}`;
    let i = keyIdx.get(k);
    if (i === undefined) {
      i = keys.length;
      keys.push({ bone, band });
      keyIdx.set(k, i);
    }
    return i;
  };
  // Part of each garment pixel, by connectivity through the garment itself: pixels lying on an
  // allowed body part seed that part; the rest take the part they connect to *through the garment*
  // (a vest's hem next to a hanging hand still belongs to the vest → torso). Drawings with no
  // contact with the body fall back to the nearest part.
  const gSeeds = new Int32Array(W * H);
  const gRegion = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    if (rgba[i * 4 + 3]! < 40) continue;
    gRegion[i] = 1;
    if (seeds[i]) gSeeds[i] = seeds[i]!;
  }
  const through = growLabels(gSeeds, W, H, gRegion);
  const boneStrokes = (bands.strokes ?? []).filter((st) => st.bone && bones.includes(st.bone));
  for (let i = 0; i < W * H; i++) {
    if (!rgba[i * 4 + 3]) continue;
    const b = through[i] || nearest[i]!;
    if (!b) continue;
    const x = (i % W) + ox;
    const y = Math.floor(i / W) + oy;
    let bone = bones[b - 1]!;
    for (let k = boneStrokes.length - 1; k >= 0; k--) {
      if (strokeHits(boneStrokes[k]!, x, y)) {
        bone = boneStrokes[k]!.bone!;
        break;
      }
    }
    keyOf[i] = key(bone, bandAt(bands, x, y, headRect, onHead));
  }
  if (out) {
    const img = createImage(W, H);
    for (let i = 0; i < W * H; i++) {
      const k = keyOf[i]!;
      if (k < 0) continue;
      const c = ZONE_COLORS[keys[k]!.band];
      const x = i % W;
      const edge = (x + 1 < W && keyOf[i + 1]! >= 0 && keys[keyOf[i + 1]!]!.bone !== keys[k]!.bone) || (i + W < W * H && keyOf[i + W]! >= 0 && keys[keyOf[i + W]!]!.bone !== keys[k]!.bone);
      const o = i * 4;
      if (edge) {
        img.data[o] = 15;
        img.data[o + 1] = 23;
        img.data[o + 2] = 42;
        img.data[o + 3] = 255;
      } else {
        img.data[o] = c[0];
        img.data[o + 1] = c[1];
        img.data[o + 2] = c[2];
        img.data[o + 3] = 150;
      }
    }
    out.zones = { image: img, origin: { x: ox, y: oy }, bones: [...new Set(keys.map((k) => k.bone))] };
  }
  // joint overlap: a child piece reaches under its parent piece (same band) by about half the limb's
  // width — like the body's own underlap — so a hinge never opens a wedge in the clothes
  const extra = new Map<number, Uint8Array>();
  keys.forEach((k, idx) => {
    const parent = parents.get(k.bone);
    if (!parent) return;
    const bb = map.bbox.get(k.bone);
    const limbWidth = bb ? Math.min(bb.width, bb.height) : map.rect.height * 0.06;
    const ov = Math.max(4, Math.min(Math.round(limbWidth * 0.5), Math.round(map.rect.height * 0.08)));
    const pIdx = keyIdx.get(`${parent}|${k.band}`);
    if (pIdx === undefined) return;
    const mine = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) if (keyOf[i] === idx) mine[i] = 1;
    const dist = distanceFromSeeds(W, H, mine);
    const add = new Uint8Array(W * H);
    let any = false;
    for (let i = 0; i < W * H; i++) {
      if (keyOf[i] === pIdx && dist[i]! <= ov) {
        add[i] = 1;
        any = true;
      }
    }
    if (any) extra.set(idx, add);
  });
  // seam padding: a piece reaches 2px under the neighbouring pieces drawn above it (higher zone,
  // or another part in the same zone), so two pieces that meet on a cut (hood over / cape behind)
  // never show a hairline gap when scaled — and the upper piece's edge stays exactly as cut
  const RANK: Record<LayerBand, number> = { behind: 0, under: 1, body: 2, front: 3 };
  keys.forEach((k, idx) => {
    const add = extra.get(idx) ?? new Uint8Array(W * H);
    let any = extra.has(idx);
    for (let i = 0; i < W * H; i++) {
      if (keyOf[i]! < 0 || keyOf[i] === idx || add[i]) continue;
      const other = keys[keyOf[i]!]!;
      if (RANK[other.band] < RANK[k.band] || (other.band === k.band && other.bone === k.bone)) continue;
      const x = i % W;
      const y = (i - x) / W;
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < W && keyOf[yy * W + xx] === idx) {
            near = true;
            break;
          }
        }
      }
      if (near) {
        add[i] = 1;
        any = true;
      }
    }
    if (any) extra.set(idx, add);
  });
  // crop pieces
  const pieces: BuiltGarmentPiece[] = [];
  keys.forEach((k, idx) => {
    const add = extra.get(idx);
    let x0 = W;
    let y0 = H;
    let x1 = -1;
    let y1 = -1;
    for (let i = 0; i < W * H; i++) {
      if (keyOf[i] !== idx && !(add && add[i])) continue;
      const x = i % W;
      const y = (i - x) / W;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
    if (x1 < 0) return;
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const img = createImage(w, h);
    let count = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y + y0) * W + x + x0;
        if (keyOf[i] !== idx && !(add && add[i])) continue;
        for (let c = 0; c < 4; c++) img.data[(y * w + x) * 4 + c] = rgba[i * 4 + c]!;
        count++;
      }
    }
    if (count < 12) return;
    const part = map.parts.get(k.bone);
    const pivot = part ? { ...part.pivot } : { x: ox + x0 + w / 2, y: oy + y0 };
    const piece: BuiltGarmentPiece = { bone: k.bone, band: k.band, sprite: img, origin: { x: ox + x0, y: oy + y0 }, pivot };
    if (slot === 'jacket' && style === 'cloak' && k.band === 'behind' && k.bone === 'torso') {
      piece.own = { pivot: { x: ox + x0 + w / 2, y: oy + y0 + Math.min(h * 0.08, 12) }, motion: { ...CLOAK_SPRING } };
    }
    pieces.push(piece);
  });
  return pieces;
}

/** Mirrors a garment view (back view made from the front one, or vice versa). */
export function mirrorGarmentView(src: BuiltGarmentView, as: ViewName, originX: number, flip: boolean): BuiltGarmentView {
  const mx = (x: number) => (flip ? 2 * originX - x : x);
  return {
    view: as,
    islands: [],
    mirroredFrom: src.view,
    pieces: src.pieces.map((p) => ({
      ...p,
      bone: flip ? mirrorId(p.bone) : p.bone,
      sprite: flip ? flipImageX(p.sprite) : p.sprite,
      origin: flip ? { x: mx(p.origin.x + p.sprite.width), y: p.origin.y } : { ...p.origin },
      pivot: { x: mx(p.pivot.x), y: p.pivot.y },
      ...(p.own ? { own: { ...p.own, pivot: { x: mx(p.own.pivot.x), y: p.own.pivot.y } } } : {}),
    })),
  };
}

/** Stiff by default: boots and bracers / gloves (rigid leather, armour). */
export function defaultStiff(slot: GarmentSlot): boolean {
  return slot === 'shoes' || slot === 'gloves';
}

export function garmentKeyOf(tag: IslandLayerTag): string {
  return tag.garment || (tag.style ? `${tag.slot}_${tag.style}` : tag.slot);
}

export function defaultGarmentName(slot: GarmentSlot, style?: string): string {
  if (style === 'cloak') return 'Cloak';
  return LAYER_SLOTS.find((s) => s.id === slot)?.label ?? slot;
}

/** Which side a paired island (shoe / glove) belongs to among the islands of its garment & view. */
export function pairSide(tag: IslandLayerTag, all: IslandLayerTag[], islands: Island[]): -1 | 0 | 1 {
  if (tag.slot !== 'shoes' && tag.slot !== 'gloves') return 0;
  if (tag.side === 'l') return -1;
  if (tag.side === 'r') return 1;
  const mates = all.filter((t) => t.view === tag.view && garmentKeyOf(t) === garmentKeyOf(tag));
  if (mates.length < 2) return 0;
  const cx = (id: number) => {
    const b = islands.find((i) => i.id === id)?.bounds;
    return b ? b.x + b.width / 2 : 0;
  };
  const sorted = [...mates].sort((a, b) => cx(a.islandId) - cx(b.islandId));
  return sorted[0]!.islandId === tag.islandId ? -1 : sorted[sorted.length - 1]!.islandId === tag.islandId ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Garments replace the body parts they cover
// ---------------------------------------------------------------------------

/**
 * Share of a base part's *visible* art a garment must cover for the bare part to be dropped (the
 * rest — a bump of bodysuit showing past the trousers' crotch, a pixel of outline — goes with it).
 */
export const REPLACE_COVERAGE = 0.95;

/** Slots that replace the body under them (hair and hats leave the face and ears alone). */
export const REPLACING_SLOTS: GarmentSlot[] = ['pants', 'shoes', 'shirt', 'jacket', 'gloves'];

export interface CoverStats {
  bone: string;
  /** Base part pixels (opaque). */
  total: number;
  /** Share of the part's visible art the garment covers (incl. slivers along its edge). */
  visible: number;
  /** Base pixels covered by the garment before / after growing it. */
  before: number;
  after: number;
  /** Pixels added to the garment (base extensions it took over, slivers of base along its edges). */
  added: number;
  replaces: boolean;
}

/**
 * A worn garment *replaces* the body under it instead of lying on top of it:
 *
 *  - Each base part carries hidden extensions (the thigh's top reaching up under the hip, the
 *    torso's fill under the legs and arms …) so bending never opens a hole. Where the garment covers
 *    the visible part next to such an extension, the garment takes the extension over — painted by
 *    extruding the garment's own pixels (like the body's `extrude` fill) — so a stride shows trouser
 *    under the hip, not the bare body's suit.
 *  - Thin slivers of base art along the garment's edge (a base outline a pixel wider than the
 *    trousers) are taken over too.
 *  - When the grown garment covers (almost) all of the base part, its piece is marked `replaces`:
 *    while the garment is worn the bare part is not drawn at all (engine/layers.ts composeViewNodes).
 *
 * Uncovered visible base art (a bare midriff under a crop top) stays the body's. Pieces in the
 * `behind` / `under` zones, spring panels and finger overlays never replace anything.
 */
export function coverBase(pieces: BuiltGarmentPiece[], map: BoneMap, slot: GarmentSlot): CoverStats[] {
  const stats: CoverStats[] = [];
  if (!REPLACING_SLOTS.includes(slot)) return stats;
  const bones = [...new Set(pieces.map((p) => p.bone))];
  for (const bone of bones) {
    const part = map.parts.get(bone);
    if (!part) continue;
    const covering = pieces.filter((p) => p.bone === bone && !p.own && !p.overItem && (p.band === 'body' || p.band === 'front'));
    if (!covering.length) continue;
    // the piece that grows: the biggest body-zone piece (else the biggest front one)
    const area = (p: BuiltGarmentPiece) => {
      let n = 0;
      for (let i = 3; i < p.sprite.data.length; i += 4) if (p.sprite.data[i]! >= 128) n++;
      return n;
    };
    const bodyPieces = covering.filter((p) => p.band === 'body');
    const target = (bodyPieces.length ? bodyPieces : covering).reduce((a, b) => (area(b) > area(a) ? b : a));
    const S = part.sprite;
    const sx0 = Math.round(part.origin.x);
    const sy0 = Math.round(part.origin.y);
    // work box: base sprite ∪ target piece (sheet coords)
    const bx0 = Math.min(sx0, target.origin.x);
    const by0 = Math.min(sy0, target.origin.y);
    const bx1 = Math.max(sx0 + S.width, target.origin.x + target.sprite.width);
    const by1 = Math.max(sy0 + S.height, target.origin.y + target.sprite.height);
    const W = bx1 - bx0;
    const H = by1 - by0;
    const n = W * H;
    const baseA = new Uint8Array(n);
    const own = new Uint8Array(n);
    for (let y = 0; y < S.height; y++) {
      for (let x = 0; x < S.width; x++) {
        const a = S.data[(y * S.width + x) * 4 + 3]!;
        if (!a) continue;
        const i = (y + sy0 - by0) * W + (x + sx0 - bx0);
        baseA[i] = a;
        own[i] = part.own ? part.own[y * S.width + x]! : 1;
      }
    }
    const gA = new Uint8Array(n);
    for (const p of covering) {
      for (let y = 0; y < p.sprite.height; y++) {
        const yy = y + p.origin.y - by0;
        if (yy < 0 || yy >= H) continue;
        for (let x = 0; x < p.sprite.width; x++) {
          const xx = x + p.origin.x - bx0;
          if (xx < 0 || xx >= W) continue;
          const a = p.sprite.data[(y * p.sprite.width + x) * 4 + 3]!;
          const i = yy * W + xx;
          if (a > gA[i]!) gA[i] = a;
        }
      }
    }
    let baseCount = 0;
    let before = 0;
    const C = new Uint8Array(n);
    const U = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (baseA[i]! < 128) continue;
      baseCount++;
      if (gA[i]! >= 128) {
        before++;
        if (own[i]) C[i] = 1;
      } else if (own[i]) U[i] = 1;
    }
    if (!before || !baseCount) continue;
    // thin slivers of visible base along the garment's edge (opening of U with radius 2, near C)
    const notU = new Uint8Array(n);
    for (let i = 0; i < n; i++) notU[i] = U[i] ? 0 : 1;
    const inU = distanceFromSeeds(W, H, notU);
    const core = new Uint8Array(n);
    for (let i = 0; i < n; i++) core[i] = U[i] && inU[i]! > 2 ? 1 : 0;
    const nearCore = distanceFromSeeds(W, H, core);
    const nearC = distanceFromSeeds(W, H, C);
    const thin = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (U[i] && nearCore[i]! > 2.5 && nearC[i]! <= 3) thin[i] = 1;
    let visCount = 0;
    let visCovered = 0;
    for (let i = 0; i < n; i++) {
      if (!C[i] && !U[i]) continue;
      visCount++;
      if (C[i] || thin[i]) visCovered++;
    }
    const visible = visCount ? visCovered / visCount : 0;
    // bare art where a child part joins (a neck above a collar, shoulders out of a vest, a knee
    // under shorts) must stay: the part is not replaced when any shows near a child's joint
    let jointBare = false;
    for (const child of map.parts.values()) {
      const joins = child.spec.parent === bone || (bone === 'torso' && !child.spec.parent && (child.spec.kind === 'leg' || child.spec.kind === 'extra_leg'));
      if (!joins || child.role === bone) continue;
      const cs = child.sprite;
      const r = Math.max(6, Math.min(cs.width, cs.height) * 0.35);
      const px = child.pivot.x - bx0;
      const py = child.pivot.y - by0;
      for (let y = Math.max(0, Math.floor(py - r)); y <= Math.min(H - 1, Math.ceil(py + r)) && !jointBare; y++) {
        for (let x = Math.max(0, Math.floor(px - r)); x <= Math.min(W - 1, Math.ceil(px + r)); x++) {
          const i = y * W + x;
          if (U[i] && !thin[i] && (x - px) ** 2 + (y - py) ** 2 <= r * r) {
            jointBare = true;
            break;
          }
        }
      }
      if (jointBare) break;
    }
    const replaces = visible >= REPLACE_COVERAGE && !jointBare;
    // hidden extensions follow the visible pixel they continue: covered → the garment's (the ones
    // continuing uncovered art — a bump of bodysuit past the trousers — go with that art)
    const lab = new Int32Array(n);
    const region = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (baseA[i]! < 128) continue;
      region[i] = 1;
      if (C[i] || thin[i]) lab[i] = 1;
      else if (U[i]) lab[i] = 2;
    }
    const grown = growLabels(lab, W, H, region);
    const ext = new Uint8Array(n);
    let added = 0;
    for (let i = 0; i < n; i++) {
      if (!baseA[i] || gA[i]! >= 128) continue;
      if (thin[i] || (!own[i] && grown[i] === 1)) {
        ext[i] = 1;
        added++;
      }
    }
    // soft edge of the base art next to extended pixels (anti-aliased outline)
    for (let i = 0; i < n; i++) {
      if (ext[i] || !baseA[i] || baseA[i]! >= 128 || gA[i]! >= 128) continue;
      const x = i % W;
      const y = (i - x) / W;
      let touch = false;
      for (let dy = -1; dy <= 1 && !touch; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < W && yy < H && ext[yy * W + xx] && baseA[yy * W + xx]! >= 128) {
          touch = true;
          break;
        }
      }
      if (touch) ext[i] = 2;
    }
    let after = before;
    for (let i = 0; i < n; i++) if (ext[i] === 1 && baseA[i]! >= 128) after++;
    if (added) {
      // extrude: every new pixel takes the colour of the nearest solid pixel of the growing piece
      const seeds = new Int32Array(n);
      const T = target.sprite;
      const tx0 = target.origin.x - bx0;
      const ty0 = target.origin.y - by0;
      for (let y = 0; y < T.height; y++) {
        for (let x = 0; x < T.width; x++) {
          const si = (y * T.width + x) * 4;
          if (T.data[si + 3]! >= 200) seeds[(y + ty0) * W + x + tx0] = y * T.width + x + 1;
        }
      }
      const all = new Uint8Array(n).fill(1);
      const nearest = growLabels(seeds, W, H, all);
      // new sprite over the union box
      let ux0 = W;
      let uy0 = H;
      let ux1 = -1;
      let uy1 = -1;
      const mark = (x: number, y: number) => {
        if (x < ux0) ux0 = x;
        if (y < uy0) uy0 = y;
        if (x > ux1) ux1 = x;
        if (y > uy1) uy1 = y;
      };
      for (let y = 0; y < T.height; y++) for (let x = 0; x < T.width; x++) if (T.data[(y * T.width + x) * 4 + 3]) mark(x + tx0, y + ty0);
      for (let i = 0; i < n; i++) if (ext[i]) mark(i % W, Math.floor(i / W));
      const w = ux1 - ux0 + 1;
      const h = uy1 - uy0 + 1;
      const img = createImage(w, h);
      for (let y = 0; y < T.height; y++) {
        const yy = y + ty0 - uy0;
        img.data.set(T.data.subarray(y * T.width * 4, (y + 1) * T.width * 4), (yy * w + (tx0 - ux0)) * 4);
      }
      for (let i = 0; i < n; i++) {
        if (!ext[i]) continue;
        const src = nearest[i]! - 1;
        if (src < 0) continue;
        const x = (i % W) - ux0;
        const y = Math.floor(i / W) - uy0;
        const d = (y * w + x) * 4;
        const a = Math.max(img.data[d + 3]!, baseA[i]!);
        for (let k = 0; k < 3; k++) img.data[d + k] = img.data[d + 3]! >= 200 ? img.data[d + k]! : T.data[src * 4 + k]!;
        img.data[d + 3] = a;
      }
      target.sprite = img;
      target.origin = { x: ux0 + bx0, y: uy0 + by0 };
    }
    if (replaces) target.replaces = true;
    stats.push({ bone, total: baseCount, visible: Math.round(visible * 1000) / 1000, before, after, added, replaces });
  }
  return stats;
}
