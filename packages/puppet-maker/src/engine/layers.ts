import type {
  GarmentBoneMetrics,
  GarmentDefinition,
  GarmentPieceData,
  LayerBand,
  LayerSlot,
  PuppetCategory,
  PuppetDefinition,
  PuppetOutfit,
  PuppetRigNodeData,
} from '../../../../shared/src/schemas.ts';

/**
 * Clothing layers & outfits — pure, DOM-free, shared by Node (tests, import pipeline) and the
 * browser (served type-stripped at /src/engine/layers.ts).
 *
 * Model (docs/puppets/layers-and-outfits.md):
 *  - A `layered` puppet's rig is a bare **base body** cut into standard bones.
 *  - A **garment** (wardrobe item) is a set of pieces per view; each piece rides on one bone.
 *  - At draw time each piece becomes a **clone node** of its bone (same parent, rest position,
 *    motion and joints) carrying the garment sprite, so it moves exactly like the bone with no
 *    special cases in the animation code.
 *  - Draw order: band (behind → body → front); inside the body band parts are grouped by *limb
 *    chain* (arm = arm + forearm + hand, leg = leg + shin + foot; every other bone is its own group).
 *    In a group the slots stack bottom-to-top (`under` pieces, base, pants, shoes, shirt, jacket,
 *    gloves, hair, hat), each slot in bone order — so a parent bone's bare art never covers the
 *    clothes of its child bone.
 *  - Garments drawn for another body are resized per bone from the metrics they were cut with.
 */

export interface LayerSlotInfo {
  id: LayerSlot;
  label: string;
  /** Bones a garment of this slot may cover (first = where stray pixels go). */
  bones: string[];
  /** Default band per view. */
  band: { front: LayerBand; back: LayerBand };
}

/** Slot stack, bottom (drawn first on a bone) to top. */
export const LAYER_SLOTS: LayerSlotInfo[] = [
  { id: 'base', label: 'Base body', bones: [], band: { front: 'body', back: 'body' } },
  { id: 'pants', label: 'Pants', bones: ['torso', 'leg_l', 'leg_r', 'shin_l', 'shin_r'], band: { front: 'body', back: 'body' } },
  { id: 'shoes', label: 'Shoes / boots', bones: ['foot_l', 'foot_r', 'shin_l', 'shin_r'], band: { front: 'body', back: 'body' } },
  { id: 'shirt', label: 'Shirt', bones: ['torso', 'arm_l', 'arm_r', 'forearm_l', 'forearm_r'], band: { front: 'body', back: 'body' } },
  { id: 'jacket', label: 'Jacket / cloak', bones: ['torso', 'arm_l', 'arm_r', 'forearm_l', 'forearm_r'], band: { front: 'body', back: 'body' } },
  { id: 'gloves', label: 'Gloves / bracers', bones: ['palm_l', 'palm_r', 'forearm_l', 'forearm_r'], band: { front: 'body', back: 'body' } },
  { id: 'hair', label: 'Hair', bones: ['head'], band: { front: 'body', back: 'body' } },
  { id: 'hat', label: 'Hat', bones: ['head'], band: { front: 'body', back: 'body' } },
];

export const GARMENT_SLOTS: Array<Exclude<LayerSlot, 'base'>> = ['pants', 'shoes', 'shirt', 'jacket', 'gloves', 'hair', 'hat'];

/** Band rank for sorting: `under` and `body` share the body band (`under` sits below the part's base). */
export const BAND_RANK: Record<LayerBand, number> = { behind: 0, under: 1, body: 1, front: 2 };

/** Body types the tools offer (any other tag is allowed). */
export const BODY_TYPES = ['slim', 'curvy', 'stout'];

/** Neutral mid-tone matte color for Hero base bodysuits (separates cleanly from #FFFFFF). */
export const HERO_BODYSUIT_COLOR = '#808080';

/**
 * Core articulated bones a layered base body is expected to have for garment cutting.
 * Limbs must be segmented (elbow, knee, ankle cuts) so garments can ride each segment;
 * hands (palm_*) are optional.
 */
export const STANDARD_BONES = [
  'torso', 'head', 'arm_l', 'arm_r', 'forearm_l', 'forearm_r', 'leg_l', 'leg_r', 'shin_l', 'shin_r', 'foot_l', 'foot_r',
];

/** Full Hero bone set including the separate `neck` bone between `torso` and `head`. */
export const HERO_BONES = [
  'torso', 'neck', 'head', 'arm_l', 'arm_r', 'forearm_l', 'forearm_r', 'leg_l', 'leg_r', 'shin_l', 'shin_r', 'foot_l', 'foot_r',
];

/** Where a piece goes when its bone is missing on a body: the next bone up the chain. */
export const BONE_FALLBACK: Record<string, string> = {
  palm_l: 'forearm_l',
  palm_r: 'forearm_r',
  forearm_l: 'arm_l',
  forearm_r: 'arm_r',
  foot_l: 'shin_l',
  foot_r: 'shin_r',
  shin_l: 'leg_l',
  shin_r: 'leg_r',
};

/**
 * Rank of a slot in a puppet's own layer order (bottom → top, `puppet.layerOrder[view]`), else its
 * default place in the stack. Slots missing from a custom order keep their default index.
 */
export function slotRankIn(order: readonly string[] | undefined | null, slot: LayerSlot | undefined): number {
  if (order && slot) {
    const k = order.indexOf(slot);
    if (k >= 0) return k;
  }
  return slotIndex(slot);
}

/** A full layer order (bottom → top) with every slot, starting from a (partial) custom one. */
export function normalizeLayerOrder(order: readonly string[] | undefined | null): LayerSlot[] {
  const all = LAYER_SLOTS.map((s) => s.id);
  const seen = new Set<string>();
  const out: LayerSlot[] = [];
  for (const s of order ?? []) {
    if (all.includes(s as LayerSlot) && !seen.has(s)) {
      out.push(s as LayerSlot);
      seen.add(s);
    }
  }
  // missing slots go in at their default position relative to the ones around them
  for (const s of all) {
    if (seen.has(s)) continue;
    const idx = all.indexOf(s);
    const before = out.findIndex((o) => all.indexOf(o) > idx);
    out.splice(before < 0 ? out.length : before, 0, s);
    seen.add(s);
  }
  return out;
}

export function slotIndex(slot: LayerSlot | undefined): number {
  const i = LAYER_SLOTS.findIndex((s) => s.id === (slot ?? 'base'));
  return i < 0 ? 0 : i;
}

export function slotInfo(slot: LayerSlot): LayerSlotInfo {
  return LAYER_SLOTS.find((s) => s.id === slot) ?? LAYER_SLOTS[0]!;
}

/** Legacy puppets (no `composition`) are single images: everything is baked into the body. */
export function compositionOf(puppet: Pick<PuppetDefinition, 'composition'> | null | undefined): 'layered' | 'single_image' {
  return puppet?.composition === 'layered' ? 'layered' : 'single_image';
}

/** Category of a puppet (`hero`, `npc`, or `monster`). Layered puppets default to `hero`; others default to `npc`. */
export function categoryOf(puppet: Pick<PuppetDefinition, 'category' | 'composition'> | null | undefined): PuppetCategory {
  if (puppet?.category === 'hero' || puppet?.category === 'npc' || puppet?.category === 'monster') {
    return puppet.category;
  }
  return compositionOf(puppet) === 'layered' ? 'hero' : 'npc';
}

/** True when the game may draw wardrobe garments on this puppet. */
export function acceptsOutfits(puppet: Pick<PuppetDefinition, 'composition'> | null | undefined): boolean {
  return compositionOf(puppet) === 'layered';
}

export interface ResolvedOutfit {
  garments: GarmentDefinition[];
  /** Per slot: the garment id used (or null). */
  bySlot: Partial<Record<LayerSlot, string | null>>;
  issues: string[];
}

/**
 * Picks the garment for each slot: the outfit names a garment family (or id); the variant drawn
 * for the puppet's body type wins, then the exact id, then any variant of the family.
 */
export function resolveOutfit(
  puppet: Pick<PuppetDefinition, 'composition' | 'outfit' | 'bodyType' | 'id'>,
  wardrobe: GarmentDefinition[],
  override?: PuppetOutfit | null
): ResolvedOutfit {
  const issues: string[] = [];
  const bySlot: ResolvedOutfit['bySlot'] = {};
  const outfit: PuppetOutfit = { ...(puppet.outfit ?? {}), ...(override ?? {}) };
  const wanted = GARMENT_SLOTS.filter((s) => outfit[s]);
  if (!acceptsOutfits(puppet)) {
    if (wanted.length) issues.push(`${puppet.id} is a single_image puppet: outfits cannot be drawn on it.`);
    return { garments: [], bySlot, issues };
  }
  const garments: GarmentDefinition[] = [];
  for (const slot of GARMENT_SLOTS) {
    const key = outfit[slot];
    if (!key) {
      bySlot[slot] = null;
      continue;
    }
    const family = wardrobe.filter((g) => (g.family ?? g.id) === key || g.id === key);
    const exact = wardrobe.find((g) => g.id === key);
    const fam = exact ? wardrobe.filter((g) => (g.family ?? g.id) === (exact.family ?? exact.id)) : family;
    const pick =
      fam.find((g) => puppet.bodyType && g.bodyType === puppet.bodyType) ??
      exact ??
      fam.find((g) => !g.bodyType) ??
      fam[0];
    if (!pick) {
      issues.push(`No garment "${key}" in the wardrobe (slot ${slot}).`);
      bySlot[slot] = null;
      continue;
    }
    if (pick.slot !== slot) issues.push(`Garment ${pick.id} is a ${pick.slot}, worn in the ${slot} slot.`);
    bySlot[slot] = pick.id;
    garments.push(pick);
  }
  return { garments, bySlot, issues };
}

/** A rig node with the extra fields the renderer reads for garment clones. */
export interface LayerNode extends PuppetRigNodeData {
  /** Sprite path relative to the sprite root (garments live outside the puppet's spriteRoot). */
  spritePath?: string;
  band?: LayerBand;
  slotRank?: number;
  /** Bone the clone rides on (garment nodes). */
  bone?: string;
  garment?: string;
  /** 2×2 fit matrix [a, b, c, d] applied in sprite space around the pivot (canvas convention). */
  fit?: [number, number, number, number];
  /** Pivot of the bone's own sprite (for shifting internal joints onto the garment sprite). */
  bonePivot?: { pivotX: number; pivotY: number };
  /** Stiff garment piece: no soft-joint bending. */
  stiff?: boolean;
  /**
   * Base part covered whole by a worn garment (its piece `replaces` it): kept in the rig (hierarchy,
   * feet on the ground, internal joints) but not drawn. The value is the garment id.
   */
  replacedBy?: string;
}

/** Measured (or estimated) rest metrics of a bone node. */
export function boneMetrics(node: PuppetRigNodeData): GarmentBoneMetrics | null {
  if (!node.length || node.axis == null) return null;
  return { length: node.length, width: node.width ?? 0, axis: node.axis };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Matrix that resizes a piece cut on a reference bone to a target bone: stretch along the bone
 * axis by the length ratio, across it by the width ratio, and turn it by the difference of rest
 * axes (limbs only). Returned in canvas sprite space (y down), to apply around the pivot.
 * Identity when metrics are missing or equal.
 */
export function fitMatrix(ref: GarmentBoneMetrics | undefined | null, target: GarmentBoneMetrics | null): [number, number, number, number] {
  if (!ref || !target || !ref.length || !target.length) return [1, 0, 0, 1];
  const along = clamp(target.length / ref.length, 0.5, 2);
  const across = ref.width > 0 && target.width > 0 ? clamp(target.width / ref.width, 0.5, 2) : along;
  let turn = target.axis - ref.axis;
  while (turn > 180) turn -= 360;
  while (turn < -180) turn += 360;
  turn = clamp(turn, -35, 35);
  if (Math.abs(along - 1) < 1e-3 && Math.abs(across - 1) < 1e-3 && Math.abs(turn) < 0.05) return [1, 0, 0, 1];
  // canvas angle of the reference axis (y down flips the sign)
  const a = (-ref.axis * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  // S = R(a) · diag(along, across) · R(-a)
  const m00 = c * c * along + s * s * across;
  const m01 = c * s * (along - across);
  const m11 = s * s * along + c * c * across;
  // then turn: canvas rotation by -turn (math → canvas)
  const t = (-turn * Math.PI) / 180;
  const tc = Math.cos(t);
  const ts = Math.sin(t);
  const r00 = tc * m00 - ts * m01;
  const r01 = tc * m01 - ts * m11;
  const r10 = ts * m00 + tc * m01;
  const r11 = ts * m01 + tc * m11;
  const k = (v: number) => Math.round(v * 10000) / 10000;
  // canvas setTransform order: a = m[0][0], b = m[1][0], c = m[0][1], d = m[1][1]
  return [k(r00), k(r10), k(r01), k(r11)];
}

/** Applies a fit matrix ([a,b,c,d] canvas convention) to an offset given in rig px (y up). */
export function applyFitToOffset(fit: [number, number, number, number] | undefined, x: number, y: number): [number, number] {
  if (!fit) return [x, y];
  const [a, b, c, d] = fit;
  // rig (y up) → canvas (y down), transform, back
  const cx = a * x + c * -y;
  const cy = b * x + d * -y;
  return [cx, -cy];
}

/** Finds the bone a piece should ride on this body (its own bone, else the next one up the chain). */
export function resolveBone(bone: string, byId: Map<string, PuppetRigNodeData>): PuppetRigNodeData | null {
  let id: string | undefined = bone;
  for (let guard = 0; id && guard < 4; guard++) {
    const n = byId.get(id);
    if (n && n.sprite) return n;
    id = BONE_FALLBACK[id];
  }
  return null;
}

export interface OutfitNodeOptions {
  /** Slots not to draw (layer visibility toggles); `base` hides the body. */
  hidden?: Iterable<LayerSlot | string>;
  /** Skip fitting (pieces drawn 1:1, e.g. on the body they were cut on). */
  noFit?: boolean;
  /** The puppet's layer order for this view (bottom → top), `puppet.layerOrder[view]`. */
  order?: readonly string[] | null;
}

/**
 * Base nodes of a view plus one clone node per garment piece, in draw order.
 * Base nodes keep their data (tagged `layer: 'base'`); clone ids are `<garment>:<bone>:<n>`.
 */
export function composeViewNodes(
  baseNodes: PuppetRigNodeData[],
  garments: GarmentDefinition[],
  view: 'front' | 'back',
  opts: OutfitNodeOptions = {}
): { nodes: LayerNode[]; issues: string[] } {
  const hidden = new Set<string>(opts.hidden ?? []);
  const issues: string[] = [];
  const byId = new Map<string, PuppetRigNodeData>();
  for (const n of baseNodes) byId.set(n.id, n);
  const out: LayerNode[] = [];
  /** Base bone → garment replacing it (a worn garment piece marked `replaces`). */
  const replaced = new Map<string, string>();
  for (const n of baseNodes) {
    const layer = n.layer ?? 'base';
    if (hidden.has(layer) && n.sprite) {
      // keep the node for the hierarchy (children hang from it) but drop its sprite
      const { sprite: _s, ...rest } = n;
      out.push({ ...rest, layer, band: 'body', slotRank: slotRankIn(opts.order, layer) });
      continue;
    }
    out.push({ ...n, layer, band: 'body', slotRank: slotRankIn(opts.order, layer) });
  }
  for (const g of garments) {
    if (hidden.has(g.slot)) continue;
    const pieces = g.views[view]?.pieces ?? [];
    pieces.forEach((piece: GarmentPieceData, i: number) => {
      const bone = resolveBone(piece.bone, byId);
      if (!bone) {
        issues.push(`${g.id}: no bone "${piece.bone}" on this body (${view}).`);
        return;
      }
      const target = boneMetrics(bone);
      const fit = opts.noFit ? ([1, 0, 0, 1] as [number, number, number, number]) : fitMatrix(piece.ref, target);
      const identity = fit[0] === 1 && fit[1] === 0 && fit[2] === 0 && fit[3] === 1;
      const node: LayerNode = {
        id: `${g.id}:${piece.bone}:${i}`,
        role: bone.role,
        kind: bone.kind,
        label: `${g.name} · ${bone.label ?? bone.id}`,
        parent: bone.parent,
        x: bone.x,
        y: bone.y,
        sprite: piece.sprite,
        spritePath: `${g.spriteRoot}/${piece.sprite}`,
        pivotX: piece.pivotX,
        pivotY: piece.pivotY,
        order: (bone.order ?? 0) + (piece.orderBias ?? 0),
        layer: g.slot,
        band: piece.band,
        slotRank: slotRankIn(opts.order, g.slot),
        bone: bone.id,
        garment: g.id,
        bonePivot: { pivotX: bone.pivotX ?? 0.5, pivotY: bone.pivotY ?? 0.5 },
      };
      if (g.stiff) node.stiff = true;
      if (piece.replaces && bone.id === piece.bone && !replaced.has(bone.id)) replaced.set(bone.id, g.id);
      if (piece.overItem) node.overItem = bone.side ?? (bone.id.endsWith('_l') ? 'l' : 'r');
      if (bone.motion) node.motion = bone.motion;
      if (bone.side) node.side = bone.side;
      if (bone.joints) node.joints = bone.joints;
      if (bone.jointOverlap) node.jointOverlap = bone.jointOverlap;
      if (!identity) node.fit = fit;
      if (piece.at || piece.motion) {
        // own pivot (a cloak panel on a spring): hang it from the bone at the fitted offset
        const [ax, ay] = applyFitToOffset(identity ? undefined : fit, piece.at?.[0] ?? 0, piece.at?.[1] ?? 0);
        node.parent = bone.id;
        node.x = bone.x + ax;
        node.y = bone.y + ay;
        delete node.joints;
        delete node.jointOverlap;
        if (piece.motion) node.motion = piece.motion;
        else delete node.motion;
      }
      out.push(node);
    });
  }
  // garments in use replace the bare parts they cover whole (and a bare hand's finger overlay)
  if (replaced.size) {
    for (const n of out) {
      if ((n as LayerNode).garment || !n.sprite) continue;
      const by = replaced.get(n.id) ?? (n.overItem && (n as LayerNode).bone ? replaced.get((n as LayerNode).bone!) : undefined);
      if (by) (n as LayerNode).replacedBy = by;
    }
  }
  return { nodes: sortForDraw(out), issues };
}

/** Draw group of a node: its limb chain (`arm:l`, `leg:r` …) or its own bone. */
export function drawGroupOf(node: PuppetRigNodeData, byId?: Map<string, PuppetRigNodeData>): string {
  const boneId = (node as LayerNode).bone;
  const bone = boneId && byId ? (byId.get(boneId) ?? node) : node;
  const m = bone.motion as { type?: string; chain?: string; side?: string } | undefined;
  if (m?.type === 'limb' && m.chain && m.side) return `${m.chain}:${m.side}`;
  return boneId ?? node.id;
}

/** Screen depth of a limb (docs/puppets/animation-clips.md#limb-depth). */
export type LimbScreenDepth = 'rig' | 'front' | 'face' | 'back';

export interface DrawDepthOptions {
  /** Per clip limb (`arm_l`, `leg_r` …): where its chain is drawn this frame. */
  depth?: Partial<Record<string, LimbScreenDepth>>;
  /**
   * First segment of a chain that moves with the depth (default: arms 1 — forearm & hand come in
   * front while the shoulder stays tucked under the torso; legs 0 — the whole leg).
   */
  fromSegment?: Partial<Record<string, number>>;
}

/** Default first segment that follows a depth change, per chain. */
export const DEPTH_FROM_SEGMENT: Record<string, number> = { arm: 1, leg: 0 };

function segmentOf(node: PuppetRigNodeData, byId: Map<string, PuppetRigNodeData>): number {
  const boneId = (node as LayerNode).bone;
  const bone = boneId ? (byId.get(boneId) ?? node) : node;
  const m = bone.motion as { segment?: number } | undefined;
  return m?.segment ?? 0;
}

/**
 * The depth a node was moved to by `opts.depth` (`front` / `face` / `back`), or null when it keeps
 * its rig order. Renderers use it to slot props *between* the body and hands in front of it.
 */
export function movedDepthOf(node: PuppetRigNodeData, nodes: PuppetRigNodeData[], opts: DrawDepthOptions = {}): LimbScreenDepth | null {
  if (!opts.depth) return null;
  const byId = new Map<string, PuppetRigNodeData>();
  for (const n of nodes) if (!(n as LayerNode).garment) byId.set(n.id, n);
  const boneId = (node as LayerNode).bone;
  const bone = boneId ? (byId.get(boneId) ?? node) : node;
  const m = bone.motion as { type?: string; chain?: string; side?: string; segment?: number } | undefined;
  if (m?.type !== 'limb' || !m.chain || !m.side) return null;
  const limb = `${m.chain}_${m.side}`;
  const d = opts.depth[limb];
  if (!d || d === 'rig') return null;
  let from = opts.fromSegment?.[limb] ?? DEPTH_FROM_SEGMENT[m.chain] ?? 0;
  const hasLower = nodes.some((n) => {
    const b = (n as LayerNode).bone ? (byId.get((n as LayerNode).bone!) ?? n) : n;
    const bm = b.motion as { type?: string; chain?: string; side?: string; segment?: number } | undefined;
    return !!n.sprite && bm?.type === 'limb' && bm.chain === m.chain && bm.side === m.side && (bm.segment ?? 0) >= from;
  });
  if (!hasLower) from = 0;
  return (m.segment ?? 0) >= from ? d : null;
}

/**
 * Draw order (stable): band; inside the body band, limb-chain groups in the order of their front-most
 * base part, then slot (`under` = −1, base = 0 …), then bone order; behind / front: slot, then order.
 *
 * `opts.depth` moves limb chains for this frame: `front` = just over the torso group (under the
 * head), `face` = over everything, `back` = under everything; legs in `front` stay under the torso
 * (the hip stays tucked) but go over the other limbs. Only segments ≥ `fromSegment` move.
 */
export function sortForDraw<T extends LayerNode>(nodes: T[], opts: DrawDepthOptions = {}): T[] {
  const byId = new Map<string, PuppetRigNodeData>();
  for (const n of nodes) if (!n.garment) byId.set(n.id, n);
  const groupOrder = new Map<string, number>();
  const groupOf = new Map<T, string>();
  for (const n of nodes) {
    const g = drawGroupOf(n, byId);
    groupOf.set(n, g);
    if (!n.garment) groupOrder.set(g, Math.max(groupOrder.get(g) ?? -Infinity, n.order ?? 0));
  }
  const depth = opts.depth ?? {};
  if (Object.values(depth).some((d) => d && d !== 'rig')) {
    const base = [...groupOrder.values()];
    const lo = Math.min(...base);
    const hi = Math.max(...base);
    const torso = groupOrder.get('torso') ?? hi;
    const above = base.filter((o) => o > torso);
    const below = base.filter((o) => o < torso);
    const frontArm = above.length ? (torso + Math.min(...above)) / 2 : torso + 1;
    const frontLeg = below.length ? (torso + Math.max(...below)) / 2 : torso - 0.5;
    for (const [limb, d] of Object.entries(depth)) {
      if (!d || d === 'rig') continue;
      const [chain, side] = limb.split('_');
      const key = `${chain}:${side}`;
      const own = groupOrder.get(key);
      if (own === undefined) continue;
      let from = opts.fromSegment?.[limb] ?? DEPTH_FROM_SEGMENT[chain!] ?? 0;
      // a single-sprite limb (no lower segment) moves as a whole
      if (!nodes.some((n) => groupOf.get(n) === key && n.sprite && segmentOf(n, byId) >= from)) from = 0;
      const tie = own * 1e-4;
      const order = d === 'face' ? hi + 1 + tie : d === 'back' ? lo - 1 + tie : chain === 'leg' ? frontLeg + tie : frontArm + tie;
      const moved = `${key}:${d}`;
      groupOrder.set(moved, order);
      for (const n of nodes) if (groupOf.get(n) === key && segmentOf(n, byId) >= from) groupOf.set(n, moved);
    }
  }
  const rankOf = (n: T) => (n.band === 'under' ? -1 : (n.slotRank ?? 0));
  return nodes
    .map((n, i) => ({ n, i }))
    .sort((p, q) => {
      const a = p.n;
      const b = q.n;
      const band = BAND_RANK[a.band ?? 'body'] - BAND_RANK[b.band ?? 'body'];
      if (band) return band;
      const ab = a.band ?? 'body';
      if (ab === 'body' || ab === 'under') {
        const ga = groupOf.get(a)!;
        const gb = groupOf.get(b)!;
        if (ga !== gb) {
          const d = (groupOrder.get(ga) ?? a.order ?? 0) - (groupOrder.get(gb) ?? b.order ?? 0);
          if (d) return d;
          return ga < gb ? -1 : 1;
        }
        const s = rankOf(a) - rankOf(b);
        if (s) return s;
        const o = (a.order ?? 0) - (b.order ?? 0);
        if (o) return o;
      } else if (ab === 'behind') {
        // Behind-body band: honor explicit node order (including per-view orderBias) first so
        // e.g. Hair (behind) can sit behind or over Cloak (behind), then fall back to slotRank.
        const o = (a.order ?? 0) - (b.order ?? 0);
        if (o) return o;
        const s = (a.slotRank ?? 0) - (b.slotRank ?? 0);
        if (s) return s;
      } else {
        const s = (a.slotRank ?? 0) - (b.slotRank ?? 0);
        if (s) return s;
        const o = (a.order ?? 0) - (b.order ?? 0);
        if (o) return o;
      }
      return p.i - q.i;
    })
    .map((x) => x.n);
}

export function checkLayeredBase(nodes: PuppetRigNodeData[]): string[] {
  const ids = new Set(nodes.filter((n) => n.sprite).map((n) => n.id));
  const missing = STANDARD_BONES.filter((b) => !ids.has(b));
  return missing.length ? [`Layered bodies need the standard bones; missing: ${missing.join(', ')}.`] : [];
}

/** Validation of a garment definition (structure only). */
export function validateGarment(g: GarmentDefinition): string[] {
  const errs: string[] = [];
  if (!g.id || !/^[a-z][a-z0-9_]*$/.test(g.id)) errs.push(`garment id "${g.id}" must be lowercase letters, digits and _`);
  if (!GARMENT_SLOTS.includes(g.slot)) errs.push(`${g.id}: unknown slot "${g.slot}"`);
  if (!g.spriteRoot) errs.push(`${g.id}: spriteRoot is required`);
  const views = Object.entries(g.views ?? {});
  if (!views.length) errs.push(`${g.id}: needs at least one view`);
  for (const [v, data] of views) {
    if (v !== 'front' && v !== 'back') errs.push(`${g.id}: unknown view "${v}"`);
    for (const p of data?.pieces ?? []) {
      if (!p.bone || !p.sprite) errs.push(`${g.id}/${v}: every piece needs a bone and a sprite`);
      if (!(p.band in BAND_RANK)) errs.push(`${g.id}/${v}/${p.sprite}: unknown band "${p.band}"`);
    }
  }
  return errs;
}
