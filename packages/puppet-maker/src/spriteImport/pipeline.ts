import { type CutCheck, checkCut } from './seamCheck.ts';
import {
  type BackgroundAnalysis,
  type BackgroundCache,
  type BackgroundResult,
  type BackgroundSettings,
  analyzeBackground,
  removeBackground,
} from './background.ts';
import {
  type BuiltView,
  DEFAULT_JOINT_FILL,
  DEFAULT_OUTPUT,
  type JointFillSettings,
  type OutputSettings,
  type RigBuildResult,
  type RigOverrides,
  buildRig,
  buildViewParts,
  mirrorView,
  maskByPolygon,
} from './assemble.ts';
import {
  type CutResult,
  DEFAULT_JOINT_CUTS,
  type JointCutOptions,
  type Seam,
  type SeamProposal,
  cutFigure,
  proposeJointSeams,
  proposeSeams,
  seamParts,
} from './cutter.ts';
import type { FeatureFaceConfig, PuppetCategory, PuppetDefinition, PuppetOutfit, PuppetStature } from '../../../../shared/src/schemas.ts';
import { applyStature } from '../engine/stature.ts';
import {
  type BandSettings,
  type BuiltGarment,
  type BuiltGarmentView,
  type GarmentFit,
  type IslandLayerTag,
  type LayerSettings,
  type ZoneMap,
  autoFit,
  autoLayerTags,
  boneMap,
  coverBase,
  cutGarment,
  defaultBands,
  defaultGarmentName,
  defaultStiff,
  detectLayeredSheet,
  garmentKeyOf,
  islandImage,
  mirrorGarmentView,
  pairSide,
  placeIsland,
  snapFit,
  coverageIssues,
  type CoverageIssue,
} from './garments.ts';
import { type IslandAssignment, type LayoutResult, type ViewName, analyzeLayout } from './layout.ts';
import { BUILTIN_SEAMS, type BodyPlan, type PartOverrides, type PartSpec, SEGMENT_PARTS, resolveParts } from './parts.ts';
import { type Point, type Rect, type RgbaImage, createMask, distanceFromSeeds, forEachCovered } from './raster.ts';

/**
 * End-to-end "static image → puppet" pipeline with per-stage memoisation.
 * Every stage is a pure function of the source image and `ImportSettings`, so
 * the same settings always reproduce the same puppet (they are saved next to
 * the exported sprites as an import recipe).
 */

/** Forces pixels into a part (or out of the puppet with 'erase'): brush stroke or lasso polygon. */
export interface PaintStroke {
  role: string;
  radius?: number;
  points?: Point[];
  polygon?: Point[];
  /**
   * Smart selection: only take pixels whose colour is within `tolerance` of one
   * of `colors` (e.g. sampled hair colours), so a rough lasso grabs just the hair.
   * Small gaps (ink lines, highlights) inside the selection are closed.
   */
  match?: { colors: Array<[number, number, number]>; tolerance: number } | null;
}

export interface ViewCutSettings {
  /** null/undefined = use the automatic proposal. */
  seams?: Seam[] | null;
  paint?: PaintStroke[];
  /** Which joint cuts the automatic proposal adds. */
  jointCuts?: Partial<JointCutOptions>;
}

export interface ImportSettings {
  /**
   * Body plan (default humanoid). Only humanoids get the automatic
   * head/arm/leg seams; other plans build their limbs from recipes.
   */
  plan?: BodyPlan;
  background: Partial<BackgroundSettings>;
  /** null = automatic island assignment. */
  assignments: IslandAssignment[] | null;
  /** Per-view custom parts and edits of part specs (order, motion, parent, label). */
  parts: Partial<Record<ViewName, PartOverrides>>;
  cut: Partial<Record<ViewName, ViewCutSettings>>;
  fill: JointFillSettings;
  rig: Partial<Record<ViewName, RigOverrides>>;
  output: OutputSettings;
  /** Layered sheets: composition, garment tags, placement and draw bands. */
  layers?: LayerSettings;
  /** Puppet-level choices edited in the studio (face, outfit swaps, body type …). */
  meta?: PuppetMeta;
}

/** Puppet fields edited in the studio that are not derived from the image. */
export interface PuppetMeta {
  category?: PuppetCategory;
  bodyType?: string;
  features?: FeatureFaceConfig;
  /** Outfit overrides (wardrobe garment per slot; null = take the slot off). */
  outfit?: PuppetOutfit;
  replaces?: string;
  animations?: Record<string, string>;
  /** Standing height (feet & inches) — drives the puppet's world size (engine/stature.ts). */
  height?: PuppetStature;
  /** Top of the head, rig px above the ground (default: the rig height). */
  crown?: number;
  /** Draw order of the clothing layers per view, bottom → top (puppet.layerOrder). */
  layerOrder?: PuppetDefinition['layerOrder'];
}

export function defaultImportSettings(): ImportSettings {
  return {
    background: {},
    assignments: null,
    parts: {},
    cut: {},
    fill: { ...DEFAULT_JOINT_FILL },
    rig: {},
    output: { ...DEFAULT_OUTPUT },
  };
}

export interface ViewFigure {
  view: ViewName;
  /** Island cut into parts (null when every part is drawn separately). */
  figureIslandId: number | null;
  figureBounds: Rect | null;
  /** Parts cut from the figure. */
  cutRoles: string[];
  /** Parts supplied by separately drawn islands. */
  separate: Array<{ role: string; islandId: number; bounds: Rect }>;
}

export interface ViewCutState {
  figure: ViewFigure;
  proposal: SeamProposal | null;
  seams: Seam[];
  /** The automatic seams when the seams were placed by hand (to compare and restore). */
  autoSeams: Seam[] | null;
  /** Cut sanity checks (seamCheck.ts). */
  checks: CutCheck[];
  cut: CutResult | null;
  parts: PartSpec[];
  warnings: string[];
}

/** Parts of the humanoid body (built-in parts and limb segments). */
const BUILTIN_SEAMS_CHILDREN = new Set<string>([
  ...Object.values(BUILTIN_SEAMS).flatMap((s) => [s.parent, s.child]),
  ...Object.keys(SEGMENT_PARTS),
]);

/** Applies studio-edited puppet fields on top of the built puppet. */
export function applyMeta(puppet: PuppetDefinition, meta: PuppetMeta | undefined): PuppetDefinition {
  if (!meta) return puppet;
  const out: PuppetDefinition = { ...puppet };
  if (meta.category) out.category = meta.category;
  if (meta.bodyType) out.bodyType = meta.bodyType;
  if (meta.features) out.features = meta.features;
  if (meta.replaces) out.replaces = meta.replaces;
  if (meta.animations && Object.keys(meta.animations).length) out.animations = meta.animations;
  if (meta.layerOrder && Object.keys(meta.layerOrder).length) out.layerOrder = meta.layerOrder;
  if (meta.outfit && puppet.composition === 'layered') out.outfit = { ...(puppet.outfit ?? {}), ...meta.outfit };
  if (meta.crown && out.rig) out.rig = { ...out.rig, crown: meta.crown };
  if (meta.height) out.height = meta.height;
  return applyStature(out);
}

/** Union of placed garment drawings (sheet rect), or null. */
export function placedBounds(placed: Array<{ image: { width: number; height: number }; origin: Point }>): Rect | null {
  if (!placed.length) return null;
  const x0 = Math.min(...placed.map((p) => p.origin.x));
  const y0 = Math.min(...placed.map((p) => p.origin.y));
  const x1 = Math.max(...placed.map((p) => p.origin.x + p.image.width));
  const y1 = Math.max(...placed.map((p) => p.origin.y + p.image.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Default zones of a garment in a view, judged on where its drawings are placed. */
export function garmentDefaultBands(pl: SpriteImportPipeline, settings: ImportSettings, gk: string, view: ViewName): BandSettings | null {
  const tags = pl.layerTags(settings).filter((t) => t.view === view && garmentKeyOf(t) === gk);
  const bv = pl.builtView(settings, view);
  if (!tags.length || !bv) return null;
  const layout = pl.layout(settings);
  const bg = pl.background(settings);
  const fits = pl.garmentFits(settings);
  const placed = tags.flatMap((t) => {
    const isl = layout.islands.find((i) => i.id === t.islandId);
    return isl ? [placeIsland(islandImage(layout, bg.cutout, isl), fits[String(t.islandId)] ?? { dx: 0, dy: 0, scale: 1 })] : [];
  });
  return defaultBands(tags[0]!.slot, tags[0]!.style, view, boneMap(bv, pl.source.width, pl.source.height), placedBounds(placed));
}

export function planOf(settings: Pick<ImportSettings, 'plan'>): BodyPlan {
  return settings.plan ?? 'humanoid';
}

function key(v: unknown): string {
  return JSON.stringify(v);
}

/** Fills in parent/child of built-in seams, resolving wrist/ankle parents to the segments that exist. */
function normalizeSeams(seams: Seam[]): Seam[] {
  const ids = new Set(seams.map((s) => s.id));
  return seams.map((s) => {
    if (s.parent && s.child) return s;
    const b = BUILTIN_SEAMS[s.id];
    if (!b) return { ...s, ...seamParts(s) };
    let parent = b.parent;
    const seg = SEGMENT_PARTS[b.child];
    if (seg) {
      // wrist → forearm only if an elbow cut exists (else the upper arm), same for ankle/knee
      const chain = seg.chainParent;
      parent =
        chain.find((c) => c === b.parent && Object.entries(BUILTIN_SEAMS).some(([sid, v]) => v.child === c && ids.has(sid))) ??
        chain[chain.length - 1]!;
    }
    return { ...s, parent, child: b.child };
  });
}

export class SpriteImportPipeline {
  public readonly source: RgbaImage;
  public readonly analysis: BackgroundAnalysis;
  private readonly bgCache: BackgroundCache = {};
  private bgMemo: { key: string; result: BackgroundResult } | null = null;
  private layoutMemo: { key: string; result: LayoutResult } | null = null;
  private cutMemo = new Map<ViewName, { key: string; state: ViewCutState }>();
  private viewMemo = new Map<ViewName, { key: string; view: BuiltView }>();
  private rigMemo: { key: string; result: RigBuildResult } | null = null;
  private garmentMemo: { key: string; result: { garments: BuiltGarment[]; notes: string[] } } | null = null;
  private fitsMemo: { key: string; fits: Record<string, GarmentFit> } | null = null;

  constructor(source: RgbaImage) {
    this.source = source;
    this.analysis = analyzeBackground(source);
  }

  // ---- Stage 1: background -------------------------------------------------------------
  public background(settings: ImportSettings): BackgroundResult {
    const k = key(settings.background);
    if (this.bgMemo?.key !== k) {
      this.bgMemo = {
        key: k,
        result: removeBackground(this.source, settings.background, this.analysis, this.bgCache),
      };
      this.layoutMemo = null;
    }
    return this.bgMemo.result;
  }

  // ---- Stage 2: layout ------------------------------------------------------------------
  public layout(settings: ImportSettings): LayoutResult {
    const bg = this.background(settings);
    const k = this.bgMemo!.key;
    if (this.layoutMemo?.key !== k) {
      this.layoutMemo = { key: k, result: analyzeLayout(bg.core, bg.mask) };
    }
    return this.layoutMemo.result;
  }

  /** Is this a layered sheet (base body + separate garments)? */
  public isLayered(settings: ImportSettings): boolean {
    const c = settings.layers?.composition;
    if (c) return c === 'layered';
    if (settings.layers?.tags && settings.layers.tags.length) return true;
    return detectLayeredSheet(this.layout(settings));
  }

  /** Island assignments for the base body (garment islands are never part of it). */
  public assignments(settings: ImportSettings): IslandAssignment[] {
    const layout = this.layout(settings);
    const layered = this.isLayered(settings);
    let auto = layout.assignments;
    if (layered) {
      const lay = autoLayerTags(layout);
      const baseIds = new Set(lay.base.map((a) => a.islandId));
      auto = [...lay.base, ...layout.islands.filter((i) => !baseIds.has(i.id)).map((i) => ({ islandId: i.id, view: 'ignore' as const, role: 'figure' }))];
    }
    const garmentIds = new Set(this.layerTags(settings).filter((t) => t.view !== 'ignore').map((t) => t.islandId));
    const ids = new Set(layout.islands.map((i) => i.id));
    // keep user choices for islands that still exist; auto for new ones
    const user = (settings.assignments ?? []).filter((a) => ids.has(a.islandId));
    const covered = new Set(user.map((a) => a.islandId));
    const all = [...user, ...auto.filter((a) => !covered.has(a.islandId))];
    return all.map((a) => (garmentIds.has(a.islandId) ? { ...a, view: 'ignore' as const } : a));
  }

  /** Garment tags of a layered sheet (empty for single images). */
  public layerTags(settings: ImportSettings): IslandLayerTag[] {
    const layout = this.layout(settings);
    const explicit = settings.layers?.tags;
    if (settings.layers?.composition === 'single_image') return [];
    if (explicit) {
      const ids = new Set(layout.islands.map((i) => i.id));
      return explicit.filter((t) => ids.has(t.islandId));
    }
    if (!this.isLayered(settings)) return [];
    return autoLayerTags(layout).tags;
  }

  /** Placement of every garment island (user fit or automatic). Memoised: automatic fits search. */
  public garmentFits(settings: ImportSettings): Record<string, GarmentFit> {
    // the views first, so their memo keys describe the bodies the fits are computed on
    this.builtView(settings, 'front');
    this.builtView(settings, 'back');
    const k = key([this.viewMemo.get('front')?.key, this.viewMemo.get('back')?.key, this.bgMemo?.key, settings.layers?.tags ?? null, settings.layers?.fit ?? null, settings.layers?.composition ?? null]);
    if (this.fitsMemo?.key === k) return this.fitsMemo.fits;
    const fits = this.computeGarmentFits(settings);
    this.fitsMemo = { key: k, fits };
    return fits;
  }

  private computeGarmentFits(settings: ImportSettings): Record<string, GarmentFit> {
    const tags = this.layerTags(settings);
    const layout = this.layout(settings);
    const bg = this.background(settings);
    const out: Record<string, GarmentFit> = {};
    for (const t of tags) {
      if (t.view === 'ignore') continue;
      const user = settings.layers?.fit?.[String(t.islandId)];
      if (user) {
        out[String(t.islandId)] = user;
        continue;
      }
      const base = this.builtView(settings, t.view);
      const isl = layout.islands.find((i) => i.id === t.islandId);
      if (!base || !isl || base.mirroredFrom) continue;
      const map = boneMap(base, this.source.width, this.source.height);
      out[String(t.islandId)] = autoFit(t.slot, islandImage(layout, bg.cutout, isl), map, pairSide(t, tags, layout.islands), t.style);
    }
    return out;
  }

  /**
   * Placement helpers (layers-and-outfits.md#placement): new fits that snap the given garment
   * drawings to the body, keeping their size / stretch / rotation.
   */
  public snapFits(settings: ImportSettings, islandIds: number[]): Record<string, GarmentFit> {
    const tags = this.layerTags(settings);
    const layout = this.layout(settings);
    const bg = this.background(settings);
    const fits = this.garmentFits(settings);
    const out: Record<string, GarmentFit> = {};
    for (const id of islandIds) {
      const t = tags.find((x) => x.islandId === id);
      if (!t || t.view === 'ignore') continue;
      const base = this.builtView(settings, t.view);
      const isl = layout.islands.find((i) => i.id === id);
      if (!base || !isl || base.mirroredFrom) continue;
      const map = boneMap(base, this.source.width, this.source.height);
      const cur = fits[String(id)] ?? { dx: 0, dy: 0, scale: 1 };
      out[String(id)] = snapFit(t.slot, islandImage(layout, bg.cutout, isl), map, cur, pairSide(t, tags, layout.islands), t.style);
    }
    return out;
  }

  /**
   * Copies the size / stretch / rotation of a garment's drawings in one view to its drawings in the
   * other view (matched by side for pairs), then snaps them to that view's body.
   */
  public copyFits(settings: ImportSettings, gk: string, from: ViewName, to: ViewName): Record<string, GarmentFit> {
    const tags = this.layerTags(settings).filter((t) => garmentKeyOf(t) === gk);
    const layout = this.layout(settings);
    const fits = this.garmentFits(settings);
    const src = tags.filter((t) => t.view === from);
    const dst = tags.filter((t) => t.view === to);
    const out: Record<string, GarmentFit> = {};
    const patched: ImportSettings = { ...settings, layers: { ...(settings.layers ?? {}), fit: { ...(settings.layers?.fit ?? {}) } } };
    for (const t of dst) {
      const side = pairSide(t, tags, layout.islands);
      const mate = src.find((x) => pairSide(x, tags, layout.islands) === side) ?? src[0];
      if (!mate) continue;
      const f = fits[String(mate.islandId)];
      const cur = fits[String(t.islandId)] ?? { dx: 0, dy: 0, scale: 1 };
      if (!f) continue;
      patched.layers!.fit![String(t.islandId)] = { ...cur, scale: f.scale, sx: f.sx ?? 1, sy: f.sy ?? 1, rot: f.rot ?? 0 };
    }
    const snapped = this.snapFits(patched, dst.map((t) => t.islandId));
    for (const t of dst) {
      const k = String(t.islandId);
      if (snapped[k]) out[k] = snapped[k]!;
    }
    return out;
  }

  /** "Skin showing" checks of every placed garment (layers-and-outfits.md#placement). */
  public coverage(settings: ImportSettings): CoverageIssue[] {
    const tags = this.layerTags(settings).filter((t) => t.view !== 'ignore');
    if (!tags.length) return [];
    const layout = this.layout(settings);
    const bg = this.background(settings);
    const fits = this.garmentFits(settings);
    const out: CoverageIssue[] = [];
    const byKey = new Map<string, IslandLayerTag[]>();
    for (const t of tags) {
      const k = `${garmentKeyOf(t)}|${t.view}`;
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k)!.push(t);
    }
    for (const [k, vt] of byKey) {
      const [gk, view] = k.split('|') as [string, ViewName];
      const base = this.builtView(settings, view);
      if (!base || base.mirroredFrom) continue;
      const map = boneMap(base, this.source.width, this.source.height);
      const placed = vt.flatMap((t) => {
        const isl = layout.islands.find((i) => i.id === t.islandId);
        return isl ? [placeIsland(islandImage(layout, bg.cutout, isl), fits[String(t.islandId)] ?? { dx: 0, dy: 0, scale: 1 })] : [];
      });
      out.push(...coverageIssues(gk, vt[0]!.slot, view, placed, map));
    }
    return out;
  }

  /** Garments cut from the placed garment islands, per view (mirrored where a view is missing). */
  public garments(settings: ImportSettings): { garments: BuiltGarment[]; notes: string[] } {
    const tags = this.layerTags(settings).filter((t) => t.view !== 'ignore');
    if (!tags.length) return { garments: [], notes: [] };
    const k = key([this.viewMemo.get('front')?.key, this.viewMemo.get('back')?.key, settings.layers ?? {}, settings.output.backView]);
    if (this.garmentMemo?.key === k) return this.garmentMemo.result;
    const layout = this.layout(settings);
    const bg = this.background(settings);
    const fits = this.garmentFits(settings);
    const { views } = this.views(settings);
    const notes: string[] = [];
    const byKey = new Map<string, IslandLayerTag[]>();
    for (const t of tags) {
      const gk = garmentKeyOf(t);
      if (!byKey.has(gk)) byKey.set(gk, []);
      byKey.get(gk)!.push(t);
    }
    const garments: BuiltGarment[] = [];
    for (const [gk, gtags] of byKey) {
      const first = gtags[0]!;
      const g: BuiltGarment = {
        key: gk,
        slot: first.slot,
        ...(first.style ? { style: first.style } : {}),
        name: settings.layers?.names?.[gk] ?? defaultGarmentName(first.slot, first.style),
        stiff: settings.layers?.stiff?.[gk] ?? defaultStiff(first.slot),
        views: {},
        notes: [],
      };
      for (const bv of views) {
        const vt = gtags.filter((t) => t.view === bv.view);
        if (!vt.length || bv.mirroredFrom) continue;
        g.views[bv.view] = this.buildGarmentView(settings, gk, vt, bv, fits);
      }
      // a view without its own drawing borrows the other one (mirrored like the body)
      for (const bv of views) {
        if (g.views[bv.view]) continue;
        const other = views.find((v) => v.view !== bv.view);
        const src = other ? g.views[other.view] : undefined;
        if (!src || !other) continue;
        g.views[bv.view] = mirrorGarmentView(src, bv.view, other.originX, settings.output.backView !== 'same');
        const msg = `${g.name}: no ${bv.view} drawing — using the ${other.view} one mirrored.`;
        g.notes.push(msg);
        notes.push(msg);
      }
      garments.push(g);
    }
    this.garmentMemo = { key: k, result: { garments, notes } };
    return this.garmentMemo.result;
  }

  public figure(settings: ImportSettings, view: ViewName): ViewFigure | null {
    const layout = this.layout(settings);
    const asg = this.assignments(settings).filter((a) => a.view === view);
    if (asg.length === 0) return null;
    const boundsOf = (id: number) => layout.islands.find((i) => i.id === id)?.bounds ?? null;
    const fig = asg.find((a) => a.role === 'figure');
    const separate = asg
      .filter((a) => a.role !== 'figure')
      .map((a) => ({ role: a.role as string, islandId: a.islandId, bounds: boundsOf(a.islandId)! }))
      .filter((s) => s.bounds);
    return {
      view,
      figureIslandId: fig?.islandId ?? null,
      figureBounds: fig ? boundsOf(fig.islandId) : null,
      cutRoles: [],
      separate,
    };
  }

  /** The part list of a view (built-ins, segments from joint seams, custom parts). */
  public parts(settings: ImportSettings, view: ViewName): PartSpec[] {
    return this.cut(settings, view)?.parts ?? resolveParts(settings.parts[view], [], [], planOf(settings));
  }

  // ---- Stage 3: cut ---------------------------------------------------------------------------
  public cut(settings: ImportSettings, view: ViewName): ViewCutState | null {
    const figure = this.figure(settings, view);
    if (!figure) return null;
    const vs = settings.cut[view] ?? {};
    const po = settings.parts[view];
    const plan = planOf(settings);
    const humanoid = plan === 'humanoid';
    // layered bodies are also cut at the wrists, so gloves can split there and hands can turn
    const layeredBody = humanoid && this.isLayered(settings);
    const k = key([this.bgMemo?.key, figure, vs, po, plan, layeredBody]);
    const memo = this.cutMemo.get(view);
    if (memo?.key === k) return memo.state;

    const bg = this.background(settings);
    const layout = this.layout(settings);
    const paint = vs.paint ?? [];
    const referenced = [...figure.separate.map((s) => s.role), ...paint.map((p) => p.role)];
    let state: ViewCutState;
    if (figure.figureIslandId == null || !figure.figureBounds) {
      const parts = resolveParts(po, [], referenced, plan);
      state = { figure, proposal: null, seams: [], autoSeams: null, cut: null, parts, warnings: [], checks: [] };
    } else {
      const w = this.source.width;
      const mask = createMask(w, this.source.height);
      const id = figure.figureIslandId;
      for (let i = 0; i < mask.data.length; i++) if (layout.labels[i] === id) mask.data[i] = bg.mask.data[i]!;
      const provided = new Set(figure.separate.map((s) => s.role));
      const primaryRoles = ['head', 'torso', 'arm_l', 'arm_r', 'leg_l', 'leg_r'].filter((r) => !provided.has(r));
      const input = { mask, bounds: figure.figureBounds, roles: primaryRoles, image: this.source, core: bg.core, humanoid };
      // Extra parts the user lassoed (wings, a tail, a weapon) and erased pixels are not
      // part of the humanoid body: keep them out of the automatic seam proposal.
      const extra = paint.filter((p) => p.role === 'erase' || !(BUILTIN_SEAMS_CHILDREN.has(p.role) || p.role === 'torso'));
      let proposalInput = input;
      if (humanoid && extra.length) {
        const fx = this.paintMask(extra, [], mask, figure.figureBounds);
        const m2 = createMask(w, this.source.height);
        for (let i = 0; i < m2.data.length; i++) m2.data[i] = fx[i]! === -1 ? mask.data[i]! : 0;
        proposalInput = { ...input, mask: m2 };
      }
      const proposal = proposeSeams(proposalInput);

      const rolesFor = (seams: Seam[], parts: PartSpec[]) => {
        // A part is cut when a seam defines it (a long skirt simply has no legs) or paint assigns it.
        const fromSeams = new Set<string>(['torso']);
        for (const s of seams) {
          const { parent, child } = seamParts(s);
          fromSeams.add(child);
          fromSeams.add(parent);
        }
        for (const p of paint) if (p.role !== 'erase') fromSeams.add(p.role);
        return parts.map((p) => p.id).filter((r) => fromSeams.has(r) && !provided.has(r));
      };

      // Two passes: primary cut, then joint cuts across the found limbs.
      const autoCut = (): Seam[] => {
        const primary = normalizeSeams(proposal.seams);
        const pParts = resolveParts(po, primary.map((s) => s.id), referenced, plan);
        const first = cutFigure({ ...proposalInput, roles: rolesFor(primary, pParts) }, primary, proposal.landmarks.centerX);
        const joints = proposeJointSeams(proposalInput, first, { ...DEFAULT_JOINT_CUTS, ...(layeredBody ? { wrists: true } : {}), ...(vs.jointCuts ?? {}) });
        return normalizeSeams([...proposal.seams, ...joints]);
      };
      let seams: Seam[];
      let autoSeams: Seam[] | null = null;
      if (vs.seams) {
        seams = normalizeSeams(vs.seams);
        // the automatic cut, to compare hand-placed (or AI-placed) seams with
        if (humanoid) autoSeams = autoCut();
      } else if (!humanoid) {
        // no humanoid guessing: the body is one piece until limbs are cut / lassoed
        seams = [];
      } else {
        seams = autoCut();
      }
      const parts = resolveParts(po, seams.map((s) => s.id), referenced, plan);
      // Custom seams are oriented toward the part's painted pixels when available.
      for (const s of seams) {
        if (s.childHint || BUILTIN_SEAMS[s.id]) continue;
        const strokes = paint.filter((p) => p.role === s.child);
        const pts = strokes.flatMap((p) => p.polygon ?? p.points ?? []);
        if (pts.length) s.childHint = { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length };
      }
      const roles = rolesFor(seams, parts);
      figure.cutRoles = roles;
      const fixed = paint.length > 0 ? this.paintMask(paint, roles, mask, figure.figureBounds) : undefined;
      const cut = cutFigure({ ...input, roles, fixed }, seams, proposal.landmarks.centerX);
      // the proposal's notes talk about arms and legs — only meaningful for humanoids
      const checks = humanoid ? checkCut({ mask, seams, autoSeams, cut, figureHeight: figure.figureBounds.height }) : [];
      state = { figure, proposal, seams, autoSeams, cut, parts, warnings: [...(humanoid ? proposal.notes : []), ...cut.warnings], checks };
    }
    this.cutMemo.set(view, { key: k, state });
    return state;
  }

  /**
   * Proposes one joint seam (e.g. 'knee_l') across the current cut of a view,
   * for adding joints after the seams were edited by hand.
   */
  public proposeJoint(settings: ImportSettings, view: ViewName, jointId: string): Seam | null {
    const st = this.cut(settings, view);
    if (!st?.cut || !st.figure.figureBounds || !st.figure.figureIslandId) return null;
    const bg = this.background(settings);
    const layout = this.layout(settings);
    const mask = createMask(this.source.width, this.source.height);
    for (let i = 0; i < mask.data.length; i++) if (layout.labels[i] === st.figure.figureIslandId) mask.data[i] = bg.mask.data[i]!;
    const opts = {
      elbows: jointId.startsWith('elbow'),
      wrists: jointId.startsWith('wrist'),
      knees: jointId.startsWith('knee'),
      ankles: jointId.startsWith('ankle'),
    };
    const input = { mask, bounds: st.figure.figureBounds, roles: st.cut.roles, image: this.source, core: bg.core };
    // A wrist/ankle on an already segmented limb is proposed on the whole chain.
    const merged: CutResult = { ...st.cut, regionOf: new Int8Array(st.cut.regionOf), areas: { ...st.cut.areas } };
    const side = jointId.endsWith('_l') ? 'l' : 'r';
    const chain = jointId.startsWith('elbow') || jointId.startsWith('wrist') ? ['arm', 'forearm', 'palm'] : ['leg', 'shin', 'foot'];
    const rootIdx = merged.roles.indexOf(`${chain[0]}_${side}`);
    if (rootIdx >= 0) {
      for (const seg of chain.slice(1)) {
        const k = merged.roles.indexOf(`${seg}_${side}`);
        if (k < 0) continue;
        for (let i = 0; i < merged.regionOf.length; i++) if (merged.regionOf[i] === k) merged.regionOf[i] = rootIdx;
      }
    }
    return proposeJointSeams(input, merged, opts).find((s) => s.id === jointId) ?? null;
  }

  /** Paint / lasso strokes → fixed labels (later strokes win); -2 = erased. */
  private paintMask(strokes: PaintStroke[], roles: string[], mask: { data: Uint8Array; width: number; height: number }, b: Rect): Int16Array {
    const w = mask.width;
    const fixed = new Int16Array(w * mask.height).fill(-1);
    for (const s of strokes) {
      let idx: number;
      if (s.role === 'erase') idx = -2;
      else {
        idx = roles.indexOf(s.role);
        if (idx < 0) {
          roles.push(s.role);
          idx = roles.length - 1;
        }
      }
      const shape = s.polygon ? { polygon: s.polygon } : { points: s.points ?? [], radius: s.radius ?? 8 };
      const covered: number[] = [];
      forEachCovered(w, mask.height, shape, (i, cov) => {
        if (cov < 0.5 || mask.data[i] === 0) return;
        const x = i % w;
        const y = (i - x) / w;
        if (x < b.x || y < b.y || x >= b.x + b.width || y >= b.y + b.height) return;
        covered.push(i);
      });
      const take = s.match && s.match.colors.length ? this.matchColors(covered, s.match, w) : covered;
      for (const i of take) fixed[i] = idx;
    }
    return fixed;
  }

  /** Pixels of `covered` close to the sample colours, with small gaps closed (radius 2). */
  private matchColors(covered: number[], match: { colors: Array<[number, number, number]>; tolerance: number }, w: number): number[] {
    if (covered.length === 0) return covered;
    const d = this.source.data;
    const t2 = match.tolerance * match.tolerance;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -1;
    let y1 = -1;
    for (const i of covered) {
      const x = i % w;
      const y = (i - x) / w;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    const inCov = new Uint8Array(bw * bh);
    const sel = new Uint8Array(bw * bh);
    for (const i of covered) {
      const x = (i % w) - x0;
      const y = Math.floor(i / w) - y0;
      inCov[y * bw + x] = 1;
      const r = d[i * 4]!;
      const g = d[i * 4 + 1]!;
      const bl = d[i * 4 + 2]!;
      for (const c of match.colors) {
        if ((r - c[0]) ** 2 + (g - c[1]) ** 2 + (bl - c[2]) ** 2 <= t2) {
          sel[y * bw + x] = 1;
          break;
        }
      }
    }
    // closing (dilate 2, erode 2) inside the covered area fills ink lines & highlights
    const grown = distanceFromSeeds(bw, bh, sel);
    const dil = new Uint8Array(bw * bh);
    for (let k = 0; k < dil.length; k++) dil[k] = grown[k]! <= 2 ? 1 : 0;
    const notDil = new Uint8Array(bw * bh);
    for (let k = 0; k < dil.length; k++) notDil[k] = dil[k] ? 0 : 1;
    const inside = distanceFromSeeds(bw, bh, notDil);
    const out: number[] = [];
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const k = y * bw + x;
        if (inCov[k] && (sel[k] || inside[k]! > 2)) out.push((y + y0) * w + x + x0);
      }
    }
    return out;
  }

  // ---- Stage 4: parts per view -------------------------------------------------------------
  public builtView(settings: ImportSettings, view: ViewName): BuiltView | null {
    const cutState = this.cut(settings, view);
    if (!cutState) return null;
    const { softJoints: _soft, ...fillForParts } = settings.fill;
    const k = key([this.cutMemo.get(view)?.key, fillForParts, settings.rig[view] ?? {}]);
    const memo = this.viewMemo.get(view);
    if (memo?.key === k) return memo.view;
    const bg = this.background(settings);
    const layout = this.layout(settings);
    const fb = cutState.figure.figureBounds;
    const built = buildViewParts(
      view,
      bg.cutout,
      cutState.cut,
      cutState.figure.separate,
      layout.labels,
      cutState.proposal?.landmarks.centerX ?? (fb ? fb.x + fb.width / 2 : this.source.width / 2),
      settings.fill,
      settings.rig[view] ?? {},
      cutState.parts
    );
    this.viewMemo.set(view, { key: k, view: built });
    return built;
  }

  /** Front + back views, generating the back view by mirroring when requested / missing. */
  public views(settings: ImportSettings): { views: BuiltView[]; notes: string[] } {
    const notes: string[] = [];
    const front = this.builtView(settings, 'front');
    let back = settings.output.backView === 'sheet' ? this.builtView(settings, 'back') : null;
    if (!front && !back) return { views: [], notes: ['No front or back view assigned.'] };
    if (!front && back) {
      notes.push('No front view — using the back view for both sides.');
      return { views: [mirrorView(back, 'front', false), back], notes };
    }
    if (!back) {
      const mode = settings.output.backView === 'same' ? 'same' : 'mirror';
      back = mirrorView(front!, 'back', mode === 'mirror');
      notes.push(mode === 'mirror' ? 'Back view is a mirrored copy of the front view.' : 'Back view reuses the front view unchanged.');
    }
    return { views: [front!, back], notes };
  }

  // ---- Stage 5: rig ---------------------------------------------------------------------------
  /** Rig, sprites and garments (garment sprite roots are `Wardrobe/<id>`; previews remap them). */
  /** One garment view: place its drawings, cut them along the body's parts, split the zones. */
  private buildGarmentView(settings: ImportSettings, gk: string, vt: IslandLayerTag[], bv: BuiltView, fits: Record<string, GarmentFit>, out?: { zones?: ZoneMap }): BuiltGarmentView {
    const layout = this.layout(settings);
    const bg = this.background(settings);
    const first = vt[0]!;
    const map = boneMap(bv, this.source.width, this.source.height);
    const placed = vt.flatMap((t) => {
      const isl = layout.islands.find((i) => i.id === t.islandId);
      if (!isl) return [];
      const fit = fits[String(t.islandId)] ?? { dx: 0, dy: 0, scale: 1 };
      const pl = placeIsland(islandImage(layout, bg.cutout, isl), fit);
      return [{ islandId: t.islandId, image: pl.image, origin: pl.origin, ...(t.side ? { side: t.side } : {}) }];
    });
    const bands: BandSettings = settings.layers?.bands?.[`${gk}:${bv.view}`] ?? defaultBands(first.slot, first.style, bv.view, map, placedBounds(placed));
    const parents = new Map<string, string>();
    const hasTorso = bv.parts.some((p) => p.role === 'torso');
    for (const p of bv.parts) {
      if (p.spec.parent) parents.set(p.role, p.spec.parent);
      // legs hang from the body root in the rig, but at the hip they meet the torso: their pieces
      // overlap the torso's (trousers stay closed at the hip when a thigh swings up)
      else if (hasTorso && (p.spec.kind === 'leg' || p.spec.kind === 'extra_leg')) parents.set(p.role, 'torso');
    }
    const pieces = cutGarment(first.slot, first.style, placed, map, bands, parents, out);
    // the garment replaces the body parts it covers (takes over their hidden extensions)
    const cover = (settings.layers?.replace?.[gk] ?? true) ? coverBase(pieces, map, first.slot) : [];
    // gloves close over a held item too: the part of a hand piece inside the hand's finger region
    for (const hand of ['hand_l', 'hand_r'] as const) {
      const region = bv.fingers?.[hand];
      const bone = bv.handParents[hand];
      if (!region || !bone) continue;
      for (const pc of [...pieces]) {
        if (pc.bone !== bone || pc.own || pc.band === 'behind' || pc.band === 'under') continue;
        const sprite = maskByPolygon(pc.sprite, pc.origin, region);
        if (sprite) pieces.push({ ...pc, sprite, overItem: true });
      }
    }
    return {
      view: bv.view,
      islands: vt.map((t) => t.islandId),
      pieces,
      ...(cover.length ? { cover } : {}),
      ...(bands.mode === 'split' && bands.line !== undefined ? { splitLine: bands.line } : {}),
    };
  }

  /** Zone map of one garment in one view (for the zone painting overlay), or null. */
  public garmentZones(settings: ImportSettings, gk: string, view: ViewName): ZoneMap | null {
    const tags = this.layerTags(settings).filter((t) => t.view === view && garmentKeyOf(t) === gk);
    const bv = this.views(settings).views.find((v) => v.view === view);
    if (!tags.length || !bv || bv.mirroredFrom) return null;
    const out: { zones?: ZoneMap } = {};
    this.buildGarmentView(settings, gk, tags, bv, this.garmentFits(settings), out);
    return out.zones ?? null;
  }

  public rig(settings: ImportSettings): RigBuildResult & { notes: string[] } {
    const { views, notes } = this.views(settings);
    const layered = this.isLayered(settings);
    const g = layered ? this.garments(settings) : { garments: [], notes: [] };
    const k = key([this.viewMemo.get('front')?.key, this.viewMemo.get('back')?.key, settings.output, settings.fill.jointOverlap, settings.fill.softJoints ?? 1, layered, this.garmentMemo?.key ?? null]);
    if (this.rigMemo?.key !== k) {
      this.rigMemo = {
        key: k,
        result: buildRig(views, settings.output, settings.fill, {
          composition: layered ? 'layered' : 'single_image',
          garments: g.garments,
        }),
      };
    }
    const result = this.rigMemo.result;
    const puppet = applyMeta(
      { ...result.puppet, category: layered ? 'hero' : (settings.meta?.category ?? 'npc') },
      settings.meta
    );
    return { ...result, puppet, rig: puppet.rig ?? result.rig, notes: [...notes, ...g.notes] };
  }
}
