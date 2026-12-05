// Illustrated help for cutting a character into parts: a mannequin diagram,
// per-seam "do this / not this" examples and step-by-step click instructions.

// Mannequin shapes (viewBox 0 0 120 170). Screen-left limbs are the "_l" parts.
export const MANNEQUIN = {
  head: '<circle cx="60" cy="21" r="14"/>',
  neck: '<rect x="54" y="33" width="12" height="9"/>',
  torso: '<path d="M36 42 L84 42 L80 101 L40 101 Z"/>',
  arm_l: '<path d="M36 43 L28 45 L21 72 L32 75 L37 58 Z"/>',
  forearm_l: '<path d="M21 72 L32 75 L29 97 L18 96 Z"/>',
  palm_l: '<ellipse cx="23" cy="102" rx="6" ry="7"/>',
  arm_r: '<path d="M84 43 L92 45 L99 72 L88 75 L83 58 Z"/>',
  forearm_r: '<path d="M99 72 L88 75 L91 97 L102 96 Z"/>',
  palm_r: '<ellipse cx="97" cy="102" rx="6" ry="7"/>',
  leg_l: '<path d="M40 101 L59 101 L57 129 L43 129 Z"/>',
  shin_l: '<path d="M43 129 L57 129 L56 152 L45 152 Z"/>',
  foot_l: '<path d="M45 152 L56 152 L57 161 L36 161 L38 155 Z"/>',
  leg_r: '<path d="M61 101 L80 101 L77 129 L63 129 Z"/>',
  shin_r: '<path d="M63 129 L77 129 L75 152 L64 152 Z"/>',
  foot_r: '<path d="M64 152 L75 152 L84 155 L86 161 L63 161 Z"/>',
};

/** Which mannequin shapes end up in the child part of each seam. */
const CHILD_SHAPES = {
  neck: ['head'],
  shoulder_l: ['arm_l', 'forearm_l', 'palm_l'],
  shoulder_r: ['arm_r', 'forearm_r', 'palm_r'],
  elbow_l: ['forearm_l', 'palm_l'],
  elbow_r: ['forearm_r', 'palm_r'],
  wrist_l: ['palm_l'],
  wrist_r: ['palm_r'],
  hip_l: ['leg_l', 'shin_l', 'foot_l'],
  hip_r: ['leg_r', 'shin_r', 'foot_r'],
  crotch: ['leg_r', 'shin_r', 'foot_r'],
  knee_l: ['shin_l', 'foot_l'],
  knee_r: ['shin_r', 'foot_r'],
  ankle_l: ['foot_l'],
  ankle_r: ['foot_r'],
};

/** Correct seam placement on the mannequin: [point ①, point ②]. */
const GOOD = {
  neck: [[48, 37], [72, 37]],
  shoulder_l: [[37, 60], [30, 42]],
  shoulder_r: [[83, 60], [90, 42]],
  elbow_l: [[19, 72], [33, 76]],
  elbow_r: [[101, 72], [87, 76]],
  wrist_l: [[16, 96], [31, 98]],
  wrist_r: [[104, 96], [89, 98]],
  hip_l: [[38, 101], [60, 101]],
  hip_r: [[60, 101], [82, 101]],
  crotch: [[60, 101], [60, 112]],
  knee_l: [[41, 129], [59, 129]],
  knee_r: [[61, 129], [79, 129]],
  ankle_l: [[43, 152], [58, 152]],
  ankle_r: [[62, 152], [77, 152]],
};

/** A common mistake for each seam, with the reason. */
const BAD = {
  neck: { pts: [[44, 24], [76, 24]], why: 'Too high — it slices through the face, so the chin stays on the body.' },
  shoulder_l: { pts: [[48, 70], [44, 44]], why: 'Too far inside — part of the chest would swing with the arm.' },
  shoulder_r: { pts: [[72, 70], [76, 44]], why: 'Too far inside — part of the chest would swing with the arm.' },
  elbow_l: { pts: [[24, 60], [26, 90]], why: 'Along the arm instead of across it — it must cut through the limb.' },
  elbow_r: { pts: [[96, 60], [94, 90]], why: 'Along the arm instead of across it — it must cut through the limb.' },
  wrist_l: { pts: [[20, 84], [22, 108]], why: 'Along the hand — cut straight across the wrist.' },
  wrist_r: { pts: [[100, 84], [98, 108]], why: 'Along the hand — cut straight across the wrist.' },
  hip_l: { pts: [[40, 120], [60, 120]], why: 'Too low — the thighs would stay glued to the body.' },
  hip_r: { pts: [[60, 120], [80, 120]], why: 'Too low — the thighs would stay glued to the body.' },
  crotch: { pts: [[60, 60], [60, 112]], why: 'Too long — it would split the body in half.' },
  knee_l: { pts: [[50, 112], [50, 146]], why: 'Along the leg — a knee cut goes across the leg.' },
  knee_r: { pts: [[70, 112], [70, 146]], why: 'Along the leg — a knee cut goes across the leg.' },
  ankle_l: { pts: [[40, 140], [60, 160]], why: 'Through the foot — cut where the foot meets the shin.' },
  ankle_r: { pts: [[60, 160], [80, 140]], why: 'Through the foot — cut where the foot meets the shin.' },
};

/** Instructions per seam: what the two clicks are, what it does, and tips. */
export const SEAM_HELP = {
  neck: {
    title: 'Neck',
    result: 'Everything above the line becomes the Head; it tilts around the middle of the line.',
    clicks: ['Click the left edge of the neck, just under the chin (or beard).', 'Click the right edge of the neck.'],
    tip: 'Keep the whole face, chin and beard above the line. The line may run past the outline — ends snap to the edge.',
  },
  shoulder_l: {
    title: 'Shoulder (left side of the picture)',
    result: 'Everything outside the line becomes Arm L; the arm swings around the middle of this line.',
    clicks: ['Click the armpit — where the inner edge of the arm meets the body.', 'Click the top of the shoulder, on the outer edge.'],
    tip: 'Run the line diagonally from the armpit up to the top of the shoulder, so the arm keeps its shoulder cap.',
  },
  shoulder_r: {
    title: 'Shoulder (right side of the picture)',
    result: 'Everything outside the line becomes Arm R; the arm swings around the middle of this line.',
    clicks: ['Click the armpit — where the inner edge of the arm meets the body.', 'Click the top of the shoulder, on the outer edge.'],
    tip: 'Run the line diagonally from the armpit up to the top of the shoulder, so the arm keeps its shoulder cap.',
  },
  elbow_l: {
    title: 'Elbow L',
    result: 'Below the line becomes Forearm L, which bends at the middle of the line.',
    clicks: ['Click one side of the arm at the elbow.', 'Click the other side of the arm at the elbow.'],
    tip: 'Cut straight across the arm where it bends. Both clicks should be on (or just past) the arm outline.',
  },
  elbow_r: {
    title: 'Elbow R',
    result: 'Below the line becomes Forearm R, which bends at the middle of the line.',
    clicks: ['Click one side of the arm at the elbow.', 'Click the other side of the arm at the elbow.'],
    tip: 'Cut straight across the arm where it bends. Both clicks should be on (or just past) the arm outline.',
  },
  wrist_l: {
    title: 'Wrist L',
    result: 'The hand below the line becomes its own sprite (Hand L) and rotates at the wrist.',
    clicks: ['Click one side of the wrist.', 'Click the other side of the wrist.'],
    tip: 'Useful for big or oddly shaped hands and claws. The grip point for held items moves onto the hand.',
  },
  wrist_r: {
    title: 'Wrist R',
    result: 'The hand below the line becomes its own sprite (Hand R) and rotates at the wrist.',
    clicks: ['Click one side of the wrist.', 'Click the other side of the wrist.'],
    tip: 'Useful for big or oddly shaped hands and claws. The grip point for held items moves onto the hand.',
  },
  hip_l: {
    title: 'Hip L',
    result: 'Below the line (left of the crotch) becomes Leg L; it swings around the middle of the line.',
    clicks: ['Click the outer edge of the left hip.', 'Click the middle, just above where the legs split.'],
    tip: 'Place it at the top of the thigh — usually where the shirt or belt ends.',
  },
  hip_r: {
    title: 'Hip R',
    result: 'Below the line (right of the crotch) becomes Leg R; it swings around the middle of the line.',
    clicks: ['Click the middle, just above where the legs split.', 'Click the outer edge of the right hip.'],
    tip: 'Start where Hip L ended so the two lines meet in the middle.',
  },
  crotch: {
    title: 'Between the legs',
    result: 'Separates Leg L from Leg R down to the gap between them.',
    clicks: ['Click where the two hip lines meet.', 'Click down in the gap between the legs.'],
    tip: 'Only needed when the legs touch at the top (trousers, fur). It stops at the gap automatically.',
  },
  knee_l: {
    title: 'Knee L',
    result: 'Below the line becomes Shin L, which folds back when walking.',
    clicks: ['Click one side of the leg at the knee.', 'Click the other side of the leg at the knee.'],
    tip: 'Cut across the leg where it should bend — often the top of a boot.',
  },
  knee_r: {
    title: 'Knee R',
    result: 'Below the line becomes Shin R, which folds back when walking.',
    clicks: ['Click one side of the leg at the knee.', 'Click the other side of the leg at the knee.'],
    tip: 'Cut across the leg where it should bend — often the top of a boot.',
  },
  ankle_l: {
    title: 'Ankle L',
    result: 'The foot below the line becomes its own sprite and rolls heel-to-toe when walking.',
    clicks: ['Click one side of the ankle.', 'Click the other side of the ankle.'],
    tip: 'Cut where the foot meets the leg. Irregular feet (claws, fins, pointed shoes) are fine.',
  },
  ankle_r: {
    title: 'Ankle R',
    result: 'The foot below the line becomes its own sprite and rolls heel-to-toe when walking.',
    clicks: ['Click one side of the ankle.', 'Click the other side of the ankle.'],
    tip: 'Cut where the foot meets the leg. Irregular feet (claws, fins, pointed shoes) are fine.',
  },
};

/** Point order / auto-extension conventions the cutter expects for each seam. */
export const SEAM_EXTEND = {
  neck: [true, true],
  shoulder_l: [true, true],
  shoulder_r: [true, true],
  hip_l: [true, false],
  hip_r: [false, true],
  crotch: [false, true],
  elbow_l: [true, true],
  elbow_r: [true, true],
  wrist_l: [true, true],
  wrist_r: [true, true],
  knee_l: [true, true],
  knee_r: [true, true],
  ankle_l: [true, true],
  ankle_r: [true, true],
};

const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;

/** Zoomed region (viewBox) around each seam so the example is easy to read. */
const FOCUS = {
  neck: [25, 0, 70, 70],
  shoulder_l: [6, 26, 58, 58],
  shoulder_r: [56, 26, 58, 58],
  elbow_l: [2, 50, 50, 50],
  elbow_r: [68, 50, 50, 50],
  wrist_l: [0, 76, 46, 46],
  wrist_r: [74, 76, 46, 46],
  hip_l: [28, 80, 64, 50],
  hip_r: [28, 80, 64, 50],
  crotch: [28, 80, 64, 50],
  knee_l: [30, 108, 50, 50],
  knee_r: [40, 108, 50, 50],
  ankle_l: [28, 128, 44, 40],
  ankle_r: [48, 128, 44, 40],
};

function line(pts, color, numbered) {
  const [[x1, y1], [x2, y2]] = pts;
  let s = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#0b1120" stroke-width="4" stroke-linecap="round"/>`;
  s += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="2" stroke-linecap="round"/>`;
  if (numbered) {
    pts.forEach(([x, y], i) => {
      s += `<circle cx="${x}" cy="${y}" r="5" fill="${color}" stroke="#0b1120" stroke-width="1.2"/>`;
      s += `<text x="${x}" y="${y + 2.6}" font-size="7" font-weight="700" text-anchor="middle" fill="#0b1120">${i + 1}</text>`;
    });
  }
  return s;
}

/**
 * Mannequin SVG for a seam: the child part tinted in its colour, the seam
 * (good: yellow with numbered clicks; bad: red). `seamId = null` = overview.
 */
export function seamDiagram(seamId, { bad = false, colorOf = () => [80, 200, 120], width = 120, showAll = false, zoom = false } = {}) {
  const child = new Set(seamId ? CHILD_SHAPES[seamId] || [] : []);
  let body = '';
  for (const [id, shape] of Object.entries(MANNEQUIN)) {
    const fill = showAll ? rgb(colorOf(id === 'neck' ? 'head' : id)) : child.has(id) ? rgb(colorOf(partOfShape(seamId))) : '#475569';
    body += shape.replace(/\/>$/, ` fill="${fill}" stroke="#0b1120" stroke-width="1"/>`);
  }
  if (showAll) {
    for (const [id, pts] of Object.entries(GOOD)) body += line(pts, '#facc15', false);
  } else if (seamId) {
    body += bad ? line(BAD[seamId].pts, '#f87171', false) : line(GOOD[seamId], '#facc15', true);
  }
  const vb = zoom && seamId && FOCUS[seamId] ? FOCUS[seamId] : [0, 0, 120, 170];
  const k = vb[2] / 120; // keep the tick mark a constant size
  const mark = seamId && !showAll
    ? `<text x="${vb[0] + vb[2] - 2 * k}" y="${vb[1] + 12 * k}" font-size="${12 * k}" fill="${bad ? '#f87171' : '#34d399'}" text-anchor="end">${bad ? '✗' : '✓'}</text>`
    : '';
  const h = Math.round((width * vb[3]) / vb[2]);
  return `<svg viewBox="${vb.join(' ')}" width="${width}" height="${h}" xmlns="http://www.w3.org/2000/svg">${body}${mark}</svg>`;
}

function partOfShape(seamId) {
  const child = {
    neck: 'head', shoulder_l: 'arm_l', shoulder_r: 'arm_r', elbow_l: 'forearm_l', elbow_r: 'forearm_r',
    wrist_l: 'palm_l', wrist_r: 'palm_r', hip_l: 'leg_l', hip_r: 'leg_r', crotch: 'leg_r',
    knee_l: 'shin_l', knee_r: 'shin_r', ankle_l: 'foot_l', ankle_r: 'foot_r',
  };
  return child[seamId] || 'torso';
}

export function badReason(seamId) {
  return BAD[seamId]?.why || '';
}

/** Order in which the guided walkthrough visits seams. */
export const GUIDE_ORDER = [
  'neck', 'shoulder_l', 'shoulder_r', 'elbow_l', 'elbow_r', 'wrist_l', 'wrist_r',
  'hip_l', 'hip_r', 'crotch', 'knee_l', 'knee_r', 'ankle_l', 'ankle_r',
];

// ---------------------------------------------------------------------------
// Tool examples (brush / lasso / erase / matching colours) — before → after
// ---------------------------------------------------------------------------

function figure(fills, extra = '', vb = '0 0 120 170', width = 96) {
  let body = '';
  for (const [id, shape] of Object.entries(MANNEQUIN)) {
    body += shape.replace(/\/>$/, ` fill="${fills[id] || '#475569'}" stroke="#0b1120" stroke-width="1"/>`);
  }
  const [, , w, h] = vb.split(' ').map(Number);
  return `<svg viewBox="${vb}" width="${width}" height="${Math.round((width * h) / w)}" xmlns="http://www.w3.org/2000/svg">${body}${extra}</svg>`;
}

const arrowSvg = '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M3 12h15m-5-6 6 6-6 6" stroke="#9ca3af" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** Before/after pair for a cut-step tool. */
export function toolExample(tool, colorOf) {
  const c = (id) => rgb(colorOf(id));
  const torso = c('torso');
  const armL = c('arm_l');
  const vbArm = '0 30 70 90';
  if (tool === 'brush') {
    const before = figure({ torso, arm_l: armL, forearm_l: armL, palm_l: torso },
      '<path d="M16 100 Q23 94 30 104" stroke="rgba(80,220,120,.55)" stroke-width="9" fill="none" stroke-linecap="round"/>', vbArm, 70);
    const after = figure({ torso, arm_l: armL, forearm_l: armL, palm_l: armL }, '', vbArm, 70);
    return [before, arrowSvg, after];
  }
  if (tool === 'lasso') {
    const before = figure({ torso, arm_l: torso, forearm_l: torso, palm_l: torso },
      '<path d="M30 44 L40 60 L34 100 L30 112 L14 110 L13 90 L20 60 Z" fill="rgba(80,220,120,.18)" stroke="#50dc78" stroke-width="1.4" stroke-dasharray="4 3"/>', vbArm, 70);
    const after = figure({ torso, arm_l: armL, forearm_l: armL, palm_l: armL }, '', vbArm, 70);
    return [before, arrowSvg, after];
  }
  if (tool === 'erase') {
    const blob = '<path d="M62 150 q6 -8 12 0 q4 6 -3 9 q-8 3 -9 -9z" fill="#e5e7eb" stroke="#0b1120" stroke-width="1"/><text x="68" y="158" font-size="6" text-anchor="middle">?</text>';
    const before = figure({ torso }, blob + '<path d="M58 150 L78 158" stroke="rgba(255,255,255,.5)" stroke-width="9" stroke-linecap="round"/>', '30 110 70 60', 70);
    const after = figure({ torso }, '', '30 110 70 60', 70);
    return [before, arrowSvg, after];
  }
  // match: rough lasso over a hair lock and the shoulder → only the hair is taken
  const lock = '<path d="M40 30 Q31 52 35 80 Q38 92 33 102 L41 100 Q47 86 44 70 Q42 50 48 32 Z"';
  const hair = c('hair_l');
  const before = figure({ torso, arm_l: armL },
    `${lock} fill="#1e3a5f" stroke="#0b1120" stroke-width="1"/><path d="M28 26 L56 28 L54 108 L26 110 Z" fill="rgba(255,255,255,.08)" stroke="#fff" stroke-width="1.2" stroke-dasharray="4 3"/>`, '14 20 56 96', 70);
  const after = figure({ torso, arm_l: armL }, `${lock} fill="${hair}" stroke="#0b1120" stroke-width="1"/>`, '14 20 56 96', 70);
  return [before, arrowSvg, after];
}

// ---------------------------------------------------------------------------
// Recipes: long hair and soft bodies
// ---------------------------------------------------------------------------

const HAIR_SHAPES = {
  hair_back: '<path d="M36 16 Q60 -4 84 16 L97 62 Q102 104 92 122 L76 118 L70 64 L50 64 L44 118 L28 122 Q18 104 23 62 Z"/>',
  torso: '<path d="M40 42 L80 42 L76 86 L44 86 Z"/>',
  skirt: '<path d="M44 86 L76 86 L96 150 L24 150 Z"/>',
  arm_l: '<path d="M40 44 L32 46 L24 94 L33 96 L40 60 Z"/>',
  arm_r: '<path d="M80 44 L88 46 L96 94 L87 96 L80 60 Z"/>',
  head: '<circle cx="60" cy="24" r="15"/><path d="M44 22 Q60 2 76 22 L76 16 Q60 -2 44 16 Z"/>',
  hair_l: '<path d="M45 30 Q37 50 41 74 Q44 86 39 96 L46 95 Q51 82 49 68 Q48 50 52 33 Z"/>',
  hair_r: '<path d="M75 30 Q83 50 79 74 Q76 86 81 96 L74 95 Q69 82 71 68 Q72 50 68 33 Z"/>',
};

const HAIR_OUTLINES = {
  hair_back: 'M33 12 Q60 -10 87 12 L101 62 Q106 108 94 126 L72 122 L66 68 L54 68 L48 122 L26 126 Q14 108 19 62 Z',
  hair_l: 'M43 26 Q31 50 36 76 Q39 88 33 100 L50 99 Q56 82 53 66 Q52 48 57 30 Z',
  hair_r: 'M77 26 Q89 50 84 76 Q81 88 87 100 L70 99 Q64 82 67 66 Q68 48 63 30 Z',
  breast_l: 'M44 52 a9 8 0 1 0 18 0 a9 8 0 1 0 -18 0',
  breast_r: 'M58 52 a9 8 0 1 0 18 0 a9 8 0 1 0 -18 0',
};

/**
 * Long-hair diagram: crown stays with the head, the big mass behind the body is
 * "Back hair", strands over the shoulders are "Front locks". `focus` greys out
 * everything else and draws a dashed lasso around the focused piece.
 */
export function hairDiagram(colorOf, focus = null, width = 120) {
  const order = ['hair_back', 'skirt', 'torso', 'arm_l', 'arm_r', 'head', 'hair_l', 'hair_r'];
  const colorFor = {
    hair_back: rgb(colorOf('hair_back')), skirt: rgb(colorOf('torso')), torso: rgb(colorOf('torso')),
    arm_l: rgb(colorOf('arm_l')), arm_r: rgb(colorOf('arm_r')), head: rgb(colorOf('head')),
    hair_l: rgb(colorOf('hair_l')), hair_r: rgb(colorOf('hair_r')),
  };
  let body = '';
  for (const id of order) {
    const fill = focus && focus !== id ? '#475569' : colorFor[id];
    body += HAIR_SHAPES[id].replace(/\/>/g, ` fill="${fill}" stroke="#0b1120" stroke-width="1"/>`);
  }
  if (focus && HAIR_OUTLINES[focus]) {
    body += `<path d="${HAIR_OUTLINES[focus]}" fill="none" stroke="#fff" stroke-width="1.4" stroke-dasharray="4 3"/>`;
  }
  return `<svg viewBox="0 -6 120 160" width="${width}" height="${Math.round((width * 160) / 120)}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
}

/** Chest diagram for soft-body parts (breasts): dashed lassos, bounce arrows. */
export function chestDiagram(colorOf, focus = null, width = 110) {
  const t = rgb(colorOf('torso'));
  const bl = focus && focus !== 'breast_l' ? '#64748b' : rgb(colorOf('breast_l'));
  const br = focus && focus !== 'breast_r' ? '#64748b' : rgb(colorOf('breast_r'));
  let s = `<path d="M36 30 L84 30 L78 100 L42 100 Z" fill="${t}" stroke="#0b1120"/>`;
  s += `<circle cx="60" cy="14" r="12" fill="${rgb(colorOf('head'))}" stroke="#0b1120"/>`;
  s += `<ellipse cx="52" cy="53" rx="9" ry="8" fill="${bl}" stroke="#0b1120"/>`;
  s += `<ellipse cx="68" cy="53" rx="9" ry="8" fill="${br}" stroke="#0b1120"/>`;
  for (const id of focus ? [focus] : ['breast_l', 'breast_r']) {
    s += `<path d="${HAIR_OUTLINES[id]}" fill="none" stroke="#fff" stroke-width="1.2" stroke-dasharray="3 2" transform="translate(0 1)"/>`;
  }
  s += '<path d="M96 44 v20 m-4 -16 4 -4 4 4 m-8 12 4 4 4 -4" stroke="#fbbf24" stroke-width="1.6" fill="none" stroke-linecap="round"/>';
  return `<svg viewBox="20 0 90 110" width="${width}" height="${Math.round((width * 110) / 90)}" xmlns="http://www.w3.org/2000/svg">${s}</svg>`;
}

// ---------------------------------------------------------------------------
// Parts ↔ cuts: a part is the piece BETWEEN cuts
// ---------------------------------------------------------------------------

/** The chain a part belongs to, as alternating pieces and cuts. */
export function chainFor(partId) {
  const side = partId.endsWith('_l') ? 'l' : partId.endsWith('_r') ? 'r' : null;
  const S = side ? side.toUpperCase() : '';
  if (side && /^(arm|forearm|palm)_/.test(partId)) {
    return [
      { part: 'torso', label: 'Torso' },
      { cut: `shoulder_${side}`, label: `Shoulder ${S}` },
      { part: `arm_${side}`, label: 'Upper arm' },
      { cut: `elbow_${side}`, label: `Elbow ${S}` },
      { part: `forearm_${side}`, label: 'Forearm' },
      { cut: `wrist_${side}`, label: `Wrist ${S}` },
      { part: `palm_${side}`, label: 'Hand' },
    ];
  }
  if (side && /^(leg|shin|foot)_/.test(partId)) {
    return [
      { part: 'torso', label: 'Torso' },
      { cut: `hip_${side}`, label: `Hip ${S}` },
      { part: `leg_${side}`, label: 'Thigh' },
      { cut: `knee_${side}`, label: `Knee ${S}` },
      { part: `shin_${side}`, label: 'Shin' },
      { cut: `ankle_${side}`, label: `Ankle ${S}` },
      { part: `foot_${side}`, label: 'Foot' },
    ];
  }
  if (partId === 'head' || partId === 'torso') {
    return [
      { part: 'torso', label: 'Torso' },
      { cut: 'neck', label: 'Neck' },
      { part: 'head', label: 'Head' },
    ];
  }
  return null;
}

/**
 * Horizontal strip: pieces as coloured boxes, cuts as yellow bars. Pieces that
 * are not split off (their cut is missing) merge into the previous piece.
 */
export function chainDiagram(partId, { hasCut, hasPart, colorOf, width = 270 }) {
  const chain = chainFor(partId);
  if (!chain) return '';
  const items = [];
  for (const it of chain) {
    if (it.cut) items.push({ ...it, present: hasCut(it.cut) });
    else items.push({ ...it, present: it.part === 'torso' || hasPart(it.part) });
  }
  const W = 300;
  const boxW = 56;
  const gap = (W - 4 * boxW) / 3;
  let x = 0;
  let svg = '';
  const boxes = items.filter((i) => i.part);
  boxes.forEach((b, k) => {
    const bx = k * (boxW + gap);
    const sel = b.part === partId;
    const fill = b.present ? `rgb(${colorOf(b.part).join(',')})` : '#1f2937';
    svg += `<rect x="${bx + 1}" y="8" width="${boxW - 2}" height="26" rx="6" fill="${fill}" stroke="${sel ? '#fff' : '#0b1120'}" stroke-width="${sel ? 2.4 : 1}" ${b.present ? '' : 'stroke-dasharray="4 3"'}/>`;
    svg += `<text x="${bx + boxW / 2}" y="25" font-size="8.5" font-weight="700" text-anchor="middle" fill="${b.present ? '#0b1120' : '#9ca3af'}">${b.label}</text>`;
    const cut = items[items.indexOf(b) + 1];
    if (cut && cut.cut) {
      const cx = bx + boxW + gap / 2;
      svg += cut.present
        ? `<rect x="${cx - 2}" y="3" width="4" height="36" rx="2" fill="#facc15" stroke="#0b1120" stroke-width="0.8"/>`
        : `<line x1="${cx}" y1="4" x2="${cx}" y2="38" stroke="#facc15" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.6"/>`;
      svg += `<text x="${cx}" y="50" font-size="8.5" text-anchor="middle" fill="${cut.present ? '#facc15' : '#6b7280'}">${cut.label}${cut.present ? '' : ' (no cut)'}</text>`;
    }
  });
  void x;
  return `<svg viewBox="0 0 ${W} 56" width="${width}" height="${Math.round((width * 56) / W)}" xmlns="http://www.w3.org/2000/svg">${svg}</svg>`;
}
