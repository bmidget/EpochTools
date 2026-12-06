/**
 * Hand reach targets ("put the hand on the chest lid") — pure, DOM-free, shared by Node and the
 * browser (docs/puppets/animation-clips.md#reach-targets).
 *
 * Clips are authored in anatomical angles so they play on any puppet, but a hand that must *touch*
 * something in the world (a door handle, a chest lid, an item on the floor) can't be expressed in
 * angles alone: a 5'4" character and a 6' character need different arm angles to reach the same
 * handle. A stop can therefore give an arm a **reach target** (a point in world units relative to an
 * anchor) with a weight; at run time the arm is bent with two-bone IK so the hand's grip point lands
 * on the target. Everything else in the pose (crouch, lean, head, the other arm) stays as authored.
 *
 * Coordinates: rig px, origin on the ground at the character's centre, y up (like rig nodes and
 * the renderer's world transforms). Angles returned are canvas degrees (+ = clockwise), i.e. the
 * convention of the renderer's limb rotations.
 */

export interface Vec2 {
  x: number;
  y: number;
}

/** Current world positions of one arm chain (from forward kinematics of the authored pose). */
export interface ArmChain {
  /** Shoulder pivot (upper arm's pivot). */
  shoulder: Vec2;
  /** Elbow pivot (forearm's pivot). */
  elbow: Vec2;
  /** Grip point of the hand (the `hand_*` grip node; items attach here). */
  grip: Vec2;
}

export interface ReachSolution {
  /** Extra rotation of the upper arm (canvas degrees). */
  dUpper: number;
  /** Extra rotation of the forearm relative to the upper arm (canvas degrees). */
  dMid: number;
  /** Whether the target was within reach (else the arm points straight at it). */
  reached: boolean;
}

const deg = (r: number) => (r * 180) / Math.PI;
const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/**
 * Two-bone IK on the current chain. `bendSign` +1 = the forearm turns counter-clockwise from the
 * upper arm (y-up maths), −1 = clockwise; 0 = keep the chain's current bend direction (default
 * `fallbackBend` when the arm is straight). Lengths come from the chain itself, so wrist angles and
 * rig scaling are respected.
 */
export function solveReach(chain: ArmChain, target: Vec2, fallbackBend: 1 | -1 = 1): ReachSolution {
  const { shoulder: S, elbow: E, grip: G } = chain;
  const l1 = Math.hypot(E.x - S.x, E.y - S.y);
  const l2 = Math.hypot(G.x - E.x, G.y - E.y);
  if (l1 < 1e-6 || l2 < 1e-6) return { dUpper: 0, dMid: 0, reached: false };
  const cross = (E.x - S.x) * (G.y - E.y) - (E.y - S.y) * (G.x - E.x);
  const sinBend = cross / (l1 * l2);
  const s = Math.abs(sinBend) > 0.05 ? Math.sign(sinBend) : fallbackBend;
  const dx = target.x - S.x;
  const dy = target.y - S.y;
  const dist = Math.hypot(dx, dy);
  const lo = Math.abs(l1 - l2) + 1e-3;
  const hi = l1 + l2 - 1e-3;
  const d = Math.max(lo, Math.min(hi, dist));
  const base = Math.atan2(dy, dx);
  const a = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
  const upper = base - s * a;
  const E2 = { x: S.x + l1 * Math.cos(upper), y: S.y + l1 * Math.sin(upper) };
  // with an unreachable target, aim the forearm along the line to it (fully extended)
  const fore = dist > hi ? base : Math.atan2(target.y - E2.y, target.x - E2.x);
  const phi1 = Math.atan2(E.y - S.y, E.x - S.x);
  const phi2 = Math.atan2(G.y - E.y, G.x - E.x);
  const d1 = wrap(deg(upper - phi1));
  const d2 = wrap(deg(fore - phi2) - d1);
  // y-up maths angle → canvas rotation (+ = clockwise)
  return { dUpper: -d1, dMid: -d2, reached: dist <= hi && dist >= lo };
}

/** Blends the hand's authored position toward the target by weight `w` (0 = authored, 1 = target). */
export function blendTarget(grip: Vec2, target: Vec2, w: number): Vec2 {
  const k = Math.max(0, Math.min(1, w));
  return { x: grip.x + (target.x - grip.x) * k, y: grip.y + (target.y - grip.y) * k };
}
