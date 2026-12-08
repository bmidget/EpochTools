import type { PuppetRigNodeData } from '../../../../shared/src/schemas.ts';

/**
 * Held items (docs/puppets/animation-clips.md#held-items) — pure, DOM-free, shared by the studio and
 * the tests.
 *
 * **Grip frame.** Every hand has a grip node (`hand_l` / `hand_r`): the point the item's `grip`
 * lands on, and a rest **hand axis** (`grip.axis`, rig degrees, 0 = +x, 90 = up: the direction
 * from the wrist through the knuckles). A clip's `item` angle (with `clip.itemFrame: "hand"`) is
 * measured from that axis like one more joint after the wrist: 0 = the item continues the hand (a
 * blade pointing on past the knuckles), +90 = at a right angle, tipped forward (a sword held in a
 * fist), + = forward like every other arm angle. Because the axis belongs to the rig, the same
 * clip holds a sword the same way on an A-posed hero and on a puppet with hands hanging straight.
 *
 * Legacy clips (no `itemFrame`) keep the old rule: the item sprite turns with the hand from
 * upright, `item` + = clockwise when facing right. `legacyItemToHand` converts (exact for hands
 * hanging straight down, the pose the legacy values were authored on).
 *
 * **Item art.** Items are drawn pointing up from their grip (`held.views[view].grip`, sprite px);
 * `held.axis` (default 90 = up) says which way the item's main axis (blade, shaft, body) points in
 * the sprite, `held.angle` adds a fixed angle (an item that is naturally held tilted).
 *
 * **Layer.** `grip` (default): drawn between the palm and the fingers — a `fingers_*` overlay cut
 * from the hand (and glove) is drawn over the handle, so the fist closes around it. `over`: over
 * the whole hand (a shield seen from the front). `under`: under the hand (a shield seen from
 * behind, the arm through its straps).
 */

export const GRIP_TYPES = ['one_hand_blade', 'tool', 'device', 'shield'] as const;
export type GripType = (typeof GRIP_TYPES)[number];

/** How campaign items' `held.hold` maps to grip types when an item names no grip itself. */
export const HOLD_TO_GRIP: Record<string, GripType> = { thrust: 'one_hand_blade', hang: 'tool', raise: 'device', brace: 'shield' };

export const GRIP_LABEL: Record<GripType, string> = {
  one_hand_blade: 'One-handed blade (sword, knife)',
  tool: 'Tool held by a handle (bellows)',
  device: 'Device held up by a handle (clockwork spinner)',
  shield: 'Shield on the forearm (off-hand)',
};

export type ItemLayer = 'grip' | 'over' | 'under';
export type HandPose = 'auto' | 'grip' | 'open';

export interface HeldViewDef {
  sprite: string;
  grip?: [number, number];
  axis?: number;
  layer?: ItemLayer;
}

export interface HeldDef {
  height?: number;
  hold?: string;
  grip?: string;
  axis?: number;
  angle?: number;
  layer?: ItemLayer;
  views?: Record<string, HeldViewDef>;
}

export interface HeldItemLike {
  id: string;
  grip?: string;
  held?: HeldDef | null;
}

/** Grip type of an item: its own `grip`, `held.grip`, else from `held.hold`. */
export function gripTypeOf(item: HeldItemLike | null | undefined): string | null {
  if (!item) return null;
  return item.grip ?? item.held?.grip ?? (item.held?.hold ? (HOLD_TO_GRIP[item.held.hold] ?? null) : null);
}

/** Does an item satisfy a clip requirement (`any` or a grip type)? */
export function itemFits(item: HeldItemLike | null | undefined, requirement: string | undefined): boolean {
  if (!requirement) return true;
  if (!item) return false;
  return requirement === 'any' || gripTypeOf(item) === requirement;
}

/** The item's art for a view (falls back to the front), with defaults filled in. */
export function heldViewOf(item: HeldItemLike, view: string): Required<Pick<HeldViewDef, 'axis' | 'layer'>> & HeldViewDef & { angle: number; height: number } {
  const h = item.held ?? {};
  const v = h.views?.[view] ?? h.views?.['front'] ?? { sprite: `Items/${item.id}/${view}` };
  return {
    ...v,
    axis: v.axis ?? h.axis ?? 90,
    layer: v.layer ?? h.layer ?? 'grip',
    angle: h.angle ?? 0,
    height: h.height ?? 0.7,
  };
}

const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/**
 * Rest hand axis of a side (rig degrees, y up): the grip node's `grip.axis`, else the axis of the
 * bone it hangs from (wrist → knuckles for a palm; elbow → hand for a forearm), else straight down.
 */
export function gripAxisOf(nodes: PuppetRigNodeData[], side: 'l' | 'r'): number {
  const grip = nodes.find((n) => n.id === `hand_${side}`) as (PuppetRigNodeData & { grip?: { axis?: number } }) | undefined;
  if (grip?.grip && typeof grip.grip.axis === 'number') return grip.grip.axis;
  const parent = grip?.parent ? nodes.find((n) => n.id === grip.parent) : null;
  if (parent && typeof parent.axis === 'number') {
    // rigs cut before grips had axes can carry a hand bone measured to its underlap (pointing back
    // up the arm): trust the forearm when the hand disagrees with it by more than a bent wrist can
    const forearm = parent.parent ? nodes.find((n) => n.id === parent.parent) : null;
    if (forearm && typeof forearm.axis === 'number' && (forearm.motion as { chain?: string } | undefined)?.chain === 'arm') {
      let d = Math.abs(parent.axis - forearm.axis) % 360;
      if (d > 180) d = 360 - d;
      if (d > 75) return forearm.axis;
    }
    return parent.axis;
  }
  return -90;
}

export interface ItemPlacementInput {
  /** World rotation of the hand this frame (canvas degrees, + = clockwise; 0 at rest). */
  handRotDeg: number;
  /** Rest hand axis (rig degrees, y up). */
  gripAxis: number;
  /** Item's main axis in its sprite (rig degrees, y up; 90 = pointing up). */
  itemAxis: number;
  /** The clip's `item` angle (anatomical degrees, + = forward) plus the item's own `held.angle`. */
  itemDeg: number;
  /** Art facing (+1 = faces right). */
  facing: 1 | -1;
}

/**
 * Rotation to draw an item sprite with (canvas degrees, + = clockwise, applied about the grip), and
 * whether to mirror it (art facing left holds asymmetric items mirrored).
 */
export function itemSpriteRotation(p: ItemPlacementInput): { rotDeg: number; flipX: boolean } {
  const flipX = p.facing === -1;
  // direction the item's main axis should point this frame (rig degrees, y up)
  const dir = p.gripAxis - p.handRotDeg + p.itemDeg * p.facing;
  // a mirrored sprite's axis is reflected about the vertical
  const axis = flipX ? 180 - p.itemAxis : p.itemAxis;
  return { rotDeg: wrap(-(dir - axis)), flipX };
}

/** Direction the item's main axis points (rig degrees, y up) for a placement — for tests / handles. */
export function itemDirection(p: ItemPlacementInput): number {
  return wrap(p.gripAxis - p.handRotDeg + p.itemDeg * p.facing);
}

/**
 * Converts a legacy clip `item` angle (sprite upright at 0, + = clockwise when facing right) to the
 * hand frame (0 = along the hand, + = forward), for a hand hanging straight down at rest.
 */
export function legacyItemToHand(legacy: number): number {
  return Math.round((180 - legacy) * 100) / 100;
}

/** Validation of a held item profile (props.json `items`). */
export function validateHeldItem(item: HeldItemLike & { name?: string }): string[] {
  const errs: string[] = [];
  if (!item.id || !/^[a-z][a-z0-9_]*$/.test(item.id)) errs.push(`item id "${item.id}" must be lowercase letters, digits and _`);
  const h = item.held;
  if (!h) return [...errs, `${item.id}: held is required`];
  if (!(typeof h.height === 'number' && h.height > 0.05 && h.height < 4)) errs.push(`${item.id}: held.height must be 0.05..4 (metres)`);
  for (const [v, d] of Object.entries(h.views ?? {})) {
    if (v !== 'front' && v !== 'back') errs.push(`${item.id}: unknown view "${v}"`);
    if (!d?.sprite) errs.push(`${item.id}/${v}: sprite is required`);
    if (d?.grip && !(Array.isArray(d.grip) && d.grip.length === 2 && d.grip.every((x) => Number.isFinite(x)))) errs.push(`${item.id}/${v}: grip must be [x, y]`);
    if (d?.layer && !['grip', 'over', 'under'].includes(d.layer)) errs.push(`${item.id}/${v}: unknown layer "${d.layer}"`);
  }
  if (h.layer && !['grip', 'over', 'under'].includes(h.layer)) errs.push(`${item.id}: unknown layer "${h.layer}"`);
  const g = gripTypeOf(item);
  if (g && !(GRIP_TYPES as readonly string[]).includes(g)) errs.push(`${item.id}: unknown grip type "${g}"`);
  return errs;
}
