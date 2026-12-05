// Body plans beyond the humanoid: four-legged animals, spiders, insects, birds,
// plus wing and tail add-ons. Diagrams (SVG), the parts each plan starts with,
// guided recipes and gait patterns (which leg steps when).

const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
const GREY = '#475569';

export const PLAN_INFO = {
  humanoid: {
    label: 'Humanoid', icon: '🧍',
    short: 'Head, two arms, two legs — cut automatically.',
    view: 'Front + back view',
  },
  quadruped: {
    label: 'Four legs', icon: '🐎',
    short: 'Horse, dog, cat, lizard… a side view with four legs and a tail.',
    view: 'Side view (the back side is mirrored)',
  },
  spider: {
    label: 'Spider', icon: '🕷️',
    short: 'Eight legs spread left and right around the body.',
    view: 'Front view',
  },
  insect: {
    label: 'Insect', icon: '🐜',
    short: 'Six legs, head, thorax and abdomen — a side view.',
    view: 'Side view',
  },
  bird: {
    label: 'Bird / winged', icon: '🐦',
    short: 'Two backward-bending legs, two wings and a tail.',
    view: 'Side view',
  },
  custom: {
    label: 'Other', icon: '✳️',
    short: 'Just a body and a head — add every other part yourself.',
    view: 'Any view',
  },
};

export const PLAN_ORDER = ['humanoid', 'quadruped', 'spider', 'insect', 'bird', 'custom'];

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

/** A thick polyline as a closed polygon path (limbs of spiders and insects). */
export function limbPath(pts, width, tipWidth = width * 0.55) {
  const n = pts.length;
  const left = [];
  const right = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    dx /= l;
    dy /= l;
    const w = (width + (tipWidth - width) * (i / (n - 1))) / 2;
    left.push([pts[i][0] - dy * w, pts[i][1] + dx * w]);
    right.push([pts[i][0] + dy * w, pts[i][1] - dx * w]);
  }
  const all = [...left, ...right.reverse()];
  return 'M' + all.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L') + ' Z';
}

const P = (d) => `<path d="${d}"/>`;

/** Spider legs (left side; the right side mirrors): attach under the body, knee, foot — fanned so no leg crosses another. */
const SPIDER_LEGS = [0, 1, 2, 3].map((i) => [[72, 56 + i * 6], [22 + i * 12, 24 + i * 13], [10 + i * 12, 110]]);

function spiderShapes() {
  const s = [['abdomen', '<ellipse cx="85" cy="38" rx="28" ry="24"/>']];
  SPIDER_LEGS.forEach((pts, i) => {
    s.push([`leg${i + 1}_l`, P(limbPath(pts, 4.6, 2.4))]);
    s.push([`leg${i + 1}_r`, P(limbPath(pts.map(([x, y]) => [170 - x, y]), 4.6, 2.4))]);
  });
  s.push(['torso', '<ellipse cx="85" cy="68" rx="21" ry="15"/>']);
  s.push(['head', '<g><circle cx="79" cy="64" r="2.4"/><circle cx="91" cy="64" r="2.4"/><circle cx="85" cy="60" r="2"/></g>']);
  return s;
}

/** A cut across a leg `t` of the way from its attachment to its knee. */
function legCut(pts, t = 0.55, half = 4.5) {
  const [a, k] = pts;
  const c = [a[0] + (k[0] - a[0]) * t, a[1] + (k[1] - a[1]) * t];
  const l = Math.hypot(k[0] - a[0], k[1] - a[1]) || 1;
  const n = [-(k[1] - a[1]) / l, (k[0] - a[0]) / l];
  return [[c[0] - n[0] * half, c[1] - n[1] * half], [c[0] + n[0] * half, c[1] + n[1] * half]];
}

/** Insect legs (front, middle, back): attach, knee, foot. Far legs sit between the near ones so none cross. */
const INSECT_NEAR = [
  [[108, 65], [124, 80], [132, 110]],
  [[98, 68], [104, 86], [100, 110]],
  [[88, 66], [72, 82], [62, 110]],
];
const INSECT_FAR = [
  [[102, 60], [112, 80], [116, 108]],
  [[92, 60], [88, 82], [82, 108]],
  [[82, 60], [64, 74], [48, 108]],
];

function insectShapes() {
  const s = [];
  INSECT_FAR.forEach((pts, i) => s.push([`leg${i + 1}_l`, P(limbPath(pts, 4.2, 2.4))]));
  s.push(['abdomen', '<ellipse cx="55" cy="56" rx="32" ry="16"/>']);
  s.push(['torso', '<ellipse cx="98" cy="57" rx="16" ry="12"/>']);
  s.push(['head', '<g><circle cx="124" cy="50" r="11"/><path d="M128 41 Q134 24 146 20 L147 22 Q136 28 131 42 Z"/></g>']);
  INSECT_NEAR.forEach((pts, i) => s.push([`leg${i + 1}_r`, P(limbPath(pts, 4.8, 2.6))]));
  return s;
}

function quadrupedShapes() {
  return [
    ['tail', P('M42 40 C28 42 16 56 12 78 L19 80 C23 63 32 52 44 49 Z')],
    ['hind_leg_l', P('M52 58 L64 58 L62 84 L66 106 L56 106 L53 86 Z')],
    ['front_leg_l', P('M112 60 L122 60 L121 106 L111 106 Z')],
    ['torso', P('M38 44 C42 30 100 28 120 34 L124 52 C122 66 106 72 80 72 C56 72 40 64 38 44 Z')],
    ['head', P('M112 38 L124 12 L136 7 L152 16 L153 25 L140 27 L132 46 L121 54 Z')],
    ['hind_leg_r', P('M42 56 L60 56 L58 82 L62 104 L62 110 L50 110 L50 104 L47 84 Z')],
    ['front_leg_r', P('M102 58 L118 58 L116 84 L116 110 L104 110 L105 84 Z')],
  ];
}

function birdShapes() {
  return [
    ['tail', P('M46 52 L12 40 L14 50 L10 58 L46 66 Z')],
    ['wing_l', P('M52 44 C58 30 74 25 88 28 C82 36 76 42 70 47 Z')],
    ['leg_l', P(limbPath([[80, 76], [86, 92], [80, 110]], 4, 3))],
    ['torso', '<ellipse cx="74" cy="58" rx="32" ry="21"/>'],
    ['leg_r', P(limbPath([[72, 78], [78, 94], [70, 110]], 4.5, 3.5))],
    ['head', '<g><circle cx="103" cy="39" r="13"/><path d="M114 35 L129 40 L114 44 Z"/></g>'],
    ['wing_r', P('M52 52 C70 44 88 46 94 56 C82 68 62 72 50 64 Z')],
  ];
}

// ---------------------------------------------------------------------------
// The ideal humanoid: A-pose, armpit and leg gaps (viewBox units 120 × 170)
// ---------------------------------------------------------------------------

const mirror = (pts) => pts.map(([x, y]) => [120 - x, y]);
const poly = (pts) => `<path d="M${pts.map((p) => p.join(' ')).join(' L')} Z"/>`;
const HUMAN_LEFT = {
  arm_l: [[38, 43], [29, 45], [17, 71], [26, 76], [34, 58]],
  forearm_l: [[17, 71], [26, 76], [17, 99], [8, 95]],
  leg_l: [[42, 100], [59, 100], [56, 130], [41, 130]],
  shin_l: [[41, 130], [56, 130], [55, 152], [43, 152]],
  foot_l: [[43, 152], [55, 152], [56, 161], [34, 161], [36, 155]],
};

export function humanShapes({ back = false } = {}) {
  const s = [];
  if (back) s.push(['hair', '<path d="M44 20 Q60 0 76 20 L80 44 L40 44 Z"/>']);
  for (const [id, pts] of Object.entries(HUMAN_LEFT)) {
    s.push([id, poly(pts)]);
    s.push([id.replace('_l', '_r'), poly(mirror(pts))]);
  }
  s.push(['neck', '<rect x="54" y="33" width="12" height="10"/>']);
  s.push(['torso', poly([[38, 42], [82, 42], [78, 100], [42, 100]])]);
  s.push(['palm_l', '<ellipse cx="11" cy="102" rx="6" ry="7"/>'], ['palm_r', '<ellipse cx="109" cy="102" rx="6" ry="7"/>']);
  s.push(['head', '<circle cx="60" cy="22" r="14"/>']);
  if (!back) {
    s.push(['face', '<g fill="#1c1410" stroke="none"><circle cx="55" cy="21" r="1.6"/><circle cx="65" cy="21" r="1.6"/><path d="M56 28 Q60 30 64 28" fill="none" stroke="#1c1410" stroke-width="1"/></g>']);
    s.push(['hair', '<path d="M46 16 Q60 2 74 16 Q66 11 60 13 Q54 11 46 16 Z"/>']);
  } else {
    s.push(['hair', '<path d="M46 12 Q60 2 74 12 Q77 24 72 32 L48 32 Q43 24 46 12 Z"/>']);
  }
  return s;
}

function humanWith(extra, behind) {
  return [...behind, ...humanShapes().filter(([id]) => id !== 'face'), ...extra];
}

function wingsShapes() {
  return humanWith([], [
    ['wing_l', P('M40 46 C26 16 10 10 2 18 C0 30 10 44 28 50 Z')],
    ['wing_r', P('M80 46 C94 16 110 10 118 18 C120 30 110 44 92 50 Z')],
  ]);
}

function tailShapes() {
  return humanWith([], [
    ['tail', P('M66 96 C80 104 92 112 98 126 L90 130 C84 118 74 110 62 104 Z')],
    ['tail_2', P('M98 126 C104 140 112 148 118 148 L116 156 C104 156 94 146 90 130 Z')],
  ]);
}

const SHAPE_SETS = {
  quadruped: { shapes: quadrupedShapes, vb: '0 0 170 120', ground: 110 },
  spider: { shapes: spiderShapes, vb: '0 0 170 120', ground: 110 },
  insect: { shapes: insectShapes, vb: '0 0 170 120', ground: 110 },
  bird: { shapes: birdShapes, vb: '0 0 150 120', ground: 110 },
  wings: { shapes: wingsShapes, vb: '0 0 120 170', ground: 161 },
  tail: { shapes: tailShapes, vb: '0 0 126 170', ground: 161 },
};

/** Shapes of a creature diagram in draw order: [[partId, svgElement], …]. */
export function creatureShapes(kind) {
  return SHAPE_SETS[kind]?.shapes() || [];
}

/** Where to click a cut for each part (diagram coords): [end ①, end ②]. */
export const CUT_HINTS = {
  quadruped: {
    head: [[110, 34], [124, 56]],
    front_leg_r: [[100, 64], [120, 64]],
    hind_leg_r: [[40, 62], [62, 62]],
    front_leg_l: [[116, 74], [124, 74]],
    hind_leg_l: [[59, 74], [68, 74]],
    tail: [[39, 36], [37, 51]],
  },
  bird: {
    head: [[89, 39], [107, 55]],
    tail: [[43, 48], [43, 68]],
    wing_r: [[86, 45], [91, 61]],
    wing_l: [[54, 41], [88, 38.5]],
    leg_r: [[69, 80.5], [76.5, 80.5]],
    leg_l: [[78.5, 81], [84, 81]],
  },
  insect: {
    head: [[112.5, 40], [112.5, 62]],
    abdomen: [[83, 44], [83, 70]],
    ...Object.fromEntries(INSECT_NEAR.map((pts, i) => [`leg${i + 1}_r`, legCut(pts, 0.35, 4)])),
    ...Object.fromEntries(INSECT_FAR.map((pts, i) => [`leg${i + 1}_l`, legCut(pts, [0.55, 0.55, 0.9][i], 3.5)])),
  },
  spider: {
    abdomen: [[72, 50], [98, 50]],
    // just outside the body's outline (the back legs have a short visible upper segment)
    ...Object.fromEntries(SPIDER_LEGS.flatMap((pts, i) => [
      [`leg${i + 1}_l`, legCut(pts, [0.45, 0.5, 0.62, 0.8][i])],
      [`leg${i + 1}_r`, legCut(pts.map(([x, y]) => [170 - x, y]), [0.45, 0.5, 0.62, 0.8][i])],
    ])),
  },
  wings: { wing_l: [[38, 36], [26, 50]], wing_r: [[82, 36], [94, 50]] },
  tail: { tail: [[60, 92], [64, 108]], tail_2: [[92, 122], [100, 132]] },
};

/**
 * A creature diagram. `focus` (part id) colours just that part and shows where
 * to cut it; `colorOf(id)` gives part colours ([r,g,b]).
 */
export function creatureDiagram(kind, colorOf, { focus = null, width = 150, ground = true, cut = true } = {}) {
  const set = SHAPE_SETS[kind];
  if (!set) return '';
  let body = '';
  for (const [id, shape] of set.shapes()) {
    const on = !focus || focus === id;
    const fill = on ? rgb(colorOf(id)) : GREY;
    const stroke = focus === id ? '#ffffff' : '#0b1120';
    body += shape.replace(/<(path|ellipse|circle)/g, `<$1 fill="${fill}" stroke="${stroke}" stroke-width="${focus === id ? 1.6 : 1}"`);
  }
  if (ground) {
    body += `<line x1="0" x2="400" y1="${set.ground}" y2="${set.ground}" stroke="#38bdf8" stroke-width="1" stroke-dasharray="4 3" opacity=".6"/>`;
  }
  const hint = cut && focus ? CUT_HINTS[kind]?.[focus] : null;
  if (hint) {
    const [[x1, y1], [x2, y2]] = hint;
    body += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#facc15" stroke-width="2.4" stroke-linecap="round"/>`;
    body += `<circle cx="${x1}" cy="${y1}" r="3.4" fill="#facc15" stroke="#0b1120"/><circle cx="${x2}" cy="${y2}" r="3.4" fill="#facc15" stroke="#0b1120"/>`;
  }
  const [, , w, h] = set.vb.split(' ').map(Number);
  return `<svg viewBox="${set.vb}" width="${width}" height="${Math.round((width * h) / w)}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
}

// ---------------------------------------------------------------------------
// Gait patterns: when each leg steps (0..1 of a stride)
// ---------------------------------------------------------------------------

export const GAIT_PATTERNS = {
  wave: {
    label: 'Walk (wave)',
    hint: 'Legs step one after another from back to front, the other side half a stride later. A horse’s or dog’s walk; slow insects and spiders.',
  },
  alternate: {
    label: 'Trot / tripod',
    hint: 'Every other leg moves together: diagonal pairs for four legs (trot), two tripods for six, two groups of four for spiders.',
  },
  pairs: {
    label: 'Left vs right',
    hint: 'All legs on one side move together, like a pacing camel or a two-legged walk.',
  },
  together: {
    label: 'All together',
    hint: 'Every leg moves at once — hopping, bounding toys.',
  },
};

/**
 * Phases (0..1) for a set of root legs. `legs`: [{ id, side: 'l'|'r'|null, x, y }]
 * in sheet coordinates; legs are ordered front→back per side along the longer
 * spread (x for side views, using `facing`; y for front views).
 */
export function gaitPhases(legs, pattern, { facing = 'right', centerX = null } = {}) {
  if (!legs.length) return {};
  const cx = centerX ?? legs.reduce((a, l) => a + l.x, 0) / legs.length;
  const sideOf = (l) => l.side || (l.x < cx ? 'l' : 'r');
  const xs = legs.map((l) => l.x);
  const ys = legs.map((l) => l.y);
  const horizontal = Math.max(...xs) - Math.min(...xs) > (Math.max(...ys) - Math.min(...ys)) * 1.5 && legs.every((l) => l.side);
  const out = {};
  for (const side of ['r', 'l']) {
    const group = legs.filter((l) => sideOf(l) === side);
    group.sort((a, b) => (horizontal ? (facing === 'left' ? a.x - b.x : b.x - a.x) : a.y - b.y));
    const n = group.length;
    const off = side === 'l' ? 0.5 : 0;
    group.forEach((l, i) => {
      let ph = 0;
      if (pattern === 'wave') ph = (n - 1 - i) / (2 * Math.max(1, n)) + off;
      else if (pattern === 'alternate') ph = (i % 2) * 0.5 + off;
      else if (pattern === 'pairs') ph = off;
      else ph = 0;
      out[l.id] = Math.round((ph % 1) * 1000) / 1000;
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Recipes for each plan (and add-ons)
// ---------------------------------------------------------------------------

const limb = (side, phase, bendDir = 1, extra = {}) => ({ type: 'limb', chain: 'leg', side, segment: 0, gain: 1, mirror: false, phase, bendDir, footLock: 1, ...extra });
const animalLeg = (side, phase, bendDir) => limb(side, phase, bendDir, { gain: 0.7, footLock: 0.3 });
const springTail = { type: 'spring', stiffness: 40, damping: 4, gravity: 0.35, inertia: 0.04, maxAngle: 40, sway: 7 };
const springTailTip = { type: 'spring', stiffness: 30, damping: 3.5, gravity: 0.3, inertia: 0.05, maxAngle: 45, sway: 9 };
const softBelly = { type: 'soft', amount: 0.03, stiffness: 120, damping: 10, squash: 0.03, breath: 1.2 };
const flap = (mirror, extra = {}) => ({ type: 'flap', amplitude: 28, speed: 1.6, restAngle: 0, phase: 0, mirror, ...extra });

const cutText = (what, tip = '') =>
  `Click <b>1</b> and <b>2</b> on either side of where ${what} joins the body (a line straight across it), then click <b>3</b> anywhere inside ${what}. ${tip}`;

export const PLAN_RECIPES = {
  quadruped: {
    title: 'Four-legged animal',
    plan: 'quadruped',
    kind: 'quadruped',
    fill: { hiddenFill: 20 },
    intro: 'A side view: the <b>near legs</b> are drawn in front of the body, the <b>far legs</b> behind it. Each leg becomes its own piece that swings from the shoulder / hip, the head nods and the tail swings with physics. The walk steps the legs one after another (hind, front, other hind, other front).',
    parts: [
      { id: 'tail', kind: 'tail', side: null, parent: 'torso', label: 'Tail', order: 0.5, motion: springTail },
      { id: 'front_leg_r', kind: 'leg', side: 'r', parent: 'torso', label: 'Front leg (near)', order: 4.2, motion: animalLeg('r', 0.25, 1) },
      { id: 'hind_leg_r', kind: 'leg', side: 'r', parent: 'torso', label: 'Hind leg (near)', order: 4.15, motion: animalLeg('r', 0, -1) },
      { id: 'front_leg_l', kind: 'leg', side: 'l', parent: 'torso', label: 'Front leg (far)', order: 1.25, motion: animalLeg('l', 0.75, 1) },
      { id: 'hind_leg_l', kind: 'leg', side: 'l', parent: 'torso', label: 'Hind leg (far)', order: 1.2, motion: animalLeg('l', 0.5, -1) },
    ],
    steps: [
      { type: 'cut', part: 'head', title: 'Head & neck', text: cutText('the neck', 'Cut where the neck meets the shoulders so the whole neck nods with the head.') },
      { type: 'cut', part: 'front_leg_r', title: 'Front leg (near)', text: cutText('the near front leg', 'The near legs are the ones drawn over the body.') },
      { type: 'cut', part: 'hind_leg_r', title: 'Hind leg (near)', text: cutText('the near hind leg') },
      { type: 'cut', part: 'front_leg_l', title: 'Front leg (far)', text: cutText('the far front leg', 'Partly hidden behind the near leg? Use <b>Lasso instead</b> and draw around the visible part.'), lassoFirst: false },
      { type: 'cut', part: 'hind_leg_l', title: 'Hind leg (far)', text: cutText('the far hind leg', 'If it overlaps the near leg, the lasso works better.') },
      { type: 'cut', part: 'tail', title: 'Tail', text: cutText('the tail', 'Skip if there is no tail.') },
      { type: 'done', title: 'Check the walk', text: 'In <b>Joints & motion</b> turn on the flex test: the legs swing in their walking order. Hind legs bend the other way (hocks) — flip <i>Knee bends</i> on a leg if it looks wrong, and use <b>Gait pattern</b> to switch between walk and trot. Set <b>Character faces</b> in the last step to the way the animal looks.' },
    ],
  },
  spider: {
    title: 'Spider',
    plan: 'spider',
    kind: 'spider',
    fill: { hiddenFill: 14 },
    intro: 'Eight legs, four on each side, hang from the body (cephalothorax) and the big abdomen sits behind it with a soft bounce. The walk ripples through the legs; the left side mirrors the right.',
    parts: [
      { id: 'abdomen', kind: 'soft', side: null, parent: 'torso', label: 'Abdomen', order: 0.8, overlay: false, motion: softBelly },
      ...[0, 1, 2, 3].flatMap((i) => {
        const ph = [[0, 0.5], [0.55, 0.05], [0.1, 0.6], [0.65, 0.15]][i];
        return [
          { id: `leg${i + 1}_l`, kind: 'leg', side: 'l', parent: 'torso', label: `Leg ${i + 1} L`, order: 3.5 - i * 0.02, motion: limb('l', ph[0], 1, { mirror: true, gain: 0.7, footLock: 0 }) },
          { id: `leg${i + 1}_r`, kind: 'leg', side: 'r', parent: 'torso', label: `Leg ${i + 1} R`, order: 3.55 - i * 0.02, motion: limb('r', ph[1], 1, { gain: 0.7, footLock: 0 }) },
        ];
      }),
    ],
    steps: [
      { type: 'cut', part: 'abdomen', title: 'Abdomen', text: cutText('the abdomen', 'Cut where the abdomen meets the front body (the waist).') },
      ...[1, 2, 3, 4].flatMap((i) => [
        { type: 'cut', part: `leg${i}_l`, title: `Leg ${i} left`, text: cutText(`leg ${i} on the left (${['front', 'second', 'third', 'back'][i - 1]})`, 'Legs crossing each other? Use <b>Lasso instead</b>.') },
        { type: 'cut', part: `leg${i}_r`, title: `Leg ${i} right`, text: cutText(`leg ${i} on the right`) },
      ]),
      { type: 'done', title: 'Check the scuttle', text: 'In <b>Joints & motion</b> run the flex test: the legs should lift in a ripple. If a leg folds upward instead of down, flip <i>Knee bends</i>; if a whole side swings the wrong way, toggle <i>Swing opposite</i>. <b>Gait pattern</b> switches between ripple and alternating groups.' },
    ],
  },
  insect: {
    title: 'Insect',
    plan: 'insect',
    kind: 'insect',
    fill: { hiddenFill: 12 },
    intro: 'Side view with six legs: the three near legs in front of the body, the three far legs behind. Head and abdomen are separate pieces; the legs walk as two alternating tripods.',
    parts: [
      { id: 'abdomen', kind: 'soft', side: null, parent: 'torso', label: 'Abdomen', order: 3.9, overlay: false, motion: softBelly },
      ...[1, 2, 3].flatMap((i) => [
        { id: `leg${i}_r`, kind: 'leg', side: 'r', parent: 'torso', label: `Leg ${i} (near)`, order: 4.2 + i * 0.01, motion: limb('r', i % 2 ? 0 : 0.5, i === 3 ? -1 : 1, { gain: 0.8, footLock: 0 }) },
        { id: `leg${i}_l`, kind: 'leg', side: 'l', parent: 'torso', label: `Leg ${i} (far)`, order: 1.2 + i * 0.01, motion: limb('l', i % 2 ? 0.5 : 0, i === 3 ? -1 : 1, { gain: 0.8, footLock: 0 }) },
      ]),
    ],
    steps: [
      { type: 'cut', part: 'head', title: 'Head', text: cutText('the head') },
      { type: 'cut', part: 'abdomen', title: 'Abdomen', text: cutText('the abdomen', 'Cut at the narrow waist behind the thorax.') },
      ...[1, 2, 3].map((i) => ({ type: 'cut', part: `leg${i}_r`, title: `Leg ${i} (near)`, text: cutText(`near leg ${i} (${['front', 'middle', 'back'][i - 1]})`) })),
      ...[1, 2, 3].map((i) => ({ type: 'cut', part: `leg${i}_l`, title: `Leg ${i} (far)`, text: cutText(`far leg ${i}`, 'Far legs are often thin and partly hidden — <b>Lasso instead</b> is fine.') })),
      { type: 'done', title: 'Check the walk', text: 'Flex test in <b>Joints & motion</b>: legs 1 and 3 of one side move with leg 2 of the other side. Add wings with the <b>Wings</b> recipe if it flies.' },
    ],
  },
  bird: {
    title: 'Bird',
    plan: 'bird',
    kind: 'bird',
    intro: 'Side view: the near wing lies over the body, the far wing behind it; both beat together. The thin legs bend backward at the “knee” (really the ankle), and the tail feathers swing.',
    parts: [
      { id: 'wing_r', kind: 'wing', side: 'r', parent: 'torso', label: 'Wing (near)', order: 4.3, motion: flap(true) },
      { id: 'wing_l', kind: 'wing', side: 'l', parent: 'torso', label: 'Wing (far)', order: 0.7, motion: flap(true) },
      { id: 'leg_r', kind: 'leg', side: 'r', parent: 'torso', label: 'Leg (near)', order: 1.3, motion: limb('r', 0, -1, { footLock: 0.5 }) },
      { id: 'leg_l', kind: 'leg', side: 'l', parent: 'torso', label: 'Leg (far)', order: 1.2, motion: limb('l', 0.5, -1, { footLock: 0.5 }) },
      { id: 'tail', kind: 'tail', side: null, parent: 'torso', label: 'Tail feathers', order: 0.5, motion: { ...springTail, gravity: 0.15, sway: 3, maxAngle: 25 } },
    ],
    steps: [
      { type: 'cut', part: 'head', title: 'Head', text: cutText('the head', 'Cut at the neck so it can bob.') },
      { type: 'cut', part: 'wing_r', title: 'Wing (near)', text: cutText('the near wing', 'The wing lying on the body has no clean joint — <b>Lasso instead</b> around it works best.') },
      { type: 'cut', part: 'wing_l', title: 'Wing (far)', text: cutText('the far wing') },
      { type: 'cut', part: 'leg_r', title: 'Leg (near)', text: cutText('the near leg') },
      { type: 'cut', part: 'leg_l', title: 'Leg (far)', text: cutText('the far leg') },
      { type: 'cut', part: 'tail', title: 'Tail', text: cutText('the tail feathers') },
      { type: 'done', title: 'Tune the wings', text: 'In <b>Joints & motion</b> select a wing → Motion <b>Flap</b>: beat size, speed and rest angle. Wings beat gently when idle, harder when jumping. Move a wing’s pivot (drag the dot) to its shoulder.' },
    ],
  },
};

export const ADDON_RECIPES = {
  wings: {
    title: 'Wings',
    kind: 'wings',
    intro: 'Wings hang from the shoulders (behind the body in a front view) and beat with their own rhythm: slow when idle, faster when walking, full beats when jumping. The left wing mirrors the right.',
    parts: [
      { id: 'wing_l', kind: 'wing', side: 'l', parent: 'torso', label: 'Wing L', order: 0.7, motion: flap(true) },
      { id: 'wing_r', kind: 'wing', side: 'r', parent: 'torso', label: 'Wing R', order: 0.75, motion: flap(false) },
    ],
    steps: [
      { type: 'cut', part: 'wing_l', lassoFirst: true, match: true, title: 'Left wing', text: 'Draw a loop around the <b>left wing</b> (left side of the picture). Tip: pick the wing colours with <i>Only matching colours</i> and the loop can be rough — arms and body in the loop are left alone. A wing that only touches the body at its root can be <b>cut with 3 clicks</b> instead.' },
      { type: 'cut', part: 'wing_r', lassoFirst: true, match: true, title: 'Right wing', text: 'Now loop the <b>right wing</b> the same way.' },
      { type: 'done', title: 'Tune the beat', text: 'In <b>Joints & motion</b> drag each wing’s pivot to the shoulder blade, then set <b>Flap</b>: beat size, speed, rest angle (raise or fold the wings) and phase.' },
    ],
  },
  tail: {
    title: 'Tail',
    kind: 'tail',
    intro: 'A tail swings with spring physics: it lags behind when the body moves and sways at rest. Long tails work best in two pieces — the tip swings from the base.',
    parts: [
      { id: 'tail', kind: 'tail', side: null, parent: 'torso', label: 'Tail', order: 0.5, motion: springTail },
      { id: 'tail_2', kind: 'tail', side: null, parent: 'tail', label: 'Tail tip', order: 0.45, motion: springTailTip },
    ],
    steps: [
      { type: 'cut', part: 'tail', title: 'Tail base', text: cutText('the tail', 'Cut at the root of the tail.') },
      { type: 'cut', part: 'tail_2', parent: 'tail', title: 'Tail tip (optional)', text: 'For a long tail: click <b>1</b> and <b>2</b> across the middle of the tail, then <b>3</b> on the tip half. Skip for a short tail.' },
      { type: 'done', title: 'Tune the swing', text: 'In <b>Joints & motion</b> select the tail → Motion <b>Spring</b>: lower <i>Hangs down</i> for a tail held up, raise <i>Idle sway</i> for a wag.' },
    ],
  },
};
