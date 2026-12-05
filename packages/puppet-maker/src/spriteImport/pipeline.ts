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
  cut: CutResult | null;
  parts: PartSpec[];
  warnings: string[];
}

/** Parts of the humanoid body (built-in parts and limb segments). */
const BUILTIN_SEAMS_CHILDREN = new Set<string>([
  ...Object.values(BUILTIN_SEAMS).flatMap((s) => [s.parent, s.child]),
  ...Object.keys(SEGMENT_PARTS),
]);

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

  public assignments(settings: ImportSettings): IslandAssignment[] {
    const layout = this.layout(settings);
    if (!settings.assignments) return layout.assignments;
    // keep user choices for islands that still exist; auto for new ones
    const ids = new Set(layout.islands.map((i) => i.id));
    const user = settings.assignments.filter((a) => ids.has(a.islandId));
    const covered = new Set(user.map((a) => a.islandId));
    return [...user, ...layout.assignments.filter((a) => !covered.has(a.islandId))];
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
    const k = key([this.bgMemo?.key, figure, vs, po, plan]);
    const memo = this.cutMemo.get(view);
    if (memo?.key === k) return memo.state;

    const bg = this.background(settings);
    const layout = this.layout(settings);
    const paint = vs.paint ?? [];
    const referenced = [...figure.separate.map((s) => s.role), ...paint.map((p) => p.role)];
    let state: ViewCutState;
    if (figure.figureIslandId == null || !figure.figureBounds) {
      const parts = resolveParts(po, [], referenced, plan);
      state = { figure, proposal: null, seams: [], cut: null, parts, warnings: [] };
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

      let seams: Seam[];
      if (vs.seams) {
        seams = normalizeSeams(vs.seams);
      } else if (!humanoid) {
        // no humanoid guessing: the body is one piece until limbs are cut / lassoed
        seams = [];
      } else {
        // Two passes: primary cut, then joint cuts across the found limbs.
        const primary = normalizeSeams(proposal.seams);
        const pParts = resolveParts(po, primary.map((s) => s.id), referenced, plan);
        const first = cutFigure({ ...proposalInput, roles: rolesFor(primary, pParts) }, primary, proposal.landmarks.centerX);
        const joints = proposeJointSeams(proposalInput, first, { ...DEFAULT_JOINT_CUTS, ...(vs.jointCuts ?? {}) });
        seams = normalizeSeams([...proposal.seams, ...joints]);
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
      state = { figure, proposal, seams, cut, parts, warnings: [...(humanoid ? proposal.notes : []), ...cut.warnings] };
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
    const k = key([this.cutMemo.get(view)?.key, settings.fill, settings.rig[view] ?? {}]);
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
  public rig(settings: ImportSettings): RigBuildResult & { notes: string[] } {
    const { views, notes } = this.views(settings);
    const k = key([this.viewMemo.get('front')?.key, this.viewMemo.get('back')?.key, settings.output, settings.fill.jointOverlap]);
    if (this.rigMemo?.key !== k) {
      this.rigMemo = { key: k, result: buildRig(views, settings.output, settings.fill) };
    }
    return { ...this.rigMemo.result, notes };
  }
}
