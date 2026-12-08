// Pose checks: extreme poses every puppet is looked at in (joints, soft bending, garments, held
// items). Shared by the live preview dock and scripts/render-puppet.ts. Each is a one-stop clip
// in the hand frame, so the same poses work on any rig.
const POSES = [
  ['arms_up', 'Arms up', { arm_r: [150, 20, 0], arm_l: [150, 20, 0] }],
  ['reach_fwd', 'Reach forward', { arm_r: [85, 10, 0], arm_l: [60, 60, 0], torso: 10 }],
  ['cross_chest', 'Arms across the chest', { arm_r: [60, 110, 0], arm_l: [60, 110, 0] }],
  ['elbows_back', 'Elbows back', { arm_r: [-40, 90, 0], arm_l: [-40, 90, 0] }],
  ['stride', 'Long stride', { leg_r: [45, 30, 0], leg_l: [-30, 20, 0], arm_r: [-25, 15, 0], arm_l: [25, 15, 0] }],
  ['crouch', 'Deep crouch', { leg_r: [60, 110, 0], leg_l: [55, 100, 0], torso: 30, arm_r: [40, 40, 0], arm_l: [30, 30, 0] }],
  ['kick', 'High kick', { leg_r: [80, 10, 10], leg_l: [0, 5, 0], torso: -8 }],
  ['lean_back', 'Lean back', { torso: -20, head: -15, arm_r: [20, 60, 0], arm_l: [10, 40, 0] }],
  ['hold_guard', 'Guard holding the item', { arm_r: [25, 80, 0], arm_l: [10, 25, 0], item: 60, offItem: 90 }],
];

export const STRESS_CLIPS = POSES.map(([id, name, pose]) => ({
  id,
  name,
  category: 'stress',
  loop: false,
  view: 'any',
  idle: 0,
  overlap: 0,
  itemFrame: 'hand',
  stops: [{ move: 0.2, hold: 0.3, pose }],
}));
